#!/usr/bin/env bash
set +x
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

cd apps/tg-bot
command -v node >/dev/null || { echo "Missing Node.js" >&2; exit 1; }
wrangler=node_modules/wrangler/bin/wrangler.js
[[ -f $wrangler ]] || { echo 'Install dependencies with pnpm install first.' >&2; exit 1; }
case ${1:-} in
  login|whoami) exec node "$wrangler" "$1" ;;
  forget) exec node scripts/credentials.ts forget "${2:-}" ;;
  ''|check-notion) ;;
  *) echo 'Usage: bash setup.sh [login|whoami|check-notion|forget [telegram|notion]]' >&2; exit 2 ;;
esac

need_telegram=0
need_notion=0
if [[ ${1:-} != check-notion && -z ${RENTSWOOP_TELEGRAM:-} ]] && ! node scripts/credentials.ts has telegram; then need_telegram=1; fi
if [[ -z ${RENTSWOOP_NOTION:-} ]] && ! node scripts/credentials.ts has notion; then need_notion=1; fi
unset RENTSWOOP_SAVE_TELEGRAM RENTSWOOP_SAVE_NOTION
if (( !need_telegram && !need_notion )); then
  exec node scripts/setup.ts "$@"
fi
[[ -t 0 ]] || { echo 'Provide the missing tokens through the environment or run setup interactively.' >&2; exit 1; }
if node scripts/credentials.ts available; then
  echo 'Prompted tokens will be encrypted for this user. Clear with bash setup.sh forget.'
  export RENTSWOOP_SAVE_TELEGRAM=$need_telegram RENTSWOOP_SAVE_NOTION=$need_notion
else
  echo 'Encrypted storage unavailable. Tokens will only be used for this setup session.'
fi
saved_tty=$(stty -g)
trap 'stty "$saved_tty"' EXIT
trap 'exit 130' INT TERM HUP
stty -echo
if (( need_telegram )); then
  IFS= read -r -p 'Telegram bot token: ' RENTSWOOP_TELEGRAM
  printf '\n'
  [[ -n $RENTSWOOP_TELEGRAM ]] || { echo 'Telegram token required.' >&2; exit 1; }
  export RENTSWOOP_TELEGRAM
fi
if (( need_notion )); then
  IFS= read -r -p 'Notion internal token: ' RENTSWOOP_NOTION
  export RENTSWOOP_NOTION
fi
stty "$saved_tty"
trap - EXIT INT TERM HUP
printf '\n'
exec node scripts/setup.ts "$@"
