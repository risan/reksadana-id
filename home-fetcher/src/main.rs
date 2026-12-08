mod kontan;
mod ojk;
mod util;

use std::env;

fn main() {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let full = arguments.iter().any(|argument| argument == "--full");
    let kontan_only = arguments.iter().any(|argument| argument == "--kontan");
    let ojk_only = arguments.iter().any(|argument| argument == "--ojk");
    let mut failed = false;

    if !ojk_only {
        match kontan::run(full) {
            Ok(result) => failed |= result,
            Err(error) => {
                eprintln!("Kontan: {error}");
                failed = true;
            }
        }
    }

    if !kontan_only {
        match ojk::run() {
            Ok(result) => failed |= result,
            Err(error) => {
                eprintln!("OJK: {error}");
                failed = true;
            }
        }
    }

    if failed {
        std::process::exit(1);
    }
}
