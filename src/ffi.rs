//! The part of libobs and obs-frontend-api this plugin uses. The functions are looked up when
//! OBS loads the plugin: no OBS files are needed to build, and an OBS that lacks one gets an error in its log, not a crash.
use std::ffi::{c_char, c_void, CStr, CString};
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};

/// Every OBS object is opaque here.
pub type P = *mut c_void;
pub type S = *const c_char;
pub const NULL: P = std::ptr::null_mut();

pub const STREAMING_STARTING: i32 = 0;
pub const STREAMING_STARTED: i32 = 1;
pub const STREAMING_STOPPED: i32 = 3;
pub const PROFILE_CHANGED: i32 = 15;
pub const EXIT: i32 = 17;
pub const FINISHED_LOADING: i32 = 26;

pub const SERVER_URL: u32 = 0;
pub const STREAM_KEY: u32 = 2;
pub const USERNAME: u32 = 4;

#[repr(C)]
#[derive(Default)]
pub struct VideoInfo { pub graphics_module: usize, pub fps_num: u32, pub fps_den: u32, pub base_width: u32, pub base_height: u32, rest: [u32; 24] }

pub type HotkeyFn = unsafe extern "C" fn(P, usize, P, bool);

/// The address of something another DLL of this process exports.
pub fn find(dll: &CStr, name: &CStr) -> Option<usize> {
    unsafe {
        let m = GetModuleHandleA(dll.as_ptr() as _);
        if m.is_null() { None } else { GetProcAddress(m, name.as_ptr() as _).map(|f| f as usize) }
    }
}

macro_rules! from {
    ($dll:literal, $load:ident { $(pub fn $n:ident($($a:ident: $t:ty),*) $(-> $r:ty)?;)* }) => {
        fn $load() -> Result<(), String> {
            $($n::AT.store(find($dll, unsafe { CStr::from_bytes_with_nul_unchecked(concat!(stringify!($n), "\0").as_bytes()) }).ok_or(concat!("this OBS has no ", stringify!($n)))?, Relaxed);)*
            Ok(())
        }
        $(
            mod $n { pub static AT: super::AtomicUsize = super::AtomicUsize::new(0); }
            #[allow(clippy::missing_safety_doc)]
            pub unsafe fn $n($($a: $t),*) $(-> $r)? {
                let f: unsafe extern "C" fn($($t),*) $(-> $r)? = std::mem::transmute($n::AT.load(Relaxed));
                f($($a),*)
            }
        )*
    };
}

/// Call this before any function below.
pub fn load() -> Result<(), String> { obs()?; frontend() }

from! { c"obs.dll", obs {
    pub fn bfree(p: P);
    pub fn obs_get_locale() -> S;
    pub fn obs_get_video_info(v: *mut VideoInfo) -> bool;
    pub fn obs_module_get_config_path(module: P, file: S) -> *mut c_char;

    pub fn obs_data_create() -> P;
    pub fn obs_data_release(d: P);
    pub fn obs_data_apply(to: P, from: P);
    pub fn obs_data_set_string(d: P, k: S, v: S);
    pub fn obs_data_set_int(d: P, k: S, v: i64);
    pub fn obs_data_set_bool(d: P, k: S, v: bool);
    pub fn obs_data_set_obj(d: P, k: S, v: P);
    pub fn obs_data_set_array(d: P, k: S, v: P);
    pub fn obs_data_get_string(d: P, k: S) -> S;
    pub fn obs_data_get_obj(d: P, k: S) -> P;
    pub fn obs_data_get_array(d: P, k: S) -> P;
    pub fn obs_data_array_release(a: P);

    pub fn obs_service_create(id: S, name: S, settings: P, hotkeys: P) -> P;
    pub fn obs_service_get_ref(s: P) -> P;
    pub fn obs_service_release(s: P);
    pub fn obs_service_get_type(s: P) -> S;
    pub fn obs_service_get_settings(s: P) -> P;
    pub fn obs_service_get_connect_info(s: P, kind: u32) -> S;
    pub fn obs_output_get_name(o: P) -> S;
    pub fn obs_output_get_id(o: P) -> S;
    pub fn obs_output_create(id: S, name: S, settings: P, hotkeys: P) -> P;
    pub fn obs_output_set_service(o: P, s: P);
    pub fn obs_output_release(o: P);

    pub fn obs_get_source_output_flags(id: S) -> u32;
    pub fn obs_get_source_by_name(name: S) -> P;
    pub fn obs_source_create(id: S, name: S, settings: P, hotkeys: P) -> P;
    pub fn obs_source_update(s: P, settings: P);
    pub fn obs_source_release(s: P);
    pub fn obs_scene_from_source(s: P) -> P;
    pub fn obs_scene_find_source(scene: P, name: S) -> P;
    pub fn obs_scene_add(scene: P, source: P) -> P;
    pub fn obs_sceneitem_set_visible(i: P, on: bool) -> bool;

    pub fn obs_hotkey_register_frontend(name: S, about: S, f: HotkeyFn, data: P) -> usize;
    pub fn obs_hotkey_load(id: usize, keys: P);
    pub fn obs_hotkey_save(id: usize) -> P;
} }

from! { c"obs-frontend-api.dll", frontend {
    pub fn obs_frontend_add_event_callback(f: unsafe extern "C" fn(i32, P), p: P);
    pub fn obs_frontend_add_save_callback(f: unsafe extern "C" fn(P, bool, P), p: P);
    pub fn obs_frontend_add_dock_by_id(id: S, title: S, widget: P) -> bool;
    pub fn obs_frontend_get_streaming_service() -> P;
    pub fn obs_frontend_set_streaming_service(s: P);
    pub fn obs_frontend_get_streaming_output() -> P;
    pub fn obs_frontend_get_current_scene() -> P;
} }

pub fn c(s: &str) -> CString { CString::new(s.replace('\0', "")).unwrap_or_default() }

pub fn text(p: S) -> String { if p.is_null() { String::new() } else { unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned() } }

pub fn log(s: &str) {
    let Some(f) = find(c"obs.dll", c"blog") else { return };
    unsafe {
        let blog: unsafe extern "C" fn(i32, S, ...) = std::mem::transmute(f);
        blog(300, c"%s".as_ptr(), c(&format!("[VantixDelay] {s}")).as_ptr());
    }
}

/// Settings owned by us.
pub struct Data(pub P);
impl Drop for Data { fn drop(&mut self) { unsafe { obs_data_release(self.0) } } }
impl Data {
    pub fn new() -> Self { Data(unsafe { obs_data_create() }) }
    pub fn str(self, k: &CStr, v: &str) -> Self { unsafe { obs_data_set_string(self.0, k.as_ptr(), c(v).as_ptr()) } self }
    pub fn int(self, k: &CStr, v: i64) -> Self { unsafe { obs_data_set_int(self.0, k.as_ptr(), v) } self }
    pub fn bool(self, k: &CStr, v: bool) -> Self { unsafe { obs_data_set_bool(self.0, k.as_ptr(), v) } self }
    pub fn get(&self, k: &CStr) -> String { text(unsafe { obs_data_get_string(self.0, k.as_ptr()) }) }
}
