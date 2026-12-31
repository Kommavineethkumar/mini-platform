// Undo under a reply. For files and notes alone it is the receipt's own (RunReceipt.tsx). Once the reply also changed things
// through apps that can take them back, one window covers all of it: what goes back, each with a box, ticked; what stays and
// why; and what no Undo takes back. Nothing changes until the person presses Undo there.
import { Button, Checkbox, Dialog, Icon, LinkButton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { STAY_WORDS } from "../core/going-back";
import { appName } from "../core/replay-world";
import { listed as andList, replyAppSteps, takenBackIn } from "../core/reply-undo";
import { allUndone } from "../core/rewind-files";
import type { Conversation, Run, RunCheckpoint } from "../core/types";
import { appWords, named, planName, Rows } from "./GoBack";
import type { Controller, ReplyUndoCheck, ReplyUndone } from "./controller";
import { shownMasked } from "./numbersShown";
import { receiptWhat, receiptWords, Rewind, undoNote } from "./RunReceipt";

/** What a step was about, when its title says it ("Add an event to my schedule · Launch review"): an app's undo may only say "it". */
const thing = (run: Run, stepId: string) => run.steps.find((x) => x.id === stepId)?.title.split(" · ").slice(1).join(" · ").trim() ?? "";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function UndoDialog({ c, run, hasFiles, locked, onClose }: { c: Controller; run: Run; hasFiles: boolean; locked: boolean; onClose(done?: ReplyUndone): void }) {
  const [check, showCheck] = useState<{ result?: ReplyUndoCheck; failed?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef<object>();
  const working = useRef(false);
  // What the press acts on is read from here, not from the last drawing: a box unticked just before Undo counts.
  const leave = useRef(new Set<string>());
  const [, draw] = useState(0);
  const flip = (id: string, on: boolean) => { if (working.current) return; if (on) leave.current.delete(id); else leave.current.add(id); draw((n) => n + 1); };
  const look = async () => {
    const mine = {};
    latest.current = mine;
    showCheck({});
    const next = await c.checkReplyUndo(run.id).then((result) => ({ result }), (e: unknown) => ({ failed: errText(e) || "Mini could not check what would change." }));
    if (latest.current === mine) showCheck(next);
  };
  useEffect(() => { void look(); return () => { latest.current = undefined; }; }, [c, run.id]);
  const p = check.result;
  const files = (p?.files?.steps ?? []).filter((s) => s.op !== "skip");
  const stay = (p?.files?.steps ?? []).filter((s) => s.op === "skip" && !s.already);
  const apps = p?.apps.ready ?? [], refused = p?.apps.refused ?? [], stays = p?.stays ?? [];
  const fileId = (s: { path: string; action: string }) => `file:${s.action}:${s.path}`;
  const picked = () => ({ apps: apps.filter((a) => !leave.current.has(a.id)).map((a) => a.id), files: files.filter((s) => !leave.current.has(fileId(s))).map(({ path, action }) => ({ path, action })) });
  const now = picked();
  const undo = async () => {
    const pick = picked();
    if (working.current || !latest.current || locked || !(pick.apps.length + pick.files.length)) return;
    working.current = true;
    setBusy(true);
    setError("");
    const r = await c.undoReply(run.id, pick);
    if (r.errors.length) { working.current = false; setBusy(false); setError(r.errors.join(" ")); return; }
    onClose(r);
  };
  const cancel = () => { if (working.current) return; latest.current = undefined; onClose(); };
  return (
    <Dialog class="ag-back" width={480} onClose={cancel} title="Undo what this reply changed" sub="The chat stays as it is."
      footer={<>
        <span style={{ flex: 1 }} />
        <Button disabled={busy} onClick={cancel}>Cancel</Button>
        <Button kind="primary" icon="undo" disabled={!p || busy || locked || !(now.apps.length + now.files.length)} onClick={() => void undo()}>{busy ? "Undoing…" : "Undo"}</Button>
      </>}>
      {check.failed ? (
        <div role="alert" class="ag-back-alert"><span>{shownMasked(check.failed)}</span><Button size="sm" onClick={() => void look()}>Check again</Button></div>
      ) : !p ? <div class="muted" role="status">Checking what would change…</div> : <>
        {apps.length + files.length > 0 ? (
          <section>
            <h3>What goes back</h3>
            <Rows label="What goes back">
              {[
                ...apps.map((a) => {
                  const w = appWords(a), off = leave.current.has(a.id), what = thing(run, a.scope.step.stepId);
                  return <li key={a.id}><Checkbox checked={!off} disabled={busy} onChange={(on) => flip(a.id, on)} label={<span class="ag-back-name">{shownMasked(w.name)}</span>} sub={shownMasked(off ? "Stays as it is now" : what && !w.name.includes(what) ? `“${what}”, in ${a.scope.appName}` : w.sub)} /></li>;
                }),
                ...files.map((s) => {
                  const id = fileId(s), off = leave.current.has(id);
                  const does = s.op === "restore" ? "Goes back to how it was" : /^(notes\.delete|files\.trash)\./.test(s.action) ? "Goes to Trash" : "Is removed";
                  return <li key={id}><Checkbox checked={!off} disabled={busy} onChange={(on) => flip(id, on)} label={<span class="ag-back-name">{shownMasked(planName(s))}</span>} sub={off ? "Stays as it is now" : s.between && s.reason ? `${does}. ${s.reason}` : does} /></li>;
                }),
              ]}
            </Rows>
          </section>
        ) : <p class="muted">Nothing can be put back.</p>}
        {stay.length + refused.length > 0 && (
          <section>
            <h3>What stays as it is</h3>
            <Rows label="What stays as it is">
              {[
                ...stay.map((s) => <li key={fileId(s)}><span class="ag-back-name">{shownMasked(planName(s))}</span> <span class="muted">{shownMasked(s.reason ?? "")}</span></li>),
                ...refused.map((a) => <li key={a.id}><span class="ag-back-name">{shownMasked(a.title)}</span> <span class="muted">{shownMasked(a.reason)}</span></li>),
              ]}
            </Rows>
          </section>
        )}
        {stays.length > 0 && (
          <section class="ag-back-stays" role="note">
            <h3><Icon name="warn" size={14} />This can't be undone</h3>
            <ul class="ag-back-list" aria-label="What can't be undone">
              {stays.map((g) => <li key={g.kind}><span>{STAY_WORDS[g.kind]}:</span> <span class="ag-back-name">{named(g.titles)}</span></li>)}
            </ul>
          </section>
        )}
        {hasFiles && apps.length > 0 && <p class="muted">Redo brings files and notes back later. What an app takes back stays undone.</p>}
      </>}
      {error && <p role="alert" class="ag-back-error">{shownMasked(error)}</p>}
      {locked && <p class="muted" role="status">Wait for the agent to finish first.</p>}
    </Dialog>
  );
}

export function ReplyUndo({ c, conv, run, cp, listed, locked, see, after }: { c: Controller; conv: Conversation; run?: Run; /** The kept copies of files and notes, when it has any. */ cp?: RunCheckpoint; listed: boolean; locked: boolean; see?: ComponentChildren; after?: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const row = useRef<HTMLDivElement>(null);
  const steps = run ? replyAppSteps(conv, run) : [];
  const gone = run ? takenBackIn(run) : [];
  const filesLeft = cp && !allUndone(cp);
  const close = (done?: ReplyUndone) => {
    setOpen(false);
    if (done) {
      const words = cp ? receiptWords(cp.files, cp.files.length) : undefined;
      setNote([
        ...(done.files && words ? [undoNote(done.files, words.noun)] : []),
        ...done.left.map((x) => `${x.title} stays: ${x.reason}`),
      ].join(" "));
    }
    queueMicrotask(() => row.current?.querySelector<HTMLElement>("button")?.focus());
  };
  const said = <>
    {gone.length > 0 && <span>{`Undone in ${andList(gone)}`}</span>}
    {note && <span class="muted" role="status">{shownMasked(note)}</span>}
  </>;
  if (!steps.length) return <>
    {cp && <Rewind c={c} cp={cp} listed={listed} locked={locked} {...(see ? { see } : {})} {...(after ? { after } : {})} />}
    {(gone.length > 0 || note) && <div class="ag-rewind-row" ref={row}>{said}</div>}
  </>;
  const what = andList([...(filesLeft ? [receiptWhat(cp.files)] : []), ...new Set(steps.map((s) => appName(s.app)))]);
  return <>
    <div class="ag-rewind-row" ref={row} data-listed={listed ? "" : undefined}>
      <span class="ag-receipt">{listed ? <span class="visually-hidden">{what}</span> : what}</span>
      <span class="ag-receipt-dot" aria-hidden="true">·</span>
      <LinkButton tone="muted" class="ag-receipt-act" haspopup="dialog" disabled={locked} label={`Undo this reply's changes: ${what}`} onClick={() => { setNote(""); setOpen(true); }}>Undo…</LinkButton>
      {see}
      {said}
    </div>
    {/* Files already undone can still be written again. */}
    {cp?.undone && <Rewind c={c} cp={cp} listed={listed} locked={locked} />}
    {after}
    {open && run && <UndoDialog c={c} run={run} hasFiles={!!filesLeft} locked={locked} onClose={close} />}
  </>;
}
