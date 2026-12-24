// The words that go with an approval in the task sheet: why it is sent back, and what to check when it is asked for. The
// decision goes first and stands whatever becomes of the words, which follow as an ordinary comment (@mini/briefs/handover)
// and stay here until they are known to be on the task.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { OrgNotification } from "@mini/types";
import { Button, ErrorNote, Field, Skeleton, useFocusScope } from "@mini/kit";
import { approvalSaid, askedBody, sentBackBody } from "@mini/briefs/handover";
import { viewClient } from "./api";
import { bare } from "./core";
import type { BoardData, Comment, Task } from "./core";
import { CommentText } from "./LinkedText";
import type { BoardApi } from "./portal";
import { REASON_MAX, askerOf, checkSentBack, decidedAlready, reasonProblem, sendBack, type Sent } from "./sendBack";
import { tellOnce } from "./tellOnce";
import "./approvalWords.css";

interface Words {
  open: boolean; why: string; check: string;
  phase: "idle" | "sending" | "unclear"; notice: string;
  /** Who is told, as it was shown at the press: once it is decided the portal no longer says who asked. */
  to?: { id: string; name: string } | undefined;
  /** Recorded, but its words are not known to be on the task. `unsure`: they may be. */
  left?: { kind: "back" | "asked"; body: string; since: number; unsure: boolean } | undefined;
}
const NOTHING: Words = { open: false, why: "", check: "", phase: "idle", notice: "" };
// Kept for as long as the page is open, not with the sheet: a reason half typed is there when the task is opened again, and one
// that is on its way cannot be sent a second time from a new sheet.
const all = new Map<string, Words>();
const watching = new Set<() => void>();
const at = (key: string) => all.get(key) ?? NOTHING;
const keep = (key: string, next: Partial<Words>) => { all.set(key, { ...at(key), ...next }); for (const w of watching) w(); };
/** Test hook. */
export const forgetApprovalWords = () => all.clear();

const CHANGED = "This task changed after you opened it, so nothing was recorded. Close it and open it again to read it as it is now.";

export function useApprovalWords({ task, seen, data, meId, api, canApprove, asks, locked, deciding, isOpen, onDecided, onSaid }: {
  task: Task;
  /** The version this person read: a decision counts for that one only. */
  seen: number;
  data: BoardData; meId: string; api: BoardApi; canApprove: boolean;
  /** This person can ask for approval now. */
  asks: boolean;
  /** Another decision of the sheet is on its way. */
  locked: boolean; deciding: () => boolean;
  isOpen: () => boolean; onDecided: (t: Task) => void; onSaid: () => void;
}) {
  const { account, org } = mini.context ?? {}, canTell = data.can.write;
  const key = JSON.stringify([account, meId, task.id]);
  const [, paint] = useState(0);
  useEffect(() => { const w = () => paint((n) => n + 1); watching.add(w); return () => { watching.delete(w); }; }, []);
  const now = at(key), { left } = now, sending = now.phase === "sending", busy = now.phase !== "idle";

  // Who asked is read before the decision: the portal forgets the request with it.
  const [inbox, setInbox] = useState<OrgNotification[] | null>();
  useEffect(() => {
    if (!now.open || !canApprove) return;
    let live = true;
    setInbox(undefined);
    const read = async () => viewClient(account ?? "").request<{ notifications?: OrgNotification[] }>("GET", `/orgs/${encodeURIComponent(bare(org))}/notifications`);
    read().then((r) => { if (live) setInbox(r?.notifications ?? []); }, () => { if (live) setInbox(null); });
    return () => { live = false; };
  }, [now.open, key]);
  const asker = busy ? now.to : askerOf(task, inbox ?? null, data.people, meId);

  const root = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  // The box that was opened gets the keyboard; when it goes, the keyboard stays with the approval it was about.
  useEffect(() => {
    if (now.open && pressed.current) root.current?.querySelector("input")?.focus();
    else if (pressed.current && document.activeElement === document.body) (root.current ?? document.querySelector<HTMLElement>(".mini-sheet .approval"))?.focus({ preventScroll: true });
    if (!sending) pressed.current = false;
  }, [now.open, sending, !!left]);

  const tell = async (kind: "back" | "asked", body: string, since: number, check = false) => {
    keep(key, { phase: "sending", notice: "" });
    const told = await tellOnce(api, { taskId: task.id, body, meId, since, check });
    if (told.ok) { all.delete(key); keep(key, {}); if (isOpen()) onSaid(); return; }
    keep(key, { open: false, phase: "idle", notice: told.error, left: { kind, body, since, unsure: told.unsure } });
    if (!isOpen()) mini.ui.toastError(kind === "back" ? "The task was sent back, but your reason is not on it yet. Open it to try again." : "Approval was asked for, but what to check is not on the task yet. Open it to try again.");
  };
  const settle = async (r: Sent, since: number) => {
    if (r.kind === "done") {
      if (isOpen()) onDecided(r.task);
      const why = at(key).why;
      if (canTell) await tell("back", sentBackBody(at(key).to?.id, why), since);
      else { all.delete(key); keep(key, {}); }
    } else keep(key, r.kind === "unclear" ? { phase: "unclear", notice: "Mini could not confirm your decision. Check before you decide again." }
      : { phase: "idle", notice: r.kind === "changed" ? CHANGED : r.kind === "refused" ? `Nothing was recorded. ${r.error}` : "Your decision was not recorded. You can decide again." });
  };
  const decision = () => ({ id: task.id, seen, meId, note: at(key).why });
  const reject = async () => {
    if (at(key).phase !== "idle" || locked || deciding() || inbox === undefined || !isOpen() || reasonProblem(at(key).why) || !Number.isSafeInteger(seen)) return;
    pressed.current = true;
    keep(key, { phase: "sending", notice: "", to: asker });
    const since = Date.now();
    await settle(await sendBack(api, decision()), since);
  };
  const check = async () => {
    if (at(key).phase !== "unclear") return;
    pressed.current = true;
    keep(key, { phase: "sending", notice: "" });
    await settle(await checkSentBack(api, decision()), Date.now());
  };
  const again = () => { const l = at(key).left; if (l && at(key).phase === "idle") { pressed.current = true; void tell(l.kind, l.body, l.since, l.unsure); } };
  const close = () => { pressed.current = true; keep(key, { open: false, notice: "" }); };

  const over = !busy && now.open ? decidedAlready(task, data.people, meId) : undefined;
  const failed = now.notice && <ErrorNote error={now.notice} />;
  const shown = data.board.personal || task.risk !== "high" ? null : left ? (
    <section class="ap-card" aria-label="Not on the task yet">
      <p class="ap-title">{left.kind === "back" ? "The task was sent back." : "Approval was asked for."} {left.kind === "back" ? "Your reason" : "What to check"} {left.unsure ? "may not be" : "is not"} on it yet.</p>
      <p class="ap-words">{left.body.split("\n").slice(1).join("\n")}</p>
      {failed}
      <div class="ap-foot"><span class="grow" />
        <Button size="sm" kind="ghost" disabled={sending} onClick={() => { pressed.current = true; all.delete(key); keep(key, {}); }}>Leave it out</Button>
        <Button size="sm" kind="primary" busy={sending} onClick={again}>{sending ? "Sending…" : left.unsure ? "Try again" : left.kind === "back" ? "Post the reason" : "Post it"}</Button>
      </div>
    </section>
  ) : canApprove && now.open ? (
    <WhyBox onEscape={() => { if (!sending) close(); }}>
      {over ? <div class="ap-foot"><span class="muted grow" role="status">{over}</span><Button size="sm" kind="ghost" onClick={close}>Close</Button></div> : <>
        <Field label="Why are you sending it back?" value={now.why} disabled={busy} required error={now.why ? reasonProblem(now.why) : undefined}
          onInput={(why) => keep(key, { why: why.slice(0, REASON_MAX) })} onEnter={() => void reject()} />
        {failed}
        <div class="ap-foot">
          <span class="muted grow">{!canTell ? "You can only read here, so your reason stays in the activity log and nobody is told." : inbox === undefined && !busy ? <Skeleton width="60%" height={10} />
            : asker ? `${asker.name} is told, and everyone on the board can read your reason.` : "Nobody is told, but everyone on the board can read your reason."}</span>
          <Button size="sm" kind="ghost" disabled={sending} onClick={close}>Back</Button>
          {now.phase === "unclear" ? <Button size="sm" onClick={() => void check()}>Check again</Button>
            : <Button size="sm" kind="primary" busy={sending} disabled={locked || inbox === undefined || !!reasonProblem(now.why)} onClick={() => void reject()}>{sending ? "Sending…" : "Send back"}</Button>}
        </div>
      </>}
    </WhyBox>
  ) : asks ? <Field label="What to check (optional)" value={now.check} disabled={busy || locked} onInput={(check) => keep(key, { check: check.slice(0, REASON_MAX) })}
    hint="The people who may approve are told that you ask. Everyone on the board can read this line." /> : null;

  return {
    panel: shown && <div ref={root} class="ap" tabIndex={-1}>{shown}</div>,
    /** The box that asks why is open. */
    open: now.open && canApprove && !left,
    ask: () => { if (at(key).phase !== "idle" || locked || deciding()) return; pressed.current = true; keep(key, { open: true, notice: "" }); },
    busy: () => at(key).phase !== "idle",
    pending: () => at(key).phase !== "idle" || at(key).open || !!at(key).left || !!at(key).check.trim(),
    /** What to check, as typed. */
    check: () => at(key).check.trim(),
    /** The request is recorded: its line follows. */
    asked: (line: string, since: number) => { if (line) void tell("asked", askedBody(line), since); },
  };
}

/** Escape closes this box, not the sheet under it; what was typed stays. */
function WhyBox({ onEscape, children }: { onEscape: () => void; children: ComponentChildren }) {
  const box = useRef<HTMLElement>(null);
  useFocusScope(box, { autofocus: false, restore: false, onEscape });
  return <section ref={box} class="ap-card" aria-label="Send this task back">{children}</section>;
}

/** What was said with the request, for whoever decides; or why it came back, for whoever asks again. */
export function ApprovalSaid({ task, comments, data }: { task: Task; comments: Comment[] | null; data: BoardData }) {
  const said = approvalSaid(comments ?? [], task.approvalStatus);
  return said ? <p class="ap-said"><span class="muted">{task.approvalStatus === "pending" ? "What to check:" : "Why it came back:"}</span> <CommentText text={said.words} people={data.people} /> <span class="muted">· {said.by}</span></p> : null;
}
