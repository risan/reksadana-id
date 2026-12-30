//! Bank Indonesia's exchange rates, policy rate and inflation: the same rows as scrapers/macro.js.
//! Only for files that exist already; `npm run scrape:macro` makes the first ones with the whole history.
//! The deposit rates are only here, because GitHub cannot reach them. Their table always has the whole history.

use std::collections::BTreeMap;
use std::fs;
use std::io::Cursor;

use calamine::{Data, Reader, Xls, XlsOptions};
use chrono::{Days, NaiveDate, Utc};

use crate::util::{decode_html, month_key, month_year, Http};

const DATA_DIR: &str = "data/macro";
const JISDOR_URL: &str = "https://www.bi.go.id/biwebservice/wskursbi.asmx/getSubKursJisdor3";
const KURS_LOKAL_URL: &str = "https://www.bi.go.id/biwebservice/wskursbi.asmx/getSubKursLokal3";
const BI_RATE_URL: &str = "https://www.bi.go.id/id/statistik/indikator/bi-rate.aspx";
const INFLATION_URL: &str = "https://www.bi.go.id/id/statistik/indikator/data-inflasi.aspx";
const DEPOSIT_RATES_URL: &str = "https://www.bi.go.id/SEKI/tabel/TABEL1_28.xls";
const DEPOSIT_TERMS: [&str; 5] = ["1 Bulan", "3 Bulan", "6 Bulan", "12 Bulan", "24 Bulan"];
// The table has 210 kB and 25,000 cells. The container has little memory, so a much larger one is refused.
const MAX_DEPOSIT_BYTES: u64 = 500_000;
const MAX_DEPOSIT_CELLS: usize = 50_000;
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
// The pages have 0.7 MB.
const MAX_PAGE_BYTES: u64 = 2_000_000;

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

/// "Jan", "Mei" or "Okt*": a star marks a provisional rate.
fn month_of(label: &str) -> Option<u32> {
    let month = match label.trim_end_matches('*').trim_end() {
        "Jan" => 1,
        "Feb" => 2,
        "Mar" => 3,
        "Apr" => 4,
        "May" | "Mei" => 5,
        "Jun" => 6,
        "Jul" => 7,
        "Aug" | "Agu" | "Agt" | "Ags" => 8,
        "Sep" => 9,
        "Oct" | "Okt" => 10,
        "Nov" => 11,
        "Dec" | "Des" => 12,
        _ => return None,
    };

    Some(month)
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

fn is_blank(cell: &Data) -> bool {
    match cell {
        Data::Empty => true,
        Data::String(text) => text.trim().is_empty(),
        _ => false,
    }
}

fn row_name<'a>(row: &'a [Data]) -> &'a str {
    row[..FIRST_MONTH_COLUMN].iter().map(cell_name).find(|name| !name.is_empty()).unwrap_or_default()
}

/// The average rates of all commercial banks ("Bank Umum") in one sheet, a line per month with a field per term.
/// The table has been regular since 1990, so everything that is not as expected is an error.
fn parse_deposit_sheet(rows: &[&[Data]]) -> Result<Rows, String> {
    let title = rows.first().and_then(|row| row.first()).map(cell_name).unwrap_or_default();

    if !title.starts_with("I.28 ") || !title.contains("BERJANGKA RUPIAH") {
        return Err(format!("another title: {title}"));
    }

    let month_row = rows
        .iter()
        .position(|row| row.get(FIRST_MONTH_COLUMN).is_some_and(|cell| cell_name(cell) == "Jan"))
        .ok_or("no row of months")?;
    let months = rows[month_row];
    let years = rows[month_row - 1];
    let mut banks = (0..rows.len()).filter(|index| row_name(rows[*index]) == "Bank Umum");
    let (Some(banks_row), None) = (banks.next(), banks.next()) else {
        return Err("not exactly one group Bank Umum".to_string());
    };
    let terms = rows
        .get(banks_row + 1..=banks_row + DEPOSIT_TERMS.len())
        .filter(|terms| terms.iter().zip(DEPOSIT_TERMS).all(|(row, term)| row_name(row) == term))
        .ok_or("other terms than expected")?;
    let last_column = months.iter().rposition(|cell| !is_blank(cell)).unwrap_or(FIRST_MONTH_COLUMN);
    let mut year = cell_number(&years[FIRST_MONTH_COLUMN])
        .filter(|year| year.fract() == 0.0)
        .ok_or("no year above the first month")?;
    let mut previous = 0;
    let mut found = Rows::new();
    let mut not_out_yet = false;

    for column in FIRST_MONTH_COLUMN..=last_column {
        let no_rates = terms.iter().all(|row| is_blank(&row[column]));

        if is_blank(&months[column]) {
            // After each December its column is there again without a name, and once an empty one.
            if no_rates || terms.iter().all(|row| row[column] == row[column - 1]) {
                continue;
            }

            return Err(format!("rates without a month in column {column}"));
        }

        let label = cell_name(&months[column]);
        let month = month_of(label).ok_or_else(|| format!("unknown month in column {column}"))?;

        if month != previous % 12 + 1 {
            return Err(format!("{label} does not follow month {previous} of {year}"));
        }

        if previous == 12 {
            year += 1.0;
        }

        previous = month;

        // Not every year has its number above January, so the months are counted. A number that is there must agree.
        if !is_blank(&years[column]) && cell_number(&years[column]) != Some(year) {
            return Err(format!("{label} is not in {year}"));
        }

        if no_rates {
            not_out_yet = true;
            continue;
        }

        let key = month_key(year as i32, month);
        let rates: Vec<String> = terms
            .iter()
            .filter_map(|row| cell_number(&row[column]).filter(|rate| *rate > 0.0))
            .map(|rate| rate.to_string())
            .collect();

        if not_out_yet || rates.len() != DEPOSIT_TERMS.len() {
            return Err(format!("a rate is missing in or before {key}"));
        }

        found.insert(key.clone(), format!("{key},{}", rates.join(",")));
    }

    Ok(found)
}

/// Every month of table I.28, which must reach the newest stored month and have no gap.
fn parse_deposit_rates(workbook: Vec<u8>, stored_newest: &str, this_month: &str) -> Result<Rows, String> {
    let mut options = XlsOptions::default();
    options.max_cells = MAX_DEPOSIT_CELLS;

    let mut workbook: Xls<_> =
        Xls::new_with_options(Cursor::new(workbook), options).map_err(|error| error.to_string())?;
    let mut sheets = Vec::new();

    for name in workbook.sheet_names() {
        let sheet = workbook.worksheet_range(&name).map_err(|error| format!("sheet {name}: {error}"))?;
        let rows: Vec<&[Data]> = sheet.rows().collect();

        sheets.push(parse_deposit_sheet(&rows).map_err(|error| format!("sheet {name}: {error}"))?);
    }

    // The sheets overlap, and the one with the newest month has the newest figures.
    sheets.sort_by(|left, right| left.keys().next_back().cmp(&right.keys().next_back()));

    let found: Rows = sheets.into_iter().flatten().collect();
    let newest = found.keys().next_back().map(String::as_str).unwrap_or_default();

    if newest < stored_newest || newest > this_month {
        return Err(format!("the newest month is {newest}, and {stored_newest} is stored"));
    }

    let months: Vec<u32> = found
        .keys()
        .map(|key| month_year(key))
        .map(|(year, month)| year as u32 * 12 + month)
        .collect();

    if months.windows(2).any(|pair| pair[1] != pair[0] + 1) {
        return Err("a month is missing".to_string());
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
    let http = Http::new(REQUEST_TIMEOUT_MS, REQUEST_PAUSE_MS, MAX_PAGE_BYTES);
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
        update("deposit-rates.csv", |newest| {
            http.get_bytes(DEPOSIT_RATES_URL, MAX_DEPOSIT_BYTES)
                .map_err(|error| error.to_string())
                .and_then(|workbook| parse_deposit_rates(workbook, newest, &today[..7]))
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
        let rows = lines(parse_deposit_rates(DEPOSIT_RATES.to_vec(), "2024-01", "2024-04").unwrap());

        assert_eq!(rows.len(), 14);
        assert_eq!(rows[0], "2023-01,10,11,12,13,14");
        assert_eq!(rows[11], "2023-12,10.11,11.11,12.11,13.11,14.11");
        // Both sheets have January. The one that goes on longer counts, although it is the first one here.
        assert_eq!(rows[12..], ["2024-01,4.83751,5.5,5.6,5.7,5.8", "2024-02,4.8,5.4,5.5,5.6,5.7"]);
    }

    #[test]
    fn a_deposit_table_from_another_time_is_an_error() {
        assert!(parse_deposit_rates(DEPOSIT_RATES.to_vec(), "2024-03", "2024-04").is_err());
        assert!(parse_deposit_rates(DEPOSIT_RATES.to_vec(), "2024-01", "2024-01").is_err());
        assert!(parse_deposit_rates(b"<h1>Akses Ditolak</h1>".to_vec(), "2024-01", "2024-04").is_err());
    }

    #[test]
    fn a_deposit_sheet_that_changed_is_an_error() {
        let text = |value: &str| Data::String(value.to_string());
        let good = || {
            let mut rows = vec![vec![Data::Empty; 7]; 10];

            rows[0][0] = text("I.28 SUKU BUNGA SIMPANAN BERJANGKA RUPIAH");
            rows[1][3] = Data::Float(2025.0);
            rows[3][2] = text("Bank Umum");

            for (index, month) in ["Jan", "Feb", "Mar*", "Apr"].iter().enumerate() {
                rows[2][3 + index] = text(month);
            }

            for (index, term) in DEPOSIT_TERMS.iter().enumerate() {
                rows[4 + index][2] = text(term);

                // April is not out yet.
                for column in 3..6 {
                    rows[4 + index][column] = Data::Int(column as i64);
                }
            }

            rows
        };
        let parse = |rows: &[Vec<Data>]| parse_deposit_sheet(&rows.iter().map(Vec::as_slice).collect::<Vec<_>>());

        assert_eq!(lines(parse(&good()).unwrap()), ["2025-01,3,3,3,3,3", "2025-02,4,4,4,4,4", "2025-03,5,5,5,5,5"]);

        for (row, column, value) in [
            (0, 0, text("I.29 SUKU BUNGA SIMPANAN BERJANGKA VALUTA ASING")),
            (1, 3, Data::Float(2025.5)),
            (1, 3, Data::Empty),
            (1, 4, Data::Float(2026.0)),
            (1, 4, text("2026")),
            (2, 4, text("Mar")),
            (2, 4, text("F")),
            (2, 4, Data::Float(2.0)),
            (2, 4, Data::Empty),
            (9, 2, text("Bank Umum")),
            (3, 2, text("Bank Persero")),
            (8, 2, text("36 Bulan")),
            (4, 4, Data::Empty),
            (4, 4, Data::Float(0.0)),
            (5, 4, text("n.a.")),
        ] {
            let mut rows = good();

            rows[row][column] = value.clone();
            assert!(parse(&rows).is_err(), "row {row}, column {column}: {value:?}");
        }

        // A whole month without rates before one with rates.
        let mut rows = good();

        for row in &mut rows[4..9] {
            row[4] = Data::Empty;
        }

        assert!(parse(&rows).is_err());
    }

    #[test]
    fn a_refusal_is_an_error() {
        assert!(accept("<h1>Akses Ditolak</h1>".to_string()).is_err());
    }
}
