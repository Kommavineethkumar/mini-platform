// Labs: the words of a lab as they read on this computer. The labs themselves (state/labs.ts) are
// written with a Mac's keys, some with the other keys in brackets; here each key is named once, as this keyboard has it.
import { formatShortcut, isApplePlatform, platformKind, type PlatformKind } from "@mini/kit";

const MOD_NAME: Record<string, string> = { "⌃": "Ctrl", "⌥": "Alt", "⇧": "Shift", "⌘": "Mod" };
const ARROW: Record<string, string> = { "↑": "Up", "↓": "Down" };

/** "Command bar (⌘K)" → "Command bar (Ctrl+K)" off a Mac; "⌘⇧D (Ctrl+Shift+D)" → the one of the two this keyboard has. */
export function labWords(text: string, p: PlatformKind = platformKind()): string {
  const apple = isApplePlatform(p);
  const chord = (mods: string, key: string) => formatShortcut([...[...mods].map((m) => MOD_NAME[m] ?? m), ARROW[key] ?? key].join("+"), p);
  let out = text
    .replace(/([⌃⌥⇧⌘]+)([A-Z]) \(Ctrl\+(?:Shift\+)?\2\)/g, "$1$2")
    .replace(/([⌃⌥⇧⌘]+)([A-Z]), Ctrl\+(?:Shift\+)?\2 elsewhere/g, "$1$2")
    .replace("Control-Tab (Ctrl+Tab off a Mac)", apple ? "Control-Tab" : "Ctrl+Tab")
    .replace("⌃⌥⇧⌘ held", apple ? "⌃⌥⇧⌘ held" : `Ctrl+Alt+Shift+${p === "windows" ? "Win" : "Super"} held`)
    .replace(/([⌃⌥⇧⌘]+)([A-Z↑↓])/g, (_m, mods: string, key: string) => chord(mods, key))
    .replace(/⌘ click \(Ctrl click\)/g, apple ? "⌘ click" : "Ctrl click")
    .replace(/Option \(Alt\)/g, apple ? "Option" : "Alt");
  if (!apple) out = out.replace(/\b([Hh]old(?:ing)?) Option\b/g, "$1 Alt").replace(/\bthis Mac\b/g, "this computer").replace(/\b([Oo])n the Mac\b/g, "$1n this computer");
  return out;
}
