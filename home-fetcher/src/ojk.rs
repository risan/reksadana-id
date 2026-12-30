use std::collections::HashSet;
use std::fs;
use std::sync::LazyLock;

use chrono::Utc;
use regex_lite::Regex;

use crate::util::{
    decode_html, month_year, months_in_window, sort_by_name, write_csv_atomic, Http, HttpError,
};

const PAGE_URL: &str = "https://reksadana.ojk.go.id/Public/StatistikNABReksadanaPublicDetail.aspx";
const DATA_DIR: &str = "data/ojk/monthly";
const HEADER: [&str; 7] = ["manager", "custodian", "fund", "type", "currency", "aum", "units"];
const GRID_ID: &str = "ctl00$cpContent2$grdNABReksadana2";
const SHOW_ALL_ROWS_COMMAND: &str = "12|PAGERONCLICK5|PSP-1";
const REFRESHED_MONTHS: usize = 2;
const REQUEST_PAUSE_MS: u64 = 3_000;
const REQUEST_TIMEOUT_MS: u64 = 90_000;
// The page has 0.8 MB.
const MAX_PAGE_BYTES: u64 = 4_000_000;

static ITEM_COUNT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\((\d+) items\)").expect("valid item count regex"));
static INPUT_TAG: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<input[^>]*>").expect("valid input regex"));
static INPUT_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"name="([^"]+)""#).expect("valid name regex"));
static INPUT_TYPE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"type="([^"]+)""#).expect("valid type regex"));
static INPUT_VALUE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"value="([^"]*)""#).expect("valid value regex"));
static DATA_ROW: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?s)<tr id="[^"]*_DXDataRow\d+"[^>]*>(.*?)</tr>"#).expect("valid row regex")
});
static CELL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?s)<td[^>]*>(.*?)</td>"#).expect("valid cell regex"));

fn parse_error(message: String) -> HttpError {
    // A zero status distinguishes a parse/format error from a real network failure.
    HttpError {
        status: Some(0),
        message,
    }
}

pub fn parse_item_count(html: &str) -> Result<usize, String> {
    let captures = ITEM_COUNT
        .captures(html)
        .ok_or("The page does not say how many funds it has")?;

    captures[1]
        .parse()
        .map_err(|error| format!("The page has an invalid fund count: {error}"))
}

fn number_text(text: &str) -> Result<String, ()> {
    let without_thousands = text.replace('.', "");
    let normalized = without_thousands.replacen(',', ".", 1);
    let value: f64 = normalized.parse().map_err(|_| ())?;

    if !value.is_finite() {
        return Err(());
    }

    Ok(format!("{value}"))
}

pub fn parse_callback_rows(callback: &str) -> Result<Vec<Vec<String>>, String> {
    let mut rows = Vec::new();

    for row in DATA_ROW.captures_iter(callback) {
        let cells: Vec<String> = CELL
            .captures_iter(&row[1])
            .map(|cell| decode_html(&cell[1]))
            .collect();

        if cells.len() != HEADER.len() {
            return Err(format!(
                "A fund row has {} cells, or numbers that cannot be read",
                cells.len()
            ));
        }

        let aum = number_text(&cells[5]).map_err(|_| {
            "A fund row has 7 cells, or numbers that cannot be read".to_string()
        })?;
        let units = number_text(&cells[6]).map_err(|_| {
            "A fund row has 7 cells, or numbers that cannot be read".to_string()
        })?;

        rows.push(vec![
            cells[0].clone(),
            cells[1].clone(),
            cells[2].clone(),
            cells[3].clone(),
            cells[4].clone(),
            aum,
            units,
        ]);
    }

    Ok(rows)
}

fn set_field(fields: &mut Vec<(String, String)>, key: &str, value: &str) {
    if let Some(entry) = fields.iter_mut().find(|(name, _)| name == key) {
        entry.1 = value.to_string();
    } else {
        fields.push((key.to_string(), value.to_string()));
    }
}

/// Every field of the page's form that a browser would send, except the buttons.
pub fn read_form_fields(html: &str) -> Vec<(String, String)> {
    let mut fields = Vec::new();

    for tag in INPUT_TAG.find_iter(html) {
        let tag = tag.as_str();
        let Some(name) = INPUT_NAME.captures(tag).map(|captures| captures[1].to_string()) else {
            continue;
        };
        let field_type = INPUT_TYPE
            .captures(tag)
            .map(|captures| captures[1].to_string())
            .unwrap_or_default();

        if matches!(
            field_type.as_str(),
            "submit" | "button" | "image" | "checkbox" | "radio"
        ) {
            continue;
        }

        let value = INPUT_VALUE
            .captures(tag)
            .map(|captures| decode_html(&captures[1]))
            .unwrap_or_default();

        set_field(&mut fields, &name, &value);
    }

    fields
}

fn fetch_month(
    http: &Http,
    year: i32,
    month: u32,
) -> Result<Option<Vec<Vec<String>>>, HttpError> {
    let url = format!("{PAGE_URL}?year={year}&month={month}");
    let page = http.get(&url)?;
    let item_count = parse_item_count(&page).map_err(parse_error)?;

    if item_count == 0 {
        return Ok(None);
    }

    let mut fields = read_form_fields(&page);

    // The page, its form and the answer are large, so each one goes as soon as it is used.
    drop(page);
    set_field(&mut fields, "__CALLBACKID", GRID_ID);
    set_field(
        &mut fields,
        "__CALLBACKPARAM",
        &format!(
            "c0:KV|2;[];GB|{};{};",
            SHOW_ALL_ROWS_COMMAND.len(),
            SHOW_ALL_ROWS_COMMAND
        ),
    );

    let callback = http.post_form(&url, &fields)?;

    drop(fields);

    let rows = parse_callback_rows(&callback).map_err(parse_error)?;

    if rows.len() != item_count {
        return Err(parse_error(format!(
            "{}-{month:02}: the page lists {item_count} funds but the callback returned {}",
            year,
            rows.len()
        )));
    }

    Ok(Some(rows))
}

pub fn choose_months(window_months: &[String], stored_months: &HashSet<String>) -> Vec<String> {
    let mut refreshed: Vec<String> = stored_months.iter().cloned().collect();
    refreshed.sort();
    let refreshed: HashSet<String> = refreshed
        .into_iter()
        .rev()
        .take(REFRESHED_MONTHS)
        .collect();

    window_months
        .iter()
        .filter(|month| !stored_months.contains(*month) || refreshed.contains(*month))
        .cloned()
        .collect()
}

fn stored_months() -> Result<HashSet<String>, String> {
    let mut months = HashSet::new();

    if !std::path::Path::new(DATA_DIR).exists() {
        return Ok(months);
    }

    for entry in fs::read_dir(DATA_DIR).map_err(|error| format!("{DATA_DIR}: {error}"))? {
        let entry = entry.map_err(|error| format!("{DATA_DIR}: {error}"))?;
        let name = entry.file_name().to_string_lossy().to_string();

        if let Some(month) = name.strip_suffix(".csv") {
            months.insert(month.to_string());
        }
    }

    Ok(months)
}

pub fn run() -> Result<bool, String> {
    fs::create_dir_all(DATA_DIR).map_err(|error| format!("{DATA_DIR}: {error}"))?;

    let http = Http::new(REQUEST_TIMEOUT_MS, REQUEST_PAUSE_MS, MAX_PAGE_BYTES);
    let stored = stored_months()?;
    let window = months_in_window(Utc::now().date_naive());
    let months = choose_months(&window, &stored);
    let mut failures = Vec::new();
    let mut network_failures = 0usize;

    for month in &months {
        let (year, number) = month_year(month);

        match fetch_month(&http, year, number) {
            Ok(Some(mut rows)) => {
                sort_by_name(&mut rows);
                write_csv_atomic(&format!("{DATA_DIR}/{month}.csv"), &HEADER, &rows)?;
                println!("{month}: {} funds", rows.len());
            }
            Ok(None) => println!("{month}: not published yet"),
            Err(error) => {
                if error.status.is_none() {
                    network_failures += 1;
                }

                failures.push(format!("{month}: {error}"));
            }
        }
    }

    println!("{} requests", http.count());

    if !months.is_empty() && network_failures == months.len() {
        println!(
            "::warning::OJK did not answer from this network ({}), so it was skipped and no data changed.",
            failures.first().map(String::as_str).unwrap_or("no answer")
        );

        return Ok(false);
    }

    if !failures.is_empty() {
        eprintln!("{} months failed:\n{}", failures.len(), failures.join("\n"));

        return Ok(true);
    }

    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    const CALLBACK: &str = include_str!("../../scrapers/fixtures/ojk-callback.txt");

    #[test]
    fn callback_rows_are_plain_numbers() {
        let rows = parse_callback_rows(CALLBACK).unwrap();

        assert_eq!(rows.len(), 4);
        assert_eq!(
            rows[0],
            vec![
                "Allianz Global Investors Asset Management Indonesia, PT",
                "BANK CENTRAL ASIA - CUSTODY, Tbk, PT",
                "REKSA DANA TERPROTEKSI ALLIANZ CAPITAL PROTECTED FUND 62",
                "Capital Protected Fund",
                "IDR",
                "514581765130.65",
                "500361000",
            ]
        );
    }

    #[test]
    fn zero_and_usd_rows_keep_their_numbers() {
        let rows = parse_callback_rows(CALLBACK).unwrap();

        assert_eq!(rows[1][4..], ["IDR", "0", "0"]);
        assert_eq!(rows[2][4..], ["USD", "155566692296.16", "7962715.85"]);
    }

    #[test]
    fn entities_are_decoded() {
        assert_eq!(
            parse_callback_rows(CALLBACK).unwrap()[3][2],
            "REKSA DANA TERPROTEKSI ALLIANZ R&D FUND 'X'"
        );
    }

    #[test]
    fn wrong_cell_count_is_an_error() {
        assert!(
            parse_callback_rows(r#"<tr id="g_DXDataRow0" class="x"><td>a</td><td>b</td></tr>"#)
                .is_err()
        );
    }

    #[test]
    fn item_count_and_empty_month() {
        assert_eq!(parse_item_count("<b>Page 1 of 214 (2136 items)</b>").unwrap(), 2136);
        assert_eq!(parse_item_count("<b>Page 1 of 0 (0 items)</b>").unwrap(), 0);
        assert!(parse_item_count("<html>Error</html>").is_err());
    }

    #[test]
    fn the_window_ends_last_month() {
        let months = months_in_window(chrono::NaiveDate::from_ymd_opt(2026, 10, 9).unwrap());

        assert_eq!(months.len(), 36);
        assert_eq!(months[0], "2023-10");
        assert_eq!(months[35], "2026-09");
    }

    #[test]
    fn fetches_missing_months_and_the_newest_two_stored() {
        let window = ["2026-06", "2026-07", "2026-08", "2026-09"]
            .map(ToOwned::to_owned);
        let stored: HashSet<String> = ["2026-06", "2026-07", "2026-08"].map(ToOwned::to_owned).into();

        assert_eq!(
            choose_months(&window, &HashSet::new()),
            window.to_vec()
        );
        assert_eq!(
            choose_months(&window, &stored),
            vec!["2026-07", "2026-08", "2026-09"]
        );
        assert_eq!(
            choose_months(&window, &window.iter().cloned().collect()),
            vec!["2026-08", "2026-09"]
        );
    }
}
