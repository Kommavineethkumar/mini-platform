// "Change it by pointing" (docs/design/mini-vision/settings.html#point, screen 13): a layer over the window while pointing. Hover (or Tab
// and the arrow keys) outlines a part with its name, the way the layout editor marks a region; a click (or Enter) opens a small popover
// by the part with the Settings rows that style it, each opening Settings on its row. Esc closes the popover, then leaves. Native pages
// draw above the shell's DOM, so the layer holds the occlusion like other overlays (pages become pictures while it is up). Loaded on
// demand by LayoutEditHost.tsx; point.ts holds the state and partRegistry.ts the parts.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { MenuItem, MenuSep, Popover, Portal, useOverlayHold, useOverlayReady } from "@mini/kit";
import { announce } from "../../state/announce";
import { SECTION_LABELS, type Part } from "./partRegistry";
import { boxOf } from "./shellRegions";
import { closePart, openPart, openSetting, partName, partOf, pointPhase, pointTarget, pointTargets, stepTarget, stopPointing, targetAt } from "./point";
import "./point.css";

export const POINT_START = "Change it by pointing. Point at a part of Mini, or use Tab and the arrow keys to move between parts. Enter shows its settings. Escape leaves.";
const HINT = "Point at a part · Tab moves · Enter shows its settings · Esc leaves";
const SECTION_ICON: Record<string, string> = { appearance: "eye", general: "gear", notifications: "bell" };

const count = (n: number) => `${n} ${n === 1 ? "setting" : "settings"}`;
const say = (el: HTMLElement) => { const p = partOf(el); announce(`${partName(el)}. ${count(p?.settings.length ?? 0)}.`, { key: "point" }); };

/** Re-measure on anything that can move a part: resize, scroll, the shell's DOM (rAF-throttled). */
function useTick(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let raf = 0;
    const bump = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; setN((x) => x + 1); }); };
    window.addEventListener("resize", bump);
    document.addEventListener("scroll", bump, true);
    const shell = document.querySelector(".shell");
    const mo = shell && typeof MutationObserver !== "undefined" ? new MutationObserver(bump) : null;
    if (shell) mo?.observe(shell, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", bump); document.removeEventListener("scroll", bump, true); mo?.disconnect(); };
  }, []);
  return n;
}

export default function PointOverlay() {
  return <Portal><PointLayer /></Portal>;
}

function PointLayer() {
  useOverlayHold("point");
  const ready = useOverlayReady();
  const tick = useTick();
  const root = useRef<HTMLDivElement>(null);
  const ph = pointPhase.value;
  const target = pointTarget.value;
  // Parts that are gone (a pane closed, the sidebar collapsed) drop out on the next tick.
  const targets = useMemo(() => pointTargets(), [tick]);
  const live = target?.isConnected ? target : null;

  useEffect(() => {
    announce(POINT_START);
    root.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      const phase = pointPhase.peek();
      if (phase === "off") return;
      if (phase === "open") {
        // The popover moves focus and arrows itself; only Escape is ours, and it goes back to pointing.
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePart(); }
        return;
      }
      const cur = pointTarget.peek();
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); stopPointing(); announce("Left pointing."); return; }
      const dir = e.key === "Tab" ? (e.shiftKey ? -1 : 1) : e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
      if (dir) {
        e.preventDefault(); e.stopPropagation();
        const next = stepTarget(pointTargets(), cur?.isConnected ? cur : null, dir);
        if (next) { pointTarget.value = next; say(next); }
        return;
      }
      if ((e.key === "Enter" || e.key === " ") && cur) { e.preventDefault(); e.stopPropagation(); openPart(cur); }
    };
    const onBlur = () => stopPointing(); // switched away: do not leave the layer (or its popover) up
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("blur", onBlur); };
  }, []);

  // Back from the popover: the layer takes the keyboard again, so Tab and Escape keep working.
  useEffect(() => { if (ph === "pointing") root.current?.focus({ preventScroll: true }); }, [ph]);

  const move = (e: PointerEvent) => {
    if (pointPhase.peek() !== "pointing") return;
    const t = targetAt(e.clientX, e.clientY, targets);
    if (t && t !== pointTarget.peek()) { pointTarget.value = t; say(t); }
    else if (!t && pointTarget.peek()) pointTarget.value = null;
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const t = targetAt(e.clientX, e.clientY, targets);
    if (t) openPart(t);
  };

  const r = live ? boxOf(live) : null;
  const part = live ? partOf(live) : undefined;
  const name = live ? partName(live) : "";
  const tagTop = r ? (r.y - 24 < 2 ? r.y + 4 : r.y - 24) : 0;
  return (
    <>
      <div ref={root} class="pt" data-mle-ui="" data-ready={ready ? "1" : "0"} role="application" aria-label="Change it by pointing: pick a part of Mini" tabIndex={-1}
        onPointerMove={move} onPointerDown={down} onContextMenu={(e) => { e.preventDefault(); stopPointing(); }}>
        {r && <div class={`pt-box${ph === "open" ? " sel" : ""}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />}
        {r && <div class="pt-tag" style={{ left: Math.max(4, r.x), top: tagTop }}>{name}{part && <span class="pt-n">{count(part.settings.length)}</span>}</div>}
        {ph === "pointing" && <div class="pt-hint" aria-hidden="true">{HINT}</div>}
      </div>
      {ph === "open" && live && r && part && <PartPopover name={name} part={part} anchor={r} />}
    </>
  );
}

/** Where the popover goes: under a short part, beside a tall one (the sidebar), inside the window either way (the kit nudges it back). */
function anchorOf(r: { x: number; y: number; w: number; h: number }): { x: number; y: number } {
  const W = 300;
  if (r.h <= 240) return { x: r.x, y: r.y + r.h + 6 };
  if (r.x + r.w + 8 + W <= window.innerWidth) return { x: r.x + r.w + 8, y: r.y + 12 };
  return { x: Math.max(8, r.x - W - 8), y: r.y + 12 };
}

function PartPopover({ name, part, anchor }: { name: string; part: Part; anchor: { x: number; y: number; w: number; h: number } }) {
  const at = anchorOf(anchor);
  const first = part.settings[0];
  useEffect(() => { announce(`${name}. ${count(part.settings.length)} style this part.`, { key: "point" }); }, [name]);
  return (
    <Popover x={at.x} y={at.y} width={300} label={`${name} settings`} onClose={closePart}>
      <div class="pt-pop">
        <div class="pt-head" aria-hidden="true"><b>{name}</b><span>{count(part.settings.length)} style this part</span></div>
        {part.settings.map((s) => (
          <MenuItem key={`${s.section}/${s.row}`} icon={SECTION_ICON[s.section] ?? "gear"} sub={s.sub} onClick={() => openSetting(s)}>
            {s.title}<span class="sr-only">. Opens in Settings</span>
          </MenuItem>
        ))}
        {first && <MenuSep />}
        {first && <MenuItem icon="gear" sub={SECTION_LABELS[first.section]} onClick={() => openSetting(first)}>Open in Settings</MenuItem>}
      </div>
    </Popover>
  );
}
