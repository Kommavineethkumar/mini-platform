// The line under a task in "Handed to others": whether it was answered or how it goes (HowGoing.tsx), and the way back. A task somebody has is asked for, in a
// comment that tells them, and stays with them until they press "Give back". One that nobody answered can be taken back at once.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, LinkButton } from "@mini/kit";
import { askBackBody, takeBackBody } from "@mini/briefs/handover";
import { lookAt } from "@mini/briefs/look-over";
import type { Comment, MyTask } from "./core";
import { noteAgain, passOne, sayOne, type Pass, type PassApi, type Step } from "./handSeveral";
import { standing } from "./handing";
import { AskPress, unanswered, useBoardAsk, type GoingApi } from "./HowGoing";

export function HandedBack({ api, task, meId, holder, comments, canWrite, onSaid, onRead, onBack, onStuck }: {
  api: PassApi & GoingApi; task: MyTask; meId: string; holder: { id: string; name: string };
  /** Undefined until they are read: then nothing is said, and nothing offered. */
  comments: Comment[] | undefined; canWrite: boolean;
  onSaid: (body: string) => void;
  /** The comments as they were just read. */
  onRead: (comments: Comment[]) => void;
  /** The task is with the reader again. */
  onBack: () => void;
  /** It came back but the holder was not told, so the row stays until that is settled. */
  onStuck: (stuck: boolean) => void;
}) {
  const [open, setOpen] = useState<"" | "ask" | "take">("");
  const [sending, paint] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unsent, setUnsent] = useState<{ pass: Pass; step: Extract<Step, { at: "unsent" }> } | null>(null);
  const busy = useRef(false), tried = useRef<Partial<Record<"ask" | "take", number>>>({}), foot = useRef<HTMLDivElement>(null);
  const back = () => requestAnimationFrame(() => foot.current?.focus({ preventScroll: true }));
  const how = useBoardAsk({ api, task, meId, holder, comments, may: canWrite, seen: (r) => onRead(r.comments as Comment[]) });
  const asked = !how.act && how.words.startsWith("You asked"), wasAsked = useRef(asked);
  // The button goes with its press: the keyboard stays with the line that says so.
  useLayoutEffect(() => { if (asked && !wasAsked.current && document.activeElement === document.body) foot.current?.focus({ preventScroll: true }); wasAsked.current = asked; }, [asked]);
  const during = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true; paint(true); setError(null);
    try { await work(); } finally { busy.current = false; paint(false); }
  };

  if (unsent) return (
    <div ref={foot} tabIndex={-1} class="hm-ask ho">
      <div role="alert"><b class="ho-title">You have this task again, but {holder.name} was not told.</b> <span class="muted">{unsent.step.gone ? "Somebody else has the task now." : unsent.step.error}</span></div>
      <div class="ho-acts">
        {!unsent.step.gone && <Button size="sm" disabled={sending} busy={sending} onClick={() => void during(async () => {
          const step = await noteAgain(api, unsent.pass, unsent.step);
          if (step.at === "unsent") { setUnsent({ pass: unsent.pass, step }); return; }
          mini.ui.toast(`${holder.name} knows that you have it again.`);
          onStuck(false); onBack();
        })}>{sending ? "Sending…" : `Tell ${holder.name} again`}</Button>}
        <Button size="sm" kind="ghost" disabled={sending} onClick={() => { onStuck(false); onBack(); }}>Leave it</Button>
      </div>
    </div>
  );
  const s = comments && standing(task, comments);
  if (!s) return null;
  const answered = s.answer === "taken" || s.replied === true;
  const words = s.wantedBack ? `You asked ${holder.name} for it back` : how.words ? (unanswered(s, how) ? `No answer yet. ${how.words}` : how.words) : lookAt(task, comments ?? [], false)?.is === "missing" ? "You said what is missing" : s.answer === "taken" ? `${holder.name} has this` : s.replied ? `${holder.name} wrote about it` : "No answer yet";
  const way = !canWrite || s.wantedBack ? "" : answered ? "ask" : "take";

  const go = (what: "ask" | "take") => during(async () => {
    const since = tried.current[what], again = since !== undefined, first = since ?? Date.now();
    tried.current[what] = first;
    const nameOf = (id: string) => (id === holder.id ? holder.name : "Somebody else");
    const body = what === "ask" ? askBackBody(holder.id) : takeBackBody(holder.id);
    const pass: Pass = { id: task.id, from: holder.id, to: meId, me: meId, body, since: first,
      unless: (now, said) => { const n = standing(now, said); return n?.answer === "taken" || n?.replied ? `${holder.name} answered a moment ago, so it stays with them. Ask for it back instead.` : null; } };
    const { step } = what === "ask" ? await sayOne(api, { id: task.id, holder: holder.id, me: meId, body, since: first, again }, nameOf) : await passOne(api, pass, nameOf, again);
    if (step.at === "done") {
      setOpen("");
      if (what === "ask") { mini.ui.toast(`Asked ${holder.name}`); onSaid(body); back(); }
      else { mini.ui.toast(`You have it again, and ${holder.name} was told.`); onBack(); }
    } else if (step.at === "unsent") { setOpen(""); setUnsent({ pass, step }); onStuck(true); back(); }
    else if (step.at === "kept") setError(step.why);
  });

  return <>
    <div ref={foot} tabIndex={-1} class="hm-foot ho">
      <span role={asked ? "status" : undefined}>{words}</span>
      {!open && !s.wantedBack && <AskPress how={how} title={task.title} />}
      {way && !open && <LinkButton tone="muted" underline="always" label={`${way === "ask" ? "Ask for it back" : "Take it back"}: ${task.title}`} onClick={() => { setError(null); setOpen(way); }}>{way === "ask" ? "Ask for it back" : "Take it back"}</LinkButton>}
      {how.notice && !open && !s.wantedBack && <span class="hm-why" role="alert">{how.notice}</span>}
    </div>
    {open && <section class="hm-ask" aria-label={`${open === "ask" ? "Ask for it back" : "Take it back"}: ${task.title}`}>
      <p class="ho-words">{open === "ask" ? `${holder.name} will be told: “Can I have this back?” They keep the task until they give it back.` : `The task comes back to you, and ${holder.name} will be told.`}</p>
      <ErrorNote error={error} />
      <div class="ho-acts">
        <Button kind="primary" size="sm" disabled={sending} busy={sending} onClick={() => void go(open)}>{open === "ask" ? (sending ? "Asking…" : `Ask ${holder.name}`) : sending ? "Taking it back…" : "Take it back"}</Button>
        <Button size="sm" disabled={sending} onClick={() => { if (!busy.current) { setOpen(""); setError(null); back(); } }}>Cancel</Button>
      </div>
    </section>}
  </>;
}
