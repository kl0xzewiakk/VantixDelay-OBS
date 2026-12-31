# Installs or updates the VantixDelay plugin for OBS. No administrator rights needed.
#   irm https://vantixfps.pl/obs | iex
# To remove it, set $env:VANTIXDELAY_REMOVE = 1 first. Your settings stay.
& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    # OBS looks here for plugins, wherever OBS itself is installed.
    $plugins = Join-Path $env:ProgramData 'obs-studio\plugins'
    $dir = Join-Path $plugins 'vantixdelay-obs'
    $dll = Join-Path $dir 'bin\64bit\vantixdelay-obs.dll'
    $open = [bool](Get-Process obs64 -ErrorAction SilentlyContinue)

    if ($env:VANTIXDELAY_REMOVE) {
        if (-not (Test-Path $dir)) { Write-Host 'The VantixDelay plugin is not installed.'; return }
        if ($open) { throw 'Close OBS first, then run this again.' }
        Remove-Item $dir -Recurse -Force
        Write-Host 'The VantixDelay plugin is removed.'
        return
    }

    Write-Host 'Downloading VantixDelay for OBS...'
    $api = 'https://api.github.com/repos/kl0xzewiakk/VantixDelay-OBS/releases/latest'
    # Only for the automatic tests, and only from this PC.
    if ($env:VANTIXDELAY_UPDATE_URL -like 'http://127.0.0.1:*') { $api = $env:VANTIXDELAY_UPDATE_URL }
    $release = Invoke-RestMethod $api -Headers @{ 'User-Agent' = 'VantixDelay-installer' }
    $asset = $release.assets | Where-Object { $_.name -like 'VantixDelay-OBS-*-win64.zip' } | Select-Object -First 1
    if (-not $asset) { throw 'The latest release has no Windows download.' }
    New-Item -ItemType Directory -Force (Split-Path $dll) | Out-Null
    $zip = Join-Path $dir 'download.zip'
    $new = Join-Path $dir 'download'
    try {
        Invoke-WebRequest $asset.browser_download_url -OutFile $zip -UseBasicParsing
        if ($asset.digest -notlike 'sha256:*') { throw 'GitHub did not provide a checksum for the download.' }
        if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $asset.digest.Substring(7)) { throw 'The download is damaged. Run the command again.' }
        Expand-Archive $zip -DestinationPath $new -Force
        # Windows lets a file that is in use be renamed, so this also works while OBS is open, even during a stream.
        if (Test-Path $dll) {
            Remove-Item "$dll.old" -Force -ErrorAction SilentlyContinue
            if (Test-Path "$dll.old") { throw 'An update is already waiting. Restart OBS first, then run this again if you still need to.' }
            Move-Item $dll "$dll.old"
        }
        try { Copy-Item (Join-Path $new 'vantixdelay-obs\bin\64bit\vantixdelay-obs.dll') $dll }
        catch { if (Test-Path "$dll.old") { Move-Item "$dll.old" $dll -Force }; throw }
        Remove-Item "$dll.old" -Force -ErrorAction SilentlyContinue
    }
    finally { Remove-Item $zip, $new -Recurse -Force -ErrorAction SilentlyContinue }

    Write-Host "VantixDelay for OBS $((Get-Item $dll).VersionInfo.FileVersion -replace '\.0$') is installed."
    if ($open) { Write-Host 'Restart OBS when you are not streaming. The VantixDelay panel then opens by itself.' }
    else { Write-Host 'Open OBS. The VantixDelay panel opens by itself.' }
}
