#!/usr/bin/env bash
set +x
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

# Reuse the Windows installation, dependencies and Wrangler login from Ubuntu.
cd apps/tg-bot
runtime=node
if [[ -n ${WSL_DISTRO_NAME:-} && $PWD == /mnt/?/* ]]; then
  runtime=node.exe
  export WSLENV="NOTION_SOURCE/w:RATING_PROPERTY/w:RENTSWOOP_TELEGRAM/w:RENTSWOOP_NOTION/w${WSLENV:+:$WSLENV}"
fi
command -v "$runtime" >/dev/null || { echo "Missing $runtime" >&2; exit 1; }
wrangler=node_modules/wrangler/bin/wrangler.js
[[ -f $wrangler ]] || { echo 'Install dependencies with pnpm install first.' >&2; exit 1; }
case ${1:-} in
  login|whoami) exec "$runtime" "$wrangler" "$1" ;;
  forget) exec "$runtime" scripts/credentials.ts forget "${2:-}" ;;
  ''|check-notion) ;;
  *) echo 'Usage: bash setup.sh [login|whoami|check-notion|forget [telegram|notion]]' >&2; exit 2 ;;
esac

unset RENTSWOOP_TELEGRAM RENTSWOOP_NOTION
need_telegram=0
need_notion=0
if [[ ${1:-} != check-notion ]] && ! "$runtime" scripts/credentials.ts has telegram; then need_telegram=1; fi
if ! "$runtime" scripts/credentials.ts has notion; then need_notion=1; fi
if (( !need_telegram && !need_notion )); then
  echo 'Using saved Windows credentials.'
  exec "$runtime" scripts/setup.ts "$@"
fi
[[ -t 0 ]] || { echo 'Run setup in an interactive terminal.' >&2; exit 1; }
if [[ $("$runtime" -p process.platform) == win32 ]]; then
  echo 'Tokens will be saved encrypted for your Windows account. Clear with bash setup.sh forget.'
else
  echo 'Tokens will only be used for this setup session.'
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
exec "$runtime" scripts/setup.ts "$@"
