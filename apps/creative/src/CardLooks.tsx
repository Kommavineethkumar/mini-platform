// Asks to look (askLook.ts), on the board: one small line under a card that says whom it waits for and what they said, the two
// answers for the one who was asked, with a way to the next thing they were asked about, and the dialog that asks. The same lines
// for the whole session stand once above the board. Nothing shows where nobody was asked, and someone who may only look reads the
// lines without buttons.
import { createContext } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon, IconButton, LinkButton, Select } from "@mini/kit";
import { CardField } from "./CardField";
import { focusLost } from "./keepFocus";
import { already, askable, linesOf, LOOK_CHANGE_MAX, LOOK_NOTE_MAX, nextLook, WHOLE, type LookLine, type Looks, type LookView } from "./askLook";
import { canTell } from "./lookNotice";
import { dateText, oneLine, type Person } from "./model";
import "./askLook.css";

/** The row in the menus, as Canvas's "Ask someone" says it. */
export const ASK_TO_LOOK = "Ask someone to look…";
/** This many lines show on a card; more open in place. */
export const LINES_SHOWN = 3;

export interface LooksBoard {
  looks: Looks; me: string; readonly: boolean;
  /** The ask this person answered last, whose card offers the way to the next one. */
  just: string | null;
  /** Answers an ask: null for looks good, else what they would change. Null when it is in, else why not, in words. */
  answer(look: string, change: string | null): Promise<string | null>;
  takeBack(v: LookView): void;
  /** Brings what this ask is about into sight, and gives it the keyboard. */
  go(v: LookView): void;
  /** Words written for an ask and not sent yet. */
  kept(look: string): string | undefined;
  keep(look: string, text: string | null): void;
  /** Opens the dialog for a card, or for the whole session; null where this person cannot ask anyone. */
  ask: ((card: string | null) => void) | null;
}
export const LooksContext = createContext<LooksBoard | null>(null);

/** "Ask someone to look…" for a menu: null where it does not apply. */
export function useAskToLook(card: string | null): (() => void) | null {
  const ask = useContext(LooksContext)?.ask;
  return ask ? () => ask(card) : null;
}

/** A card's asks. Nothing on a card nobody was asked about. */
export function CardLooks({ id, text }: { id: string; text: string }) {
  const b = useContext(LooksContext), list = b?.looks.on.get(id);
  return b && list ? <Block b={b} list={list} short={oneLine(text, 40)} /> : null;
}
/** The asks about the whole session, once above the board. */
export function SessionLooks() {
  const b = useContext(LooksContext), list = b?.looks.on.get(WHOLE);
  return b && list ? <section class="session-looks" aria-label="Asked to look at this session" data-look-whole tabIndex={-1}><Block b={b} list={list} short="this session" whole /></section> : null;
}

const ICON = { waiting: "clock", good: "check", change: "chat" } as const;
const whenText = (at: number) => dateText(at, { dateStyle: "medium", timeStyle: "short" });

function Block({ b, list, short, whole = false }: { b: LooksBoard; list: readonly LookView[]; short: string; whole?: boolean }) {
  const mine = list.find((l) => l.value.to.id === b.me);
  const [again, setAgain] = useState(false), [, redraw] = useState(0);
  // Words kept for it are not part of what is drawn: once they are sent or cancelled, it looks again.
  const done = () => { setAgain(false); redraw((n) => n + 1); };
  const open = !!mine && (!mine.value.answer || again || b.kept(mine.id) !== undefined);
  const [all, setAll] = useState(false);
  const lines = linesOf(list, b.me), shown = all ? lines : lines.slice(0, LINES_SHOWN), rest = lines.length - shown.length;
  const next = mine && (open || b.just === mine.id) ? nextLook(b.looks, mine) : null;
  return (
    <div class="card-looks">
      {mine && !mine.value.answer && (
        <p class="look-line" data-mine><Icon name="eye" size={12} /><span><strong>{mine.value.by.name} asked you to look{whole ? " at this session" : ""}</strong>{mine.value.note && `: ${mine.value.note}`}</span></p>
      )}
      {mine && open && !b.readonly && <MyAnswer b={b} v={mine} short={short} next={next} onDone={done} />}
      {shown.map((l) => <Line key={l.key} l={l} b={b} short={short} whole={whole} onChange={open ? undefined : () => setAgain(true)} />)}
      {(rest > 0 || all) && lines.length > LINES_SHOWN && (
        <button type="button" class="card-text-toggle" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${rest} more`}</button>
      )}
      {!open && next && !b.readonly && <div class="look-acts"><NextOne b={b} next={next} /></div>}
    </div>
  );
}

const NextOne = ({ b, next }: { b: LooksBoard; next: LookView }) => (
  <Button size="sm" kind="ghost" title="Go to the next thing you were asked to look at" onClick={() => b.go(next)}>Next one</Button>
);

/** One line everyone sees. Each is somebody's: who asked can take a waiting one back, and who answered can change it. */
function Line({ l, b, short, whole, onChange }: { l: LookLine; b: LooksBoard; short: string; whole: boolean; onChange?: () => void }) {
  const first = l.of[0];
  if (!first) return null;
  const own = first.value.by.id === b.me && l.of.length === 1, said = l.of.some((v) => v.value.to.id === b.me);
  const title = l.is === "waiting" ? `${first.value.by.name} asked, ${whenText(first.value.at)}` : l.of.map((v) => `${v.value.to.name}, ${whenText(v.value.answer?.at ?? v.value.at)}`).join("\n");
  return (
    <p class="look-line" data-is={l.is} title={title}>
      <Icon name={ICON[l.is]} size={12} />
      <span>{l.is === "waiting" ? `${l.who}${whole ? " to look at this session" : ""}` : <strong>{l.who}{whole && l.is === "change" ? ", about this session" : ""}:</strong>}
        {l.is === "good" ? (whole ? " this session looks good" : " looks good") : l.words && (l.is === "waiting" ? `: ${l.words}` : ` ${l.words}`)}</span>
      {!b.readonly && l.is === "waiting" && own && <Button size="sm" kind="ghost" label={`Take back asking ${first.value.to.name} to look at ${short}`} onClick={() => b.takeBack(first)}>Take back</Button>}
      {!b.readonly && said && onChange && <IconButton icon="edit" size={14} label={`Change your answer on ${short}`} onClick={onChange} />}
      {/* What was said of the whole session stands above the board until whoever asked puts it away. */}
      {!b.readonly && whole && l.is !== "waiting" && own && <IconButton icon="x" size={14} label={`Remove ${first.value.to.name}'s answer`} onClick={() => b.takeBack(first)} />}
    </p>
  );
}

/** The two answers, for the one who was asked: a press for looks good, a line for what they would change. */
function MyAnswer({ b, v, short, next, onDone }: { b: LooksBoard; v: LookView; short: string; next: LookView | null; onDone: () => void }) {
  const had = v.value.answer;
  const form = useRef<HTMLFormElement>(null), box = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<string | null>(() => b.kept(v.id) ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false), alive = useRef(true), pressed = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const field = () => form.current?.querySelector<HTMLTextAreaElement>("textarea");
  // Changing an answer starts at its buttons; opening the line starts in it.
  useEffect(() => { if (had && draft === null) box.current?.querySelector<HTMLElement>("button")?.focus(); }, []);
  useEffect(() => { if (draft !== null && pressed.current) field()?.focus(); pressed.current = false; }, [draft !== null]);
  const type = (t: string) => { const words = t.slice(0, LOOK_CHANGE_MAX); b.keep(v.id, words); setDraft(words); setProblem(null); };
  const cancel = () => { b.keep(v.id, null); setDraft(null); setProblem(null); onDone(); };
  const send = async (change: string | null) => {
    if (sending.current || change === "") return;
    sending.current = true;
    const held = !!box.current?.contains(document.activeElement);
    setBusy(true); setProblem(null);
    const why = await b.answer(v.id, change);
    sending.current = false;
    // Sent, the words go from where they were kept, also when the card was drawn again in another lane meanwhile.
    if (why === null && (change === null || b.kept(v.id)?.trim() === change)) b.keep(v.id, null);
    if (!alive.current) return;
    setBusy(false);
    if (why !== null) { setProblem(why); if (held && focusLost()) (field() ?? box.current?.querySelector<HTMLElement>("button"))?.focus(); return; }
    setDraft(null);
    onDone();
  };
  return (
    <div ref={box} class="look-mine">
      {draft === null ? (
        <div class="look-acts">
          <Button size="sm" icon="check" busy={busy} disabled={busy} label={`Looks good: ${short}`} onClick={() => { void send(null); }}>Looks good</Button>
          <Button size="sm" disabled={busy} label={`I would change something: ${short}`} onClick={() => { pressed.current = true; setProblem(null); setDraft(b.kept(v.id) ?? had?.change ?? ""); }}>I would change…</Button>
          {had ? <Button size="sm" kind="ghost" onClick={cancel}>Cancel</Button> : next && <NextOne b={b} next={next} />}
        </div>
      ) : (
        <form ref={form} class="card-edit" onSubmit={(e) => { e.preventDefault(); void send(draft.trim()); }}
          onKeyDown={(e) => { if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return; e.preventDefault(); cancel(); }}>
          <CardField ariaLabel={`What you would change about ${short}`} placeholder="What you would change" value={draft} onInput={type} onEnter={() => { void send(draft.trim()); }} />
          <Button size="sm" kind="primary" type="submit" busy={busy} disabled={busy || draft.trim() === ""}>{busy ? "Sending…" : "Send"}</Button>
          <Button size="sm" onClick={cancel}>Cancel</Button>
        </form>
      )}
      {problem && <p class="look-problem" role="alert"><Icon name="warn" size={12} /><span>{problem}</span></p>}
    </div>
  );
}

// ------------------------------------------------------------------ asking

interface AskProps {
  /** The card's words, or null for the whole session. */
  about: string | null;
  me: string;
  people(): Promise<{ id: string; name: string; email?: string }[]>;
  /** The asks there are about it, as they come in. */
  asked: readonly LookView[];
  gone: boolean; readonly: boolean;
  /** Null when they were asked, else why not, in words. */
  ask(who: Person, note: string): Promise<string | null>;
  onClose(): void;
}

export function AskDialog(p: AskProps) {
  const [people, setPeople] = useState<ReturnType<typeof askable> | "loading" | "failed">("loading");
  const [to, setTo] = useState(""), [note, setNote] = useState("");
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const asking = useRef(false), alive = useRef(true), turn = useRef(0);
  const load = () => {
    const mine = ++turn.current, put = (v: typeof people) => { if (alive.current && mine === turn.current) setPeople(v); };
    setPeople("loading");
    p.people().then((all) => {
      const list = askable(all, p.me), only = list.length === 1 ? list[0] : undefined;
      put(list);
      if (only && alive.current) setTo((was) => was || only.person.id);
    }, () => put("failed"));
  };
  useEffect(() => { alive.current = true; load(); return () => { alive.current = false; }; }, []);

  const list = Array.isArray(people) ? people : [], who = list.find((x) => x.person.id === to)?.person;
  const before = busy ? undefined : p.asked.find((l) => l.value.to.id === to)?.value, waits = !!before && !before.answer;
  const stop = busy || !who || waits || p.gone || p.readonly;
  const send = async () => {
    if (asking.current || stop || !who) return;
    asking.current = true;
    setBusy(true); setProblem(null);
    const why = await p.ask(who, note);
    asking.current = false;
    if (!alive.current) return;
    setBusy(false);
    if (why === null) p.onClose(); else setProblem(why);
  };
  return (
    <Dialog title="Ask someone to look" sub={p.about === null ? "At this whole session" : `At “${p.about}”`} class="creative-ask-look" width={440} typed={[busy ? "" : note.trim()]} onClose={p.onClose} footer={
      <><Button onClick={p.onClose}>{busy ? "Close" : "Cancel"}</Button><Button kind="primary" busy={busy} disabled={stop} onClick={() => void send()}>{busy ? "Asking…" : who ? `Ask ${who.name}` : "Ask"}</Button></>
    }>
      <form class="creative-ask-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        {people !== "failed" && !(Array.isArray(people) && list.length === 0) && (
          <Select label="Who" value={to} disabled={busy} onChange={setTo}
            options={people === "loading" ? [{ value: "", label: "Finding the people here…" }] : [{ value: "", label: "Choose a teammate" }, ...list.map((x) => ({ value: x.person.id, label: x.label }))]} />
        )}
        {people === "failed" && <p role="status">The people here could not be read, so nobody can be asked yet. <LinkButton size="inline" onClick={load}>Try again</LinkButton></p>}
        {Array.isArray(people) && list.length === 0 && <p role="status">Nobody else here can answer yet. Add people to this project first.</p>}
        <Field label="What to look at (optional)" value={note} disabled={busy} onInput={(v) => setNote(v.slice(0, LOOK_NOTE_MAX))} onEnter={() => void send()} />
        {waits && before ? <p role="status">{already(before, p.me)}</p>
          : who && <p role="status">{`${who.name} is told ${canTell() ? `in their inbox and on this ${p.about === null ? "session" : "card"}` : `in Creative: on this ${p.about === null ? "session" : "card"} and in their list of sessions`}. Everyone who can open the session can see who is asked and what you write here.`}
            {before && ` ${who.name} answered already. Asking again takes that answer away.`}</p>}
        {p.gone && <p role="status">This card is no longer on the board, so nobody can be asked to look at it.</p>}
        {p.readonly && !p.gone && <p role="status">You can only view this session now, so you cannot ask anyone.</p>}
        <ErrorNote error={problem} />
      </form>
    </Dialog>
  );
}
