# launch-edge.ps1 — start a Chromium-family browser with CDP so an agent can attach.
#
# Why: under a sandbox, Chromium cannot create its IPC named pipes
#      (FATAL mojo platform_channel.cc ... 拒绝访问 0x5) and puppeteer.launch()
#      fails with `spawn EPERM`. The browser must be started by the host shell.
#
# Usage:
#   pwsh -ExecutionPolicy Bypass -File scripts/launch-edge.ps1                 # headless, port 9222
#   pwsh -ExecutionPolicy Bypass -File scripts/launch-edge.ps1 -Visible        # show the window
#   pwsh -ExecutionPolicy Bypass -File scripts/launch-edge.ps1 -KeepAlive      # stay in the foreground (background job)

param(
  [int]$Port = 9222,
  [switch]$Visible,
  [switch]$KeepAlive,
  [string]$ProfileDir = (Join-Path ([System.IO.Path]::GetTempPath()) "cdp-profile-$Port"),
  [string]$Url = "about:blank"
)

$ErrorActionPreference = 'Continue'

$candidates = @(
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)
$exe = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $exe) { Write-Error "No Edge/Chrome found. Checked:`n$($candidates -join "`n")"; exit 1 }

$browserArgs = @(
  "--remote-debugging-port=$Port",
  "--remote-allow-origins=*",
  "--user-data-dir=$ProfileDir",
  "--no-first-run",
  "--no-default-browser-check",
  "--window-size=1440,900"
)
if (-not $Visible) { $browserArgs += @('--headless=new', '--disable-gpu') }
$browserArgs += $Url

$proc = Start-Process -FilePath $exe -ArgumentList $browserArgs -PassThru
Write-Output "launched $exe (pid=$($proc.Id)) profile=$ProfileDir"

$ready = $false
for ($i = 0; $i -lt 60; $i++) {
  try {
    $v = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2
    Write-Output "CDP READY: $($v.Browser)  ws=$($v.webSocketDebuggerUrl)"
    $ready = $true
    break
  } catch { Start-Sleep -Milliseconds 500 }
}
if (-not $ready) {
  Write-Output "CDP NOT READY on port $Port — check the browser log or another instance holding the profile"
  exit 1
}

Write-Output "attach with: puppeteer.connect({ browserURL: 'http://127.0.0.1:$Port' })"
Write-Output "note: use browser.disconnect(), never browser.close() — the browser must outlive this agent step"

if ($KeepAlive) {
  Write-Output "keeping alive; Ctrl+C or kill the job to stop"
  while ($true) {
    Start-Sleep -Seconds 20
    if ($proc.HasExited) { Write-Output "browser exited"; break }
  }
} else {
  Write-Output "started in the background — if your shell kills its process tree on return, re-run with -KeepAlive as a background job"
}
