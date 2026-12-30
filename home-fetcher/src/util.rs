use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::{Map, Value};

const MAX_ATTEMPTS: usize = 5;
const BUFFER_BYTES: usize = 16 * 1024;

#[derive(Clone, Debug, Default)]
pub struct FundInfo {
    pub name: String,
    pub manager: String,
    pub category: String,
    pub nav_date: String,
    pub nav: String,
}

#[derive(Debug, Clone)]
pub struct HttpError {
    pub status: Option<u16>,
    pub message: String,
}

impl std::fmt::Display for HttpError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for HttpError {}

/// Blocking HTTP with the same retry and pause rules as the JS scrapers.
/// The agent keeps connections alive, so thousands of Kontan pages reuse TLS sessions.
pub struct Http {
    agent: ureq::Agent,
    delay: Duration,
    count: AtomicUsize,
}

impl Http {
    pub fn new(timeout_ms: u64, delay_ms: u64) -> Self {
        // ureq 3 is built without a default TLS provider; install ring once for both sources.
        // Ring lacks post-quantum algorithms; these are public HTML endpoints, and ring keeps the binary ~3 MB.
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
        let timeout = Duration::from_millis(timeout_ms);
        let config = ureq::Agent::config_builder()
            .timeout_global(Some(timeout))
            .timeout_connect(Some(timeout))
            .timeout_recv_body(Some(timeout))
            .user_agent("Mozilla/5.0 (X11; Linux x86_64) reksadana-id-scraper")
            // The default is 128 kB for each of them, on every connection. Memory is scarce in the container.
            .input_buffer_size(BUFFER_BYTES)
            .output_buffer_size(BUFFER_BYTES)
            .build();
        let agent = ureq::Agent::new_with_config(config);

        Self {
            agent,
            delay: Duration::from_millis(delay_ms),
            count: AtomicUsize::new(0),
        }
    }

    pub fn count(&self) -> usize {
        self.count.load(Ordering::Relaxed)
    }

    pub fn get(&self, url: &str) -> Result<String, HttpError> {
        self.request(|| {
            match self
                .agent
                .get(url)
                .header("Accept", "text/html")
                .call()
            {
                Ok(mut response) => response
                    .body_mut()
                    .read_to_string()
                    .map_err(|error| HttpError {
                        status: None,
                        message: format!("GET {url} failed: {error}"),
                    }),
                Err(error) => Err(to_http_error(url, error)),
            }
        })
    }

    pub fn get_bytes(&self, url: &str, max_bytes: u64) -> Result<Vec<u8>, HttpError> {
        self.request(|| match self.agent.get(url).call() {
            Ok(mut response) => response.body_mut().with_config().limit(max_bytes).read_to_vec().map_err(|error| HttpError {
                status: None,
                message: format!("GET {url} failed: {error}"),
            }),
            Err(error) => Err(to_http_error(url, error)),
        })
    }

    pub fn post_form(&self, url: &str, fields: &[(String, String)]) -> Result<String, HttpError> {
        let form: Vec<(&str, &str)> = fields
            .iter()
            .map(|(key, value)| (key.as_str(), value.as_str()))
            .collect();

        self.request(|| {
            match self
                .agent
                .post(url)
                .header("Accept", "text/html,*/*")
                .send_form(form.iter().copied())
            {
                Ok(mut response) => response
                    .body_mut()
                    .read_to_string()
                    .map_err(|error| HttpError {
                        status: None,
                        message: format!("POST {url} failed: {error}"),
                    }),
                Err(error) => Err(to_http_error(url, error)),
            }
        })
    }

    fn request<T, F>(&self, call: F) -> Result<T, HttpError>
    where
        F: Fn() -> Result<T, HttpError>,
    {
        for attempt in 1..=MAX_ATTEMPTS {
            self.count.fetch_add(1, Ordering::Relaxed);

            let result = call();
            thread::sleep(self.delay);

            match result {
                Ok(body) => return Ok(body),
                Err(error) => {
                    let retryable = error.status.is_none()
                        || matches!(error.status, Some(429))
                        || error.status.is_some_and(|status| status >= 500);

                    if !retryable || attempt == MAX_ATTEMPTS {
                        return Err(error);
                    }

                    thread::sleep(Duration::from_secs(2u64.pow(attempt as u32)));
                }
            }
        }

        unreachable!()
    }
}

fn to_http_error(url: &str, error: ureq::Error) -> HttpError {
    match error {
        ureq::Error::StatusCode(status) => HttpError {
            status: Some(status),
            message: format!("GET {url} failed with {status}"),
        },
        other => HttpError {
            status: None,
            message: format!("GET {url} failed: {other}"),
        },
    }
}

/// Rows without the header. A missing file is no rows, like the JS helper.
pub fn read_csv_rows(path: &str) -> Result<Vec<Vec<String>>, String> {
    read_csv_columns(path, usize::MAX)
}

/// Only the first columns, for a large file of which the others would only take memory.
pub fn read_csv_columns(path: &str, columns: usize) -> Result<Vec<Vec<String>>, String> {
    if !Path::new(path).exists() {
        return Ok(Vec::new());
    }

    let mut reader = csv::ReaderBuilder::new()
        .has_headers(false)
        .flexible(true)
        .from_path(path)
        .map_err(|error| format!("{path}: {error}"))?;

    let mut rows = Vec::new();

    for record in reader.records() {
        let record = record.map_err(|error| format!("{path}: {error}"))?;
        rows.push(record.iter().take(columns).map(ToOwned::to_owned).collect());
    }

    if !rows.is_empty() {
        rows.remove(0);
    }

    Ok(rows)
}

/// Write through a temporary file, then rename - same atomicity as the JS helper.
pub fn write_csv_atomic(path: &str, header: &[&str], rows: &[Vec<String>]) -> Result<(), String> {
    let temporary = format!("{path}.tmp");
    let mut writer = csv::WriterBuilder::new()
        .has_headers(false)
        .quote_style(csv::QuoteStyle::Necessary)
        .terminator(csv::Terminator::Any(b'\n'))
        .from_path(&temporary)
        .map_err(|error| format!("{temporary}: {error}"))?;

    writer
        .write_record(header)
        .map_err(|error| format!("{temporary}: {error}"))?;

    for row in rows {
        writer
            .write_record(row)
            .map_err(|error| format!("{temporary}: {error}"))?;
    }

    writer
        .flush()
        .map_err(|error| format!("{temporary}: {error}"))?;
    drop(writer);

    fs::rename(&temporary, path).map_err(|error| format!("{path}: {error}"))
}

/// The text inside every `<tag ...>...</tag>`. Like all parsing here it has no regular
/// expressions, because their engine keeps some megabytes for each worker.
pub fn elements<'a>(text: &'a str, tag: &str) -> impl Iterator<Item = &'a str> {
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

/// The JS helper decodes exactly these entities and trims the result.
pub fn decode_html(text: &str) -> String {
    text.replace("&quot;", "\"")
        .replace("&#039;", "'")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
        .trim()
        .to_string()
}

pub fn normalize_name(name: &str) -> String {
    let lowercase = name.to_lowercase();
    let mut cleaned = String::with_capacity(lowercase.len());

    for character in lowercase.chars() {
        if character.is_ascii_alphanumeric() {
            cleaned.push(character);
        } else {
            cleaned.push(' ');
        }
    }

    // Not split_whitespace: like in the JS, "reksa" and "dana" are one phrase only with a single space between them.
    let mut words = cleaned.split(' ').peekable();
    let mut kept = Vec::new();

    while let Some(word) = words.next() {
        match word {
            "" | "reksadana" | "rd" => {}
            "reksa" if words.peek() == Some(&"dana") => {
                words.next();
            }
            _ => kept.push(word),
        }
    }

    kept.join(" ")
}

/// The name before "d/h" (formerly).
fn without_former_name(manager: &str) -> &str {
    let is_word = |character: char| character.is_alphanumeric() || character == '_';

    for (slash, _) in manager.match_indices('/') {
        let Some(name) = manager[..slash].trim_end().strip_suffix('d') else {
            continue;
        };
        let Some(former) = manager[slash + 1..].trim_start().strip_prefix('h') else {
            continue;
        };

        if !name.ends_with(is_word) && !former.starts_with(is_word) {
            return name;
        }
    }

    manager
}

static MANAGER_ALIASES: LazyLock<HashMap<&'static str, &'static str>> = LazyLock::new(|| {
    HashMap::from([
        ("surya timur alam raya asset management", "surya timur alam raya"),
        ("star asset management", "surya timur alam raya"),
        ("kisi asset management", "korea investment management indonesia"),
        ("kim indonesia", "korea investment management indonesia"),
        ("bnp paribas investment partners", "bnp paribas asset management"),
        ("grow investment indonesia", "grow investments indonesia"),
        ("mega capital investama", "mega asset management"),
        ("danareksa investment management", "danareksa investment management indonesia"),
        ("mandiri manajemen investasi", "danareksa investment management indonesia"),
        ("bri manajemen investasi", "danareksa investment management indonesia"),
        ("bni asset management", "danareksa investment management indonesia"),
        ("pnm investment management", "danareksa investment management indonesia"),
        ("rhb asset management indonesia", "allianz global investors asset management indonesia"),
        ("alpha aset manajemen", "alpha aset management"),
        ("anargya aset manajemen", "anargya asset management"),
        ("narada aset manajemen", "narada kapital indonesia"),
        ("jarvis aset manajemen", "jarvis asset management"),
        ("valbury capital management", "kb valbury asset management"),
        ("aberdeen standard investments indonesia", "aberdeen asset management"),
        ("paramartha pradana aset manajemen", "wanteg asset management"),
    ])
});

pub fn normalize_manager(manager: &str) -> String {
    let lowercase = manager.to_lowercase();
    let without_former = without_former_name(&lowercase);
    let mut cleaned = String::with_capacity(without_former.len());

    for character in without_former.chars() {
        if character.is_ascii_alphanumeric() {
            cleaned.push(character);
        } else {
            cleaned.push(' ');
        }
    }

    let normalized = cleaned
        .split_whitespace()
        .filter(|word| !matches!(*word, "pt" | "tbk" | "persero"))
        .collect::<Vec<_>>()
        .join(" ");

    MANAGER_ALIASES
        .get(normalized.as_str())
        .copied()
        .unwrap_or(&normalized)
        .to_string()
}

pub fn is_same_manager(manager: &str, bibit_manager: &str) -> bool {
    let bibit = normalize_manager(bibit_manager);

    !bibit.is_empty() && normalize_manager(manager) == bibit
}

/// Same rules as `matchBibitSymbols` in scrapers/lib.js.
pub fn match_bibit_symbols(
    source: &str,
    funds: &[(u64, FundInfo)],
    bibit_rows: &[Vec<String>],
    aliases: &Map<String, Value>,
) -> HashMap<u64, String> {
    let mut bibit_by_name: HashMap<String, Vec<usize>> = HashMap::new();
    let mut bibit_symbols: HashSet<String> = HashSet::new();

    for (index, row) in bibit_rows.iter().enumerate() {
        if row.len() < 4 {
            continue;
        }

        bibit_symbols.insert(row[0].clone());
        bibit_by_name
            .entry(normalize_name(&row[1]))
            .or_default()
            .push(index);
    }

    let mut funds_by_name: HashMap<String, Vec<u64>> = HashMap::new();

    for (id, fund) in funds {
        funds_by_name
            .entry(normalize_name(&fund.name))
            .or_default()
            .push(*id);
    }

    let mut symbols = HashMap::new();

    for (id, fund) in funds {
        let alias_key = format!("{source}:{id}");

        if let Some(alias) = aliases.get(&alias_key) {
            if let Some(symbol) = alias.as_str() {
                if bibit_symbols.contains(symbol) {
                    symbols.insert(*id, symbol.to_string());
                }
            }

            continue;
        }

        let name = normalize_name(&fund.name);

        if name.is_empty() || funds_by_name.get(&name).is_none_or(|list| list.len() != 1) {
            continue;
        }

        let find_rows = |candidate: &str| -> Vec<&Vec<String>> {
            bibit_by_name
                .get(candidate)
                .map(|indexes| {
                    indexes
                        .iter()
                        .map(|index| &bibit_rows[*index])
                        .filter(|row| row.len() > 3 && is_same_manager(&fund.manager, &row[3]))
                        .collect()
                })
                .unwrap_or_default()
        };

        let mut rows = find_rows(&name);
        let without_class = name.strip_suffix(" kelas a").map(ToOwned::to_owned);

        if !bibit_by_name.contains_key(&name) {
            if let Some(short) = without_class {
                if short != name
                    && !funds_by_name.contains_key(&short)
                    && bibit_by_name.get(&short).is_some_and(|list| list.len() == 1)
                {
                    rows = find_rows(&short);
                }
            }
        }

        if rows.len() == 1 {
            symbols.insert(*id, rows[0][0].clone());
        }
    }

    symbols
}

/// A few transient failures are retried next run; more than 5% means something real is wrong.
pub fn report_failures(failures: &[String], attempted: usize) -> bool {
    if failures.is_empty() {
        return false;
    }

    let summary = format!("{} of {} funds failed", failures.len(), attempted);

    if attempted == 0 || failures.len() > (attempted as f64 * 0.05) as usize {
        eprintln!("{summary}:\n{}", failures.join("\n"));
        true
    } else {
        println!("::warning::{summary}; they are retried next run");
        println!("{}", failures.join("\n"));
        false
    }
}

pub fn month_key(year: i32, month: u32) -> String {
    format!("{year:04}-{month:02}")
}

/// 36 months, oldest first, ending last month.
pub fn months_in_window(today: chrono::NaiveDate) -> Vec<String> {
    use chrono::Datelike;

    let base = today.year() * 12 + today.month0() as i32;

    (0..36)
        .map(|index| {
            let total = base - 36 + index;
            let year = total.div_euclid(12);
            let month = total.rem_euclid(12) as u32 + 1;

            month_key(year, month)
        })
        .collect()
}

pub fn month_year(month: &str) -> (i32, u32) {
    let mut parts = month.split('-');
    let year = parts.next().and_then(|value| value.parse().ok()).unwrap_or(0);
    let number = parts.next().and_then(|value| value.parse().ok()).unwrap_or(1);

    (year, number)
}

/// Runs a worker over items with a fixed number of threads, keeping every failure.
pub fn run_pool<F>(items: Vec<u64>, concurrency: usize, label: &str, worker: F) -> Vec<String>
where
    F: Fn(u64) -> Result<(), String> + Sync,
{
    let items = Arc::new(items);
    let next = Arc::new(AtomicUsize::new(0));
    let done = Arc::new(AtomicUsize::new(0));
    let failures = Arc::new(Mutex::new(Vec::new()));

    thread::scope(|scope| {
        for _ in 0..concurrency {
            let items = Arc::clone(&items);
            let next = Arc::clone(&next);
            let done = Arc::clone(&done);
            let failures = Arc::clone(&failures);
            let worker = &worker;

            scope.spawn(move || loop {
                let index = next.fetch_add(1, Ordering::Relaxed);

                if index >= items.len() {
                    break;
                }

                let item = items[index];

                if let Err(error) = worker(item) {
                    failures.lock().unwrap().push(format!("Kontan {item}: {error}"));
                }

                let completed = done.fetch_add(1, Ordering::Relaxed) + 1;

                if completed % 100 == 0 || completed == items.len() {
                    println!("{label}: {completed}/{}", items.len());
                }
            });
        }
    });

    Arc::try_unwrap(failures)
        .expect("workers finished")
        .into_inner()
        .expect("failure list")
}

pub fn read_aliases(path: &str) -> Result<Map<String, Value>, String> {
    let text = fs::read_to_string(path).map_err(|error| format!("{path}: {error}"))?;
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("{path}: {error}"))?;

    match value {
        Value::Object(map) => Ok(map),
        _ => Err(format!("{path}: not a JSON object")),
    }
}

pub fn sort_by_name(rows: &mut [Vec<String>]) {
    rows.sort_by(|left, right| {
        compare_text(left.get(2), right.get(2))
            .then(compare_text(left.first(), right.first()))
            .then(compare_text(left.get(1), right.get(1)))
    });
}

// JS localeCompare compares case-insensitively at the primary level; byte order does not.
fn compare_text(left: Option<&String>, right: Option<&String>) -> std::cmp::Ordering {
    let left = left.map(String::as_str).unwrap_or("");
    let right = right.map(String::as_str).unwrap_or("");

    left.to_lowercase()
        .cmp(&right.to_lowercase())
        .then_with(|| left.cmp(right))
}

pub fn merge_rows_by_date(stored: Vec<Vec<String>>, fresh: &[(String, String)]) -> Vec<Vec<String>> {
    let mut by_date: BTreeMap<String, Vec<String>> = BTreeMap::new();

    for row in stored {
        if row.len() >= 2 {
            by_date.insert(row[0].clone(), row);
        }
    }

    for (date, value) in fresh {
        by_date.insert(date.clone(), vec![date.clone(), value.clone()]);
    }

    by_date.into_values().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_names_like_the_js() {
        assert_eq!(normalize_name("Reksa Dana Bahana Pendapatan Tetap Utama 2"), "bahana pendapatan tetap utama 2");
        assert_eq!(normalize_name("RD  Hpam Ultima Ekuitas 1"), "hpam ultima ekuitas 1");
        assert_eq!(normalize_name("Dana Reksa"), "dana reksa");
        assert_eq!(normalize_name("Reksa. Dana Ordo Reksadana"), "reksa dana ordo");
        assert_eq!(normalize_name("Reksa Reksa Dana"), "reksa");
    }

    #[test]
    fn normalizes_managers_like_the_js() {
        assert_eq!(normalize_manager("PT. Danareksa Investment Management Indonesia d/h BNI AM, PT"), "danareksa investment management indonesia");
        assert_eq!(normalize_manager("BNI Asset Management, PT"), "danareksa investment management indonesia");
        assert_eq!(normalize_manager("Abc Asset D / H Def"), "abc asset");
        assert_eq!(normalize_manager("Abd/Hij Asset"), "abd hij asset");
        assert_eq!(normalize_manager("Henan Putihrai Asset Management, PT"), "henan putihrai asset management");
    }

    #[test]
    fn months_end_last_month() {
        let today = chrono::NaiveDate::from_ymd_opt(2026, 10, 9).unwrap();
        let months = months_in_window(today);

        assert_eq!(months.len(), 36);
        assert_eq!(months[0], "2023-10");
        assert_eq!(months[35], "2026-09");
    }

    #[test]
    fn merges_nav_rows_by_date() {
        let stored = vec![
            vec!["2026-01-01".into(), "100".into()],
            vec!["2026-02-01".into(), "110".into()],
        ];
        let merged = merge_rows_by_date(
            stored,
            &[
                ("2026-02-01".into(), "111".into()),
                ("2026-03-01".into(), "120".into()),
            ],
        );

        assert_eq!(
            merged,
            vec![
                vec!["2026-01-01", "100"],
                vec!["2026-02-01", "111"],
                vec!["2026-03-01", "120"],
            ]
        );
    }
}
