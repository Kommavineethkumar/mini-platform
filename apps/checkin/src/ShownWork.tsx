// The cards under a check-in for what its writer shows with it, the box to add one, and a picture seen large. See shownWork.ts.
// Nothing is fetched to draw a card: a web page opens in the Browser, and something in Mini in its own app, once somebody presses it.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { smallPicture, pictureName } from "@mini/sdk/picture";
import { parseItemLink } from "@mini/types/itemLink";
import { Button, Dialog, ErrorNote, Field, Icon, IconButton, KindTile, LinkButton, Select, useListMotion } from "@mini/kit";
import { bare, type Update } from "./core";
import { useFocusNext } from "./keepFocus";
import { sharedApi } from "./sharedRelease";
import { cardWords, isHere, linesOf, MOST, thingFrom, TITLE_MAX, titleOf, type LineOf, type Shown, type Thing } from "./shownWork";
import type { ShownWork } from "./useShownWork";
import { heldId, type Held, type WorkDraft } from "./useWorkDraft";
import "./shownWork.css";

const ALL = "", PICTURES = "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif", FILE_MOST = 30 * 1024 * 1024;

/** One card. `onOff`: takes it off. `quiet`: without its line, where that stands above already. */
function Card({ s, work, quiet, onLook, onNotice, onOff }: { s: Shown; work: ShownWork; quiet?: boolean; onLook(s: Shown): void; onNotice(text: string): void; onOff?: () => void }) {
  const { thing: t } = s, w = cardWords(t, work.ctx, work.shared), sub = [w.sub, ...(s.line && !quiet ? [`for ${s.line}`] : []), ...(s.waiting && work.offline ? ["not sent yet"] : [])].join(" · ");
  const inside = <>{t.kind === "picture" ? <img class="wk-thumb" src={t.picture.src} alt="" width={t.picture.w} height={t.picture.h} style={t.picture.tone ? { backgroundColor: t.picture.tone } : undefined} /> : <KindTile icon={t.kind === "link" ? "globe" : "doc"} tone={t.kind === "link" ? "blue" : "violet"} />}
    <span class="wk-words"><span class="wk-title" dir="auto">{w.title}</span><span class="wk-sub muted" dir="auto">{sub}</span></span></>;
  const open = () => {
    const link = t.kind === "item" ? parseItemLink(t.link) : null, { project: _, ...place } = work.ctx;
    onNotice("");
    if (link?.workspace && link.workspace !== bare(work.ctx.workspace)) { onNotice("That is in another workspace. Switch to it first, then open it there."); return; }
    if (!link || !sharedApi()?.openItem?.({ app: link.app, key: link.key, ...(link.workspace ? { context: { ...place, ...(link.project ? { project: link.project } : {}) } } : {}) })) onNotice("This could not be opened from here.");
  };
  const about = `${w.label}${s.line && !quiet ? `, for ${s.line}` : ""}`;
  return <li class="wk-item" data-kind={t.kind} data-flip-key={s.id}>
    {t.kind === "link" ? <a class="wk-card" href={t.href} title={t.href} target="_blank" rel="noopener noreferrer" aria-label={about}>{inside}</a>
      : <button type="button" class="wk-card" aria-haspopup={t.kind === "picture" ? "dialog" : undefined} aria-label={about} onClick={() => t.kind === "picture" ? onLook(s) : open()}>{inside}</button>}
    {onOff && <span class="wk-off"><IconButton icon="x" size={14} label={`Take off “${w.title}”`} onClick={onOff} /></span>}
  </li>;
}

function PictureLarge({ s, of, onLook, onClose }: { s: Shown; of: readonly Shown[]; onLook(s: Shown): void; onClose(): void }) {
  const at = of.findIndex(x => x.id === s.id), go = (by: number) => { const to = of[at + by]; if (to) onLook(to); };
  if (s.thing.kind !== "picture") return null;
  const p = s.thing.picture;
  // biome-ignore lint/a11y/noStaticElementInteractions: watches the arrows from the buttons inside, which stay the keyboard path
  return <Dialog title={s.thing.title} sub={s.line ? `For ${s.line}` : undefined} width={Math.min(820, Math.max(420, p.w + 48))} onClose={onClose}><div class="wk-large" onKeyDown={e => { const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (by && of[at + by]) { e.preventDefault(); go(by); } }}>
    <img src={p.src} alt={s.thing.title} width={p.w} height={p.h} style={p.tone ? { backgroundColor: p.tone } : undefined} />
    {of.length > 1 && <div class="wk-turn"><IconButton icon="left" label="Previous picture" disabled={at < 1} onClick={() => go(-1)} /><span class="muted lab-small" role="status">{`${at + 1} of ${of.length}`}</span><IconButton icon="right" label="Next picture" disabled={at >= of.length - 1} onClick={() => go(1)} /></div>}
  </div></Dialog>;
}

/** Cards to look at, where a line of a check-in is told of again. */
export function ShownCards({ list, work, onNotice }: { list: readonly Shown[]; work: ShownWork; onNotice(text: string): void }) {
  const [large, setLarge] = useState<Shown | null>(null);
  if (!list.length) return null;
  return <><ul class="wk-list" aria-label="What is shown with it">{list.map(s => <Card key={s.id} s={s} work={work} quiet onLook={setLarge} onNotice={onNotice} />)}</ul>
    {large && <PictureLarge s={large} of={list.filter(x => x.thing.kind === "picture")} onLook={setLarge} onClose={() => setLarge(null)} />}</>;
}

const carries = (d: DataTransfer | null): boolean => !!d && [...d.types].some(t => t === "Files" || t === "text/uri-list");
/** What something was called on the page it was copied or dragged from. */
function nameIn(d: DataTransfer): string {
  const html = d.getData("text/html");
  return html ? new DOMParser().parseFromString(html, "text/html").querySelector("a")?.textContent ?? "" : "";
}
type Brought = { thing: Thing } | { file: File } | { why: string };
function broughtIn(d: DataTransfer | null): Brought | null {
  if (!d) return null;
  const files = [...d.files], file = files.find(f => f.type.startsWith("image/"));
  if (file) return { file };
  const address = d.getData("text/uri-list").split(/\r?\n/).find(l => l && !l.startsWith("#")) || d.getData("text/plain"), thing = thingFrom(address, nameIn(d));
  return thing ? { thing } : files.length ? { why: "Only pictures can be added as a file. For another file, share it in Mini and choose it here." } : null;
}

interface Undo { back(): Promise<string | null> }
/** `offer`: the way to add stands there also when nothing is shown yet. */
interface StripProps {
  list: readonly Shown[]; mine: boolean; offer: boolean; work: ShownWork; lines: readonly LineOf[]; label: string; /** The words that open the box. */ ask: string; onNotice(text: string): void;
  add(line: LineOf | null, thing: Thing): Promise<string | null>; remove(id: string): Promise<Undo | { why: string }>; /** What to say once it is there. */ said(title: string): string;
}
/** Everything shown with one check-in, and its writer's way to add more. What could not go with it when it was posted can be tried again. */
export function WorkWith({ u, work, draft, offer, onNotice }: { u: Update; work: ShownWork; draft: WorkDraft; offer: boolean; onNotice(text: string): void }) {
  const mine = work.mayAdd(u), failed = mine ? draft.failed(u.id) : [], [busy, setBusy] = useState(""), nameOf = (h: Held) => cardWords(h.thing, work.ctx, work.shared).title;
  const again = async (h: Held) => { if (busy) return; setBusy(heldId(h)); const why = await draft.again(u, h); setBusy(""); if (!why) onNotice(`“${nameOf(h)}” shows with your check-in.`); };
  return <><Strip list={work.of(u)} mine={mine} offer={offer} work={work} lines={linesOf(u)} label="What is shown with this check-in" ask="Show your work" onNotice={onNotice} add={(line, thing) => work.add(u, line, thing)} remove={work.remove}
    said={title => work.offline ? `“${title}” goes out when you are back online.` : work.shared ? `“${title}” shows with your check-in.` : `“${title}” is kept with your check-in.`} />
    {failed.length > 0 && <ul class="wk-failed" aria-label="Not with this check-in yet">{failed.map(h => <li key={heldId(h)}><span role="alert"><strong dir="auto">{nameOf(h)}</strong> did not go with this check-in. {h.why}</span>
      <span class="wk-ways"><Button size="sm" busy={busy === heldId(h)} label={`Try again with “${nameOf(h)}”`} onClick={() => void again(h)}>Try again</Button><Button size="sm" kind="ghost" label={`Leave out “${nameOf(h)}”`} onClick={() => draft.drop(h)}>Leave it out</Button></span></li>)}</ul>}</>;
}
/** What waits to go with the check-in that is being written. */
export function WorkToGo({ lines, work, draft, onNotice }: { lines: readonly LineOf[]; work: ShownWork; draft: WorkDraft; onNotice(text: string): void }) {
  if (!draft.may) return null;
  return <Strip list={draft.list(lines)} mine offer work={work} lines={lines} label="What goes with your check-in" ask="Add a link or picture" onNotice={onNotice} add={async (line, thing) => draft.add(line, thing)}
    remove={async id => { const undo = draft.remove(id); return undo ? { back: async () => { undo.back(); return null; } } : { why: "This is no longer here." }; }} said={title => `“${title}” goes with your check-in when you post it.`} />;
}

function Strip({ list, mine, offer, work, lines, label, ask, onNotice, add, remove, said }: StripProps) {
  const root = useRef<HTMLDivElement>(null), cards = useRef<HTMLUListElement>(null), { focus, focusOn } = useFocusNext(root);
  const [box, setBox] = useState<{ brought: Brought | null } | null>(null), [large, setLarge] = useState<Shown | null>(null), [over, setOver] = useState(false);
  const [undo, setUndo] = useState<Undo | null>(null), [problem, setProblem] = useState<string | null>(null);
  useListMotion(cards, list.map(s => s.id));
  const may = mine && list.length < MOST, adds = may && (offer || list.length > 0 || !!box);
  if (!list.length && !adds && !undo) return null;
  const off = async (s: Shown) => {
    setProblem(null); setUndo(null); focusOn(".wk-undo button", true);
    const out = await remove(s.id);
    if ("why" in out) { focus.current = null; setProblem(out.why); } else setUndo(out);
  };
  const back = async () => { const what = undo; if (!what) return; setUndo(null); focusOn(".wk-add", true); const why = await what.back(); if (why) { setProblem(why); setUndo(what); } };
  // biome-ignore lint/a11y/noStaticElementInteractions: a place to drop things, beside the button that does the same
  return <div ref={root} class="wk" data-over={over ? "" : undefined}
    onDragOver={e => { if (!may || !carries(e.dataTransfer)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; setOver(true); }}
    onDragLeave={e => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setOver(false); }}
    onDrop={e => { setOver(false); if (!may || !carries(e.dataTransfer)) return; e.preventDefault(); setBox({ brought: broughtIn(e.dataTransfer) }); }}>
    {list.length > 0 && <ul ref={cards} class="wk-list" aria-label={label}>{list.map(s => <Card key={s.id} s={s} work={work} onLook={setLarge} onNotice={onNotice} onOff={mine ? () => void off(s) : undefined} />)}</ul>}
    {undo && <p class="wk-undo muted lab-small" role="status">Taken off. <LinkButton onClick={() => void back()}>Undo</LinkButton></p>}
    <ErrorNote error={problem} />
    {adds && !box && <LinkButton tone="muted" class="wk-add" onClick={() => { setUndo(null); setProblem(null); onNotice(""); setBox({ brought: null }); }}><Icon name="plus" size={14} /> {over ? "Drop it here" : list.length ? "Show more" : ask}</LinkButton>}
    {box && may && <AddBox lines={lines} add={add} work={work} brought={box.brought} onClose={() => { setBox(null); focusOn(".wk-add", true); }} onAdded={title => { setBox(null); focusOn(".wk-add, .wk-card", true); onNotice(said(title)); }} />}
    {large && <PictureLarge s={large} of={list.filter(x => x.thing.kind === "picture")} onLook={setLarge} onClose={() => setLarge(null)} />}
  </div>;
}

function AddBox({ lines, add, work, brought, onClose, onAdded }: { lines: readonly LineOf[]; add: StripProps["add"]; work: ShownWork; brought: Brought | null; onClose(): void; onAdded(title: string): void }) {
  const [forLine, setFor] = useState(lines[0]?.words ?? ALL), [address, setAddress] = useState(""), [thing, setThing] = useState<Thing | null>(null), [title, setTitle] = useState("");
  const [busy, setBusy] = useState(""), [problem, setProblem] = useState<string | null>(null), box = useRef<HTMLDivElement>(null), file = useRef<HTMLInputElement>(null), live = useRef(true), id = useId();
  useEffect(() => () => { live.current = false; }, []);
  const take = (t: Thing) => { setProblem(null); setThing(t); setTitle(t.title); };
  const picture = async (f: File) => {
    setProblem(null); setBusy("picture");
    // Drawn small on this device: where a photo was taken and the camera's details stay behind.
    const small = f.size > FILE_MOST ? null : await smallPicture(f).catch(() => null);
    if (!live.current) return;
    setBusy("");
    if (small) take({ kind: "picture", picture: small, title: titleOf(pictureName(f.name)) || "Picture" }); else setProblem(f.size > FILE_MOST ? "This picture is larger than 30 MB. Choose a smaller one." : "This picture could not be read. Try a PNG or JPEG.");
  };
  const bring = (b: Brought | null) => { if (!b) return; if ("file" in b) void picture(b.file); else if ("why" in b) setProblem(b.why); else take(b.thing); };
  useEffect(() => { bring(brought); box.current?.querySelector<HTMLElement>("input:not([type=file])")?.focus(); }, [brought]);
  // Once something is chosen its name is what is left to write.
  useEffect(() => { if (thing) box.current?.querySelector<HTMLInputElement>(".wk-name input")?.focus(); }, [thing?.kind]);
  const typed = (v: string) => { setAddress(v); setProblem(null); const t = thingFrom(v); if (t) take(t); };
  const pick = async () => {
    setProblem(null); setBusy("pick");
    const got = await Promise.resolve(mini.shared?.pick?.({ title: "Show with your check-in" })).catch(() => null);
    if (!live.current) return;
    setBusy("");
    const t = got && thingFrom(got.link, got.title);
    if (t) take(t);
  };
  const link = thing?.kind === "item" ? parseItemLink(thing.link) : null, nameless = !!thing && thing.kind === "item" && (!link || !isHere(link, work.ctx, work.shared)), named = titleOf(title);
  const send = async () => {
    if (busy) return;
    if (!thing) { setProblem(address.trim() ? "This is not the address of a page, or a link from Mini. Copy it once more and paste it here." : "Paste a link, or choose something first."); return; }
    if (!named && !nameless) { setProblem("Give it a name, so others know what it is."); return; }
    setBusy("send"); setProblem(null);
    const why = await add(lines.find(l => l.words === forLine) ?? null, { ...thing, title: named });
    if (!live.current) return;
    setBusy(""); setProblem(why);
    if (!why) onAdded(named || "It");
  };
  const note = !thing ? "A web page, something of your team in Mini, or a picture. You can also paste or drop it here."
    : nameless ? "This is not in the project, so the others see only which app it is in. Whoever may open it can."
    : thing.kind === "link" ? `${work.shared ? "Everyone in the project can read the name and the address. " : ""}Mini does not look at the page.` : thing.kind === "picture" ? `${work.shared ? "Everyone in the project can see it. " : ""}It is kept as a small copy, without where it was taken.` : "Everyone in the project can open it.";
  // biome-ignore lint/a11y/noStaticElementInteractions: watches Escape, Ctrl/Cmd+Enter and a pasted picture from the fields inside, which stay the keyboard path
  return <div ref={box} class="wk-box mini-settle-sm" onPaste={e => { const b = broughtIn(e.clipboardData); if (b && ("file" in b || ("thing" in b && !(e.target as HTMLElement).closest(".wk-name")))) { e.preventDefault(); if ("thing" in b) setAddress(e.clipboardData?.getData("text/plain").trim() ?? ""); bring(b); } }} onKeyDown={e => {
    if (e.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === "Enter" && ((e.target as HTMLElement).tagName === "INPUT" || e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); void send(); }
  }}>
    <div class="wk-box-head"><h3>Show your work</h3><IconButton icon="x" label="Close" size={14} onClick={onClose} /></div>
    {!thing ? <><Field label="Link" placeholder="Paste a web address or a link from Mini" value={address} onInput={typed} describedBy={`${id}-note`} />
      <div class="wk-ways">{work.shared && !!sharedApi()?.pick && <Button size="sm" busy={busy === "pick"} haspopup="dialog" onClick={() => void pick()}>Choose from Mini</Button>}<Button size="sm" icon="image" busy={busy === "picture"} onClick={() => file.current?.click()}>Add a picture</Button>
        <input ref={file} type="file" hidden accept={PICTURES} tabIndex={-1} onChange={e => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void picture(f); }} /></div></>
      : <><div class="wk-chosen">{thing.kind === "picture" ? <img src={thing.picture.src} alt="" width={thing.picture.w} height={thing.picture.h} /> : <KindTile icon={thing.kind === "link" ? "globe" : "doc"} tone={thing.kind === "link" ? "blue" : "violet"} />}
          <span class="wk-sub muted">{thing.kind === "picture" ? "Picture" : cardWords({ ...thing, title: named }, work.ctx, work.shared).sub}</span>
          <LinkButton tone="muted" onClick={() => { setThing(null); setAddress(""); setTitle(""); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("input:not([type=file])")?.focus()); }}>Change</LinkButton></div>
        {!nameless && <div class="wk-name"><Field label={thing.kind === "picture" ? "What it shows" : "Name"} value={title} onInput={v => { setProblem(null); setTitle(v.slice(0, TITLE_MAX)); }} describedBy={`${id}-note`} /></div>}
        {lines.length > 0 && <Select label="For" value={forLine} onChange={setFor} options={[...lines.map(l => ({ value: l.words, label: l.line.length > 90 ? `${l.line.slice(0, 89).trimEnd()}…` : l.line })), { value: ALL, label: "The whole check-in" }]} />}</>}
    <p class="muted lab-small" id={`${id}-note`}>{note}</p>
    <ErrorNote error={problem} />
    <div class="wk-send"><Button size="sm" kind="primary" busy={busy === "send"} disabled={!!busy && busy !== "send"} onClick={() => void send()}>Add</Button><Button size="sm" kind="ghost" onClick={onClose}>Cancel</Button></div>
  </div>;
}
