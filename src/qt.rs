//! OBS wants a Qt widget for a dock. Five functions that Qt itself exports wrap our plain window in one, so nothing of
//! Qt is needed to build. When one of them is missing in some future OBS, there is no panel, but nothing breaks.
use crate::ffi::{find, NULL, P};
use std::ffi::CStr;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

static WIDGET: AtomicUsize = AtomicUsize::new(0);

fn widgets(name: &CStr) -> Option<usize> { find(c"Qt6Widgets.dll", name) }

/// `QWidget::createWindowContainer(QWindow::fromWinId(hwnd))`
pub fn wrap(hwnd: isize) -> Option<P> {
    let from = find(c"Qt6Gui.dll", c"?fromWinId@QWindow@@SAPEAV1@_K@Z")?;
    let wrap = widgets(c"?createWindowContainer@QWidget@@SAPEAV1@PEAVQWindow@@PEAV1@V?$QFlags@W4WindowType@Qt@@@@@Z")?;
    let least = widgets(c"?setMinimumSize@QWidget@@QEAAXHH@Z")?;
    unsafe {
        let from: unsafe extern "C" fn(usize) -> P = std::mem::transmute(from);
        let wrap: unsafe extern "C" fn(P, P, i32) -> P = std::mem::transmute(wrap);
        let least: unsafe extern "C" fn(P, i32, i32) = std::mem::transmute(least);
        let w = from(hwnd as usize);
        if w.is_null() { return None; }
        let w = wrap(w, NULL, 0);
        if w.is_null() { return None; }
        least(w, 240, 330);
        WIDGET.store(w as usize, SeqCst);
        Some(w)
    }
}

/// OBS adds a new dock hidden and floating. The first time, show it and put it at the side of the window.
pub fn show() {
    let w = WIDGET.load(SeqCst) as P;
    let (Some(parent), Some(show)) = (widgets(c"?parentWidget@QWidget@@QEBAPEAV1@XZ"), widgets(c"?show@QWidget@@QEAAXXZ")) else { return };
    if w.is_null() { return; }
    unsafe {
        let parent: unsafe extern "C" fn(P) -> P = std::mem::transmute(parent);
        let show: unsafe extern "C" fn(P) = std::mem::transmute(show);
        let dock = parent(w);
        if dock.is_null() { return; }
        if let Some(f) = widgets(c"?setFloating@QDockWidget@@QEAAX_N@Z") {
            let f: unsafe extern "C" fn(P, bool) = std::mem::transmute(f);
            f(dock, false);
        }
        show(dock);
    }
}
