// Replay (labs, app setting `labsReplay`): "Rewind to here" on one of the person's messages. The button opens a check of
// what the rewind takes back (the files later runs changed, the turns set aside, what stays done outside Mini) before
// anything changes; the button renders only while the lab is on. Each file it would put back has its own box, ticked:
// untick one to keep it as it is now while the turns still go back ("take back only what you dislike"). A kept file is
// not written by the rewind, nor by Undo. The checkpoint picker (AGT-22, ui/Checkpoints.tsx, on) shares the check, for
// files only, and the "Undo rewind" toast, which shows whenever the chat has a rewind to take back.
//
// Steps of the set-aside turns with no kept copy whose app named its own way back (a note made, moved to Trash) are
// listed too, each with its own ticked box and the app's own words: the ticked ones go back through their apps after the
// files, newest first, and "Undo rewind" puts them back, also after a reload. Unticked, a step stays as it is.
import { Button, Checkbox, Icon, IconButton, Pill, Popover, ToastStack } from "@mini/kit";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AppTakeBackDone, AppStop } from "../core/replay-to-step-apps";
import { stepUndoHeadline, stepUndoSub } from "../core/replay-step-undo";
import { pendingTell } from "../core/replay-tell";
import { LEASH_BEFORE, leashHeadline, leashLedgerParams, leashOpenLabel, leashSub } from "../core/replay-leash";
import { PEEK_WORDS } from "../core/replay-peek";
import type { Controller } from "./controller";
import { PathName } from "./PathName";
import { inverseLine } from "./ReplayInverse";
import { appsUndoneLine, stopLine } from "./ReplayToStep";
import { undoOffered, undoState, type ReplayPreview, type RewindOutcome, type UndoOutcome } from "./replayModel";
import type { UiState } from "./uiState";
import { shownMasked } from "./numbersShown";

const OP: Record<string, [string, "agent" | "warn" | "neutral"]> = { restore: ["Restore", "agent"], delete: ["Remove", "warn"], skip: ["Skip", "neutral"], keep: ["Keep", "neutral"] };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** At most this many outside actions are named; the rest are counted. */
const OUTSIDE_SHOWN = 6;

/** The confirm's words: what the press does to the files and to the steps their apps take back. */
export function rewindLabel(back: number, doable: number, steps: number): string {
  if (steps) return back ? `Rewind, restore ${plural(back, "file")}, take back ${plural(steps, "step")}` : `Rewind and take back ${plural(steps, "step")}`;
  return back ? `Rewind and restore ${plural(back, "file")}` : doable ? "Rewind and keep the files" : "Rewind";
}

/** The toast's line for what a rewind took back through the apps, and where that stopped. */
export function rewoundAppsLine(apps: readonly AppTakeBackDone[] | undefined, stopped: AppStop | undefined): string {
  const n = apps?.length ?? 0;
  const done = n ? `Took back ${plural(n, "step")} through ${n === 1 ? "its app" : "their apps"}. ` : "";
  return `${done}${stopped ? `${stopLine(stopped, "take-back")} ` : ""}`;
}

/**
 * What the checkpoint picker's rewind keeps (AGT-22, on, files only): turn `kept` and what came before it, by the name
 * the picker shows (`label`, a named checkpoint's, else "turn N").
 */
export interface TurnRewind {
  kept: number;
  label?: string;
}

/**
 * What rewinding to just before message `itemId` takes back, and the confirm. With `turn` it is the checkpoint picker's
 * preview: only the files are checked and put back (`Controller.previewTurnRewind`, `rewindToTurn`), whether or not the
 * Replay lab is on. `onDone` gets the outcome when the rewind went through, and nothing on Cancel.
 */
export function ReplayPanel({ c, itemId, locked, current, onDone, turn }: { c: Controller; itemId: string; locked: boolean; current: () => boolean; onDone: (r?: RewindOutcome) => void; turn?: TurnRewind }) {
  const turnOnly = !!turn;
  const target = useMemo(() => ({ c, itemId, turnOnly }), [c, itemId, turnOnly]);
  type Check = { target: typeof target; result?: ReplayPreview; retryable?: boolean };
  const [check, showCheck] = useState<Check>();
  const latestCheck = useRef<Check>();
  const setCheck = (next: Check) => { latestCheck.current = next; showCheck(next); };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const working = useRef(false);
  const keptNow = useRef(new Set<string>());
  const leftNow = useRef(new Set<string>());
  const [keep, setKeep] = useState<ReadonlySet<string>>(keptNow.current);
  const [leave, setLeave] = useState<ReadonlySet<string>>(leftNow.current);
  const choose = (choices: typeof keptNow, id: string, takeBack: boolean, render: (next: ReadonlySet<string>) => void) => {
    if (working.current) return;
    const next = new Set(choices.current);
    if (takeBack) next.delete(id); else next.add(id);
    choices.current = next;
    render(next);
  };
  const checkRewind = async () => {
    if (!current() || working.current || (latestCheck.current?.target === target && !latestCheck.current.result)) return;
    const reading = { target };
    setCheck(reading);
    const finish = (result: ReplayPreview, retryable = false) => {
      if (latestCheck.current === reading && current()) setCheck({ target, result, retryable });
    };
    try {
      const result = await (turnOnly ? c.previewTurnRewind(itemId) : c.previewRewind(itemId));
      finish(result, !!result.scope && !!result.error);
    } catch (e) {
      finish({ error: (e instanceof Error ? e.message : String(e)) || "Could not check this rewind." }, true);
    }
  };
  useLayoutEffect(() => {
    void checkRewind();
    return () => { latestCheck.current = undefined; };
  }, [target]);
  const shown = check?.target === target ? check : undefined;
  const p = shown?.result;
  // A known turn is not a successful file check. Never offer Rewind on an unreadable preview.
  const scope = p?.error ? undefined : p?.scope;
  const steps = p?.plan?.plan ?? [];
  const doable = steps.filter((s) => s.op !== "skip");
  const kept = doable.filter((s) => keep.has(s.path));
  const back = doable.length - kept.length;
  const skipped = steps.filter((s) => s.op === "skip");
  const outside = scope?.outside ?? [];
  const ready = p?.apps?.ready ?? [];
  const refused = p?.apps?.refused ?? [];
  const chosen = ready.filter((a) => !leave.has(a.id)).map((a) => a.id);
  const go = async () => {
    if (working.current || !scope || locked || !current() || shown !== latestCheck.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    const keep = doable.filter((s) => keptNow.current.has(s.path)).map((s) => s.path);
    const r = await (turn ? c.rewindToTurn(itemId, { keep }) : c.rewindToMessage(itemId, {
      keep,
      apps: ready.filter((a) => !leftNow.current.has(a.id)).map((a) => a.id),
    })).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
    if (r.ok) onDone(r);
    else { working.current = false; setBusy(false); setError(r.error); }
  };
  return (
    <div class="ag-rewind ag-replay" role="group" aria-label={turn ? `Rewind to ${turn.label ?? `turn ${turn.kept}`}` : "Rewind to here"}>
      {turn
        ? <div><b>Rewind to {turn.label ? `“${turn.label}”` : `turn ${turn.kept}`}</b> <span class="muted">{turn.kept ? `keeps turn ${turn.kept} and what came before` : "sets every turn aside"}</span></div>
        : <div><b>Rewind to here</b> <span class="muted">to just before this message</span></div>}
      {!p ? <div class="muted" role="status">Checking what this takes back…</div> : !scope ? (
        <>
          <div role="alert" style={{ color: "var(--danger-ink)" }}>{p.error ? shownMasked(p.error) : "Could not check this rewind."}</div>
          {shown?.retryable && <Button size="sm" onClick={() => {
            if (shown === latestCheck.current) void checkRewind();
          }}>Retry rewind check</Button>}
        </>
      ) : (
        <>
          <div>
            {turn
              ? `${plural(scope.laterMessages + 1, "later turn")} ${scope.laterMessages ? "are" : "is"} set aside. They stay in the chat's branches, and Undo rewind brings them back until you send a message.`
              : scope.laterMessages > 0
              ? `This message and ${plural(scope.laterMessages, "later message")} are set aside. They stay in the chat's branches, and Undo brings them back.`
              : "This message and its reply are set aside. They stay in the chat's branches, and Undo brings them back."}
          </div>
          {steps.length > 0 ? (
            <ul aria-label="Files this takes back">
              {steps.map((st) => {
                const keeping = st.op !== "skip" && keep.has(st.path);
                const [label, kind] = OP[keeping ? "keep" : st.op] ?? [st.op, "neutral"];
                // Round two hundred and thirty: a file's path and why it stays show a card or routing number masked; the
                // rewind still keeps or restores the file by its real path.
                const row = <span class="ag-replay-file"><Pill kind={kind}>{label}</Pill><PathName class="p" path={shownMasked(st.path)} /></span>;
                const reason = st.reason ? shownMasked(st.reason) : st.reason;
                if (st.op === "skip") return <li key={st.path} title={reason}>{row}{reason && <span class="muted ag-rewind-why">{reason}</span>}</li>;
                return (
                  <li key={st.path} title={keeping ? "Kept as it is now. Tick to put it back." : "Put back. Untick to keep it as it is now."}>
                    <Checkbox checked={!keeping} disabled={busy} onChange={(on) => choose(keptNow, st.path, on, setKeep)} label={row} />
                  </li>
                );
              })}
            </ul>
          ) : <div class="muted">No file changes to take back.</div>}
          {kept.length > 0 && <div class="muted" role="status">{plural(kept.length, "file")} {kept.length === 1 ? "stays" : "stay"} as {kept.length === 1 ? "it is" : "they are"} now. The turns still go back, and Undo leaves {kept.length === 1 ? "it" : "them"} alone.</div>}
          {skipped.length > 0 && (
            <div class="ag-rewind-conflict" role="alert">
              <Icon name="warn" size={13} />
              <span>{plural(skipped.length, "file")} {skipped.length === 1 ? "is" : "are"} left as {skipped.length === 1 ? "it is" : "they are"}, so no later work is lost.</span>
            </div>
          )}
          {ready.length > 0 && (
            <>
              <div>Taken back through their apps, newest first. Untick a step to leave it as it is.</div>
              <ul aria-label="Steps their apps take back" style={{ listStyle: "none", paddingLeft: 0, margin: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
                {ready.map((a) => (
                  <li key={a.id}>
                    <Checkbox checked={!leave.has(a.id)} disabled={busy} onChange={(on) => choose(leftNow, a.id, on, setLeave)}
                      label={<span>“{shownMasked(a.title)}” in turn {a.turn}</span>}
                      sub={shownMasked(`${inverseLine(a.scope)}${a.scope.destructive ? ` It removes or overwrites something in ${a.scope.appName}.` : ""}`)} />
                  </li>
                ))}
              </ul>
              <div class="muted">Each app leaves a step alone if it changed since. If one says no or asks for your OK, Mini stops there.</div>
            </>
          )}
          {refused.length > 0 && (
            <ul aria-label="Steps their apps can't take back" style={{ margin: 0, paddingLeft: "var(--sp-4)" }}>
              {refused.map((a) => <li key={a.id}>“{shownMasked(a.title)}” in turn {a.turn} stays: {shownMasked(a.reason)}</li>)}
            </ul>
          )}
          {scope.untracked > 0 && <div class="muted">{plural(scope.untracked, "earlier turn")} changed files that are no longer kept; those stay as they are.</div>}
          {outside.length > 0 && (
            <div class="ag-replay-outside" role="note" style={{ padding: "var(--sp-15) var(--sp-2)", borderRadius: "var(--r-md)", background: "var(--warn-wash)", color: "var(--warn-ink)" }}>
              <b>Can't be taken back:</b> {outside.slice(0, OUTSIDE_SHOWN).map(shownMasked).join(", ")}{outside.length > OUTSIDE_SHOWN ? `, and ${outside.length - OUTSIDE_SHOWN} more` : ""}.
            </div>
          )}
          {!turn && back + chosen.length > 0 && <div class="muted" data-leash-before>{LEASH_BEFORE}</div>}
        </>
      )}
      {error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{shownMasked(error)}</div>}
      <div style={{ display: "flex", gap: "var(--sp-15)", justifyContent: "flex-end" }}>
        <Button size="sm" kind="ghost" disabled={busy} onClick={() => { if (!working.current) onDone(); }}>Cancel</Button>
        <Button size="sm" kind="primary" disabled={!scope || busy || locked} onClick={() => void go()}>
          {busy ? "Rewinding…" : rewindLabel(back, doable.length, chosen.length)}
        </Button>
      </div>
      {locked && <div class="muted">Wait for the run to finish first.</div>}
    </div>
  );
}

/** The "Rewind to here" action on one of the person's messages; disabled while a run is in progress. */
export function ReplayButton({ c, itemId, locked }: { c: Controller; itemId: string; locked: boolean }) {
  type Review = { x: number; y: number; itemId: string; token: number };
  const [at, setAt] = useState<Review | null>(null);
  const active = useRef<Review | null>(null);
  const nextToken = useRef(0);
  const close = (which: Review) => {
    if (active.current !== which) return;
    active.current = null;
    setAt(null);
  };
  useLayoutEffect(() => {
    const shown = active.current;
    if (shown && (locked || shown.itemId !== itemId)) close(shown);
  }, [locked, itemId]);
  useLayoutEffect(() => () => { active.current = null; }, []);
  return (
    <>
      <IconButton icon="history" size={13} haspopup="dialog" expanded={!!at} disabled={locked}
        label={locked ? "Rewind to here (wait for the run to finish first)" : "Rewind to here: take the chat and its files back to before this message"}
        onClick={(e) => {
          if (active.current) { close(active.current); return; }
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const next = { x: Math.max(8, r.right - 380), y: r.bottom + 4, itemId, token: ++nextToken.current };
          active.current = next;
          setAt(next);
        }} />
      {at && <Popover key={at.token} x={at.x} y={at.y} width={380} label="Rewind to here" role="dialog" modal onClose={() => close(at)}>
        <ReplayPanel c={c} itemId={at.itemId} locked={locked} current={() => active.current === at} onDone={() => close(at)} />
      </Popover>}
    </>
  );
}

/** What "Undo rewind" did, in one line: the files written again or left alone, and the steps put back through apps. */
export function undoneLine(r: UndoOutcome): string {
  const base = !r.ok ? r.error
    : r.files.errors.length || r.files.skipped.length ? `Rewind undone. ${[...r.files.skipped.map((x) => `${x.path}: ${x.reason}`), ...r.files.errors].join(" ")}`
    : r.files.changed.length ? `Rewind undone; ${plural(r.files.changed.length, "file")} written again.` : "Rewind undone.";
  const apps = r.ok && r.apps
    ? [appsUndoneLine(r.apps), ...r.apps.left.map((l) => `“${l.title}” in turn ${l.turn}: ${l.reason}`), ...(r.apps.stopped ? [stopLine(r.apps.stopped, "undo")] : [])].join(" ")
    : "";
  return apps ? `${base} ${apps}` : base;
}

/**
 * "Undo rewind": a kit toast with the action while the last rewind can still be taken back (until a message is sent; the
 * record is kept with the chat, so a reload keeps it). Once it can no longer be undone the toast says so and why, until
 * the person closes it. Closing either forgets the record; the set-aside turns stay in the chat's branches. A rewind
 * Replay made is offered while the lab is on; one the checkpoint picker made always is.
 */
export function ReplayUndoToast({ c, s, lab = true }: { c: Controller; s: UiState; /** The Replay lab is on (default); off, only the checkpoint picker's rewinds are offered. */ lab?: boolean }) {
  const [note, setNote] = useState<{ id: number; text: string } | undefined>(undefined);
  const st = undoOffered(s, lab) ? undoState(s) : undefined;
  const u = st?.kind === "ready" ? st.u : undefined;
  // The last step take-back (Take back this step, Rewind files to here, or through an app), kept with the chat: its
  // Undo outlasts closing the world view and a reload, until a message is sent. Only while the lab is on.
  const step = lab ? c.replayStepUndoReady() : undefined;
  // Earlier take-backs since the last message wait below it, newest first; each comes up here once the newer one is undone.
  const earlier = step ? c.replayStepUndoEarlier() : 0;
  // What the next message tells the agent about files and steps taken back (core/replay-tell.ts), shown before it goes so
  // the person knows the agent hears of it. Putting this away only hides it here: the agent is still told.
  const [hidTell, setHidTell] = useState<string | undefined>(undefined);
  const tell = lab ? pendingTell(s.conv) : undefined;
  const hear = tell ? { label: "What the agent hears", run: () => setNote({ id: Date.now(), text: tell }) } : undefined;
  // With an Undo note up, the line rides on it; otherwise it stands alone, behind the others.
  const told = tell && hear && (step || u) ? " Your next message also tells the agent what went back, so it checks again." : "";
  const leash = lab && s.replayLeash && s.replayLeash.convId === s.conv?.id ? s.replayLeash : undefined;
  const leashText = leashHeadline(leash);
  // A switch made from the look at a set-aside branch (ReplayBranchPeek): Switch back while the chat has not moved on.
  const peekBack = lab && typeof c.replayPeekBackReady === "function" ? c.replayPeekBackReady() : undefined;
  const items = [
    ...(tell && hear && !step && !u && tell !== hidTell ? [{
      id: "replay-tell", icon: "info", kind: "neutral" as const,
      text: "Your next message also tells the agent what went back",
      sub: "So it checks again instead of going on from what it saw before.",
      actions: [hear],
    }] : []),
    ...(step ? [{
      id: `replay-step-${step.id}`, icon: "history", kind: "agent" as const,
      text: `${stepUndoHeadline(step)} in turn ${step.turn}`,
      sub: `${stepUndoSub(step, earlier)}${told}`,
      actions: [{ label: "Undo", kind: "primary" as const, run: async () => {
        const line = await c.replayUndoStepFromNote();
        setNote({ id: Date.now(), text: line });
      } }, ...(told && hear ? [hear] : [])],
    }] : []),
    ...(u ? [{
      id: `replay-${u.branchId}`, icon: "history", kind: "agent" as const,
      text: u.text ? `Rewound to before “${u.text}”` : "Rewound",
      sub: `${u.changed?.length ? `Put back ${plural(u.changed.length, "file")}. ` : ""}${rewoundAppsLine(u.apps, u.appsStopped)}Undo stays here until you send a message, also after a reload.${told && !step ? told : ""}`,
      actions: [{ label: "Undo rewind", kind: "primary" as const, run: async () => {
        const r = await c.undoRewind();
        setNote({ id: Date.now(), text: undoneLine(r) });
      } }, ...(told && !step && hear ? [hear] : [])],
    }] : []),
    ...(st?.kind === "gone" ? [{
      id: `replay-gone-${st.u.branchId}`, icon: "history", kind: "neutral" as const,
      text: st.u.text ? `Undo rewind is no longer possible for “${st.u.text}”` : "Undo rewind is no longer possible",
      sub: st.reason,
    }] : []),
    ...(peekBack ? [{
      id: `replay-peek-back-${peekBack.n}`, icon: "branch", kind: "neutral" as const,
      text: PEEK_WORDS.switched(peekBack.toLabel), sub: PEEK_WORDS.switchSub,
      actions: [{ label: "Switch back", kind: "primary" as const, run: async () => {
        const line = await c.replayPeekSwitchBack();
        setNote({ id: Date.now(), text: line });
      } }],
    }] : []),
    ...(note ? [{ id: `replay-note-${note.id}`, text: note.text, kind: "neutral" as const }] : []),
    // What Trust did with the last take-back: a lasting yes that let a step run without asking now asks again.
    // Its press opens the Trust ledger at the first shortened line, where its rewind shows; it changes nothing in Trust.
    ...(leash && leashText ? [{
      id: `replay-leash-${leash.n}`, icon: "shield", kind: "neutral" as const, text: leashText, sub: leashSub(leash),
      ...(leashLedgerParams(leash) ? { actions: [{ label: leashOpenLabel(leash), run: () => { c.openReplayLeash(); } }] } : {}),
    }] : []),
  ];
  // With the lab off the toast is there only for the picker's rewinds: nothing at all while it has nothing to say.
  if (!lab && !items.length) return null;
  // Round two hundred and thirty: each line names steps, files and turns with a card or routing number masked.
  const shown = items.map((i) => ({ ...i, text: shownMasked(i.text), ...(i.sub ? { sub: shownMasked(i.sub) } : {}) }));
  return <ToastStack items={shown} label="Rewind" center onDismiss={(id) => { if (String(id).startsWith("replay-note-")) setNote(undefined); else if (id === "replay-tell") setHidTell(tell); else if (String(id).startsWith("replay-leash-")) c.dismissReplayLeash(); else if (String(id).startsWith("replay-peek-back-")) c.dismissReplayPeekBack(); else if (String(id).startsWith("replay-step-")) void c.replayForgetStepUndo(); else void c.forgetRewind(); }} />;
}
