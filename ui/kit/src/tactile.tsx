// Tactile primitives: small controls that answer a press with a precise, physical-feeling response.
// Styles live in tactile.css (prefix `mk-`); motion is transforms, opacity and filter only, and collapses under reduced motion.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Icon, ago } from "./components";
import type { IconName } from "./icons";

/** Outer radius that keeps two nested rounded boxes concentric: the inner radius plus the gap between them. */
export const concentricRadius = (inner: number, padding: number): number => Math.max(0, inner) + Math.max(0, padding);

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ---------------------------------------------------------------- IconSwapButton

export interface IconSwapButtonProps {
  icon: IconName | string;
  /** Shown after a press (Copy → Check). */
  activeIcon: IconName | string;
  /** Accessible name. Always required: the button may show only an icon. */
  label: string;
  /** Name while the active icon shows ("Copied"); announced politely. */
  activeLabel?: string;
  /** Visible text beside the icon (button form). Omit for an icon button. */
  children?: ComponentChildren;
  /**
   * Called on press. Return `false` (or a promise of it) to keep the resting icon, e.g. when the copy failed.
   */
  onClick?: (e: MouseEvent) => void | boolean | Promise<void | boolean>;
  /** Controlled active state. When set, the button never swaps on its own. */
  active?: boolean;
  /** Milliseconds before the active icon swaps back. 0 keeps it. Default 1600. */
  resetAfter?: number;
  size?: number;
  kind?: "" | "primary" | "ghost";
  disabled?: boolean;
  class?: string;
}

/** A button whose icon swaps with a scale + blur morph (160 ms, no bounce), then resets. */
export function IconSwapButton(p: IconSwapButtonProps) {
  const { resetAfter = 1600, size = 16 } = p;
  const [own, setOwn] = useState(false);
  const active = p.active ?? own;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; if (timer.current) clearTimeout(timer.current); }, []);

  const press = async (e: MouseEvent) => {
    if (p.disabled) return;
    let r: void | boolean | Promise<void | boolean>;
    try { r = p.onClick?.(e); if (r instanceof Promise) r = await r; } catch { r = false; }
    if (r === false || p.active !== undefined || !live.current) return;
    setOwn(true);
    if (timer.current) clearTimeout(timer.current);
    if (resetAfter > 0) timer.current = setTimeout(() => { if (live.current) setOwn(false); }, resetAfter);
  };

  const text = p.children !== undefined && p.children !== null && p.children !== false;
  // The words said when it is done stand outside the button: what a button holds is only its name, so a status in there is never heard.
  return (
    <>
    <button type="button" class={cx("mk-swap", text ? "btn" : "mk-swap-ib", p.kind, p.class)} data-state={active ? "active" : "idle"}
      aria-label={active && p.activeLabel ? p.activeLabel : p.label} title={p.label} disabled={p.disabled} onClick={press as any}>
      <span class="mk-swap-icons" aria-hidden="true" style={{ width: size, height: size }}>
        <span class="mk-swap-icon" data-on={active ? "0" : "1"}><Icon name={p.icon} size={size} /></span>
        <span class="mk-swap-icon" data-on={active ? "1" : "0"}><Icon name={p.activeIcon} size={size} /></span>
      </span>
      {text && <span class="mk-swap-text">{p.children}</span>}
    </button>
    <span class="mk-sr" role="status" aria-live="polite">{active ? p.activeLabel ?? "" : ""}</span>
    </>
  );
}

// ---------------------------------------------------------------- ModelEffortSelector

export type EffortLevel = "low" | "medium" | "high" | "max";
export const EFFORTS: readonly EffortLevel[] = ["low", "medium", "high", "max"];
const EFFORT_LABEL: Record<EffortLevel, string> = { low: "Low", medium: "Medium", high: "High", max: "Max" };

export interface ModelOption {
  id: string;
  label: string;
  sub?: string;
  /** Heading the chip is listed under (e.g. its provider); chips are grouped only when some option has one. */
  group?: string;
  /** Shown but not selectable, with `reason` as its subtitle (e.g. a provider that cannot be reached). */
  disabled?: boolean;
  reason?: string;
}

/** Options in group order (first appearance), each group's chips together. */
function groupOptions(models: ModelOption[]): { group?: string; items: ModelOption[] }[] {
  const out: { group?: string; items: ModelOption[] }[] = [];
  for (const m of models) {
    const g = out.find((x) => x.group === m.group);
    if (g) g.items.push(m);
    else out.push({ group: m.group, items: [m] });
  }
  return out;
}

export interface ModelEffortSelectorProps {
  models: ModelOption[];
  model: string;
  onModelChange: (id: string) => void;
  effort: EffortLevel;
  onEffortChange: (e: EffortLevel) => void;
  /** Group name for assistive tech. */
  label?: string;
  /** Inner control radius; the shell's radius is `inner + padding`. */
  radius?: number;
  padding?: number;
  disabled?: boolean;
}

/** Model chips plus a detent effort slider (Left/Right/Home/End), inside a concentric shell. */
export function ModelEffortSelector(p: ModelEffortSelectorProps) {
  const { radius = 8, padding = 4 } = p;
  const id = useId();
  const outer = concentricRadius(radius, padding);
  const idx = Math.max(0, EFFORTS.indexOf(p.effort));
  const chips = useRef<HTMLDivElement>(null);

  const stepEffort = (e: KeyboardEvent) => {
    if (p.disabled) return;
    const last = EFFORTS.length - 1;
    const n = e.key === "ArrowRight" || e.key === "ArrowUp" ? Math.min(last, idx + 1)
      : e.key === "ArrowLeft" || e.key === "ArrowDown" ? Math.max(0, idx - 1)
      : e.key === "Home" ? 0 : e.key === "End" ? last : -1;
    if (n < 0) return;
    e.preventDefault();
    if (n !== idx) p.onEffortChange(EFFORTS[n]!);
  };

  const groups = groupOptions(p.models);
  // Display order (grouped), which is also the arrow-key order; disabled chips are skipped.
  const ordered = groups.flatMap((g) => g.items);
  const selectable = ordered.filter((m) => !m.disabled);
  const grouped = groups.some((g) => g.group);
  // The chip that takes focus when tabbing in: the chosen one, else the first selectable one.
  const focusId = selectable.some((m) => m.id === p.model) ? p.model : selectable[0]?.id;

  const stepModel = (e: KeyboardEvent) => {
    if (p.disabled || !selectable.length) return;
    const i = Math.max(0, selectable.findIndex((m) => m.id === p.model));
    const len = selectable.length;
    const n = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % len
      : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i - 1 + len) % len
      : e.key === "Home" ? 0 : e.key === "End" ? len - 1 : -1;
    if (n < 0) return;
    e.preventDefault();
    const next = selectable[n]!;
    p.onModelChange(next.id);
    const at = ordered.indexOf(next);
    requestAnimationFrame(() => chips.current?.querySelectorAll<HTMLElement>('[role="radio"]')[at]?.focus());
  };

  const chip = (m: ModelOption) => {
    const on = m.id === p.model && !m.disabled;
    const sub = m.disabled ? m.reason ?? m.sub : m.sub;
    return (
      <button type="button" role="radio" aria-checked={on} tabIndex={m.id === focusId && !m.disabled ? 0 : -1} disabled={p.disabled || m.disabled}
        class={cx("mk-effort-model", m.disabled && "is-unavailable")} title={m.disabled ? m.reason : undefined}
        style={{ borderRadius: radius }} onClick={() => !m.disabled && p.onModelChange(m.id)}>
        <span class="t">{m.label}</span>{sub && <span class="s">{sub}</span>}
      </button>
    );
  };

  return (
    <div role="group" aria-label={p.label ?? "Model and effort"} class={cx("mk-effort", "mk-concentric", p.disabled && "is-disabled")}
      style={{ "--mk-r-in": `${radius}px`, "--mk-pad": `${padding}px`, borderRadius: outer, padding } as JSX.CSSProperties}>
      <div ref={chips} role="radiogroup" aria-label="Model" class="mk-effort-models" onKeyDown={stepModel}>
        {grouped
          ? groups.map((g) => (
            <div role="group" aria-label={g.group ?? "Other"} class="mk-effort-group">
              {g.group && <div class="mk-effort-group-h" aria-hidden="true">{g.group}</div>}
              {g.items.map(chip)}
            </div>
          ))
          : ordered.map(chip)}
      </div>
      <div class="mk-effort-row" style={{ borderRadius: radius }}>
        <span class="mk-effort-cap" id={`${id}-l`}>Effort</span>
        <div role="slider" tabIndex={p.disabled ? -1 : 0} aria-labelledby={`${id}-l`} aria-valuemin={0} aria-valuemax={EFFORTS.length - 1}
          aria-valuenow={idx} aria-valuetext={EFFORT_LABEL[p.effort]} aria-disabled={p.disabled || undefined} aria-orientation="horizontal"
          class="mk-detents" onKeyDown={stepEffort}>
          {EFFORTS.map((e, i) => (
            <span class={cx("mk-detent", i <= idx && "on", i === idx && "cur")} data-effort={e} aria-hidden="true"
              style={{ height: `${8 + i * 4}px` }} onClick={() => !p.disabled && i !== idx && p.onEffortChange(e)} />
          ))}
        </div>
        <span class="mk-effort-val" aria-hidden="true">{EFFORT_LABEL[p.effort]}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- MetricExplainer

export interface MetricPart { label: string; value: ComponentChildren; /** 0..1 of the whole. */ share?: number }
export type MetricStatus = "ok" | "warn" | "danger" | "agent" | "neutral";

export interface MetricExplainerProps {
  label: string;
  value: ComponentChildren;
  unit?: string;
  status?: MetricStatus;
  trend?: "up" | "down" | "flat";
  /** Shown when the metric is opened. With none, the metric is a static pill. */
  breakdown?: MetricPart[];
  /** One line under the breakdown ("Last 5 minutes"). */
  note?: ComponentChildren;
  compact?: boolean;
}

const TREND_ICON = { up: "up", down: "down", flat: "minus" } as const;
const TREND_WORD = { up: "rising", down: "falling", flat: "steady" } as const;

/** A metric pill whose value explains itself: click or Enter opens a labelled breakdown, Escape closes it. */
export function MetricExplainer(p: MetricExplainerProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const parts = p.breakdown ?? [];
  const can = parts.length > 0;

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("focusin", away, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("focusin", away, true); };
  }, [open]);

  const body = (
    <>
      {p.status && <span class={`mk-metric-dot s-${p.status}`} aria-hidden="true" />}
      <span class="mk-metric-label">{p.label}</span>
      <span class="mk-metric-value num">{p.value}{p.unit && <span class="u">{p.unit}</span>}</span>
      {p.trend && <span class={`mk-metric-trend t-${p.trend}`}><Icon name={TREND_ICON[p.trend]} size={11} /><span class="mk-sr">{TREND_WORD[p.trend]}</span></span>}
      {can && <span class="mk-metric-chev" aria-hidden="true"><Icon name="down" size={11} /></span>}
    </>
  );

  return (
    <div ref={wrap} class={cx("mk-metric", p.compact && "compact", open && "open")}
      onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); btn.current?.focus(); } }}>
      {can ? (
        <button ref={btn} type="button" class="mk-metric-pill" aria-expanded={open} aria-controls={`${id}-b`} onClick={() => setOpen(!open)}>{body}</button>
      ) : (
        <div class="mk-metric-pill static">{body}</div>
      )}
      {can && (
        <div id={`${id}-b`} role="region" aria-label={`${p.label} breakdown`} class="mk-metric-pop" hidden={!open}>
          <dl class="mk-metric-list">
            {parts.map((x) => (
              <div class="mk-metric-row">
                <dt>{x.label}</dt>
                <dd class="num">{x.value}</dd>
                {x.share !== undefined && (
                  <span class="mk-metric-bar" aria-hidden="true"><span style={{ transform: `scaleX(${Math.max(0, Math.min(1, x.share))})` }} /></span>
                )}
              </div>
            ))}
          </dl>
          {p.note && <div class="mk-metric-note">{p.note}</div>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- RewindScrubber

export interface RewindItem { id: string; label: string; ts: number; summary?: string }

export interface RewindScrubberProps {
  items: RewindItem[];
  /** Selected checkpoint (controlled). Defaults to the newest. */
  value?: string;
  onChange?: (id: string) => void;
  /** Without it the checkpoints can only be looked at (a view-only person). */
  onRestore?: (id: string) => void;
  label?: string;
  restoreLabel?: string;
  /** "Now" for relative times (tests). */
  now?: number;
}

const clock = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

/** A timeline of checkpoints with detent ticks: arrows/Home/End step, Restore brings one back. The newest is the current state. */
export function RewindScrubber(p: RewindScrubberProps) {
  const items = useMemo(() => [...p.items].sort((a, b) => a.ts - b.ts), [p.items]);
  const last = items.length - 1;
  const [own, setOwn] = useState<string | null>(null);
  const selId = p.value ?? own ?? items[last]?.id;
  const idx = Math.max(0, items.findIndex((x) => x.id === selId));
  const cur = items[idx];
  const now = p.now ?? Date.now();

  const pick = (i: number) => {
    const it = items[Math.max(0, Math.min(last, i))];
    if (!it || it.id === cur?.id) return;
    if (p.value === undefined) setOwn(it.id);
    p.onChange?.(it.id);
  };
  const key = (e: KeyboardEvent) => {
    const n = e.key === "ArrowLeft" || e.key === "ArrowDown" ? idx - 1 : e.key === "ArrowRight" || e.key === "ArrowUp" ? idx + 1
      : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (n === null) return;
    e.preventDefault();
    pick(n);
  };

  if (!cur) return <div class="mk-rewind empty"><Icon name="history" size={14} /><span>No checkpoints yet</span></div>;
  const pos = (i: number) => (last === 0 ? 100 : (i / last) * 100);
  const latest = idx === last;
  return (
    <div class="mk-rewind" role="group" aria-label={p.label ?? "Checkpoints"}>
      <div role="slider" tabIndex={0} class="mk-rewind-track" aria-label={p.label ?? "Checkpoints"} aria-valuemin={0} aria-valuemax={last} aria-valuenow={idx}
        aria-valuetext={`${cur.label}, ${ago(cur.ts, now)}`} onKeyDown={key}>
        <span class="mk-rewind-rail" aria-hidden="true" />
        <span class="mk-rewind-fill" aria-hidden="true" style={{ transform: `scaleX(${pos(idx) / 100})` }} />
        {items.map((x, i) => (
          <span class={cx("mk-rewind-tick", i <= idx && "on", i === idx && "cur")} aria-hidden="true" title={x.label}
            style={{ left: `${pos(i)}%` }} onClick={() => pick(i)} />
        ))}
        <span class="mk-rewind-thumb" aria-hidden="true" style={{ left: `${pos(idx)}%` }} />
      </div>
      <div class="mk-rewind-info">
        <div class="mk-rewind-meta">
          <span class="mk-rewind-label">{cur.label}</span>
          <span class="mk-rewind-time num"><time dateTime={new Date(cur.ts).toISOString()}>{clock(cur.ts)}</time> · {ago(cur.ts, now)}</span>
          {cur.summary && <span class="mk-rewind-sum">{cur.summary}</span>}
        </div>
        <span class="mk-rewind-count num" aria-hidden="true">{idx + 1}/{items.length}</span>
        {p.onRestore && <button type="button" class="btn sm" disabled={latest} onClick={() => p.onRestore?.(cur.id)}>
          <Icon name="history" size={13} />{latest ? "Current" : p.restoreLabel ?? "Restore"}
        </button>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- SetupChecklistCard

export interface SetupChecklistItem { id: string; title: string; detail?: string; done: boolean; actionLabel?: string; onAction?: () => void }

export interface SetupChecklistCardProps {
  items: SetupChecklistItem[];
  title?: string;
  doneTitle?: string;
  onDismiss?: () => void;
}

/** Concentric progress ring: a track and an arc with the same centre, the arc drawn from 12 o'clock. */
export function ProgressRing({ done, total, size = 36, stroke = 3.5, label }: { done: number; total: number; size?: number; stroke?: number; label?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const frac = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0;
  return (
    <svg class={cx("mk-ring", frac === 1 && "full")} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="progressbar"
      aria-label={label ?? "Progress"} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      <circle class="mk-ring-track" cx={size / 2} cy={size / 2} r={r} fill="none" stroke-width={stroke} />
      <circle class="mk-ring-arc" cx={size / 2} cy={size / 2} r={r} fill="none" stroke-width={stroke} stroke-linecap="round"
        stroke-dasharray={`${c} ${c}`} stroke-dashoffset={c * (1 - frac)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      {frac === 1 && <path class="mk-ring-check" d={`M${size * 0.34} ${size * 0.52}l${size * 0.11} ${size * 0.11} ${size * 0.21}-${size * 0.24}`} fill="none" stroke-width={stroke * 0.6} stroke-linecap="round" stroke-linejoin="round" />}
    </svg>
  );
}

/** A non-blocking setup card: a ring, "2 of 4 ready", and each remaining step with its own action. */
export function SetupChecklistCard(p: SetupChecklistCardProps) {
  const total = p.items.length;
  const done = p.items.filter((x) => x.done).length;
  const complete = total > 0 && done === total;
  const id = useId();
  const title = complete ? p.doneTitle ?? "All set" : p.title ?? "Finish setting up";
  return (
    <section class={cx("mk-setup", complete && "complete")} aria-labelledby={`${id}-t`}>
      <div class="mk-setup-head">
        <ProgressRing done={done} total={total} label={`${done} of ${total} ready`} />
        <div class="mk-setup-titles">
          <h3 id={`${id}-t`} class="mk-setup-title">{title}</h3>
          <span class="mk-setup-count num" aria-live="polite">{done} of {total} ready</span>
        </div>
        {p.onDismiss && (
          <button type="button" class="ib mk-setup-x" aria-label={complete ? "Close" : "Dismiss setup"} title={complete ? "Close" : "Dismiss setup"} onClick={p.onDismiss}>
            <Icon name="x" size={13} />
          </button>
        )}
      </div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="mk-setup-list">
        {p.items.map((x) => (
          <li class={cx("mk-setup-item", x.done && "done")} data-id={x.id}>
            <span class="mk-setup-mark" aria-hidden="true">{x.done && <Icon name="check" size={11} stroke={1.8} />}</span>
            <span class="mk-setup-text">
              <span class="t">{x.title}<span class="mk-sr">{x.done ? " (done)" : " (to do)"}</span></span>
              {x.detail && <span class="d">{x.detail}</span>}
            </span>
            {!x.done && x.onAction && <button type="button" class="btn sm" onClick={x.onAction}>{x.actionLabel ?? "Set up"}</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
