// One row of the keyboard map (⌘/): what the keys do, the keys, and three things to do about them: run it, change its keys, put its
// own keys back. The keys are recorded where they stand, with the clash said at once (pages/commands/KeyPick.tsx).
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Icon, IconButton, Kbd, formatShortcut } from "@mini/kit";
import { shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { bindings, canonical, chordKeys, defaultKeyOf, spokenChord } from "../../state/shortcutsModel";
import type { SheetRow } from "../../state/shortcutsSheetModel";
import { KeyPick, type WantedKey } from "../../pages/commands/KeyPick";
import "./keyMap.css";

/** A chord drawn as the keys to press, as this system names them. The plus signs are for whoever copies or reads it as text. */
export const keyCap = (chord: string): ComponentChildren => (
  <span role="img" class="km-keys" aria-label={spokenChord(chord, shortcutOs)}>
    {chordKeys(chord, shortcutOs).flatMap((k, i) => [...(i ? [<span key={`p${i}`} class="km-plus">{joint(chord)}</span>] : []), <Kbd key={i} silent>{k}</Kbd>])}
  </span>
);
/** What stands between two keys where the chord is written out. */
const joint = (chord: string): string => (shortcutOs !== "mac" ? "+" : chord.startsWith("Hyper+") ? " " : "");

function keysOf(r: SheetRow): ComponentChildren {
  if (r.noKey) return <span class="muted km-words">No key</span>;
  if (r.chords.length) return r.chords.map((c, i) => <>{i > 0 && <span class="muted" aria-hidden="true"> · </span>}{keyCap(c)}</>);
  const k = r.keys;
  if (Array.isArray(k)) return k.map((p) => <Kbd>{p}</Kbd>);
  if (k && typeof k === "object") return canonical(k.sc, shortcutOs) ? keyCap(k.sc) : <Kbd>{formatShortcut(k.sc)}</Kbd>;
  return <span class="muted km-words">{k}</span>;
}

/** The key an action comes with, when another one has it now: putting it back has to be settled first. */
export function backTaken(cmd: string): string | null {
  const def = canonical(defaultKeyOf(cmd, "key", shortcutOs) ?? "", shortcutOs);
  return def && bindings(shortcutPrefs.peek().overrides, { os: shortcutOs, hyper: false }).some((b) => b.chord === def && b.cmd !== cmd) ? def : null;
}

export function KeyRow({ r, top, here, fixed, onRun, onKey, onBack }: {
  r: SheetRow;
  /** Return in the field runs this one. */
  top: boolean;
  /** What the app in front does with these keys instead. */
  here?: string;
  /** Its keys stay as they are. */
  fixed: boolean;
  onRun?: () => void;
  onKey?: (k: WantedKey) => void;
  /** Puts its own keys back; there only when they were changed. */
  onBack?: () => void;
}) {
  const [recording, setRecording] = useState<true | string | null>(null);
  const change = r.chords.length ? `Change the keys of ${r.name}` : `Give ${r.name} a key`;
  const back = () => { const taken = r.cmd ? backTaken(r.cmd) : null; if (taken) setRecording(taken); else onBack?.(); };
  const own = r.chords.find((c) => !c.startsWith("Hyper+")) ?? null;
  return (
    <div class="km-row" data-top={top ? "" : undefined} data-recording={recording ? "" : undefined} data-cmd={r.cmd}>
      <dt>{onRun ? <button type="button" class="km-run" title={`Run ${r.name}`} onClick={onRun}>{r.name}</button> : r.name}{here && <span class="km-here"><Icon name="warn" size={11} /> Here it does “{here}”</span>}</dt>
      {recording && r.cmd ? (
        <dd class="km-rec"><KeyPick cmd={r.cmd} title={r.name} chord={own} start={recording} onPick={(k) => onKey?.(k)} onEnd={() => setRecording(null)} /></dd>
      ) : <dd class="k">{keysOf(r)}</dd>}
      <dd class="km-acts">
        {!recording && r.cmd && !fixed && onKey && <>
          {onBack && <IconButton size={14} icon="undo" label={`Put back the keys of ${r.name}`} onClick={back} />}
          <IconButton size={14} icon="keyboard" label={change} onClick={() => setRecording(true)} />
        </>}
      </dd>
    </div>
  );
}
