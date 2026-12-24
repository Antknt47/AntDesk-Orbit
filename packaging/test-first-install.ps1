#requires -Version 7.0
# Run in a fresh Windows x64 VM with the wallpaper in Local mode.
# Use -VerifyOnly to inspect an existing installation without changing anything.
[CmdletBinding(DefaultParameterSetName='Install')]
param(
    [Parameter(Mandatory,ParameterSetName='Install')][string]$ReleaseDir,
    [Parameter(Mandatory,ParameterSetName='Verify')][switch]$VerifyOnly
)
$ErrorActionPreference='Stop'
if (!$VerifyOnly) {
    if ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrator')) {
        throw 'Start from a standard PowerShell session to observe UAC.'
    }
    foreach ($path in 'HKLM:\SYSTEM\CurrentControlSet\Services\PawnIO',
        'HKLM:\SYSTEM\CurrentControlSet\Services\AntDeskOrbitMonitor',
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO',
        "$env:ProgramFiles\PawnIO","$env:ProgramFiles\AntDesk-Orbit\Monitor") {
        if (Test-Path -LiteralPath $path) {throw "Use a clean VM. Found $path"}
    }
    $setup=(Resolve-Path -LiteralPath (Join-Path $ReleaseDir 'Orbit.Monitor.Setup.exe')).Path
    $digest=(Get-FileHash -LiteralPath $setup).Hash
    if ((Get-Content -LiteralPath (Join-Path $ReleaseDir 'SHA256SUMS.txt')) -notcontains "$digest  Orbit.Monitor.Setup.exe") {
        throw 'Release manifest mismatch'
    }
    $log=Join-Path $env:TEMP ("Orbit-"+[guid]::NewGuid()+".log")
    Write-Host "Observe the number of administrator prompts. Setup log $log"
    $process=Start-Process -FilePath $setup -ArgumentList ('/LOG="'+$log+'"') -Wait -PassThru
    if ($process.ExitCode -or !(Select-String -LiteralPath $log -SimpleMatch 'PawnIO installer exit: 0')) {
        throw "Inspect setup result and driver restart requirements in $log"
    }
}
$monitor=Get-Service AntDeskOrbitMonitor
if ($monitor.Status -ne 'Running' -or $monitor.StartType -ne 'Automatic') {throw 'Monitor is not running automatically'}
if ((Get-Service PawnIO).Status -ne 'Running') {throw 'Driver is not running'}
$base='http://127.0.0.1:48127'
if ((Invoke-RestMethod "$base/health" -NoProxy -TimeoutSec 10) -ne 'Orbit.Monitor/1') {throw 'Unexpected endpoint'}
$a=Invoke-RestMethod "$base/v1/snapshot" -NoProxy -TimeoutSec 20
Start-Sleep -Seconds 2
$b=Invoke-RestMethod "$base/v1/snapshot" -NoProxy -TimeoutSec 20
if ($b.timestamp -le $a.timestamp -or !$b.values.ram) {throw 'No fresh telemetry'}
foreach ($origin in 'null','file://','http://127.0.0.1:4173','http://localhost:5173') {
    $response=Invoke-WebRequest "$base/v1/snapshot" -Headers @{Origin=$origin} -TimeoutSec 10 -NoProxy
    if ($response.Headers['Access-Control-Allow-Origin'][0] -cne $origin) {throw "Missing allowed origin $origin"}
}
foreach ($origin in 'https://example.org','http://localhost:5173/path') {
    $response=Invoke-WebRequest "$base/v1/snapshot" -Headers @{Origin=$origin} -TimeoutSec 10 -NoProxy -SkipHttpErrorCheck
    if ($response.StatusCode -ne 403 -or $response.Headers['Access-Control-Allow-Origin']) {throw "Unexpected origin access $origin"}
}
$b.values
