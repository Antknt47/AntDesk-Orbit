#requires -Version 7.0
param([string]$Compiler, [string]$PawnInstaller, [ValidatePattern('^[0-9a-fA-F]{40}$')][string]$SigningThumbprint,
      [string]$TimestampUrl='http://timestamp.digicert.com')
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    $version=(Get-Content package.json -Raw -Encoding utf8 | ConvertFrom-Json).version
    $project=[xml](Get-Content monitor/Orbit.Monitor.csproj -Raw -Encoding utf8)
    if ($version -ne $project.Project.PropertyGroup.Version) { throw 'Mismatched product versions' }
    if (!$Compiler) {
        $Compiler=@("$PWD\publish\tools\Inno\ISCC.exe","${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
          "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    }
    if (!$Compiler) { throw 'Specify -Compiler with the path to Inno Setup 6 ISCC.exe' }
    $Compiler=(Resolve-Path -LiteralPath $Compiler).Path
    $run=[guid]::NewGuid().ToString('N').Substring(0,8)
    $out="$PWD\publish\releases\$version-$run"
    $stage="$PWD\publish\build-$run"
    New-Item -ItemType Directory -Path $out | Out-Null
    $pin='1F519A22E47187F70A1379A48CA604981C4FCF694F4E65B734AAA74A9FBA3032'
    $driver="$stage\PawnIO_setup.exe"
    New-Item -ItemType Directory -Path $stage | Out-Null
    if ($PawnInstaller) {
        Copy-Item -LiteralPath $PawnInstaller -Destination $driver
    } else {
        Invoke-WebRequest 'https://github.com/namazso/PawnIO.Setup/releases/download/2.2.0/PawnIO_setup.exe' -OutFile $driver
    }
    if ((Get-FileHash $driver).Hash -ne $pin) { throw 'Unexpected PawnIO payload' }
    $signature=Get-AuthenticodeSignature $driver
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'CN=namazso\.eu,') { throw 'Invalid PawnIO signature' }
    $signOptions=@()
    if ($SigningThumbprint) {
        if ($TimestampUrl -notmatch '^https?://[a-zA-Z0-9./_-]+$') { throw 'Invalid timestamp URL' }
        $tool=(Get-Command signtool.exe -CommandType Application).Source
        $signOptions=@('/DSignOrbit',('/SOrbit=$q'+$tool+'$q sign /sha1 '+$SigningThumbprint+' /fd SHA256 /tr '+$TimestampUrl+' /td SHA256 $f'))
    }
    npm run build
    if ($LASTEXITCODE) { throw 'Wallpaper build failed' }
    dotnet restore monitor --locked-mode
    if ($LASTEXITCODE) { throw 'Locked restore failed' }
    dotnet publish monitor -c Release --no-restore -o $stage -p:DebugType=None -p:DebugSymbols=false
    if ($LASTEXITCODE) { throw 'Monitor publish failed' }
    node packaging/monitor-notices.mjs $stage
    if ($LASTEXITCODE) { throw 'Missing license or unreviewed dependency' }
    if ($SigningThumbprint) {
        & $tool sign /sha1 $SigningThumbprint /fd SHA256 /tr $TimestampUrl /td SHA256 "$stage\Orbit.Monitor.exe"
        if ($LASTEXITCODE) { throw 'Service signing failed' }
    }
    & $Compiler /Q @signOptions "/DPawnHash=$pin" "/DPayload=$stage" "/DReleaseDir=$out" "/DAppVersion=$version" packaging/monitor.iss
    if ($LASTEXITCODE) { throw 'Installer compilation failed' }
    if ($SigningThumbprint) {
        foreach ($file in "$stage\Orbit.Monitor.exe","$out\Orbit.Monitor.Setup.exe") {
            $signed=Get-AuthenticodeSignature $file
            if ($signed.Status -ne 'Valid' -or !$signed.TimeStamperCertificate -or $signed.SignerCertificate.Thumbprint -ne $SigningThumbprint) { throw "Signature verification failed: $file" }
        }
    }
    $zip="$out\AntDesk-Orbit.zip"
    [IO.Compression.ZipFile]::CreateFromDirectory("$PWD\dist",$zip)
    $checks=foreach($file in 'AntDesk-Orbit.zip','Orbit.Monitor.Setup.exe') {
        $hash=(Get-FileHash -LiteralPath "$out\$file" -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $file"
    }
    $checks | Set-Content -LiteralPath "$out\SHA256SUMS.txt" -Encoding utf8
    Write-Output $out
} finally {
    Pop-Location
}
