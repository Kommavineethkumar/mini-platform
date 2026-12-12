// The notch island (`?island=1`, macOS): a small window at the MacBook notch, or a pill under the menu bar on a screen
// without one. It draws the glance model the main shell publishes (state/glanceModel.ts) and says what the person
// pressed; like the menu bar popover it never reads Mini's state or calls the host. The desktop sizes the window:
// compact by default, the expanded card while the pointer is over it (crates/mini-desktop/src/island.rs).
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, type IconName } from "@mini/kit";
import { requestIslandReady, setIslandExpanded } from "../../state/desktopBridge";
import { glance, islandShape, sendGlanceAct } from "../../state/glancePresenter";
import type { GlanceAct, GlanceActivity, GlanceModel, GlanceRequest } from "../../state/glanceModel";
import { LineText, requestKey, requestLabel, useGrantGuard } from "../menubar/GlanceSections";
import { StainHint } from "../common/StainHint";
import "./island.css";

/** How long the pointer may be away before the card folds back. */
export const ISLAND_COLLAPSE_MS = 350;
/** Actions offered on the expanded card. */
export const ISLAND_ACTIONS_MAX = 2;
const FAILED = "That did not work";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What the compact island says: the first live activity, else what is waiting. */
export function compactOf(m: GlanceModel): { icon: IconName; tint?: string; text: string; label: string } | null {
  const waiting = m.counts.requests;
  if (m.audience === "locked") {
    const n = waiting + m.counts.activities;
    return n ? { icon: "lock", text: String(n), label: `Mini is locked. ${plural(n, "item")} waiting.` } : null;
  }
  const a = m.activities[0];
  if (a) {
    const text = a.compact || (typeof a.progress === "number" ? `${Math.round(a.progress * 100)}%` : waiting ? String(waiting) : "");
    return { icon: (a.icon as IconName) || "zap", tint: a.tint, text, label: `${a.appName}: ${a.title}` };
  }
  return waiting ? { icon: "bell", tint: m.counts.urgent ? "warn" : undefined, text: String(waiting), label: `${plural(waiting, "request")} waiting for you` } : null;
}

function Bar({ value }: { value: number | null | undefined }) {
  if (value === undefined) return null;
  const known = typeof value === "number";
  return (
    <div class={`isl-bar${known ? "" : " busy"}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? Math.round(value * 100) : undefined}>
      <span style={known ? { width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` } : undefined} />
    </div>
  );
}

/**
 * The first waiting request in the Line form (TRUST-SPEC 5.11). Allow once and Don't allow only when the line shows What, Where
 * and Undo, and Allow once waits out the click-through guard, which starts again when the card opens under the pointer. Anything
 * else offers Review, which opens the full card in Mini. Presenting shows only "Needs you".
 */
function RequestRow({ r, run, busy }: { r: GlanceRequest; run: (act: GlanceAct) => void; busy: boolean }) {
  const armed = useGrantGuard(requestKey(r));
  const label = requestLabel(r);
  return (
    <div class="isl-req" data-risk={r.risk}>
      <span class="isl-req-text">
        {r.hidden ? <span class="isl-req-l1">{r.summary}</span> : r.line ? (
          // Labs Stain: on the line form the hint sits beside the app's name, so the card keeps its height.
          <><span class="isl-req-who"><b>{r.appName}</b>{r.stain && <StainHint text={r.stain} class="isl-req-stain" />}</span><LineText line={r.line} cls="isl-req" /></>
        ) : (
          <><span class="isl-req-l1"><b>{r.appName}</b> {r.summary}</span>{r.stain && <StainHint text={r.stain} class="isl-req-stain" />}</>
        )}
      </span>
      <span class="isl-acts">
        {r.inPlace ? (
          <>
            <button type="button" class="isl-btn" disabled={busy} aria-label={`Don't allow: ${label}`} onClick={() => run({ kind: "decide", id: r.id, decision: "deny" })}>Don't allow</button>
            <button type="button" class="isl-btn primary" disabled={busy || !armed} aria-label={`Allow once: ${label}`} onClick={() => run({ kind: "decide", id: r.id, decision: "allow" })}>Allow once</button>
          </>
        ) : (
          <button type="button" class="isl-btn primary" aria-label={`Review in Mini: ${label}`} onClick={() => run({ kind: "open", target: { request: r.id } })}>Review</button>
        )}
      </span>
    </div>
  );
}

function Card({ model, run, busy, error }: { model: GlanceModel; run: (act: GlanceAct) => void; busy: boolean; error: string }) {
  if (model.audience === "locked") {
    return (
      <div class="isl-card">
        <div class="isl-title">Mini is locked</div>
        <div class="isl-sub">Unlock Mini to see what is waiting.</div>
        <div class="isl-acts"><button type="button" class="isl-btn primary" onClick={() => run({ kind: "open", target: "mini" })}>Open Mini</button></div>
      </div>
    );
  }
  const a: GlanceActivity | undefined = model.activities[0];
  const r: GlanceRequest | undefined = model.requests[0];
  const more = model.counts.requests - (r ? 1 : 0);
  return (
    <div class="isl-card">
      {a && (
        <div class="isl-act">
          <button type="button" class="isl-head" aria-label={`Open ${a.appName}`} onClick={() => run({ kind: "open", target: { appId: a.appId } })}>
            <span class="isl-title">{a.title}</span>
            <span class="isl-sub">{a.subtitle ? `${a.appName} · ${a.subtitle}` : a.appName}</span>
          </button>
          <Bar value={a.progress} />
          {a.actions.length > 0 && (
            <div class="isl-acts">
              {a.actions.slice(0, ISLAND_ACTIONS_MAX).map((x) => (
                <button key={x.id} type="button" class="isl-btn" disabled={busy} onClick={() => run({ kind: "activity", key: a.key, action: x.id })}>{x.label}</button>
              ))}
            </div>
          )}
        </div>
      )}
      {r && <RequestRow r={r} run={run} busy={busy} />}
      {more > 0 && <button type="button" class="isl-more" onClick={() => run({ kind: "open", target: "requests" })}>{plural(more, "more request")}</button>}
      {error && <div class="isl-err" role="alert">{error}</div>}
    </div>
  );
}

export function NotchIsland() {
  const model = glance.value;
  const shape = islandShape.value;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const leave = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    document.documentElement.classList.add("isl-root");
    requestIslandReady();
    return () => { document.documentElement.classList.remove("isl-root"); if (leave.current) clearTimeout(leave.current); };
  }, []);

  const expand = () => {
    if (leave.current) { clearTimeout(leave.current); leave.current = null; }
    if (!islandShape.peek().expanded) setIslandExpanded(true);
  };
  const collapse = (now = false) => {
    if (leave.current) clearTimeout(leave.current);
    const fold = () => { leave.current = null; setError(""); setIslandExpanded(false); };
    if (now) fold(); else leave.current = setTimeout(fold, ISLAND_COLLAPSE_MS);
  };
  const run = (act: GlanceAct) => {
    // Going somewhere in Mini leaves the island behind; anything else waits for the main shell's answer.
    if (act.kind === "open") { void sendGlanceAct(act); collapse(true); return; }
    if (busy) return;
    setBusy(true);
    setError("");
    void sendGlanceAct(act).then((res) => { setBusy(false); if (!res.ok) setError(res.message || FAILED); });
  };

  const compact = model ? compactOf(model) : null;
  if (!model || !compact) return <div class="isl" aria-hidden="true" />;
  return (
    <div
      class={`isl${shape.notch ? " notch" : " pill"}${shape.expanded ? " open" : ""}`}
      style={{ "--isl-top": `${shape.safeTop}px` }}
      role="group" aria-label="Mini island"
      onMouseEnter={expand} onMouseLeave={() => collapse()} onFocusIn={expand}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); collapse(true); } }}
    >
      <button type="button" class="isl-compact" aria-expanded={shape.expanded} aria-label={compact.label} onClick={() => (shape.expanded ? collapse(true) : expand())}>
        <span class="isl-ear left"><Icon name={compact.icon} size={14} color={compact.tint ? `var(--${compact.tint})` : "#fff"} /></span>
        <span class="isl-ear right">{compact.text}</span>
      </button>
      {shape.expanded && <Card model={model} run={run} busy={busy} error={error} />}
    </div>
  );
}
