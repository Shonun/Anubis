param(
  [string]$InstallDir = (Split-Path -Parent $MyInvocation.MyCommand.Path),
  [string]$CurrentVersion = '0.0.0',
  [string]$ManifestUrl = 'https://technic-solution.de:9119/voice/install.json',
  [switch]$RestartOnly
)

$ErrorActionPreference = 'Stop'
$exeName = 'Anubis Desktop.exe'
$log = Join-Path $InstallDir 'update.log'
$backupRoot = Join-Path $InstallDir 'backups'
$tempRoot = Join-Path $InstallDir '.update-temp'
$lock = Join-Path $InstallDir 'update.lock'
$helperDir = Join-Path $env:LOCALAPPDATA 'AnubisClientHelper'
$exclude = @('backups', '.update-temp', 'update.log', 'update.lock', 'update-desktop.ps1')

function Log([string]$Message) {
  try {
    $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $Message
    Add-Content -Path $log -Value $line -Encoding UTF8
  } catch {}
}

function Sha256([string]$Path) {
  return (Get-FileHash -Algorithm SHA256 -Path $Path).Hash.ToLower()
}

function Get-HelperVersion {
  $vj = Join-Path $helperDir 'version.json'
  if (Test-Path $vj) {
    try { return [string](Get-Content $vj -Raw | ConvertFrom-Json).version } catch {}
  }
  try {
    $r = Invoke-RestMethod -Uri 'http://127.0.0.1:8765/status' -TimeoutSec 3
    if ($r.version) { return [string]$r.version }
  } catch {}
  return '0.0.0'
}

function Start-Anubis {
  $exe = Join-Path $InstallDir $exeName
  if (Test-Path $exe) { Start-Process -FilePath $exe | Out-Null }
}

function Start-Helper {
  try {
    $r = Invoke-RestMethod -Uri 'http://127.0.0.1:8765/status' -TimeoutSec 2
    if ($r.ok) { return }
  } catch {}
  $vbs = Join-Path $helperDir 'start_hidden.vbs'
  if (Test-Path $vbs) { Start-Process -FilePath $vbs | Out-Null }
}

function Stop-Anubis {
  $procs = Get-CimInstance Win32_Process -Filter "Name='Anubis Desktop.exe'" -ErrorAction SilentlyContinue
  if ($procs) {
    $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }
  Start-Sleep -Milliseconds 1500
}

function Backup-Desktop {
  if (-not (Test-Path $backupRoot)) { New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null }
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $backup = Join-Path $backupRoot ($CurrentVersion + '-' + $stamp)
  New-Item -ItemType Directory -Path $backup -Force | Out-Null
  Get-ChildItem -LiteralPath $InstallDir -Force |
    Where-Object { $exclude -notcontains $_.Name } |
    Copy-Item -Destination $backup -Recurse -Force
  Get-ChildItem -LiteralPath $backupRoot -Directory |
    Sort-Object LastWriteTime -Descending |
    Select-Object -Skip 3 |
    ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
  return $backup
}

function Copy-Desktop([string]$Source) {
  Get-ChildItem -LiteralPath $Source -Force |
    Where-Object { $exclude -notcontains $_.Name } |
    Copy-Item -Destination $InstallDir -Recurse -Force
}

function Rollback([string]$Backup) {
  Log 'Rollback wird gestartet.'
  Stop-Anubis
  if ($Backup -and (Test-Path $Backup)) {
    Get-ChildItem -LiteralPath $Backup -Force |
      Where-Object { $exclude -notcontains $_.Name } |
      Copy-Item -Destination $InstallDir -Recurse -Force
  }
  Start-Anubis
  Start-Helper
  Log 'Rollback beendet.'
}

if (Test-Path $lock) {
  $lockAge = (Get-Date) - (Get-Item $lock).LastWriteTime
  $owner = 0
  try { $owner = [int]((Get-Content $lock -Raw).Trim()) } catch { $owner = 0 }
  $ownerAlive = $false
  if ($owner -gt 0) {
    try { if (Get-Process -Id $owner -ErrorAction Stop) { $ownerAlive = $true } } catch {}
  }
  if ($lockAge.TotalMinutes -gt 15 -or -not $ownerAlive) {
    Log 'Alter Update-Lock entfernt.'
    Remove-Item $lock -Force -ErrorAction SilentlyContinue
  } else {
    Log 'Update laeuft bereits; uebersprungen.'
    exit 0
  }
}
New-Item -ItemType File -Path $lock -Force | Out-Null
Add-Content -Path $lock -Value $PID
$desktopBackup = $null

try {
  Log 'Update gestartet. Installationsordner: ' + $InstallDir
  if ($RestartOnly) {
    Log 'Neustart nur wird gestartet.'
    Stop-Anubis
    Start-Anubis
    Start-Helper
    Log 'Neustart beendet.'
    exit 0
  }
  if (Test-Path $tempRoot) { Remove-Item $tempRoot -Recurse -Force -ErrorAction SilentlyContinue }
  New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null

  $manifest = Invoke-RestMethod -Uri $ManifestUrl -TimeoutSec 20
  if (-not $manifest.desktop) { throw 'Manifest enthaelt keinen Desktop-Eintrag.' }

  $newVersion = [string]$manifest.desktop.version
  if ([version]$newVersion -gt [version]$CurrentVersion) {
    $zip = Join-Path $tempRoot 'desktop.zip'
    Invoke-WebRequest -Uri ($ManifestUrl -replace '/install.json$', '') + '/' + $manifest.desktop.asset -OutFile $zip -TimeoutSec 120
    if ((Sha256 $zip) -ne ([string]$manifest.desktop.sha256).ToLower()) { throw 'Pruefsumme des Desktop-Pakets stimmt nicht.' }
    Log 'Desktop-Paket geprueft: ' + $newVersion

    $extract = Join-Path $tempRoot ('desktop-' + [guid]::NewGuid().ToString('N'))
    Expand-Archive -Path $zip -DestinationPath $extract -Force
    $pkg = Get-Content (Join-Path $extract 'resources/app/package.json') -Raw | ConvertFrom-Json
    if ($pkg.version -ne $newVersion) { throw 'Desktop-Paket passt nicht zur Manifest-Version.' }

    $desktopBackup = Backup-Desktop
    Log 'Backup: ' + $desktopBackup

    Stop-Anubis
    Copy-Desktop $extract
    Start-Anubis
    Log ('Desktop-Update erfolgreich: ' + $newVersion)
  } else {
    Log 'Kein Desktop-Update noetig.'
  }

  $helperVersion = Get-HelperVersion
  if ($manifest.version -and ([version]$helperVersion -lt [version]$manifest.version)) {
    $helperUpdater = Join-Path $helperDir 'anubis-update.ps1'
    if (-not (Test-Path $helperUpdater)) { throw 'Helper-Update-Skript fehlt.' }
    Log 'Helper-Update wird gestartet: ' + $manifest.version
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $helperUpdater
    if ($LASTEXITCODE -ne 0) { throw 'Helper-Update fehlgeschlagen.' }
    Start-Helper
    Log ('Helper-Update erfolgreich: ' + $manifest.version)
  } else {
    Log 'Kein Helper-Update noetig.'
  }

  Start-Helper
  Log 'Update abgeschlossen.'
  exit 0
} catch {
  Log ('Update fehlgeschlagen: ' + $_.Exception.Message)
  if ($desktopBackup) {
    Rollback $desktopBackup
  } else {
    Start-Anubis
    Start-Helper
  }
  exit 1
} finally {
  Remove-Item $lock -Force -ErrorAction SilentlyContinue
  Remove-Item $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
}