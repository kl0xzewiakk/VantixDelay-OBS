# VantixDelay for OBS

Add, change or remove stream delay while you are live, from a panel inside OBS. Nothing to set up: press **Start Streaming** as always.

![The VantixDelay panel in OBS](docs/obs.png)

- **Your OBS settings stay as they are.** The plugin reads the platform and the stream key from OBS when a stream starts. There is no server or key to paste.
- **Instant:** a delay is on, or off, at the next keyframe. The stream never disconnects.
- **ARM and GO:** prepare a delay without viewers noticing, then apply it with one press.
- **Overlay in one click:** a small pill in your scene that shows `LIVE` or your delay. 6 styles and 12 colours.
- **Several platforms at once:** add Twitch, YouTube, Kick, TikTok or any RTMP/RTMPS server next to the one in OBS.
- **Hotkeys** in the settings of OBS: on/off or GO, ARM, back to live, 5 seconds more or less.
- **English, French and Polish.**

There is also [VantixDelay as an app](https://github.com/kl0xzewiakk/VantixDelay), with a command line and a Stream Deck plugin. Use one of them at a time. On its first start the plugin copies platforms, keys and the look of the overlay from the app, if you have it.

## Install

Open PowerShell and run:

```powershell
irm https://vantixfps.pl/obs | iex
```

Then open OBS, or restart it. The panel opens by itself; later you find it in the **Docks** menu. The command needs no administrator rights and also updates an older version.

By hand: download the zip from [Releases](https://github.com/kl0xzewiakk/VantixDelay-OBS/releases) and put the folder `vantixdelay-obs` into `C:\ProgramData\obs-studio\plugins`.

It needs 64-bit Windows and OBS 31 or later. It is tested with OBS 33.

## What it cannot delay

- **Enhanced Broadcasting** of Twitch sends several qualities on a path of its own. Turn it off under **Settings > Stream**.
- **SRT, RIST and WHIP** (WebRTC), and custom servers with a user name and password.

Those streams still start as usual, and the panel says that they have no delay.

If OBS is still set up for the VantixDelay app (`rtmp://127.0.0.1/live`) and the app is closed, the plugin streams to the platforms it copied from the app.

## Updates

The plugin checks GitHub for a new release and installs it by itself, never while you are streaming. The new version starts the next time you open OBS. Turn this off under **Settings** in the panel.

## Remove

Close OBS, then run:

```powershell
$env:VANTIXDELAY_REMOVE = 1; irm https://vantixfps.pl/obs | iex
```

## Privacy

It only listens on your own PC. There is no account and no telemetry; only the update check contacts GitHub. Keys of extra platforms are encrypted for your Windows user. The key from OBS is never saved by the plugin.

## Build

With [Rust](https://rustup.rs) (`x86_64-pc-windows-gnu`), run `./build.ps1`. The delay itself is in the [app's repository](https://github.com/kl0xzewiakk/VantixDelay). `node tests/obs.js <copy of the OBS folder>` runs the plugin in a real OBS on a hidden desktop and streams to a fake platform; it needs Node and Python.

## License

GPL-2.0-or-later, like OBS. The code shared with the app is MIT.

Designed by [www.vantixfps.pl](https://www.vantixfps.pl).
