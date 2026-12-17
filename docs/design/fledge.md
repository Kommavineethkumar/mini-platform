# Fledge: open a Mini app as an app of its own

Labs, off by default: core switch `labs.fledge` ("Fledge") in Settings › Labs. With it on, a pane's menu has
**Open as an app** beside **Open in new window**. The app leaves the desk and comes back as its own app on your computer:
its own window, its own icon and name in the macOS Dock, the Windows taskbar and Start menu, or the Linux launcher, and
you can pin it there and start it from there next time, the way Chrome and Coherence Pro turn a website into an app.

## The reference

Coherence Pro (Setapp) makes a separate macOS app for any website: its own `.app` in Applications, its own Dock icon,
its own window, menu and settings. Under the hood it does what Chrome does for an installed web app: it writes a small
app bundle with its own bundle id and icon whose program opens one site in a browser engine.

Vinny's ask: do this for Mini's own apps. "Like open in new window, we need to create open as an app, that lets spawn
new Mini runtime that lets this app alone launch in it, and mac app icon of it will be its individual." Cross-platform.

## The one hard rule, and how it is met

An operating system gives a Dock or taskbar tile to a **process**, not a window. One process can only ever be one tile,
with one icon and one name (macOS keys it to the bundle id, Windows to the AppUserModelID, Linux to the window's
app id / WM_CLASS). So "Canvas with its own Dock icon" cannot be another window of Mini: it has to be another process
with its own identity. That is the "new Mini runtime" in the ask.

But a second full Mini (its own store, keys and agent) would split your data in two, and on macOS a process with another
bundle id that opens Mini's profile hits a blocking keychain password prompt (standalone phase-0 findings, section 4).
So the new runtime is a **satellite**: a thin Mini process that holds one app's window and borrows the Mini that is
already running for everything else. It never opens the profile's store, lock or keychain. It reads `runtime.json`
(port and shell token), loads Mini's own shell from the running host in a webview, scoped to the one app, and talks to
the host over the same local API the main window uses. Your data, apps, agents and permissions stay in one place.

This is Approach B of the standalone products design (runtime daemon plus thin per-app launchers), built for one app
at a time.

## What happens, step by step

1. **Open as an app.** The pane lifts off the desk, folds into its icon, and the icon drops toward the bottom of the
   screen where the Dock is. While it plays, the shell draws the app's icon (see Icons) and sends it to the host.
2. **The host makes a launcher** for this computer (below) and starts the satellite. The pane closes in Mini.
3. **The satellite** starts with the app's identity set before its first window (bundle id, AppUserModelID or app id),
   opens one window at the size and place it last had, and loads `/?pop=<app>/<view>&standalone=1` from the host.
4. **Later**, the launcher in the Dock, Start menu or app grid starts the satellite directly. If Mini is not running,
   the satellite starts it in the background first and waits for it.
5. **Back to Mini.** The standalone window has a slim strip with the app's icon, its name and a **Back to Mini** button.
   It closes the standalone window (the host also asks it to close at its next beat) and the view lands back on Mini's
   desk. The launcher stays, so the app is one click away next time.
6. **Remove.** Settings › Labs › Fledge lists your apps that have their own launcher, with Open and Remove. Remove
   closes the app's window and deletes its launcher files.

## Per platform

| | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Launcher | `~/Applications/Mini Apps/<Name>.app` | Start menu `Mini Apps\<Name>.lnk` | `~/.local/share/applications/dev.mini.app.<slug>.desktop` |
| Identity | bundle id `dev.mini.app.<slug>` | AppUserModelID `dev.mini.App.<slug>` | GTK prgname / Wayland app id / WM_CLASS `dev.mini.app.<slug>` |
| Icon | `.icns` (PNG 1024/512/256/128 inside) | `.ico` (PNG 256 inside), window icon | PNG 512 in `icons/hicolor/512x512/apps/` |
| Program | a clone of Mini's binary inside the bundle, ad-hoc signed with the bundle's id | Mini's own `mini.exe --app-window <id>` | Mini's own binary `--app-window <id>` |
| Pin | Keep in Dock works | Pin to taskbar works | Add to favourites/dock works |

**macOS.** The Dock reads a process's icon and name from its main bundle, which is the bundle its executable sits in. So
the generated bundle holds its own executable: an APFS clone of Mini's binary (`cp -c`, no extra disk space; a plain copy
on other file systems), re-signed ad hoc with the bundle's own identifier, with the restricted entitlements (keychain
groups, application identifier) left out because the satellite never touches the keychain. `Contents/Resources/mini-app.json`
tells the program which app it is, which profile, and where the real Mini.app is, so a launch from Finder or the Dock (no
arguments) still knows its role. A bundle written on this Mac is not quarantined, so Gatekeeper does not ask. When Mini
updates, the host refreshes each clone at its next start (the sidecar records the Mini version it was cloned from).
To start Mini from a satellite it opens the real Mini.app (`open -g -j <Mini.app> --args --background`), never its own
binary, so Mini keeps its own identity and keychain.

**Windows.** The taskbar groups windows by AppUserModelID. The satellite sets its own explicit id before it opens a
window, sets the window icon, and keeps a Start menu shortcut whose `System.AppUserModel.ID` property is that same id, so
pinning and relaunching land on the same tile. The satellite writes the shortcut itself at start, since it already has
COM and the `windows` crate; the host writes the `.ico` and removes the shortcut on Remove.

**Linux.** GTK uses the program name for the Wayland app id and the X11 WM_CLASS, and desktop shells match that to a
`.desktop` file's name or `StartupWMClass`. The satellite sets the program name before GTK starts.

## Icons

Mini apps' icons are SVG. The shell renders the app's own icon to a canvas, because the host has no SVG renderer and
adding one would cost binary size. On macOS it sits on Apple's icon grid (824 of 1024, centred, with a soft shadow) so it
sits right beside other Dock icons; on Windows and Linux it fills the tile. A small Mini flower badge in the bottom-right
corner says where the app comes from, the way Chrome badges its app shims. The shell sends PNGs at 1024, 512, 256 and 128
plus raw 128×128 RGBA (for the satellite's window icon, so it needs no image decoder).

## Host API (shell token only, refused while `labs.fledge` is off, desktop role only)

- `GET /api/v1/own-apps` → `{ apps: [{ appId, viewId, name, createdAt, running }] }`
- `POST /api/v1/own-apps` `{ appId, viewId, name, icons: { png1024, png512, png256, png128, rgba128 } }` (base64) →
  makes or refreshes the launcher, records the app, starts or focuses its satellite → `{ app, launched }`
- `POST /api/v1/own-apps/{appId}/open` → starts or focuses the satellite (makes the launcher again from the stored icons if
  it was deleted by hand)
- `DELETE /api/v1/own-apps/{appId}` → asks the satellite to close, deletes the launcher and the record
- `POST /api/v1/own-apps/{appId}/beat` (satellite, every second) → `{ focus, quit }`. The host answers `focus: true` once
  after an open asked for an app that is already running, and `quit: true` after Remove or when the lab is turned off.
  An open within ten seconds of a launch, before the first beat, also asks it to come forward instead of starting a second
  one. A satellite with three missed beats closes: quitting Mini closes its standalone apps.
- `POST /api/v1/own-apps/back` `{ appId, viewId }` → emits `fledge.back` to the shell, brings Mini's main window
  forward and asks that app's running satellite to close; the main window opens the view on the desk.

Records and icons live in `<profile>/own-apps/<slug>/` (`app.json`, `icon-*.png`, `icon-128.rgba`, `window.json`).
App ids are checked against installed apps; names are trimmed to 64 characters and escaped for plist and `.desktop`;
every path the host writes is under the platform's own launcher folder or the profile.

## Choices

- **Satellite, not a second Mini.** One store, one agent, one set of permissions. The satellite can do nothing the main
  window cannot: it uses the same shell token as Mini's own windows and no new capability.
- **Only on your say.** Nothing is written outside the profile until you pick Open as an app, and Remove takes it all away.
- **Motion.** The lift-and-drop plays only in the main window; Motion "off" skips it and reduced motion fades the pane.

## Limits

- The Browser app's native pages (CEF) need Mini's main process, so Open as an app is not offered for the Browser, or
  for Mini's own core pages.
- The app opens on the view it left from, without that view's own state (which note was open, for example).
- Settings' list shows whether an app is running when it is opened; it does not update live.
- Quitting Mini closes its standalone apps; starting one starts Mini in the background.
- Built and tested on Linux. The macOS and Windows launcher code is type-checked for those targets but has not been run on
  a Mac or a Windows PC yet.
