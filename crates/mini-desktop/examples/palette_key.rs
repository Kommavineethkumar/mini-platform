//! Real-window check of the global palette key (⇧⌘K on macOS, Ctrl+Shift+K elsewhere) inside a Mini window: the OS hands
//! the key to Mini before the window sees it, so while a Mini window has the keyboard it must reach that window's shell
//! as its in-window bar (`windowBar`), not the floating palette.
//!
//! Linux: `xvfb-run -a -s "-screen 0 1280x800x24" dbus-run-session -- cargo run -p mini-desktop --example palette_key`
//! (needs `xdotool` and ImageMagick's `import`). A stand-in shell paints itself one colour per command it is sent;
//! the check presses the real key through the X server and reads the window's pixels. Exits non-zero on a failure.

use mini_desktop::DesktopOptions;
use mini_host::HostBuilder;
use std::process::Command;
use std::time::Duration;

const TITLE: &str = "Mini palette key";

/// Paints green for `windowBar`, red for `togglePalette` or `openPalette`, blue for anything else.
const SHELL_HTML: &str = r#"<!doctype html><meta charset="utf-8"><title>Palette key shell</title>
<body style="margin:0;height:100vh;background:#808080">
<script>
  var paint = function (c) { document.body.style.background = c; };
  window.__MINI_SHELL__ = { command: function (name) {
    paint(name === 'windowBar' ? '#00ff00' : (name === 'togglePalette' || name === 'openPalette') ? '#ff0000' : '#0000ff');
  } };
</script>"#;

fn main() -> anyhow::Result<()> {
    let profile = tempfile::tempdir()?;
    let ui = profile.path().join("ui");
    std::fs::create_dir_all(&ui)?;
    std::fs::write(ui.join("index.html"), SHELL_HTML)?;
    let builder = HostBuilder::new(profile.path())
        .port(0)
        .dev(true)
        .write_runtime_file(false)
        .ui_dir(Some(ui))
        .capabilities(mini_host::default_capabilities());
    mini_desktop::run_with(builder, DesktopOptions { title: TITLE.into(), dev_tools: false }, move |_ready| {
        std::thread::spawn(move || {
            let code = match check() {
                Ok(()) => {
                    println!("PALETTE KEY ok");
                    0
                }
                Err(e) => {
                    println!("PALETTE KEY FAILED: {e}");
                    1
                }
            };
            std::process::exit(code);
        });
    })
}

fn xdotool(args: &[&str]) -> Result<String, String> {
    let out = Command::new("xdotool").args(args).output().map_err(|e| format!("xdotool: {e}"))?;
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// The colour at the middle of the window, as `#rrggbb`.
fn colour(win: &str) -> Result<String, String> {
    let out = Command::new("import")
        .args(["-window", win, "-gravity", "center", "-crop", "1x1+0+0", "-depth", "8", "txt:-"])
        .output()
        .map_err(|e| format!("import: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    text.split_whitespace().find(|w| w.starts_with('#') && w.len() == 7).map(|w| w.to_ascii_lowercase()).ok_or_else(|| format!("no pixel in {text:?}"))
}

fn wait_colour(win: &str, want: &str) -> Result<(), String> {
    let mut last = String::new();
    for _ in 0..40 {
        last = colour(win)?;
        if last == want {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err(format!("the window shows {last}, not {want}"))
}

fn check() -> Result<(), String> {
    let mut win = String::new();
    for _ in 0..100 {
        win = xdotool(&["search", "--onlyvisible", "--name", TITLE])?.lines().next().unwrap_or("").to_string();
        if !win.is_empty() {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    if win.is_empty() {
        return Err("the Mini window was not found".into());
    }
    wait_colour(&win, "#808080")?;
    println!("PALETTE KEY shell is up in window {win}");
    // Give the global shortcut a moment to register after the window shows.
    std::thread::sleep(Duration::from_millis(1500));
    xdotool(&["windowfocus", "--sync", &win])?;
    std::thread::sleep(Duration::from_millis(300));
    xdotool(&["key", "--clearmodifiers", "ctrl+shift+k"])?;
    wait_colour(&win, "#00ff00").map_err(|e| format!("the key inside the window did not reach its bar: {e}"))?;
    println!("PALETTE KEY inside the window -> windowBar");
    Ok(())
}
