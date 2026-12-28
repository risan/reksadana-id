#!/usr/bin/env bash
# Refreshes the sources GitHub's runners cannot reach (Kontan and Manulife blocked, OJK often times out), then rebuilds the
# fund list and pushes one data commit. Meant for a home machine on a schedule; a monthly cron entry is enough:
#   17 3 1 * * cd /path/to/reksadana-id && scripts/home-refresh.sh >> "$HOME/reksadana-home.log" 2>&1
set -euo pipefail

cd "$(dirname "$0")/.."

git pull --rebase --quiet
node scrapers/kontan.js
node scrapers/ojk.js
# Reads PDFs, so it needs `npm ci` once.
node scrapers/prospectus-managers.js --manager=manulife
node scripts/link-funds.js
node scripts/check-funds.js

if [ -z "$(git status --porcelain data)" ]; then
  echo "No data changes."
  exit 0
fi

git add data
git commit -m "Update data $(date -u +%F) from home"

# The workflow may have pushed while this ran; retry the rebase before giving up.
for attempt in 1 2 3; do
  if git pull --rebase --quiet && git push; then
    exit 0
  fi
  sleep $((attempt * 5))
done

echo "The data commit is local; pushing it failed." >&2
exit 1
