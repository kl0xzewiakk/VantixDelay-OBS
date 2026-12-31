# Builds the plugin into .\dist\vantixdelay-obs, laid out the way OBS wants it. -App uses the app's code from a folder instead of GitHub.
param([string]$App)
$ErrorActionPreference = 'Stop'
$cargo = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { "$env:USERPROFILE\.cargo" }
# Nothing of this PC ends up in the file, and it needs nothing else installed.
$env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$cargo=cargo$([char]0x1f)--remap-path-prefix=$(Split-Path $PSScriptRoot)=src$([char]0x1f)-Ctarget-feature=+crt-static"
$exe = if (Get-Command cargo -ErrorAction SilentlyContinue) { 'cargo' } else { "$cargo\bin\cargo.exe" }
$more = @(if ($App) { '--config', "patch.'https://github.com/kl0xzewiakk/VantixDelay'.vantixdelay.path='$($App -replace '\\', '/')'" } else { '--locked' })
$ErrorActionPreference = 'Continue'
& $exe build --release @more --manifest-path "$PSScriptRoot\Cargo.toml" --target-dir "$PSScriptRoot\target"
if ($LASTEXITCODE) { throw 'The build failed' }
$to = "$PSScriptRoot\dist\vantixdelay-obs\bin\64bit"
New-Item -ItemType Directory -Force $to | Out-Null
Copy-Item "$PSScriptRoot\target\release\vantixdelay_obs.dll" "$to\vantixdelay-obs.dll" -Force
Get-Item "$to\vantixdelay-obs.dll" | Select-Object Name, Length
