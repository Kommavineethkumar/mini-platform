// Live sessions from the Schedule (Labs, `labsLiveAhead`; liveAhead.ts holds the rules). The live sessions planned in
// Schedule, on Creative's list before they start: a row of tickets that warm up as the start nears, who is going and a
// one-press answer, and a "starting now" bar over any screen when one you are expected at begins.
//
// Taken from the "Apps made together" prototype's build-along tile (a time, a host, who's going, I'm in) and pushed on: the
// ticket is a thing that changes with time. A fuse burns along its top through the last hour, the ticket breathes in the
// last ten minutes, and at the start it lights in its kind's colour and says Starting now. Saying you're in punches its stub
// and drops your face onto the pile. Reduced motion keeps every state and drops the movement (kit motion tokens).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, useCollabRoom } from "@mini/kit";
import { hopFrom } from "./hop";
import { isMiniError, mini } from "@mini/sdk";
import { isKind, KIND_ICON, KIND_LABEL, type Kind, type Person } from "./model";
import { KIND_KEY } from "./Home";
import { ME, useRoom } from "./rooms";
import {
  ANSWER_WORDS, ANSWERS, answersFor, expected, fuseOf, GOING_ROOM, goingId, goingWords, LIVE_AHEAD_ACTION, liveAheadLab, MINUTE,
  nudgeOf, nudgeWords, planParams, readAhead, readTold, SCHEDULE_APP, stubOf, TOLD_KEY, validGoing, warmthOf, whenWords, writeTold,
  type Ahead, type Answer, type Answers, type Going, type Nudge,
} from "./liveAhead";
import "./liveAhead.css";

/** Creative's `labsLiveAhead` switch, followed live. */
export function useLiveAheadLab(): boolean {
  const [on, setOn] = useState(() => { try { return liveAheadLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(liveAheadLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** Why the tickets could not be read, in a line; nothing while it works. */
type Reach = "ok" | "loading" | "pending" | "missing" | "unavailable" | "stale";
type Preview = { context: string | null; aheads: Ahead[]; reach: Reach };

const emptyPreview = (context: Preview["context"], reach: Reach = "loading"): Preview => ({ context, aheads: [], reach });

/** The observed context for a preview, not a permission check. Names are not identity. */
function previewContext(): string | null {
  try {
    const c = mini.context, s = mini.collab.scope();
    if (!c?.workspace || !s.key || c.workspace !== s.workspaceId) return null;
    if (s.kind === "personal") return c.account || c.org || c.project ? null : JSON.stringify([c.workspace, s.key, s.role]);
    if (!c.account || !c.org || !s.self?.id || c.account !== s.account || c.org !== s.orgId || c.project !== s.projectId) return null;
    return JSON.stringify([c.account, c.org, c.workspace, c.project, s.key, s.self.id, s.role]);
  } catch { return null; }
}

const interrupted = (e: unknown) => isMiniError(e) && (e.code === "network_error" || e.code === "timeout");
const scheduleReply = (output: unknown) => output !== null && typeof output === "object" &&
  "sessions" in output && Array.isArray(output.sessions);


export interface LiveAheadState {
  on: boolean;
  aheads: Ahead[];
  reach: Reach;
  me: Person;
  answersOf: (session: string) => Answers;
  /** Say in, maybe or out. Rejects when the room cannot be written. */
  answer: (a: Ahead, answer: Answer) => Promise<void>;
  /** Nobody here can write answers (a role that only reads). */
  readOnly: boolean;
  now: number;
}

/**
 * Ask Schedule what is planned, once a minute while Creative is on screen (and at once when the lab is turned on), and
 * follow the "going" room. Off, it asks nothing and opens nothing.
 */
export function useLiveAhead(on: boolean): LiveAheadState {
  const [preview, setPreview] = useState<Preview>(() => emptyPreview(null));
  const [now, setNow] = useState(() => Date.now());
  const context = previewContext();
  const { aheads, reach } = preview.context === context ? preview : emptyPreview(context);
  useEffect(() => {
    if (!on) { setPreview(emptyPreview(null)); return; }
    let live = true, revision = 0, here = previewContext();
    const observeContext = () => {
      const next = previewContext();
      if (!live || (next !== null && next === here)) return;
      here = next; revision++;
      setPreview(emptyPreview(next));
    };
    const ask = async () => {
      observeContext();
      const askedIn = here, request = ++revision;
      const current = () => live && request === revision && askedIn === previewContext();
      setNow(Date.now());
      try {
        const r = await mini.invoke(LIVE_AHEAD_ACTION, {}, { waitMs: 0 });
        if (!current()) return;
        if (r.status === "ok" && scheduleReply(r.output)) {
          setPreview({ context: askedIn, aheads: readAhead(r.output), reach: "ok" });
        } else {
          setPreview(emptyPreview(askedIn, r.status === "pending" ? "pending" : "missing"));
        }
      } catch (e) {
        if (!current()) return;
        setPreview((previous) => interrupted(e) && askedIn !== null && previous.context === askedIn && previous.aheads.length > 0
          ? { ...previous, reach: "stale" }
          : emptyPreview(askedIn, interrupted(e) ? "unavailable" : "missing"));
      }
    };
    let offScope: (() => void) | undefined, offContext: (() => void) | undefined;
    try { offScope = mini.collab.onScope(observeContext); } catch { /* an older host has no observed scope */ }
    try { offContext = mini.on("context", observeContext); } catch { /* an older host has no observed context */ }
    let stop: (() => void) | undefined;
    try { stop = mini.activeInterval(() => { void ask(); }, MINUTE, { immediate: true, resume: "always" }); } catch { void ask(); }
    return () => { live = false; offScope?.(); offContext?.(); stop?.(); };
  }, [on]);
  // The warmth moves by the second near the start: a light clock, only while a ticket is within the hour.
  const near = aheads.some((a) => { const w = warmthOf(a.opening.starts, a.opening.ends, now); return w === "hour" || w === "soon" || w === "now"; });
  useEffect(() => {
    if (!on || !near) return;
    try { return mini.activeInterval(() => setNow(Date.now()), 15_000, { resume: "always" }); } catch { return undefined; }
  }, [on, near]);

  const going = useRoom<Going>(on ? GOING_ROOM : null, validGoing);
  const gs = useCollabRoom<Going, unknown>(going.room);
  const me = going.room?.scope.self ?? ME;
  const answersOf = useMemo(() => {
    const cache = new Map<string, Answers>();
    return (session: string) => { let a = cache.get(session); if (!a) { a = answersFor(gs.entries, session, me); cache.set(session, a); } return a; };
  }, [gs.entries, me]);
  const answer = async (a: Ahead, ans: Answer) => {
    const room = going.room;
    if (!room || room.readOnly) throw new Error("Answers cannot be written here.");
    const who = { id: me.id, name: me.name.slice(0, 80) };
    await room.update(goingId(a.opening.session, who.id), { session: a.opening.session, who, answer: ans, at: Date.now() });
  };
  return { on, aheads, reach, me, answersOf, answer, readOnly: !going.room || gs.readOnly, now };
}

/** A face's colour, steady for a person: one of the kit's eight presence hues. */
function hueOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h) % 8;
}
const initials = (name: string) => {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? "?") + (w.length > 1 ? w[w.length - 1]?.[0] ?? "" : "")).toUpperCase();
};

const FACES = 4;

/** The pile of faces of the people who are in. A face that joins while you look drops in with a spring. */
function Faces({ people, me }: { people: Person[]; me: Person }) {
  const known = useRef<Set<string> | null>(null);
  const first = known.current === null;
  const shown = people.slice(-FACES).reverse();
  useEffect(() => { known.current = new Set(people.map((p) => p.id)); });
  if (people.length === 0) return null;
  return (
    <span class="ticket-faces" aria-hidden="true">
      {shown.map((p) => (
        <i key={p.id} class={`ticket-face${!first && !known.current?.has(p.id) ? " drop" : ""}`} data-peer-hue={hueOf(p.id)} data-me={p.id === me.id ? "" : undefined}>
          {initials(p.name)}
        </i>
      ))}
      {people.length > FACES && <i class="ticket-face more">+{people.length - FACES}</i>}
    </span>
  );
}

function Ticket({ a, i, st, onGo, punched, onAnswered }: { a: Ahead; i: number; st: LiveAheadState; onGo: (a: Ahead) => void; punched: boolean; onAnswered: (session: string, ans: Answer) => void }) {
  const { opening, host } = a;
  const { now, me } = st;
  const answers = st.answersOf(opening.session);
  const w = warmthOf(opening.starts, opening.ends, now);
  const { when, near } = whenWords(opening.starts, opening.ends, now);
  const stub = stubOf(opening.starts);
  const [changing, setChanging] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<Answer | null>(null);
  const hosting = host.id === me.id;
  const invited = !hosting && answers.mine === undefined && a.invited.includes(me.id);
  const titleId = `ticket-${opening.session}`;
  const say = async (ans: Answer) => {
    setBusy(ans); setProblem(null);
    try { await st.answer(a, ans); setChanging(false); onAnswered(opening.session, ans); } catch { setProblem("Your answer could not be saved. Try again."); }
    setBusy(null);
  };
  const lit = w === "now" || w === "on";
  const choices = !hosting && !st.readOnly && (answers.mine === undefined || changing) && !lit;
  return (
    <li class={`ticket ${opening.kind}`} data-warmth={w} data-mine={answers.mine} aria-labelledby={titleId}
      style={{ "--i": Math.min(i, 6), ...(w === "hour" || w === "soon" ? { "--fuse": fuseOf(opening.starts, now).toFixed(3) } : {}) }}>
      {(w === "hour" || w === "soon") && <span class="ticket-fuse" aria-hidden="true"><i /></span>}
      <div class="ticket-stub" aria-hidden="true">
        <span class="ticket-stub-day">{stub.weekday}</span>
        <span class="ticket-stub-date">{stub.day}</span>
        {answers.mine === "in" && <span class={`ticket-hole${punched ? " punch" : ""}`} />}
      </div>
      <div class="ticket-body">
        <p class="ticket-when">
          {lit ? <span class="ticket-live-dot" aria-hidden="true" /> : <Icon name="clock" size={12} />}
          <span>{when}</span><b class="ticket-near">{near}</b>
        </p>
        <h3 id={titleId} class="ticket-title">{opening.title}</h3>
        <p class="ticket-host muted">
          <span class="kind-chip"><Icon name={KIND_ICON[opening.kind]} size={12} />{KIND_LABEL[opening.kind]}</span>
          <span>{hosting ? "You're hosting" : `${host.name} hosts`}</span>
          {a.repeating && <span class="ticket-repeat">Repeats</span>}
        </p>
        <p class="ticket-going">
          <Faces people={answers.in} me={me} />
          <span class="ticket-going-words">{goingWords(answers, me)}</span>
          {invited && <span class="ticket-invited"><Icon name="bell" size={12} />You're invited</span>}
        </p>
        <div class="ticket-actions">
          {lit ? (
            <Button kind="primary" size="sm" class="ticket-go" onClick={(e: MouseEvent) => { hopFrom((e.currentTarget as HTMLElement).closest(".ticket")); onGo(a); }}><Icon name="play" size={12} />{w === "now" ? "Go in" : "Hop in"}</Button>
          ) : choices ? (
            <fieldset class="ticket-answers">
              <legend class="sr-only">{`Are you going to ${opening.title}?`}</legend>
              {ANSWERS.map((ans) => (
                <Button key={ans} kind={ans === "in" ? "primary" : "ghost"} size="sm" pressed={answers.mine === ans} busy={busy === ans} disabled={busy !== null}
                  class={`ticket-answer ${ans}`} onClick={() => { void say(ans); }}>{ans === "in" && <Icon name="check" size={12} />}{ANSWER_WORDS[ans]}</Button>
              ))}
              {changing && <IconButton icon="x" size={12} label="Keep my answer" onClick={() => setChanging(false)} />}
            </fieldset>
          ) : (
            <>
              {answers.mine && <span class={`ticket-mine ${answers.mine}`}>{answers.mine === "in" ? <><Icon name="check" size={12} />You're in</> : ANSWER_WORDS[answers.mine]}</span>}
              {answers.mine && !st.readOnly && <Button kind="ghost" size="sm" class="ticket-change" onClick={() => setChanging(true)}>Change</Button>}
              {(w === "soon" && expected(a, answers, me)) && <Button size="sm" class="ticket-early" onClick={(e: MouseEvent) => { hopFrom((e.currentTarget as HTMLElement).closest(".ticket")); onGo(a); }}>Go in early</Button>}
            </>
          )}
        </div>
        {problem && <p class="ticket-problem" role="alert"><Icon name="warn" size={12} />{problem}</p>}
      </div>
    </li>
  );
}

function rememberedKind(): Kind {
  try { const k = localStorage.getItem(KIND_KEY); if (isKind(k)) return k; } catch { /* storage off */ }
  return "brainstorm";
}

/** Open Schedule's New event form with Live in Mini on; nothing is planned until the person saves it there. */
export function planLive(kind: Kind = rememberedKind()): void {
  try { mini.ui.openView({ app: SCHEDULE_APP, view: "main", params: planParams(kind) }); } catch { /* a host without views */ }
}

/**
 * The tickets, for the top of the list. Sessions already on the list's "On now" are left to it once they have been on
 * for a while; until then the ticket is the clearer way in.
 */
export function LiveTickets({ st, onGo, listedNow, canPlan }: { st: LiveAheadState; onGo: (a: Ahead) => void; listedNow: ReadonlySet<string>; canPlan: boolean }) {
  const [punched, setPunched] = useState<ReadonlySet<string>>(() => new Set());
  const shown = st.aheads.filter((a) => {
    const w = warmthOf(a.opening.starts, a.opening.ends, st.now);
    return w !== "over" && !(w === "on" && listedNow.has(a.opening.session));
  });
  if (!st.on) return null;
  const quiet = st.reach === "missing" ? "Planned live sessions show here once Schedule is installed and turned on."
    : st.reach === "pending" ? "Allow Creative to read Schedule's live sessions in Requests, and they show here."
    : st.reach === "stale" || st.reach === "unavailable" ? "Couldn’t refresh live sessions from Schedule."
    : null;
  const stale = shown.length > 0 && st.reach === "stale";
  return (
    <section class="live-ahead" aria-label="Live sessions from the Schedule">
      <div class="live-ahead-head">
        <h2><Icon name="cal" size={14} />Coming up live{shown.length > 0 && <span class="section-count" aria-hidden="true">{shown.length}</span>}</h2>
        <span class="grow" />
        {canPlan && <Button kind="ghost" size="sm" class="live-ahead-plan" onClick={() => planLive()}><Icon name="plus" size={12} />Plan a live session</Button>}
      </div>
      <p role="status" class={stale ? "live-ahead-empty muted" : "sr-only"}>{stale ? "Couldn’t refresh Schedule. These previews are from the last successful read." : ""}</p>
      {shown.length > 0 ? (
        <ul class="tickets">
          {shown.map((a, i) => <Ticket key={a.opening.session} a={a} i={i} st={st} onGo={onGo} punched={punched.has(a.opening.session)}
            onAnswered={(s, ans) => { if (ans === "in") setPunched((p) => new Set(p).add(s)); }} />)}
        </ul>
      ) : (
        <p class="live-ahead-empty muted">{quiet ?? (st.reach === "loading" ? "Looking at the Schedule…" : "No live sessions planned in the next two weeks. Plan one, and people can say they're coming before it starts.")}</p>
      )}
    </section>
  );
}

/** Which nudges were already shown on this device, kept for a day. */
function useTold(): [ReadonlyMap<string, number>, (key: string) => void] {
  const [told, setTold] = useState<ReadonlyMap<string, number>>(() => { try { return readTold(localStorage.getItem(TOLD_KEY), Date.now()); } catch { return new Map(); } });
  const tell = (key: string) => setTold((t) => {
    const next = new Map(t).set(key, Date.now());
    try { localStorage.setItem(TOLD_KEY, writeTold(next)); } catch { /* this view still remembers */ }
    return next;
  });
  return [told, tell];
}

/**
 * The quiet note five minutes before, and the clear "starting now" moment when it begins: a bar that comes down over any
 * screen of Creative, once per session start, with one press straight in. The session you are already in is left alone.
 */
export function StartingNow({ st, inSession, onGo }: { st: LiveAheadState; inSession?: string; onGo: (a: Ahead) => void }) {
  const [told, tell] = useTold();
  const [leaving, setLeaving] = useState<string | null>(null);
  const nudge: Nudge | null = st.on ? nudgeOf(st.aheads, st.answersOf, st.me, st.now, new Set(told.keys()), inSession) : null;
  // The reminder and the start of the same session are one bar: when the reminder turns into the start, the bar stays put
  // and its bell turns into the live dot, instead of a second bar dropping in.
  const lastKind = useRef<{ session: string; kind: Nudge["kind"] } | null>(null);
  const session = nudge?.ahead.opening.session;
  const turned = !!nudge && nudge.kind === "start" && lastKind.current?.session === session && lastKind.current?.kind === "remind";
  useEffect(() => { lastKind.current = nudge && session ? { session, kind: nudge.kind } : null; }, [session, nudge?.kind]);
  // A dismissed bar slides back up before it is told, so it leaves the way it came; a press of Go in goes straight in.
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => { tell(leaving); setLeaving(null); }, 400);
    return () => clearTimeout(t);
  }, [leaving]);
  if (!nudge) return null;
  const words = nudgeWords(nudge, st.answersOf(nudge.ahead.opening.session), st.me, st.now);
  const start = nudge.kind === "start";
  const out = leaving === nudge.key;
  const done = () => { if (out) { tell(nudge.key); setLeaving(null); } };
  return (
    <div key={`bar-${session}`} class={`starting-now ${nudge.ahead.opening.kind}${turned ? " turned" : ""}${out ? " leaving" : ""}`} data-kind={nudge.kind}
      role={start ? "alert" : "status"} onAnimationEnd={(e) => { if (e.target === e.currentTarget && e.animationName === "starting-now-out") done(); }}>
      <span class="starting-now-glow" aria-hidden="true" />
      <span key={nudge.kind} class="starting-now-mark" aria-hidden="true">{start ? <span class="ticket-live-dot" /> : <Icon name="bell" size={14} />}</span>
      <span class="starting-now-words">
        <b>{words.head}</b>
        <span class="muted">{words.sub}</span>
      </span>
      <Button kind={start ? "primary" : "ghost"} size="sm" class="starting-now-go" disabled={out} onClick={(e: MouseEvent) => { tell(nudge.key); hopFrom((e.currentTarget as HTMLElement).closest(".starting-now")); onGo(nudge.ahead); }}>
        <Icon name="play" size={12} />{start ? "Go in" : "Go in early"}
      </Button>
      <IconButton icon="x" size={14} label={start ? "Not now" : "Dismiss"} disabled={out} onClick={() => setLeaving(nudge.key)} />
    </div>
  );
}
