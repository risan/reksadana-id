mod bank_indonesia;
mod kontan;
mod ojk;
mod util;

use std::env;

// The allocator of musl does not reuse the many small freed pieces well: Kontan grew to 30 MB with it.
#[global_allocator]
static ALLOCATOR: dlmalloc::GlobalDlmalloc = dlmalloc::GlobalDlmalloc;

const FLAGS: [&str; 4] = ["--kontan", "--ojk", "--bi", "--full"];

fn main() {
    let arguments: Vec<String> = env::args().skip(1).collect();

    if let Some(unknown) = arguments.iter().find(|argument| !FLAGS.contains(&argument.as_str())) {
        eprintln!("Unknown argument {unknown}; known are {}", FLAGS.join(", "));
        std::process::exit(2);
    }

    let has = |flag: &str| arguments.iter().any(|argument| argument == flag);
    let full = has("--full");
    let mut failed = false;

    if !has("--kontan") && !has("--ojk") && !has("--bi") {
        eprintln!("Name a source: --kontan, --ojk or --bi");
        std::process::exit(2);
    }

    if has("--kontan") {
        match kontan::run(full) {
            Ok(result) => failed |= result,
            Err(error) => {
                eprintln!("Kontan: {error}");
                failed = true;
            }
        }
    }

    if has("--ojk") {
        match ojk::run() {
            Ok(result) => failed |= result,
            Err(error) => {
                eprintln!("OJK: {error}");
                failed = true;
            }
        }
    }

    if has("--bi") {
        failed |= bank_indonesia::run();
    }

    if failed {
        std::process::exit(1);
    }
}
