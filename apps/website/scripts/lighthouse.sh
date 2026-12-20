#!/usr/bin/env bash
set -euo pipefail

export LH_PROFILE="${1:-mobile}"
case "$LH_PROFILE" in
  mobile|desktop) ;;
  *) echo "Expected mobile or desktop" >&2; exit 2 ;;
esac

# Isolate concurrent audits and Chrome profiles, including WSL temporary paths.
site=$PWD
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
lhci collect --config="$site/lighthouserc.cjs"
reports="$site/lighthouse-reports/$LH_PROFILE"
mkdir -p "$reports"
cp .lighthouseci/lhr-*.html "$reports/"
node "$site/scripts/lighthouse-summary.mjs"
lhci assert --config="$site/lighthouserc.cjs"
