#!/usr/bin/env bash
# Decides which sources the scrape workflow runs and prints one `name=true|false` line per source.
# Usage: decide-sources.sh [requested-source] [date]
#   requested-source: bibit, kontan, kontan-full, makmur, bareksa, bareksa-nav, bareksa-nav-all, bareksa-profiles,
#     prospectus, djppr, benchmarks, assets, macro, ojk, or all. Empty means "by the date".
#   date: any `date -d` value, to try another moment than now (UTC).
set -euo pipefail

requested="${1:-}"
# The cron fires at 22:17 UTC, but GitHub can start a run hours late, even after midnight. A run before noon UTC
# belongs to the previous evening, so the day is taken 12 hours back.
run_day=$(date -u -d "$(date -u -d "${2:-now}" +%Y-%m-%dT%H:%M:%SZ) - 12 hours" +%Y-%m-%d)
weekday=$(date -u -d "$run_day" +%u)
day_of_month=$(date -u -d "$run_day" +%-d)

bibit=false
kontan=false
kontan_full=false
makmur=false
bareksa=false
bareksa_nav=false
bareksa_nav_all=false
bareksa_profiles=false
prospectus=false
djppr=false
benchmarks=false
assets=false
macro=false
ojk=false

case "$requested" in
  bibit) bibit=true ;;
  kontan) kontan=true ;;
  kontan-full) kontan_full=true ;;
  makmur) makmur=true ;;
  bareksa) bareksa=true ;;
  bareksa-nav) bareksa_nav=true ;;
  bareksa-nav-all) bareksa_nav_all=true ;;
  bareksa-profiles) bareksa_profiles=true ;;
  prospectus) prospectus=true ;;
  djppr) djppr=true ;;
  benchmarks) benchmarks=true ;;
  assets) assets=true ;;
  macro) macro=true ;;
  ojk) ojk=true ;;
  all) bibit=true; kontan=true; makmur=true; bareksa=true; bareksa_nav=true; bareksa_profiles=true; prospectus=true; djppr=true; benchmarks=true; assets=true; macro=true; ojk=true ;;
  "")
    # The run starts in the evening UTC, so Saturday here is Sunday morning in Jakarta.
    bibit=true
    bareksa_profiles=true
    benchmarks=true
    assets=true
    macro=true

    # OJK publishes last month's figures from about the 8th. A run when nothing is new asks for two months.
    if [ "$day_of_month" -ge 8 ] && [ "$day_of_month" -le 15 ]; then
      ojk=true
    fi

    if [ "$weekday" = 6 ]; then
      makmur=true
      # Every day the NAV of the funds that have a recent one; on Saturday all funds, which includes those.
      bareksa_nav_all=true

      if [ "$day_of_month" -le 7 ]; then
        kontan_full=true
      else
        kontan=true
      fi
    else
      bareksa_nav=true
    fi

    if [ "$day_of_month" = 1 ]; then
      bareksa=true
    fi

    # A prospectus changes about once a year, and DJPPR adds a day to its yearly PDF quote files as the days pass, so
    # one look a week is enough for both. Sunday evening is a day after the heavy Saturday run.
    if [ "$weekday" = 7 ]; then
      prospectus=true
      djppr=true
    fi
    ;;
  *)
    echo "Unknown source: $requested" >&2
    exit 1
    ;;
esac

for output in bibit=$bibit kontan=$kontan kontan_full=$kontan_full makmur=$makmur bareksa=$bareksa bareksa_nav=$bareksa_nav bareksa_nav_all=$bareksa_nav_all bareksa_profiles=$bareksa_profiles prospectus=$prospectus djppr=$djppr benchmarks=$benchmarks assets=$assets macro=$macro ojk=$ojk; do
  echo "$output"
done
