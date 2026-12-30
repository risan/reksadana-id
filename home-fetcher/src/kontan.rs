use std::collections::BTreeMap;
use std::fs;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Instant;

use crate::util::{
    decode_html, match_bibit_symbols, merge_rows_by_date, read_aliases, read_csv_columns, read_csv_rows,
    report_failures, run_pool, write_csv_atomic, FundInfo, Http, HttpError,
};

const BASE_URL: &str = "https://pusatdata.kontan.co.id";
const DATA_DIR: &str = "data/kontan";
const BIBIT_FUNDS_FILE: &str = "data/bibit/funds.csv";
const ALIASES_FILE: &str = "scrapers/fund-aliases.json";
// Kontan starts returning 403 above roughly 20 requests/second; 4 workers at 50 ms hit that
// on the 1-core container (30 req/s). 3 workers at 100 ms stays near 16 req/s and still beats 2/100.
const CONCURRENCY: usize = 3;
const REQUEST_DELAY_MS: u64 = 100;
const REQUEST_TIMEOUT_MS: u64 = 30_000;
const FUND_HEADER: [&str; 7] = [
    "kontan_id",
    "name",
    "manager",
    "category",
    "nav_date",
    "nav",
    "bibit_symbol",
];
const NAV_HEADER: [&str; 2] = ["date", "nav"];
const FIRST_SCAN_END_ID: u64 = 18_000;
const LOOKAHEAD_IDS: u64 = 500;
const SCAN_CHUNK_SIZE: u64 = 1_000;
const MAX_FORBIDDEN_IN_A_ROW: usize = 25;
const PROBE_ID: u64 = 8;

/// Whether the script has `var <name> = new Array()`.
fn has_empty_array(html: &str, name: &str) -> bool {
    html.match_indices(name).any(|(start, _)| {
        let before = &html[..start];
        let empty = html[start + name.len()..]
            .trim_start()
            .strip_prefix('=')
            .and_then(|rest| rest.trim_start().strip_prefix("new Array("))
            .is_some_and(|rest| rest.trim_start().starts_with(')'));

        empty && before.ends_with(char::is_whitespace) && before.trim_end().ends_with("var")
    })
}

/// The text of every `<name>.push('text')`.
fn pushed<'a>(html: &'a str, name: &str) -> Vec<&'a str> {
    let call = format!("{name}.push(");

    html.match_indices(&call)
        .filter_map(|(start, _)| {
            let quoted = html[start + call.len()..].trim_start().strip_prefix(['\'', '"'])?;
            let (text, rest) = quoted.split_once(['\'', '"'])?;

            rest.trim_start().starts_with(')').then_some(text)
        })
        .collect()
}

fn is_date(text: &str) -> bool {
    text.len() == 10
        && text.bytes().enumerate().all(|(index, byte)| match index {
            4 | 7 => byte == b'-',
            _ => byte.is_ascii_digit(),
        })
}

/// The text of the `<div>` that comes next, whose class starts with `class`, and what follows that div.
fn next_div<'a>(html: &'a str, class: &str) -> Option<(&'a str, &'a str)> {
    let (_, inner) = html.trim_start().strip_prefix("<div class=\"")?.strip_prefix(class)?.split_once('>')?;
    let end = inner.find('<')?;

    Some((&inner[..end], inner[end..].strip_prefix("</div>")?))
}

#[derive(Debug)]
pub struct Chart {
    pub rows: Vec<(String, String)>,
    pub has_conflict: bool,
}

pub fn parse_chart(html: &str) -> Result<Chart, String> {
    if !has_empty_array(html, "pausecontent") || !has_empty_array(html, "data1") {
        return Err("Response is not a Kontan chart page".into());
    }

    let dates = pushed(html, "pausecontent");
    let values = pushed(html, "data1");

    if dates.len() != values.len() {
        return Err(format!(
            "Chart has {} dates but {} values",
            dates.len(),
            values.len()
        ));
    }

    let mut nav_by_date: BTreeMap<String, f64> = BTreeMap::new();
    let mut has_conflict = false;

    for (date, value) in dates.iter().zip(values.iter()) {
        if !is_date(date) {
            return Err(format!("Chart has an invalid date: \"{date}\""));
        }

        let nav: f64 = value.parse().unwrap_or(f64::NAN);

        if value.is_empty() || !nav.is_finite() || !(nav > 0.0) {
            continue;
        }

        if nav_by_date.get(*date).is_some_and(|stored| *stored != nav) {
            has_conflict = true;
        }

        nav_by_date.insert(date.to_string(), nav);
    }

    Ok(Chart {
        rows: nav_by_date
            .into_iter()
            .map(|(date, nav)| (date, format!("{nav}")))
            .collect(),
        has_conflict,
    })
}

pub fn parse_fund_page(html: &str) -> Result<(String, String, String), String> {
    // A block has a label and then a text in bold. The company's label is the name of the manager.
    let block = |opening: &str, is_label: fn(&str) -> bool| {
        html.match_indices(opening).find_map(|(start, _)| {
            let (_, content) = html[start..].split_once('>')?;
            let (label, rest) = next_div(content, "wrn_atas\"")?;
            let (text, _) = next_div(rest, "wrn_tbal")?;

            is_label(label).then_some((label, text))
        })
    };
    let missing = "Fund page has no manager, name, or category";
    let (manager, name) = block("<div class=\"wdt_perusahaan\">", |_| true).ok_or(missing)?;
    let (_, category) = block("<div class=\"wdt_jenis", |label| label == "Kategori").ok_or(missing)?;

    Ok((decode_html(manager), decode_html(name), decode_html(category)))
}

fn chart_url(id: u64) -> String {
    format!(
        "{BASE_URL}/reksadana/get_chart_product/?produk_id={id}&select=nab&periode=12&start_date=&end_date="
    )
}

fn fund_page_url(id: u64) -> String {
    format!("{BASE_URL}/reksadana/produk/{id}")
}

fn read_stored_funds() -> Result<BTreeMap<u64, FundInfo>, String> {
    let mut funds = BTreeMap::new();

    for row in read_csv_rows(&format!("{DATA_DIR}/funds.csv"))? {
        if row.len() < 6 {
            continue;
        }

        let id: u64 = row[0]
            .parse()
            .map_err(|error| format!("Kontan ID {}: {error}", row[0]))?;

        funds.insert(
            id,
            FundInfo {
                name: row[1].clone(),
                manager: row[2].clone(),
                category: row[3].clone(),
                nav_date: row[4].clone(),
                nav: row[5].clone(),
            },
        );
    }

    Ok(funds)
}

fn merge_nav_file(id: u64, fresh: &[(String, String)]) -> Result<(String, String), String> {
    let path = format!("{DATA_DIR}/nav/{id}.csv");
    let rows = merge_rows_by_date(read_csv_rows(&path)?, fresh);
    let last = rows
        .last()
        .ok_or_else(|| format!("Kontan {id}: no NAV rows after merging"))?;
    let nav_date = last.first().cloned().unwrap_or_default();
    let nav = last.get(1).cloned().unwrap_or_default();

    write_csv_atomic(&path, &NAV_HEADER, &rows)?;

    Ok((nav_date, nav))
}

fn write_fund_index(
    funds: BTreeMap<u64, FundInfo>,
    bibit_rows: Vec<Vec<String>>,
    aliases: &serde_json::Map<String, serde_json::Value>,
) -> Result<std::collections::HashMap<u64, String>, String> {
    let list: Vec<(u64, FundInfo)> = funds.into_iter().collect();
    let symbols = match_bibit_symbols("kontan", &list, &bibit_rows, aliases);

    // The peak of the memory is here, so each list goes before the next one comes.
    drop(bibit_rows);

    let rows: Vec<Vec<String>> = list
        .into_iter()
        .map(|(id, fund)| {
            vec![
                id.to_string(),
                fund.name,
                fund.manager,
                fund.category,
                fund.nav_date,
                fund.nav,
                symbols.get(&id).cloned().unwrap_or_default(),
            ]
        })
        .collect();

    write_csv_atomic(&format!("{DATA_DIR}/funds.csv"), &FUND_HEADER, &rows)?;

    Ok(symbols)
}

struct State {
    http: Http,
    funds: Mutex<BTreeMap<u64, FundInfo>>,
    forbidden: AtomicUsize,
    stopped: AtomicBool,
    conflicts: Mutex<Vec<u64>>,
}

fn parse_error(message: String) -> HttpError {
    HttpError {
        status: None,
        message,
    }
}

fn scrape_inner(state: &State, id: u64) -> Result<(), HttpError> {
    let html = state.http.get(&chart_url(id))?;
    let chart = parse_chart(&html).map_err(parse_error)?;

    if chart.rows.is_empty() {
        return Ok(());
    }

    if chart.has_conflict {
        state.conflicts.lock().unwrap().push(id);

        return Ok(());
    }

    let (nav_date, nav) = merge_nav_file(id, &chart.rows).map_err(parse_error)?;
    let needs_page = {
        let mut funds = state.funds.lock().unwrap();
        let fund = funds.entry(id).or_default();
        fund.nav_date = nav_date;
        fund.nav = nav;
        fund.name.is_empty()
    };

    if needs_page {
        let page = state.http.get(&fund_page_url(id))?;
        let (manager, name, category) = parse_fund_page(&page).map_err(parse_error)?;
        let mut funds = state.funds.lock().unwrap();

        if let Some(fund) = funds.get_mut(&id) {
            if fund.name.is_empty() {
                fund.name = name;
                fund.manager = manager;
                fund.category = category;
            }
        }
    }

    Ok(())
}

fn guarded(state: &State, id: u64) -> Result<(), String> {
    if state.stopped.load(Ordering::Relaxed) {
        return Ok(());
    }

    match scrape_inner(state, id) {
        Ok(()) => {
            state.forbidden.store(0, Ordering::Relaxed);

            Ok(())
        }
        Err(error) => {
            if error.status == Some(403) {
                let count = state.forbidden.fetch_add(1, Ordering::Relaxed) + 1;

                if count >= MAX_FORBIDDEN_IN_A_ROW {
                    state.stopped.store(true, Ordering::Relaxed);
                }
            } else {
                state.forbidden.store(0, Ordering::Relaxed);
            }

            Err(error.to_string())
        }
    }
}

fn highest_id(state: &State) -> u64 {
    state
        .funds
        .lock()
        .unwrap()
        .keys()
        .next_back()
        .copied()
        .unwrap_or(0)
}

pub fn run(full: bool) -> Result<bool, String> {
    let started = Instant::now();
    let http = Http::new(REQUEST_TIMEOUT_MS, REQUEST_DELAY_MS);

    let blocked = match http.get(&chart_url(PROBE_ID)) {
        Ok(_) => false,
        Err(error) if error.status == Some(403) => true,
        Err(error) => return Err(error.to_string()),
    };

    if blocked {
        println!(
            "::warning::Kontan refuses requests from this network, so it was skipped and no data changed."
        );

        return Ok(false);
    }

    let stored = read_stored_funds()?;
    let is_full_scan = full || stored.is_empty();

    fs::create_dir_all(format!("{DATA_DIR}/nav"))
        .map_err(|error| format!("{DATA_DIR}/nav: {error}"))?;

    let state = State {
        http,
        funds: Mutex::new(stored),
        forbidden: AtomicUsize::new(0),
        stopped: AtomicBool::new(false),
        conflicts: Mutex::new(Vec::new()),
    };

    let known_ids: Vec<u64> = state.funds.lock().unwrap().keys().copied().collect();
    let known_failures = run_pool(
        known_ids.clone(),
        CONCURRENCY,
        "Known funds scraped",
        |id| guarded(&state, id),
    );

    let mut scan_failures = Vec::new();
    let mut scanned_count = 0usize;
    let mut from_id = if is_full_scan {
        1
    } else {
        highest_id(&state).saturating_add(1)
    };

    loop {
        if state.stopped.load(Ordering::Relaxed) {
            break;
        }

        let end_id = highest_id(&state).saturating_add(LOOKAHEAD_IDS).max(
            if is_full_scan {
                FIRST_SCAN_END_ID
            } else {
                0
            },
        );

        if from_id > end_id {
            break;
        }

        let to_id = from_id
            .saturating_add(SCAN_CHUNK_SIZE - 1)
            .min(end_id);
        let ids: Vec<u64> = {
            let funds = state.funds.lock().unwrap();

            (from_id..=to_id)
                .filter(|id| !funds.contains_key(id))
                .collect()
        };

        scanned_count += ids.len();
        scan_failures.extend(run_pool(
            ids,
            CONCURRENCY,
            &format!("New IDs {from_id}-{to_id} scanned"),
            |id| guarded(&state, id),
        ));
        from_id = from_id.saturating_add(SCAN_CHUNK_SIZE);
    }

    // Symbol, name, type and manager.
    let bibit_rows = read_csv_columns(BIBIT_FUNDS_FILE, 4)?;
    let aliases = read_aliases(ALIASES_FILE)?;
    let funds = std::mem::take(&mut *state.funds.lock().unwrap());
    let fund_count = funds.len();
    let symbols = write_fund_index(funds, bibit_rows, &aliases)?;

    println!(
        "Kontan funds: {fund_count}, matched to Bibit: {}, unmatched: {}",
        symbols.len(),
        fund_count - symbols.len()
    );

    let conflicts = {
        let mut conflicts = state.conflicts.lock().unwrap().clone();
        conflicts.sort_unstable();
        conflicts
    };

    if !conflicts.is_empty() {
        println!(
            "Skipped {} funds with two different NAVs on one date: {}",
            conflicts.len(),
            conflicts
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join(", ")
        );
    }

    println!(
        "{} requests in {} seconds",
        state.http.count(),
        started.elapsed().as_secs()
    );

    let mut failed = false;

    if state.stopped.load(Ordering::Relaxed) {
        eprintln!(
            "Kontan refused {MAX_FORBIDDEN_IN_A_ROW} requests in a row with HTTP 403, so the run stopped early"
        );
        failed = true;
    }

    failed |= report_failures(&known_failures, known_ids.len());
    failed |= report_failures(&scan_failures, scanned_count);

    Ok(failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chart_page(pushes: &str) -> String {
        format!(
            "<script>\n  var pausecontent = new Array();\n  var data1 = new Array();\n  {pushes}\n</script>"
        )
    }

    #[test]
    fn chart_rows_are_one_per_date() {
        let html = chart_page(
            "pausecontent.push('2026-09-30'); data1.push('1500.25');\n pausecontent.push('2026-10-01'); data1.push('1501.5');",
        );
        let chart = parse_chart(&html).unwrap();

        assert_eq!(
            chart.rows,
            vec![
                ("2026-09-30".to_string(), "1500.25".to_string()),
                ("2026-10-01".to_string(), "1501.5".to_string()),
            ]
        );
    }

    #[test]
    fn empty_chart_is_empty_not_an_error() {
        assert!(parse_chart(&chart_page("")).unwrap().rows.is_empty());
    }

    #[test]
    fn double_quotes_and_spacing_are_accepted() {
        let chart = parse_chart(&chart_page(
            "pausecontent.push( \"2026-10-01\" );\n data1.push( \"1501.5\" );",
        ))
        .unwrap();

        assert_eq!(
            chart.rows,
            vec![("2026-10-01".to_string(), "1501.5".to_string())]
        );
    }

    #[test]
    fn a_non_chart_page_is_an_error() {
        assert!(parse_chart("<html><body>Service temporarily unavailable</body></html>").is_err());
    }

    #[test]
    fn mismatched_counts_are_an_error() {
        let error = parse_chart(&chart_page("pausecontent.push('2026-10-01');")).unwrap_err();

        assert!(error.contains("1 dates but 0 values"));
    }

    #[test]
    fn days_without_a_price_are_skipped() {
        let chart = parse_chart(&chart_page(
            "pausecontent.push('2026-09-30'); data1.push('#N/A');\n pausecontent.push('2026-10-01'); data1.push('1501.5');",
        ))
        .unwrap();

        assert_eq!(
            chart.rows,
            vec![("2026-10-01".to_string(), "1501.5".to_string())]
        );
    }
}
