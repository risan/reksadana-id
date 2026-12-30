# Rust home fetcher

A small static binary for the three sources GitHub's runners cannot reach: Kontan (HTTP 403), OJK (no answer) and
Bank Indonesia (refused). It writes the raw `data/kontan`, `data/ojk` and `data/macro` files and stops there. The link step stays on the GitHub runner,
so the tiny home box never loads the ~694 MB Node linker.

## Build

Rust 1.100+ / edition 2024. The binary is self-contained (musl, rustls + ring, no OpenSSL, no CA files):

```sh
# Zig is the C compiler and linker for musl: https://github.com/rust-cross/cargo-zigbuild
cargo zigbuild --release --target x86_64-unknown-linux-musl
```

Pinned to the latest versions: `ureq 3.6`, `rustls 0.23` (ring), `csv 1.4`, `serde_json 1.0.157`,
`regex-lite 0.1`, `chrono 0.4.45`.

## Run

Run it from the repository root, because paths are relative:

```sh
/usr/local/bin/reksadana-fetch --kontan   # just Kontan
/usr/local/bin/reksadana-fetch --ojk      # just OJK
/usr/local/bin/reksadana-fetch --bi       # just Bank Indonesia
/usr/local/bin/reksadana-fetch --kontan --full   # rescan Kontan IDs from 1
```

`scripts/home-fetch.sh` pulls, runs it once for every source, commits and pushes; the GitHub run links the pushed data.
In one process, the memory of the sources would add up.
Kontan uses 3 workers with 100 ms pacing (4/50 hit Kontan's 403 rate limit on the 1-core box); OJK keeps its 3 s pause.

## The container at home

It has 128 MB for everything, so each program must stay under 10 MB. Bank Indonesia needs 4 MB, and Kontan and OJK need up to 6 MB. Git needs more than that
when its index lists every file of the repository (15 MB), so the clone knows only the folders that the fetcher uses:

```sh
git clone --filter=blob:none --no-checkout git@github.com:risan/reksadana-id.git /srv/reksadana
cd /srv/reksadana
# The folder `none` does not exist. It brings only the files directly in data/bibit, without the folders in it.
git sparse-checkout set --cone --sparse-index scripts scrapers data/bibit/none data/kontan data/ojk data/macro
git config gc.auto 0
git config pack.threads 1
git checkout main
```

`git pull` does not update the program. After a change here, first copy the new one to `/usr/local/bin/reksadana-fetch`.

Its crontab, in Jakarta time. Bank Indonesia publishes the dollar rate of the day after 16:00:

```
5 17 * * 1-5 cd /srv/reksadana && ./scripts/home-fetch.sh --bi >> /var/log/reksadana-fetch.log 2>&1
17 3 20 * * cd /srv/reksadana && ./scripts/home-fetch.sh >> /var/log/reksadana-fetch.log 2>&1
```
