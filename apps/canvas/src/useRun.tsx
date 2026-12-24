// Running the agent from its own chat's board (Live board, Labs): pause it, let it go on and stop it from the quiet row of its pill; answer
// its question on big keys above the pill; say something about a card and see on paper beside it when the run has taken it; and drop a
// file, a link or words on a card. Everything goes through what the Agent already has for its own window (pause, steer, cancel), and an
// answer goes to Mini itself (askShell.ts). On a shared board none of this is there: only the person who started a run may run it.
import { faceSvg } from "@mini/boardkit";
import { Icon, IconButton } from "@mini/kit";
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ownKeys } from "./BoardDock";
import type { ConnectorPath } from "./connector";
import { isPicture, readPicture, type Picture } from "./givePicture";
import type { AskShell } from "./askShell";
import { chatOf, isChatBoard } from "./chatBoard";
import { toBoard, type LiveFilm } from "./film";
import type { Rect, ShapeId } from "./model";
import { addNote, askingOf, giveFile, giveLink, giveWords, heardNotes, isLive, moodOf, NOTE_STAYS_MS, noteFoot, requestOf, validNow, GIVE_MAX, type Given, type Note, type RunNow } from "./run";
import type { Viewport } from "./tools";
import { useTune, type TuneView } from "./useTune";
import "./run.css";

export const STEER = "agent.run.steer.v1", PAUSE = "agent.run.pause.v1", CANCEL = "agent.run.cancel.v1", GET = "agent.run.get.v1";

export interface RunHost {
  film: LiveFilm | null;
  board: string | null;
  blocked: boolean;
  stage: { current: HTMLElement | null };
  vp: Viewport;
  bounds(id: ShapeId): Rect | undefined;
  title(id: ShapeId): string | undefined;
  /** A cable as it is drawn. */
  path(id: ShapeId): ConnectorPath | undefined;
  /** Opens the board's history. Absent: it has none now. */
  lookBack?: () => void;
  /** The one card that is picked, if there is one: a chosen file goes to it. */
  picked: ShapeId | null;
  call?: (action: string, input: unknown) => Promise<unknown>;
  shell: AskShell;
  /** Opens this chat beside the board: what the board cannot show is answered there. */
  openChat(conversation: string): void;
  /** The question is gone and had the keyboard: the board takes it. */
  leave(): void;
  newId(): string;
  now?: () => number;
}
export interface RunView {
  mood: ReturnType<typeof moodOf>;
  /** The run is going, or waits: it can be steered. */
  live: boolean;
  paused: boolean;
  /** A question or an approval is open on the board: the film holds still meanwhile. */
  asks: boolean;
  tools: ComponentChildren;
  /** Its memory for the ring, the open tray, and when the pill folds (useTune.tsx). */
  memory: TuneView["memory"];
  tray: ComponentChildren;
  folded(): void;
  /** Over the board: the paper notes and the question. */
  layer: ComponentChildren;
  /** Something the agent has to say about this. A new key is a new line. */
  line: { key: string; text: string } | null;
  /** What was typed was meant for the run itself ("pause the agent"). It is never an answer: a question has its own box. */
  hear(typed: string): boolean;
  /** A message about a card is on its way: it goes on paper beside the card. */
  noted(id: string, card: string, text: string): void;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const FACE = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(faceSvg("ask"))}`;
/** Said to the run and nothing else. The film's own words (`heard` in film.ts) are shorter: "pause" alone is the film. */
const COMMANDS: readonly [("pause" | "go" | "stop"), RegExp][] = [
  ["pause", /^(please )?(pause|hold) (the agent|the task|the run|your work|working)( please)?$/],
  ["go", /^(please )?((let (it|the agent) )?(go on|carry on|continue)|resume (the agent|the task|the run|your work|working))( please)?$/],
  ["stop", /^(please )?stop (the agent|the task|the run|your work|working)( please)?$/],
];
export const commandIn = (typed: string): "pause" | "go" | "stop" | null => {
  const t = typed.trim().toLowerCase().replace(/[.!\s]+$/, "").replace(/\s+/g, " ");
  return COMMANDS.find(([, r]) => r.test(t))?.[0] ?? null;
};

const NO_PICTURES = "I can't look at pictures with this model. Tell me what it shows.";
/** The words on the clipboard are no more than the names of the files on it. */
const namesOnly = (d: DataTransfer): boolean => { const names = [...d.files].map((f) => f.name); return d.getData("text/plain").split(/\r?\n/).every((l) => !l.trim() || names.includes(l.trim().split(/[\\/]/).pop() ?? "")); };
const DROPS = ["Files", "text/uri-list", "text/plain"];
const takes = (d: DataTransfer | null): boolean => !!d && DROPS.some((t) => [...d.types].includes(t));

export function useRun(host: RunHost): RunView {
  const live = useRef(host);
  live.current = host;
  const { film } = host, task = film?.task, mine = !!film && isChatBoard(host.board) && !host.blocked;
  const clock = () => live.current.now?.() ?? Date.now();
  const [asked, setAsked] = useState<{ task: string; at: number; now: RunNow } | null>(null);
  const [wish, setWish] = useState<"pause" | "go" | "stop" | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [line, setLine] = useState<RunView["line"]>(null);
  const [answering, setAnswering] = useState<{ request: string; key: string } | null>(null);
  const [answered, setAnswered] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  /** The questions that were put off, by their requests. */
  const [folded, setFolded] = useState<readonly string[]>([]);
  /** What is typed for each question: another one that comes does not take it away. */
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  /** The question that is on the board. It stays there until it is settled or put off, whatever else is asked meanwhile. */
  const [shownAs, setShownAs] = useState<string>();
  const [over, setOver] = useState<{ card: string | null } | null>(null);
  const n = useRef(0), picker = useRef<HTMLInputElement>(null);
  const tell = (text: string) => setLine({ key: `run:${++n.current}`, text });

  // The board was closed when the run paused, asked or ended: it is asked once, when its board is first seen. After it has ended it is
  // asked again when something was set for the next task, because nothing comes from the run by itself any more.
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!mine || !task || !live.current.call) return;
    let gone = false;
    const at = clock();
    void live.current.call(GET, { task, now: true }).then((out) => { if (!gone && isObj(out) && validNow(out.now)) setAsked({ task, at, now: out.now }); }).catch(() => { /* an Agent from before this, or none: the board's own word stands */ });
    return () => { gone = true; };
  }, [mine, task, film?.active, again]);
  const told = film?.now, now = !mine ? undefined : asked && asked.task === task && (!told || asked.at > told.at) ? asked.now : told?.now;
  const going = isLive(now), paused = now?.state === "paused";

  // What was asked for has happened, or the run went another way. Said once: a board that is only covered for a moment says nothing new.
  const state = now?.state, was = useRef<{ task?: string; state?: string }>({}), short = useRef(false);
  useEffect(() => {
    if (!state) return;
    const before = was.current, fresh = before.task !== task;
    was.current = { task, state };
    if (fresh) { setWish(null); setNotes([]); setLine(null); setTyped({}); setFolded([]); setTrouble(null); setAnswering(null); }
    else if (before.state === state) return;
    if (state === "paused") { setWish(null); tell(short.current ? "I've paused. I can wait a few minutes, and then I stop." : "I've paused. Nothing moves until you let me go on."); }
    else if (state === "stopped") { setWish(null); if (!fresh) tell("I've stopped. Tell me in the chat how to go on."); }
    else if (state === "done") setWish(null);
  }, [state, task]);

  // ---- paper notes
  const [beat, setBeat] = useState(0);
  const shown = useMemo(() => (task ? heardNotes(notes, task, now, clock()) : notes), [notes, now, task, beat]);
  useEffect(() => { if (shown !== notes) setNotes(shown); }, [shown]);
  const oldest = Math.min(...shown.flatMap((x) => (x.takenAt === undefined ? [] : [x.takenAt])));
  useEffect(() => {
    if (!Number.isFinite(oldest)) return;
    const t = setTimeout(() => setBeat((b) => b + 1), Math.max(0, oldest + NOTE_STAYS_MS - clock()) + 20);
    return () => clearTimeout(t);
  }, [oldest]);
  const noted = (id: string, card: string, text: string, given?: { file: true } | { picture: string }) => { if (task) setNotes((was) => addNote(was, { id, task, card, text, at: clock(), ...given })); };
  const blind = !!now?.noPictures, unseen = shown.filter((x) => x.picture && now?.unseen?.includes(x.id)).at(-1);
  useEffect(() => { if (unseen) tell(blind ? NO_PICTURES : `I couldn't open ${unseen.text}. Try it as a JPEG or PNG.`); }, [unseen?.id]);

  // ---- pause, go on, stop
  const failed = () => tell("I couldn't reach the agent from here. Use the chat instead.");
  const run = (what: "pause" | "go" | "stop") => {
    const { call } = live.current;
    if (!task || !call) { failed(); return; }
    setWish(what);
    tell(what === "pause" ? "I'll pause after this step." : what === "go" ? "Going on." : "I'm stopping.");
    void call(what === "stop" ? CANCEL : PAUSE, what === "stop" ? { task } : { task, ...(what === "go" ? { resume: true } : {}) }).then((out) => {
      if (isObj(out) && (out.cancelled === false || out.requested === false)) { setWish(null); tell("I'm not working on this any more. Tell me in the chat how to go on."); return; }
      // A run without a window can wait only so long (HEADLESS_PAUSE_LIMIT_MS in the Agent's worker).
      if (what === "pause") short.current = isObj(out) && out.headless === true;
      // Nothing may change when a pause is taken back before it took hold, so this waits for no news.
      if (what === "go") setWish((w) => (w === "go" ? null : w));
    }).catch(() => { setWish(null); failed(); });
  };

  // ---- the question
  const open = askingOf(now).filter((a) => requestOf(a) !== answered), put = (a: (typeof open)[number]) => folded.includes(requestOf(a) ?? "");
  const shownNow = open.find((a) => requestOf(a) === shownAs && !put(a)) ?? open.find((a) => !put(a)) ?? open[0];
  const { ask, review, by } = shownNow ?? {};
  const byCard = by?.card && film && Object.hasOwn(film.shapes, by.card) ? live.current.title(film.shapes[by.card]) : undefined;
  /** Who asks, when it is not the agent itself. */
  const who = !by ? "" : by.bot ? by.title : byCard ? `Helper on ${byCard}` : `Helper: ${by.title}`;
  /** Something to answer that the board cannot show: it is in the chat. */
  const chatOnly = now?.state === "waiting" || !!ask && (!!ask.elsewhere || (!ask.choices.length && !ask.words));
  const request = requestOf(shownNow) ?? (now?.state === "waiting" ? `waiting:${task}` : undefined);
  useEffect(() => { setShownAs(request); }, [request]);
  const own = (request && typed[request]) || "", setOwn = (text: string) => { if (request) setTyped((t) => ({ ...t, [request]: text })); };
  const panel = useRef<HTMLElement>(null), kept = useRef(false);
  const openChat = () => { const id = chatOf(host.board); if (id) live.current.openChat(id); };
  useEffect(() => { setTrouble(null); setAnswering(null); }, [request]);
  const answer = (key: string, reply: { choiceId?: string; text?: string }) => {
    if (!ask || answering) return;
    const { request: id } = ask;
    setAnswering({ request: id, key }); setTrouble(null); kept.current = holds();
    void live.current.shell.answer(id, reply).then((out) => {
      setAnswering((a) => (a?.request === id ? null : a));
      if (out.ok) { setAnswered(id); tell(!by ? "Got it. I'll go on from there." : by.bot ? `Got it. ${by.title} goes on from there.` : "Got it. My helper goes on from there."); } else { kept.current = false; setTrouble(out.error); }
    });
  };

  // ---- a file, a link or words
  const give = async (card: string | null, given: Given | { picture: Picture; label: string } | { problem: string } | null) => {
    if (!given || !film) return;
    if ("problem" in given) { tell(given.problem); return; }
    const { call, newId } = live.current, title = card ? live.current.title(film.shapes[card]) : undefined, about = card && title ? { id: card, title } : null, id = newId();
    if (!call) { failed(); return; }
    try {
      const out = await call(STEER, { task: film.task, id, ...("picture" in given ? { text: toBoard("Look at the picture given on the board.", about, null), picture: given.picture } : { text: toBoard(given.say, about, null), file: given.file }) });
      if (isObj(out) && out.reason === "no_pictures") { tell(NO_PICTURES); return; }
      if (!(isObj(out) && out.steered === true)) { tell("I had already finished. Give it to me in the chat."); return; }
      if ("picture" in given) { if (about) noted(id, about.id, given.label, { picture: `data:${given.picture.type};base64,${given.picture.data}` }); else tell(`I'll look at ${given.label} at my next step.`); }
      else if (about) noted(id, about.id, given.label, { file: true }); else tell(`I'll read ${given.kind === "words" ? "that" : given.label} at my next step.`);
    } catch { failed(); }
  };
  const giving = useRef(give);
  giving.current = give;
  const readFile = async (f: File, label = f.name.replace(/\s+/g, " ").trim().slice(0, 60) || "The picture") => {
    if (isPicture(f)) {
      if (blind) return { problem: NO_PICTURES };
      try { const picture = await readPicture(f, label); return "problem" in picture ? picture : { picture, label }; } catch { return { problem: `I couldn't open ${label}.` }; }
    }
    try { return giveFile(f.name, new Uint8Array(await f.arrayBuffer())); } catch { return { problem: `I couldn't open ${f.name}.` }; }
  };
  const giveAll = useRef<(card: string | null, files: File[], label?: string) => void>(() => {});
  giveAll.current = (card, files, label) => void (async () => {
    for (const f of files.slice(0, GIVE_MAX)) await giving.current(card, await readFile(f, label));
    const left = files.length - GIVE_MAX;
    if (left > 0) tell(`I take five files at a time. Give me the other ${left} next.`);
  })();
  /** Text dragged into a box to type in is for that box. */
  const forBox = (e: Event): boolean => e.target instanceof Element && !!e.target.closest("input, textarea, [contenteditable]");
  const cardAt = (e: { clientX: number; clientY: number }): string | null => {
    const h = live.current, box = h.stage.current?.getBoundingClientRect();
    if (!box || !h.film) return null;
    const x = (e.clientX - box.left) / h.vp.zoom + h.vp.x, y = (e.clientY - box.top) / h.vp.zoom + h.vp.y;
    return Object.entries(h.film.shapes).find(([, id]) => { const b = h.bounds(id); return !!b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h; })?.[0] ?? null;
  };
  useEffect(() => {
    const el = host.stage.current;
    if (!el || !going) return;
    const drag = (e: DragEvent) => { if (e.defaultPrevented || forBox(e) || !takes(e.dataTransfer)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; const card = cardAt(e); setOver((o) => (o && o.card === card ? o : { card })); };
    const leave = (e: DragEvent) => { if (!el.contains(e.relatedTarget as Node | null)) setOver(null); };
    const drop = (e: DragEvent) => {
      setOver(null);
      const d = e.dataTransfer;
      if (e.defaultPrevented || forBox(e) || !d || !takes(d)) return;
      e.preventDefault();
      const card = cardAt(e), files = [...d.files], url = d.getData("text/uri-list").split(/\r?\n/).find((l) => l && !l.startsWith("#")), words = d.getData("text/plain");
      if (files.length) giveAll.current(card, files);
      else void giving.current(card, (url ? giveLink(url) : null) ?? giveWords(words) ?? { problem: "That's too long for a card. Give it to me in the chat." });
    };
    el.addEventListener("dragover", drag); el.addEventListener("dragleave", leave); el.addEventListener("drop", drop);
    return () => { el.removeEventListener("dragover", drag); el.removeEventListener("dragleave", leave); el.removeEventListener("drop", drop); setOver(null); };
  }, [going, host.stage.current]);
  /** The card that is picked, by its own id: what is chosen or pasted is about it. */
  const pickedCard = (): string | null => { const { film: f, picked } = live.current; return (f && picked && Object.keys(f.shapes).find((k) => f.shapes[k] === picked)) || null; };
  // A screenshot is pasted, or a picture file, which may bring its own name as words. Words that were copied with a picture of them are pasted as words, as always.
  useEffect(() => {
    const view = host.stage.current?.ownerDocument.defaultView;
    if (!going || !view) return;
    const paste = (e: ClipboardEvent) => {
      const d = e.clipboardData, at = e.target;
      if (e.defaultPrevented || !d || !namesOnly(d) || (forBox(e) && !(at instanceof Element && at.closest(".board-dock")))) return;
      const pictures = [...d.files].filter(isPicture);
      if (!pictures.length) return;
      e.preventDefault();
      giveAll.current(pickedCard(), pictures, pictures.length === 1 && !d.getData("text/plain").trim() ? "Pasted picture" : undefined);
    };
    view.addEventListener("paste", paste);
    return () => view.removeEventListener("paste", paste);
  }, [going, host.stage.current]);

  const tune = useTune({
    film: mine ? film : null, now, going, paused, vp: host.vp, picked: host.picked, bounds: host.bounds, title: host.title, path: host.path, stage: host.stage, cardAt, tell,
    see: (helper) => { const a = helper === undefined ? undefined : open.find((x) => x.by?.id === helper), r = requestOf(a); if (!r) setFolded([]); else { setFolded((f) => f.filter((x) => x !== r)); setShownAs(r); } }, refresh: () => setAgain((k) => k + 1),
    over: (card) => setOver(card ? { card } : null), leave: () => live.current.leave(), newId: () => live.current.newId(),
    ...(host.call ? { call: (action: string, input: unknown) => (live.current.call as NonNullable<RunHost["call"]>)(action, input) } : {}),
  });

  const mood = moodOf(now), quiet = !request || folded.includes(request);
  // The panel takes the keyboard with it when it goes, so the board gets it back. Read before it goes, and handed over after.
  const holds = () => !!panel.current?.contains(panel.current.ownerDocument.activeElement);
  useEffect(() => { if (quiet && kept.current) { kept.current = false; live.current.leave(); } }, [quiet, request]);
  const place = (r: Rect): JSX.CSSProperties => ({ left: `${(r.x - host.vp.x) * host.vp.zoom}px`, top: `${(r.y - host.vp.y) * host.vp.zoom}px` });
  const stack = new Map<string, number>();
  /** Paper can still be read on a board that is seen whole. */
  const paper = Math.max(0.85, host.vp.zoom);
  const drop = over?.card && film ? host.bounds(film.shapes[over.card]) : undefined;
  const inside = { onPointerDown: (e: Event) => e.stopPropagation(), onWheel: (e: Event) => e.stopPropagation() };
  const fold = () => { kept.current = holds(); if (request) setFolded((f) => [...f, request]); };
  const asks = ask ? ask.prompt : review ? `I need your OK: ${review.title}` : "I need something from you in the chat.", words = who ? `${who}: ${asks}` : asks;
  const layer = !mine ? null : <>
    {/* Always here and only its words change, so that a screen reader says a question that comes by itself. */}
    <p class="sr-only run-say" role="status">{quiet ? "" : words}</p>
    {drop && <div class="run-drop" aria-hidden="true" style={{ ...place(drop), width: `${drop.w * host.vp.zoom}px`, height: `${drop.h * host.vp.zoom}px` }} />}
    {shown.map((note) => {
      const b = film && Object.hasOwn(film.shapes, note.card) ? host.bounds(film.shapes[note.card]) : undefined;
      if (!b) return null;
      const k = stack.get(note.card) ?? 0;
      stack.set(note.card, k + 1);
      return (
        <div key={note.id} class="run-note" data-state={note.state} {...(note.picture ? { "data-picture": "" } : note.file ? { "data-file": "" } : {})}
          style={{ ...place({ ...b, x: b.x + b.w, y: b.y + b.h }), translate: `${(-126 + k * 10) * paper}px ${(-12 + k * 26) * paper}px`, scale: String(paper), rotate: k % 2 ? "1.5deg" : "-1.5deg" }}>
          {note.picture && <img src={note.picture} alt="" draggable={false} />}
          <p>{note.text}</p><small><i aria-hidden="true" />{noteFoot(note, paused, now?.unseen?.includes(note.id) ? (blind ? "blind" : "bad") : undefined)}</small>
        </div>
      );
    })}
    {tune.layer}
    {!quiet && (
      <section ref={panel} class="run-ask" role="group" aria-label={by ? `${who} ${ask ? "asks" : "needs your OK"}` : ask ? "The agent asks" : review ? "The agent needs your OK" : "The agent waits for you"} {...inside}
        onKeyDown={(e) => { ownKeys(e); if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); fold(); } }}>
        <img src={by ? tune.face(by.id) : FACE} alt="" width={56} height={56} />
        <div>
          {who && <small class="run-who">{who}</small>}
          <p>{asks}</p>
          <div class="run-keys">
            {ask?.choices.map((c) => (
              <button key={c.id} type="button" class="run-key" disabled={!!answering} {...(answering?.key === c.id ? { "data-sent": "" } : {})} onClick={() => answer(c.id, { choiceId: c.id })}>{c.label}</button>
            ))}
            {review && <button type="button" class="run-key" onClick={() => live.current.shell.review(review.request)}>Look at it</button>}
            {chatOnly && <button type="button" class="run-key" onClick={openChat}>Answer in the chat</button>}
          </div>
          {ask?.words && (
            <form onSubmit={(e) => { e.preventDefault(); if (own.trim()) answer("own", { text: own.trim() }); }}>
              <input value={own} maxLength={2000} disabled={!!answering} aria-label="Answer in your own words" placeholder={ask.choices.length ? "Or say it in your own words" : "Your answer"} autocomplete="off" onInput={(e) => setOwn(e.currentTarget.value)} />
              <button type="submit" class="dock-send" aria-label="Send the answer" title="Send the answer" disabled={!own.trim() || !!answering}><Icon name="send" size={16} /></button>
            </form>
          )}
          {trouble && <p class="run-trouble" role="alert">{trouble} <button type="button" onClick={() => { if (ask) live.current.shell.review(ask.request); }}>Open it in Mini</button></p>}
        </div>
        <IconButton icon="x" label="Answer later" onClick={fold} />
      </section>
    )}
  </>;
  const lookBack = mine && host.lookBack && <IconButton icon="history" label="Look back" onClick={() => live.current.lookBack?.()} />;
  const tools = !going ? (tune.tools || lookBack ? <span class="dock-tools">{tune.tools}{lookBack}</span> : null) : <span class="dock-tools">
    {request && quiet && <button type="button" class="dock-mode" onClick={() => setFolded([])}><Icon name="chat" size={14} />{review ? "See what it needs" : "See its question"}</button>}
    <input ref={picker} type="file" hidden multiple aria-hidden="true" tabIndex={-1} onChange={(e) => {
      const files = [...(e.currentTarget.files ?? [])];
      e.currentTarget.value = "";
      giveAll.current(pickedCard(), files);
    }} />
    {tune.tools}{lookBack}
    <IconButton icon="file" label="Give it a file or a picture" onClick={() => picker.current?.click()} />
    {paused || wish === "pause"
      ? <button type="button" class="dock-mode" disabled={wish === "go"} onClick={() => run("go")}><Icon name="play" size={14} />Go on</button>
      : <IconButton icon="hand" label="Pause the agent" disabled={wish !== null} onClick={() => run("pause")} />}
    <IconButton icon="stop" label="Stop the agent" disabled={wish === "stop"} onClick={() => run("stop")} />
  </span>;
  return {
    mood, live: going, paused, asks: !!request && !quiet, tools, memory: tune.memory, tray: tune.tray, folded: tune.folded, layer: over && !drop ? <>{layer}<div class="run-drop" data-all="" aria-hidden="true" /></> : layer, line, noted,
    hear: (typed) => {
      if (!going) return false;
      const c = commandIn(typed);
      // "Go on" is the film's too, unless the run is the one that waits.
      if (c && !(c === "go" && !paused && wish !== "pause")) { run(c); return true; }
      return false;
    },
  };
}
