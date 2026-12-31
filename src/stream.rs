//! Leads the stream through the engine. OBS keeps its own settings: just before it connects it is handed a second service
//! that points at this PC, and gets the real one back right after. The running stream holds on to the second one, so
//! reconnecting also stays on this path.
use crate::ffi::*;
use std::sync::{Arc, Mutex};
use vantix::config::{Destination, RtmpUrl, MAIN};
use vantix::engine::Engine;
use vantix::{lock, LOCAL_KEY, OLD_LOCAL_KEY};
use windows_sys::Win32::UI::WindowsAndMessaging::{KillTimer, SetTimer};

/// OBS objects we hold a reference to. OBS calls all of this on its main thread.
struct Held { ours: usize, theirs: usize }
static HELD: Mutex<Held> = Mutex::new(Held { ours: 0, theirs: 0 });

const APP: &str = "OBS sends this stream to the VantixDelay app, so use the app. To use this panel, close the app before you stream.";
const ENHANCED: &str = "Enhanced Broadcasting goes around VantixDelay, so this stream has no delay. Turn it off in OBS under Settings > Stream.";
const KIND: &str = "VantixDelay cannot delay this kind of stream. Choose Twitch, YouTube, Kick or another RTMP service in OBS under Settings > Stream.";
const NOWHERE: &str = "Choose your platform in OBS under Settings > Stream.";

struct Output(P);
impl Drop for Output { fn drop(&mut self) { unsafe { obs_output_release(self.0) } } }

enum Target { Platform(Destination), App(u16), None }

/// Where OBS is set to stream to.
unsafe fn target(s: P) -> Result<Target, &'static str> {
    let info = |k| text(obs_service_get_connect_info(s, k));
    let (url, key) = (info(SERVER_URL), info(STREAM_KEY));
    if url.is_empty() { return Ok(Target::None); }
    let Ok(u) = RtmpUrl::parse(&url) else { return Err(KIND) };
    if !info(USERNAME).is_empty() { return Err(KIND); } // a server with its own login
    let first = key.split('?').next().unwrap_or("");
    if u.loopback() && (first == LOCAL_KEY || first == OLD_LOCAL_KEY || u.port == 1935 && u.app == "live") { return Ok(Target::App(u.port)); }
    let name = Data(obs_service_get_settings(s)).get(c"service");
    let about = format!("{name} {}", u.host).to_lowercase();
    // Kick runs on Amazon's servers and is usually entered in OBS as a custom server.
    let platform = [("twitch", "twitch"), ("youtube", "youtube"), ("kick", "kick"), ("live-video.net", "kick"), ("tiktok", "tiktok")].into_iter().find(|p| about.contains(p.0)).map_or("custom", |p| p.1);
    let name = match name.split(" - ").next() { Some(n) if !n.is_empty() => n.to_string(), _ if platform != "custom" => vantix::config::default_name(platform).into(), _ => u.host };
    Ok(Target::Platform(Destination { id: MAIN.into(), name: name.chars().take(40).collect(), platform: platform.into(), url, key, enabled: true, delayed: true }))
}

/// Shows the platform from OBS in the panel while nothing runs.
pub fn look(e: &Arc<Engine>) {
    if e.snap().state != "offline" { return; }
    match unsafe { target(obs_frontend_get_streaming_service()) } {
        // Without a key OBS has not been set up yet; the row would only confuse.
        Ok(Target::Platform(d)) if !d.key.is_empty() => { e.set_main(Some(d)); e.set_notice(""); }
        Err(m) => { e.set_main(None); e.set_notice(m); }
        _ => { e.set_main(None); e.set_notice(""); }
    }
}

/// OBS is about to connect.
pub fn take(e: &Arc<Engine>) {
    give_back();
    match unsafe { swap(e) } {
        Ok(()) => e.set_notice(""),
        Err(m) => { log(&format!("this stream is not delayed: {m}")); e.set_notice(m); }
    }
}

unsafe fn swap(e: &Arc<Engine>) -> Result<(), &'static str> {
    // The one from the stream before. A service that goes away also leaves its output, so this comes first.
    obs_service_release(std::mem::take(&mut lock(&HELD).ours) as P);
    let out = Output(obs_frontend_get_streaming_output());
    if out.0.is_null() { return Err("OBS did not say how it streams."); }
    if text(obs_output_get_name(out.0)).contains("multitrack") { return Err(ENHANCED); }

    let theirs = obs_frontend_get_streaming_service();
    let main = match target(theirs)? {
        Target::Platform(d) => Some(d),
        Target::App(port) if vantix::win::listen(port, 1).is_err() => return Err(APP), // someone is there
        Target::App(_) => None, // set up for the app, but the app is closed: its platforms were taken over
        Target::None => return Err(NOWHERE),
    };
    let cfg = e.snap().cfg;
    if main.is_none() && !cfg.destinations.iter().any(|d| d.enabled && d.id != MAIN) { return Err(NOWHERE); }
    if cfg.rtmp_port == 0 { return Err("VantixDelay could not open a port on this PC."); }
    e.set_main(main);

    // The same kind of service, so that OBS keeps everything it does for this platform, like the VOD track of Twitch.
    let here = format!("rtmp://127.0.0.1:{}/live", cfg.rtmp_port);
    let make = |kind: S| {
        let d = Data::new();
        obs_data_apply(d.0, Data(obs_service_get_settings(theirs)).0);
        let d = d.str(c"server", &here).str(c"key", LOCAL_KEY).bool(c"bwtest", false).bool(c"use_auth", false);
        obs_service_create(kind, c"VantixDelay".as_ptr(), d.0, NULL)
    };
    let mut ours = make(obs_service_get_type(theirs));
    if text(obs_service_get_connect_info(ours, SERVER_URL)) != here { // a service that insists on its own servers
        obs_service_release(ours);
        ours = make(c"rtmp_custom".as_ptr());
    }
    *lock(&HELD) = Held { ours: ours as usize, theirs: obs_service_get_ref(theirs) as usize };
    // The simple output mode has already chosen its service, the advanced one is about to do it.
    // Two services must never belong to one output: the first to go would cut the other off. The real one
    // moves to an output that is gone at once, which leaves it free.
    let gone = Output(obs_output_create(obs_output_get_id(out.0), c"VantixDelay".as_ptr(), NULL, NULL));
    if !gone.0.is_null() { obs_output_set_service(gone.0, theirs); }
    drop(gone);
    obs_output_set_service(out.0, ours);
    obs_frontend_set_streaming_service(ours);
    // OBS reads the service before it returns to its message loop, so the next message can put the real one back.
    SetTimer(std::ptr::null_mut(), 0, 10, Some(soon));
    log("the stream goes through VantixDelay");
    Ok(())
}

unsafe extern "system" fn soon(_: windows_sys::Win32::Foundation::HWND, _: u32, id: usize, _: u32) {
    KillTimer(std::ptr::null_mut(), id);
    give_back();
}

/// OBS closes. It waits by itself until nothing uses the service any more.
pub fn done() {
    give_back();
    unsafe { obs_service_release(std::mem::take(&mut lock(&HELD).ours) as P); }
}

/// Puts the service from the settings of OBS back in its place.
pub fn give_back() {
    let theirs = std::mem::take(&mut lock(&HELD).theirs) as P;
    if theirs.is_null() { return; }
    unsafe { obs_frontend_set_streaming_service(theirs); obs_service_release(theirs); }
}
