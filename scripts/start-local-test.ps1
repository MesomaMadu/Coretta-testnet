$ErrorActionPreference = 'Stop'
$repoPath = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$runtimePath = Join-Path $repoPath '.local-test'
$pgBinPath = Join-Path $runtimePath 'pg-minimal/pgsql/bin'
$pgDataPath = Join-Path $runtimePath 'pgdata'
$nodePath = (Get-Command node -ErrorAction Stop).Source

if (!(Test-Path -LiteralPath $pgDataPath)) { throw 'The isolated PostgreSQL data directory has not been initialized.' }
& (Join-Path $pgBinPath 'pg_isready.exe') -h 127.0.0.1 -p 55432 -q
if ($LASTEXITCODE -ne 0) {
  & (Join-Path $pgBinPath 'pg_ctl.exe') -D $pgDataPath -l (Join-Path $runtimePath 'postgres.log') -o '-h 127.0.0.1 -p 55432' -w start
  if ($LASTEXITCODE -ne 0) { throw 'Could not start the isolated PostgreSQL server.' }
}

# These process-local overrides prevent .env from selecting remote Supabase.
$env:DATABASE_URL = 'postgresql://coretta_test@127.0.0.1:55432/coretta_test'
$env:DIRECT_URL = $env:DATABASE_URL
$env:DEV_MODE = 'true'
$env:NODE_ENV = 'development'
$env:HOST = '127.0.0.1'
$env:PORT = '3001'
$env:CORS_ORIGIN = 'http://localhost:3000,http://127.0.0.1:3000'
$env:NEXT_PUBLIC_API_URL = 'http://localhost:3001'

function Test-LocalListener([int]$port) {
  $client = [System.Net.Sockets.TcpClient]::new()
  try { $client.Connect('127.0.0.1', $port); return $true }
  catch { return $false }
  finally { $client.Dispose() }
}

foreach ($port in @(3000, 3001)) {
  if (Test-LocalListener $port) { throw "Port $port is already in use. Inspect its process before restarting. No process was stopped." }
}
if (!(Test-Path -LiteralPath (Join-Path $repoPath 'apps/api/dist/index.js'))) { throw 'Build the API before starting local tests.' }

$apiProcess = Start-Process -FilePath $nodePath -ArgumentList 'dist/index.js' -WorkingDirectory (Join-Path $repoPath 'apps/api') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtimePath 'api.stdout.log') -RedirectStandardError (Join-Path $runtimePath 'api.stderr.log')
$landingProcess = Start-Process -FilePath $nodePath -ArgumentList 'node_modules/next/dist/bin/next','dev','--webpack','-H','127.0.0.1','-p','3000' -WorkingDirectory (Join-Path $repoPath 'apps/landing') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtimePath 'landing.stdout.log') -RedirectStandardError (Join-Path $runtimePath 'landing.stderr.log')
Write-Output "API PID $($apiProcess.Id), landing PID $($landingProcess.Id). Database 127.0.0.1:55432/coretta_test."
Write-Output 'Open http://localhost:3000 and http://localhost:3000/app. Nothing was deployed.'
