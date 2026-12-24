//! Windows: what happens around Mini's start. The message box when it cannot start, and its name on the taskbar.
//! What to say and which shortcuts to name is decided in `winlook.rs`.

use crate::winlook;
use std::path::Path;
use windows::core::{Interface, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Storage::EnhancedStorage::PKEY_AppUserModel_ID;
use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;
use windows::Win32::System::Com::StructuredStorage::{PropVariantToStringAlloc, PROPVARIANT};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READWRITE};
use windows::Win32::System::Console::GetConsoleProcessList;
use windows::Win32::System::Variant::VT_LPWSTR;
use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
use windows::Win32::UI::Shell::{IShellLinkW, SetCurrentProcessExplicitAppUserModelID, ShellLink};
use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDOK, MB_ICONERROR, MB_ICONWARNING, MB_OK, MB_OKCANCEL, MB_SETFOREGROUND};

/// Nobody else is on this console: Mini was opened from the Start menu, the taskbar or File Explorer, so what it prints
/// goes away with the window. A terminal is on the console too, and keeps the text.
fn alone_on_console() -> bool {
    let mut pids = [0u32; 4];
    // SAFETY: a valid buffer. 0 means there is no console at all.
    unsafe { GetConsoleProcessList(&mut pids) <= 1 }
}

/// Mini could not start: say so in a message box when the printed text would not be seen.
pub fn show_failure(error: &anyhow::Error) {
    let args: Vec<String> = std::env::args().collect();
    if !winlook::shows_start_message(alone_on_console(), &args) {
        return;
    }
    crate::win::detach_console_if_alone();
    show_message(&winlook::start_message(error));
}

fn show_message(message: &winlook::StartMessage) {
    let style = if message.link.is_some() { MB_OKCANCEL | MB_ICONWARNING } else { MB_OK | MB_ICONERROR };
    // SAFETY: strings that outlive the call; no window of Mini's owns the box.
    let pressed = unsafe { MessageBoxW(None, &HSTRING::from(message.text.as_str()), windows::core::w!("Mini"), style | MB_SETFOREGROUND) };
    if let (IDOK, Some(link)) = (pressed, message.link) {
        if let Err(e) = crate::win::open_external(link) {
            tracing::warn!("could not open {link}: {e}");
        }
    }
}

/// Is this Mini from the Microsoft Store? Windows names a packaged program itself.
fn packaged() -> bool {
    let mut len = 0u32;
    // SAFETY: asks for the length only.
    unsafe { GetCurrentPackageFullName(&mut len, None) }.0 != windows::Win32::Foundation::APPMODEL_ERROR_NO_PACKAGE.0
}

/// Give this process Mini's name on the taskbar, before its first window, and give the same name to the shortcuts that
/// start it. Windows groups by that name: without it the pinned icon, the open window and the notifications count as different programs.
pub fn take_taskbar_name() {
    if packaged() {
        return;
    }
    // SAFETY: a NUL-terminated string that outlives the call.
    if let Err(e) = unsafe { SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(winlook::AUMID)) } {
        tracing::warn!("could not set Mini's taskbar name: {e}");
        return;
    }
    let (Some(appdata), Ok(exe)) = (std::env::var_os("APPDATA").filter(|v| !v.is_empty()), std::env::current_exe()) else { return };
    let spawned = std::thread::Builder::new().name("mini-shortcuts".into()).spawn(move || {
        for link in winlook::shortcuts_to_name(Path::new(&appdata)) {
            if !link.is_file() {
                continue;
            }
            match name_shortcut(&link, &exe, winlook::AUMID) {
                Ok(true) => tracing::debug!("a Mini shortcut now has Mini's taskbar name"),
                Ok(false) => {}
                Err(e) => tracing::debug!("a Mini shortcut kept its old taskbar name: {e}"),
            }
        }
    });
    if let Err(e) = spawned {
        tracing::debug!("shortcuts not checked: {e}");
    }
}

/// Put `aumid` on a shortcut that starts `exe`, unless it has it. `false`: nothing to do, or it starts something else.
fn name_shortcut(link: &Path, exe: &Path, aumid: &str) -> windows::core::Result<bool> {
    // SAFETY: COM on this thread only, balanced below; every string is NUL-terminated and outlives its call.
    unsafe {
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let result = (|| {
            let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            let file: IPersistFile = shell.cast()?;
            file.Load(&HSTRING::from(link.as_os_str()), STGM_READWRITE)?;
            let mut target = [0u16; 1024];
            shell.GetPath(&mut target, std::ptr::null_mut(), 0)?;
            let target = String::from_utf16_lossy(&target[..target.iter().position(|c| *c == 0).unwrap_or(0)]);
            if !winlook::same_file(&target, &exe.to_string_lossy()) {
                return Ok(false);
            }
            let store: IPropertyStore = shell.cast()?;
            if store.GetValue(&PKEY_AppUserModel_ID).ok().and_then(|v| text_of(&v)).as_deref() == Some(aumid) {
                return Ok(false);
            }
            let mut wide: Vec<u16> = aumid.encode_utf16().chain(Some(0)).collect();
            let mut value = PROPVARIANT::default();
            // The value borrows `wide` and is never cleared: COM did not allocate it.
            (*value.Anonymous.Anonymous).vt = VT_LPWSTR;
            (*value.Anonymous.Anonymous).Anonymous.pwszVal = PWSTR(wide.as_mut_ptr());
            store.SetValue(&PKEY_AppUserModel_ID, &value)?;
            store.Commit()?;
            file.Save(PCWSTR::null(), true)?;
            Ok(true)
        })();
        if init.is_ok() {
            CoUninitialize();
        }
        result
    }
}

fn text_of(value: &PROPVARIANT) -> Option<String> {
    // SAFETY: the text is COM's until it is freed, right after it is copied.
    unsafe {
        let p = PropVariantToStringAlloc(value).ok()?;
        let text = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as *const _));
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The two messages as a person sees them; press OK or Cancel to end it. `MINI_TEST_BOX=webview2` (or anything else).
    #[test]
    #[ignore = "shows a message box and waits for a press"]
    fn by_hand_the_start_message() {
        let which = std::env::var("MINI_TEST_BOX").unwrap_or_default();
        let error = if which == "webview2" { crate::winlook::NeedsWebView2.into() } else { anyhow::anyhow!("This Mini profile is already in use by another Host: C:\\Users\\me").context("starting the Mini host") };
        show_message(&winlook::start_message(&error));
    }

    /// A shortcut as the installer makes it: a target and no name.
    fn installer_shortcut(link: &Path, target: &Path) {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
            shell.SetPath(&HSTRING::from(target.as_os_str())).unwrap();
            shell.SetDescription(windows::core::w!("Mini")).unwrap();
            let file: IPersistFile = shell.cast().unwrap();
            file.Save(&HSTRING::from(link.as_os_str()), true).unwrap();
        }
    }

    /// Wine reads and writes shortcuts but does not keep their properties, nor the process's own name.
    fn on_wine() -> bool {
        use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
        unsafe { GetModuleHandleW(windows::core::w!("ntdll.dll")).is_ok_and(|ntdll| GetProcAddress(ntdll, windows::core::s!("wine_get_version")).is_some()) }
    }

    #[test]
    fn a_shortcut_to_mini_gets_its_name_once_and_others_are_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let exe = std::env::current_exe().unwrap();
        let link = dir.path().join("Mini.lnk");
        installer_shortcut(&link, &exe);
        assert!(name_shortcut(&link, &exe, winlook::AUMID).unwrap(), "named");
        if !on_wine() {
            assert!(!name_shortcut(&link, &exe, winlook::AUMID).unwrap(), "the name is in the file now");
        }
        let other = dir.path().join("Other.lnk");
        installer_shortcut(&other, Path::new(r"C:\windows\notepad.exe"));
        assert!(!name_shortcut(&other, &exe, winlook::AUMID).unwrap());
        assert!(name_shortcut(&dir.path().join("none.lnk"), &exe, winlook::AUMID).is_err());
    }

    #[test]
    fn a_program_that_is_not_from_the_store_takes_its_own_name() {
        assert!(!packaged());
        take_taskbar_name();
        if on_wine() {
            return;
        }
        let name = unsafe { windows::Win32::UI::Shell::GetCurrentProcessExplicitAppUserModelID() }.unwrap();
        assert_eq!(unsafe { name.to_string() }.unwrap(), winlook::AUMID);
    }
}
