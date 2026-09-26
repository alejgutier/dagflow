"""Native Windows desktop lifecycle helpers for the packaged Dagflow app.

The final executable must not depend on a console window to remain manageable.
This module deliberately uses only ``ctypes`` and the Windows shell API. The
packaged Atlas interface uses PyQt6 in a separate child process.
"""

from __future__ import annotations

import ctypes
from ctypes import wintypes
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
from typing import Callable

from ._version import get_versions


DAGFLOW_DESKTOP_RELEASE_DATE = "25 de septiembre de 2026"


def desktop_release_label() -> str:
    """Return the identity line painted into the native Windows window."""
    return f"Versión {get_versions()['version']}  ·  {DAGFLOW_DESKTOP_RELEASE_DATE}"


class WindowsSingleInstance:
    """Own a per-port Windows mutex and identify secondary launches safely."""

    ERROR_ALREADY_EXISTS = 183

    def __init__(self, port: str | int) -> None:
        self._handle: int | None = None
        self.is_primary = True
        if os.name != "nt":
            return

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        create_mutex = kernel32.CreateMutexW
        create_mutex.argtypes = (ctypes.c_void_p, wintypes.BOOL, wintypes.LPCWSTR)
        create_mutex.restype = wintypes.HANDLE
        close_handle = kernel32.CloseHandle
        close_handle.argtypes = (wintypes.HANDLE,)
        close_handle.restype = wintypes.BOOL

        safe_port = "".join(character for character in str(port) if character.isdigit()) or "8000"
        ctypes.set_last_error(0)
        handle = create_mutex(None, False, f"Local\\DagflowDesktop-{safe_port}")
        if not handle:
            raise ctypes.WinError(ctypes.get_last_error())
        if ctypes.get_last_error() == self.ERROR_ALREADY_EXISTS:
            close_handle(handle)
            self.is_primary = False
            return
        self._handle = int(handle)

    def close(self) -> None:
        handle, self._handle = self._handle, None
        if handle is None or os.name != "nt":
            return
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
        kernel32.CloseHandle.restype = wintypes.BOOL
        kernel32.CloseHandle(wintypes.HANDLE(handle))

    def __enter__(self) -> "WindowsSingleInstance":
        return self

    def __exit__(self, _type: object, _value: object, _traceback: object) -> None:
        self.close()


def dismiss_nuitka_bootstrap_splash() -> None:
    """Tell Nuitka's onefile parent that Dagflow owns startup presentation now."""

    parent = os.environ.get("NUITKA_ONEFILE_PARENT", "").strip()
    if not parent.isdigit():
        return
    feedback = Path(tempfile.gettempdir()) / f"onefile_{int(parent)}_splash_feedback.tmp"
    try:
        feedback.unlink(missing_ok=True)
    except OSError:
        pass


def normalize_desktop_port(value: str | int) -> int:
    """Validate a port entered in the native desktop control center."""

    raw = str(value).strip()
    if not raw.isdigit():
        raise ValueError("El puerto debe ser un número entre 1 y 65535.")
    port = int(raw)
    if not 1 <= port <= 65535:
        raise ValueError("El puerto debe estar entre 1 y 65535.")
    return port


class WindowsTray:
    """Native startup window + taskbar identity + notification-area lifecycle."""

    WM_STATUS = 0x8002
    WM_STOP = 0x8003
    WM_AUTO_MINIMIZE = 0x8004

    def __init__(
        self,
        *,
        on_open: Callable[[], None],
        on_exit: Callable[[bool], None],
        on_change_port: Callable[[int], str | None] | None = None,
        port: str | int = 8000,
        splash_image: str | os.PathLike[str] | None = None,
    ) -> None:
        self._on_open = on_open
        self._on_exit = on_exit
        self._on_change_port = on_change_port
        self._port = normalize_desktop_port(port)
        self._splash_image = Path(splash_image).resolve() if splash_image else None
        self._thread: threading.Thread | None = None
        self._ready = threading.Event()
        self._startup_error: BaseException | None = None
        self._hwnd: int | None = None
        self._open_lock = threading.Lock()
        self._last_open_at = 0.0
        self._state_lock = threading.Lock()
        self._phase = "starting"
        self._status = "Preparando Dagflow"
        self._detail = "Cargando el espacio de trabajo local…"

    def start(self, timeout_seconds: float = 8.0) -> None:
        if os.name != "nt" or self._thread is not None:
            return
        self._thread = threading.Thread(
            target=self._run,
            name="dagflow-windows-desktop",
            daemon=True,
        )
        self._thread.start()
        if not self._ready.wait(timeout_seconds):
            raise RuntimeError("Windows no respondió al crear la ventana de Dagflow.")
        if self._startup_error is not None:
            raise RuntimeError("No se pudo iniciar la experiencia de escritorio de Dagflow.") from self._startup_error

    def _post(self, message: int) -> None:
        hwnd = self._hwnd
        if not hwnd or os.name != "nt":
            return
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        user32.PostMessageW.argtypes = (
            wintypes.HWND,
            wintypes.UINT,
            wintypes.WPARAM,
            wintypes.LPARAM,
        )
        user32.PostMessageW.restype = wintypes.BOOL
        user32.PostMessageW(wintypes.HWND(hwnd), message, 0, 0)

    def update_status(self, status: str, detail: str = "", *, phase: str = "starting") -> None:
        with self._state_lock:
            self._status = status
            self._detail = detail
            self._phase = phase
        self._post(self.WM_STATUS)

    def mark_ready(self, detail: str = "Motor local activo · Disponible en segundo plano") -> None:
        self.update_status("Dagflow está listo", detail, phase="ready")

    def show_error(self, detail: str) -> None:
        self.update_status("Dagflow no pudo iniciar", detail, phase="error")

    def restore(self) -> None:
        hwnd = self._hwnd
        if not hwnd or os.name != "nt":
            return
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        user32.ShowWindow.argtypes = (wintypes.HWND, ctypes.c_int)
        user32.ShowWindow.restype = wintypes.BOOL
        user32.SetForegroundWindow.argtypes = (wintypes.HWND,)
        user32.SetForegroundWindow.restype = wintypes.BOOL
        user32.ShowWindow(wintypes.HWND(hwnd), 9)  # SW_RESTORE
        user32.SetForegroundWindow(wintypes.HWND(hwnd))

    def stop(self, timeout_seconds: float = 5.0) -> None:
        thread = self._thread
        if thread is None:
            return
        self._post(self.WM_STOP)
        if thread is not threading.current_thread():
            thread.join(timeout_seconds)
        self._thread = None

    @staticmethod
    def _async(callback: Callable[..., None], *args: object) -> None:
        threading.Thread(target=callback, args=args, daemon=True).start()

    def _request_open(self) -> None:
        with self._open_lock:
            now = time.monotonic()
            if now - self._last_open_at < 0.75:
                return
            self._last_open_at = now
        self.restore()
        self._async(self._on_open)

    def _snapshot(self) -> tuple[str, str, str]:
        with self._state_lock:
            return self._phase, self._status, self._detail

    def _run(self) -> None:  # noqa: C901 - native Win32 lifecycle is intentionally centralized.
        if os.name != "nt":
            self._ready.set()
            return

        try:
            user32 = ctypes.WinDLL("user32", use_last_error=True)
            shell32 = ctypes.WinDLL("shell32", use_last_error=True)
            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
            msimg32 = ctypes.WinDLL("msimg32", use_last_error=True)

            try:
                user32.SetProcessDpiAwarenessContext.argtypes = (ctypes.c_void_p,)
                user32.SetProcessDpiAwarenessContext.restype = wintypes.BOOL
                user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
            except (AttributeError, OSError):
                pass
            try:
                shell32.SetCurrentProcessExplicitAppUserModelID.argtypes = (wintypes.LPCWSTR,)
                shell32.SetCurrentProcessExplicitAppUserModelID.restype = ctypes.c_long
                shell32.SetCurrentProcessExplicitAppUserModelID("Dagflow.Desktop")
            except (AttributeError, OSError):
                pass

            LRESULT = ctypes.c_ssize_t
            WNDPROC = ctypes.WINFUNCTYPE(
                LRESULT, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM
            )

            class WNDCLASSW(ctypes.Structure):
                _fields_ = (
                    ("style", wintypes.UINT),
                    ("lpfnWndProc", WNDPROC),
                    ("cbClsExtra", ctypes.c_int),
                    ("cbWndExtra", ctypes.c_int),
                    ("hInstance", wintypes.HINSTANCE),
                    ("hIcon", wintypes.HICON),
                    ("hCursor", wintypes.HANDLE),
                    ("hbrBackground", wintypes.HANDLE),
                    ("lpszMenuName", wintypes.LPCWSTR),
                    ("lpszClassName", wintypes.LPCWSTR),
                )

            class PAINTSTRUCT(ctypes.Structure):
                _fields_ = (
                    ("hdc", wintypes.HDC),
                    ("fErase", wintypes.BOOL),
                    ("rcPaint", wintypes.RECT),
                    ("fRestore", wintypes.BOOL),
                    ("fIncUpdate", wintypes.BOOL),
                    ("rgbReserved", ctypes.c_byte * 32),
                )

            class BITMAP(ctypes.Structure):
                _fields_ = (
                    ("bmType", wintypes.LONG),
                    ("bmWidth", wintypes.LONG),
                    ("bmHeight", wintypes.LONG),
                    ("bmWidthBytes", wintypes.LONG),
                    ("bmPlanes", wintypes.WORD),
                    ("bmBitsPixel", wintypes.WORD),
                    ("bmBits", ctypes.c_void_p),
                )

            class DRAWITEMSTRUCT(ctypes.Structure):
                _fields_ = (
                    ("CtlType", wintypes.UINT),
                    ("CtlID", wintypes.UINT),
                    ("itemID", wintypes.UINT),
                    ("itemAction", wintypes.UINT),
                    ("itemState", wintypes.UINT),
                    ("hwndItem", wintypes.HWND),
                    ("hDC", wintypes.HDC),
                    ("rcItem", wintypes.RECT),
                    ("itemData", ctypes.c_size_t),
                )

            class TRIVERTEX(ctypes.Structure):
                _fields_ = (
                    ("x", wintypes.LONG),
                    ("y", wintypes.LONG),
                    ("Red", wintypes.WORD),
                    ("Green", wintypes.WORD),
                    ("Blue", wintypes.WORD),
                    ("Alpha", wintypes.WORD),
                )

            class GRADIENT_RECT(ctypes.Structure):
                _fields_ = (("UpperLeft", wintypes.ULONG), ("LowerRight", wintypes.ULONG))

            class GUID(ctypes.Structure):
                _fields_ = (
                    ("Data1", wintypes.DWORD),
                    ("Data2", wintypes.WORD),
                    ("Data3", wintypes.WORD),
                    ("Data4", ctypes.c_ubyte * 8),
                )

            class NOTIFYICONDATAW(ctypes.Structure):
                _fields_ = (
                    ("cbSize", wintypes.DWORD),
                    ("hWnd", wintypes.HWND),
                    ("uID", wintypes.UINT),
                    ("uFlags", wintypes.UINT),
                    ("uCallbackMessage", wintypes.UINT),
                    ("hIcon", wintypes.HICON),
                    ("szTip", wintypes.WCHAR * 128),
                    ("dwState", wintypes.DWORD),
                    ("dwStateMask", wintypes.DWORD),
                    ("szInfo", wintypes.WCHAR * 256),
                    ("uTimeoutOrVersion", wintypes.UINT),
                    ("szInfoTitle", wintypes.WCHAR * 64),
                    ("dwInfoFlags", wintypes.DWORD),
                    ("guidItem", GUID),
                    ("hBalloonIcon", wintypes.HICON),
                )

            WM_TRAY = 0x8001
            WM_PAINT = 0x000F
            WM_ERASEBKGND = 0x0014
            WM_CLOSE = 0x0010
            WM_DESTROY = 0x0002
            WM_TIMER = 0x0113
            WM_COMMAND = 0x0111
            WM_DRAWITEM = 0x002B
            WM_CTLCOLOREDIT = 0x0133
            WM_SETFONT = 0x0030
            WM_LBUTTONUP = 0x0202
            WM_LBUTTONDBLCLK = 0x0203
            WM_RBUTTONUP = 0x0205
            WM_CONTEXTMENU = 0x007B
            NIM_ADD, NIM_MODIFY, NIM_DELETE, NIM_SETVERSION = 0, 1, 2, 4
            NOTIFYICON_VERSION_4 = 4
            NIF_MESSAGE, NIF_ICON, NIF_TIP = 1, 2, 4
            MF_STRING, MF_SEPARATOR = 0, 0x0800
            TPM_RIGHTBUTTON, TPM_RETURNCMD = 0x0002, 0x0100
            CMD_OPEN, CMD_RESTART, CMD_EXIT = 1001, 1002, 1003
            CTRL_OPEN, CTRL_PORT, CTRL_CHANGE_PORT = 2001, 2002, 2003
            SW_HIDE, SW_SHOW, SW_MINIMIZE = 0, 5, 6
            WS_CAPTION, WS_SYSMENU, WS_MINIMIZEBOX = 0x00C00000, 0x00080000, 0x00020000
            WS_CHILD, WS_VISIBLE, WS_TABSTOP = 0x40000000, 0x10000000, 0x00010000
            WS_EX_APPWINDOW = 0x00040000
            BS_OWNERDRAW = 0x0000000B
            ES_CENTER, ES_AUTOHSCROLL, ES_NUMBER = 0x0001, 0x0080, 0x2000
            EM_SETLIMITTEXT = 0x00C5
            IMAGE_BITMAP, LR_LOADFROMFILE, LR_CREATEDIBSECTION = 0, 0x0010, 0x2000
            DT_CENTER, DT_VCENTER = 0x1, 0x4
            DT_SINGLELINE, DT_END_ELLIPSIS, TRANSPARENT = 0x20, 0x8000, 1
            ODS_SELECTED, ODS_FOCUS, ODS_HOTLIGHT = 0x0001, 0x0010, 0x0040
            SRCCOPY, HALFTONE = 0x00CC0020, 4
            CLIENT_WIDTH, IMAGE_HEIGHT, CLIENT_HEIGHT = 840, 560, 722
            OPEN_BUTTON = (28, 655, 258, 46)
            PORT_FRAME = (431, 655, 92, 46)
            RESTART_BUTTON = (542, 655, 270, 46)

            def colorref(red: int, green: int, blue: int) -> int:
                return red | (green << 8) | (blue << 16)

            def handle_value(value: object) -> int:
                return int(ctypes.cast(value, ctypes.c_void_p).value or 0) if value else 0

            user32.RegisterWindowMessageW.argtypes = (wintypes.LPCWSTR,)
            user32.RegisterWindowMessageW.restype = wintypes.UINT
            user32.RegisterClassW.argtypes = (ctypes.POINTER(WNDCLASSW),)
            user32.RegisterClassW.restype = wintypes.ATOM
            user32.CreateWindowExW.argtypes = (
                wintypes.DWORD,
                wintypes.LPCWSTR,
                wintypes.LPCWSTR,
                wintypes.DWORD,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                wintypes.HWND,
                wintypes.HMENU,
                wintypes.HINSTANCE,
                ctypes.c_void_p,
            )
            user32.CreateWindowExW.restype = wintypes.HWND
            user32.DefWindowProcW.argtypes = (
                wintypes.HWND,
                wintypes.UINT,
                wintypes.WPARAM,
                wintypes.LPARAM,
            )
            user32.DefWindowProcW.restype = LRESULT
            user32.BeginPaint.argtypes = (wintypes.HWND, ctypes.POINTER(PAINTSTRUCT))
            user32.BeginPaint.restype = wintypes.HDC
            user32.EndPaint.argtypes = (wintypes.HWND, ctypes.POINTER(PAINTSTRUCT))
            user32.EndPaint.restype = wintypes.BOOL
            user32.GetClientRect.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.RECT))
            user32.GetClientRect.restype = wintypes.BOOL
            user32.FillRect.argtypes = (wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.HBRUSH)
            user32.FillRect.restype = ctypes.c_int
            user32.DrawTextW.argtypes = (
                wintypes.HDC,
                wintypes.LPCWSTR,
                ctypes.c_int,
                ctypes.POINTER(wintypes.RECT),
                wintypes.UINT,
            )
            user32.DrawTextW.restype = ctypes.c_int
            user32.LoadImageW.argtypes = (
                wintypes.HINSTANCE,
                wintypes.LPCWSTR,
                wintypes.UINT,
                ctypes.c_int,
                ctypes.c_int,
                wintypes.UINT,
            )
            user32.LoadImageW.restype = wintypes.HANDLE
            user32.LoadIconW.argtypes = (wintypes.HINSTANCE, wintypes.LPCWSTR)
            user32.LoadIconW.restype = wintypes.HICON
            user32.DestroyIcon.argtypes = (wintypes.HICON,)
            user32.DestroyIcon.restype = wintypes.BOOL
            user32.LoadCursorW.argtypes = (wintypes.HINSTANCE, wintypes.LPCWSTR)
            user32.LoadCursorW.restype = wintypes.HANDLE
            user32.AdjustWindowRectEx.argtypes = (
                ctypes.POINTER(wintypes.RECT),
                wintypes.DWORD,
                wintypes.BOOL,
                wintypes.DWORD,
            )
            user32.AdjustWindowRectEx.restype = wintypes.BOOL
            user32.GetSystemMetrics.argtypes = (ctypes.c_int,)
            user32.GetSystemMetrics.restype = ctypes.c_int
            user32.SendMessageW.argtypes = (
                wintypes.HWND,
                wintypes.UINT,
                wintypes.WPARAM,
                wintypes.LPARAM,
            )
            user32.SendMessageW.restype = LRESULT
            user32.SetTimer.argtypes = (
                wintypes.HWND,
                ctypes.c_size_t,
                wintypes.UINT,
                ctypes.c_void_p,
            )
            user32.SetTimer.restype = ctypes.c_size_t
            user32.ShowWindow.argtypes = (wintypes.HWND, ctypes.c_int)
            user32.ShowWindow.restype = wintypes.BOOL
            user32.UpdateWindow.argtypes = (wintypes.HWND,)
            user32.UpdateWindow.restype = wintypes.BOOL
            user32.SetWindowTextW.argtypes = (wintypes.HWND, wintypes.LPCWSTR)
            user32.SetWindowTextW.restype = wintypes.BOOL
            user32.GetWindowTextW.argtypes = (
                wintypes.HWND,
                wintypes.LPWSTR,
                ctypes.c_int,
            )
            user32.GetWindowTextW.restype = ctypes.c_int
            user32.EnableWindow.argtypes = (wintypes.HWND, wintypes.BOOL)
            user32.EnableWindow.restype = wintypes.BOOL
            user32.SetFocus.argtypes = (wintypes.HWND,)
            user32.SetFocus.restype = wintypes.HWND
            user32.MessageBoxW.argtypes = (
                wintypes.HWND,
                wintypes.LPCWSTR,
                wintypes.LPCWSTR,
                wintypes.UINT,
            )
            user32.MessageBoxW.restype = ctypes.c_int
            user32.InvalidateRect.argtypes = (
                wintypes.HWND,
                ctypes.POINTER(wintypes.RECT),
                wintypes.BOOL,
            )
            user32.InvalidateRect.restype = wintypes.BOOL
            user32.DestroyWindow.argtypes = (wintypes.HWND,)
            user32.DestroyWindow.restype = wintypes.BOOL
            user32.UnregisterClassW.argtypes = (wintypes.LPCWSTR, wintypes.HINSTANCE)
            user32.UnregisterClassW.restype = wintypes.BOOL
            user32.PostQuitMessage.argtypes = (ctypes.c_int,)
            user32.GetMessageW.argtypes = (
                ctypes.POINTER(wintypes.MSG),
                wintypes.HWND,
                wintypes.UINT,
                wintypes.UINT,
            )
            user32.GetMessageW.restype = wintypes.BOOL
            user32.TranslateMessage.argtypes = (ctypes.POINTER(wintypes.MSG),)
            user32.TranslateMessage.restype = wintypes.BOOL
            user32.DispatchMessageW.argtypes = (ctypes.POINTER(wintypes.MSG),)
            user32.DispatchMessageW.restype = LRESULT
            user32.CreatePopupMenu.argtypes = ()
            user32.CreatePopupMenu.restype = wintypes.HMENU
            user32.AppendMenuW.argtypes = (
                wintypes.HMENU,
                wintypes.UINT,
                ctypes.c_size_t,
                wintypes.LPCWSTR,
            )
            user32.AppendMenuW.restype = wintypes.BOOL
            user32.GetCursorPos.argtypes = (ctypes.POINTER(wintypes.POINT),)
            user32.GetCursorPos.restype = wintypes.BOOL
            user32.SetForegroundWindow.argtypes = (wintypes.HWND,)
            user32.SetForegroundWindow.restype = wintypes.BOOL
            user32.TrackPopupMenu.argtypes = (
                wintypes.HMENU,
                wintypes.UINT,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                wintypes.HWND,
                ctypes.POINTER(wintypes.RECT),
            )
            user32.TrackPopupMenu.restype = wintypes.UINT
            user32.DestroyMenu.argtypes = (wintypes.HMENU,)
            user32.DestroyMenu.restype = wintypes.BOOL
            shell32.ExtractIconExW.argtypes = (
                wintypes.LPCWSTR,
                ctypes.c_int,
                ctypes.POINTER(wintypes.HICON),
                ctypes.POINTER(wintypes.HICON),
                wintypes.UINT,
            )
            shell32.ExtractIconExW.restype = wintypes.UINT
            shell32.Shell_NotifyIconW.argtypes = (
                wintypes.DWORD,
                ctypes.POINTER(NOTIFYICONDATAW),
            )
            shell32.Shell_NotifyIconW.restype = wintypes.BOOL
            gdi32.CreateCompatibleDC.restype = wintypes.HDC
            gdi32.CreateCompatibleDC.argtypes = (wintypes.HDC,)
            gdi32.SelectObject.argtypes = (wintypes.HDC, wintypes.HANDLE)
            gdi32.SelectObject.restype = wintypes.HANDLE
            gdi32.SetStretchBltMode.argtypes = (wintypes.HDC, ctypes.c_int)
            gdi32.SetStretchBltMode.restype = ctypes.c_int
            gdi32.StretchBlt.argtypes = (
                wintypes.HDC,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                wintypes.HDC,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                wintypes.DWORD,
            )
            gdi32.StretchBlt.restype = wintypes.BOOL
            gdi32.DeleteDC.argtypes = (wintypes.HDC,)
            gdi32.DeleteDC.restype = wintypes.BOOL
            gdi32.CreateSolidBrush.restype = wintypes.HANDLE
            gdi32.CreateSolidBrush.argtypes = (wintypes.DWORD,)
            gdi32.CreateFontW.restype = wintypes.HANDLE
            gdi32.CreateFontW.argtypes = (
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                wintypes.DWORD,
                wintypes.DWORD,
                wintypes.DWORD,
                wintypes.DWORD,
                wintypes.DWORD,
                wintypes.DWORD,
                wintypes.DWORD,
                wintypes.DWORD,
                wintypes.LPCWSTR,
            )
            gdi32.GetObjectW.argtypes = (wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p)
            gdi32.GetObjectW.restype = ctypes.c_int
            gdi32.SetBkMode.argtypes = (wintypes.HDC, ctypes.c_int)
            gdi32.SetBkMode.restype = ctypes.c_int
            gdi32.SetBkColor.argtypes = (wintypes.HDC, wintypes.DWORD)
            gdi32.SetBkColor.restype = wintypes.DWORD
            gdi32.SetTextColor.argtypes = (wintypes.HDC, wintypes.DWORD)
            gdi32.SetTextColor.restype = wintypes.DWORD
            gdi32.CreatePen.argtypes = (ctypes.c_int, ctypes.c_int, wintypes.DWORD)
            gdi32.CreatePen.restype = wintypes.HANDLE
            gdi32.RoundRect.argtypes = (
                wintypes.HDC,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
            )
            gdi32.RoundRect.restype = wintypes.BOOL
            gdi32.CreateRoundRectRgn.argtypes = (
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
            )
            gdi32.CreateRoundRectRgn.restype = wintypes.HANDLE
            gdi32.SaveDC.argtypes = (wintypes.HDC,)
            gdi32.SaveDC.restype = ctypes.c_int
            gdi32.RestoreDC.argtypes = (wintypes.HDC, ctypes.c_int)
            gdi32.RestoreDC.restype = wintypes.BOOL
            gdi32.SelectClipRgn.argtypes = (wintypes.HDC, wintypes.HANDLE)
            gdi32.SelectClipRgn.restype = ctypes.c_int
            gdi32.MoveToEx.argtypes = (
                wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.POINTER(wintypes.POINT)
            )
            gdi32.MoveToEx.restype = wintypes.BOOL
            gdi32.LineTo.argtypes = (wintypes.HDC, ctypes.c_int, ctypes.c_int)
            gdi32.LineTo.restype = wintypes.BOOL
            gdi32.DeleteObject.argtypes = (wintypes.HANDLE,)
            gdi32.DeleteObject.restype = wintypes.BOOL
            msimg32.GradientFill.argtypes = (
                wintypes.HDC,
                ctypes.POINTER(TRIVERTEX),
                wintypes.ULONG,
                ctypes.POINTER(GRADIENT_RECT),
                wintypes.ULONG,
                wintypes.ULONG,
            )
            msimg32.GradientFill.restype = wintypes.BOOL
            kernel32.GetModuleHandleW.restype = wintypes.HMODULE
            kernel32.GetModuleHandleW.argtypes = (wintypes.LPCWSTR,)

            instance = kernel32.GetModuleHandleW(None)
            class_name = f"DagflowDesktopWindow-{os.getpid()}"
            taskbar_created = user32.RegisterWindowMessageW("TaskbarCreated")

            large_icon = wintypes.HICON()
            small_icon = wintypes.HICON()
            shell32.ExtractIconExW(
                sys.executable, 0, ctypes.byref(large_icon), ctypes.byref(small_icon), 1
            )
            icon = small_icon if handle_value(small_icon) else large_icon
            if not icon:
                resource = ctypes.cast(ctypes.c_void_p(32512), wintypes.LPCWSTR)
                icon = user32.LoadIconW(None, resource)

            bitmap_handle = None
            bitmap_size = (0, 0)
            if self._splash_image and self._splash_image.is_file():
                bitmap_handle = user32.LoadImageW(
                    None,
                    str(self._splash_image),
                    IMAGE_BITMAP,
                    0,
                    0,
                    LR_LOADFROMFILE | LR_CREATEDIBSECTION,
                )
                if bitmap_handle:
                    bitmap = BITMAP()
                    gdi32.GetObjectW(bitmap_handle, ctypes.sizeof(bitmap), ctypes.byref(bitmap))
                    bitmap_size = (int(bitmap.bmWidth), int(bitmap.bmHeight))

            background_brush = gdi32.CreateSolidBrush(colorref(6, 8, 12))
            footer_brush = gdi32.CreateSolidBrush(colorref(14, 19, 25))
            divider_brush = gdi32.CreateSolidBrush(colorref(48, 55, 63))
            footer_accent_brush = gdi32.CreateSolidBrush(colorref(155, 91, 43))
            starting_brush = gdi32.CreateSolidBrush(colorref(249, 115, 22))
            error_brush = gdi32.CreateSolidBrush(colorref(239, 68, 68))
            port_edit_brush = gdi32.CreateSolidBrush(colorref(24, 33, 43))
            ready_icon_brush = gdi32.CreateSolidBrush(colorref(24, 54, 43))
            starting_icon_brush = gdi32.CreateSolidBrush(colorref(64, 43, 28))
            error_icon_brush = gdi32.CreateSolidBrush(colorref(66, 35, 36))
            secondary_button_brush = gdi32.CreateSolidBrush(colorref(28, 38, 49))
            secondary_hover_brush = gdi32.CreateSolidBrush(colorref(37, 49, 62))
            secondary_pressed_brush = gdi32.CreateSolidBrush(colorref(21, 30, 39))
            primary_fallback_brush = gdi32.CreateSolidBrush(colorref(216, 137, 56))
            icon_border_pen = gdi32.CreatePen(0, 1, colorref(48, 91, 72))
            starting_border_pen = gdi32.CreatePen(0, 1, colorref(113, 72, 39))
            error_border_pen = gdi32.CreatePen(0, 1, colorref(121, 59, 60))
            ready_check_pen = gdi32.CreatePen(0, 3, colorref(93, 220, 156))
            primary_border_pen = gdi32.CreatePen(0, 1, colorref(245, 178, 100))
            secondary_border_pen = gdi32.CreatePen(0, 1, colorref(64, 79, 95))
            secondary_hover_pen = gdi32.CreatePen(0, 1, colorref(93, 111, 129))
            focus_border_pen = gdi32.CreatePen(0, 2, colorref(241, 170, 91))
            title_font = gdi32.CreateFontW(
                -22, 0, 0, 0, 600, 0, 0, 0, 1, 0, 0, 5, 0, "Segoe UI"
            )
            detail_font = gdi32.CreateFontW(
                -15, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, "Segoe UI"
            )
            control_font = gdi32.CreateFontW(
                -16, 0, 0, 0, 600, 0, 0, 0, 1, 0, 0, 5, 0, "Segoe UI"
            )
            release_font = gdi32.CreateFontW(
                -16, 0, 0, 0, 600, 0, 0, 0, 1, 0, 0, 5, 0, "Segoe UI"
            )
            animation_offset = 0
            nid = NOTIFYICONDATAW()
            open_button = None
            port_edit = None
            change_port_button = None

            def show_ready_controls() -> None:
                ready = self._snapshot()[0] == "ready"
                controls = [open_button]
                if self._on_change_port is not None:
                    controls.extend([port_edit, change_port_button])
                for control in controls:
                    if control:
                        user32.EnableWindow(control, ready)
                        user32.ShowWindow(control, SW_SHOW if ready else SW_HIDE)

            def update_tray_tip() -> None:
                _phase, status, _detail = self._snapshot()
                nid.uFlags = NIF_TIP
                nid.szTip = f"Dagflow · {status}"[:127]
                shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(nid))

            def add_tray_icon(hwnd: int) -> None:
                nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
                nid.hWnd = wintypes.HWND(hwnd)
                nid.uID = 1
                nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP
                nid.uCallbackMessage = WM_TRAY
                nid.hIcon = icon
                nid.szTip = "Dagflow · Iniciando"
                if not shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(nid)):
                    raise ctypes.WinError(ctypes.get_last_error())
                nid.uTimeoutOrVersion = NOTIFYICON_VERSION_4
                shell32.Shell_NotifyIconW(NIM_SETVERSION, ctypes.byref(nid))

            def draw_rounded_rect(
                hdc: int,
                rect: wintypes.RECT,
                brush: int,
                pen: int,
                radius: int = 12,
            ) -> None:
                previous_brush = gdi32.SelectObject(hdc, brush)
                previous_pen = gdi32.SelectObject(hdc, pen)
                gdi32.RoundRect(
                    hdc, rect.left, rect.top, rect.right, rect.bottom, radius, radius
                )
                gdi32.SelectObject(hdc, previous_pen)
                gdi32.SelectObject(hdc, previous_brush)

            def fill_vertical_gradient(
                hdc: int,
                rect: wintypes.RECT,
                top: tuple[int, int, int],
                bottom: tuple[int, int, int],
            ) -> None:
                vertices = (TRIVERTEX * 2)(
                    TRIVERTEX(rect.left, rect.top, *(value << 8 for value in top), 0),
                    TRIVERTEX(rect.right, rect.bottom, *(value << 8 for value in bottom), 0),
                )
                mesh = GRADIENT_RECT(0, 1)
                msimg32.GradientFill(hdc, vertices, 2, ctypes.byref(mesh), 1, 1)

            def draw_button(item: DRAWITEMSTRUCT) -> None:
                hdc, rect = item.hDC, item.rcItem
                is_primary = item.CtlID == CTRL_OPEN
                pressed = bool(item.itemState & ODS_SELECTED)
                focused = bool(item.itemState & ODS_FOCUS)
                hovered = bool(item.itemState & ODS_HOTLIGHT)
                # Owner-drawn buttons must also paint their square client-area
                # corners; otherwise Windows leaves native gray around the
                # rounded face, especially visible at 125–150% scaling.
                fill_vertical_gradient(hdc, rect, (17, 23, 30), (13, 19, 26))
                face = wintypes.RECT(rect.left + 1, rect.top + 1, rect.right - 1, rect.bottom - 1)
                border = focus_border_pen if focused else (
                    primary_border_pen if is_primary else (
                        secondary_hover_pen if hovered else secondary_border_pen
                    )
                )
                if is_primary:
                    draw_rounded_rect(hdc, face, primary_fallback_brush, border, 18)
                    # Keep the native button semantics while painting the copper
                    # gradient inside its rounded border.
                    clipped = gdi32.CreateRoundRectRgn(
                        face.left + 1, face.top + 1,
                        face.right - 1, face.bottom - 1, 16, 16,
                    )
                    saved = gdi32.SaveDC(hdc)
                    if clipped and saved:
                        gdi32.SelectClipRgn(hdc, clipped)
                        if pressed:
                            top, bottom = (201, 120, 48), (186, 105, 39)
                        elif hovered:
                            top, bottom = (228, 154, 71), (213, 132, 52)
                        else:
                            top, bottom = (216, 137, 56), (201, 118, 46)
                        fill_vertical_gradient(hdc, face, top, bottom)
                        gdi32.RestoreDC(hdc, saved)
                    elif saved:
                        gdi32.RestoreDC(hdc, saved)
                    if clipped:
                        gdi32.DeleteObject(clipped)
                else:
                    brush = (
                        secondary_pressed_brush if pressed else
                        secondary_hover_brush if hovered else secondary_button_brush
                    )
                    draw_rounded_rect(hdc, face, brush, border, 18)

                gdi32.SetBkMode(hdc, TRANSPARENT)
                gdi32.SetTextColor(
                    hdc,
                    colorref(31, 26, 20) if is_primary else colorref(226, 233, 240),
                )
                previous_font = gdi32.SelectObject(hdc, control_font)
                label_rect = wintypes.RECT(face.left + 12, face.top, face.right - 12, face.bottom)
                user32.DrawTextW(
                    hdc,
                    "Abrir en el navegador" if is_primary else "Aplicar y reiniciar",
                    -1,
                    ctypes.byref(label_rect),
                    DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS,
                )
                gdi32.SelectObject(hdc, previous_font)

            def draw_window(hwnd: int) -> None:
                nonlocal animation_offset
                paint = PAINTSTRUCT()
                hdc = user32.BeginPaint(wintypes.HWND(hwnd), ctypes.byref(paint))
                if not hdc:
                    return
                try:
                    client = wintypes.RECT()
                    user32.GetClientRect(wintypes.HWND(hwnd), ctypes.byref(client))
                    user32.FillRect(hdc, ctypes.byref(client), background_brush)
                    if bitmap_handle and bitmap_size[0] > 0 and bitmap_size[1] > 0:
                        memory_dc = gdi32.CreateCompatibleDC(hdc)
                        previous = gdi32.SelectObject(memory_dc, bitmap_handle)
                        gdi32.SetStretchBltMode(hdc, HALFTONE)
                        gdi32.StretchBlt(
                            hdc,
                            0,
                            0,
                            CLIENT_WIDTH,
                            IMAGE_HEIGHT,
                            memory_dc,
                            0,
                            0,
                            bitmap_size[0],
                            bitmap_size[1],
                            SRCCOPY,
                        )
                        gdi32.SelectObject(memory_dc, previous)
                        gdi32.DeleteDC(memory_dc)
                    gdi32.SetBkMode(hdc, TRANSPARENT)
                    # Keep release metadata in the empty area below the logo.
                    # A single long line reached the wolf and was truncated on
                    # Windows at common display scaling levels.
                    release_mark = wintypes.RECT(84, 353, 87, 400)
                    user32.FillRect(hdc, ctypes.byref(release_mark), footer_accent_brush)
                    gdi32.SetTextColor(hdc, colorref(229, 160, 91))
                    release_old_font = gdi32.SelectObject(hdc, release_font)
                    release_rect = wintypes.RECT(100, 352, 336, 376)
                    user32.DrawTextW(
                        hdc,
                        f"Versión {get_versions()['version']}",
                        -1,
                        ctypes.byref(release_rect),
                        DT_SINGLELINE,
                    )
                    gdi32.SelectObject(hdc, detail_font)
                    gdi32.SetTextColor(hdc, colorref(202, 210, 220))
                    date_rect = wintypes.RECT(100, 378, 344, 400)
                    user32.DrawTextW(hdc, DAGFLOW_DESKTOP_RELEASE_DATE, -1, ctypes.byref(date_rect), DT_SINGLELINE)
                    gdi32.SelectObject(hdc, release_old_font)
                    footer = wintypes.RECT(0, IMAGE_HEIGHT, CLIENT_WIDTH, CLIENT_HEIGHT)
                    user32.FillRect(hdc, ctypes.byref(footer), footer_brush)
                    fill_vertical_gradient(hdc, footer, (23, 31, 40), (12, 17, 23))
                    top_edge = wintypes.RECT(0, IMAGE_HEIGHT, CLIENT_WIDTH, IMAGE_HEIGHT + 1)
                    user32.FillRect(hdc, ctypes.byref(top_edge), footer_accent_brush)
                    phase, status, detail = self._snapshot()
                    icon_rect = wintypes.RECT(28, 578, 62, 612)
                    if phase == "ready":
                        icon_brush, icon_pen = ready_icon_brush, icon_border_pen
                    elif phase == "error":
                        icon_brush, icon_pen = error_icon_brush, error_border_pen
                    else:
                        icon_brush, icon_pen = starting_icon_brush, starting_border_pen
                    draw_rounded_rect(hdc, icon_rect, icon_brush, icon_pen, 10)
                    gdi32.SetBkMode(hdc, TRANSPARENT)
                    if phase == "ready":
                        old_pen = gdi32.SelectObject(hdc, ready_check_pen)
                        gdi32.MoveToEx(hdc, 37, 595, None)
                        gdi32.LineTo(hdc, 43, 601)
                        gdi32.LineTo(hdc, 54, 588)
                        gdi32.SelectObject(hdc, old_pen)
                    else:
                        gdi32.SetTextColor(
                            hdc,
                            colorref(255, 174, 91) if phase == "starting"
                            else colorref(255, 117, 117),
                        )
                        icon_font = gdi32.SelectObject(hdc, control_font)
                        user32.DrawTextW(
                            hdc, "…" if phase == "starting" else "!", -1,
                            ctypes.byref(icon_rect), DT_CENTER | DT_VCENTER | DT_SINGLELINE,
                        )
                        gdi32.SelectObject(hdc, icon_font)
                    gdi32.SetTextColor(hdc, colorref(248, 250, 252))
                    old_font = gdi32.SelectObject(hdc, title_font)
                    title_rect = wintypes.RECT(74, 574, CLIENT_WIDTH - 28, 602)
                    user32.DrawTextW(hdc, status, -1, ctypes.byref(title_rect), DT_SINGLELINE | DT_END_ELLIPSIS)
                    gdi32.SelectObject(hdc, detail_font)
                    gdi32.SetTextColor(hdc, colorref(163, 174, 187))
                    detail_rect = wintypes.RECT(74, 605, CLIENT_WIDTH - 28, 627)
                    user32.DrawTextW(hdc, detail, -1, ctypes.byref(detail_rect), DT_SINGLELINE | DT_END_ELLIPSIS)
                    if phase == "ready" and self._on_change_port is not None:
                        gdi32.SetTextColor(hdc, colorref(203, 213, 225))
                        port_label = wintypes.RECT(326, 655, 424, 701)
                        user32.DrawTextW(
                            hdc,
                            "Puerto local",
                            -1,
                            ctypes.byref(port_label),
                            DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS,
                        )
                        port_frame = wintypes.RECT(
                            PORT_FRAME[0], PORT_FRAME[1],
                            PORT_FRAME[0] + PORT_FRAME[2], PORT_FRAME[1] + PORT_FRAME[3],
                        )
                        draw_rounded_rect(hdc, port_frame, port_edit_brush, secondary_border_pen, 18)
                    gdi32.SelectObject(hdc, old_font)
                    divider = wintypes.RECT(28, 637, CLIENT_WIDTH - 28, 638)
                    user32.FillRect(hdc, ctypes.byref(divider), divider_brush)
                    if phase == "error":
                        accent_brush = error_brush
                        progress = wintypes.RECT(28, 637, CLIENT_WIDTH - 28, 640)
                    elif phase == "starting":
                        accent_brush = starting_brush
                        available = CLIENT_WIDTH - 56
                        segment = max(120, int(available * 0.28))
                        start = 28 + (animation_offset % (available + segment)) - segment
                        progress = wintypes.RECT(max(28, start), 637, min(CLIENT_WIDTH - 28, start + segment), 640)
                    else:
                        progress = None
                    if progress is not None and progress.right > progress.left:
                        user32.FillRect(hdc, ctypes.byref(progress), accent_brush)
                finally:
                    user32.EndPaint(wintypes.HWND(hwnd), ctypes.byref(paint))

            def show_menu(hwnd: int) -> None:
                menu = user32.CreatePopupMenu()
                if not menu:
                    return
                try:
                    user32.AppendMenuW(menu, MF_STRING, CMD_OPEN, "Abrir Dagflow")
                    user32.AppendMenuW(menu, MF_SEPARATOR, 0, None)
                    user32.AppendMenuW(menu, MF_STRING, CMD_RESTART, "Reiniciar Dagflow")
                    user32.AppendMenuW(menu, MF_STRING, CMD_EXIT, "Cerrar Dagflow por completo")
                    cursor = wintypes.POINT()
                    user32.GetCursorPos(ctypes.byref(cursor))
                    user32.SetForegroundWindow(wintypes.HWND(hwnd))
                    command = user32.TrackPopupMenu(
                        menu,
                        TPM_RIGHTBUTTON | TPM_RETURNCMD,
                        cursor.x,
                        cursor.y,
                        0,
                        wintypes.HWND(hwnd),
                        None,
                    )
                    if command == CMD_OPEN:
                        self._request_open()
                    elif command == CMD_RESTART:
                        self._async(self._on_exit, True)
                    elif command == CMD_EXIT:
                        self._async(self._on_exit, False)
                finally:
                    user32.DestroyMenu(menu)

            def show_control_error(hwnd: int, message: str) -> None:
                user32.MessageBoxW(
                    wintypes.HWND(hwnd),
                    message,
                    "Dagflow · Puerto no disponible",
                    0x00000030,
                )

            def request_port_change(hwnd: int) -> None:
                if not port_edit or self._on_change_port is None:
                    return
                value = ctypes.create_unicode_buffer(6)
                user32.GetWindowTextW(port_edit, value, len(value))
                try:
                    next_port = normalize_desktop_port(value.value)
                except ValueError as exc:
                    show_control_error(hwnd, str(exc))
                    user32.SetFocus(port_edit)
                    return
                if next_port == self._port:
                    self._request_open()
                    return
                error = self._on_change_port(next_port)
                if error:
                    show_control_error(hwnd, error)
                    user32.SetFocus(port_edit)
                    return
                self.update_status(
                    "Cambiando puerto",
                    f"Cerrando el motor actual para iniciar Dagflow en localhost:{next_port}…",
                    phase="starting",
                )

            @WNDPROC
            def window_proc(hwnd: int, message: int, wparam: int, lparam: int) -> int:
                nonlocal animation_offset
                if message == taskbar_created:
                    try:
                        add_tray_icon(hwnd)
                    except OSError:
                        pass
                    return 0
                if message == WM_PAINT:
                    draw_window(hwnd)
                    return 0
                if message == WM_ERASEBKGND:
                    return 1
                if message == WM_TIMER:
                    animation_offset = (animation_offset + 9) % 2000
                    if self._snapshot()[0] == "starting":
                        progress_region = wintypes.RECT(28, 635, CLIENT_WIDTH - 28, 648)
                        user32.InvalidateRect(
                            wintypes.HWND(hwnd), ctypes.byref(progress_region), False
                        )
                    return 0
                if message == WM_COMMAND:
                    control_id = int(wparam) & 0xFFFF
                    notification = (int(wparam) >> 16) & 0xFFFF
                    if control_id == CTRL_OPEN and notification == 0:  # BN_CLICKED
                        self._request_open()
                        return 0
                    if control_id == CTRL_CHANGE_PORT and notification == 0:
                        request_port_change(hwnd)
                        return 0
                if message == WM_DRAWITEM and lparam:
                    item = ctypes.cast(lparam, ctypes.POINTER(DRAWITEMSTRUCT)).contents
                    if item.CtlID in {CTRL_OPEN, CTRL_CHANGE_PORT}:
                        draw_button(item)
                        return 1
                if (
                    message == WM_CTLCOLOREDIT
                    and port_edit
                    and handle_value(lparam) == handle_value(port_edit)
                ):
                    edit_hdc = wintypes.HDC(wparam)
                    gdi32.SetTextColor(edit_hdc, colorref(248, 250, 252))
                    gdi32.SetBkColor(edit_hdc, colorref(24, 33, 43))
                    return handle_value(port_edit_brush)
                if message == self.WM_STATUS:
                    update_tray_tip()
                    user32.SetWindowTextW(wintypes.HWND(hwnd), "Dagflow")
                    show_ready_controls()
                    user32.InvalidateRect(wintypes.HWND(hwnd), None, False)
                    return 0
                if message == self.WM_AUTO_MINIMIZE:
                    if self._snapshot()[0] == "ready":
                        user32.ShowWindow(wintypes.HWND(hwnd), SW_MINIMIZE)
                    return 0
                if message == WM_TRAY:
                    event = int(lparam) & 0xFFFF
                    if event in {WM_LBUTTONUP, WM_LBUTTONDBLCLK}:
                        self._request_open()
                    elif event in {WM_RBUTTONUP, WM_CONTEXTMENU}:
                        show_menu(hwnd)
                    return 0
                if message == WM_CLOSE:
                    # Closing the taskbar window must not stop workflows. The
                    # explicit tray menu is the only full-exit affordance.
                    user32.ShowWindow(wintypes.HWND(hwnd), SW_HIDE)
                    return 0
                if message == self.WM_STOP:
                    user32.DestroyWindow(wintypes.HWND(hwnd))
                    return 0
                if message == WM_DESTROY:
                    shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(nid))
                    user32.PostQuitMessage(0)
                    return 0
                return user32.DefWindowProcW(hwnd, message, wparam, lparam)

            self._window_proc = window_proc
            window_class = WNDCLASSW()
            window_class.lpfnWndProc = window_proc
            window_class.hInstance = instance
            window_class.hIcon = large_icon if handle_value(large_icon) else icon
            window_class.hCursor = user32.LoadCursorW(
                None, ctypes.cast(ctypes.c_void_p(32512), wintypes.LPCWSTR)
            )
            window_class.hbrBackground = background_brush
            window_class.lpszClassName = class_name
            if not user32.RegisterClassW(ctypes.byref(window_class)):
                raise ctypes.WinError(ctypes.get_last_error())

            style = WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX
            rect = wintypes.RECT(0, 0, CLIENT_WIDTH, CLIENT_HEIGHT)
            user32.AdjustWindowRectEx(ctypes.byref(rect), style, False, WS_EX_APPWINDOW)
            width, height = rect.right - rect.left, rect.bottom - rect.top
            x = max(0, (user32.GetSystemMetrics(0) - width) // 2)
            y = max(0, (user32.GetSystemMetrics(1) - height) // 2)
            hwnd = user32.CreateWindowExW(
                WS_EX_APPWINDOW,
                class_name,
                "Dagflow",
                style,
                x,
                y,
                width,
                height,
                None,
                None,
                instance,
                None,
            )
            if not hwnd:
                raise ctypes.WinError(ctypes.get_last_error())
            self._hwnd = int(hwnd)
            # Match the native caption to the dark Dagflow window. Explicit
            # caption colors also work when Windows itself uses a light theme.
            try:
                dwmapi = ctypes.WinDLL("dwmapi", use_last_error=True)
                dwmapi.DwmSetWindowAttribute.argtypes = (
                    wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD,
                )
                dwmapi.DwmSetWindowAttribute.restype = ctypes.c_long
                dark = ctypes.c_int(1)
                if dwmapi.DwmSetWindowAttribute(hwnd, 20, ctypes.byref(dark), ctypes.sizeof(dark)) != 0:
                    dwmapi.DwmSetWindowAttribute(hwnd, 19, ctypes.byref(dark), ctypes.sizeof(dark))
                for attribute, rgb in (
                    (35, (15, 22, 31)),   # caption
                    (36, (236, 240, 245)),  # caption text
                ):
                    value = ctypes.c_uint32(colorref(*rgb))
                    dwmapi.DwmSetWindowAttribute(hwnd, attribute, ctypes.byref(value), ctypes.sizeof(value))
            except (AttributeError, OSError):
                pass
            big_icon_value = handle_value(large_icon) or handle_value(icon)
            small_icon_value = handle_value(small_icon) or handle_value(icon)
            user32.SendMessageW(wintypes.HWND(hwnd), 0x0080, 1, big_icon_value)  # WM_SETICON/BIG
            user32.SendMessageW(wintypes.HWND(hwnd), 0x0080, 0, small_icon_value)  # WM_SETICON/SMALL

            control_style = WS_CHILD | WS_TABSTOP | BS_OWNERDRAW
            open_button = user32.CreateWindowExW(
                0,
                "BUTTON",
                "Abrir en el navegador",
                control_style,
                *OPEN_BUTTON,
                wintypes.HWND(hwnd),
                wintypes.HMENU(CTRL_OPEN),
                instance,
                None,
            )
            if not open_button:
                raise ctypes.WinError(ctypes.get_last_error())

            if self._on_change_port is not None:
                port_edit = user32.CreateWindowExW(
                    0,
                    "EDIT",
                    str(self._port),
                    WS_CHILD | WS_TABSTOP | ES_CENTER | ES_AUTOHSCROLL | ES_NUMBER,
                    PORT_FRAME[0] + 5,
                    PORT_FRAME[1] + 7,
                    PORT_FRAME[2] - 10,
                    PORT_FRAME[3] - 14,
                    wintypes.HWND(hwnd),
                    wintypes.HMENU(CTRL_PORT),
                    instance,
                    None,
                )
                change_port_button = user32.CreateWindowExW(
                    0,
                    "BUTTON",
                    "Aplicar y reiniciar",
                    control_style,
                    *RESTART_BUTTON,
                    wintypes.HWND(hwnd),
                    wintypes.HMENU(CTRL_CHANGE_PORT),
                    instance,
                    None,
                )
                if not port_edit or not change_port_button:
                    raise ctypes.WinError(ctypes.get_last_error())
                user32.SendMessageW(port_edit, EM_SETLIMITTEXT, 5, 0)

            controls = [open_button, port_edit, change_port_button]
            for control in controls:
                if not control:
                    continue
                user32.SendMessageW(control, WM_SETFONT, handle_value(control_font), 1)
                user32.ShowWindow(control, SW_HIDE)
                try:
                    uxtheme = ctypes.WinDLL("uxtheme", use_last_error=True)
                    uxtheme.SetWindowTheme.argtypes = (
                        wintypes.HWND,
                        wintypes.LPCWSTR,
                        wintypes.LPCWSTR,
                    )
                    uxtheme.SetWindowTheme(control, "DarkMode_Explorer", None)
                except (AttributeError, OSError):
                    pass

            add_tray_icon(self._hwnd)
            user32.SetTimer(wintypes.HWND(hwnd), 1, 100, None)
            user32.ShowWindow(wintypes.HWND(hwnd), SW_SHOW)
            user32.UpdateWindow(wintypes.HWND(hwnd))
            dismiss_nuitka_bootstrap_splash()
            self._ready.set()

            message = wintypes.MSG()
            while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
                user32.TranslateMessage(ctypes.byref(message))
                user32.DispatchMessageW(ctypes.byref(message))

            if bitmap_handle:
                gdi32.DeleteObject(bitmap_handle)
            for resource in (
                background_brush,
                footer_brush,
                divider_brush,
                footer_accent_brush,
                starting_brush,
                error_brush,
                port_edit_brush,
                ready_icon_brush,
                starting_icon_brush,
                error_icon_brush,
                secondary_button_brush,
                secondary_hover_brush,
                secondary_pressed_brush,
                primary_fallback_brush,
                icon_border_pen,
                starting_border_pen,
                error_border_pen,
                ready_check_pen,
                primary_border_pen,
                secondary_border_pen,
                secondary_hover_pen,
                focus_border_pen,
                title_font,
                detail_font,
                control_font,
                release_font,
            ):
                if resource:
                    gdi32.DeleteObject(resource)
            if handle_value(small_icon):
                user32.DestroyIcon(small_icon)
            if handle_value(large_icon) and handle_value(large_icon) != handle_value(small_icon):
                user32.DestroyIcon(large_icon)
            user32.UnregisterClassW(class_name, instance)
        except BaseException as exc:  # noqa: BLE001 - surfaced to the launcher thread.
            self._startup_error = exc
            dismiss_nuitka_bootstrap_splash()
            self._ready.set()
        finally:
            self._hwnd = None
