// The keyboard shortcut of one command, recorded where the command is made. A clash is said at once, with what has the key now, and
// settled here: take it over, or press another. The rules are those of Settings › Shortcuts (state/shortcutsModel.ts).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, Kbd } from "@mini/kit";
import { labHyper } from "../../state/labs";
import { launcherApps } from "../../state/launcher";
import { launcherSettings } from "../../state/launcherSettings";
import { recordingChord, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { bindings, buildCatalog, checkChord, chordFromEvent, chordKeys, formatChord, isModifierKey, spokenChord, type CatalogEntry, type Slot } from "../../state/shortcutsModel";
import { ROW_KEY, rowEntries } from "../../frame/picker/rowKeys";
import { loadCommands } from "../../frame/commandsLoader";
import { isTab } from "../common/rowKeys";
import "../settings/shortcuts.css";

/** A key to give the command when it is saved; `from`: the action that has it now and loses it. */
export interface WantedKey { chord: string | null; from?: { cmd: string; slot: Slot } }

/** What every key runs, by its plain name. */
function useKeyNames(): (cmd: string) => string {
  const [all, setAll] = useState<CatalogEntry[]>([]);
  useEffect(() => {
    let live = true;
    void loadCommands().then((m) => {
      if (!live) return;
      const base = buildCatalog(m.PALETTE_COMMANDS, (n) => Object.hasOwn(m.COMMANDS, n), launcherApps.peek().map((a) => ({ id: a.id, name: a.manifest.name })));
      setAll([...rowEntries(launcherSettings.peek(), shortcutPrefs.peek().overrides, [], base, new Map()), ...base]);
    }, () => { /* the key is still told by its letters */ });
    return () => { live = false; };
  }, []);
  return (cmd) => all.find((e) => e.cmd === cmd)?.title ?? (cmd.startsWith(ROW_KEY) ? "another command" : "something else in Mini");
}

export function KeyPick({ cmd, chord, moves, onPick }: { /** What the key is for; empty for a command not saved yet. */ cmd: string; chord: string | null; /** The key is somebody else's until the command is saved. */ moves?: WantedKey["from"]; onPick: (k: WantedKey) => void }) {
  const [on, setOn] = useState(false);
  const [said, setSaid] = useState("");
  const [taken, setTaken] = useState<{ chord: string; by: { cmd: string; slot: Slot } } | null>(null);
  const box = useRef<HTMLSpanElement>(null), take = useRef<HTMLButtonElement>(null), start = useRef<HTMLSpanElement>(null);
  const nameOf = useKeyNames();
  const opts = { os: shortcutOs, hyper: labHyper.value };
  useEffect(() => { recordingChord.value = on || !!taken; if (on) box.current?.focus(); else if (taken) take.current?.focus(); }, [on, !!taken]);
  useEffect(() => () => { recordingChord.value = false; }, []);
  const back = () => requestAnimationFrame(() => start.current?.querySelector("button")?.focus());
  const end = (words = "") => { setOn(false); setTaken(null); setSaid(words); back(); };
  const press = (e: KeyboardEvent) => {
    if (isTab(e) && !e.ctrlKey && !e.metaKey && !e.altKey) return;
    e.preventDefault(); e.stopPropagation();
    if (e.repeat || isModifierKey(e)) return;
    if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { end(); return; }
    const c = chordFromEvent(e, shortcutOs, false);
    if (!c) return;
    const r = checkChord(c, cmd, "key", shortcutPrefs.peek().overrides, opts);
    if (r.kind === "ok" || r.kind === "same") { onPick({ chord: r.chord }); end(); }
    else if (r.kind === "taken") { setOn(false); setTaken({ chord: r.chord, by: r.by }); setSaid(`${formatChord(r.chord, shortcutOs)} is the shortcut for ${nameOf(r.by.cmd)}.`); }
    else setSaid(r.kind === "invalid" ? r.reason : `${formatChord(r.chord, shortcutOs)} belongs to ${r.owner}. ${r.note} Press another.`);
  };
  // Somebody else may have been given the key since it was picked here.
  const clash = chord && !moves ? bindings(shortcutPrefs.value.overrides, opts).find((b) => b.chord === chord && b.cmd !== cmd) : undefined;
  return (
    <div class="cmd-key">
      <span class="cmd-key-line" ref={start}>
        {on ? (
          <>
            <span ref={box} class="inp sc-rec-box" tabIndex={0} role="textbox" aria-readonly="true" aria-label="Press the new shortcut" aria-describedby="cmd-key-said" onKeyDown={press}
              onBlur={() => { setOn(false); }}>Press the keys</span>
            <Button size="sm" onClick={() => end()}>Cancel</Button>
          </>
        ) : chord ? (
          <>
            <span class="sc-keys" role="img" aria-label={spokenChord(chord, shortcutOs)}>{chordKeys(chord, shortcutOs).map((k, i) => <Kbd key={i}>{k}</Kbd>)}</span>
            <Button size="sm" onClick={() => { setSaid("Press the new shortcut. Esc cancels."); setTaken(null); setOn(true); }}>Change</Button>
            <IconButton icon="x" label="Take the shortcut off" onClick={() => { onPick({ chord: null }); end(); }} />
          </>
        ) : <Button size="sm" icon="keyboard" onClick={() => { setSaid("Press the new shortcut. Esc cancels."); setTaken(null); setOn(true); }}>Record a shortcut</Button>}
      </span>
      {taken && (
        <div class="cmd-clash" role="group" aria-label="Another action has this shortcut" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(); } }}>
          <p id="cmd-key-said">{said}</p>
          <button type="button" class="btn sm" ref={take} onClick={() => { onPick({ chord: taken.chord, from: taken.by }); end(); }}>Use it here</button>
          <Button size="sm" onClick={() => { setTaken(null); setSaid("Press the new shortcut. Esc cancels."); setOn(true); }}>Press another</Button>
        </div>
      )}
      {!taken && (said && on ? <p class="hint" id="cmd-key-said" role="status">{said}</p>
        : moves ? <p class="hint">{nameOf(moves.cmd)} has no shortcut once you save.</p>
        : clash ? <p class="hint cmd-warn">{nameOf(clash.cmd)} has the same shortcut. Record another.</p> : null)}
    </div>
  );
}
