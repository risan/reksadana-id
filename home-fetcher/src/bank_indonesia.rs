//! Bank Indonesia's exchange rates, policy rate and inflation: the same rows as scrapers/macro.js.
//! Only for files that exist already; `npm run scrape:macro` makes the first ones with the whole history.
//! The deposit rates are only here, because GitHub cannot reach them. Their table always has the whole history.

use std::collections::BTreeMap;
use std::fs;
use std::io::Cursor;

use calamine::{Data, Reader, Xls};
use chrono::{Days, NaiveDate, Utc};

use crate::util::{decode_html, month_key, Http};

const DATA_DIR: &str = "data/macro";
const JISDOR_URL: &str = "https://www.bi.go.id/biwebservice/wskursbi.asmx/getSubKursJisdor3";
const KURS_LOKAL_URL: &str = "https://www.bi.go.id/biwebservice/wskursbi.asmx/getSubKursLokal3";
const BI_RATE_URL: &str = "https://www.bi.go.id/id/statistik/indikator/bi-rate.aspx";
const INFLATION_URL: &str = "https://www.bi.go.id/id/statistik/indikator/data-inflasi.aspx";
const DEPOSIT_RATES_URL: &str = "https://www.bi.go.id/SEKI/tabel/TABEL1_28.xls";
const DEPOSIT_TERMS: [&str; 5] = ["1 Bulan", "3 Bulan", "6 Bulan", "12 Bulan", "24 Bulan"];
// The names of the groups of banks stand before this column.
const FIRST_MONTH_COLUMN: usize = 3;
const CURRENCIES: [&str; 5] = ["SGD", "GBP", "EUR", "CHF", "MYR"];
const MONTHS: [&str; 12] = [
    "januari", "februari", "maret", "april", "mei", "juni", "juli", "agustus", "september",
    "oktober", "november", "desember",
];
// Bank Indonesia lists 0.00 % for 2002-12, before a change over a year exists.
const FIRST_INFLATION_MONTH: &str = "2003-01";
// Bank Indonesia can correct the last days, so they are asked for again.
const RECENT_DAYS: u64 = 30;
const REQUEST_PAUSE_MS: u64 = 1_000;
const REQUEST_TIMEOUT_MS: u64 = 60_000;

/// The lines of a file by their date, which is the first field.
type Rows = BTreeMap<String, String>;

/// The text inside every `<tag ...>...</tag>`. A regex engine would need more memory than the page itself.
fn elements<'a>(text: &'a str, tag: &str) -> impl Iterator<Item = &'a str> {
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let mut rest = text;

    std::iter::from_fn(move || {
        let tag_start = &rest[rest.find(&open)?..];
        let inner = &tag_start[tag_start.find('>')? + 1..];
        let end = inner.find(&close)?;

        rest = &inner[end + close.len()..];

        Some(&inner[..end])
    })
}

fn field<'a>(table: &'a str, name: &str) -> Option<&'a str> {
    elements(table, name).next().map(str::trim)
}

fn number(table: &str, name: &str) -> Option<f64> {
    field(table, name)?.parse().ok()
}

fn day(table: &str, name: &str) -> Option<String> {
    let date = field(table, name)?.get(..10)?;

    NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?;

    Some(date.to_string())
}

/// JISDOR, the official dollar rate. Its buy and sell rate are equal.
fn parse_jisdor(xml: &str) -> Rows {
    elements(xml, "Table")
        .filter_map(|table| {
            let date = day(table, "tgl_subkursasing")?;
            let buy = number(table, "beli_subkursasing")?;
            let sell = number(table, "jual_subkursasing")?;

            (sell > 0.0 && buy <= sell).then(|| (date.clone(), format!("{date},{sell}")))
        })
        .collect()
}

fn round4(value: f64) -> f64 {
    (value * 10_000.0).round() / 10_000.0
}

/// The transaction rates: the middle of buy and sell, per one unit of the currency.
fn parse_kurs_lokal(xml: &str) -> Rows {
    elements(xml, "Table")
        .filter_map(|table| {
            let date = day(table, "tgl_subkurslokal")?;
            let unit = number(table, "nil_subkurslokal")?;
            let raw_buy = number(table, "beli_subkurslokal")?;
            let raw_sell = number(table, "jual_subkurslokal")?;

            // Bank Indonesia has typing errors: a buy rate above the sell rate.
            if !(unit > 0.0 && raw_buy > 0.0 && raw_sell >= raw_buy) {
                return None;
            }

            let buy = round4(raw_buy / unit);
            let sell = round4(raw_sell / unit);
            let middle = round4((buy + sell) / 2.0);

            Some((date.clone(), format!("{date},{middle},{buy},{sell}")))
        })
        .collect()
}

/// The rows of a page's table: a date of `date_words` words ("23 September 2026" or "Agustus 2026") and a percentage.
/// Both are found by what they look like, because the columns change now and then.
fn parse_percentages(html: &str, date_words: usize) -> Rows {
    elements(html, "tr")
        .filter_map(|row| {
            let cells: Vec<String> = elements(row, "td").map(cell_text).collect();
            let date = cells.iter().find_map(|cell| parse_date(cell, date_words))?;
            let percent: f64 = cells
                .iter()
                .find(|cell| cell.contains('%'))?
                .replace('%', "")
                .replace(',', ".")
                .trim()
                .parse()
                .ok()?;

            percent.is_finite().then(|| (date.clone(), format!("{date},{percent}")))
        })
        .collect()
}

fn parse_inflation(html: &str) -> Rows {
    parse_percentages(html, 2).split_off(FIRST_INFLATION_MONTH)
}

fn cell_text(cell: &str) -> String {
    let mut text = String::new();
    let mut in_tag = false;

    for character in cell.chars() {
        match character {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => text.push(character),
            _ => {}
        }
    }

    decode_html(&text)
}

fn parse_date(text: &str, date_words: usize) -> Option<String> {
    let words: Vec<&str> = text.split_whitespace().collect();

    if words.len() != date_words {
        return None;
    }

    let year: i32 = Some(words[date_words - 1]).filter(|year| year.len() == 4)?.parse().ok()?;
    let name = words[date_words - 2].to_lowercase();
    let month = MONTHS.iter().position(|month| *month == name)? as u32 + 1;

    if date_words == 2 {
        return Some(month_key(year, month));
    }

    NaiveDate::from_ymd_opt(year, month, words[0].parse().ok()?).map(|date| date.to_string())
}

/// The month of "Jan", "Mei" or "Okt*". The sheets mix Indonesian and English names.
fn month_of(label: &str) -> Option<u32> {
    let short = label.trim().to_lowercase().chars().take(3).collect::<String>();
    let position = match short.as_str() {
        "may" => Some(4),
        "aug" => Some(7),
        "oct" => Some(9),
        "dec" => Some(11),
        _ => MONTHS.iter().position(|month| !short.is_empty() && month.starts_with(&short)),
    };

    position.map(|index| index as u32 + 1)
}

fn cell_name(cell: &Data) -> &str {
    match cell {
        Data::String(text) => text.trim(),
        _ => "",
    }
}

/// Excel can store a whole number, such as a rate of 5, as an integer.
fn cell_number(cell: &Data) -> Option<f64> {
    match cell {
        Data::Float(number) => Some(*number),
        Data::Int(number) => Some(*number as f64),
        _ => None,
    }
}

/// The average rates of all commercial banks ("Bank Umum") in one sheet, a line per month with a field per term.
fn parse_deposit_sheet(rows: &[&[Data]]) -> Result<Rows, String> {
    let month_row = rows
        .iter()
        .position(|row| row.get(FIRST_MONTH_COLUMN).is_some_and(|cell| cell_name(cell) == "Jan"))
        .filter(|index| *index > 0)
        .ok_or("no row of months")?;
    let year_labels = rows[month_row - 1];
    let mut year = cell_number(&year_labels[FIRST_MONTH_COLUMN]).ok_or("no year above the first month")? as i32;
    let name_of = |row: &[Data]| row[..FIRST_MONTH_COLUMN].iter().map(cell_name).find(|name| !name.is_empty()).map(str::to_string);
    let banks_row = rows
        .iter()
        .position(|row| name_of(row).as_deref() == Some("Bank Umum"))
        .ok_or("no group Bank Umum")?;
    let terms = rows
        .get(banks_row + 1..=banks_row + DEPOSIT_TERMS.len())
        .filter(|terms| terms.iter().zip(DEPOSIT_TERMS).all(|(row, term)| name_of(row).as_deref() == Some(term)))
        .ok_or("other terms than expected")?;
    let mut found = Rows::new();
    let mut previous = 0;

    for column in FIRST_MONTH_COLUMN..rows[month_row].len() {
        let label = cell_name(&rows[month_row][column]);

        // After each December, its column is there again without a name.
        if label.is_empty() {
            continue;
        }

        let month = month_of(label).ok_or_else(|| format!("unknown month {label}"))?;

        if month != previous % 12 + 1 {
            return Err(format!("{label} does not follow month {previous} of {year}"));
        }

        if previous == 12 {
            year += 1;
        }

        previous = month;

        // Not every year has its number above January, so the months are counted. A number that is there must agree.
        if cell_number(&year_labels[column]).is_some_and(|number| number as i32 != year) {
            return Err(format!("{label} is not in {year}"));
        }

        let rates: Vec<String> = terms
            .iter()
            .map(|row| cell_number(&row[column]).filter(|rate| *rate > 0.0).map_or(String::new(), |rate| rate.to_string()))
            .collect();

        // A month that is not out yet.
        if rates.iter().all(String::is_empty) {
            continue;
        }

        let key = month_key(year, month);

        found.insert(key.clone(), format!("{key},{}", rates.join(",")));
    }

    Ok(found)
}

/// Every month of table I.28. The sheets overlap, and the last one is the newest.
fn parse_deposit_rates(workbook: Vec<u8>) -> Result<Rows, String> {
    let mut workbook: Xls<_> = Xls::new(Cursor::new(workbook)).map_err(|error| error.to_string())?;
    let mut found = Rows::new();

    for name in workbook.sheet_names() {
        let sheet = workbook.worksheet_range(&name).map_err(|error| format!("sheet {name}: {error}"))?;
        let rows: Vec<&[Data]> = sheet.rows().collect();

        found.extend(parse_deposit_sheet(&rows).map_err(|error| format!("sheet {name}: {error}"))?);
    }

    Ok(found)
}

fn newest_date(stored: &str) -> &str {
    stored
        .trim_end()
        .rsplit('\n')
        .next()
        .and_then(|line| line.split(',').next())
        .unwrap_or_default()
}

/// The stored text with the new rows in it. The files are sorted, so only the lines from the oldest new row on move.
fn merge(stored: &str, mut fresh: Rows) -> String {
    let Some(oldest) = fresh.keys().next().cloned() else {
        return stored.to_string();
    };
    let header_end = stored.find('\n').map_or(stored.len(), |index| index + 1);
    let mut kept_end = header_end;

    for line in stored[header_end..].split_inclusive('\n') {
        if line.split(',').next().unwrap_or_default() >= oldest.as_str() {
            break;
        }

        kept_end += line.len();
    }

    for line in stored[kept_end..].lines() {
        let date = line.split(',').next().unwrap_or_default();

        fresh
            .entry(date.to_string())
            .or_insert_with(|| line.to_string());
    }

    let mut merged = stored[..kept_end].trim_end().to_string();

    merged.push('\n');

    for line in fresh.values() {
        merged.push_str(line);
        merged.push('\n');
    }

    merged
}

fn accept(body: String) -> Result<String, String> {
    // The firewall answers with HTTP 200 and this page.
    if body.contains("Akses Ditolak") {
        return Err("Bank Indonesia refuses requests from this network".to_string());
    }

    Ok(body)
}

fn update<F>(file: &str, fetch_rows: F) -> Result<(), String>
where
    F: FnOnce(&str) -> Result<Rows, String>,
{
    let path = format!("{DATA_DIR}/{file}");
    let stored = fs::read_to_string(&path).map_err(|error| format!("{path}: {error}"))?;
    let fresh = fetch_rows(newest_date(&stored))?;

    if fresh.is_empty() {
        return Err("the answer has no rows".to_string());
    }

    let merged = merge(&stored, fresh);

    if merged != stored {
        let temporary = format!("{path}.tmp");

        fs::write(&temporary, &merged).map_err(|error| format!("{temporary}: {error}"))?;
        fs::rename(&temporary, &path).map_err(|error| format!("{path}: {error}"))?;
    }

    println!("{file}: newest {}", newest_date(&merged));

    Ok(())
}

/// Returns whether a series failed, like the other sources.
pub fn run() -> bool {
    let http = Http::new(REQUEST_TIMEOUT_MS, REQUEST_PAUSE_MS);
    let today = Utc::now().date_naive();
    let recent_start = (today - Days::new(RECENT_DAYS)).to_string();
    let today = today.to_string();
    // The names of the two date fields differ only in their capitals.
    let fetch_rates = |url: &str, currency: &str, start: &str, end: &str, newest: &str| {
        // After a longer pause, everything since the newest stored day.
        let first = newest.min(recent_start.as_str());
        let fields = [("mts", currency), (start, first), (end, today.as_str())]
            .map(|(name, value)| (name.to_string(), value.to_string()));

        http.post_form(url, &fields)
            .map_err(|error| error.to_string())
            .and_then(accept)
    };
    let fetch_page = |url: &str| http.get(url).map_err(|error| error.to_string()).and_then(accept);
    let mut results = vec![(
        "USD/IDR".to_string(),
        update("usd-idr.csv", |newest| {
            fetch_rates(JISDOR_URL, "USD", "startDate", "endDate", newest).map(|xml| parse_jisdor(&xml))
        }),
    )];

    for currency in CURRENCIES {
        let file = format!("{}-idr.csv", currency.to_lowercase());

        results.push((
            format!("{currency}/IDR"),
            update(&file, |newest| {
                fetch_rates(KURS_LOKAL_URL, currency, "startdate", "enddate", newest)
                    .map(|xml| parse_kurs_lokal(&xml))
            }),
        ));
    }

    results.push((
        "BI-Rate".to_string(),
        update("bi-rate.csv", |_| fetch_page(BI_RATE_URL).map(|html| parse_percentages(&html, 3))),
    ));
    results.push((
        "Inflation".to_string(),
        update("inflation.csv", |_| fetch_page(INFLATION_URL).map(|html| parse_inflation(&html))),
    ));
    results.push((
        "Deposit rates".to_string(),
        update("deposit-rates.csv", |_| {
            http.get_bytes(DEPOSIT_RATES_URL).map_err(|error| error.to_string()).and_then(parse_deposit_rates)
        }),
    ));

    println!("{} requests", http.count());

    let mut failed = false;

    for (name, result) in results {
        if let Err(error) = result {
            eprintln!("{name}: {error}");
            failed = true;
        }
    }

    failed
}

#[cfg(test)]
mod tests {
    use super::*;

    const JISDOR: &str = include_str!("../../scrapers/fixtures/jisdor.xml");
    const KURS_LOKAL: &str = include_str!("../../scrapers/fixtures/kurs-lokal.xml");
    const BI_RATE: &str = include_str!("../../scrapers/fixtures/bi-rate.html");
    const INFLATION: &str = include_str!("../../scrapers/fixtures/inflation.html");

    // Made-up rates in the two layouts of the table.
    const DEPOSIT_RATES: &[u8] = include_bytes!("../../scrapers/fixtures/deposit-rates.xls");

    fn lines(rows: Rows) -> Vec<String> {
        rows.into_values().collect()
    }

    // The expected rows are those of scrapers/macro.test.js, oldest first.
    #[test]
    fn reads_the_same_rows_as_the_js() {
        assert_eq!(lines(parse_jisdor(JISDOR)), ["2026-10-08,17890.5", "2026-10-09,17884"]);
        assert_eq!(
            lines(parse_kurs_lokal(KURS_LOKAL)),
            ["2026-12-15,119,118,120", "2026-12-16,14182.535,14111.08,14253.99"]
        );
        assert_eq!(
            lines(parse_percentages(BI_RATE, 3)),
            ["2026-06-18,5.75", "2026-07-22,5.75", "2026-08-19,5.75", "2026-09-23,5.75"]
        );
        assert_eq!(lines(parse_inflation(INFLATION)), ["2003-01,8.68", "2026-07,2.88", "2026-08,3.19"]);
    }

    #[test]
    fn skips_a_buy_rate_above_the_sell_rate() {
        let table = "<Table x=\"1\"><nil_subkurslokal>1</nil_subkurslokal><beli_subkurslokal>3998.06</beli_subkurslokal>\
            <jual_subkurslokal>3030.49</jual_subkurslokal><tgl_subkurslokal>2009-04-15T00:00:00</tgl_subkurslokal></Table>";

        assert!(parse_kurs_lokal(table).is_empty());
    }

    #[test]
    fn merges_new_and_corrected_days_and_keeps_the_others() {
        let stored = "date,rate\n2026-01-01,1\n2026-01-02,2\n2026-01-03,3\n";
        let fresh = Rows::from([
            ("2026-01-02".into(), "2026-01-02,2.5".into()),
            ("2026-01-04".into(), "2026-01-04,4".into()),
        ]);

        assert_eq!(newest_date(stored), "2026-01-03");
        assert_eq!(
            merge(stored, fresh),
            "date,rate\n2026-01-01,1\n2026-01-02,2.5\n2026-01-03,3\n2026-01-04,4\n"
        );
        assert_eq!(merge(stored, Rows::new()), stored);
        assert_eq!(
            merge("date,rate\n2026-01-01,1", Rows::from([("2026-01-02".into(), "2026-01-02,2".into())])),
            "date,rate\n2026-01-01,1\n2026-01-02,2\n"
        );
    }

    #[test]
    fn reads_the_deposit_rates_of_all_commercial_banks() {
        let rows = lines(parse_deposit_rates(DEPOSIT_RATES.to_vec()).unwrap());

        assert_eq!(rows.len(), 14);
        // The bank writes 0 where it has no rate.
        assert_eq!(rows[0], "2023-01,10,11,12,13,");
        assert_eq!(rows[11], "2023-12,10.11,11.11,12.11,13.11,14.11");
        // Two sheets have these months, and the newer sheet counts.
        assert_eq!(rows[12..], ["2024-01,4.83751,5.5,5.6,5.7,5.8", "2024-02,4.8,5.4,5.5,5.6,5.7"]);
    }

    #[test]
    fn a_deposit_table_that_changed_is_an_error() {
        let text = |value: &str| Data::String(value.to_string());
        let sheet = |second_month: &str, second_year: f64, last_term: &str| {
            let mut rows = vec![
                vec![Data::Empty, Data::Empty, Data::Empty, Data::Float(2025.0), Data::Float(second_year)],
                vec![Data::Empty, Data::Empty, Data::Empty, text("Jan"), text(second_month)],
                vec![Data::Empty, Data::Empty, text("Bank Umum"), Data::Empty, Data::Empty],
            ];

            for term in ["1 Bulan", "3 Bulan", "6 Bulan", "12 Bulan", last_term] {
                rows.push(vec![Data::Empty, Data::Empty, text(term), Data::Float(5.0), Data::Float(6.0)]);
            }

            parse_deposit_sheet(&rows.iter().map(Vec::as_slice).collect::<Vec<_>>())
        };

        assert_eq!(lines(sheet("Feb*", 2025.0, "24 Bulan").unwrap()), ["2025-01,5,5,5,5,5", "2025-02,6,6,6,6,6"]);
        assert!(sheet("Mar", 2025.0, "24 Bulan").is_err());
        assert!(sheet("Feb", 2026.0, "24 Bulan").is_err());
        assert!(sheet("Feb", 2025.0, "36 Bulan").is_err());
        assert!(parse_deposit_rates(b"<h1>Akses Ditolak</h1>".to_vec()).is_err());
    }

    #[test]
    fn a_refusal_is_an_error() {
        assert!(accept("<h1>Akses Ditolak</h1>".to_string()).is_err());
    }
}
