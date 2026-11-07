# Hyper key for Mini shortcuts (decision D5)

Researched 2026-11-08. The owner asked: can Mini shortcuts use a Hyper key (⌃⌥⇧⌘ together, often on Caps Lock)? Sources are linked at the end; I paraphrased them. Nothing here was run on a Mac or a Windows PC (this machine is Linux), so every "works" below is "documented or read in source", and the items to test are listed in § 8.

## 1. Answer

| Question | Answer |
| --- | --- |
| Can a Mini shortcut include all four modifiers? | Yes on macOS and Windows with `global-hotkey` as it is written today; on Linux X11 yes (Super is Mod4); on Wayland only through the GlobalShortcuts portal and the compositor decides the final key. |
| Does Mini need to produce the Hyper key itself? | No. Hyper is made by a remapping tool (Karabiner, Raycast, PowerToys, AutoHotkey, xkb). To the OS and to Mini it is then four ordinary modifiers held at once. |
| Should Mini ship "Caps Lock as Hyper"? | Not in this wave. Neither `hidutil` nor the Windows Scancode Map can turn one key into four modifiers; a real implementation needs a keyboard hook or tap (permissions, fragile). Document the free tools instead. |
| What must Mini ship? | A recorder that accepts any modifier set (including all four), shows it as ✦, tests the registration with the OS, and reports conflicts honestly. |

## 2. What "Hyper" means (differs by tool)

| Tool | Hyper is | Source |
| --- | --- | --- |
| Owner's request, Karabiner recipes | ⌃⌥⇧⌘ | D5 |
| Raycast on macOS | ⌃⌥⌘ by default; Shift only if "Include Shift" is on | [Raycast manual](https://manual.raycast.com/hyper-key.md) |
| Raycast on Windows | Win+Ctrl+Alt | same |
| Windows Office key | Win+Ctrl+Alt+Shift (a key that already sends the four) | [PowerToys docs](https://learn.microsoft.com/en-gb/windows/powertoys/keyboard-manager) |
| Linux xkb | a separate `Hyper_L` keysym that often shares the Super modifier bit | § 3 |

Consequence: Mini stores the exact modifier set the person pressed and does not define "Hyper" itself. The ✦ glyph is shown when all four are present; ⌃⌥⌘ is just three modifiers.

## 3. How Hyper is produced, per platform

| Platform | Common ways | What to know |
| --- | --- | --- |
| macOS | **Raycast Hyper Key** (Settings; Caps Lock, a modifier or F-key; quick-press can send Escape). **Karabiner-Elements** (complex modification Caps Lock to ⌃⌥⇧⌘). **`hidutil property --set UserKeyMapping`** | Raycast needs Caps Lock set to "Caps Lock" in Modifier Keys; Secure Input (password fields) blocks it unless its compatibility option is on; another remapper on the same key conflicts ([Raycast](https://manual.raycast.com/hyper-key.md)). `hidutil` maps one key to one key (usage code `0x700000039` is Caps Lock), needs no privileges, and is lost on restart or when the keyboard service goes away ([Apple TN2450](https://developer.apple.com/library/content/technotes/tn2450/_index.html)). So `hidutil` can send Caps Lock to F18 or Right Control but cannot make four modifiers; Raycast and Karabiner add the chord on top. |
| Windows | **PowerToys Keyboard Manager** (hook based; per-app targets; not in elevated apps unless PowerToys is elevated). **AutoHotkey** script that holds the four keys. A low-level keyboard hook of your own. | PowerToys' docs do not say whether a key can be mapped to a four-modifier output; test before promising it ([PowerToys](https://learn.microsoft.com/en-gb/windows/powertoys/keyboard-manager)). AutoHotkey recipes are widely used; I did not fetch its docs. |
| Linux X11 | xkb options through `setxkbmap -option` (for example `ctrl:hyper_capscontrol`; the older `ctrl:swapcaps_hyper` is the name in one write-up); `xmodmap` | Newer xkeyboard-config maps Hyper to Mod4, the same bit as Super, so a Hyper shortcut is then really a Super shortcut ([JMM's notes](https://jmm.io/hyperkey)). |
| Linux Wayland | xkb options set in the compositor (GNOME `xkb-options` in dconf, Plasma keyboard settings, Sway `xkb_options`) | libxkbcommon only knows Shift, Lock, Control, Mod1 to Mod5; `Hyper_L` key events arrive but the Hyper modifier is never reported as held, so toolkits cannot see it ([GTK issue 6137](https://gitlab.gnome.org/GNOME/gtk/-/issues/6137)). Same collision with Super as on X11 ([JMM's notes](https://jmm.io/hyperkey)). |

## 4. Can an app register a global shortcut with all four modifiers?

| Platform | API | Permission | All four modifiers | Notes and traps |
| --- | --- | --- | --- | --- |
| macOS | Carbon `RegisterEventHotKey` (what `global-hotkey` uses for normal keys) | None | Yes (⌃ ⌥ ⇧ ⌘ bits) | Gives pressed and released. A Hyper chord contains ⌘ or ⌃, so the Sequoia 15.0 block on Option-only and Option+Shift-only shortcuts, reversed in 15.2, does not touch it ([Eternal Storms](https://blog.eternalstorms.at/2024/09/23/keyboard-shortcuts-using-option-and-or-shift-modifiers-only-no-longer-allowed-on-macos-sequoia/)). Secure Input affects the remapping tool; whether it also blocks a Carbon hotkey I could not confirm. |
| macOS alternative | `CGEventTap` | Input Monitoring for a listen-only tap (read from one open-source implementation, not from Apple); a tap that swallows or edits keys needs more and macOS can disable it silently | n/a | Needed only to see Caps Lock itself or to swallow keys. Overkill for Mini's own shortcuts. |
| Windows | `RegisterHotKey` with `MOD_CONTROL\|MOD_ALT\|MOD_SHIFT\|MOD_WIN` | None | Yes, but Microsoft says Windows-key combinations are "reserved for the OS" and registration fails if the combination is already taken | The **Office key combination**: Ctrl+Shift+Alt+Win with W, T, Y, O, P, D, L, X, N or Space is claimed by Explorer for the Office/Microsoft 365 launcher; a community script registers those keys first and writes `HKCU\Software\Classes\ms-officeapp\Shell\Open\Command` to unbind it ([gist](https://gist.github.com/darylwright/f3272846650b28906550a0454d7f4305); one article prints the key name with a typo, so copy from the gist). Other letters are free. Win+L and Ctrl+Alt+Del can never be taken. |
| Windows alternative | `WH_KEYBOARD_LL` hook | None, but needs a message loop; the system silently removes a hook that is too slow (timeout at most 1000 ms) | n/a | Fragile; keep for an opt-in feature only ([Microsoft](https://learn.microsoft.com/en-us/windows/win32/winmsg/lowlevelkeyboardproc)). |
| Linux X11 | `XGrabKey` on the root window | None | Yes (Mod4 for Super) | Grab must repeat for NumLock and CapsLock states. Fails with `BadAccess` if another client has it. Under XWayland it only sees keys while an XWayland window has focus. |
| Linux Wayland | `org.freedesktop.portal.GlobalShortcuts` (CreateSession, BindShortcuts with `preferred_trigger`, signals Activated and Deactivated, ConfigureShortcuts since version 2) | A portal dialog the first time | Only as a suggestion: the compositor reports back the trigger the user really got | GNOME 48 supports the portal ([GNOME 48](https://release.gnome.org/48/developers/)); Plasma does; Hyprland ignores the suggested key and expects a `bind` line; the wlroots portal is blocked upstream, so Sway and similar have none ([one user's survey, 2024](https://dec05eba.com/2024/03/29/wayland-global-hotkeys-shortcut-is-mostly-useless/), [portal-wlr issue](https://github.com/emersion/xdg-desktop-portal-wlr/issues/240)). Re-check COSMIC and niri before documenting them; I found nothing current. |

## 5. What the `global-hotkey` crate (with Tao) supports

Read from the crate's `dev` branch source on 2026-11-08; pin the version when adopting and re-read.

| Topic | Finding |
| --- | --- |
| Platforms | Windows, macOS, Linux "X11 only" ([README](https://github.com/tauri-apps/global-hotkey)). |
| Modifiers | Shift, Control, Alt, plus Super/Meta. `Modifiers::HYPER` and `SUPER` are marked deprecated in favour of `META` ([docs.rs](https://docs.rs/global-hotkey/latest/global_hotkey/hotkey/struct.Modifiers.html)). There is **no real Hyper modifier**: the four-modifier shortcut is `CONTROL \| ALT \| SHIFT \| META`. |
| macOS | Carbon `RegisterEventHotKey` with raw bits (Shift 512, Meta 256 = Command, Alt 2048, Control 4096); media keys go through a `CGEventTap`. Pressed and Released both reported. Must be created on the main thread, which is Tao's thread. |
| Windows | `RegisterHotKey` with `MOD_NOREPEAT` always on; META/SUPER becomes `MOD_WIN`. Released is synthesized by polling `GetAsyncKeyState` every 50 ms after a press. A hidden message window is created; the manager must live on the thread that runs the message loop. |
| Linux | `XGrabKey` under four lock-mask variants (assumes NumLock is Mod2), `KeyPress` and `KeyRelease` events; Alt is Mod1, Super and Meta are Mod4. On Wayland-only sessions the X connection fails, the worker thread ends, and **`register` still returns `Ok`**, so Mini would show a shortcut that never fires. If a later grab variant fails, earlier variants are not released. |
| Errors | `AlreadyRegistered` (X11 access error, duplicate), `FailedToRegister` (unknown scancode, OS refusal). Usable as the OS conflict signal. |
| Missing | Wayland portal backend; any check for reserved system shortcuts; Hyper as a distinct modifier. |

Implication: `global-hotkey` covers macOS and Windows fully and X11 acceptably. Wayland needs a separate backend (the `ashpd` crate wraps the portal; I did not evaluate it) or a documented "bind it in your compositor to `mini call …`" fallback.

## 6. Could Mini offer a built-in "Caps Lock as Hyper", opt-in and safe?

| Platform | Mechanism | Privilege | Persistence | Reversible | Verdict |
| --- | --- | --- | --- | --- | --- |
| macOS | `hidutil` sends Caps Lock to a spare key (F18, usage `0x6D`), then an event tap adds the four modifiers to the next key | `hidutil` none; the tap needs Input Monitoring at least, and to stop the letter reaching the front app it must swallow it | `hidutil` mapping lost at restart or keyboard unplug, so a per-login re-apply (LaunchAgent or Mini start-up) | Yes (`hidutil` set to empty) | Possible but heavy. A listen-only tap would let "m" type into the front app. Not worth it when Raycast's free Hyper Key does exactly this. No kernel extension is involved in `hidutil`. |
| Windows | Scancode Map in `HKLM` (admin, reboot, all users) or `HKCU` (per user, log off; reported not to work on newer Windows) ([Microsoft Q&A](https://learn.microsoft.com/en-us/answers/a/3853473)) | admin for HKLM | Yes | Yes | The map is key to key: it cannot make four modifiers. Not useful. |
| Windows | Own `WH_KEYBOARD_LL` hook that swallows Caps Lock and injects the four modifiers | None | While Mini runs | Yes | Feasible, but hooks are silently removed when slow, and security tools flag keyboard hooks. Opt-in only, later. |
| Linux | `gsettings` xkb option on GNOME, or documented setting elsewhere | None | Yes | Yes | The result is "Hyper == Super" on many systems (§ 3), so it adds no new key. Document only. |

## 7. Recommendation

| Area | Decision |
| --- | --- |
| **Ship** | (1) Shortcut recorder in Settings (part of B29 keymap registry). It records `ctrl, alt, shift, meta` from the key event, so a remapped Caps Lock "just works" on macOS and Windows; ✦ is shown when all four are held. (2) Storage as an accelerator string `Ctrl+Alt+Shift+Super+KeyM` with a `✦` display form. (3) On save, register with the OS and report the real result (see below). (4) The desktop registration API (P1h/VI4) uses `global-hotkey` on macOS, Windows and X11, with Pressed and Released passed up so hold-to-talk works (VI4 assumed it could not). (5) A Settings help page "Use a Hyper key" listing the tools in § 3. |
| **Conflict detection** | In order: (a) Mini's own table of bindings; (b) OS refusal at registration (`AlreadyRegistered`, `FailedToRegister`, Windows error 1409); (c) a built-in list of reserved combinations per OS (Windows Office-key letters above; macOS system shortcuts, read at runtime with the public symbolic hot key query); (d) Linux: after registering, check that an X connection exists (the crate returns `Ok` anyway) and, on Wayland, show the trigger the portal returned. State plainly that other apps' own shortcuts and tools that remap keys cannot be seen. |
| **Defaults** | None use Hyper: most people have no Hyper key, and on Windows ⌃⌥⇧⊞+letter collides with the Office launcher. Keep ⌥Space for Voice and a palette key without Hyper. When the recorder sees all four modifiers once, offer "Use ✦ Space" as a suggestion. |
| **Opt-in (later, not now)** | Windows low-level hook "Caps Lock as Hyper" with an off switch and a visible tray state. macOS built-in Caps-as-Hyper only if Mini ever needs Input Monitoring for another reason. |
| **Document only** | Karabiner-Elements, Raycast Hyper Key, `hidutil`, PowerToys, AutoHotkey, xkb options, the Office-key registry fix (the person runs it; Mini never edits that key). |

### Recorder rules

* Require at least one non-modifier key; never accept a bare modifier set.
* Store the key by physical code (`KeyM`), not by the typed character, so layouts do not change a shortcut.
* Reject F12 on Windows (reserved for the debugger).
* On macOS warn when the set is only Shift or Option (Apple blocked these for a while in Sequoia; they also collide with typing).
* On Windows warn for any combination that includes the Windows key: the OS may refuse it or already own it.
* On Wayland the field is labelled "requested key"; after binding show the trigger text the portal returned.
* Saving registers the shortcut at once. A refusal keeps the old shortcut and shows the reason (taken by Mini action X, taken by the system, not supported in this session).
* Held keys that the web view never sees (Windows-key chords, Caps Lock before remapping) are reported by the desktop process, so the recorder asks the desktop for the next chord instead of relying on the page's key events.

### What the help page "Use a Hyper key" should say

* macOS: install Raycast's Hyper Key (free) or Karabiner-Elements; set Caps Lock to the Caps Lock action in Modifier Keys first. Tell the person that password fields (Secure Input) can stop the key from working in those fields only.
* Windows: PowerToys Keyboard Manager or an AutoHotkey script; if Win+Ctrl+Alt+Shift plus a letter opens Microsoft 365, that letter is claimed by Windows, so choose another letter or follow the gist's registry fix at their own risk.
* Linux X11 and Wayland: set an xkb option for the key; warn that Hyper may equal Super on that system, so a Hyper shortcut can clash with the desktop's own Super shortcuts.
* Every platform: record the shortcut in Mini by pressing the chord; if it reports "taken", pick another letter.

## 8. Change requests and tests

| ID | Change | Size | Acceptance test |
| --- | --- | --- | --- |
| HK1 | `ui/shell` recorder component and accelerator string (with ✦ display). | S | Unit test: keydown with ctrl, alt, shift, meta yields `Ctrl+Alt+Shift+Super+KeyM`, display "✦ M"; bare modifiers rejected. |
| HK2 | `crates/mini-desktop`: `shortcut.register/unregister` IPC over `global-hotkey`, returning typed errors and Pressed/Released. | M (inside P1h) | Xvfb X11 test registers a four-modifier key and receives press and release; second registration of the same key returns `AlreadyRegistered`. Manual: macOS and Windows with Karabiner / PowerToys Hyper. |
| HK3 | Conflict checker and reserved lists. | S | Windows manual: ⌃⌥⇧⊞ + O reports "taken by the Office launcher"; Wayland session reports "not supported here" instead of success. |
| HK4 | Wayland portal backend (optional, after HK2). | M | On Plasma and GNOME 48: shortcut fires with the window unfocused; the shown trigger is the one the portal returned. |
| HK5 | Help page "Use a Hyper key". | S | Page lists each tool with a link and the permission it needs. |

## 8a. Manual test matrix (before the feature is called done)

| # | Setup | Do | Expected |
| --- | --- | --- | --- |
| T1 | macOS 14 or newer, Raycast Hyper Key on Caps Lock (Include Shift on) | Record ✦ M in Settings, switch to another app, press Caps Lock + M | Mini opens; recorder shows ✦ M |
| T2 | macOS, Karabiner Caps Lock to ⌃⌥⇧⌘ | Same | Same |
| T3 | macOS, no remapper, press ⌃⌥⇧⌘ M by hand | Same | Same, proving no Hyper tool is needed |
| T4 | macOS, focus a password field (Secure Input on) | Press the shortcut | Record what happens; document it, do not promise |
| T5 | Windows 11, PowerToys mapping a key to the four-modifier output | Record ✦ P, then ✦ M | ✦ P reports "taken by Windows" (Office launcher); ✦ M registers |
| T6 | Windows, a second app already registered the same chord | Save | Mini shows "taken by another program", keeps the old shortcut |
| T7 | Ubuntu X11 session | Register, then register again from a second Mini | Second reports already registered |
| T8 | Ubuntu Wayland (GNOME 48 or newer), Plasma, Hyprland | Register | GNOME and Plasma show the portal dialog and fire; Hyprland shows "bind it in your config" |
| T9 | Wayland session using only the X11 path | Register | Mini says "not supported here"; never a silent success |
| T10 | Hold the shortcut for push-to-talk on macOS, Windows, X11 | Hold and release | Pressed on down, Released on up (Windows after at most about 50 ms) |

## 8b. Why not do more now

* The only owner request is "check whether it can". The answer is yes for every platform where the OS allows four-modifier hotkeys, with the recorder as the only required work.
* Making Mini a keyboard remapper adds a permission prompt on macOS (Input Monitoring) or a fragile hook on Windows, and puts Mini into a category of software that security tools and people are careful about. Raycast, Karabiner and PowerToys already do this and are maintained for it.
* Hyper-as-Super on Linux means that a "Hyper" shortcut can silently equal a desktop shortcut. That is the strongest reason to show the chord that was actually recorded instead of a symbolic "Hyper".

## 8c. Decisions for the owner

1. Is ⌃⌥⌘ (Raycast's default Hyper) to be treated as Hyper too? Recommended: no special case; show it as ⌃⌥⌘, offer the ✦ glyph only for all four.
2. Wayland: build the portal backend (HK4) in the same wave as P1h, or document "bind it in your compositor to `mini call …`" first? Recommended: document first, build HK4 when a user asks.
3. Should a Windows low-level hook for Caps Lock be a roadmap item at all? Recommended: not until someone asks; the free tools cover it.

## 8d. Where this lands in the existing plan

| Existing item | Effect |
| --- | --- |
| D5 | Answered: recorder plus documentation; no built-in remapper. |
| PARITY_PLAN P1h (global hotkey, `global-hotkey` crate, X11 grab, Wayland portal) | Matches this research; add the Pressed/Released pass-through and the "returns Ok on Wayland" guard. |
| PARITY_PLAN B29 (customizable shortcuts, keymap registry) | The recorder is the shortcut editor of B29; HK1 is its first slice. |
| CHANGE_REQUESTS VI4 (global shortcut, tap-to-talk only) | The assumption "the OS shortcut gives no key-up" is wrong for `global-hotkey` on macOS, Windows and X11; hold-to-talk is possible there. Wayland portal also has Activated and Deactivated. |
| CHANGE_REQUESTS PAR12 (`palette.hotkey`) | Uses the same registration API and recorder. |
| DISTRIBUTION.md (ad-hoc or self-signed macOS builds) | Carbon hotkeys need no permission, so no signing-dependent prompt is added by this feature. |

## 9. Limits and items to test before relying on this

* Not run on macOS or Windows. Test on real machines: Carbon registration of ⌃⌥⇧⌘+key under Raycast Hyper Key and Karabiner; behaviour while Secure Input is on; PowerToys mapping Caps Lock to the Office key output; the Windows Office-key letter list on current Windows 11 builds.
* `global-hotkey` source was read from the `dev` branch; versions differ.
* Wayland support changes quickly (COSMIC, niri not confirmed).
* The Input Monitoring versus Accessibility requirement of event taps comes from open-source code comments, not Apple's documentation.

## Sources

[Raycast Hyper Key](https://manual.raycast.com/hyper-key.md) · [Apple TN2450 key remapping](https://developer.apple.com/library/content/technotes/tn2450/_index.html) · [global-hotkey README](https://github.com/tauri-apps/global-hotkey) and [source](https://github.com/tauri-apps/global-hotkey/tree/dev/src/platform_impl) · [Modifiers docs](https://docs.rs/global-hotkey/latest/global_hotkey/hotkey/struct.Modifiers.html) · [RegisterHotKey](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-registerhotkey) · [Office-key gist](https://gist.github.com/darylwright/f3272846650b28906550a0454d7f4305) · [PowerToys Keyboard Manager](https://learn.microsoft.com/en-gb/windows/powertoys/keyboard-manager) · [Scancode Map thread](https://learn.microsoft.com/en-us/answers/a/3853473) · [LowLevelKeyboardProc](https://learn.microsoft.com/en-us/windows/win32/winmsg/lowlevelkeyboardproc) · [GlobalShortcuts portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.GlobalShortcuts.html) · [GNOME 48](https://release.gnome.org/48/developers/) · [GTK Hyper issue](https://gitlab.gnome.org/GNOME/gtk/-/issues/6137) · [JMM Hyper notes](https://jmm.io/hyperkey) · [Sequoia shortcut change](https://blog.eternalstorms.at/2024/09/23/keyboard-shortcuts-using-option-and-or-shift-modifiers-only-no-longer-allowed-on-macos-sequoia/).
