// Fill in and sign: the bar under the pages and the dialogs it opens. Fetched when a form is first filled in.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, IconButton, LinkButton, MenuItem, MenuSep, Popover, formatShortcut, useExit, useListMotion } from "@mini/kit";
import { FillPage, useDesk } from "./FillPage";
import type { FillDesk, Tool } from "./desk";
import { DETAIL_KINDS, DETAIL_NAMES } from "./details";
import type { ReaderSession } from "../session";
import { saveTo } from "./open";
import { SaveDialog } from "./SaveDialog";
import { SignatureDialog } from "./SignatureDialog";
import "./fill.css";

export { FillPage };
const TOOLS: readonly { tool: Tool; icon: string; label: string }[] = [{ tool: "text", icon: "text", label: "Text" }, { tool: "tick", icon: "check", label: "Tick" }, { tool: "date", icon: "cal", label: "Date" }, { tool: "signature", icon: "sign", label: "Signature" }];
const HINTS: Partial<Record<Tool, string>> = { text: "Press where you want to write", tick: "Press where the tick goes", date: "Press where today’s date goes", signature: "Press where you want to sign", initials: "Press where your initials go" };

export function FillUi({ desk, session, page, onClose }: { desk: FillDesk; session: ReaderSession; page(): number; onClose(): void }) {
  useDesk(desk);
  const to = useMemo(() => saveTo(session, desk), [session, desk]);
  const bar = useRef<HTMLDivElement>(null), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useExit(bar);
  const left = desk.gaps(), all = desk.asked(), leftOver = Math.min(left.length, all), known = menu ? desk.known().length : 0;
  // Undo and Escape belong to what is being filled in while it is open, wherever on the page the keyboard is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (desk.shown || el?.closest(".findbar, .side, [role=dialog], .pageno, .mini-pop")) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === "z" || key === "y")) { e.preventDefault(); e.stopPropagation(); if (key === "y" || e.shiftKey) desk.redo(); else desk.undo(); }
      else if (e.key === "Escape" && !desk.typing && (desk.chosen || desk.tool !== "auto")) { e.preventDefault(); e.stopPropagation(); if (desk.chosen) desk.choose(null); else desk.setTool("auto"); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [desk]);
  const onward = () => { const at = desk.last?.page === page() ? desk.last : { page: page(), y: 0, x: -1 }, g = desk.next(at); if (g) desk.goTo(g); };
  const status = desk.tool !== "auto" ? HINTS[desk.tool] : all ? (leftOver ? `${leftOver} of ${all} left` : "All filled in") : left.length || !desk.permits.place ? "" : "Press the page to write on it";
  const finish = () => { desk.commit(); if (desk.dirty) desk.show("save"); else onClose(); };
  return (
    <>
      <div ref={bar} class="fill-bar" role="toolbar" aria-label="Fill in and sign" data-mini-region="fill-bar" data-mini-region-label="Fill in and sign">
        <div class="fill-left">
          {status && <span class="fill-status" role="status">{status}</span>}
          {left.length > 0 && desk.tool === "auto" && <Button size="sm" kind="ghost" onClick={onward}>Next empty</Button>}
        </div>
        {desk.permits.place && <div class="fill-tools-row">
          {TOOLS.map((t) => <button key={t.tool} type="button" class="fill-tool" aria-pressed={desk.tool === t.tool || (t.tool === "signature" && desk.tool === "initials")} onClick={(e) => { desk.setTool(t.tool); if (e.detail === 0) desk.pressPaper(page()); }}>{t.icon === "text" || t.icon === "sign" ? <Glyph name={t.icon} /> : <Icon name={t.icon} size={15} />}<span>{t.label}</span></button>)}
        </div>}
        <div class="fill-end">
          <IconButton icon="undo" label="Undo" shortcut={formatShortcut("mod+z")} disabled={!desk.past.back.length && !desk.typing} onClick={() => desk.undo()} />
          <IconButton icon="more" label="More for this form" haspopup="menu" expanded={!!menu} onClick={() => { const r = bar.current?.querySelector(".fill-end")?.getBoundingClientRect(); setMenu(menu || !r ? null : { x: Math.max(8, r.right - 258), y: r.top - 10 }); }} />
          <Button kind="primary" size="sm" onClick={finish}>Done</Button>
        </div>
      </div>
      {menu && <Popover x={menu.x} y={menu.y} up width={250} label="More for this form" onClose={() => setMenu(null)}>
        <MenuItem icon="redo" shortcut={formatShortcut("shift+mod+z")} disabled={!desk.past.next.length} onClick={() => { setMenu(null); desk.redo(); }}>Redo</MenuItem>
        {known > 0 && <MenuItem icon="user" onClick={() => { setMenu(null); desk.fillKnown(); }}>Fill in {known} from your details</MenuItem>}
        {desk.permits.place && <MenuItem icon="edit" onClick={() => { setMenu(null); desk.setTool("initials"); }}>Add your initials</MenuItem>}
        <MenuSep />
        <MenuItem icon="list" onClick={() => { setMenu(null); desk.show("details"); }}>Your details…</MenuItem>
        {desk.permits.place && <MenuItem icon="edit" onClick={() => { setMenu(null); desk.show("sign"); }}>Your signature…</MenuItem>}
        <MenuSep />
        <MenuItem icon="trash" disabled={!desk.filled.items.length && !Object.keys(desk.filled.values).length} onClick={() => { setMenu(null); desk.clear(); }}>Clear everything you filled in</MenuItem>
        <MenuItem icon="x" onClick={() => { setMenu(null); onClose(); }}>Stop, and keep it for later</MenuItem>
      </Popover>}
      {desk.shown === "sign" && <SignatureDialog key={desk.waiting?.as ?? "signature"} desk={desk} as={desk.waiting?.as ?? "signature"} onClose={() => { if (!desk.waiting?.at) desk.tool = "auto"; desk.show(null); }} />}
      {desk.shown === "details" && <Details desk={desk} onClose={() => desk.show(null)} />}
      {desk.shown === "save" && <SaveDialog desk={desk} to={to} onClose={() => desk.show(null)} onDone={() => { desk.show(null); onClose(); }} />}
    </>
  );
}
/** Two marks the kit's icons do not have, drawn on their grid. */
const Glyph = ({ name }: { name: "text" | "sign" }) => <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={name === "text" ? "M5 7V5h14v2M12 5v14M9 19h6" : "M3 16c3-1 6-10 8-10 2.500 0-3 11-.5 11 1.500 0 2-4 3.500-4 1.200 0 .5 3 2 3 1 0 1.500-1 5-1M3 21h18"} /></svg>;

/** Everything kept from earlier forms, to see and to take out. */
function Details({ desk, onClose }: { desk: FillDesk; onClose(): void }) {
  const list = DETAIL_KINDS.flatMap((k) => desk.details.filter((d) => d.kind === k)), rows = useRef<HTMLUListElement>(null);
  useListMotion(rows, list.map((d) => `${d.kind}${d.value}`));
  return (
    <Dialog title="Your details" width={460} onClose={onClose} class="fill-dialog" footer={<>{list.length > 1 && <LinkButton onClick={() => void desk.forgetDetail(null)}>Delete all</LinkButton>}<span class="fill-space" /><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <p class="fill-note">What you typed into earlier forms here, offered again when a form asks for the same. Kept on this device only. Card, bank, ID, health and password answers are never kept.</p>
      {list.length ? <ul ref={rows} class="fill-details">{list.map((d) => <li key={`${d.kind}${d.value}`} data-flip-key={`${d.kind}${d.value}`}><span class="muted">{DETAIL_NAMES[d.kind]}</span><b>{d.value}</b><IconButton icon="trash" size={14} label={`Delete ${DETAIL_NAMES[d.kind].toLowerCase()}: ${d.value}`} onClick={() => void desk.forgetDetail(d)} /></li>)}</ul>
        : <p class="fill-none">Nothing is kept yet. When you save a filled copy, you can choose to remember your name, email, phone and address.</p>}
    </Dialog>
  );
}
