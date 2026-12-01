param(
    [int]$Port = $(if ($env:ZEN_DEBUG_PORT) { [int]$env:ZEN_DEBUG_PORT } else { 9222 })
)

$candidates = @(
    "$env:ProgramFiles\Zen Browser\zen.exe",
    "$env:LOCALAPPDATA\Programs\Zen Browser\zen.exe",
    "$env:LOCALAPPDATA\Zen Browser\zen.exe"
)

$zenExe = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $zenExe) {
    Write-Error "Zen Browser executable not found. Install Zen Browser or start it manually with --remote-debugging-port $Port."
    exit 1
}

$running = Get-Process -Name "zen" -ErrorAction SilentlyContinue
if ($running) {
    Write-Host "Closing running Zen Browser instance..."
    $running | ForEach-Object { $_.CloseMainWindow() | Out-Null }
    Start-Sleep -Seconds 2
    $stillRunning = Get-Process -Name "zen" -ErrorAction SilentlyContinue
    if ($stillRunning) {
        $stillRunning | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 1
    }
}

Write-Host "Launching Zen Browser with remote debugging on port $Port..."
Start-Process -FilePath $zenExe -ArgumentList "--remote-debugging-port", "$Port"

for ($i = 0; $i -lt 30; $i++) {
    try {
        $client = [System.Net.Sockets.TcpClient]::new()
        $async = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
        if ($async.AsyncWaitHandle.WaitOne(500)) {
            $client.EndConnect($async)
            $client.Close()
            Write-Host "Zen Browser is ready on port $Port!"
            exit 0
        }
        $client.Close()
    } catch {}
    Start-Sleep -Milliseconds 500
}

Write-Warning "Zen Browser started, but port $Port did not open within 15 seconds."
exit 1
