// "Export…": a chat, a part of it or one answer as something to keep or pass on. What goes is on the left, how it will look on the
// right, and the preview is the document itself: the file, the paper, the picture and the copy are all made from the same one.
// Nothing leaves before a button is pressed, and nothing here puts a chat on the internet.
import { Banner, BusyButton, Button, Checkbox, Dialog, Disclosure, EmptyPanel, Field, Icon, MenuItem, Popover, RadioGroup, Segmented, Select, Spinner, useKeepFocus } from "@mini/kit";
import { SEND_TO } from "@mini/sdk/sendTo";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { answerWithQuestion, type ChatDoc, chatDocument, type DocTurn, messagesWord, type Pick, pickedTurns, type Show, SHOW_FIRST, takeOut, textsOf } from "../../core/takeout/document";
import { type Hiding, HIDE_FIRST, type PrivateFound, type PrivateKind, privacyOf, wordsToHide } from "../../core/takeout/hide";
import { documentHtml } from "../../core/takeout/page";
import { type Look, LOOKS, lookOf, type StyleId, styleSheet } from "../../core/takeout/styles";
import { kindRefusal } from "../../core/team/shared";
import type { Run } from "../../core/types";
import { toast } from "../common";
import type { Controller } from "../controller";
import { SAVE_TO_NOTES_LABEL } from "../notesFromChat";
import { TeamDoor } from "../team/door";
import { drawMath } from "./math";
import { copyOut, type Format, keepInFiles, type Made, nameOf, saveFile, textOf, toApp, toNotes, type Went } from "./out";
import { drawPictures } from "./picture";
import "./exportChat.css";

export const EXPORT_CHAT = "Export…";

const FORMATS: readonly { id: Format; name: string; icon: "globe" | "print" | "image" | "code" | "text"; says: string; save: string }[] = [
  { id: "page", name: "Web page", icon: "globe", says: "One file that opens in any browser. Mini can turn it back into a chat.", save: "Save web page" },
  { id: "pdf", name: "PDF", icon: "print", says: "Opens your print window. Choose “Save as PDF” there, or print it.", save: "Print or save PDF" },
  { id: "picture", name: "Picture", icon: "image", says: "A PNG to post or send. A long chat becomes several.", save: "Save picture" },
  { id: "markdown", name: "Markdown", icon: "code", says: "For notes and writing apps. Mini can turn it back into a chat.", save: "Save Markdown" },
  { id: "text", name: "Text", icon: "text", says: "Only the words, for anywhere.", save: "Save text" },
];
const STYLED: ReadonlySet<Format> = new Set(["page", "pdf", "picture"]);
/** What the window remembers from last time, on this device: how things look, never what was in them. */
export const TAKEOUT_KEY = "takeout-look";
interface Kept { format?: Format; look?: StyleId; show?: Partial<Show> }

/** A preview shows this many messages: the file has all of them. */
const PREVIEW_TURNS = 40, PREVIEW_CHARS = 60_000;

const FOUND: Record<PrivateKind, [one: string, many: string]> = {
  secrets: ["password, key or card number", "passwords, keys or card numbers"], emails: ["email address", "email addresses"], phones: ["phone number", "phone numbers"], folders: ["folder with a name in it", "folders with a name in them"],
};
const firstLine = (t: DocTurn): string => t.text.replace(/```[\s\S]*?(```|$)/g, "Code").replace(/[#*_`>|]/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim().slice(0, 120) || (t.attached.length ? "Only files" : "Only steps");

/** A value once it has rested for a moment, so typing does not draw the preview at every letter. */
function useRested<T>(value: T, ms = 180): T {
  const [rested, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return rested;
}
const NARROW = "(max-width: 779px)";
function useNarrow(): boolean {
  const media = typeof matchMedia === "function" ? matchMedia(NARROW) : undefined, [narrow, set] = useState(!!media?.matches);
  useEffect(() => { const on = () => set(!!media?.matches); media?.addEventListener("change", on); return () => media?.removeEventListener("change", on); }, []);
  return narrow;
}

async function readChat(c: Controller, id: string): Promise<ChatDoc | undefined> {
  const open = c.state.conv, conv = open?.id === id ? open : await c.store.getConversation(id);
  if (!conv) return undefined;
  const ids = conv.items.flatMap((it) => (it.kind === "run" ? [it.runId] : [])), rest = ids.filter((r) => !c.state.runs[r]);
  const got = new Map<string, Run | undefined>(await Promise.all(rest.map(async (r) => [r, await c.store.getRun(r, { readOnly: true }).catch(() => undefined)] as const)));
  return chatDocument(conv, Object.fromEntries(ids.map((r) => [r, c.state.runs[r] ?? got.get(r)])));
}

export interface ExportAsk { /** The chat. */ id: string; /** Start with this answer and what was asked for it. */ item?: string }

export function ExportChatDialog({ c, ask, onClose }: { c: Controller; ask: ExportAsk; onClose: () => void }) {
  const [doc, setDoc] = useState<ChatDoc | "gone" | "failed">();
  const [kept, setKept] = useState<Kept>();
  const [again, setAgain] = useState(0);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => {
    setDoc(undefined);
    void Promise.all([readChat(c, ask.id), Promise.resolve(c.store.kv.get<Kept>(TAKEOUT_KEY)).catch(() => undefined)]).then(([d, k]) => {
      if (!live.current) return;
      setKept(k && typeof k === "object" ? k : {});
      setDoc(d ?? "gone");
    }, () => { if (live.current) setDoc("failed"); });
  }, [c, ask.id, again]);
  const close = <Button onClick={onClose}>Close</Button>;
  if (doc === undefined) return <Dialog title="Export chat" class="tk-dialog" width={1000} onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}><div class="tk-wait" role="status"><Spinner size={16} label="" /><p>Opening the chat…</p></div></Dialog>;
  if (doc === "failed") return <Dialog title="Export chat" width={460} onClose={onClose} footer={<>{close}<Button kind="primary" onClick={() => setAgain((n) => n + 1)}>Try again</Button></>}><EmptyPanel size="compact" icon="warn" title="This chat could not be read" body="Nothing was exported. The chat itself is as it was." /></Dialog>;
  if (doc === "gone" || !doc.turns.length) return <Dialog title="Export chat" width={460} onClose={onClose} footer={close}><EmptyPanel size="compact" icon="chat" title={doc === "gone" ? "This chat is no longer here" : "Nothing to export yet"} body={doc === "gone" ? "It may have been deleted on this or another device." : doc.writing ? "The first answer is still being written. Come back when it is done." : "Once something is said in this chat, you can take it with you from here."} /></Dialog>;
  return <Window key={again} c={c} doc={doc} kept={kept ?? {}} item={ask.item} onClose={onClose} />;
}

function Window({ c, doc, kept, item, onClose }: { c: Controller; doc: ChatDoc; kept: Kept; item?: string | undefined; onClose: () => void }) {
  const { turns } = doc, one = useMemo(() => (item ? answerWithQuestion(turns, item) : []), [item, turns]);
  const [format, setFormat] = useState<Format>(one.length ? "picture" : FORMATS.some((f) => f.id === kept.format) ? (kept.format as Format) : "page");
  const [look, setLook] = useState<Look>(lookOf(kept.look));
  const [show, setShow] = useState<Show>({ ...SHOW_FIRST, ...Object.fromEntries(Object.entries(kept.show ?? {}).filter(([k, v]) => k in SHOW_FIRST && typeof v === "boolean")) });
  const [part, setPart] = useState<Pick["kind"]>(one.length ? "some" : "all");
  const [range, setRange] = useState({ from: turns[0]?.id ?? "", to: turns.at(-1)?.id ?? "" });
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set(one.length ? one : turns.map((t) => t.id)));
  const [hiding, setHiding] = useState<Omit<Hiding, "words">>(HIDE_FIRST);
  const [title, setTitle] = useState(doc.title), [you, setYou] = useState("You"), [also, setAlso] = useState("");
  const [busy, setBusy] = useState<"save" | "copy" | "keep">(), [said, setSaid] = useState<Went>();
  const [view, setView] = useState<"options" | "preview">("options");
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const more = useRef<HTMLSpanElement>(null), live = useRef(true), narrow = useNarrow(), door = useContext(TeamDoor);
  useEffect(() => () => { live.current = false; }, []);

  const pick = useMemo((): Pick => (part === "all" ? { kind: "all" } : part === "range" ? { kind: "range", ...range } : { kind: "some", ids: ticked }), [part, range, ticked]);
  const picked = useMemo(() => pickedTurns(turns, pick), [turns, pick]);
  const found = useMemo(() => privacyOf(textsOf(picked, show, title)).found(), [picked, show, title]);
  const wish = useMemo(() => ({ pick, show, title, you, hiding: { ...hiding, words: wordsToHide(also) } }), [pick, show, title, you, hiding, also]);
  const rested = useRested(wish);
  const made = useMemo((): Made => ({ doc: takeOut(doc, rested), format, look, show: rested.show }), [doc, rested, format, look]);
  /** What is on screen now, also when the preview has not caught up with the last letter typed. */
  const now = (): Made => (rested === wish ? made : { ...made, doc: takeOut(doc, wish), show });
  const shape = FORMATS.find((f) => f.id === format) ?? (FORMATS[0] as (typeof FORMATS)[number]), nothing = !picked.length;

  // How it looked last time is where the next one starts. One answer is its own case and changes nothing.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!one.length) void Promise.resolve(c.store.kv.set(TAKEOUT_KEY, { format, look: look.id, show } satisfies Kept)).catch(() => undefined);
  }, [format, look, show]);
  useEffect(() => { setSaid(undefined); }, [made]);

  const run = async (what: "save" | "copy" | "keep", way: (m: Made) => Promise<Went> | Went, stays = false) => {
    if (busy || nothing) return;
    setMenu(undefined);
    setSaid(undefined);
    setBusy(what);
    // Lets "Saving…" be drawn before a long picture holds the window up. A copy has to follow the press at once.
    if (what !== "copy") await new Promise((ok) => setTimeout(ok, 30));
    const went = await Promise.resolve().then(() => way(now())).catch((): Went => ({ ok: false, says: "Something went wrong and nothing was exported. Try again." }));
    if (!live.current) return;
    setBusy(undefined);
    if (went.ok && !stays) { if (went.says) toast(c, went.says); onClose(); } else if (went.says) setSaid(went);
  };
  const conv = c.state.convs.find((x) => x.id === doc.id), mayShare = !!door?.scope.capabilities.canWrite && !!conv && !kindRefusal(conv);
  const openMenu = () => { const r = more.current?.getBoundingClientRect(); if (r) setMenu(menu ? undefined : { x: Math.max(8, r.right - 260), y: r.top - 6 }); };

  const options = (
    <div class="tk-options">
      <section class="tk-part" aria-label="Kind of file">
        <RadioGroup label="Export as" class="tk-formats">
          {FORMATS.map((f) => <button key={f.id} type="button" role="radio" aria-checked={f.id === format} class="tk-format" onClick={() => setFormat(f.id)}><Icon name={f.icon} size={17} /><span>{f.name}</span></button>)}
        </RadioGroup>
        <p class="tk-says">{shape.says}</p>
      </section>
      {STYLED.has(format) && <section class="tk-part" aria-label="Style">
        <h3>Style</h3>
        <RadioGroup label="Style" class="tk-looks">
          {LOOKS.map((l) => <button key={l.id} type="button" role="radio" aria-checked={l.id === look.id} class="tk-look" title={l.says} onClick={() => setLook(l)}><Swatch look={l} /><span>{l.name}</span></button>)}
        </RadioGroup>
      </section>}
      <section class="tk-part" aria-label="Messages">
        <div class="tk-head"><h3>Messages</h3><span class="muted" role="status">{picked.length === turns.length ? messagesWord(turns.length) : `${picked.length.toLocaleString("en-US")} of ${messagesWord(turns.length)}`}</span></div>
        <Segmented<Pick["kind"]> kind="choice" label="Which messages" value={part} onChange={setPart} items={[{ value: "all", label: "Whole chat" }, { value: "range", label: "From, to" }, { value: "some", label: "Choose" }]} />
        {part === "range" && <div class="tk-range">
          <Select label="From" value={range.from} options={turnOptions(turns)} onChange={(from) => setRange((r) => ({ ...r, from }))} />
          <Select label="To" value={range.to} options={turnOptions(turns)} onChange={(to) => setRange((r) => ({ ...r, to }))} />
        </div>}
        {part === "some" && <Choose turns={turns} ticked={ticked} onTick={setTicked} />}
        {doc.missing > 0 && <p class="tk-note"><Icon name="info" size={13} />{doc.missing === 1 ? "One answer is no longer saved, so it is not in it." : `${doc.missing} answers are no longer saved, so they are not in it.`}</p>}
        {doc.writing && <p class="tk-note"><Icon name="info" size={13} />The answer being written now is not in it.</p>}
      </section>
      <Include turns={picked} show={show} onShow={setShow} />
      {found.length > 0 && <Private found={found} hiding={hiding} onHide={(k, on) => setHiding((h) => ({ ...h, [k]: on }))} />}
      {doc.secret && <p class="tk-note"><Icon name="lock" size={13} />Part of this chat used a private tab or a Room. Its sources are left out; read the words before you pass them on.</p>}
      <Disclosure title="More options" sub="Name, your name, words to hide" class="tk-more">
        <div class="tk-fields">
          <Field label="Name" value={title} onInput={setTitle} placeholder={doc.title} />
          <Field label="Your name in it" value={you} onInput={setYou} placeholder="You" />
          <Field label="Also hide these words" value={also} onInput={setAlso} placeholder="Priya, 14 Elm Road" hint="Names or anything else, with commas between them." />
        </div>
      </Disclosure>
    </div>
  );
  const preview = <Preview made={made} nothing={nothing} onChoose={() => { setPart("all"); setView("options"); }} />;

  return (
    <Dialog title={one.length ? "Export this answer" : "Export chat"} sub={<span dir="auto">{doc.title}</span>} class="tk-dialog" width={1000} onClose={busy === "save" ? undefined : onClose} first={'.tk-format[aria-checked="true"]'} footer={<>
      <span class={`tk-said${said && !said.ok ? " bad" : ""}`} role={said && !said.ok ? "alert" : "status"}>{said ? <><Icon name={said.ok ? "check" : "warn"} size={13} />{said.says}</> : null}</span>
      <span ref={more}><Button icon="share" haspopup="menu" expanded={!!menu} disabled={nothing || !!busy} onClick={openMenu}>{busy === "keep" ? "Saving…" : "Send or keep"}</Button></span>
      <Button icon="copy" disabled={nothing || !!busy} onClick={() => void run("copy", copyOut, true)}>{busy === "copy" ? "Copying…" : "Copy"}</Button>
      <BusyButton kind="primary" busy={busy === "save"} busyLabel={format === "pdf" ? "Opening…" : "Saving…"} disabled={nothing || !!busy} onClick={() => void run("save", saveFile)}>{shape.save}</BusyButton>
    </>}>
      {narrow ? <>
        <Segmented label="Options or preview" value={view} onChange={setView} items={[{ value: "options", label: "Options" }, { value: "preview", label: "Preview" }]} />
        {view === "options" ? options : preview}
      </> : <div class="tk-two">{options}{preview}</div>}
      {menu && <Popover x={menu.x} y={menu.y} up width={260} label="Send or keep" from={more.current} onClose={() => { setMenu(undefined); more.current?.querySelector("button")?.focus({ preventScroll: true }); }}>
        {format !== "pdf" && <MenuItem icon="folder" sub={format === "picture" ? "In the Pictures folder of this workspace" : "In the Chats folder of this workspace"} onClick={() => void run("keep", (m) => keepInFiles(c, m))}>Save in Files</MenuItem>}
        <MenuItem icon="note" sub="You look it over there first" onClick={() => void run("keep", (m) => toNotes(c, m))}>{SAVE_TO_NOTES_LABEL}</MenuItem>
        <MenuItem icon="send" sub="Its words, to an app you pick" onClick={() => void run("keep", (m) => toApp(c, m))}>{SEND_TO}</MenuItem>
        {mayShare && <MenuItem icon="users" sub="Opens its own window" onClick={() => { setMenu(undefined); onClose(); door?.share(doc.id, item); }}>{`Share with ${door?.team}…`}</MenuItem>}
      </Popover>}
    </Dialog>
  );
}

const turnOptions = (turns: readonly DocTurn[]) => turns.map((t, i) => ({ value: t.id, label: `${i + 1}. ${t.name}: ${firstLine(t).slice(0, 60)}` }));

/** The look, small: its page, a heading, what was asked and an answer. */
function Swatch({ look }: { look: Look }) {
  const bubble = look.id === "bubbles";
  return (
    <span class={`tk-swatch ${look.id}`} aria-hidden="true" style={{ background: `linear-gradient(180deg, ${look.page[0]}, ${look.page[1]})`, color: look.ink, borderColor: look.hair }}>
      <i class="h" style={{ background: look.ink }} />
      <i class="y" style={{ background: look.you || "transparent", ...(look.you ? {} : { boxShadow: `inset 2px 0 0 ${look.accent}` /* style-ok: the look's own colour, in a small drawing */ }) }}><i style={{ background: look.youInk }} /></i>
      <i class="a" style={bubble ? { background: look.card } : {}}><i style={{ background: look.soft }} /><i style={{ background: look.soft }} /><i style={{ background: look.accent }} /></i>
    </span>
  );
}

const SHOWN = 150;
/** Every message with its own tick. Shift and a press ticks everything from the last one pressed. */
function Choose({ turns, ticked, onTick }: { turns: readonly DocTurn[]; ticked: ReadonlySet<string>; onTick: (next: ReadonlySet<string>) => void }) {
  const last = useRef<number>(), shift = useRef(false), [most, setMost] = useState(SHOWN), list = useRef<HTMLUListElement>(null);
  const answers = useMemo(() => turns.filter((t) => t.who === "agent").map((t) => t.id), [turns]);
  useKeepFocus(list);
  // One answer starts with itself in sight, however far down it is.
  useLayoutEffect(() => {
    const at = turns.findIndex((t) => ticked.has(t.id));
    if (at >= most) setMost(at + 20);
    if (at > 2 && ticked.size < turns.length) requestAnimationFrame(() => list.current?.children[at]?.scrollIntoView({ block: "nearest" }));
  }, []);
  const tick = (i: number, on: boolean) => {
    const next = new Set(ticked), from = shift.current && last.current !== undefined ? last.current : i;
    for (const t of turns.slice(Math.min(from, i), Math.max(from, i) + 1)) if (on) next.add(t.id); else next.delete(t.id);
    last.current = i;
    onTick(next);
  };
  return (
    <div class="tk-choose">
      <div class="tk-quick">
        <Button size="sm" kind="ghost" onClick={() => onTick(new Set(ticked.size ? [] : turns.map((t) => t.id)))}>{ticked.size ? "Clear" : "Select all"}</Button>
        {answers.length > 0 && answers.length < turns.length && <Button size="sm" kind="ghost" onClick={() => onTick(new Set(answers))}>Only answers</Button>}
        {answers.length > 1 && <Button size="sm" kind="ghost" onClick={() => onTick(new Set(answerWithQuestion(turns, answers.at(-1) ?? "")))}>Last answer</Button>}
      </div>
      <ul ref={list} aria-label="Messages to export" onPointerDown={(e) => { shift.current = e.shiftKey; }} onKeyDown={(e) => { shift.current = e.shiftKey; }}>
        {turns.slice(0, most).map((t, i) => <li key={t.id}><Checkbox size="sm" checked={ticked.has(t.id)} onChange={(on) => tick(i, on)} label={<span class="tk-line"><b>{t.name}</b><span dir="auto">{firstLine(t)}</span></span>} /></li>)}
        {turns.length > most && <li><Button size="sm" kind="ghost" onClick={() => setMost((n) => n + SHOWN)}>{`Show ${Math.min(SHOWN, turns.length - most)} more`}</Button></li>}
      </ul>
      <p class="tk-says">Hold Shift to tick several at once.</p>
    </div>
  );
}

/** What may go along with the words. Only what these messages have. */
function Include({ turns, show, onShow }: { turns: readonly DocTurn[]; show: Show; onShow: (s: Show) => void }) {
  const steps = turns.reduce((n, t) => n + t.steps.length, 0), sources = turns.reduce((n, t) => n + t.sources.length, 0), files = turns.reduce((n, t) => n + t.attached.length, 0);
  const row = (k: keyof Show, label: string, sub?: string) => <Checkbox size="sm" checked={show[k]} onChange={(on) => onShow({ ...show, [k]: on })} label={label} {...(sub ? { sub } : {})} />;
  return (
    <section class="tk-part tk-ticks" aria-label="Include">
      <h3>Include</h3>
      {sources > 0 && row("sources", sources === 1 ? "The source it read" : `The ${sources} sources it read`)}
      {steps > 0 && row("steps", "What the agent did", `${steps === 1 ? "1 step" : `${steps} steps`}, by name. Never what a step sent or got back.`)}
      {files > 0 && row("attached", files === 1 ? "The attached file's name" : "Names of attached files", "The files themselves stay here.")}
      {turns.some((t) => t.at) && row("times", "The time of each message")}
    </section>
  );
}

/** What looks private, and whether it stays out. A secret that would go is said out loud. */
function Private({ found, hiding, onHide }: { found: readonly PrivateFound[]; hiding: Omit<Hiding, "words">; onHide: (k: PrivateKind, on: boolean) => void }) {
  const secret = found.find((f) => f.kind === "secrets"), goes = !!secret && !hiding.secrets, held = !!secret && hiding.secrets;
  const many = secret && secret.count > 1;
  return (
    <section class="tk-part tk-ticks" aria-label="Private details">
      <h3>Private details</h3>
      {goes && <Banner tone="danger" role="alert" title={many ? `${secret.count} things that look secret will be in it` : "Something that looks secret will be in it"}>Anyone who gets this can read {many ? "them" : "it"}.</Banner>}
      {held && <Banner tone="warn" title={many ? `${secret.count} things look like passwords or keys` : "Something looks like a password or key"}>{many ? "They are" : "It is"} left out. Read the preview for anything else that is private.</Banner>}
      {found.map((f) => {
        const [singular, plural] = FOUND[f.kind];
        return <Checkbox key={f.kind} size="sm" checked={hiding[f.kind]} onChange={(on) => onHide(f.kind, on)} label={`Hide ${f.count === 1 ? `1 ${singular}` : `${f.count.toLocaleString("en-US")} ${plural}`}`} {...(f.like.length ? { sub: <span dir="ltr">{f.like.join(", ")}</span> } : {})} />;
      })}
    </section>
  );
}

function Preview({ made, nothing, onChoose }: { made: Made; nothing: boolean; onChoose: () => void }) {
  const { doc, format, look, show } = made, long = STYLED.has(format) && format !== "picture" && doc.turns.length > PREVIEW_TURNS;
  const name = nameOf(made);
  return (
    <section class="tk-preview" aria-label="Preview">
      <div class="tk-bar"><Icon name={FORMATS.find((f) => f.id === format)?.icon ?? "file"} size={13} /><span class="tk-name" dir="auto" title={name}>{name}</span></div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling part must take focus so the keyboard can scroll it. */}
      <div class="tk-page" tabIndex={0} role="group" aria-label={`Preview of ${name}`} style={STYLED.has(format) && !nothing ? { background: look.page[1] } : undefined}>
        {nothing ? <EmptyPanel size="compact" icon="chat" title="No messages chosen" body="Tick a message to see it here." secondary={{ label: "Use the whole chat", onClick: onChoose }} />
          : format === "picture" ? <PictureView made={made} />
            : STYLED.has(format) ? <PageView made={made} />
              : <pre class="tk-text">{cutText(textOf(made))}</pre>}
        {!nothing && long && <p class="tk-rest">{`The first ${PREVIEW_TURNS} of ${messagesWord(doc.turns.length)}. The file has all of them.`}</p>}
        {!nothing && !STYLED.has(format) && textOf(made).length > PREVIEW_CHARS && <p class="tk-rest">Only the start is shown. The file has all of it.</p>}
        <span class="sr-only">{show.steps ? "With what the agent did." : ""}</span>
      </div>
    </section>
  );
}
const cutText = (t: string): string => (t.length > PREVIEW_CHARS ? `${t.slice(0, PREVIEW_CHARS)}…` : t);

/** The page itself, in a shadow root: its look stays in there and Mini's stays out. Its links are words here, so nothing opens by a slip. */
function PageView({ made }: { made: Made }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    const html = documentHtml(made.doc, { look: made.look, times: made.show.times, math: drawMath, open: true }, PREVIEW_TURNS).replace(/<a href="[^"]*"/g, "<a").replace(/<summary>/g, '<summary tabindex="-1">');
    root.innerHTML = `<style>${styleSheet(made.look)}.mini-chat{zoom:.88}</style>${html}`;
  }, [made]);
  return <div ref={host} />;
}

function PictureView({ made }: { made: Made }) {
  const host = useRef<HTMLDivElement>(null), [state, setState] = useState<{ of: number; cut: boolean } | "failed">();
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const drawn = (() => { try { return drawPictures(made.doc, { look: made.look, times: made.show.times, math: drawMath, first: true, scale: 1.5 }); } catch { return undefined; } })();
    const sheet = drawn?.sheets[0];
    if (!drawn || !sheet) { el.replaceChildren(); setState("failed"); return; }
    sheet.setAttribute("role", "img");
    sheet.setAttribute("aria-label", `Picture of ${made.doc.title}`);
    el.replaceChildren(sheet);
    setState({ of: drawn.of, cut: drawn.cut });
  }, [made]);
  return <>
    <div ref={host} class="tk-picture" />
    {state === "failed" && <EmptyPanel size="compact" icon="image" title="No preview here" body="This window can't draw pictures. Choose another kind of file." />}
    {state && state !== "failed" && state.of > 1 && <p class="tk-rest">{`Picture 1 of ${state.of}. They are saved together as a ZIP.${state.cut ? " Only the first 30 fit: choose fewer messages to get the rest." : ""}`}</p>}
  </>;
}
