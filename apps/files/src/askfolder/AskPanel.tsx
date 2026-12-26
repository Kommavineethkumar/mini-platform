// Ask this folder (Labs): the panel. It takes the place of the file list, so a source opens beside the answer it belongs to.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, Disclosure, EmptyPanel, Icon, IconButton, LinkButton, SETTLE_SM, Spinner, arrive, personActed, settle } from "@mini/kit";
import { libraryTarget } from "../accessTaken";
import { fileIcon } from "../core";
import { focusFell } from "../focus";
import { parentPath } from "../policy";
import type { Passage } from "./find";
import { lookedWords } from "./gather";
import { answerText, sendsWords, whereWords, type Part, type Problem } from "./request";
import { sendable, type Session, type State, type Turn } from "./session";
import "./ask.css";

const placeName = (path: string) => path ? path.slice(path.lastIndexOf("/") + 1) : "Workspace";
const plural = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
/** The folder a passage's file is in, below the one asked about. */
const inside = (path: string, folder: string) => { const at = parentPath(path); return folder && at.startsWith(folder) ? at.slice(folder.length).replace(/^\//, "") : at; };

export interface PanelHost {
  session: Session;
  /** What the field held when the panel was last here, and where to keep it. */
  text: string;
  keepText: (text: string) => void;
  /** The passage that is open beside the panel. */
  open?: { turn: number; id: string };
  show: (turn: Turn, passage: Passage) => void;
  copy: (text: string) => Promise<boolean>;
  close: () => void;
  /** Narrow, and a file is over the panel. */
  covered: boolean;
}

/** One passage: its file, where it stands and the words around the match. Pressing it opens the file there. */
function Source({ passage, folder, lead, current, lit, faded, onOpen, onPoint }: { passage: Passage; folder: string; lead: ComponentChildren; current: boolean; lit?: boolean; faded?: boolean; onOpen: () => void; onPoint?: (on: boolean) => void }) {
  const where = passage.head ?? (passage.shape === "data" ? "" : `${whereWords(passage).charAt(0).toUpperCase()}${whereWords(passage).slice(1)}`), sub = inside(passage.path, folder);
  return <li class={`ask-source${lit ? " lit" : ""}${faded ? " faded" : ""}${current ? " current" : ""}`} onPointerEnter={() => onPoint?.(true)} onPointerLeave={() => onPoint?.(false)}>
    <span class="ask-lead">{lead}</span>
    <button type="button" class="ask-open" aria-current={current || undefined} title={`Open ${passage.path} here`} onClick={onOpen}>
      <span class="ask-file"><Icon name={fileIcon({ kind: "file", name: passage.name })} size={13} /><strong>{passage.name}</strong>{where && <span class="ask-where">{where}</span>}{sub && <span class="ask-where ask-sub">{sub}</span>}</span>
      <span class="ask-words">{passage.bits.map((bit, i) => bit.hit ? <mark key={i}>{bit.text}</mark> : bit.text)}</span>
    </button>
  </li>;
}

/** What a problem's one button opens. */
export const ACTS: Partial<Record<NonNullable<Problem["act"]>, { label: string; open: () => void }>> = {
  models: { label: "Open Settings", open: () => mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } }) },
  library: { label: "Open Library", open: () => mini.ui.openView({ app: "core", view: "library" }) },
  access: { label: "Review access", open: () => mini.ui.openView(libraryTarget()) },
};

/** What goes to the Agent and the one button that sends it, or what the Agent is doing. */
function Foot({ turn, first, session }: { turn: Turn; first: boolean; session: Session }) {
  const box = useRef<HTMLDivElement>(null);
  // One step gives its place to the next, and stays where it is.
  const step = useRef(turn.phase);
  useLayoutEffect(() => { if (step.current !== turn.phase && box.current && personActed()) arrive(box.current); step.current = turn.phase; }, [turn.phase]);
  // The pressed button goes away with its step, so focus goes to the one that took its place.
  useLayoutEffect(() => { if (focusFell()) box.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); }, [turn.phase]);
  if (turn.phase === "asking" || turn.phase === "approval") {
    const asks = turn.phase === "approval";
    return <div class="ask-foot" ref={box}>
      <div class="ask-send"><Spinner size={14} label="" /><p role="status">{asks ? "Waiting for your OK in Requests. Nothing is sent before that." : turn.slow ? "Still working. The passages stay here, so you can read on." : `The Agent is reading ${plural(turn.sent.length, "passage")}…`}</p>
        {asks && <Button size="sm" onClick={() => mini.ui.openView({ app: "core", view: "requests" })}>Open Requests</Button>}
        <Button size="sm" onClick={session.stop}>Stop</Button></div>
    </div>;
  }
  const passages = sendable(turn), act = turn.problem?.act && ACTS[turn.problem.act];
  return <div class="ask-foot" ref={box}>
    {turn.problem && <p class="ask-problem" role="alert"><Icon name="warn" size={14} /><span>{turn.problem.words}{act && <> <LinkButton onClick={act.open}>{act.label}</LinkButton></>}</span></p>}
    {turn.stopped && <p class="ask-problem calm" role="status">Stopped. The Agent may still finish it in a chat of its own.</p>}
    <div class="ask-send">
      <p id="ask-sends">{passages.length ? sendsWords(passages) : "Tick a passage to have something to answer from."}{first && passages.length > 0 && <small>It keeps the answer as one of its chats.</small>}</p>
      <Button kind="primary" describedBy="ask-sends" disabled={!passages.length} onClick={() => void session.answer()}>{turn.problem || turn.stopped ? "Try again" : "Answer from these"}</Button>
    </div>
  </div>;
}

/** A source stays on the line of the word before it. */
function keepTogether(parts: readonly Part[]): Part[][] {
  const out: Part[][] = [];
  for (const part of parts) {
    const last = out[out.length - 1], word = last?.[0];
    if (part.t !== "cite" || !last || !word) { out.push([part]); continue; }
    if (last.length === 1 && word.t === "text") {
      const at = word.text.trimEnd().lastIndexOf(" ") + 1;
      if (at > 0) { out[out.length - 1] = [{ ...word, text: word.text.slice(0, at) }]; out.push([{ ...word, text: word.text.slice(at) }, part]); continue; }
    }
    last.push(part);
  }
  return out;
}

function Answered({ turn, host, current }: { turn: Turn; host: PanelHost; current: boolean }) {
  const { answer, sent } = turn, folder = host.session.folder;
  const [at, setAt] = useState<number>();
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (current && focusFell()) box.current?.focus({ preventScroll: true }); }, []);
  if (!answer) return null;
  const used = answer.used.flatMap((i) => sent[i] ?? []), rest = (turn.finding?.passages ?? []).filter((p) => !used.includes(p));
  const isOpen = (p: Passage) => host.open?.turn === turn.id && host.open.id === p.id;
  const goOn = async () => {
    const files = [...new Set((used.length ? used : sent).map((p) => p.path))].slice(0, 5);
    const result = await mini.intents.send({ intent: "ask.agent", data: { prompt: `About “${turn.question}”: `, attachments: [
      { kind: "text", title: "Question and answer", text: `Question: ${turn.question}\n\nAnswer: ${answerText(answer, sent)}` },
      ...files.map((path) => ({ kind: "file", title: placeName(path), text: `${path}\n\n${sent.filter((p) => p.path === path).map((p) => p.text).join("\n\n")}` })),
    ] } }).catch(() => undefined);
    if (!result || (!result.ok && result.status === "error")) mini.ui.toastError("Files could not open the Agent.");
  };
  return <div class="ask-answered">
    <section ref={box} class="ask-answer" tabIndex={-1} aria-label="Answer">
      {answer.blocks.map((block, i) => <p key={i} class={block.kind === "item" ? "item" : undefined}>{keepTogether(block.parts).map((group, g) => { const drawn = group.map((part, j) => {
        if (part.t !== "cite") return part.t === "strong" ? <strong key={j}>{part.text}</strong> : part.t === "code" ? <code key={j}>{part.text}</code> : part.text;
        const source = used[part.n - 1];
        return source && <button key={j} type="button" class={`ask-cite${at === part.n - 1 ? " lit" : ""}`} aria-label={`Source ${part.n}: ${source.name}, ${whereWords(source)}`} title={`${source.name}, ${source.head ?? whereWords(source)}`}
          onPointerEnter={() => setAt(part.n - 1)} onPointerLeave={() => setAt(undefined)} onFocus={() => setAt(part.n - 1)} onBlur={() => setAt(undefined)} onClick={() => host.show(turn, source)}>{part.n}</button>;
      }); return group.length > 1 ? <span key={g} class="ask-tied">{drawn}</span> : drawn; })}</p>)}
      {!used.length && !answer.none && <p class="ask-note">It does not say which passage this comes from, so check it before you rely on it.</p>}
    </section>
    <div class="ask-acts">
      <Button size="sm" icon="agent" onClick={() => void goOn()}>Continue in Agent</Button>
      <Button size="sm" kind="ghost" icon={copied ? "check" : "copy"} onClick={() => void host.copy(answerText(answer, sent)).then((ok) => { if (!ok) { mini.ui.toastError("Files could not copy the answer."); return; } setCopied(true); setTimeout(() => setCopied(false), 1600); })}>{copied ? "Copied" : "Copy"}</Button>
    </div>
    {used.length > 0 && <><h4>Where this comes from</h4>
      <ul class="ask-list">{used.map((p, i) => <Source key={p.id} passage={p} folder={folder} lead={<span class="ask-n" aria-hidden="true">{i + 1}</span>} lit={at === i} current={isOpen(p)} onOpen={() => host.show(turn, p)} onPoint={(on) => setAt(on ? i : undefined)} />)}</ul></>}
    {rest.length > 0 && <Disclosure class="ask-rest" title={used.length ? `${plural(rest.length, "passage")} not used` : `${plural(rest.length, "passage")} it could look at`}>
      <ul class="ask-list">{rest.map((p) => <Source key={p.id} passage={p} folder={folder} lead={null} current={isOpen(p)} onOpen={() => host.show(turn, p)} />)}</ul>
    </Disclosure>}
  </div>;
}

export function AskPanel({ host }: { host: PanelHost }) {
  const { session } = host;
  // The panel follows its session by itself: the rest of Files is not drawn again for every key and every file read.
  const [state, setState] = useState<State>(session.state);
  useEffect(() => { setState(session.state); return session.on(() => setState(session.state)); }, [session]);
  const [text, putText] = useState(host.text);
  const setText = (next: string) => { host.keepText(next); putText(next); };
  const turn = state.turns[state.turns.length - 1], earlier = state.turns.slice(0, -1).reverse(), before = state.turns.some((t) => t.phase === "answered");
  const field = useRef<HTMLTextAreaElement>(null), body = useRef<HTMLDivElement>(null), root = useRef<HTMLElement>(null);
  const busy = turn?.phase === "looking" || turn?.phase === "asking" || turn?.phase === "approval";
  const passages = turn?.finding?.passages ?? [];

  useEffect(() => { field.current?.focus({ preventScroll: true }); }, [session]);
  // The panel takes the place of the file list.
  useLayoutEffect(() => { if (root.current && personActed()) settle(root.current, SETTLE_SM); }, []);
  // The field grows with the question, up to four lines.
  useLayoutEffect(() => { const el = field.current; if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 92)}px`; } }, [text]);
  const was = useRef(turn?.phase);
  useLayoutEffect(() => {
    const from = was.current;
    was.current = turn?.phase;
    if (from === turn?.phase) return;
    if (turn?.phase === "answered") setText("");
    // What was found right after the press settles. A long look, and an answer, are about to be read: they only fade in.
    if (body.current && turn?.phase === "found" && from !== "asking" && from !== "approval") { if (personActed()) settle(body.current, SETTLE_SM); else arrive(body.current); }
    else if (body.current && turn?.phase === "answered") for (const el of body.current.querySelectorAll<HTMLElement>(":scope > :is(.ask-q, .ask-answered)")) arrive(el);
    if (turn?.phase === "found" || turn?.phase === "answered" || turn?.phase === "looking") { if (body.current) body.current.scrollTop = 0; }
    // Asked with Enter and not typing on: the next Enter answers, and the ring shows that it will.
    const el = field.current;
    if (from === "looking" && turn?.phase === "found" && passages.length && el && el.ownerDocument.activeElement === el && el.value.replace(/\s+/g, " ").trim() === turn.question)
      root.current?.querySelector<HTMLElement>(".ask-foot .primary")?.focus({ preventScroll: true });
  }, [turn?.phase]);

  const look = () => { if (text.trim() && !busy) void session.look(text); };
  const pick = (question: string) => { setText(question); void session.look(question); };
  const changed = text.replace(/\s+/g, " ").trim() !== turn?.question;
  const words = turn?.library ? [lookedWords(turn.library), ...(turn.finding?.missing.length && passages.length ? [`No file here mentions ${turn.finding.missing.slice(0, 3).map((w) => `“${w}”`).join(" or ")}.`] : [])].join(" ") : "";
  const said = turn?.phase === "found" ? passages.length ? `${plural(passages.length, "passage")} found` : "Nothing found" : turn?.phase === "answered" ? "The answer is here" : turn?.phase === "looking" ? "Looking through your files…" : "";

  return <section ref={root} class={`ask${host.covered ? " hidden-narrow" : ""}`} aria-label="Ask this folder" data-mini-region="ask" data-mini-region-label="Ask this folder"
    onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); if (busy) session.stop(); else host.close(); } }}>
    <header class="ask-head"><h2>Ask {placeName(session.folder)}</h2><span class="toolbar-grow" />
      {before && !busy && <Button size="sm" kind="ghost" onClick={() => { session.clear(); setText(""); field.current?.focus(); }}>Start over</Button>}
      <IconButton icon="x" label="Close and show the files" onClick={host.close} /></header>
    <form class="ask-form" onSubmit={(e) => { e.preventDefault(); look(); }}>
      <textarea ref={field} rows={1} value={text} aria-label="What do you want to know?" placeholder={before ? "Ask something else, or go on from this" : "What do you want to know?"} onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!e.repeat) look(); } }} />
      <Button type="submit" size="sm" kind={!turn || changed ? "primary" : undefined} disabled={!text.trim() || busy}>Find</Button>
    </form>
    <span class="sr-only" role="status">{said}</span>
    <div ref={body} class="ask-body mini-scroll-fade">
      {state.failed && <EmptyPanel size="compact" kind="error" title="Files could not look in this folder" body={state.failed} action={{ label: "Try again", icon: "refresh", onClick: () => { if (text.trim()) look(); else void session.prepare(); } }} />}
      {!turn && !state.failed && <div class="ask-start">
        <p>Ask in your own words. Files looks through the text files here and shows where they talk about it. Nothing leaves this device until you ask for an answer.</p>
        {state.library ? <p class="ask-note">{state.library.docs.length ? lookedWords(state.library).replace(/^Looked in/, "Ready to look in") : "There are no text files to look in here."}{!state.library.docs.length && state.library.documents > 0 ? ` ${plural(state.library.documents, "PDF, Word or similar file")} cannot be read by Files.` : ""}</p> : state.reading && <p class="ask-note"><Spinner label="" /> Reading the text files here…</p>}
        {state.starters.length > 0 && <section class="ask-starters" aria-label="Questions to start with">{state.starters.map((q) => <Button key={q} size="sm" onClick={() => pick(q)}>{q}</Button>)}</section>}
      </div>}
      {turn?.phase === "looking" && <div class="ask-wait"><Spinner size={14} label="" /><p>Looking through your files…{turn.seen > 0 && <span class="muted"> {plural(turn.seen, "file")} so far</span>}</p><Button size="sm" onClick={session.stop}>Stop and show what was found</Button></div>}
      {turn?.phase === "answered" && <><h3 class="ask-q">{turn.question}</h3><Answered key={turn.id} turn={turn} host={host} current /></>}
      {turn && turn.phase !== "looking" && turn.phase !== "answered" && (passages.length ? <>
        <h3>Where your files talk about this</h3>
        <ul class="ask-list">{passages.map((p) => <Source key={p.id} passage={p} folder={session.folder} faded={turn.out.has(p.id)} current={host.open?.turn === turn.id && host.open.id === p.id} onOpen={() => host.show(turn, p)}
          lead={<Checkbox checked={!turn.out.has(p.id)} disabled={turn.phase !== "found"} label={<span class="sr-only">Answer from {p.name}, {p.head ?? whereWords(p)}</span>} onChange={(on) => session.leaveOut(p.id, !on)} />} />)}</ul>
      </> : <EmptyPanel size="compact" icon="search" title={turn.finding?.empty ? "Say a little more" : "No file here talks about that"}
        body={turn.finding?.empty ? "Add a word for what it is about, such as a name, a place or a thing." : "Try other words, such as a name, a place, or a word that would be in the file."} />)}
      {turn && words && turn.phase !== "looking" && <p class="ask-note">{words}</p>}
      {earlier.length > 0 && <section class="ask-earlier" aria-label="Earlier questions"><h4>Earlier</h4>{earlier.map((t) => <Disclosure key={t.id} title={t.question}><Answered turn={t} host={host} current={false} /></Disclosure>)}</section>}
    </div>
    {turn && passages.length > 0 && (turn.phase === "found" || turn.phase === "asking" || turn.phase === "approval") && <Foot key={turn.id} turn={turn} first={!before} session={session} />}
  </section>;
}
