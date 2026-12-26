// Under one shared check-in: the short answers to it, the words of thanks for its lines, and the box to write some. "Thank" and "React"
// stand in the row with Reply. See highlights.ts for what they are and Talk.tsx for the row.
import type { ComponentChildren } from "preact";
import { useId, useRef, useState } from "preact/hooks";
import { Avatar, Button, ChipGroup, ErrorNote, formatShortcut, Icon, IconButton, Kbd, LinkButton, Popover, Select, TextArea, useListMotion } from "@mini/kit";
import { authorId } from "./checkinBody";
import type { Context, Update } from "./core";
import { Glyph, heart, saidGlyph } from "./highlightGlyphs";
import { answeredBy, canAnswer, doneLines, SAYS, THANKS_MAX, type Moment, type Say, type Thanks } from "./highlights";
import { useFocusNext } from "./keepFocus";
import type { Client } from "./service";
import { EntryTalk } from "./Talk";
import type { Highlights, TakenBack } from "./useHighlights";
import { usePeople } from "./usePeople";
import type { Talk } from "./useTalk";
import "./highlights.css";

/** Thanks that show at once under a check-in. */
const FIRST = 2, FACES = 3, MENU_WIDTH = 220;

/** Everything under a shared check-in: what was said of it, then its replies. */
export function EntryFoot({ u, talk, good, ctx, client, visible, onNotice, stands }: { u: Update; talk: Talk; good: Highlights; ctx: Context; client: Client; visible: boolean; onNotice(text: string): void; stands?(task: string, blocker: string): ComponentChildren }) {
  const root = useRef<HTMLDivElement>(null), { focus, focusOn } = useFocusNext(root);
  const [writing, setWriting] = useState(false), [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [problem, setProblem] = useState<string | null>(null);
  const may = good.ready && good.canWrite && canAnswer(u, good.me), draft = good.writing(u.id), box = writing && may;
  const thank = () => {
    setProblem(null); setWriting(true); focusOn(".hl-box textarea", true);
    if (!draft) good.write(u.id, { words: doneLines(u)[0]?.words ?? "", text: "" });
    const area = root.current?.querySelector<HTMLTextAreaElement>(".hl-box textarea");
    if (area) { focus.current = null; area.focus(); }
  };
  const close = () => { setWriting(false); setProblem(null); if (!draft?.text.trim()) good.write(u.id, null); focusOn(".hl-thank", true); };
  const answer = async (say: Say) => { setProblem(null); setProblem(await good.answer(u, say)); };
  const who = u.author?.name.trim() || "", said = new Set(good.answers(u.id).flatMap(a => a.people.some(p => p.mine) ? [a.say] : [])), kept = !!draft?.text.trim() && !box;
  const acts = may ? <>
    <LinkButton tone="muted" class="hl-thank" expanded={box} label={kept ? `Finish your thanks to ${who}` : `Thank ${who}`} onClick={() => { if (box) close(); else thank(); }}>{kept ? "Finish your thanks" : "Thank"}</LinkButton>
    <LinkButton tone="muted" class="hl-react" haspopup="menu" expanded={!!menu} label={`React to ${who}’s check-in`} onClick={e => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setMenu(menu ? null : { x: r.left, y: r.bottom + 4 });
    }}>React</LinkButton>
    {menu && <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={`React to ${who}’s check-in`} onClose={() => setMenu(null)}>
      {SAYS.map(s => <button key={s.id} type="button" role="menuitemcheckbox" aria-checked={said.has(s.id)} class={`mi hl-pick${said.has(s.id) ? " sel" : ""}`} data-say={s.id} onClick={() => { setMenu(null); void answer(s.id); }}><span class="mi-ic"><Glyph of={saidGlyph(s.id)} size={16} /></span><span class="t">{s.label}</span>{said.has(s.id) && <span class="mi-ic"><Icon name="check" size={14} /></span>}</button>)}
    </Popover>}
  </> : null;
  return <div ref={root} class="hl-foot">
    {good.ready && <Answers u={u} good={good} may={may} onPress={say => void answer(say)} />}
    {good.ready && <ThanksList u={u} good={good} onNotice={onNotice} />}
    <EntryTalk u={u} talk={talk} visible={visible} onNotice={onNotice} stands={stands} acts={acts} />
    <ErrorNote error={problem} />
    {box && <ThanksBox u={u} good={good} ctx={ctx} client={client} onClose={close} onSent={() => { setWriting(false); onNotice(good.offline ? `Your thanks go to ${who} when you are back online.` : `You thanked ${who}.`); focusOn(".hl-thank", true); }} />}
  </div>;
}

/** The short answers given so far, with the faces of who gave them. One press says the same, another takes it back. */
function Answers({ u, good, may, onPress }: { u: Update; good: Highlights; may: boolean; onPress(say: Say): void }) {
  const list = good.answers(u.id);
  if (!list.length) return null;
  return <ChipGroup class="hl-answers" label={`Answers to ${u.author?.name.trim() || "this"}’s check-in`}>{list.map(a => {
    const mine = a.people.some(p => p.mine), names = answeredBy(a), more = a.people.length - FACES;
    const inside = <><Glyph of={saidGlyph(a.say)} size={15} /><span>{a.label}</span><span class="hl-faces" aria-hidden="true">{a.people.slice(0, FACES).map(p => <Avatar key={p.id} name={p.name} size={18} />)}</span>{more > 0 && <span class="hl-more" aria-hidden="true">+{more}</span>}</>;
    return may ? <button key={a.say} type="button" class="hl-answer" data-say={a.say} aria-pressed={mine} aria-label={`${a.label}: ${names}`} title={`${names}. ${mine ? "Press to take yours back" : "Press to say the same"}`} onClick={() => onPress(a.say)}>{inside}</button>
      : <span key={a.say} class="hl-answer" data-say={a.say} title={names}>{inside}<span class="sr-only">: {names}</span></span>;
  })}</ChipGroup>;
}

function ThanksList({ u, good, onNotice }: { u: Update; good: Highlights; onNotice(text: string): void }) {
  const [all, setAll] = useState(false), [undo, setUndo] = useState<TakenBack | null>(null), [problem, setProblem] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null), root = useRef<HTMLDivElement>(null), { focus, focusOn } = useFocusNext(root);
  const given = good.of(u.id).flatMap(m => m.thanks.map(t => ({ m, t }))).sort((a, b) => a.t.at - b.t.at), shown = all || given.length <= FIRST + 1 ? given : given.slice(0, FIRST);
  useListMotion(list, shown.map(x => x.t.entry));
  if (!given.length && !undo && !problem) return null;
  const takeBack = async (m: Moment, t: Thanks) => {
    setProblem(null); onNotice(""); focusOn(".talk-undo button", true);
    const out = await good.takeBack(m, t.entry);
    if ("why" in out) { focus.current = null; setProblem(out.why); return; }
    setUndo(out.undo);
  };
  const putBack = async () => {
    const what = undo;
    if (!what) return;
    setUndo(null); focusOn(".hl-given button", true);
    const why = await good.putBack(what);
    if (why) { focus.current = null; setProblem(why); setUndo(what); }
  };
  const to = u.author?.name.trim() || "", mineToo = authorId(u) === good.me;
  return <div ref={root} class="hl-thanks">
    {shown.length > 0 && <ul class="hl-given" ref={list} aria-label={`Thanks to ${mineToo ? "you" : to}`}>{shown.map(({ m, t }) => <li key={t.entry} data-flip-key={t.entry}>
      <Glyph of={heart} size={15} filled />
      <div class="hl-said"><p class="hl-by"><strong>{t.mine ? "You" : t.name}</strong> thanked {mineToo ? "you" : to}{m.line && <> for <span class="hl-for" dir="auto">{m.line}</span></>}{t.waiting && good.offline && <span class="muted"> · Not sent yet</span>}</p>
        {t.text && <p class="hl-text" dir="auto">“{t.text}”</p>}</div>
      {t.mine && good.canWrite && <span class="hl-back"><IconButton icon="undo" label="Take back your thanks" size={14} onClick={() => void takeBack(m, t)} /></span>}
    </li>)}</ul>}
    {given.length > FIRST + 1 && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={() => setAll(v => !v)}>{all ? "Show fewer" : `Show ${given.length - FIRST} more`}</Button>}
    {undo && <p class="talk-undo muted lab-small" role="status">Your thanks were taken back. <LinkButton onClick={() => void putBack()}>Undo</LinkButton></p>}
    <ErrorNote error={problem} />
  </div>;
}

const WHOLE = "";
function ThanksBox({ u, good, ctx, client, onClose, onSent }: { u: Update; good: Highlights; ctx: Context; client: Client; onClose(): void; onSent(): void }) {
  const lines = doneLines(u), draft = good.writing(u.id) ?? { words: lines[0]?.words ?? WHOLE, text: "" }, [problem, setProblem] = useState<string | null>(null), [sending, setSending] = useState(false);
  const busy = useRef(false), id = useId(), name = u.author?.name.trim() || "", over = draft.text.trim().length - THANKS_MAX, line = lines.find(l => l.words === draft.words) ?? null;
  const people = usePeople(ctx, client, [u]), here = !people || people.some(p => p.id === authorId(u));
  const given = good.of(u.id).find(m => m.words === (line?.words ?? WHOLE))?.thanks.find(t => t.mine);
  const send = async () => {
    if (busy.current || over > 0) return;
    busy.current = true; setSending(true); setProblem(null);
    const why = await good.thank(u, line, draft.text);
    busy.current = false; setSending(false); setProblem(why);
    if (!why) onSent();
  };
  // biome-ignore lint/a11y/noStaticElementInteractions: watches Escape and Ctrl/Cmd+Enter from the fields inside, which stay the keyboard path
  return <div class="hl-box mini-settle-sm" onKeyDown={e => {
    if (e.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); void send(); }
  }}>
    <div class="hl-box-head"><Glyph of={heart} size={16} filled /><h3>Thank {name}</h3><IconButton icon="x" label="Close" size={14} onClick={onClose} /></div>
    {lines.length > 0 && <Select label="For" value={line?.words ?? WHOLE} onChange={words => good.write(u.id, { ...draft, words })} options={[...lines.map(l => ({ value: l.words, label: l.line.length > 90 ? `${l.line.slice(0, 89).trimEnd()}…` : l.line })), { value: WHOLE, label: "The whole check-in" }]} />}
    <TextArea label="A few words, if you like" placeholder="What it made easier for you" rows={2} value={draft.text} onInput={text => good.write(u.id, { ...draft, text })} invalid={over > 0} describedBy={`${id}-note`} />
    {!here && <p class="muted lab-small">{name} is not in this project any more, so they may not see it.</p>}
    <div class="talk-send"><Button size="sm" kind="primary" busy={sending} disabled={over > 0} describedBy={`${id}-note`} onClick={() => void send()}>{given ? "Change your thanks" : "Send thanks"}</Button>
      <span class="muted talk-hint"><Kbd>{formatShortcut("Mod+Enter")}</Kbd> to send</span>
      <span class="muted lab-small" id={`${id}-note`}>{over > 0 ? `Shorten it by ${over} ${over === 1 ? "character" : "characters"} to send it.` : good.offline ? "You are offline. It goes out when you are back online." : `Everyone in ${good.place} can read it.`}</span></div>
    <ErrorNote error={problem} />
  </div>;
}
