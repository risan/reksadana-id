mod bank_indonesia;
mod kontan;
mod ojk;
mod util;

use std::env;

fn main() {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let has = |flag: &str| arguments.iter().any(|argument| argument == flag);
    let full = has("--full");
    // Without the name of a source, all of them run.
    let all = !has("--kontan") && !has("--ojk") && !has("--bi");
    let mut failed = false;

    if all || has("--kontan") {
        match kontan::run(full) {
            Ok(result) => failed |= result,
            Err(error) => {
                eprintln!("Kontan: {error}");
                failed = true;
            }
        }
    }

    if all || has("--ojk") {
        match ojk::run() {
            Ok(result) => failed |= result,
            Err(error) => {
                eprintln!("OJK: {error}");
                failed = true;
            }
        }
    }

    if all || has("--bi") {
        failed |= bank_indonesia::run();
    }

    if failed {
        std::process::exit(1);
    }
}
