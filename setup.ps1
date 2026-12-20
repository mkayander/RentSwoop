$ErrorActionPreference='Stop'
Push-Location (Join-Path $PSScriptRoot 'apps/tg-bot')
function Read-BotSecret([string]$Label) {
  $secret = Read-Host $Label -AsSecureString
  return [System.Net.NetworkCredential]::new('', $secret).Password
}
try {
  $env:BCN_TELEGRAM = Read-BotSecret 'Telegram bot token'
  $env:BCN_NOTION = Read-BotSecret 'Notion internal token'
  node scripts/setup.ts
} finally {
  Pop-Location
  Remove-Item Env:BCN_TELEGRAM, Env:BCN_NOTION -ErrorAction SilentlyContinue
}
