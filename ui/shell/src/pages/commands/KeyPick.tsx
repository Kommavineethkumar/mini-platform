// The keyboard shortcut of one command, recorded where the command is made. A clash is said at once, with what has the key now, and
// settled here: take it over, or press another. The rules are those of Settings › Shortcuts (state/shortcutsModel.ts).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, Kbd } from "@mini/kit";
import { labHyper } from "../../state/labs";
import { launcherApps } from "../../state/launcher";
import { launcherSettings } from "../../state/launcherSettings";
import { recordingChord, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { appEntries, bindings, buildCatalog, checkChord, chordFromEvent, chordKeys, formatChord, freeChords, isAppKey, isModifierKey, spokenChord, type CatalogEntry, type Slot } from "../../state/shortcutsModel";
import { ROW_KEY, rowEntries } from "../../frame/picker/rowKeys";
import { loadCommands } from "../../frame/commandsLoader";
import { isTab } from "../common/rowKeys";
import "../settings/shortcuts.css";
import "./keyPick.css";

/** A key to give the command when it is saved; `from`: the action that has it now and loses it. */
export interface WantedKey { chord: string | null; from?: { cmd: string; slot: Slot } }

/** What every key runs, by its plain name. */
export function useKeyNames(): (cmd: string) => string {
  const [all, setAll] = useState<CatalogEntry[]>([]);
  useEffect(() => {
    let live = true;
    void loadCommands().then((m) => {
      if (!live) return;
      const apps = launcherApps.peek().map((a) => ({ id: a.id, name: a.manifest.name })), base = buildCatalog(m.PALETTE_COMMANDS, (n) => Object.hasOwn(m.COMMANDS, n), apps);
      setAll([...appEntries(apps).map((e) => ({ ...e, title: `${e.title} in ${e.group}` })), ...rowEntries(launcherSettings.peek(), shortcutPrefs.peek().overrides, [], base, new Map()), ...base]);
    }, () => { /* the key is still told by its letters */ });
    return () => { live = false; };
  }, []);
  return (cmd) => all.find((e) => e.cmd === cmd)?.title ?? (cmd.startsWith(ROW_KEY) ? "another command" : "something else in Mini");
}

export function KeyPick({ cmd, chord, moves, start: begin, title, onPick, onEnd }: { /** Record as soon as it is drawn; a chord is tried at once, as if it was pressed. */ start?: true | string; /** What the key is for, by name: free keys with its letters are offered when one cannot be had. */ title?: string; /** Told when the recording is over, with a key or without. */ onEnd?: () => void; /** What the key is for; empty for a command not saved yet. */ cmd: string; chord: string | null; /** The key is somebody else's until the command is saved. */ moves?: WantedKey["from"]; onPick: (k: WantedKey) => void }) {
  const [on, setOn] = useState(false);
  const [said, setSaid] = useState("");
  const [taken, setTaken] = useState<{ chord: string; by: { cmd: string; slot: Slot } } | null>(null);
  const box = useRef<HTMLSpanElement>(null), take = useRef<HTMLButtonElement>(null), start = useRef<HTMLSpanElement>(null), all = useRef<HTMLDivElement>(null);
  /** The box goes because a key was pressed in it, not because the person left it. */
  const answered = useRef(false);
  const nameOf = useKeyNames();
  const opts = { os: shortcutOs, hyper: labHyper.value };
  useEffect(() => { recordingChord.value = on || !!taken; if (on) box.current?.focus(); else if (taken) take.current?.focus(); }, [on, !!taken]);
  useEffect(() => () => { recordingChord.value = false; }, []);
  const [near, setNear] = useState<string[]>([]);
  const back = () => requestAnimationFrame(() => start.current?.querySelector("button")?.focus());
  const end = (words = "") => { setOn(false); setTaken(null); setSaid(words); setNear([]); if (onEnd) onEnd(); else back(); };
  const record = () => { answered.current = false; setSaid("Press the new shortcut. Esc cancels."); setTaken(null); setNear([]); setOn(true); };
  /** Take `c`, or say who has it and offer free keys near it. */
  const tryKey = (c: string) => {
    const overrides = shortcutPrefs.peek().overrides, r = checkChord(c, cmd, "key", overrides, opts);
    if (r.kind === "ok" || r.kind === "same") { answered.current = true; onPick({ chord: r.chord }); end(); return; }
    setNear(title ? freeChords(cmd, title, c, overrides, opts) : []);
    if (r.kind === "taken" && !r.kept) { answered.current = true; setOn(false); setTaken({ chord: r.chord, by: r.by }); setSaid(`${formatChord(r.chord, shortcutOs)} is the shortcut for ${nameOf(r.by.cmd)}.`); return; }
    setTaken(null); setOn(true);
    setSaid(r.kind === "invalid" ? r.reason : r.kind === "taken" ? `${formatChord(r.chord, shortcutOs)} is ${nameOf(r.by.cmd)}${isAppKey(r.by.cmd) ? ", which cannot be changed" : ", which works inside apps too"}. Press another.`
      : `${formatChord(r.chord, shortcutOs)} belongs to ${r.owner}. ${r.note} Press another.`);
  };
  useLayoutEffect(() => { if (begin === true) record(); else if (begin) tryKey(begin); }, []);
  const press = (e: KeyboardEvent) => {
    if (isTab(e) && !e.ctrlKey && !e.metaKey && !e.altKey) return;
    e.preventDefault(); e.stopPropagation();
    if (e.repeat || isModifierKey(e)) return;
    if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { end(); return; }
    const c = chordFromEvent(e, shortcutOs, false);
    if (!c) return;
    tryKey(c);
  };
  // Somebody else may have been given the key since it was picked here.
  const clash = chord && !moves ? bindings(shortcutPrefs.value.overrides, opts).find((b) => b.chord === chord && b.cmd !== cmd) : undefined;
  return (
    <div class="cmd-key" ref={all}>
      <span class="cmd-key-line" ref={start}>
        {on ? (
          <>
            <span ref={box} class="inp sc-rec-box" tabIndex={0} role="textbox" aria-readonly="true" aria-label="Press the new shortcut" aria-describedby="cmd-key-said" onKeyDown={press}
              onBlur={(e) => { if (answered.current || all.current?.contains(e.relatedTarget as Node | null)) return; setOn(false); setNear([]); onEnd?.(); }}>Press the keys</span>
            <Button size="sm" onClick={() => end()}>Cancel</Button>
          </>
        ) : chord ? (
          <>
            <span class="sc-keys" role="img" aria-label={spokenChord(chord, shortcutOs)}>{chordKeys(chord, shortcutOs).map((k, i) => <Kbd key={i}>{k}</Kbd>)}</span>
            <Button size="sm" onClick={record}>Change</Button>
            <IconButton icon="x" label="Take the shortcut off" onClick={() => { onPick({ chord: null }); end(); }} />
          </>
        ) : <Button size="sm" icon="keyboard" onClick={record}>Record a shortcut</Button>}
      </span>
      {taken && (
        <div class="cmd-clash" role="group" aria-label="Another action has this shortcut" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(); } }}>
          <p id="cmd-key-said">{said}</p>
          <button type="button" class="btn sm" ref={take} onClick={() => { onPick({ chord: taken.chord, from: taken.by }); end(); }}>Use it here</button>
          <Button size="sm" onClick={record}>Press another</Button>
        </div>
      )}
      {near.length > 0 && (on || taken) && (
        <div class="sc-free" role="group" aria-label="Free keys you could use">
          <span class="muted">Free:</span>
          {near.map((c) => <button key={c} type="button" class="sc-free-key" aria-label={`Use ${spokenChord(c, shortcutOs)}`} onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick({ chord: c }); end(); }}>{chordKeys(c, shortcutOs).map((k, i) => <Kbd key={i} silent>{k}</Kbd>)}</button>)}
        </div>
      )}
      {!taken && (said && on ? <p class="hint" id="cmd-key-said" role="status">{said}</p>
        : moves ? <p class="hint">{nameOf(moves.cmd)} has no shortcut once you save.</p>
        : clash ? <p class="hint cmd-warn">{nameOf(clash.cmd)} has the same shortcut. Record another.</p> : null)}
    </div>
  );
}
