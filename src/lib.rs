//! VantixDelay inside OBS: the engine of the app, with a panel in the OBS window and nothing to set up.
mod ffi;
mod qt;
mod stream;

use ffi::*;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, OnceLock};
use vantix::config::{Config, LANGS};
use vantix::engine::Engine;
use vantix::update::{Hooks, Updater};
use vantix::{http, paths, ui};
use windows_sys::Win32::System::LibraryLoader::{GetModuleFileNameW, GetModuleHandleExW, GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, GET_MODULE_HANDLE_EX_FLAG_PIN};

/// The app uses 7788, so both can be open at the same time.
const PORT: i32 = 7789;
const VERSION: &str = env!("CARGO_PKG_VERSION");

static MODULE: AtomicUsize = AtomicUsize::new(0);
static FIRST: AtomicBool = AtomicBool::new(false);
static ENGINE: OnceLock<Arc<Engine>> = OnceLock::new();
fn engine() -> Option<&'static Arc<Engine>> { ENGINE.get() }

#[no_mangle]
pub extern "C" fn obs_module_set_pointer(m: P) { MODULE.store(m as usize, SeqCst); }
/// The oldest OBS with everything used here.
#[no_mangle]
pub extern "C" fn obs_module_ver() -> u32 { 31 << 24 }
#[no_mangle]
pub extern "C" fn obs_module_name() -> S { c"VantixDelay".as_ptr() }
#[no_mangle]
pub extern "C" fn obs_module_description() -> S { c"Change stream delay while you are live".as_ptr() }
#[no_mangle]
pub extern "C" fn obs_module_author() -> S { c"VANTIX".as_ptr() }
#[no_mangle]
pub extern "C" fn obs_module_unload() {}

#[no_mangle]
pub extern "C" fn obs_module_load() -> bool {
    match std::panic::catch_unwind(load) {
        Ok(Ok(())) => { log(concat!("version ", env!("CARGO_PKG_VERSION"), " loaded")); true }
        Ok(Err(e)) => { log(&format!("not loaded: {e}")); false }
        Err(_) => { log("not loaded: internal error"); false }
    }
}

/// The file this code was loaded from. Also keeps it in memory until OBS has closed: its threads run to the very end.
fn own_file() -> Option<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    unsafe {
        let mut m = std::ptr::null_mut();
        if GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_PIN, own_file as *const () as _, &mut m) == 0 { return None; }
        let mut b = vec![0u16; 4096];
        let n = GetModuleFileNameW(m, b.as_mut_ptr(), b.len() as u32) as usize;
        Some(std::ffi::OsString::from_wide(&b[..n]).into())
    }
}

fn load() -> Result<(), String> {
    ffi::load()?;
    let dll = own_file().ok_or("own file not found")?;
    let home = unsafe {
        let p = obs_module_get_config_path(MODULE.load(SeqCst) as P, c"".as_ptr());
        let s = text(p);
        bfree(p as P);
        // OBS gives a path relative to its program folder when it is portable.
        std::path::absolute(s.trim_end_matches(['/', '\\'])).map_err(|e| e.to_string())?
    };
    vantix::embed(vantix::Plugin {
        version: VERSION, repo: "https://github.com/kl0xzewiakk/VantixDelay-OBS", releases: "https://api.github.com/repos/kl0xzewiakk/VantixDelay-OBS/releases/latest",
        zip: "VantixDelay-OBS", files: vec![("vantixdelay-obs/bin/64bit/vantixdelay-obs.dll", dll)], home, add_overlay,
    });
    let cfg = settings()?;
    let engine = Engine::new(cfg);
    let updater = Updater::new(engine.clone(), Hooks { ready: Box::new(|| true), restart: Box::new(|| {}), changed: Box::new(ui::notify) });
    engine.on_change(ui::notify);
    let _ = engine.start(); // the panel shows why when this fails
    let http_error = http::start(engine.clone(), Box::new(|| {}), Box::new(|| {})).err().unwrap_or_default();
    let window = ui::dock(engine.clone(), updater.clone(), http_error);
    let widget = Some(window).filter(|w| *w != 0).and_then(qt::wrap).ok_or("this OBS version cannot show the panel")?;
    let _ = ENGINE.set(engine);
    unsafe {
        if !obs_frontend_add_dock_by_id(c"VantixDelay".as_ptr(), c"VantixDelay".as_ptr(), widget) { return Err("the panel already exists".into()); }
        obs_frontend_add_event_callback(on_event, NULL);
        obs_frontend_add_save_callback(on_save, NULL);
    }
    updater.start();
    Ok(())
}

/// The first start takes over what was set in the app: platforms, keys and the look of the overlay.
fn settings() -> Result<Config, String> {
    let (own, app) = (paths::config_file(), paths::app_home().join("config.json"));
    let first = !own.exists();
    FIRST.store(first, SeqCst);
    if first && app.exists() { copy(&app, &own); }
    let taken = own.exists();
    let mut c = Config::load().or_else(|e| if first { let _ = std::fs::remove_file(&own); Config::load() } else { Err(e) })?;
    if first {
        c.http_port = PORT;
        (c.hotkeys, c.close_to_tray) = (false, false);
        if !taken {
            let l = text(unsafe { obs_get_locale() });
            c.lang = LANGS.iter().find(|x| l.starts_with(*x)).unwrap_or(&"en").to_string();
            c.destinations.clear(); // the platform comes from OBS
        }
        let _ = c.save();
    }
    Config::keep_copy();
    c.rtmp_port = 0; // any free port: OBS is told the address at every start
    Ok(c)
}

fn copy(from: &Path, to: &Path) {
    if let Some(d) = to.parent() { let _ = std::fs::create_dir_all(d); }
    let _ = std::fs::copy(from, to);
}

unsafe extern "C" fn on_event(e: i32, _: P) {
    let Some(engine) = engine() else { return };
    let _ = std::panic::catch_unwind(|| match e {
        STREAMING_STARTING => stream::take(engine),
        STREAMING_STARTED | STREAMING_STOPPED => stream::give_back(),
        PROFILE_CHANGED => stream::look(engine),
        FINISHED_LOADING => {
            stream::look(engine);
            if FIRST.swap(false, SeqCst) { qt::show(); }
        }
        EXIT => stream::done(),
        _ => {}
    });
}

// ---- hotkeys: OBS shows them in its settings, and keeps them with the scene collection ----

const KEYS: [(&std::ffi::CStr, &str, &str); 5] = [
    (c"VantixDelay.Toggle", "VantixDelay: delay on/off or GO", "VantixDelay: włącz/wyłącz delay albo GO"),
    (c"VantixDelay.Arm", "VantixDelay: ARM or cancel", "VantixDelay: ARM albo anuluj"),
    (c"VantixDelay.Live", "VantixDelay: back to live", "VantixDelay: powrót na żywo"),
    (c"VantixDelay.More", "VantixDelay: 5 seconds more", "VantixDelay: 5 sekund więcej"),
    (c"VantixDelay.Less", "VantixDelay: 5 seconds less", "VantixDelay: 5 sekund mniej"),
];
static IDS: OnceLock<Vec<usize>> = OnceLock::new();

unsafe extern "C" fn on_key(which: P, _: usize, _: P, down: bool) {
    let (Some(e), true) = (engine(), down) else { return };
    let _ = std::panic::catch_unwind(|| match which as usize {
        0 => e.toggle(),
        1 => if e.snap().armed.is_some() { e.disarm() } else { e.arm(None) },
        2 => e.set_delay(0),
        3 => e.adjust(5),
        _ => e.adjust(-5),
    });
}

unsafe extern "C" fn on_save(data: P, saving: bool, _: P) {
    let ids = IDS.get_or_init(|| {
        let polish = text(obs_get_locale()).starts_with("pl");
        KEYS.iter().enumerate().map(|(i, (id, en, pl))| obs_hotkey_register_frontend(id.as_ptr(), c(if polish { pl } else { en }).as_ptr(), on_key, i as P)).collect()
    });
    if saving {
        let all = Data::new();
        for (id, k) in ids.iter().zip(KEYS) { let l = obs_hotkey_save(*id); obs_data_set_array(all.0, k.0.as_ptr(), l); obs_data_array_release(l); }
        obs_data_set_obj(data, c"VantixDelay".as_ptr(), all.0);
    } else {
        let all = Data(obs_data_get_obj(data, c"VantixDelay".as_ptr()));
        if all.0.is_null() { return; }
        for (id, k) in ids.iter().zip(KEYS) { let l = obs_data_get_array(all.0, k.0.as_ptr()); obs_hotkey_load(*id, l); obs_data_array_release(l); }
    }
}

/// Adds the overlay to the scene that is open, or shows it there again. It covers the whole picture; the badge finds its corner.
fn add_overlay() -> Result<(), String> {
    const NAME: &std::ffi::CStr = c"VantixDelay Overlay";
    let port = engine().map_or(PORT, |e| e.snap().cfg.http_port);
    unsafe {
        if obs_get_source_output_flags(c"browser_source".as_ptr()) == 0 { return Err("This OBS has no browser source, so the overlay cannot be added.".into()); }
        let mut v = VideoInfo::default();
        if !obs_get_video_info(&mut v) { (v.base_width, v.base_height) = (1920, 1080); }
        let set = Data::new().str(c"url", &format!("http://127.0.0.1:{port}/overlay")).int(c"width", v.base_width as i64).int(c"height", v.base_height as i64).bool(c"shutdown", false).str(c"css", "");
        let place = obs_frontend_get_current_scene();
        let scene = obs_scene_from_source(place);
        let mut src = obs_get_source_by_name(NAME.as_ptr());
        if src.is_null() { src = obs_source_create(c"browser_source".as_ptr(), NAME.as_ptr(), set.0, NULL); } else { obs_source_update(src, set.0); }
        let mut item = obs_scene_find_source(scene, NAME.as_ptr());
        if item.is_null() { item = obs_scene_add(scene, src); }
        if !item.is_null() { obs_sceneitem_set_visible(item, true); }
        obs_source_release(src);
        obs_source_release(place);
        Ok(())
    }
}
