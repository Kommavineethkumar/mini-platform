// The keyboard on Settings › Shortcuts: hold ⌘, Shift or another modifier (or press it here) and every key shows whether something runs
// on it. A key pressed here is looked up in the list below, as with Find by key.
import { useEffect, useRef, useState } from "preact/hooks";
import { chordKeys, formatChord, spokenChord, type Os } from "../../state/shortcutsModel";
import { heldMods, keyboardLine, keyboardRows, modsOf, readKeyboard, type HeldMod } from "./keyboardModel";
import "./keyboardMap.css";

const MOD_NAME: Record<Os, Record<HeldMod, string>> = {
  mac: { Mod: "Command", Ctrl: "Control", Alt: "Option", Shift: "Shift" },
  windows: { Mod: "Ctrl", Ctrl: "Ctrl", Alt: "Alt", Shift: "Shift" },
  linux: { Mod: "Ctrl", Ctrl: "Ctrl", Alt: "Alt", Shift: "Shift" },
};
const EVENT_MOD = (e: KeyboardEvent, os: Os): Set<HeldMod> => new Set<HeldMod>([
  ...(os === "mac" ? [e.metaKey && "Mod", e.ctrlKey && "Ctrl"] : [e.ctrlKey && "Mod"]), e.altKey && "Alt", e.shiftKey && "Shift",
].filter((m): m is HeldMod => !!m));

export function KeyboardMap({ os, uses, mini, picked, quiet, onPick }: {
  os: Os;
  /** The actions on a chord, by name. */
  uses: (chord: string) => string[];
  /** While one app is shown: Mini's own action on a chord, which works in that app too. */
  mini?: (chord: string) => string | undefined;
  /** The chord the list shows now. */
  picked: string | null;
  /** A key is being recorded: the keyboard follows it, and does not take the press. */
  quiet: boolean;
  onPick: (chord: string) => void;
}) {
  const [pinned, setPinned] = useState<ReadonlySet<HeldMod>>(() => new Set(["Mod"]));
  const [down, setDown] = useState<ReadonlySet<HeldMod>>(new Set());
  const grid = useRef<HTMLDivElement>(null);
  const [stop, setStop] = useState("K");
  // The keys held on the real keyboard show at once. Only looked at: the press goes on to whatever it was for.
  useEffect(() => {
    const on = (e: KeyboardEvent) => { const now = EVENT_MOD(e, os); setDown((was) => (was.size === now.size && [...now].every((m) => was.has(m)) ? was : now)); };
    const off = () => setDown((was) => (was.size ? new Set() : was));
    window.addEventListener("keydown", on, true); window.addEventListener("keyup", on, true); window.addEventListener("blur", off);
    return () => { window.removeEventListener("keydown", on, true); window.removeEventListener("keyup", on, true); window.removeEventListener("blur", off); };
  }, [os]);
  useEffect(() => { const m = picked && modsOf(picked, os); if (m) setPinned(m); }, [picked]);

  // Shift alone is held for typing and for Tab back: it joins the ones chosen here, and does not take their place.
  const held: ReadonlySet<HeldMod> = down.size && !(down.size === 1 && down.has("Shift")) ? down : pinned;
  const keys = readKeyboard(os, held, uses, mini);
  const rows = keyboardRows(os);
  const line = keyboardLine(os, held, keys);
  const toggle = (m: HeldMod) => { const next = new Set(pinned); if (!next.delete(m)) next.add(m); setPinned(next); };

  const move = (e: KeyboardEvent) => {
    const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
    if (!step || e.metaKey || e.ctrlKey || e.altKey) return;
    const at = (e.target as HTMLElement).closest<HTMLElement>("[data-cap]");
    if (!at) return;
    e.preventDefault();
    const all = [...grid.current!.querySelectorAll<HTMLElement>("[data-cap]")], box = at.getBoundingClientRect(), mid = box.left + box.width / 2;
    const [dy, dx] = step as [number, number];
    const row = Number(at.dataset.row);
    const next = dx ? all[all.indexOf(at) + dx]
      : all.filter((b) => Number(b.dataset.row) === row + dy).sort((a, b) => { const x = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - mid); }; return x(a) - x(b); })[0];
    if (next) { setStop(next.dataset.cap!); next.focus(); }
  };

  return (
    <div class="kbm" data-setting="keyboard-map">
      <div class="kbm-top">
        <div class="kbm-mods" role="group" aria-label="Held with the key">
          {heldMods(os).map((m) => (
            <button key={m} type="button" class="kbm-mod" aria-pressed={held.has(m)} onClick={() => toggle(m)}>
              {os === "mac" && <span class="kbm-glyph" aria-hidden="true">{chordKeys(`${m}+A`, os)[0]}</span>}{MOD_NAME[os][m]}
            </button>
          ))}
        </div>
        <div class="kbm-line" role="status">{line}</div>
      </div>
      <div class="kbm-board" ref={grid} role="group" aria-label="Keyboard" onKeyDown={quiet ? undefined : move}>
        {rows.map((row, r) => row.map((c, i) => {
          const style = { gridColumn: `span ${c.w}`, gridRow: r + 1 };
          if (!c.key) return <span key={`${r}-${i}`} class="kbm-cap kbm-still" style={style} data-held={c.mod && held.has(c.mod) ? "" : undefined} aria-hidden="true">{c.label}</span>;
          const u = keys.get(c.key)!, label = chordKeys(c.key, os)[0]!, chord = formatChord(u.chord, os);
          const says = u.state === "used" ? u.does.join(", ") : u.state === "kept" ? `Kept by ${u.does[0]!.startsWith("Copy") ? "text fields" : u.does[0]}` : u.state === "free" ? "Free" : "Types";
          return (
            <button key={c.key} type="button" class="kbm-cap" data-cap={c.key} data-row={r} data-state={u.state} data-picked={picked === u.chord ? "" : undefined} style={style}
              tabIndex={stop === c.key ? 0 : -1} aria-label={`${spokenChord(u.chord, os)}. ${says}`} title={`${chord}: ${says}`}
              onFocus={() => setStop(c.key!)} onClick={() => onPick(u.chord)}>
              <span class="kbm-key">{label}</span>
              {u.state === "used" && <span class="kbm-does" aria-hidden="true">{u.does.length > 1 ? `${u.does.length} actions` : u.does[0]}</span>}
            </button>
          );
        }))}
      </div>
      <div class="kbm-legend" aria-hidden="true">
        <span data-state="used">In use</span><span data-state="free">Free</span><span data-state="kept">Kept by {mini ? "Mini, " : ""}{os === "mac" ? "macOS" : os === "windows" ? "Windows" : "your desktop"} or text fields</span>
      </div>
    </div>
  );
}
