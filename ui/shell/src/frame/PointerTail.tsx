// Pointer tail (Labs: labs.pointertail; command.html#pointer-tail), the view. The store is state/pointerTailStore.ts, the
// model state/pointerTail.ts. Folded, it is a small pill beside the pointer (under the caret's line while typing, parked at a
// pane's edge after 3 s of stillness): a braid of what runs, the top one named, with the pane (app) it belongs to. It is hidden from screen readers, which keep
// the island's live region (frame/Island.tsx), and takes no pointer but its own. Press and hold it (or press Shift+Esc) and it
// unfurls into the kit's menu: each running thing with its Stop and Steer, an approval's Review (the shell's own approval card), and the
// actions an entry declared. Steer is a one-line box that goes to that run; nothing is approved from here.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { MenuItem, Popover, reducedMotion, useFocusScope, useOverlayHold } from "@mini/kit";
import { labPointerTail } from "../state/labSignals";
import { nameOf } from "../state/islandPresented";
import { KIND_TINT, braid, tailSummary, whereOf, type TailItem } from "../state/pointerTail";
import {
  actItem, beginSteer, canSteer, closeTail, holdEnd, holdMove, holdStart, openItem, setTailSize, steerItem, stopItem,
  tailHolding, tailList, tailOpen, tailParked, tailPos, tailShown, tailSteer,
} from "../state/pointerTailStore";
import "./pointerTail.css";

const tint = (it: TailItem) => ({ "--c": KIND_TINT[it.kind] }) as Record<string, string>;

function Folded({ items, top }: { items: TailItem[]; top: TailItem }) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = tailPos.value, parked = tailParked.value, holding = tailHolding.value;
  const { tints, more } = braid(items);
  const waiting = items.some((i) => i.kind === "approval");
  // The pane the top one belongs to (its app), so Open's landing is no surprise; shown parked too, where it names the pane.
  const where = whereOf(top, nameOf);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.offsetWidth > 0) setTailSize({ w: el.offsetWidth, h: el.offsetHeight });
  });
  // Press and hold is a pointer gesture on the tail alone; its keyboard twin is Shift+Esc (and the palette's "Unfurl").
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const at = (e: PointerEvent) => ({ x: e.clientX, y: e.clientY });
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType === "touch") return;
      e.preventDefault();
      try { el.setPointerCapture?.(e.pointerId); } catch { /* holding works without capture */ }
      holdStart(at(e));
    };
    const move = (e: PointerEvent) => holdMove(at(e));
    const up = () => holdEnd();
    const menu = (e: Event) => e.preventDefault();
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("contextmenu", menu);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("contextmenu", menu);
    };
  }, []);
  return (
    <div class="ptail" data-testid="pointer-tail" aria-hidden="true" data-parked={parked || undefined} data-holding={holding || undefined} data-jump={reducedMotion() || undefined}
      style={{ transform: `translate(${Math.round(pos.x)}px, ${Math.round(pos.y)}px)` }}>
      <div ref={ref} class="ptail-pill" title={`${tailSummary(items)}${where ? `, in ${where}` : ""}. Hold for Stop and Steer (Shift+Esc)`}>
        <span class="ptail-braid">{tints.map((c, i) => <i key={i} style={{ "--c": c } as Record<string, string>} />)}</span>
        {waiting && <span class="ptail-mark" title="An approval is waiting" />}
        <b>{top.label}</b>
        <span class="ptail-line">{top.line}</span>
        {where && <span class="ptail-where" data-testid="pointer-tail-where">in {where}</span>}
        {more > 0 && <span class="ptail-more">+{more}</span>}
      </div>
    </div>
  );
}

/** The Steer box for one Agent run: a small dialog with a one-line field whose line goes to that run. It holds occlusion
 *  while open, so a page the Browser draws natively steps aside. Escape and Back go back to the menu; a press elsewhere or
 *  the window losing focus folds the tail. */
function Steer({ item }: { item: TailItem }) {
  const ref = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const pos = tailPos.value;
  const [at, setAt] = useState(pos);
  useOverlayHold("pointer-tail-steer");
  useFocusScope(ref, { onEscape: () => back(item), trap: true, first: "input" });
  // Where the tail was, moved in by as much as it needs to stay inside the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, m = 8;
    const x = Math.max(m, Math.min(pos.x, window.innerWidth - w - m)), y = Math.max(m, Math.min(pos.y, window.innerHeight - h - m));
    if (x !== at.x || y !== at.y) setAt({ x, y });
  });
  useLayoutEffect(() => {
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) closeTail(); };
    const blur = () => closeTail();
    document.addEventListener("pointerdown", down, true);
    window.addEventListener("blur", blur);
    return () => { document.removeEventListener("pointerdown", down, true); window.removeEventListener("blur", blur); };
  }, []);
  const id = `ptail-steer-${item.key.replace(/[^A-Za-z0-9_-]/g, "_")}`;
  const who = item.run?.title ? `“${item.run.title}”` : "this run";
  const place = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
  return (
    <div ref={ref} class="ptail-steer-box" data-testid="pointer-tail-steer" role="dialog" aria-label={`Steer ${item.run?.title || "the run"}`} tabIndex={-1}
      style={{ transform: place, "--ptail-at": place } as Record<string, string>}>
      <div class="ptail-row-head" style={tint(item)}><i aria-hidden="true" /><b>{item.label}</b><span>{item.line}</span></div>
      <form class="ptail-steer" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void steerItem(item, text); }}>
        <label for={id}>Tell {who}. It takes it at its next step.</label>
        <div class="ptail-steer-line">
          <input id={id} type="text" value={text} maxLength={2000} autocomplete="off" placeholder="e.g. skip the archive folder" onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
          <button type="submit" class="btn sm primary" disabled={!text.trim()}>Send</button>
        </div>
      </form>
      <div class="ptail-foot">
        <span class="ptail-hint" aria-hidden="true">Esc goes back</span>
        <button type="button" class="btn sm ghost" onClick={() => back(item)}>Back</button>
      </div>
    </div>
  );
}
/** The run whose Steer to give the focus back to when its Steer box closes. */
let steerBack: string | null = null;
function back(item: TailItem) {
  steerBack = item.key;
  tailSteer.value = null;
}

/** The unfurled tail: the kit's menu (Popover) of what runs, each with what it can do. */
function Menu({ items }: { items: TailItem[] }) {
  const pos = tailPos.value;
  // Back from a Steer box, the focus returns to that run's Steer (after the menu has put it on its first row).
  useEffect(() => {
    const key = steerBack;
    steerBack = null;
    if (!key) return;
    const row = [...document.querySelectorAll<HTMLElement>(".ptail-row")].find((r) => r.dataset.key === key);
    [...(row?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])].find((b) => b.textContent === "Steer…")?.focus();
  }, []);
  return (
    <Popover x={Math.round(pos.x)} y={Math.round(pos.y)} width={300} label="Running now" onClose={() => closeTail()}>
      {!items.length && <div class="sec ptail-quiet">Nothing is running or waiting.</div>}
      {items.map((it) => (
        <fieldset key={it.key} class="ptail-row" aria-label={`${it.label}: ${it.line}`} data-kind={it.kind} data-key={it.key}>
          <div class="ptail-row-head" style={tint(it)}><i aria-hidden="true" /><b>{it.label}</b><span>{it.line}</span>{whereOf(it, nameOf) && <em class="ptail-where">in {whereOf(it, nameOf)}</em>}</div>
          {it.kind === "approval" && <MenuItem onClick={() => openItem(it)}>Review</MenuItem>}
          {it.run && <MenuItem danger onClick={() => void stopItem(it)}>Stop</MenuItem>}
          {canSteer(it) && <MenuItem onClick={() => beginSteer(it)}>Steer…</MenuItem>}
          {it.actions?.map((a) => <MenuItem key={a.id} disabled={a.disabled} onClick={() => actItem(it, a.id)}>{a.label}</MenuItem>)}
          {it.kind !== "approval" && <MenuItem onClick={() => openItem(it)}>Open</MenuItem>}
        </fieldset>
      ))}
    </Popover>
  );
}

/** The tail, where it is the status: the lab on, the window focused, not touch. Folded only while something runs. */
export function PointerTail() {
  if (!labPointerTail.value || !tailShown.value) return null;
  const items = tailList.value;
  if (tailOpen.value) {
    const steering = items.find((i) => i.key === tailSteer.value);
    return steering ? <Steer key="steer" item={steering} /> : <Menu key="menu" items={items} />;
  }
  const top = items[0];
  return top ? <Folded items={items} top={top} /> : null;
}
