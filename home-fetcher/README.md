# Rust home fetcher

A small static binary for the two sources GitHub's runners cannot reach: Kontan (HTTP 403) and OJK (no answer).
It writes the raw `data/kontan` and `data/ojk` files and stops there. The link step stays on the GitHub runner,
so the tiny home box never loads the ~694 MB Node linker.

## Build

Rust 1.100+ / edition 2024. The binary is self-contained (musl, rustls + ring, no OpenSSL, no CA files):

```sh
# build-time-only musl toolchain (do not install it on the container)
curl -fsSL -o /tmp/musl-cross.tgz https://musl.cc/x86_64-linux-musl-cross.tgz
tar -xzf /tmp/musl-cross.tgz -C /tmp
export CC_x86_64_unknown_linux_musl=/tmp/x86_64-linux-musl-cross/bin/x86_64-linux-musl-gcc
export AR_x86_64_unknown_linux_musl=/tmp/x86_64-linux-musl-cross/bin/x86_64-linux-musl-ar
export CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=$CC_x86_64_unknown_linux_musl
cargo build --release --target x86_64-unknown-linux-musl

# clean up the build leftovers (the reason the C: drive fills up)
rm -rf /tmp/x86_64-linux-musl-cross /tmp/musl-cross.tgz target
```

Pinned to the latest versions: `ureq 3.6`, `rustls 0.23` (ring), `csv 1.4`, `serde_json 1.0.157`,
`regex 1.13`, `chrono 0.4.45`.

## Run

Run it from the repository root, because paths are relative:

```sh
/usr/local/bin/reksadana-fetch            # Kontan + OJK
/usr/local/bin/reksadana-fetch --kontan   # just Kontan
/usr/local/bin/reksadana-fetch --ojk      # just OJK
/usr/local/bin/reksadana-fetch --kontan --full   # rescan Kontan IDs from 1
```

`scripts/home-fetch.sh` wraps it with `git pull`, commit, and push; the GitHub run links the pushed data.
Kontan uses 3 workers with 100 ms pacing (4/50 hit Kontan's 403 rate limit on the 1-core box); OJK keeps its 3 s pause. Peak RSS is around 9 MB.
