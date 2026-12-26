//! Windows: a standalone app's own taskbar tile. The process takes its own explicit AppUserModelID before any window,
//! and keeps a Start menu shortcut (`Mini Apps\<Name>.lnk`) whose `System.AppUserModel.ID` is that same id, so pinning
//! and starting it from the Start menu land on the same tile. The host writes the `.ico` and removes the shortcut.

use std::path::{Path, PathBuf};

use ::windows::core::{Interface, HSTRING, PWSTR};
use ::windows::Win32::Storage::EnhancedStorage::PKEY_AppUserModel_ID;
use ::windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use ::windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
use ::windows::Win32::System::Variant::VT_LPWSTR;
use ::windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
use ::windows::Win32::UI::Shell::{IShellLinkW, SetCurrentProcessExplicitAppUserModelID, ShellLink};
use ::windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};

/// Set this process's AppUserModelID (before the first window) and refresh the Start menu shortcut in the background.
/// Neither failure stops the window.
pub(super) fn set_identity(slug: &str, name: &str, app_id: &str, profile: &Path) {
    let aumid = super::windows_aumid(slug);
    // SAFETY: a plain Win32 call with a valid, NUL-terminated string that outlives it.
    if let Err(e) = unsafe { SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(aumid.as_str())) } {
        tracing::warn!("could not set this app's taskbar id: {e}");
    }
    let Some(link) = shortcut_path(name, slug) else {
        return tracing::debug!("no Start menu folder (APPDATA is not set); no shortcut");
    };
    let exe = match std::env::current_exe() {
        Ok(exe) => exe,
        Err(e) => return tracing::debug!("no shortcut: {e}"),
    };
    let args = super::windows_shortcut_arguments(app_id, profile);
    let icon = super::app_dir(profile, app_id).join("icon.ico");
    let description = format!("{name}, a Mini app");
    let spawned = std::thread::Builder::new().name("mini-app-shortcut".into()).spawn(move || {
        if let Err(e) = write_shortcut(&link, &exe, &args, &icon, &aumid, &description) {
            tracing::warn!("could not write this app's Start menu shortcut: {e}");
        }
    });
    if let Err(e) = spawned {
        tracing::debug!("no shortcut: {e}");
    }
}

/// `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Mini Apps\<Name>.lnk`: the host's own path, which its Remove deletes.
fn shortcut_path(name: &str, slug: &str) -> Option<PathBuf> {
    let appdata = std::env::var_os("APPDATA").filter(|v| !v.is_empty())?;
    Some(mini_host::own_apps::windows_shortcut(Path::new(&appdata), name, slug))
}

fn write_shortcut(link: &Path, exe: &Path, args: &str, icon: &Path, aumid: &str, description: &str) -> ::windows::core::Result<()> {
    if let Some(dir) = link.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    // SAFETY: COM on this thread only, balanced by `CoUninitialize` below; every string handed over is NUL-terminated
    // and outlives the call that reads it.
    unsafe {
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let result = (|| {
            let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            shell.SetPath(&HSTRING::from(exe.as_os_str()))?;
            shell.SetArguments(&HSTRING::from(args))?;
            if let Some(dir) = exe.parent() {
                shell.SetWorkingDirectory(&HSTRING::from(dir.as_os_str()))?;
            }
            shell.SetDescription(&HSTRING::from(description))?;
            if icon.is_file() {
                shell.SetIconLocation(&HSTRING::from(icon.as_os_str()), 0)?;
            }
            let store: IPropertyStore = shell.cast()?;
            let mut wide: Vec<u16> = aumid.encode_utf16().chain(Some(0)).collect();
            let mut value = PROPVARIANT::default();
            // The value borrows `wide`, which lives to the end of this closure; it is never cleared with
            // PropVariantClear (which would free memory COM never allocated).
            (*value.Anonymous.Anonymous).vt = VT_LPWSTR;
            (*value.Anonymous.Anonymous).Anonymous.pwszVal = PWSTR(wide.as_mut_ptr());
            store.SetValue(&PKEY_AppUserModel_ID, &value)?;
            store.Commit()?;
            let file: IPersistFile = shell.cast()?;
            file.Save(&HSTRING::from(link.as_os_str()), true)?;
            Ok(())
        })();
        if init.is_ok() {
            CoUninitialize();
        }
        result
    }
}

/// A plain error message box (no window of ours exists yet).
pub(super) fn message_box(title: &str, text: &str) {
    // SAFETY: plain Win32 call with NUL-terminated strings that outlive it.
    unsafe {
        MessageBoxW(None, &HSTRING::from(text), &HSTRING::from(title), MB_OK | MB_ICONERROR);
    }
}
