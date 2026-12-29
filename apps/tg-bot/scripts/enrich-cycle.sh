#!/usr/bin/env bash
# Run only from a reviewed installation with private configuration.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")/../../.."
dir="$HOME/.config/rentswoop"
exec 9>"$dir/enrich.lock"
flock -n 9 || exit 0
status="$dir/enrich.status"
report() {
  printf '%s %s\n' "$(date -u +%FT%TZ)" "$1" > "$status.tmp"
  mv -f -- "$status.tmp" "$status"
}
trap 'report failed' ERR
report running

bash apps/tg-bot/scripts/refresh-roads.sh >/dev/null 2>&1
cd apps/tg-bot
result=$(node scripts/enrich.ts --live --apply)
report "current $result"
