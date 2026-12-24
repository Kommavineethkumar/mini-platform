// "Focus together at a time" (focusTogether.ts), inside "Focus together" under the timer: the plans that are coming, "I'm in", the
// small form that proposes one, and the one line for a plan whose time has come. None of it shows while the person's block runs.
import { Button, Chip, LinkButton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { timeOfDay } from "./BarDryRun";
import { useMinute } from "./BlockPlanView";
import { draftTime, justNow, newDraft, planLengths, PLANS_EACH, whenInLine, whenWords, WORDS_MAX, type PlanDraft, type PlanRow } from "./focusTogether";
import { people, peopleWords } from "./inFocus";
import { clashWords } from "./nextEvent";
import { timeInLine, useClash } from "./NextEventView";
import type { FocusTogether } from "./useFocusTogether";

/** How many plans show before "Show 2 more". */
const FEW = 3;
const FULL = { mine: `You have proposed ${PLANS_EACH} times, the most at once.`, all: "Enough plans are coming up here for now. Join one of them, or propose one later." };

const Names = ({ me, names }: { me: boolean; names: string[] }) => <>{people({ me, names }).map((p, i) => (p.name ? <bdi key={i}>{p.text}</bdi> : p.text))}</>;
const withWords = (r: PlanRow) => (r.names.length ? ` with ${peopleWords({ me: false, names: r.names })}` : "");

/** The plan whose time has come. One quiet line, one press, and it goes by itself. */
export function PlanDue({ row, mayWrite, onStart, onOut }: { row: PlanRow | undefined; mayWrite: boolean; onStart: (row: PlanRow) => void; onOut: (row: PlanRow) => void }) {
  const now = Date.now(), at = row && (justNow(row, now) ? "starts now" : `started at ${timeInLine(row.start)}`);
  // Said once for each plan, and once the empty line is there to say it, or a screen reader may miss it.
  const [say, setSay] = useState("");
  useEffect(() => { setSay(row ? `Your block${withWords(row)} ${at}.` : ""); }, [row?.key]);
  return <>
    <p class="sr-only" role="status">{say}</p>
    {row && <div class="coming-due" title={row.names.length > 3 ? row.names.join(", ") : undefined}>
      <span class="in-focus-line"><span class="in-focus-who">Your block{row.names.length > 0 && <> with <Names me={false} names={row.names} /></>} {at}</span>, and ends at {timeInLine(row.end)}</span>
      <span class="in-focus-acts">
        {mayWrite && <LinkButton tone="muted" label={`Not this time, take back that you are in for ${timeOfDay(row.start)}`} onClick={() => onOut(row)}>Not this time</LinkButton>}
        <Chip size="sm" icon="play" label={`Start your block${withWords(row)} until ${timeOfDay(row.end)}`} title={`Start your own block that ends at ${timeOfDay(row.end)}`} onClick={() => onStart(row)}>Start</Chip>
      </span>
    </div>}
  </>;
}

type Writing = PlanDraft & { problem?: string };

function ProposeForm({ draft, opened, lengths, coming, place, onChange, onSend, onClose }: {
  draft: Writing; /** Just now, by a press: the first field gets the keyboard. */ opened: boolean; lengths: number[]; coming: PlanRow[]; place: string;
  /** What changes, on top of what is written by then. Any problem said before goes with it. */ onChange: (patch: Partial<Writing>) => void; onSend: (start: number, d: PlanDraft) => void; onClose: () => void;
}) {
  const id = useId(), now = useMinute(true);
  const time = useRef<HTMLInputElement>(null), words = useRef<HTMLInputElement>(null), composing = useRef(false);
  useEffect(() => { if (opened) time.current?.focus(); }, []);
  const when = draftTime(draft, now), start = when?.start;
  const same = coming.find((r) => r.start === start && r.me) ?? coming.find((r) => r.start === start);
  const clash = useClash(start, (start ?? 0) + draft.minutes * 60_000);
  const send = () => {
    if (composing.current) return;
    const d: PlanDraft = { tomorrow: draft.tomorrow, minutes: draft.minutes, time: time.current?.value ?? draft.time, words: words.current?.value ?? draft.words }, at = draftTime(d, Date.now());
    if (!at) { onChange({ ...d, problem: "Choose a time." }); time.current?.focus(); return; }
    // The time can pass while the form is open: then it is tomorrow's, which the person has not seen yet.
    if (when && at.tomorrow !== when.tomorrow) { onChange({ ...d, tomorrow: true, problem: `${timeOfDay(at.start)} has passed today, so this is for tomorrow now. Change it, or propose it as it is.` }); time.current?.focus(); return; }
    onSend(at.start, d);
  };
  const enter = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!e.repeat) send(); } };
  const spare = WORDS_MAX - draft.words.length;
  return <fieldset class="note-box" aria-label="Propose a time to focus together"
    onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !composing.current) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    <div class="propose-row">
      <label>Time<input ref={time} class="inp" type="time" value={draft.time} aria-describedby={`${id}-d ${id}-c`} onInput={(e) => onChange({ time: e.currentTarget.value })} onKeyDown={enter} /></label>
      <label>Day<select class="inp" value={when?.tomorrow ?? draft.tomorrow ? "1" : "0"} onChange={(e) => onChange({ tomorrow: e.currentTarget.value === "1" })}>
        <option value="0" disabled={when?.passed}>Today</option>
        <option value="1">Tomorrow</option>
      </select></label>
      <label>Length<select class="inp" value={String(draft.minutes)} onChange={(e) => onChange({ minutes: Number(e.currentTarget.value) })}>
        {lengths.map((n) => <option key={n} value={String(n)}>{n} min</option>)}
      </select></label>
    </div>
    <div class="intention note-field">
      <input ref={words} aria-label="What for (optional)" placeholder="What for (optional)" dir="auto" autocomplete="off" enterkeyhint="send" maxLength={WORDS_MAX} value={draft.words}
        onInput={(e) => onChange({ words: e.currentTarget.value })}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; onChange({ words: e.currentTarget.value }); }} onKeyDown={enter} />
      {spare <= 15 && <span class="note-spare">{spare} left</span>}
    </div>
    <p id={`${id}-c`} class="note-line propose-clash" role="status">{same ? <><Names me={same.me} names={same.names} /> {same.me || same.names.length > 1 ? "are" : "is"} in for {timeInLine(same.start)} already.</> : clash ? clashWords(clash, timeInLine) : ""}</p>
    <p id={`${id}-d`} class="note-line">Everyone in <bdi>{place}</bdi> sees this with your name, and you are in. Nothing starts by itself.</p>
    {draft.problem && <p role="alert" class="note-line note-problem">{draft.problem}</p>}
    <div class="note-acts">
      <Button size="sm" onClick={send}>Propose</Button>
      <LinkButton tone="muted" onClick={onClose}>Cancel</LinkButton>
    </div>
  </fieldset>;
}

function WhoIsIn({ row, offline, place }: { row: PlanRow; offline: boolean; place: string }): ComponentChildren {
  if (row.waiting && offline) return <>You are in. The others see it when Mini can reach <bdi>{place}</bdi> again.</>;
  if (!row.names.length) return "Only you are in";
  return <><Names me={row.me} names={row.names} /> {row.me || row.names.length > 1 ? "are" : "is"} in</>;
}

export function ComingUp({ together, show, place, usual, lengths }: {
  together: FocusTogether;
  /** False while the person's block runs, and until that is known. What was being written is kept. */
  show: boolean;
  place: string;
  /** The length Start would use, and the person's saved ones. */
  usual: number;
  lengths: readonly number[];
}) {
  const { coming, mayWrite, full, offline } = together;
  const id = useId();
  const [all, setAll] = useState(false), shown = all ? coming : coming.slice(0, FEW);
  const [draft, setDraft] = useState<Writing>(), written = useRef(draft);
  written.current = draft;
  const [said, setSaid] = useState(""), [lost, setLost] = useState("");
  const box = useRef<HTMLDivElement>(null), back = useRef<number | "propose">();
  const now = Date.now(), when = (r: PlanRow) => whenInLine(r.start, now, timeOfDay);

  // The form, or a plan taken back, goes with the keyboard on it: the button that opened it, or the plan in its place, gets it.
  useLayoutEffect(() => {
    const to = back.current;
    if (to === undefined) return;
    if (to !== "propose") {
      const on = document.activeElement;
      if (on && on !== document.body) { if (!box.current?.contains(on)) back.current = undefined; return; }
      const rows = box.current?.querySelectorAll<HTMLElement>("li button"), next = rows?.[Math.min(to, rows.length - 1)];
      back.current = undefined;
      if (next) { next.focus(); return; }
    }
    if (draft) return;
    back.current = undefined;
    box.current?.querySelector<HTMLElement>(".propose-open button")?.focus();
  });

  // Who comes and goes in the person's own plans is said, politely; in others it only shows.
  const before = useRef<Map<string, PlanRow["others"]>>();
  useEffect(() => {
    const was = before.current, mine = coming.filter((r) => r.me);
    before.current = new Map(mine.map((r) => [r.key, r.others]));
    if (!was || !show) return;
    const words = mine.flatMap((r) => {
      const old = was.get(r.key);
      if (!old) return [];
      return [...r.others.filter((o) => !old.some((x) => x.id === o.id)).map((o) => `${o.name} is in for ${when(r)}.`),
        ...old.filter((o) => !r.others.some((x) => x.id === o.id)).map((o) => `${o.name} is not in for ${when(r)} any more.`)];
    });
    if (words.length) setSaid(words.slice(0, 2).join(" "));
  });

  const opened = useRef(false);
  useEffect(() => { opened.current = false; }, [show]);
  const close = () => { back.current = "propose"; setDraft(undefined); };
  const send = async (start: number, d: PlanDraft) => {
    if (full) { setDraft({ ...d, problem: FULL[full] }); return; }
    close(); setLost("");
    if (await together.propose({ start, minutes: d.minutes, words: d.words })) { setSaid(`Proposed for ${whenInLine(start, Date.now(), timeOfDay)}. You are in.`); return; }
    if (written.current) setLost("Your plan was not shared. Try again.");
    else setDraft({ ...d, problem: "Your plan was not shared. Try again." });
  };
  const press = async (r: PlanRow, i: number) => {
    setLost(""); setSaid("");
    if (r.start <= Date.now()) { together.look(); return; }
    const alone = r.me && !r.names.length, others = r.names.length === 1 ? `${r.names[0]} still is.` : "The others still are.";
    if (alone) back.current = i;
    if (await (r.me ? together.leave(r) : together.join(r))) setSaid(alone ? `Your plan for ${when(r)} is taken back.` : r.me ? `You are not in for ${when(r)} any more. ${others}` : "");
    else { back.current = undefined; setLost("That was not saved. Try again."); }
  };

  if (!show) return null;
  return <div ref={box} class="coming">
    <p class="sr-only" role="status">{said}</p>
    {coming.length > 0 && <>
      <h2 id={`${id}-h`}>Coming up</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul role="list" aria-labelledby={`${id}-h`}>
        {shown.map((r, i) => <li key={r.key} title={r.names.length > 2 ? r.names.join(", ") : undefined}>
          <span class="in-focus-line coming-line">
            <span><span class="in-focus-who">{whenWords(r.start, now, timeInLine)}</span>, <span class="in-focus-until">{r.minutes} min</span></span>
            {r.words && <bdi class="coming-words">{r.words}</bdi>}
            <span><WhoIsIn row={r} offline={offline} place={place} /></span>
          </span>
          {/* One button all along, so the keyboard stays on it when somebody else comes or goes. */}
          {mayWrite && (r.me && !r.names.length
            ? <Chip size="sm" label={`Take back your plan for ${when(r)}`} title="Nobody else is in, so the plan goes" onClick={() => void press(r, i)}>Take it back</Chip>
            : <Chip size="sm" {...(r.me ? { tone: "ok" } : {})} pressed={r.me} label={`I’m in for ${when(r)}, ${r.minutes} minutes, with ${peopleWords({ me: false, names: r.names })}`} title={r.me ? "You are in. Press to take it back" : "Say that you are in"} describedBy={r.me ? undefined : `${id}-d`} onClick={() => void press(r, i)}>I’m in</Chip>)}
        </li>)}
      </ul>
      {coming.length > FEW && <LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${coming.length - FEW} more`}</LinkButton>}
      {mayWrite && shown.some((r) => !r.me) && <p id={`${id}-d`} class="note-line coming-who">Being in shows everyone in <bdi>{place}</bdi> your name on that plan, and nothing about your timer.</p>}
    </>}
    {lost && <p role="alert" class="in-focus-note">{lost}</p>}
    {mayWrite && (draft
      ? <ProposeForm draft={draft} opened={opened.current} lengths={planLengths([...lengths, draft.minutes])} coming={coming} place={place} onChange={(patch) => setDraft((d) => (d ? { time: d.time, tomorrow: d.tomorrow, minutes: d.minutes, words: d.words, ...patch } : d))} onSend={(start, d) => void send(start, d)} onClose={close} />
      : full ? <p class="note-line coming-who">{FULL[full]}</p>
      : <p class="propose-open"><LinkButton tone="muted" icon="clock" onClick={() => { opened.current = true; setLost(""); setSaid(""); setDraft(newDraft(Date.now(), usual)); }}>Propose a time to focus together</LinkButton></p>)}
  </div>;
}
