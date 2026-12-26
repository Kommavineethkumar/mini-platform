# The menu bar icon says what Mini is doing

Date: 2026-12-24
Builds on: `2026-12-24-menubar-ask-see-start-design.md` (the window) and `2026-11-21-menubar-island-design.md` (the glance model and the
icon's dot). Every choice here is the builder's ("my call") and open to correction.

## The icon

It stays one shape, Mini's flower. Two things about it change, and each always means the same:

- **The face says what Mini is doing.** Two open eyes: nothing going. At work: the same two eyes, and the petals turn behind them where the icon may move, paler than the face on macOS (three dots at first, turned down on December 24). Closed eyes, with the whole
  mark at half strength: background work is paused.
- **The corner says that something needs the person.** A dot, and a larger one when a request is high risk, as before.

So a paused Mini with a request waiting is a pale flower with a dot at full strength.

Rules:

- **Still pictures**, unless the lab `labs.unfold` is on (D135): then the icon moves from one of them to the next and rests there
  (`docs/design/menubar-motion.md`).
- **No flicker.** Work has to last 0.7 seconds before the icon says so, and the icon stays at work for 1.5 seconds after it
  (`createSteady`, `ui/shell/src/state/glanceWire.ts`).
- **What counts as work** (`atWork`, `glanceModel.ts`): runs that go on by themselves, the answer being written in the menu bar, and
  activities that progress. Not a run that waits for the person (that is the dot), nor a timer, music, a recording or a call.
- **It never says what.** The model carries one flag, `busy`, in every audience. The tooltip stays the word Mini.
- **Do Not Disturb** quiets the dot and the turning petals. A pause still shows: it is something the person chose.
- **Locked**, the icon does not say that Mini is paused, as its menu does not.
- On a Mac the picture is a template, so the menu bar colours it. On Windows and Linux the coloured icon gets the same faces.

The pictures are drawn by `tray_rgba_showing` in `crates/mini-desktop/src/icon.rs`. To see them all:
`MINI_TRAY_LOOKS=/tmp cargo test -p mini-desktop --lib tray_looks -- --ignored` writes `/tmp/tray-looks.ppm`.
