// The edit scope on screen (modelled on the macOS ⇧⌘5 picker): everything outside is dimmed behind a scrim with a cutout, the scope
// has a crisp blue frame with corner marks and a label chip ("Entire Mini", "Pane: Agent", "Area 640 × 380"). While picking: a pane
// is hovered and clicked (each target is a real button), an area is dragged out and resized by its 8 handles (or the arrow keys).
import { useEffect, useState } from "preact/hooks";
import { normalizeRect, type Rect, type Scope } from "@mini/types/layoutEdit";
import { itemTitle, layout } from "../../state/store";
import { frameSupport, phase, scope, scopeLabel, setScope } from "../../state/layoutEdit";
import { EdIcon, type EdIconName } from "./icons";

const SCOPE_ICON: Record<Scope["kind"], EdIconName> = { all: "scopeAll", pane: "scopePane", area: "scopeArea" };
const esc = (s: string) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s);
const rectOf = (el: Element | null): Rect | null => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };

export function paneName(itemId: string): string {
  const it = layout.value.items.find((i) => i.id === itemId);
  return it ? itemTitle(it).app : "Pane";
}
export const labelFor = (s: Scope) => scopeLabel(s, paneName);

/** The element a pane scope names: a pane, the sidebar or the top bar. */
export function paneElement(itemId: string): Element | null {
  if (!itemId) return null;
  if (itemId === "shell.sidebar") return document.querySelector(".sidebar:not(.sheet)") ?? document.querySelector(".sidebar");
  if (itemId === "shell.topband") return document.querySelector(".topband");
  return document.querySelector(`.pane[data-pane="${esc(itemId)}"]`);
}
export function scopeRect(s: Scope): Rect | null {
  if (s.kind === "all") return { x: 1, y: 1, w: window.innerWidth - 2, h: window.innerHeight - 2 };
  if (s.kind === "pane") return rectOf(paneElement(s.itemId));
  return s.rect;
}
/** The first area offered: the middle of the window. */
export const defaultArea = (): Scope => ({ kind: "area", rect: { x: Math.round(window.innerWidth * 0.25), y: Math.round(window.innerHeight * 0.2), w: Math.round(window.innerWidth * 0.5), h: Math.round(window.innerHeight * 0.5) } });

interface Target { id: string; label: string; rect: Rect }
function targets(): Target[] {
  const out: Target[] = [];
  const add = (id: string, label: string, el: Element | null) => { const r = rectOf(el); if (r && r.w > 0 && r.h > 0) out.push({ id, label, rect: r }); };
  add("shell.sidebar", "Sidebar", paneElement("shell.sidebar"));
  add("shell.topband", "Top bar", paneElement("shell.topband"));
  for (const p of document.querySelectorAll<HTMLElement>(".panes .pane[data-pane]")) add(p.dataset.pane!, `Pane: ${paneName(p.dataset.pane!)}`, p);
  return out;
}

type AreaDrag = { kind: string; x: number; y: number; r0: Rect };

export function ScopeOverlay() {
  const ph = phase.value;
  const s = scope.value;
  const [, setTick] = useState(0);
  useEffect(() => { const f = () => setTick((n) => n + 1); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const picking = ph === "scope";
  const rect = scopeRect(s);
  const label = labelFor(s);

  const startArea = (kind: string, e: PointerEvent) => {
    if (s.kind !== "area") return;
    e.preventDefault(); e.stopPropagation();
    const d: AreaDrag = { kind, x: e.clientX, y: e.clientY, r0: { ...s.rect } };
    const W = window.innerWidth, H = window.innerHeight;
    const mv = (ev: PointerEvent) => {
      const dx = ev.clientX - d.x, dy = ev.clientY - d.y;
      let { x, y, w, h } = d.r0;
      if (d.kind === "new") ({ x, y, w, h } = normalizeRect({ x: d.x, y: d.y, w: dx, h: dy }));
      else if (d.kind === "move") { x = Math.max(0, Math.min(W - w, x + dx)); y = Math.max(0, Math.min(H - h, y + dy)); }
      else {
        if (d.kind.includes("w")) { x += dx; w -= dx; }
        if (d.kind.includes("e")) w += dx;
        if (d.kind.includes("n")) { y += dy; h -= dy; }
        if (d.kind.includes("s")) h += dy;
        ({ x, y, w, h } = normalizeRect({ x, y, w, h }));
      }
      setScope({ kind: "area", rect: { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) } });
    };
    const up = () => {
      window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
      const cur = scope.peek();
      // A stray click is not a scope: keep the rectangle there was.
      if (cur.kind === "area" && (cur.rect.w < 40 || cur.rect.h < 40)) setScope({ kind: "area", rect: d.r0 });
    };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
  };
  const areaKey = (e: KeyboardEvent) => {
    if (s.kind !== "area") return;
    const step = e.altKey ? 1 : 10;
    const d = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key];
    if (!d) return;
    e.preventDefault();
    const r = s.rect;
    setScope({ kind: "area", rect: e.shiftKey ? { ...r, w: Math.max(40, r.w + d[0]), h: Math.max(40, r.h + d[1]) } : { ...r, x: Math.max(0, r.x + d[0]), y: Math.max(0, r.y + d[1]) } });
  };

  const box = (r: Rect) => ({ left: r.x, top: r.y, width: r.w, height: r.h });
  const area = s.kind === "area" ? s.rect : null;
  // An app whose frame did not answer `layoutEdit.ready` (no edit runtime) is left unedited: dimmed and inert while editing.
  const support = frameSupport.value;
  const unsupported = ph === "editing" ? [...document.querySelectorAll<HTMLIFrameElement>("iframe[data-item]")].filter((f) => !(f.dataset.item! in support)).map((f) => ({ id: f.dataset.item!, r: rectOf(f)! })).filter((u) => u.r.w > 0 && u.r.h > 0) : [];
  return (
    <div class="mle-layer" data-mle-ui="">
      {unsupported.map((u) => <div key={u.id} class="mle-unsup" style={box(u.r)} title={`${paneName(u.id)} can't be edited yet`} aria-hidden="true" />)}
      {picking && <div class={`mle-blocker${s.kind === "area" ? " area" : ""}`} aria-hidden="true" onPointerDown={(e) => { if (s.kind === "area") startArea("new", e as unknown as PointerEvent); else e.preventDefault(); }} />}
      {picking && s.kind === "pane" && targets().map((t) => (
        <button key={t.id} type="button" class="sc-pick" style={box(t.rect)} aria-pressed={s.itemId === t.id} aria-label={`Edit ${t.label.replace("Pane: ", "")}${t.id.startsWith("shell.") ? "" : " pane"}`}
          onClick={() => setScope({ kind: "pane", itemId: t.id })}>
          <span class="sc-hl"><EdIcon name="scopePane" size={22} /><b>{t.label}</b><span>{s.itemId ? "Click to switch to this pane" : "Click to edit this pane"}</span></span>
        </button>
      ))}
      {rect && (
        <div class={`sc-frame${s.kind !== "all" ? " dim" : ""}${picking && area ? " mv" : ""}`} style={box(rect)}
          {...(picking && area ? { tabIndex: 0, role: "group", "aria-label": `${label}. Drag to move; arrow keys move it, Shift and arrow keys resize it.`, onKeyDown: areaKey as never, onPointerDown: (e: PointerEvent) => startArea("move", e) } : { "aria-hidden": "true" })}>
          <i class="sc-c tl" /><i class="sc-c tr" /><i class="sc-c bl" /><i class="sc-c br" />
        </div>
      )}
      {picking && area && ([["nw", area.x, area.y], ["n", area.x + area.w / 2, area.y], ["ne", area.x + area.w, area.y], ["e", area.x + area.w, area.y + area.h / 2],
        ["se", area.x + area.w, area.y + area.h], ["s", area.x + area.w / 2, area.y + area.h], ["sw", area.x, area.y + area.h], ["w", area.x, area.y + area.h / 2]] as const).map(([k, x, y]) => (
        <div key={k} class={`sc-h ${k}`} style={{ left: x, top: y }} aria-hidden="true" onPointerDown={(e) => startArea(k, e as unknown as PointerEvent)} />
      ))}
      {picking && area && <div class="ed-badge lg" style={{ left: area.x + area.w / 2, top: area.y + area.h + 14 }}>{Math.round(area.w)} × {Math.round(area.h)}</div>}
      {rect && (s.kind === "all"
        ? <div class="sc-chip c" style={{ left: window.innerWidth / 2, top: window.innerHeight - 92 }} aria-hidden="true"><EdIcon name={SCOPE_ICON[s.kind]} size={13} /><span>{label}</span></div>
        : <div class="sc-chip" style={{ left: rect.x + 10, top: rect.y + 10 }} aria-hidden="true"><EdIcon name={SCOPE_ICON[s.kind]} size={13} /><span>{label}</span></div>)}
    </div>
  );
}
export { SCOPE_ICON };
