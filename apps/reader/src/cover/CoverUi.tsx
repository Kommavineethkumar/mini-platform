// Cover details in a PDF: the bar under the pages, the list beside them and the last step. Fetched when something is first covered.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, IconButton, Popover, MenuItem, Spinner, formatShortcut } from "@mini/kit";
import { useGoOn } from "../keepFocus";
import { PanelShell } from "../labs/PanelShell";
import type { ReaderSession } from "../session";
import { CoverPage, useDesk } from "./CoverPage";
import { pageList, type Group } from "./covers";
import type { CoverDesk, KindRow, Mention } from "./desk";
import { KIND_NAMES } from "./finders";
import { saverFor } from "./open";
import { SaveSheet } from "./SaveSheet";
import "../labs/labs.css";
import "./cover.css";

export { CoverPage };
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const places = (all: readonly { page: number }[]) => { const pages = [...new Set(all.map((m) => m.page))]; return `${count(all.length, "place", "places")}, ${pages.length === 1 ? "page" : "pages"} ${pageList(pages)}`; };

export function CoverUi({ desk, session, page, narrow, crowded, onClose }: { desk: CoverDesk; session: ReaderSession; page(): number; narrow: boolean; /** Another panel stands where the list does. */ crowded: boolean; onClose(): void }) {
  useDesk(desk);
  const to = useMemo(() => saverFor(session, desk), [session, desk]), bar = useRef<HTMLDivElement>(null);
  const [list, setList] = useState(!narrow), [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [leaving, setLeaving] = useState(false);
  const n = desk.covers.length, leave = () => { if (desk.dirty) setLeaving(true); else onClose(); };
  // Undo and Escape belong to what is being covered while it is open, wherever on the page the keyboard is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (desk.saving || el?.closest(".findbar, [role=dialog], .pageno, .mini-pop, input")) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === "z" || key === "y")) { e.preventDefault(); e.stopPropagation(); if (key === "y" || e.shiftKey) desk.redo(); else desk.undo(); }
      else if (e.key === "Escape" && desk.chosen) { e.preventDefault(); e.stopPropagation(); desk.pick(null); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [desk]);
  const part = () => { const at = page(), p = desk.pages.get(at); setMenu(null); if (narrow) setList(false); if (p) desk.coverArea(at, { x: p.width * 0.3, y: p.height * 0.4, w: p.width * 0.4, h: p.height * 0.08 }, true); };
  return (
    <>
      {list && !crowded && <CoverList desk={desk} narrow={narrow} onClose={() => { setList(false); desk.light([]); }} />}
      <div ref={bar} class="cover-tools" role="toolbar" aria-label="Cover details" data-mini-region="cover-bar" data-mini-region-label="Cover details">
        <span class="cover-status" role="status">{n ? `${n} covered` : narrow ? "Press the words to cover" : "Press or drag over what to cover"}</span>
        <div class="cover-end">
          {(!list || crowded) && <Button size="sm" kind="ghost" disabled={crowded} onClick={() => setList(true)}>Find details</Button>}
          {n > 0 && <IconButton icon="eye" label="Show what is under" pressed={desk.peek} active={desk.peek} onClick={() => { desk.peek = !desk.peek; desk.tell(); }} />}
          <IconButton icon="undo" label="Undo" shortcut={formatShortcut("mod+z")} disabled={!desk.past.back.length} onClick={() => desk.undo()} />
          <IconButton icon="more" label="More for covering" haspopup="menu" expanded={!!menu} onClick={() => { const r = bar.current?.getBoundingClientRect(); setMenu(menu || !r ? null : { x: Math.max(8, r.right - 258), y: r.top - 10 }); }} />
          <Button kind="primary" size="sm" disabled={!n || !desk.ready} onClick={() => { desk.pick(null); desk.saving = true; desk.tell(); }}>{narrow ? "Save a copy" : "Save a covered copy"}</Button>
        </div>
      </div>
      {menu && <Popover x={menu.x} y={menu.y} up width={250} label="More for covering" onClose={() => setMenu(null)}>
        <MenuItem icon="redo" shortcut={formatShortcut("shift+mod+z")} disabled={!desk.past.next.length} onClick={() => { setMenu(null); desk.redo(); }}>Redo</MenuItem>
        <MenuItem icon="plus" onClick={part}>Cover a part of this page</MenuItem>
        <MenuItem icon="trash" disabled={!n} onClick={() => { setMenu(null); desk.uncover(() => true); }}>Uncover everything</MenuItem>
        <MenuItem icon="x" onClick={() => { setMenu(null); leave(); }}>Stop covering</MenuItem>
      </Popover>}
      {leaving && <Dialog title="Stop covering?" width={400} onClose={() => setLeaving(false)} class="cover-dialog" footer={<><Button kind="ghost" onClick={() => setLeaving(false)}>Keep covering</Button><Button kind="danger" onClick={onClose}>Stop covering</Button></>}>
        <p>Mini does not keep what you covered, so you would start again. Your PDF stays as it is.</p>
      </Dialog>}
      {desk.saving && <SaveSheet desk={desk} to={to} onClose={() => { desk.saving = false; desk.tell(); }} onDone={onClose} />}
    </>
  );
}

function CoverList({ desk, narrow, onClose }: { desk: CoverDesk; narrow: boolean; onClose(): void }) {
  const [text, setText] = useState(""), [open, setOpen] = useState<string | null>(null), [none, setNone] = useState(false), ready = desk.ready;
  const name = text.trim(), found = useMemo(() => (name.length > 1 && ready ? desk.mentions(name) : []), [name, ready, desk]), left = desk.open(found);
  const kinds = desk.kinds(), groups = desk.groups(), names = ready ? desk.names.flatMap((n) => { const c = desk.open(desk.mentions(n.name)).length; return c ? [{ text: n.name, count: c }] : []; }) : [], ways = desk.otherWays(), blind = ready ? desk.blind() : [];
  const cover = (t: string) => { if (desk.coverName(t)) { setText(""); setNone(false); } else setNone(true); }, go = (m: Mention) => { if (narrow) onClose(); desk.goTo(m); };
  const total = desk.deps.pages, offers = [...ways.map((w) => ({ ...w, way: true })), ...names.filter((a) => !ways.some((w) => w.text === a.text)).map((w) => ({ ...w, way: false }))].slice(0, 5);
  return (
    <PanelShell title="Cover details" region="cover-list" onClose={onClose}
      status={ready ? undefined : <span class="cover-wait"><Spinner size={12} label="" /> Reading page {Math.min(total, desk.pages.size + 1)} of {total}</span>}
      top={<>
        <form class="cover-name" onSubmit={(e) => { e.preventDefault(); if (name) cover(name); }}>
          <label for="cover-name">Cover a name or word everywhere</label>
          <div><input id="cover-name" type="text" autocomplete="off" spellcheck={false} value={text} placeholder="Type a name" onInput={(e) => { setText(e.currentTarget.value); setNone(false); }} onFocus={() => desk.light(left)} onBlur={() => desk.light([])} />
            <Button size="sm" type="submit" disabled={!name || !ready || !left.length}>Cover</Button></div>
          {name.length > 1 && ready && <p role="status">{left.length ? places(left) : found.length ? "Covered everywhere" : none || name.length > 2 ? "Not in the words of this PDF" : ""}</p>}
        </form>
        {!name && offers.length > 0 && <div class="cover-offers"><span>{ways.length ? "Also there" : "Names in it"}</span>{offers.map((o) => <button key={o.text} type="button" onClick={() => cover(o.text)} onPointerEnter={() => desk.light(desk.open(desk.mentions(o.text)))} onPointerLeave={() => desk.light([])} aria-label={`Cover ${o.text}, ${count(o.count, "place", "places")}`}>{o.text}<i>{o.count}</i></button>)}</div>}
      </>}>
      {blind.length > 0 && <p class="cover-note"><Icon name="info" size={14} /><span>{blind.length === 1 ? `Page ${blind[0]} has` : `Pages ${pageList(blind)} have`} words Mini can’t read, such as those in a picture. Look {blind.length === 1 ? "it" : "them"} over yourself.</span></p>}
      {kinds.length > 0 && <section aria-label="Found in this PDF"><h3>Found in this PDF</h3><ul>{kinds.map((k) => <KindItem key={k.kind} desk={desk} row={k} open={open === k.kind} onOpen={() => setOpen(open === k.kind ? null : k.kind)} go={go} />)}</ul></section>}
      {ready && !kinds.length && <p class="labs-note">No emails, numbers or addresses were found. Type a name above, or press words on the page.</p>}
      {groups.length > 0 && <section aria-label="Names, words and parts you covered"><h3>Names, words and parts you covered</h3><ul>{groups.map((g) => <GroupItem key={g.key} desk={desk} g={g} go={(c) => { if (narrow) onClose(); desk.pick(c.id); desk.goTo(c); }} />)}</ul></section>}
    </PanelShell>
  );
}

const SHORT = 40;
/** "email addresses" in the middle of a sentence, but "IBANs" as it is. */
const inLine = (s: string) => (/^.\p{Lu}/u.test(s) ? s : s[0]?.toLowerCase() + s.slice(1));
function KindItem({ desk, row, open, onOpen, go }: { desk: CoverDesk; row: KindRow; open: boolean; onOpen(): void; go(m: Mention): void }) {
  const { kind, all, left } = row, name = KIND_NAMES[kind][all.length === 1 ? 0 : 1], [more, setMore] = useState(false), each = useRef<HTMLUListElement>(null), goOn = useGoOn(each, ".cover-jump"), light = () => desk.light(desk.open(all)), off = () => desk.light([]);
  return (
    <li class="cover-kind" data-open={open ? "" : undefined}>
      <div class="cover-row" onPointerEnter={light} onPointerLeave={off}>
        <button type="button" class="cover-what" aria-expanded={open} onClick={onOpen} onFocus={light} onBlur={off}><Icon name={open ? "down" : "right"} size={12} /><span><b>{name}</b><span class="cover-eg">{[...new Set(all.map((f) => f.text))].slice(0, 3).join(", ")}</span></span></button>
        {left ? <Button size="sm" label={`Cover ${left} ${inLine(KIND_NAMES[kind][left === 1 ? 0 : 1])}`} onClick={() => desk.coverKind(kind)}>Cover {left}</Button>
          : <Button size="sm" kind="ghost" icon="check" label={`${name}: covered. Uncover`} title="Uncover" onClick={() => desk.uncoverKind(kind)}>Covered</Button>}
      </div>
      {open && <ul ref={each} class="cover-each">{all.slice(0, more ? 2000 : SHORT).map((f, i) => { const on = desk.isUnder(f.page, f.glyphs); return (
        <li key={i}><button type="button" class="cover-jump" onClick={() => go(f)}><span>{f.text}</span><i>p. {f.page}</i></button>
          {on ? <IconButton icon="check" size={14} label={`Covered: ${f.text}. Uncover`} title="Uncover" onClick={() => desk.uncoverFound(f)} /> : <Button size="sm" kind="ghost" label={`Cover ${f.text}, page ${f.page}`} onClick={() => desk.coverFound(f)}>Cover</Button>}</li>); })}
        {!more && all.length > SHORT && <li><Button size="sm" kind="ghost" onClick={() => { goOn(); setMore(true); }}>Show all {all.length}</Button></li>}</ul>}
    </li>
  );
}
function GroupItem({ desk, g, go }: { desk: CoverDesk; g: Group; go(c: Group["covers"][number]): void }) {
  const at = useRef(-1), first = g.covers[0], what = g.how === "area" ? `Part of page ${first?.page}` : g.text;
  return (
    <li class="cover-row">
      <button type="button" class="cover-what" onClick={() => { at.current = (at.current + 1) % g.covers.length; const c = g.covers[at.current]; if (c) go(c); }}><span><b>{what}</b><span class="cover-eg">{g.how === "area" ? g.text || "A picture or drawing" : places(g.covers)}</span></span></button>
      <IconButton icon="x" size={14} label={`Uncover ${what}`} onClick={() => desk.uncover((c) => g.covers.includes(c))} />
    </li>
  );
}
