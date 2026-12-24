// "Go back" in the header's More, and "Go back in this chat…" in the command bar: the list to pick from, a panel under the
// header. Newest first: each of the person's messages with what its reply changed, and the points they saved with "Save this
// point". Picking one opens the one window that says what would change and asks (GoBack.tsx); nothing changes here. The last
// going back can be undone here too, until a message is sent.
import { Button, Icon, IconButton, LinkButton, Pill, useListMotion } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { checkpointPicker, defaultMarkLabel, MARK_LABEL_MAX, type PickerTurn } from "../core/checkpoints";
import type { ChatMark, Conversation } from "../core/types";
import type { Controller } from "./controller";
import { shownMasked } from "./numbersShown";
import { undoneLine } from "./Replay";
import { undoState } from "./replayModel";
import type { UiState } from "./uiState";

const clip = (t: string, n: number) => {
  const one = t.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one;
};
/** At most this many names are shown on a row; the rest are counted. */
const NAMED = 3;
/** Rows shown before "Show earlier messages". */
const SHOWN = 8;
const WAIT = "Wait for the agent to finish first.";

/** "Changed q3.csv, budgets.md and 2 more", or that nothing outside the chat changed. */
export function turnFilesLine(t: Pick<PickerTurn, "files" | "apps" | "ran" | "untracked">): string {
  const all = [...t.files, ...t.apps.map((a) => `something in ${a}`)];
  const changed = all.length ? `Changed ${all.slice(0, NAMED).join(", ")}${all.length > NAMED ? ` and ${all.length - NAMED} more` : ""}` : "";
  const base = t.ran ? (changed ? `${changed}. Ran a command` : "Ran a command") : changed || (t.untracked ? "" : "Changed nothing outside the chat");
  return t.untracked ? `${base ? `${base}. ` : ""}Some files it changed have no copy any more, so they stay` : base;
}

export interface CheckpointPickerProps {
  c: Controller;
  s: UiState;
  conv: Conversation;
  /** A run is going or waiting: nothing can go back or be saved. */
  locked: boolean;
  onClose: () => void;
}

/** The list: the person's messages, their saved points, "Save this point", and Undo for the last going back. */
export function CheckpointPicker({ c, s, conv, locked, onClose }: CheckpointPickerProps) {
  const picker = useMemo(() => checkpointPicker(conv, s.runs), [conv, s.runs]);
  const [all, setAll] = useState(false);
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
  useEffect(() => { if (naming) input.current?.focus(); }, [naming]);
  const undo = undoState(s);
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
      setNote(r.renamed ? `This point is now called “${r.mark.label}”.` : `Saved “${r.mark.label}”. Go back to it from this list.`);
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
        setNote(ok ? `Removed “${m.label}” from the list. Nothing else changed.` : "That point could not be removed.");
      }
    }
  };
  const undoIt = async () => {
    if (busy) return;
    setBusy(true);
    const r = await c.undoGoBack().catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
    setBusy(false);
    setNote(undoneLine(r));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || composingName.current) return;
    e.preventDefault();
    e.stopPropagation();
    if (naming) {
      if (!addFlight.current) dismissNaming();
    } else close();
  };

  const close = () => { active.current = undefined; setNaming(false); onClose(); };

  const ask = (itemId: string, label?: string) => { setNote(""); c.askGoBack(itemId, label); };
  const back = (itemId: string, title: string, label?: string) => (
    <Button size="sm" kind="ghost" icon="history" disabled={locked || busy} title={locked ? WAIT : title} label={label ? `Go back to “${label}”` : undefined}
      onClick={() => ask(itemId, label)}>{label ? "Go back" : "Go back to before this"}</Button>
  );
  const markRow = (m: ChatMark, next: string | undefined) => (
    <li key={m.id} data-flip-key={m.id} class="ag-cp-mark">
      <Icon name="flag" size={14} />
      <span class="ag-cp-label" title={m.label}>{m.label}</span>
      {next ? back(next, "See what would change first", m.label) : <Pill kind="agent">You're here</Pill>}
      <IconButton icon="x" size={14} label={`Remove the saved point “${m.label}”`} disabled={locked || busy} onClick={() => void forget(m)} />
    </li>
  );
  const newest = [...picker.turns].reverse();
  const rows = all ? newest : newest.slice(0, SHOWN);

  // A saved point is seen to arrive or go. The messages hold them, so only they are followed.
  const turns = useRef<HTMLOListElement>(null);
  useListMotion(turns, [...picker.before, ...picker.turns.flatMap((t) => t.marks)].map((m) => m.id));

  return (
    <section ref={pickerRoot} class="ag-cp" aria-label="Go back in this chat" onKeyDown={onKeyDown}>
      <div class="ag-cp-head">
        <b>Go back</b>
        <span class="muted">You see what would change first</span>
        <span style={{ flex: 1 }} />
        {!naming && (
          <Button class="ag-cp-name-trigger" size="sm" kind="ghost" icon="flag" disabled={locked || busy || !conv.items.length}
            title={locked ? WAIT : !conv.items.length ? "Send a first message, then save the point." : "Name where the chat is now, so you can find it here later"}
            onClick={() => { setNote(""); setNaming(true); }}>Save this point</Button>
        )}
        <Button size="sm" kind="ghost" onClick={close} title="Close (Escape)">Close</Button>
      </div>
      {naming && (
        <form ref={namingForm} class="ag-cp-name" aria-label="Save this point" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <input ref={input} class="inp" type="text" aria-label="Name for this point" maxLength={MARK_LABEL_MAX} placeholder={defaultMarkLabel(conv)}
            value={name} disabled={busy && !adding} readOnly={adding} onInput={(e) => { if (!addFlight.current) setName(e.currentTarget.value); }}
            onCompositionStart={() => { if (namingOpen.current && !addFlight.current) composingName.current = true; }}
            onCompositionEnd={(e) => { if (namingOpen.current && !addFlight.current) { setName(e.currentTarget.value); composingName.current = false; } }} />
          <Button size="sm" kind="primary" type="submit" disabled={(busy && !adding) || locked} busy={adding}>{adding ? "Saving…" : "Save"}</Button>
          <Button size="sm" kind="ghost" disabled={busy} onClick={() => dismissNaming(true)}>Cancel</Button>
        </form>
      )}
      {undo?.kind === "ready" && (
        <div class="ag-cp-undo" role="status">
          <Icon name="history" size={14} />
          <span class="ag-cp-undo-text">{undo.u.text ? `You went back to before “${shownMasked(undo.u.text)}”.` : "You went back."} You can undo this until you send a message.</span>
          <Button size="sm" kind="ghost" disabled={busy} onClick={() => void undoIt()}>Undo</Button>
        </div>
      )}
      {note && <div class="ag-cp-note" role="status">{shownMasked(note)}</div>}
      {!total ? <div class="muted">Send a message first. Then you can come back to it here.</div> : (
        <ol ref={turns} class="ag-cp-turns" aria-label="Your messages, newest first">
          {rows.map((t) => (
            <li key={t.itemId} class="ag-cp-turn">
              {t.marks.length > 0 && <ul class="ag-cp-marks" aria-label="Points you saved after this message">{[...t.marks].reverse().map((m) => markRow(m, t.rewindItemId))}</ul>}
              <div class="ag-cp-row">
                <span class="ag-cp-label" title={t.text}>{shownMasked(clip(t.text, 80)) || "A message with no words"}</span>
                {back(t.itemId, "See what would change first")}
              </div>
              <div class="ag-cp-files muted">{shownMasked(turnFilesLine(t))}</div>
            </li>
          ))}
          {rows.length === total && [...picker.before].reverse().map((m) => markRow(m, picker.firstItemId))}
        </ol>
      )}
      {rows.length < total && <LinkButton onClick={() => setAll(true)}>{`Show earlier messages (${total - rows.length})`}</LinkButton>}
      {locked && <div class="muted">{WAIT}</div>}
    </section>
  );
}
