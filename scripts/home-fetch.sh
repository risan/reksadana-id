#!/bin/sh
# Fetch the sources GitHub cannot reach (Kontan, OJK) with the small Rust binary and push the raw data.
# The GitHub runner does the link; this box never runs the 694 MB Node linker.
set -u

cd "$(dirname "$0")/.." || exit 1

git pull --rebase --quiet
/usr/local/bin/reksadana-fetch
status=$?

git add data/kontan data/ojk

if ! git diff --cached --quiet; then
  git commit -m "Update Kontan and OJK data $(date -u +%F) from home"

  for attempt in 1 2 3; do
    if git pull --rebase --quiet && git push; then
      break
    fi

    sleep $((attempt * 5))
  done
fi

exit "$status"
