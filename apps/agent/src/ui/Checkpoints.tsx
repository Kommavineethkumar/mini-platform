// AGT-22 Checkpoint and rewind (on): the open chat's checkpoint picker, a panel under the header (the header's flag
// button, or "Rewind to a turn…" in the palette). It lists the chat's turns, each with the files its runs wrote, and the
// checkpoints the person named with "Add a checkpoint". "Rewind to here" on a turn (or on a checkpoint in it) keeps that
// turn and marks the later ones "Later"; the preview below the list is Replay's own check (ui/Replay.tsx `ReplayPanel`,
// files only): which files go back, which were changed since and stay, what was done outside Mini and stays done, with a
// box per file to keep it as it is now. Confirming sets the later turns aside as a kept branch and puts the files back
// through the checked restore of core/rewind-files.ts. "Undo rewind" (here and in the toast) takes the last rewind back
// until a message is sent. Only files the runs wrote are ever touched; nothing here gives the agent anything new.
import { Button, Icon, IconButton, Pill } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { checkpointPicker, defaultMarkLabel, MARK_LABEL_MAX, type PickerTurn } from "../core/checkpoints";
import type { ChatMark, Conversation } from "../core/types";
import type { Controller } from "./controller";
import { ReplayPanel, undoneLine } from "./Replay";
import { undoOffered, undoState, type RewindOutcome } from "./replayModel";
import type { UiState } from "./uiState";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (t: string, n: number) => {
  const one = t.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one;
};
/** At most this many file names are shown on a turn; the rest are counted. */
const FILES_NAMED = 3;
const WAIT = "Wait for the run to finish first.";

/** "Changed q3.csv, budgets.md and 2 more", or that the turn changed no kept files. */
export function turnFilesLine(t: Pick<PickerTurn, "files" | "untracked">): string {
  const named = t.files.slice(0, FILES_NAMED).join(", ");
  const more = t.files.length > FILES_NAMED ? ` and ${plural(t.files.length - FILES_NAMED, "more file")}` : "";
  const base = t.files.length ? `Changed ${named}${more}` : "No file changes kept";
  return t.untracked ? `${base}; some of its changes have no kept copy and stay as they are` : base;
}

/** What a rewind from the picker did, in one line: the files put back, kept, or left alone because they changed since. */
export function rewoundLine(r: Extract<RewindOutcome, { ok: true }>): string {
  const f = r.files;
  const back = f.restored + f.deleted;
  const parts = [back ? `Rewound; put back ${plural(back, "file")}.` : "Rewound; no file needed putting back."];
  const changed = f.conflicts.filter((x) => x.reason === "modified_since_run").map((x) => x.path);
  if (changed.length) parts.push(`${changed.join(", ")} ${changed.length === 1 ? "was" : "were"} changed since and left as ${changed.length === 1 ? "it is" : "they are"}.`);
  if (r.kept.length) parts.push(`Kept as you chose: ${r.kept.join(", ")}.`);
  if (f.errors.length) parts.push(f.errors.join(" "));
  return parts.join(" ");
}

/** The header's control: shows and hides the picker. */
export function CheckpointsControl({ open, onToggle, color }: { open: boolean; onToggle: () => void; color?: string | undefined }) {
  return <IconButton icon="flag" label={open ? "Hide checkpoints" : "Checkpoints: rewind to a turn, or add a checkpoint"} active={open} pressed={open} color={color} onClick={onToggle} />;
}

type Target = { itemId: string; kept: number; key: string; mark?: ChatMark };

function markStillPresent(target: Target, conv: Conversation | undefined): boolean {
  const expected = target.mark;
  return !expected || (!!conv && !!conv.marks?.some(m => m.id === expected.id && m.label === expected.label &&
    m.afterItemId === expected.afterItemId && m.at === expected.at) && conv.items.some(it => it.id === expected.afterItemId));
}

export interface CheckpointPickerProps {
  c: Controller;
  s: UiState;
  conv: Conversation;
  /** A run is going or waiting: nothing can be rewound or added. */
  locked: boolean;
  onClose: () => void;
}

/** The picker: the turns, the named checkpoints, "Add a checkpoint", the preview of a rewind and "Undo rewind". */
export function CheckpointPicker({ c, s, conv, locked, onClose }: CheckpointPickerProps) {
  const picker = useMemo(() => checkpointPicker(conv, s.runs), [conv, s.runs]);
  const [selected, setPick] = useState<Target | null>(null);
  const pick = selected && markStillPresent(selected, conv) ? selected : null;
  const shown = useRef<Target | null>(null);
  const [naming, paintNaming] = useState(false);
  const namingOpen = useRef(false);
  const composingName = useRef(false);
  const addFlight = useRef(false);
  const setNaming = (next: boolean) => {
    namingOpen.current = next;
    composingName.current = false;
    paintNaming(next);
  };
  useLayoutEffect(() => () => { namingOpen.current = false; composingName.current = false; }, [c, conv.id]);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [otherBusy, setBusy] = useState(false);
  const scope = useMemo(() => ({}), [c, conv.id]);
  const active = useRef<object>();
  const forgetFlight = useRef<object>();
  const [forgetting, setForgetting] = useState<object>();
  useLayoutEffect(() => {
    active.current = scope;
    return () => { active.current = undefined; };
  }, [scope]);
  const busy = otherBusy || forgetting === scope;
  const adding = busy && addFlight.current;
  const input = useRef<HTMLInputElement>(null);
  const pickerRoot = useRef<HTMLElement>(null);
  const namingForm = useRef<HTMLFormElement>(null);
  const returnNameFocus = useRef<{ from: Element; scope: object }>();
  const dismissNaming = (clearName = false) => {
    const form = namingForm.current;
    const from = form?.ownerDocument.activeElement;
    returnNameFocus.current = from && form?.contains(from) ? { from, scope } : undefined;
    setNaming(false);
    if (clearName) setName("");
  };
  useLayoutEffect(() => {
    if (naming) return;
    const request = returnNameFocus.current;
    returnNameFocus.current = undefined;
    if (!request || request.scope !== scope || active.current !== scope || c.state.conv?.id !== conv.id) return;
    const doc = request.from.ownerDocument;
    if (doc.activeElement === request.from || (!request.from.isConnected && doc.activeElement === doc.body)) {
      pickerRoot.current?.querySelector<HTMLButtonElement>("button.ag-cp-name-trigger:not(:disabled)")?.focus();
    }
  }, [naming, scope, c, conv.id]);
  const choose = (next: Target | null) => { shown.current = next; setPick(next); };
  useLayoutEffect(() => {
    if (selected && (!pick || locked || !conv.items.some(it => it.id === selected.itemId))) choose(null);
  }, [conv, locked, selected, pick]);
  useEffect(() => { if (naming) input.current?.focus(); }, [naming]);
  // Undo here for the picker's own rewinds, and for Replay's while that lab is on.
  const undo = undoOffered(s, typeof c.replayEnabled === "function" && c.replayEnabled()) ? undoState(s) : undefined;
  const total = picker.turns.length;

  const add = async () => {
    if (!namingOpen.current || composingName.current || addFlight.current || busy || locked || c.state.conv?.id !== conv.id) return;
    addFlight.current = true;
    setBusy(true);
    const r = await c.addCheckpoint(input.current?.value ?? name).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
    addFlight.current = false;
    setBusy(false);
    if (!namingOpen.current || active.current !== scope || c.state.conv?.id !== conv.id) return;
    if (r.ok) {
      dismissNaming(true);
      setNote(`Checkpoint “${r.mark.label}” ${r.renamed ? "renamed" : "added"}. It shows in the list below.`);
    } else setNote(r.error);
  };
  const forget = async (m: ChatMark) => {
    const current = () => active.current === scope && c.state.conv?.id === conv.id;
    if (!current() || busy || locked || forgetFlight.current === scope ||
      !c.state.conv?.marks?.some(mark => mark.id === m.id && mark.label === m.label && mark.afterItemId === m.afterItemId)) return;
    forgetFlight.current = scope;
    setForgetting(scope);
    const ok = await c.forgetCheckpoint(m.id).catch(() => false);
    if (forgetFlight.current === scope) {
      forgetFlight.current = undefined;
      if (current()) {
        setForgetting(undefined);
        setNote(ok ? `Checkpoint “${m.label}” forgotten. No file or turn changed.` : "That checkpoint could not be forgotten.");
      }
    }
  };
  const undoIt = async () => {
    if (busy) return;
    setBusy(true);
    const r = await c.undoRewind().catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
    setBusy(false);
    setNote(undoneLine(r));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || composingName.current) return;
    e.preventDefault();
    e.stopPropagation();
    if (naming) {
      if (!addFlight.current) dismissNaming();
    } else if (pick) choose(null);
    else close();
  };

  const close = () => {
    if (addFlight.current) return;
    active.current = undefined;
    setNaming(false);
    onClose();
  };

  /** The button or mark at the end of a row: Rewind to here, "Later" for a turn a pick sets aside, "Now" at the newest. */
  const end = (t: PickerTurn, target: Omit<Target, "key" | "itemId">, key: string) => {
    if (!t.rewindItemId) return <Pill kind="agent">{key.startsWith("turn") ? "Now" : "You're here"}</Pill>;
    if (pick && t.turn > pick.kept) return <Pill kind="neutral">Later</Pill>;
    const on = pick?.key === key;
    const itemId = t.rewindItemId;
    return (
      <Button size="sm" kind={on ? "primary" : "ghost"} icon="history" disabled={locked || busy} pressed={on}
        title={locked ? WAIT : `Keep turn ${t.turn} and set the later turns aside, putting back the files they changed. You see what changes first.`}
        onClick={() => choose(on ? null : { itemId, key, ...target })}>Rewind to here</Button>
    );
  };
  const markRow = (t: PickerTurn | undefined, m: ChatMark) => (
    <li key={m.id} class="ag-cp-mark" data-later={pick && t && t.turn > pick.kept ? "" : undefined}>
      <Icon name="flag" size={12} />
      <span class="ag-cp-label" title={m.label}>Checkpoint: {m.label}</span>
      {t ? end(t, { kept: t.turn, mark: { ...m } }, `mark:${m.id}`) : picker.firstItemId && (
        pick ? <Pill kind="neutral">Later</Pill> : (
          <Button size="sm" kind="ghost" icon="history" disabled={locked || busy} title={locked ? WAIT : "Set every turn aside, putting back the files they changed. You see what changes first."}
            onClick={() => choose({ itemId: picker.firstItemId ?? "", key: `mark:${m.id}`, kept: 0, mark: { ...m } })}>Rewind to here</Button>
        )
      )}
      <IconButton icon="x" size={12} label={`Forget the checkpoint “${m.label}”`} disabled={locked || busy} onClick={() => void forget(m)} />
    </li>
  );

  return (
    <section ref={pickerRoot} class="ag-cp" aria-label="Checkpoints and rewind" onKeyDown={onKeyDown}>
      <div class="ag-cp-head">
        <b>Rewind</b>
        <span class="muted">Pick a turn to go back to</span>
        <span style={{ flex: 1 }} />
        {!naming && (
          <Button class="ag-cp-name-trigger" size="sm" kind="ghost" icon="flag" disabled={locked || busy || !conv.items.length}
            title={locked ? WAIT : !conv.items.length ? "Send a first message, then add a checkpoint." : "Name the point this chat is at now, so you can rewind to it later"}
            onClick={() => { setNote(""); setNaming(true); }}>Add a checkpoint</Button>
        )}
        <button type="button" class="btn ghost sm" aria-disabled={adding || undefined} onClick={close}
          title={adding ? "Wait for Mini to confirm this checkpoint." : "Close (Escape); nothing was changed"}>Close</button>
      </div>
      {naming && (
        <form ref={namingForm} class="ag-cp-name" aria-label="Add a checkpoint" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <input ref={input} class="inp" type="text" aria-label="Checkpoint name" maxLength={MARK_LABEL_MAX} placeholder={defaultMarkLabel(conv)}
            value={name} disabled={busy && !adding} readOnly={adding} onInput={(e) => { if (!addFlight.current) setName(e.currentTarget.value); }}
            onCompositionStart={() => { if (namingOpen.current && !addFlight.current) composingName.current = true; }}
            onCompositionEnd={(e) => { if (namingOpen.current && !addFlight.current) { setName(e.currentTarget.value); composingName.current = false; } }} />
          <Button size="sm" kind="primary" type="submit" disabled={(busy && !adding) || locked} busy={adding}>{adding ? "Adding…" : "Add"}</Button>
          <Button size="sm" kind="ghost" disabled={busy} onClick={() => dismissNaming(true)}>Cancel</Button>
        </form>
      )}
      {undo?.kind === "ready" && (
        <div class="ag-cp-undo" role="status">
          <Icon name="history" size={13} />
          <span class="ag-cp-undo-text">{undo.u.text ? `Rewound to before “${undo.u.text}”.` : "Rewound."} The rewind can be taken back until you send a message.</span>
          <Button size="sm" kind="ghost" disabled={busy} onClick={() => void undoIt()}>Undo rewind</Button>
        </div>
      )}
      {note && <div class="ag-cp-note" role="status">{note}</div>}
      {!total ? <div class="muted">No turns yet: send a message first.</div> : (
        <ol class="ag-cp-turns" aria-label="Turns of this chat">
          {picker.before.map((m) => markRow(undefined, m))}
          {picker.turns.map((t) => (
            <li key={t.itemId} class="ag-cp-turn" data-later={pick && t.turn > pick.kept ? "" : undefined} data-picked={pick?.kept === t.turn ? "" : undefined}>
              <div class="ag-cp-row">
                <span class="ag-cp-n">Turn {t.turn}</span>
                <span class="ag-cp-label" title={t.text}>{clip(t.text, 80)}</span>
                {end(t, { kept: t.turn }, `turn:${t.itemId}`)}
              </div>
              <div class="ag-cp-files muted">{turnFilesLine(t)}</div>
              {t.marks.length > 0 && <ul class="ag-cp-marks" aria-label={`Checkpoints in turn ${t.turn}`}>{t.marks.map((m) => markRow(t, m))}</ul>}
            </li>
          ))}
        </ol>
      )}
      {pick && (
        <ReplayPanel key={pick.key} c={c} itemId={pick.itemId} locked={locked} current={() => shown.current === pick &&
          (!pick.mark || (active.current === scope && c.state.conv?.id === conv.id && markStillPresent(pick, c.state.conv)))}
          turn={{ kept: pick.kept, ...(pick.mark ? { label: pick.mark.label } : {}) }}
          onDone={(r) => {
            choose(null);
            if (r?.ok) setNote(rewoundLine(r));
          }} />
      )}
      {locked && <div class="muted">{WAIT}</div>}
    </section>
  );
}
