#!/bin/sh
# Fetch the sources GitHub cannot reach (Kontan, OJK, Bank Indonesia) with the small Rust binary and push the raw data.
# The GitHub runner does the link; this box never runs the 694 MB Node linker.
# Usage: home-fetch.sh [--kontan] [--ojk] [--bi]   (without one of them: all)
set -u

cd "$(dirname "$0")/.." || exit 1

if ! git pull --rebase --quiet; then
  echo "home-fetch: git pull failed" >&2
  exit 1
fi

/usr/local/bin/reksadana-fetch "$@"
status=$?

git add data/kontan data/ojk data/macro

if ! git diff --cached --quiet; then
  if ! git commit -m "Update data $(date -u +%F) from home"; then
    echo "home-fetch: git commit failed" >&2
    status=1
  else
    pushed=false
    for attempt in 1 2 3; do
      if git pull --rebase --quiet && git push; then
        pushed=true
        break
      fi

      sleep $((attempt * 5))
    done

    if [ "$pushed" != true ]; then
      echo "home-fetch: git push failed" >&2
      status=1
    fi
  fi
fi

exit "$status"
