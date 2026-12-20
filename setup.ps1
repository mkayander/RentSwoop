$ErrorActionPreference='Stop'
Push-Location (Join-Path $PSScriptRoot 'apps/tg-bot')
function Read-BotSecret([string]$Label) {
  $secret = Read-Host $Label -AsSecureString
  return [System.Net.NetworkCredential]::new('', $secret).Password
}
try {
  $env:RENTSWOOP_TELEGRAM = Read-BotSecret 'Telegram bot token'
  $env:RENTSWOOP_NOTION = Read-BotSecret 'Notion internal token'
  node scripts/setup.ts
} finally {
  Pop-Location
  Remove-Item Env:RENTSWOOP_TELEGRAM, Env:RENTSWOOP_NOTION -ErrorAction SilentlyContinue
}
