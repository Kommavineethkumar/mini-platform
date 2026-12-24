// The plan before a job, and the account after it (core/plan-first.ts, core/plan-check.ts). Not started: a few steps in plain
// words the person can reword, take out or add to, and one button that starts them. At work: where it is. Over: what came of
// each step, with what was not done said beside it. The actions are optional: without them the card only shows.
import { Button, Icon, IconButton, MenuItem, Pill, Popover, StepsBar } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { checkWords, stepsNotDone } from "../core/plan-check";
import { stableStringify } from "../core/stall";
import { PLAN_CHOICES, planMark, planQuestion, planStep } from "../core/team/planAsk";
import type { Mode, PlanArtifact, PlanStep } from "../core/types";
import { type ChecklistHelp, HelpLine } from "./common";
import type { Controller } from "./controller";
import { PathName } from "./PathName";
import { useAskHere } from "./team/askHere";

type PillKind = "ok" | "agent" | "warn" | "danger" | "progress" | "neutral";
type Outcome = boolean | Promise<boolean>;

/** What a person can do with a plan. Each says whether it took. */
export interface PlanActions {
  /** Start it; `"full"` also stops asking at each step. */
  start?: (plan: PlanArtifact, mode?: Mode) => Outcome;
  /** Keep the steps as the person left them. */
  edit?: (plan: PlanArtifact, rows: { id?: string; text: string }[]) => Outcome;
  /** Send it back in words; the agent shows another one. */
  revise?: (plan: PlanArtifact, words: string) => Outcome;
  /** Not now, or do not go on with it. */
  drop?: (plan: PlanArtifact) => Outcome;
  /** Start again with what was not done. */
  finish?: (plan: PlanArtifact) => Outcome;
}

const STATUS: Record<PlanArtifact["status"], { label: string; kind: PillKind }> = {
  draft: { label: "Not started", kind: "neutral" },
  approved: { label: "Starting", kind: "progress" },
  executing: { label: "Working", kind: "progress" },
  completed: { label: "Done", kind: "ok" },
  revised: { label: "Sent back", kind: "neutral" },
  dropped: { label: "Not used", kind: "neutral" },
};
const STOPPED = { label: "Stopped", kind: "neutral" as const };
const SPOKEN: Record<PlanStep["status"], string> = { done: "done", in_progress: "in progress", pending: "to do", blocked: "not done" };
const NOTE_LEAD = { done: "", partly: "Partly done. ", not_done: "Not done. " } as const;
/** Risks shown before the rest wait behind "N more": what a person should know before a yes is not folded away. */
const RISKS = 3;

function Mark({ step }: { step: PlanStep }) {
  const icon = step.status === "done" ? "check" : step.outcome === "not_done" ? "x" : undefined;
  return <span class={`plan-mark ${step.outcome ?? step.status}`} aria-hidden="true">{icon ? <Icon name={icon} size={9} stroke={2} /> : step.status === "in_progress" || step.outcome === "partly" ? <i /> : null}</span>;
}

export interface PlanCardProps {
  plan: PlanArtifact;
  actions?: PlanActions;
  busy?: boolean;
  /** Changes are already made without asking in this chat, so there is no such choice to offer. */
  noAsk?: boolean;
  /** The steps teammates took on, in a chat its owner shared. */
  help?: ChecklistHelp;
  /** With it, a team can be asked what they think of a plan that isn't started. */
  c?: Controller;
}

export function PlanCard(props: PlanCardProps) {
  const { id, title, summary, createdAt, steps, risks } = props.plan;
  // The approval can be recorded before its follow-up is confirmed; a status update is not a new draft.
  const revision = stableStringify([id, title, summary, createdAt, steps?.map(({ id, text, files, verification }) => ({ id, text, files, verification })), risks]);
  return <Card key={revision} {...props} />;
}

function Card({ plan, actions = {}, busy, noAsk, help, c }: PlanCardProps) {
  const taken = [...new Set(plan.steps.flatMap((step) => { const who = help?.on.get(step.text); return who && (who.is === "on" || who.is === "done") ? who.name : []; }))].join(" and ");
  const [sent, setSent] = useState("");
  const [checking, setChecking] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState("");
  const [part, setPart] = useState<"edit" | "words" | undefined>();
  const [words, setWords] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const mounted = useRef(false);
  const decided = useRef(false);
  const root = useRef<HTMLElement>(null);
  /** What is open now, for a form that is already on its way out when it sends itself. */
  const at = useRef(part);
  const show = (next: typeof part) => { at.current = next; setPart(next); };
  /** The words went out, whether or not that was confirmed: they are not offered as unsent. */
  const attempted = useRef(false);
  const toButton = useRef(false);
  useLayoutEffect(() => {
    if (part || !toButton.current) return;
    toButton.current = false;
    root.current?.querySelector<HTMLButtonElement>(".plan-change button, button.plan-change")?.focus();
  }, [part]);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const steps = plan.steps ?? [];
  const risks = (plan.risks ?? []).filter(Boolean);
  const draft = plan.status === "draft";
  const over = !!plan.check;
  const left = over ? stepsNotDone(plan).length : 0;
  const unsure = steps.some((s) => s.doubt);
  const done = steps.filter((s) => s.status === "done").length;
  const current = steps.findIndex((s) => s.status === "in_progress");
  const open = plan.status === "executing" || plan.status === "approved";
  // A skill's own steps are shown as progress: nobody approved a plan, so its words would mislead. Neither does a plan whose run ended.
  const st: { label: string; kind: PillKind } = over ? { label: checkWords(plan), kind: left || unsure ? "warn" : "ok" }
    : open && !busy ? (done === steps.length && steps.length ? STATUS.completed : STOPPED)
      : plan.skill && plan.status !== "completed" ? STATUS.executing : STATUS[plan.status] ?? STATUS.draft;
  const off = !!busy || checking;
  const can = !sent;

  /** One decision at a time: a second press before the first is answered does nothing. */
  const decide = async (act: (() => Outcome) | undefined, said: string, what: string) => {
    if (!act || !mounted.current || busy || decided.current) return;
    decided.current = true;
    setChecking(true);
    setUnconfirmed("");
    let ok = false;
    try { ok = await act() !== false; } catch { /* Not confirmed: said below. */ }
    if (!mounted.current) return;
    setChecking(false);
    if (ok) { setSent(said); show(undefined); }
    else {
      decided.current = false;
      setUnconfirmed(`Mini couldn’t confirm this ${what}. Check the plan and the chat before you try again.`);
    }
  };
  // The keyboard goes back to the button that opened the fields, unless the person has moved on to another place.
  const back = () => {
    toButton.current = !!root.current?.querySelector("form")?.contains(document.activeElement);
    show(undefined);
  };
  const { start: onStart, edit: onEdit, revise: onRevise, drop: onDrop, finish: onFinish } = actions;
  const start = (mode?: Mode) => void decide(onStart && (() => onStart(plan, mode)), "Started.", "start");
  const asks = draft && can && !!onStart && !busy;
  // What a teammate says only fills in the words the person can send back. Starting it stays theirs.
  const team = useAskHere(c, { id: planStep(plan) }, asks ? [{ id: planMark(plan), prompt: planQuestion(plan), choices: PLAN_CHOICES.map((label) => ({ id: label, label })), many: false, text: !!onRevise }] : [], asks, (_, reply) => {
    const more = (reply.text ?? "").replace(/\s+/g, " ").trim();
    setWords((now) => now.includes(more) ? now : [now.trim(), more].filter(Boolean).join(" ").slice(0, 2000));
    show("words");
  }, true);
  const said = checking ? "One moment…" : unconfirmed || sent;
  const details = draft ? steps.filter((s) => s.files?.length || s.verification) : [];
  return (
    <section ref={root} class="plan-card" aria-label={`Plan: ${plan.title}`}>
      <div class="plan-head">
        <Icon name="list" size={14} color="var(--agent)" />
        <div class="plan-title">{plan.title || "Plan"}</div>
        {!(draft && can && actions.start) && <Pill kind={st.kind} dot={open && !!busy}>{st.label}</Pill>}
      </div>
      {plan.summary && <div class="plan-summary">{plan.summary}</div>}
      {!!plan.before?.length && <p class="plan-note">Already changed before this plan: {plan.before.join(", ")}.</p>}
      {!draft && !over && steps.length > 0 && (
        <div class="plan-progress">
          <div aria-hidden="true"><StepsBar done={done} total={steps.length} current={current >= 0 ? current : undefined} /></div>
          <span class="num plan-note">{done} of {steps.length} done</span>
        </div>
      )}
      {part === "edit" && draft && can ? (
        <Steps steps={steps} off={off} onCancel={back} onSave={(rows) => at.current === "edit" && void decide(onEdit && (() => onEdit(plan, rows)), "Saved.", "change")} />
      ) : steps.length > 0 && (
        <ol class="plan-steps">
          {steps.map((s, i) => (
            <li key={s.id ?? i} class={`plan-step ${s.status}`} aria-current={s.status === "in_progress" && open ? "step" : undefined}>
              {draft ? <span class="num plan-n" aria-hidden="true">{i + 1}.</span> : <Mark step={s} />}
              <div class="plan-step-body">
                <div>{s.text}{s.stop && s.status !== "done" && <span class="muted"> · Checks with you</span>}{!draft && <span class="visually-hidden"> ({s.outcome === "partly" ? "partly done" : SPOKEN[s.status] ?? "to do"})</span>}</div>
                {help && <HelpLine item={s} help={help} />}
                {(s.note || (s.outcome && s.outcome !== "done")) && <div class="plan-note">{NOTE_LEAD[s.outcome ?? "done"]}{s.note}</div>}
                {s.doubt && <div class="plan-doubt"><Icon name="warn" size={12} /><span>The agent says this is done, but {s.doubt.charAt(0).toLowerCase() + s.doubt.slice(1)} Check it.</span></div>}
              </div>
            </li>
          ))}
        </ol>
      )}
      {over && plan.check?.by === "mini" && <p class="plan-note">The agent did not check its own work. This is from Mini’s record of the steps.</p>}
      {draft && risks.length > 0 && (
        <div class="plan-risks">
          <Icon name="warn" size={12} />
          <div>
            <b>Know before you start</b>
            <ul>{risks.slice(0, RISKS).map((r, i) => <li key={i}>{r}</li>)}</ul>
            {risks.length > RISKS && <details class="ag-fold"><summary>{risks.length - RISKS} more</summary><ul>{risks.slice(RISKS).map((r, i) => <li key={i}>{r}</li>)}</ul></details>}
          </div>
        </div>
      )}
      {details.length > 0 && !part && (
        <details class="ag-fold plan-details">
          <summary>Technical details</summary>
          <ul>{details.map((s) => (
            <li key={s.id}>{steps.indexOf(s) + 1}. {s.files?.length ? <>{s.files.slice(0, 8).map((f) => <code class="plan-file" key={f} title={f}><PathName path={f} /></code>)}{s.files.length > 8 && ` +${s.files.length - 8} more`} </> : null}{s.verification && <>Check: {s.verification}</>}</li>
          ))}</ul>
        </details>
      )}
      {draft && can && part === "words" && onRevise && <Words text={words} setText={setWords} off={off} onCancel={back} onSend={(t) => { if (at.current !== "words" || busy || decided.current) return; attempted.current = true; void decide(() => onRevise(plan, t), "Sent. A new plan is on its way.", "message"); }} />}
      {draft && can && !part && (actions.start || actions.edit || actions.revise) && (
        <div class="plan-acts">
          {actions.start && <Button size="sm" kind="primary" icon="play" disabled={off} onClick={() => start()}>Start</Button>}
          {actions.edit && <Button size="sm" icon="edit" class="plan-change" disabled={off} onClick={() => show("edit")}>Change steps</Button>}
          {!actions.edit && actions.revise && <Button size="sm" icon="edit" class="plan-change" disabled={off} onClick={() => show("words")}>Ask for changes</Button>}
          {team.button}
          {(actions.drop || (actions.edit && actions.revise) || (actions.start && !noAsk)) && (
            <IconButton icon="more" label="More for this plan" haspopup expanded={!!menu} disabled={off} onClick={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setMenu(menu ? undefined : { x: r.left, y: r.bottom + 4 });
            }} />
          )}
          {menu && (
            <Popover x={menu.x} y={menu.y} width={250} label="More for this plan" onClose={() => setMenu(undefined)}>
              {actions.start && !noAsk && <MenuItem icon="play" sub="Still asks before anything leaves Mini or is deleted" onClick={() => { setMenu(undefined); start("full"); }}>Start and don’t ask at each step</MenuItem>}
              {actions.edit && actions.revise && <MenuItem icon="chat" sub="Say what to change; you get a new plan" onClick={() => { setMenu(undefined); show("words"); }}>Ask for a different plan</MenuItem>}
              {onDrop && <MenuItem icon="x" onClick={() => { setMenu(undefined); void decide(() => onDrop(plan), "Not used. Nothing was changed.", "change"); }}>Not now</MenuItem>}
            </Popover>
          )}
          {actions.start && <span class="plan-note">{plan.before?.length ? "Nothing more changes until you start it." : "Nothing changes until you start it."}{taken && ` Start does every step, also what ${taken} took on.`}</span>}
        </div>
      )}
      {team.below}
      {over && left > 0 && can && onFinish && (
        <div class="plan-acts"><Button size="sm" icon="play" disabled={off} onClick={() => void decide(() => onFinish(plan), "Started.", "start")}>Do what is left</Button></div>
      )}
      {open && !busy && !plan.skill && can && onDrop && (
        <div class="plan-acts"><Button size="sm" kind="ghost" disabled={off} onClick={() => void decide(() => onDrop(plan), "This plan will not go on. What it did stays.", "change")}>Do not go on with this plan</Button></div>
      )}
      {!draft && !sent && part === "words" && words.trim() && !attempted.current && (
        <div>
          <p class="plan-note">This plan has moved on, so your words were not sent. You can still copy them.</p>
          <input class="inp" aria-label="Unsent words about the plan" value={words} readOnly />
        </div>
      )}
      <div role="status" class={said ? "plan-note" : "visually-hidden"}>{said}</div>
    </section>
  );
}

/** The steps as fields: reword one, take one out, add one. Enter goes on to the next, and past the last adds one. */
function Steps({ steps, off, onSave, onCancel }: { steps: PlanStep[]; off: boolean; onSave: (rows: { id?: string; text: string }[]) => void; onCancel: () => void }) {
  const next = useRef(0);
  const [rows, setRows] = useState<{ key: number; id?: string; text: string }[]>(() => steps.map((s) => ({ key: next.current++, id: s.id, text: s.text })));
  const [focus, setFocus] = useState<number | undefined>(0);
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    if (focus === undefined) return;
    list.current?.querySelector<HTMLTextAreaElement>(`[data-row="${focus}"]`)?.focus();
    setFocus(undefined);
  }, [focus]);
  const add = (at: number) => { const key = next.current++; setRows([...rows.slice(0, at), { key, text: "" }, ...rows.slice(at)]); setFocus(key); };
  // What is on screen is what is kept, also from a field whose input method has not finished a word.
  const shown = () => rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), text: list.current?.querySelector<HTMLTextAreaElement>(`[data-row="${r.key}"]`)?.value ?? r.text }));
  const some = rows.some((r) => r.text.trim());
  return (
    <form class="plan-edit" onSubmit={(e) => { e.preventDefault(); if (!off && some) onSave(shown()); }}>
      <ol ref={list} class="plan-steps">
        {rows.map((r, i) => (
          <li key={r.key} class="plan-step">
            <span class="num plan-n" aria-hidden="true">{i + 1}.</span>
            <textarea class="inp" data-row={r.key} rows={1} maxLength={500} value={r.text} disabled={off} aria-label={`Step ${i + 1}`} placeholder="What should happen?"
              onInput={(e) => { const text = e.currentTarget.value; setRows((now) => now.map((x) => (x.key === r.key ? { ...x, text } : x))); }}
              onKeyDown={(e) => {
                if (e.isComposing || e.keyCode === 229) { if (e.key === "Escape") e.stopPropagation(); return; }
                if (e.key === "Escape") { e.stopPropagation(); onCancel(); return; }
                if (e.key !== "Enter" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
                e.preventDefault();
                const after = rows[i + 1];
                if (after) setFocus(after.key); else if (r.text.trim()) add(i + 1);
              }} />
            <IconButton icon="x" size={12} label={`Remove step ${i + 1}`} disabled={off || rows.length === 1} onClick={() => {
              setRows(rows.filter((x) => x.key !== r.key));
              setFocus((rows[i + 1] ?? rows[i - 1])?.key);
            }} />
          </li>
        ))}
      </ol>
      <div class="plan-acts">
        <Button size="sm" kind="ghost" icon="plus" disabled={off || rows.length >= 30} onClick={() => add(rows.length)}>Add a step</Button>
        <span class="plan-gap" />
        <Button size="sm" kind="ghost" disabled={off} onClick={onCancel}>Cancel</Button>
        <Button type="submit" size="sm" kind="primary" disabled={off || !some}>Save steps</Button>
      </div>
    </form>
  );
}

/** What should be different, in the person's own words. */
function Words({ text, setText, off, onSend, onCancel }: { text: string; setText: (words: string) => void; off: boolean; onSend: (words: string) => void; onCancel: () => void }) {
  const composing = useRef(false);
  return (
    <form class="plan-revise" onSubmit={(e) => {
      e.preventDefault();
      const words = String(new FormData(e.currentTarget).get("feedback") ?? "").trim();
      if (words && !off && !composing.current) onSend(words);
    }}>
      <input class="inp" name="feedback" aria-label="What should change in the plan" placeholder="What should change?" value={text} maxLength={2000} disabled={off}
        ref={(el) => { if (el && !el.dataset.focused) { el.dataset.focused = "1"; el.focus(); } }}
        onInput={(e) => setText(e.currentTarget.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; setText(e.currentTarget.value); }}
        onKeyDown={(e) => {
          if (composing.current || e.isComposing || e.keyCode === 229) { if (e.key === "Escape") e.stopPropagation(); return; }
          if (e.key === "Enter" && e.repeat) e.preventDefault();
          if (e.key === "Escape") { e.stopPropagation(); onCancel(); }
        }} />
      <Button size="sm" kind="ghost" disabled={off} onClick={onCancel}>Cancel</Button>
      <Button type="submit" size="sm" kind="primary" disabled={off || !text.trim()}>Send</Button>
    </form>
  );
}
