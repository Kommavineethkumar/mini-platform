// Park a thought (Labs): the field under a running timer, and the list once no block runs.
import { mini } from "@mini/sdk";
import { LinkButton } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { actionIds, placeOf, samePlace } from "./focusTasks";
import { MAKE_ACTION, makeInput, makeKey, readFailure, readMade, THOUGHT_MAX, type Made, type Make, type Thought } from "./parkedThoughts";
import type { Parked } from "./useParked";

const FIRST = 3, MORE = 10;
/** How long "Parked" stays beside the count. */
const SAID_MS = 2500;
/** How long a press waits for the person's own answer when a rule of theirs asks first. */
const ASK_MS = 10 * 60_000;

function Unsaved({ parked }: { parked: Parked }) {
  const first = parked.unsaved[0];
  if (!first) return null;
  const more = parked.unsaved.length - 1;
  return <p class="lab-line" role="alert">
    “{first.thought.text}”{more > 0 ? ` and ${more} more` : ""} {more > 0 ? "are" : "is"} not parked yet. {first.why} <LinkButton size="inline" onClick={() => void parked.retry()}>Try again</LinkButton>
  </p>;
}

/** One line to put aside without leaving the block. It shows how many wait, never which. */
export function ParkField({ parked }: { parked: Parked }) {
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const [said, setSaid] = useState(0);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(0), SAID_MS);
    return () => clearTimeout(t);
  }, [said]);
  const park = () => {
    const text = input.current?.value ?? parked.draft;
    if (composing.current || !text.trim()) return;
    parked.setDraft("");
    void parked.park(text).then((kept) => { if (kept && alive.current) setSaid((n) => n + 1); });
  };
  const n = parked.thoughts.length;
  return <div class="park">
    <div class="intention park-field">
      <input ref={input} aria-label="Park a thought" placeholder="Park a thought" enterkeyhint="done" autocomplete="off" maxLength={THOUGHT_MAX} value={parked.draft}
        onInput={(e) => parked.setDraft(e.currentTarget.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; parked.setDraft(e.currentTarget.value); }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && !composing.current) { e.preventDefault(); if (!e.repeat) park(); } }} />
      {parked.draft.trim() && <LinkButton tone="muted" onClick={() => { park(); input.current?.focus(); }}>Park</LinkButton>}
    </div>
    <p class="park-line">
      <span role="status">{said > 0 && <span key={said} class="park-said">Parked</span>}</span>
      {n > 0 && <span>{n} {n === 1 ? "thought" : "thoughts"} waiting</span>}
    </p>
    <Unsaved parked={parked} />
  </div>;
}

type Busy = { id: string; make: Make; asking?: boolean };
const PLACE: Record<Make, string> = { task: "the Team board", note: "Notes" };
const quote = (t: Thought) => `“${t.text.length > 40 ? `${[...t.text].slice(0, 39).join("").trimEnd()}…` : t.text}”`;

/** The thoughts that wait, with what can be done with each. Shown only while no block runs. */
export function ParkedList({ parked, workspace, project, shared }: { parked: Parked; workspace: string; project?: string; shared: boolean }) {
  const [can, setCan] = useState<Make[]>([]);
  const [shown, setShown] = useState(FIRST);
  const [busy, setBusy] = useState<Busy[]>([]);
  const [line, setLine] = useState("");
  const [problem, setProblem] = useState("");
  /** A thought whose last attempt ended with no word on whether it was made: the person looks, and may make it anyway. */
  const [doubt, setDoubt] = useState<{ t: Thought; make: Make; next: number }>();
  const [cleared, setCleared] = useState<Thought[]>([]);
  // A line that was half written when the block ended is still here to finish.
  const [unfinished] = useState(() => parked.draft.trim() !== "");
  const list = useRef<HTMLUListElement>(null);
  const undo = useRef<HTMLParagraphElement>(null);
  const next = useRef<{ index: number; id?: string; act: string }>();
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const any = parked.thoughts.length > 0;
  useEffect(() => {
    if (!any) return;
    let current = true;
    // Only what an installed app can do is offered, and Mini is asked which before anything is.
    const ask = () => Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null)
      .then((ids) => { if (current) setCan((["task", "note"] as const).filter((m) => ids?.has(MAKE_ACTION[m]))); });
    void ask();
    const off = mini.on("visibility", (v: boolean) => { if (v) void ask(); });
    return () => { current = false; off(); };
  }, [any, workspace, project]);

  // A row that goes takes its focus with it: the same button of the row now in its place gets it, else the way back.
  useLayoutEffect(() => {
    const n = next.current;
    if (!n) return;
    next.current = undefined;
    const rows = list.current?.querySelectorAll<HTMLElement>("li");
    const row = (n.id && document.getElementById(`parked-${n.id}`)?.closest<HTMLElement>("li")) || rows?.[Math.min(n.index, rows.length - 1)];
    (row?.querySelector<HTMLElement>(`[data-act="${n.act}"] button`) ?? row?.querySelector<HTMLElement>("button") ?? undo.current?.querySelector<HTMLElement>("button"))?.focus();
  });
  const leaving = (t: Thought, act: string) => {
    const index = parked.thoughts.findIndex((x) => x.id === t.id);
    if (list.current?.querySelectorAll("li")[index]?.contains(document.activeElement)) next.current = { index, act };
  };

  const clear = async (t: Thought) => {
    setProblem(""); setLine(`Cleared ${quote(t)}.`);
    leaving(t, "clear");
    setCleared((c) => [...c, t]);
    if (await parked.remove(t.id) || !alive.current) return;
    setCleared((c) => c.filter((x) => x.id !== t.id));
    setLine(""); setProblem(`${quote(t)} could not be cleared.`);
  };
  const bringBack = async () => {
    const t = cleared[cleared.length - 1];
    if (!t) return;
    setProblem("");
    const kept = await parked.putBack(t);
    if (!alive.current) return;
    if (!kept) { setProblem(`${quote(t)} could not be brought back.`); return; }
    setCleared((c) => c.filter((x) => x.id !== t.id));
    setLine(`${quote(t)} is back.`);
    // Undo goes away with the last one, so focus goes to what came back.
    if (cleared.length === 1) next.current = { index: 0, id: t.id, act: "clear" };
  };
  const copy = async (t: Thought) => {
    setProblem(""); setLine("");
    const ok = await copyText(t.text);
    if (!alive.current) return;
    if (ok) setLine(`Copied ${quote(t)}.`); else setProblem(`${quote(t)} could not be copied.`);
  };

  const make = async (t: Thought, kind: Make) => {
    if (parked.making.has(t.id)) return;
    parked.making.add(t.id);
    setProblem(""); setLine(""); setDoubt(undefined);
    setBusy((b) => [...b, { id: t.id, make: kind }]);
    const place = placeOf(mini.context), until = Date.now() + ASK_MS;
    const still = () => alive.current && samePlace(place, placeOf(mini.context));
    const send = (attempt: number): Promise<Made> => mini.cap("actions.invoke", "invoke", {
      action: MAKE_ACTION[kind], input: makeInput(kind, t.text, workspace), waitMs: 0, idempotencyKey: makeKey(kind, t.id, attempt),
    }).then(readMade, readFailure);
    let end: Made | undefined, last = 0;
    // Each attempt has its own key; one that failed is known to have made nothing before the next is sent.
    // It goes on from the ones that failed here before: their keys belong to the board that was in front then.
    const tried = `${kind}:${t.id}`, first = parked.failedTries.get(tried) ?? 0;
    for (let attempt = first; attempt < first + 20 && still(); ) {
      last = attempt;
      const got = await send(attempt);
      if (got.is === "again") { attempt++; continue; }
      if (got.is === "refused") parked.failedTries.set(tried, attempt + 1);
      if (got.is !== "ask") { end = got; break; }
      if (alive.current) setBusy((b) => b.map((x) => (x.id === t.id ? { ...x, asking: true } : x)));
      const answer = await answerTo(got.request, () => still() && Date.now() < until);
      if (answer !== "allowed") { end = { is: "refused", message: answer === "denied" ? "You did not allow it." : "It was not answered in time." }; break; }
    }
    parked.making.delete(t.id);
    if (end?.is === "made") {
      // Whatever happens to the saved list, this thought is not offered again while Focus is open, and Mini's receipt stops a
      // second one after that.
      if (alive.current) leaving(t, kind);
      parked.hide(t.id);
      void parked.remove(t.id).then((ok) => { if (!ok) parked.hide(t.id); });
    }
    if (!alive.current) return;
    setBusy((b) => b.filter((x) => x.id !== t.id));
    if (end?.is === "made") setLine(kind === "task" ? `${quote(t)} is on the Team board.` : `${quote(t)} is in Notes.`);
    else if (end?.is === "unsure") {
      setProblem(`Mini could not confirm ${quote(t)}. Look in ${PLACE[kind]} before you try again.`);
      if (end.over) setDoubt({ t, make: kind, next: last + 1 });
    }
    else if (end?.is === "refused") setProblem(`${kind === "task" ? "The task was not made" : "The note was not kept"}: ${end.message}`);
  };

  const rest = parked.thoughts.length - shown;
  if (!any && !cleared.length && !line && !problem && !unfinished && !parked.failed && !parked.unsaved.length) return null;
  return <section class="recent parked" aria-labelledby="parked-h">
    <h2 id="parked-h">Parked thoughts</h2>
    {unfinished && <ParkField parked={parked} />}
    {!unfinished && <Unsaved parked={parked} />}
    {parked.failed && <p class="lab-line">Your parked thoughts could not be read. <LinkButton size="inline" onClick={parked.reload}>Try again</LinkButton></p>}
    {any && <ul ref={list}>
      {parked.thoughts.slice(0, shown).map((t) => {
        const now = busy.find((b) => b.id === t.id), textId = `parked-${t.id}`;
        const button = (act: string, label: string, onClick: () => void) => {
          const mine = now?.make === act;
          return <span data-act={act}><LinkButton tone="muted" describedBy={textId} busy={mine} disabled={!!now && !mine} onClick={onClick}>{mine ? now.asking ? "Waiting for your answer…" : act === "task" ? "Making the task…" : "Keeping the note…" : label}</LinkButton></span>;
        };
        return <li key={t.id}>
          <span id={textId} class="parked-t">{t.text}</span>
          <span class="parked-acts">
            {can.includes("task") && button("task", "Make it a task", () => void make(t, "task"))}
            {can.includes("note") && button("note", "Keep as a note", () => void make(t, "note"))}
            {button("copy", "Copy", () => void copy(t))}
            {button("clear", "Clear", () => void clear(t))}
          </span>
        </li>;
      })}
    </ul>}
    {rest > 0 && <LinkButton tone="muted" onClick={() => { next.current = { index: shown, act: "none" }; setShown(shown + MORE); }}>Show more</LinkButton>}
    {any && shared && can.includes("task") && <p class="parked-note">A task goes on the Team board, where others in this workspace can see it.</p>}
    <p class="parked-said" ref={undo}><span role="status">{line}</span>{cleared.length > 0 && <LinkButton onClick={() => void bringBack()}>Undo clear</LinkButton>}</p>
    {problem && <p role="alert" class="error">{problem}</p>}
    {problem && doubt && parked.thoughts.some((t) => t.id === doubt.t.id) && <p class="lab-line">Not there? <LinkButton size="inline" onClick={() => { parked.failedTries.set(`${doubt.make}:${doubt.t.id}`, doubt.next); void make(doubt.t, doubt.make); }}>{doubt.make === "task" ? "Make the task again" : "Keep the note again"}</LinkButton></p>}
  </section>;
}

/** The person's own answer to a request, or "none" when it ran out or `waiting` says to stop. */
async function answerTo(request: string, waiting: () => boolean): Promise<"allowed" | "denied" | "none"> {
  while (waiting()) {
    const r = await mini.cap<{ status?: unknown }>("actions.invoke", "wait", { request, timeoutMs: 25_000 }).catch(() => undefined);
    if (r?.status === "allowed" || r?.status === "denied") return r.status;
    if (r?.status !== "pending") return "none";
  }
  return "none";
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* a frame without the clipboard permission: the older way */ }
  const area = document.createElement("textarea"), had = document.activeElement;
  area.value = text;
  area.setAttribute("aria-hidden", "true");
  area.className = "sr-only";
  document.body.append(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { /* not copied */ }
  area.remove();
  if (had instanceof HTMLElement) had.focus();
  return ok;
}
