// The keyboard drawn on Settings › Shortcuts: its keys, and what each one does with the modifiers that are held. Pure.
import { canonical, formatChord, parseChord, reservedChords, type Os } from "../../state/shortcutsModel";

export type HeldMod = "Mod" | "Ctrl" | "Alt" | "Shift";
/** The modifiers a chord can be read with, in the order the platform writes them. Off a Mac Ctrl is `Mod`. */
export const heldMods = (os: Os): HeldMod[] => (os === "mac" ? ["Ctrl", "Alt", "Shift", "Mod"] : ["Mod", "Alt", "Shift"]);

/** A key of the drawing: `w` is its width in half keys (a letter is 2). Without a `key` it is a cap nobody can set (Shift, Caps Lock). */
export interface Cap { key?: string; w: number; label?: string; mod?: HeldMod }
const cap = (key: string, w = 2): Cap => ({ key, w });
const still = (label: string, w: number, mod?: HeldMod): Cap => ({ label, w, ...(mod ? { mod } : {}) });
const letters = (s: string): Cap[] => [...s].map((c) => cap(c));

/** Every row is 30 half keys wide, so the rows line up at any size. */
export function keyboardRows(os: Os): Cap[][] {
  const mac = os === "mac", sys = mac ? "" : os === "windows" ? "Win" : "Super";
  return [
    [still("Esc", 3), ...Array.from({ length: 12 }, (_, i) => cap(`F${i + 1}`)), cap("Delete", 3)],
    [...letters("`1234567890-="), cap("Backspace", 4)],
    [still(mac ? "⇥" : "Tab", 3), ...letters("QWERTYUIOP[]"), cap("\\", 3)],
    [still(mac ? "⇪" : "Caps", 4), ...letters("ASDFGHJKL;'"), cap("Enter", 4)],
    [still(mac ? "⇧" : "Shift", 5, "Shift"), ...letters("ZXCVBNM,./"), still(mac ? "⇧" : "Shift", 5, "Shift")],
    mac
      ? [still("⌃", 3, "Ctrl"), still("⌥", 3, "Alt"), still("⌘", 3, "Mod"), cap("Space", 10), still("⌘", 3, "Mod"), cap("ArrowLeft"), cap("ArrowUp"), cap("ArrowDown"), cap("ArrowRight")]
      : [still("Ctrl", 3, "Mod"), still(sys, 3), still("Alt", 3, "Alt"), cap("Space", 10), still("Alt", 3, "Alt"), cap("ArrowLeft"), cap("ArrowUp"), cap("ArrowDown"), cap("ArrowRight")],
  ];
}

/** `used`: something runs on it. `kept`: the system or every text field has it. `free`: nothing yet. `typing`: with nothing held the key only types. */
export type CapState = "used" | "kept" | "free" | "typing";
export interface CapUse { state: CapState; chord: string; /** What runs, by name; for a kept key, whose it is. */ does: string[] }

/**
 * What each key does with `held` down. `uses`: the actions on a chord, by name, those of the list that is shown. `mini`: while one app is
 * shown, Mini's own action on a chord, which that app cannot have.
 */
export function readKeyboard(os: Os, held: ReadonlySet<HeldMod>, uses: (chord: string) => string[], mini?: (chord: string) => string | undefined): Map<string, CapUse> {
  const mods = heldMods(os).filter((m) => held.has(m));
  const kept = new Map(reservedChords(os).filter((r) => r.owner === "macOS" || r.owner === "Windows" || r.owner === "your desktop" || r.owner.startsWith("Copy")).map((r) => [r.chord, r]));
  const out = new Map<string, CapUse>();
  for (const c of keyboardRows(os).flat()) {
    if (!c.key) continue;
    const chord = canonical([...mods, c.key].join("+"), os)!;
    const does = uses(chord), own = does.length ? undefined : mini?.(chord), r = kept.get(chord);
    const types = !mods.some((m) => m !== "Shift") && !/^F\d+$/.test(c.key);
    out.set(c.key, does.length ? { state: "used", chord, does } : own ? { state: "kept", chord, does: [`Mini, for ${own}`] } : r ? { state: "kept", chord, does: [r.owner] } : { state: types ? "typing" : "free", chord, does: [] });
  }
  return out;
}

/** The line under the keyboard: "With ⇧⌘ held, 14 keys are in use and 31 are free." */
export function keyboardLine(os: Os, held: ReadonlySet<HeldMod>, keys: ReadonlyMap<string, CapUse>): string {
  const n = (s: CapState) => [...keys.values()].filter((k) => k.state === s).length;
  const used = n("used"), free = n("free");
  const mods = heldMods(os).filter((m) => held.has(m));
  const name = formatChord([...mods, "A"].join("+"), os).replace(/\+?A$/, "");
  const count = `${used} ${used === 1 ? "key is" : "keys are"} in use`;
  if (!mods.length || (mods.length === 1 && mods[0] === "Shift")) return `${mods.length ? `With ${name} held` : "On their own"}, ${count}. The other letters type.`;
  return `With ${name} held, ${count} and ${free} ${free === 1 ? "is" : "are"} free.`;
}

/** The modifiers of a chord, for showing the keyboard as that chord finds it. Null for a Hyper or Super chord, which it does not draw. */
export function modsOf(chord: string, os: Os): Set<HeldMod> | null {
  const c = parseChord(canonical(chord, os) ?? chord);
  return !c || c.mods.some((m) => m === "Hyper" || m === "Super") ? null : new Set(c.mods as HeldMod[]);
}

