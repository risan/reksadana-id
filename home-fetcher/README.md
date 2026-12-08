# Rust home fetcher

A small static binary for the two sources GitHub's runners cannot reach: Kontan (HTTP 403) and OJK (no answer).
It writes the raw `data/kontan` and `data/ojk` files and stops there. The link step stays on the GitHub runner,
so the tiny home box never loads the ~694 MB Node linker.

It is a faithful port of `scrapers/kontan.js` and `scrapers/ojk.js` (same chart/page parsing, Bibit matching,
month window, retries, pauses, and failure thresholds).

## Build

Use a musl cross compiler so the container needs no libc or runtime:

```sh
rustup target add x86_64-unknown-linux-musl
CC_x86_64_unknown_linux_musl=/path/to/x86_64-linux-musl-gcc \
AR_x86_64_unknown_linux_musl=/path/to/x86_64-linux-musl-ar \
CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=/path/to/x86_64-linux-musl-gcc \
cargo build --release --target x86_64-unknown-linux-musl
```

The binary is `target/x86_64-unknown-linux-musl/release/reksadana-fetch` (about 3 MB). Delete `target/`
after copying it out; `.gitignore` already covers it.

## Run

From the repository root (the data paths are relative):

```sh
/usr/local/bin/reksadana-fetch          # Kontan and OJK
/usr/local/bin/reksadana-fetch --kontan --full
/usr/local/bin/reksadana-fetch --ojk
```

`scripts/home-fetch.sh` wraps it with `git pull`, commit, and push; the GitHub run links the pushed data.
