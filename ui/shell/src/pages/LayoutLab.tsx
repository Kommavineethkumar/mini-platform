// Layout & Runtime Lab (docs/design/magnetic-layout-and-runtimes.md § 3.5): a live checklist of the six
// things the magnetic layout does. Each step watches the real shell state (so doing it by hand ticks it
// off) and has a "Try it now" button that runs the same store action the gesture would.
import { effect } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { openRuntimeSwitcher } from "../frame/RuntimeSwitcher";
import "../frame/magnet.css";
import { columns, weights } from "../state/layout";
import { magnet } from "../state/magnet";
import {
  absorbCount, agentApp, attachHere, detentCaught, isRuntimeWindow, layout, mergeAllInto, openView, peerWindows,
  presetLayout, sidebarCollapsed, sidebarHidden, tearOff, toast,
} from "../state/store";

export interface LabStep { id: string; title: string; hint: string; action: string }

export const LAB_STEPS: readonly LabStep[] = [
  { id: "sidebar", title: "Start sidebar-first", hint: "Mini opens with the sidebar showing, so every app is one click away.", action: "Show the sidebar" },
  { id: "beside", title: "Open Agent beside", hint: "Open the agent next to what you are working on. It attaches on the right.", action: "Open Agent beside" },
  { id: "detent", title: "Feel the resize detents", hint: "Drag the grip between two panes. It catches at a quarter, a third, a half, two thirds and three quarters.", action: "Snap to two thirds" },
  { id: "tear", title: "Tear Agent off into its own window", hint: "Drag a pane header out of the window. The new window keeps running when the main window closes.", action: "Tear off Agent" },
  { id: "magnet", title: "Bring the windows edge to edge", hint: "Move one window close to another. The edge glows and shows where the views will land.", action: "Show the preview" },
  { id: "merge", title: "Merge them back", hint: "Drop the window on the glowing edge, or press Attach, to bring its views back here.", action: "Merge now" },
];

const agentItem = () => {
  const ag = agentApp.value;
  return ag ? layout.value.items.find((i) => i.appId === ag.id) : undefined;
};
const otherWindow = () => peerWindows.value.find((p) => !p.main && p.views.length > 0) ?? peerWindows.value.find((p) => p.views.length > 0);

/** What is true right now, per step (steps 3, 5 and 6 are moments, so the page remembers having seen them). */
export function labNow(base: { detents: number; absorbs: number }): Record<string, boolean> {
  const a = agentItem();
  return {
    sidebar: !sidebarHidden.value && !sidebarCollapsed.value,
    beside: !!a && (a.slot === "sidebar-panel" || (a.slot === "pane" && columns(layout.value).length >= 2)),
    detent: detentCaught.value > base.detents,
    tear: isRuntimeWindow || peerWindows.value.some((p) => p.views.length > 0),
    magnet: magnet.value !== null,
    merge: absorbCount.value > base.absorbs,
  };
}

/** The "Try it now" of each step: the same store action the gesture runs. */
export function labTry(id: string) {
  const ag = agentApp.value;
  switch (id) {
    case "sidebar":
      sidebarHidden.value = false;
      sidebarCollapsed.value = false;
      return;
    case "beside":
      if (!ag) { toast("Install an agent app to try this step.", { icon: "agent" }); return; }
      if (!agentItem()) openView({ appId: ag.id, slot: "pane", placement: "beside" });
      return;
    case "detent":
      if (columns(layout.value).length < 2) { toast("Open a second pane first (step 2)."); return; }
      presetLayout("main-side");
      detentCaught.value++;
      return;
    case "tear": {
      const a = agentItem();
      if (!a) { toast("Open Agent first (step 2)."); return; }
      tearOff([a.id]);
      return;
    }
    case "magnet": {
      const p = otherWindow();
      if (!p) { toast("Tear a view off into its own window first (step 4)."); return; }
      // A demonstration, not a real offer: it goes away on its own unless a real one replaced it.
      const demo = { role: "target" as const, peer: p.windowId, peerTitle: p.title, side: "right" as const, gap: 8 };
      magnet.value = demo;
      setTimeout(() => { if (magnet.peek() === demo) magnet.value = null; }, 4000);
      return;
    }
    case "merge": {
      const p = isRuntimeWindow ? peerWindows.value.find((p) => p.main) ?? peerWindows.value[0] : otherWindow();
      if (!p) { toast("There is no other window to merge. Tear a view off first (step 4)."); return; }
      if (isRuntimeWindow) mergeAllInto(p.windowId);
      else attachHere(p.windowId, "right");
      return;
    }
  }
}

export function LayoutLab() {
  const base = useRef({ detents: detentCaught.peek(), absorbs: absorbCount.peek() });
  const [seen, setSeen] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState<Record<string, boolean>>(() => labNow(base.current));
  const [moving, setMoving] = useState(false);

  useEffect(() => effect(() => {
    const n = labNow(base.current);
    setNow(n);
    setSeen((s) => {
      let next = s;
      for (const k of Object.keys(n)) if (n[k] && !s[k]) next = { ...next, [k]: true };
      return next;
    });
  }), []);

  const done = (id: string) => !!(seen[id] || now[id]);
  const current = LAB_STEPS.find((s) => !done(s.id))?.id ?? null;
  const count = LAB_STEPS.filter((s) => done(s.id)).length;

  const cols = columns(layout.value);
  const w = weights(cols);
  const total = w.reduce((a, b) => a + b, 0) || 1;
  const first = Math.round(((w[0] ?? total) / total) * 100);
  const peers = peerWindows.value;
  const mine = layout.value.items.filter((i) => i.slot !== "sidebar-panel");
  const moveInto = async (windowId: string) => {
    setMoving(true);
    try { await mergeAllInto(windowId); }
    finally { setMoving(false); }
  };

  return (
    <div class="lab" data-lab>
      <h1>Layout &amp; Runtime Lab</h1>
      <p>Six things to try. Each one ticks itself off when you do it, by hand or with its button.</p>

      <section aria-label="Open windows">
        <h2>Open windows</h2>
        <p>Bring another window's views here, or move this detached window into a destination below. Views that do not fit stay in their current window.</p>
        <ul class="lab-steps">
          <li class="lab-step">
            <div class="body"><b>{isRuntimeWindow ? "This detached window" : "Main window"} (here)</b><span>{mine.length} {mine.length === 1 ? "view" : "views"}</span></div>
          </li>
          {peers.map((p) => (
            <li key={p.windowId} class="lab-step" data-window={p.windowId}>
              <div class="body"><b>{p.main ? "Main window" : p.title}{p.hidden ? " (hidden)" : ""}</b><span>{p.main ? "Workspace" : `${p.views.length} ${p.views.length === 1 ? "view" : "views"}`}</span></div>
              {!p.main && <Button size="sm" disabled={moving || !p.views.length} onClick={() => attachHere(p.windowId)}>Bring views here</Button>}
              {isRuntimeWindow && <Button size="sm" kind="primary" disabled={moving || !mine.length} onClick={() => { void moveInto(p.windowId); }}>Move this window here</Button>}
            </li>
          ))}
        </ul>
        {!peers.length && <p>No other windows are open. Tear off a view to move it between windows.</p>}
      </section>

      {columns(layout.value).length >= 2 && (
        <figure class="lab-demo-wrap">
          <figcaption class="muted">First pane takes {first}% of the width. Drag the divider between panes to change it.</figcaption>
          <div class="lab-demo" role="img" aria-label={`First pane ${first}% of the width`}><div class="a" style={{ width: `${first}%` }} /></div>
        </figure>
      )}

      <ol class="lab-steps" aria-label={`Layout tour, ${count} of ${LAB_STEPS.length} done`}>
        {LAB_STEPS.map((s, i) => {
          const state = done(s.id) ? "done" : s.id === current ? "current" : "todo";
          return (
            <li key={s.id} class="lab-step" data-step={s.id} data-state={state} aria-current={state === "current" ? "step" : undefined}>
              <span class="n" aria-hidden="true">{state === "done" ? <Icon name="check" size={13} /> : i + 1}</span>
              <div class="body">
                <b>{s.title}{state === "done" ? " (done)" : ""}</b>
                <span>{s.hint}</span>
              </div>
              <Button size="sm" kind={state === "current" ? "primary" : "ghost"} onClick={() => labTry(s.id)}>{s.action}</Button>
            </li>
          );
        })}
      </ol>

      <div class="lab-row">
        <span role="status">{count} of {LAB_STEPS.length} done{count === LAB_STEPS.length ? ". That is the whole tour." : ""}</span>
        <Button size="sm" kind="ghost" onClick={(e) => openRuntimeSwitcher(e.currentTarget as HTMLElement)}>Open windows</Button>
        <Button size="sm" kind="ghost" onClick={() => { base.current = { detents: detentCaught.peek(), absorbs: absorbCount.peek() }; setSeen({}); setNow(labNow(base.current)); }}>Start over</Button>
      </div>
    </div>
  );
}
