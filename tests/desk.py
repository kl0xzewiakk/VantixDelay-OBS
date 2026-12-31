"""Runs a program on a Windows desktop of its own, so a test shows nothing and takes no clicks or keys from the user.
Reads one JSON command per line and answers each with one JSON line."""
import ctypes as C, json, struct, sys, zlib
from ctypes import wintypes as W
u, g, k = C.WinDLL('user32', use_last_error=True), C.WinDLL('gdi32'), C.WinDLL('kernel32', use_last_error=True)
H = C.c_void_p
for f, r, a in [(u.CreateDesktopW, H, [W.LPCWSTR, H, H, W.DWORD, W.DWORD, H]), (u.SetThreadDesktop, W.BOOL, [H]), (u.GetDC, H, [H]), (u.ReleaseDC, C.c_int, [H, H]), (u.PrintWindow, W.BOOL, [H, H, W.UINT]),
                (u.GetClassNameW, C.c_int, [H, W.LPWSTR, C.c_int]), (u.GetWindowTextW, C.c_int, [H, W.LPWSTR, C.c_int]), (u.IsWindowVisible, W.BOOL, [H]), (u.GetClientRect, W.BOOL, [H, H]), (u.GetWindowRect, W.BOOL, [H, H]),
                (u.PostMessageW, W.BOOL, [H, W.UINT, C.c_size_t, C.c_ssize_t]), (g.CreateCompatibleDC, H, [H]), (g.CreateCompatibleBitmap, H, [H, C.c_int, C.c_int]), (g.SelectObject, H, [H, H]),
                (g.GetDIBits, C.c_int, [H, H, W.UINT, W.UINT, H, H, W.UINT]), (g.DeleteObject, W.BOOL, [H]), (g.DeleteDC, W.BOOL, [H]), (k.CreateProcessW, W.BOOL, [W.LPCWSTR, W.LPWSTR, H, H, W.BOOL, W.DWORD, H, W.LPCWSTR, H, H]),
                (k.TerminateProcess, W.BOOL, [H, W.UINT]), (k.WaitForSingleObject, W.DWORD, [H, W.DWORD]), (k.GetExitCodeProcess, W.BOOL, [H, H]), (u.MoveWindow, W.BOOL, [H, C.c_int, C.c_int, C.c_int, C.c_int, W.BOOL])]:
    f.restype, f.argtypes = r, a
PROC = C.WINFUNCTYPE(W.BOOL, H, C.c_ssize_t)
u.EnumDesktopWindows.argtypes, u.EnumChildWindows.argtypes = [H, PROC, C.c_ssize_t], [H, PROC, C.c_ssize_t]
u.SetProcessDPIAware()
NAME = 'VantixDelayTest'
desk = u.CreateDesktopW(NAME, None, None, 0, 0x10000000, None)
assert desk and u.SetThreadDesktop(desk), C.get_last_error()

class SI(C.Structure):
    _fields_ = [('cb', W.DWORD), ('a', W.LPWSTR), ('desktop', W.LPWSTR), ('title', W.LPWSTR), ('n', W.DWORD * 8), ('show', W.WORD), ('b', W.WORD), ('c', H), ('h', H * 3)]
class PI(C.Structure): _fields_ = [('process', H), ('thread', H), ('pid', W.DWORD), ('tid', W.DWORD)]
proc = PI()

def text(f, h): b = C.create_unicode_buffer(300); f(h, b, 300); return b.value
def windows():
    out = []
    def child(h, _): out.append(h); return True
    def top(h, _): out.append(h); u.EnumChildWindows(h, PROC(child), 0); return True
    u.EnumDesktopWindows(desk, PROC(top), 0)
    return out
def find(c): return next((h for h in windows() if c in (text(u.GetClassNameW, h), text(u.GetWindowTextW, h)) or text(u.GetWindowTextW, h).startswith(c)), None)
def size(h, f=u.GetClientRect): r = W.RECT(); f(h, C.byref(r)); return r.right - r.left, r.bottom - r.top
def shot(h, file):
    w, t = size(h, u.GetWindowRect)
    dc = u.GetDC(None); m = g.CreateCompatibleDC(dc); b = g.CreateCompatibleBitmap(dc, w, t); g.SelectObject(m, b)
    u.PrintWindow(h, m, 2)
    head = C.create_string_buffer(struct.pack('<IiiHHIIiiII', 40, w, -t, 1, 32, 0, 0, 0, 0, 0, 0)); px = C.create_string_buffer(w * t * 4)
    g.GetDIBits(m, b, 0, t, px, head, 0); g.DeleteDC(m); g.DeleteObject(b); u.ReleaseDC(None, dc)
    raw = bytearray(px.raw); raw[0::4], raw[2::4] = raw[2::4], raw[0::4]; raw[3::4] = b'\xff' * (w * t)
    if file:
        lines = b''.join(b'\0' + raw[y * w * 4:(y + 1) * w * 4] for y in range(t))
        part = lambda n, d: struct.pack('>I', len(d)) + n + d + struct.pack('>I', zlib.crc32(n + d))
        open(file, 'wb').write(b'\x89PNG\r\n\x1a\n' + part(b'IHDR', struct.pack('>IIBBBBB', w, t, 8, 6, 0, 0, 0)) + part(b'IDAT', zlib.compress(lines, 6)) + part(b'IEND', b''))
    return [w, t]

def run(c):
    d = c['do']
    if d == 'start':
        s = SI(); s.cb = C.sizeof(SI); s.desktop = NAME
        ok = k.CreateProcessW(None, C.create_unicode_buffer(c['cmd']), None, None, False, 0, None, c['cwd'], C.byref(s), C.byref(proc))
        return proc.pid if ok else None
    if d == 'list': return [[text(u.GetClassNameW, h), text(u.GetWindowTextW, h), bool(u.IsWindowVisible(h)), *size(h)] for h in windows()]
    if d == 'exit':
        if k.WaitForSingleObject(proc.process, c.get('ms', 0)): return None
        x = W.DWORD(); k.GetExitCodeProcess(proc.process, C.byref(x)); return x.value
    if d == 'kill': return bool(k.TerminateProcess(proc.process, 1))
    if d == 'dismiss':  # message boxes in front of the main window
        l = [h for h in windows() if u.IsWindowVisible(h) and text(u.GetWindowTextW, h) not in ('', 'obs64') and text(u.GetClassNameW, h).endswith('QWindowIcon') and not text(u.GetWindowTextW, h).startswith('OBS ')]
        for h in l: u.PostMessageW(h, 0x10, 0, 0)
        return [text(u.GetWindowTextW, h) for h in l]
    h = find(c['win'])
    if not h: return None
    if d == 'shot': return shot(h, c.get('file'))
    if d == 'size': return size(h)
    if d == 'move': return bool(u.MoveWindow(h, 0, 0, c['w'], c['h'], True))
    if d == 'close': return bool(u.PostMessageW(h, 0x10, 0, 0))
    if d == 'key': return bool(u.PostMessageW(h, 0x100, c['key'], 0))
    if d == 'click':
        at = (int(c['y']) << 16) | (int(c['x']) & 0xffff)
        shot(h, None)  # a window lays out its buttons when it paints
        for m, w in ((0x200, 0), (0x201, 1), (0x202, 0)): u.PostMessageW(h, m, w, at)
        return True
for line in sys.stdin:
    try: r = run(json.loads(line))
    except Exception as e: r = {'error': repr(e)}
    print(json.dumps(r), flush=True)
