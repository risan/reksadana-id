#!/usr/bin/env bash
# Refreshes the sources GitHub's runners cannot reach (Kontan, Bank Indonesia and Manulife blocked, OJK
# often times out), then rebuilds the
# fund list and pushes one data commit. Meant for a home machine on a schedule; once a week, because the
# exchange rates may be at most 14 days old:
#   17 3 * * 1 cd /path/to/reksadana-id && scripts/home-refresh.sh >> "$HOME/reksadana-home.log" 2>&1
set -euo pipefail

cd "$(dirname "$0")/.."

git pull --rebase --quiet

# A source that fails must not hold back the data of the others, nor leave changes that stop the next pull.
status=0
node scrapers/kontan.js || status=1
node scrapers/ojk.js || status=1
node scrapers/macro.js || status=1
node scripts/link-funds.js
node scripts/check-funds.js
# After the linker, so that it knows the new funds. Reads PDFs, so it needs `npm ci` once.
node scrapers/prospectus-managers.js --manager=manulife || status=1

if [ -z "$(git status --porcelain data)" ]; then
  echo "No data changes."
  exit "$status"
fi

git add data
git commit -m "Update data $(date -u +%F) from home"

# The workflow may have pushed while this ran; retry the rebase before giving up.
for attempt in 1 2 3; do
  if git pull --rebase --quiet && git push; then
    exit "$status"
  fi
  sleep $((attempt * 5))
done

echo "The data commit is local; pushing it failed." >&2
exit 1
