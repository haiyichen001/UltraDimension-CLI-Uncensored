[CmdletBinding()]
param([string]$Source = $PSScriptRoot, [switch]$Silent, [switch]$VerifyOnly)
$ErrorActionPreference = 'Stop'
$Name = 'ud-@VERSION@-win32-x64-setup.exe'
$Expected = '@SETUP@'
if (-not [Environment]::Is64BitOperatingSystem) { throw 'Requires Windows x64' }
if ($Source -match '^https://') {
    $File = Join-Path ([IO.Path]::GetTempPath()) ("ud-" + [Guid]::NewGuid() + ".exe")
    Invoke-WebRequest -UseBasicParsing -Uri ($Source.TrimEnd('/') + '/' + $Name) -OutFile $File
} else {
    $File = Join-Path $Source $Name
}
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $File).Hash -ne $Expected) { throw 'SHA256 mismatch' }
if ($VerifyOnly) { Write-Output "Verified $Name"; return }
$Params = @('/NORESTART')
if ($Silent) { $Params += '/VERYSILENT' }
$Style = if ($Silent) { 'Hidden' } else { 'Normal' }
$Result = Start-Process -FilePath $File -ArgumentList $Params -Wait -PassThru -WindowStyle $Style
if ($Result.ExitCode -ne 0) { throw "Setup failed with exit code $($Result.ExitCode)" }
Write-Output 'Open a new terminal and run ud login.'
