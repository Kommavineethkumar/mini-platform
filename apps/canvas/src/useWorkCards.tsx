// Steering the Agent from its cards on a board (workCards.ts): the buttons under one selected card, and the small panel to answer or to tell
// it something. Everything goes through what the Agent has for its own window (pause, steer, cancel, its panel), and an answer goes to Mini
// itself (askShell.ts), which checks it. A setup's card starts a new chat as a draft: nothing is sent until the person sends it there.
//
// An arrow from a note to a card brings the note's words, and one from other work brings its result. Nothing goes by itself: the button
// says how many there are, and a press sends them once. A result is somebody's writing, so it goes as material and not as an order.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field } from "@mini/kit";
import { mini, type Kv } from "@mini/sdk";
import { isGoing, type WorkRow } from "@mini/types/agentWork";
import { askShell, type AskShell } from "./askShell";
import type { ContextRow } from "./BoardContextMenu";
import type { Doc, ShapeId } from "./model";
import type { Way } from "./ThingWays";
import { broughtTo, partsOf, PART_WORDS, saidOf, sendWords, workThing, type Brought } from "./workCards";
import { type SetupThing, type Thing, type ThingState, type WorkPart, type WorkThing } from "./things";

export const STEER = "agent.run.steer.v1", PAUSE = "agent.run.pause.v1", CANCEL = "agent.run.cancel.v1", SET = "agent.work.set.v1";
const ASK_AGENT = "ask.agent" as const;
/** What was sent to which card, by a short mark: the same words go once. */
const SENT_KEY = "mini.canvas.workcards.sent.v1", SENT_MAX = 400;
const TIMES: readonly { minutes: number | null; label: string }[] = [{ minutes: 0, label: "No time for questions" }, { minutes: 5, label: "5 minutes for questions" }, { minutes: 15, label: "15 minutes for questions" }, { minutes: null, label: "As long as it takes" }];

export interface WorkCardsHost {
  doc: Doc;
  /** The one selected card, when it is one of the Agent's. */
  picked: { id: ShapeId; thing: WorkThing | SetupThing } | null;
  state(t: Thing): ThingState | undefined;
  /** Reads these cards again now. */
  again(): void;
  readOnly: boolean;
  open(t: Thing): void;
  /** Puts these beside the card, as one step of Undo. */
  beside(card: ShapeId, things: readonly Thing[], words: string): boolean;
  wordsOf(id: ShapeId): string;
  kv: Kv | undefined;
  say(text: string, ok: boolean): void;
  focus(): void;
  call?: (action: string, input: object) => Promise<unknown>;
  shell?: AskShell;
  newId?: () => string;
}
export interface WorkCardsNow { ways: Way[]; rows: ContextRow[]; node: ComponentChildren; /** Starts a chat by this setup. */ start(t: SetupThing, card: ShapeId | null): void }

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
let seq = 0;

export function useWorkCards(host: WorkCardsHost): WorkCardsNow {
  const live = useRef(host);
  live.current = host;
  const shell = useRef<AskShell | null>(null);
  const [panel, setPanel] = useState<{ thing: WorkThing; what: "answer" | "tell" } | null>(null);
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { void host.kv?.get<unknown>(SENT_KEY).then((v) => { if (Array.isArray(v)) setSent((was) => new Set([...v.filter((x): x is string => typeof x === "string"), ...was])); }).catch(() => {}); }, [host.kv]);
  // Asked to pause and not there yet: it holds at its next step, or once its question is answered. Until then "Go on" takes the pause back.
  const [holding, setHolding] = useState<ReadonlySet<string>>(new Set());
  const hold = (run: string, on: boolean) => setHolding((was) => { const next = new Set(was); if (on) next.add(run); else next.delete(run); return next; });
  const call = (action: string, input: object): Promise<unknown> => (live.current.call ? live.current.call(action, input) : mini.call<unknown>(action, input, { timeoutMs: 15_000 }));
  const failed = () => live.current.say("The Agent could not be reached. Try again, or open the chat.", false);
  const rowOf = (t: Thing | undefined): WorkRow | undefined => { const s = t && live.current.state(t); return s?.is === "known" ? s.work : undefined; };

  const act = async (action: string, input: object, words: string): Promise<boolean> => {
    try {
      const out = rec(await call(action, input));
      if (out.steered === false || out.cancelled === false || out.requested === false || out.ok === false) { live.current.say(typeof out.reason === "string" && /\s/.test(out.reason) ? out.reason : "It is not working on this any more. Open the chat to go on.", false); live.current.again(); return false; }
      live.current.say(words, true);
      live.current.again();
      return true;
    } catch { failed(); return false; }
  };
  const tell = (w: WorkRow, text: string, file?: { name: string; text: string }) =>
    act(STEER, { task: w.run, id: live.current.newId?.() ?? `board${Date.now().toString(36)}${++seq}`, text, ...(file ? { file } : {}) }, w.stands === "paused" ? "It reads this when it goes on." : "It reads this at its next step.");
  const mark = (of: string, b: readonly Brought[]) => {
    const next = new Set([...sent, ...b.map((x) => `${of}:${x.mark}`)]);
    setSent(next);
    void live.current.kv?.set(SENT_KEY, [...next].slice(-SENT_MAX)).catch(() => { /* asked again next time */ });
  };
  const brought = (id: ShapeId, of: string): Brought[] => broughtTo(host.doc, id, { wordsOf: host.wordsOf, work: rowOf }).filter((b) => !sent.has(`${of}:${b.mark}`));
  const send = async (w: WorkRow, b: readonly Brought[]) => {
    const said = saidOf(b), results = b.filter((x) => x.of), file = results.length ? { name: results.length === 1 ? `Result of ${results[0]!.of}`.slice(0, 200) : "Results from the board", text: results.map((x) => `${x.of}\n${x.words}`).join("\n\n").slice(0, 40_000) } : undefined;
    if (await tell(w, said || "Use what came of the other work, given on the board.", file)) mark(w.chat, b);
  };
  const start = (t: SetupThing, card: ShapeId | null) => {
    const b = card ? broughtTo(live.current.doc, card, { wordsOf: live.current.wordsOf, work: rowOf }) : [], results = b.filter((x) => x.of);
    // `chat` and `bySetup` are the Agent's own (its launch.ts): a new chat, with this setup, as a draft. A hand-off always has words; `blank` says that these are none.
    const said = saidOf(b), data = { chat: "new", bySetup: t.id, prompt: said || `New task: ${t.title}`, ...(said ? {} : { blank: true }), ...(results.length ? { attachments: results.slice(0, 5).map((x) => ({ kind: "text", title: `Result of ${x.of}`.slice(0, 60), text: x.words })) } : {}) };
    void mini.intents.send({ intent: ASK_AGENT, data }).then((r) => { if (!r.ok) failed(); }, failed);
  };

  const picked = host.picked, t = picked?.thing, w = t?.kind === "work" ? rowOf(t) : undefined, st = t && host.state(t), ways: Way[] = [], rows: ContextRow[] = [];
  if (picked && t?.kind === "setup" && st?.is === "known") {
    const n = broughtTo(host.doc, picked.id, { wordsOf: host.wordsOf, work: rowOf }).length, label = "New task";
    ways.push({ key: "start", label, name: `${label} with ${st.title}${n ? `, starting from ${n} connected` : ""}`, icon: "plus", rank: 0, press: () => start(t, picked.id) });
    rows.push({ label: "New task…", icon: "plus", run: () => start(t, picked.id) });
    if (!t.part && st.setup?.learned.length && !host.readOnly) rows.push({ label: "Take out what it learned", icon: "copy", run: () => { live.current.beside(picked.id, [{ ...t, part: "learned" }], "What it learned is on the board."); } });
  }
  if (picked && t?.kind === "work" && w) {
    const thing = t, going = isGoing(w) && !!w.run, more: ContextRow[] = [];
    if (w.stands === "asks") {
      const review = w.review, press = review && !w.ask ? () => { (shell.current ??= live.current.shell ?? askShell()).review(review.request); } : w.ask && !w.ask.elsewhere ? () => setPanel({ thing, what: "answer" }) : () => live.current.open(thing);
      const label = review && !w.ask ? "Review…" : w.ask && !w.ask.elsewhere ? "Answer…" : "Answer in the chat";
      ways.push({ key: "answer", label, name: `${label.replace("…", "")}: ${w.title}`, rank: 0, press }); rows.push({ label, icon: "chat", run: press });
    }
    if (going) {
      const b = brought(picked.id, w.chat), label = b.length ? sendWords(b) : "Tell it…";
      const press = b.length ? () => { void send(w, b); } : () => setPanel({ thing, what: "tell" });
      if (thing.part !== "time" && thing.part !== "choices") ways.push({ key: "tell", label, name: `${label.replace("…", " something")}: ${w.title}`, rank: b.length ? 1 : 3, press });
      rows.push({ label, icon: "send", run: press });
      more.push({ label: "Tell it…", ...(b.length ? {} : { unless: "tell" }), run: () => setPanel({ thing, what: "tell" }) });
      const run = w.run!;
      more.push(w.stands === "paused" || holding.has(run) ? { label: "Go on", run: () => { hold(run, false); void act(PAUSE, { task: run, resume: true }, "It goes on."); } }
        : { label: "Pause", run: () => { void act(PAUSE, { task: run }, w.stands === "asks" ? "It pauses once you have answered." : "It pauses after this step.").then((ok) => { if (ok) hold(run, true); }); } }, { label: "Stop", run: () => { void act(CANCEL, { task: w.run }, "It is stopping."); } });
    }
    if (thing.part === "time" || (!thing.part && w.setup && going)) {
      const choices = TIMES.map((x): ContextRow => ({ label: x.label, now: w.minutes === x.minutes, run: () => { void act(SET, { chat: w.chat, minutes: x.minutes }, "It asks no more than fits in that."); } }));
      if (thing.part) ways.push({ key: "time", label: "Your time", name: `Your time for the questions of ${w.title}`, menu: "Your time for its questions", rank: 0, choices });
      rows.push({ label: "Your time…", icon: "clock", run: () => {}, choices });
    }
    const other = w.ways.flatMap((c) => c.others.map((o): ContextRow => ({ label: `Use ${o}`, sub: `in place of ${c.text}`, run: () => { void act(SET, { chat: w.chat, choose: { id: c.id, to: o } }, going ? `It changes to ${o} at its next step.` : `Noted: ${o}. It goes by that from its next task here.`); } }))).slice(0, 10);
    if (other.length && (thing.part === "choices" || !thing.part)) {
      if (thing.part) ways.push({ key: "choices", label: "Choose another", name: `Choose another way for ${w.title}`, menu: "Another way", rank: 0, choices: other });
      rows.push({ label: "Choose another way…", icon: "columns", run: () => {}, choices: other });
    }
    if (!thing.part && !host.readOnly) {
      const parts = partsOf(w), out = (list: readonly WorkPart[], said: string) => () => { live.current.beside(picked.id, list.map((p) => workThing({ chat: w.chat, title: w.title }, thing.place, p)), said); };
      const choices = [...(parts.length > 1 ? [{ label: "Every part", run: out(parts, "Its parts are on the board.") }] : []), ...parts.map((p) => ({ label: PART_WORDS[p], run: out([p], `“${PART_WORDS[p]}” is on the board.`) }))];
      if (choices.length) { ways.push({ key: "parts", label: "Take out…", name: `Take out a part of ${w.title} as a card of its own`, menu: "As a card of its own", rank: going ? 5 : 2, choices }); rows.push({ label: "Take out a part…", icon: "copy", run: () => {}, choices }); }
    }
    if (more.length) { ways.push({ key: "more", label: "More", name: `Pause, stop and more for ${w.title}`, menu: "More", rank: 2, choices: [...more, { label: "Open chat", unless: "open", run: () => live.current.open(thing) }] }); rows.push(...more.filter((m) => m.label !== "Tell it…" || rows.every((r) => r.label !== m.label)).map((m) => ({ ...m, icon: { Pause: "pause", Stop: "stop", "Go on": "play" }[m.label] ?? "chat" }))); }
  }

  // Once it holds, the card says so itself.
  const held = w?.stands === "paused" && w.run && holding.has(w.run) ? w.run : undefined;
  useEffect(() => { if (held) hold(held, false); }, [held]);

  const shown = panel && rowOf(panel.thing);
  // What it asked is settled, or it is over: there is nothing to answer or tell any more.
  const stays = !!shown && (panel?.what === "answer" ? !!shown.ask : isGoing(shown));
  useEffect(() => { if (panel && !stays) setPanel(null); }, [panel, stays]);
  const close = () => { setPanel(null); live.current.focus(); };
  const node = panel && shown && stays ? (
    <WorkSay key={`${panel.what}:${shown.chat}:${shown.ask?.request ?? ""}`} w={shown} what={panel.what} onClose={close}
      answer={async (reply) => { const out = await (shell.current ??= live.current.shell ?? askShell()).answer(shown.ask!.request, reply); if (out.ok) { live.current.say("Got it. It goes on from there.", true); live.current.again(); close(); return null; } return out.error; }}
      tell={async (text) => { if (await tell(shown, text)) close(); return null; }} onChat={() => { close(); live.current.open(panel.thing); }} />
  ) : null;
  return { ways, rows, node, start };
}

function WorkSay({ w, what, answer, tell, onClose, onChat }: { w: WorkRow; what: "answer" | "tell"; answer: (r: { choiceId?: string; text?: string }) => Promise<string | null>; tell: (text: string) => Promise<string | null>; onClose: () => void; onChat: () => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null), ask = what === "answer" ? w.ask : undefined, typed = what === "tell" || ask?.words === true;
  const run = async (go: () => Promise<string | null>) => { if (busy) return; setBusy(true); setNo(null); const why = await go(); setBusy(false); setNo(why); };
  const send = () => { if (text.trim()) void run(() => (ask ? answer({ text: text.trim() }) : tell(text.trim()))); };
  return (
    <Dialog title={ask ? ask.prompt : `Tell “${w.title}” something`} sub={ask ? [ask.by && `${ask.by} asks`, w.title].filter(Boolean).join(" · ") : "It reads this at its next step."} width={440} onClose={onClose} class="work-say" footer={
      <><Button kind="ghost" onClick={onChat}>Open chat</Button><span style={{ flex: 1 }} /><Button onClick={onClose}>Cancel</Button>{typed && <Button kind="primary" disabled={busy || !text.trim()} onClick={send}>{ask ? "Answer" : "Send"}</Button>}</>
    }>
      {ask && ask.choices.length > 0 && <div class="work-choices">{ask.choices.map((c) => <Button key={c.id} disabled={busy} onClick={() => { void run(() => answer({ choiceId: c.id })); }}>{c.label}</Button>)}</div>}
      {typed && <form onSubmit={(e) => { e.preventDefault(); send(); }}><Field label={ask ? (ask.choices.length ? "Or say it in your own words" : "Your answer") : "What it should know or do"} value={text} onInput={setText} /></form>}
      {no && <p role="alert" class="work-no">{no}</p>}
    </Dialog>
  );
}
