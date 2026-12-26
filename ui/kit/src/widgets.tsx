// One widget visual system for every place that draws `WidgetData` (CONTRACT § 3.7): the shell's sidebar, top bar and Widget Gallery,
// and the Dashboard app. Data, never HTML: every string reaches the DOM as a text node, charts are SVG built here.
// docs/design/liquid-glass-and-widget-themes.md §§ 0, 2.
//
//   WidgetCard        the slab: pill header chip, the glass + solid split (beside each other at m and xl, the glass on top at l) or one
//                     glass pane, the per-card theme
//   WidgetBody        one pane with everything (sidebar, a sheet, an unsplit card)
//   WidgetSummary     the glass pane of a split card: the headline, a count, the date
//   WidgetDetail      the solid pane of a split card: the rows, the table, the chart
//   Ring, RedactedBody, GlanceBody, HiddenBody, WidgetStateLine, WidgetSkeleton
//
// The kit does not import `@mini/types`: the shapes below are structural, and the callers pass the preset (`WIDGET_PRESETS`) in.
import "./widgets.css";
import type { ComponentChildren, JSX, RefObject } from "preact";
import { useRef, useState } from "preact/hooks";
import { BotAvatar } from "./botAvatar";
import { Icon, pastDay } from "./components";
import { useKeepFocus } from "./focusPlace";
import { ICONS } from "./icons";
import { localKeys } from "./platform";
import { AddBox } from "./widgetAddBox";
import { useCountdown } from "./widgetCountdown";
import { DayStrip, DaysLine, dayCells, dayValue, type WgDays } from "./widgetDays";
import { textWidth, useFit } from "./widgetFit";
import { crowds, planRows, SIDE_WIDTH, type RowForm, type RowPlan, type RowWords } from "./widgetRoom";
import { useRowMenu } from "./widgetRowMenu";
import { Said, useSaid } from "./widgetSaid";
import { monthFirst } from "./widgetTyped";

export type WgSize = "s" | "m" | "l" | "xl";
export type WgMode = "auto" | "light" | "dark";
export type WgTint = "accent" | "agent" | "ok" | "warn" | "danger";
export interface WgOpen { app: string; view?: string; params?: unknown }
export interface WgAction { id: string; label: string; /** A few quiet words after the label, in a row's menu: "Mon 28 Dec". */ hint?: string; input?: unknown; icon?: string; done?: string; undo?: { id: string; input?: unknown } }
export interface WgAdd { id: string; label: string; field: string; /** The input field that takes a day (`YYYY-MM-DD`): one in the words is read, shown and sent there (widgetAddBox.tsx). */ day?: string; /** The same for a time with its repeat, and for a length in minutes (widgetWhen.ts). */ when?: string; minutes?: string; placeholder?: string; input?: Record<string, unknown>; done?: string }
export interface WgItem { id?: string; title: string; subtitle?: string; icon?: string; avatar?: { seed: string; hue?: number; glyph?: string; icon?: string }; badge?: string; time?: number; /** An IANA zone: the row is a clock there (widgetClock.ts). */ clock?: string; /** When it comes, or since when it runs: its badge is kept from the clock (widgetCountdown.ts). */ endsAt?: number; since?: number; tint?: string; open?: WgOpen; action?: WgAction; more?: WgAction[]; /** The last days of the row, on its second line (widgetDays.tsx). */ days?: WgDays; private?: boolean }
export interface WgData {
  kind: string; title?: string; subtitle?: string; updatedAt?: number;
  /** When what it counts down to comes: the time left is then drawn from the clock (widgetCountdown.ts). */
  endsAt?: number;
  value?: string | number; unit?: string; delta?: { value: number; good?: boolean }; caption?: string;
  items?: WgItem[]; series?: { name: string; points: [number | string, number][] }[]; chart?: "line" | "bar" | "area";
  columns?: string[]; rows?: (string | number)[][]; markdown?: string;
  progress?: { value: number; max: number; label?: string };
  /** The last days, or the next ones, of what the widget is about (widgetDays.tsx). */
  days?: WgDays;
  footer?: { text: string; open?: WgOpen }; empty?: { text: string; icon?: string; action?: WgAction }; glance?: { icon?: string };
  actions?: WgAction[]; add?: WgAdd;
}
/** `WidgetStyle` of `@mini/types`, structurally. */
export interface WgStyle { preset?: string; mode?: WgMode; tint?: string; split?: boolean }
/** `WidgetPreset` of `@mini/types`, structurally: `--wg-*` values for light and dark. */
export interface WgPreset { id: string; tokens: { light: Record<string, string>; dark: Record<string, string> } }
/** What a widget may do when it is interactive. Leave a function out and its buttons are drawn as plain text. `run` answers `false` when it did not work. */
export interface WgActions {
  open?: (t: WgOpen) => void; run?: (a: WgAction) => unknown;
  /**
   * Run several, one after the other, and say once how many were done, with one Undo for all. Answers for each, in order, why it was not
   * done, or null. Without it a list pasted into the box is one line.
   */
  runMany?: (list: WgAction[]) => Promise<(string | null)[]>;
  /** Where the words typed in the box wait while the widget is away. Without it they go with the box. */
  typed?: { read: () => string; write: (text: string) => void };
}
/** Richer drawings a caller may plug in (the Dashboard's interactive chart and its markdown parser). */
export interface WgSlots { chart?: (d: WgData) => ComponentChildren; markdown?: (src: string) => ComponentChildren }

/** Every `--wg-*` token a preset defines. widgets.css maps each one, so a new preset is data only. */
export const WG_TOKENS = [
  "fill", "fill-solid", "filter", "rim", "shadow", "specular", "ink", "ink-2", "ink-3", "accent", "on-accent", "hair", "chip", "pane", "pane-rim",
  "solid-pane", "solid-ink", "solid-ink-2", "solid-hair", "radius", "radius-s", "radius-pane",
] as const;

export const WG_SIZE_LABEL: Record<WgSize, string> = { s: "Small", m: "Medium", l: "Large", xl: "Extra large" };
const SIZE_ROWS: Record<WgSize, number> = { s: 1, m: 3, l: 7, xl: 7 };
export const WG_TINT_VAR: Record<string, string> = { accent: "var(--wg-accent-ink, var(--accent-text))", agent: "var(--agent-ink)", ok: "var(--ok-ink, var(--ok))", warn: "var(--warn-ink)", danger: "var(--danger-ink, var(--danger))" };
const tintVar = (t?: string) => (t && WG_TINT_VAR[t]) || undefined;
const knownIcon = (s?: string) => (s && s in ICONS ? s : undefined);

// ---------------------------------------------------------------- theme

/** The preset as inline custom properties: `--wgl-*` (light) and `--wgd-*` (dark); widgets.css picks one set per card. */
export function presetVars(preset?: WgPreset | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!preset) return out;
  for (const [k, v] of Object.entries(preset.tokens.light ?? {})) if (k.startsWith("--wg-") && typeof v === "string") out[`--wgl-${k.slice(5)}`] = v;
  for (const [k, v] of Object.entries(preset.tokens.dark ?? {})) if (k.startsWith("--wg-") && typeof v === "string") out[`--wgd-${k.slice(5)}`] = v;
  return out;
}

const MODES: readonly WgMode[] = ["auto", "light", "dark"];
const TINTS: readonly string[] = ["accent", "agent", "ok", "warn", "danger"];

/**
 * The attributes that theme one card. `data-wmode="auto"` follows the page's scheme; `light` and `dark` pin this card only: the card
 * also takes the kit's `mini` (light) or `dark` class so the kit's own tokens (buttons, pills inside it) follow the pin.
 */
export function widgetThemeAttrs(style?: WgStyle | null, preset?: WgPreset | null): { class: string; "data-wpreset": string; "data-wmode": WgMode; "data-wtint"?: string; style: Record<string, string> } {
  const mode = style?.mode && MODES.includes(style.mode) ? style.mode : "auto";
  const tint = style?.tint && TINTS.includes(style.tint) ? style.tint : undefined;
  return {
    class: mode === "dark" ? "dark" : mode === "light" ? "mini light" : "",
    "data-wpreset": preset?.id ?? style?.preset ?? "glass",
    "data-wmode": mode,
    ...(tint ? { "data-wtint": tint } : {}),
    style: presetVars(preset),
  };
}

/** Kinds whose split layout has something for both panes. */
const SPLIT_KINDS = new Set(["list", "timeline", "chart", "table", "progress", "markdown"]);

/** Whether a card is drawn as the glass + solid split: sizes m, l and xl, `style.split` not false, and data with detail to show. */
export function splitFor(data: WgData | null | undefined, size: WgSize, style?: WgStyle | null): boolean {
  if (size === "s" || style?.split === false || !data || !SPLIT_KINDS.has(data.kind)) return false;
  if (data.kind === "list" || data.kind === "timeline") return (data.items?.length ?? 0) > 0;
  if (data.kind === "table") return (data.rows?.length ?? 0) > 0;
  if (data.kind === "chart") return (data.series?.[0]?.points.length ?? 0) > 1;
  if (data.kind === "markdown") return plainLines(data.markdown ?? "", 3).length > 1;
  return !!data.progress;
}

// ---------------------------------------------------------------- formatting

const nf = typeof Intl !== "undefined" ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }) : null;
export function wgNumber(v: unknown): string {
  if (typeof v === "number") return Number.isFinite(v) ? (nf ? nf.format(v) : String(v)) : "–";
  if (v === null || v === undefined || v === "") return "–";
  return String(v);
}
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/** "4:00 PM" today, "Tomorrow 9:00 AM", else "Nov 21, 4:00 PM". */
export function wgWhen(ms: number, now = Date.now()): string {
  const d = new Date(ms), n = new Date(now);
  const t = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (sameDay(d, n)) return t;
  // By the date: the day after is not always 24 hours on.
  const tm = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1);
  if (sameDay(d, tm)) return `Tomorrow ${t}`;
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${t}`;
}
/** A press's words, with when what was pressed comes again, where the action's answer says it (`next: {at}`, CONTRACT § 3.7). */
export function doneWithNext(done: string, output: unknown): string {
  const at = (output as { next?: { at?: unknown } | null } | null | undefined)?.next?.at;
  return typeof at === "number" && Math.abs(at) <= 8.64e15 ? `${done}. Next: ${wgWhen(at)}` : done;
}
/** The second line of a row that comes at a moment: the time itself, then what the app says. */
const dueSub = (it: { subtitle?: string }, at: number, now: number): string => [wgWhen(at, now), it.subtitle].filter(Boolean).join(" · ");
/** Relative time: "Just now", "5 min ago", "3 h ago", "Yesterday", "Nov 21", "Nov 21, 2025". */
export function wgAgo(ms: number, now = Date.now()): string {
  const s = Math.round((now - ms) / 1000);
  if (s < 0) return wgWhen(ms, now);
  if (s < 45) return "Just now";
  // Round first, then pick the unit: 59 min 40 s is "1 h ago", never "60 min ago".
  const min = Math.round(s / 60), h = Math.round(s / 3600);
  if (min < 60) return `${min} min ago`;
  if (h < 24) return `${h} h ago`;
  // "Yesterday" is the calendar day before today, not anything under 48 hours.
  const d = new Date(ms), n = new Date(now);
  if (sameDay(d, new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1))) return "Yesterday";
  return pastDay(ms, now);
}

/** Markdown reduced to plain lines: a compact widget shows text, never HTML. */
export function plainLines(md: string, max: number): string[] {
  return md.split(/\r?\n/).map((l) => l.replace(/^\s*(#{1,6}|[-*+]|\d+\.)\s+/, "").replace(/[*_`>]/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim()).filter(Boolean).slice(0, max);
}

/**
 * A manifest's static preview with its times moved to today: the sample's own `updatedAt` is now, or else its newest row; a timeline
 * starts as many minutes from now as its figure says. A gallery card then reads "8 min to go" beside a time that is 8 minutes away.
 * A sample stands still, so it has no end to count down to.
 */
export function sampleNow(sample: WgData, now = Date.now()): WgData {
  const { endsAt, ...still } = sample;
  const d = endsAt === undefined ? sample : still;
  const from = d.updatedAt;
  if (from !== undefined && d.items?.some((it) => it.endsAt !== undefined || it.since !== undefined)) {
    return { ...d, updatedAt: now, items: d.items.map(({ endsAt: ends, since: _s, time: _t, ...it }) => (ends === undefined ? it : { ...it, subtitle: dueSub(it, ends + now - from, now) })) };
  }
  const times = (d.items ?? []).flatMap((it) => (typeof it.time === "number" ? [it.time] : []));
  if (!times.length) return d;
  const lead = d.kind === "timeline" ? (typeof d.value === "number" ? d.value : 10) * 60_000 : 0;
  const by = now - (d.updatedAt ?? (d.kind === "timeline" ? Math.min(...times) - lead : Math.max(...times) + 5 * 60_000));
  return { ...d, ...(d.updatedAt !== undefined ? { updatedAt: now } : {}), items: d.items?.map((it) => (typeof it.time === "number" ? { ...it, time: it.time + by } : it)) };
}

/** Points of the first series as an SVG path scaled to a 100 x 28 box. */
export function sparkPath(points: [number | string, number][] | undefined): string {
  const ys = (points ?? []).map((p) => p[1]).filter((n) => Number.isFinite(n));
  if (ys.length < 2) return "";
  const lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  return ys.map((y, i) => `${i ? "L" : "M"}${((i / (ys.length - 1)) * 100).toFixed(1)} ${(26 - ((y - lo) / span) * 24).toFixed(1)}`).join(" ");
}

/** The figure over a list: `value` when it is a count, or a figure of its own (then it has a `unit`, "12" days), else how many rows there are. */
const listFigure = (d: WgData) => (typeof d.value === "number" || (d.unit && d.value) ? d.value : d.items?.length ?? 0);
/** A list that is not about how many there are (four settings) says so with `value: ""`: then no figure is drawn over it. */
const noFigure = (d: WgData): boolean => (d.kind === "list" || d.kind === "timeline") && d.value === "";
const countWord = (d: WgData) => (d.kind === "timeline" ? "event" : d.kind === "table" ? "row" : "item");

/** The index of the item that is "now": the first one still to come, else the most recent one. -1 when none has a time. */
export function nowIndex(items: WgItem[] | undefined, now = Date.now()): number {
  const list = items ?? [];
  let next = -1, nextAt = Infinity, last = -1, lastAt = -Infinity;
  list.forEach((it, i) => {
    if (typeof it.time !== "number") return;
    if (it.time >= now - 15 * 60_000 && it.time < nextAt) { next = i; nextAt = it.time; }
    if (it.time < now && it.time > lastAt) { last = i; lastAt = it.time; }
  });
  return next >= 0 ? next : last;
}

// ---------------------------------------------------------------- small parts

/** `data-wact` names the action, so a host can tell which one a button runs (the shell's Copy as call reads it). */
/** One press at a time, without `disabled`: a button that turned itself off would drop the keyboard on the page as it is pressed. */
function useRunning(): [boolean, (work: () => unknown) => Promise<void>] {
  const [busy, setBusy] = useState(false);
  const on = useRef(false);
  return [busy, async (work) => {
    if (on.current) return;
    on.current = true; setBusy(true);
    try { await work(); } finally { on.current = false; setBusy(false); }
  }];
}

/** A widget's box. A row that leaves (its task ticked off) hands the keyboard to the same button of the next one. */
function Wv({ kind, look, children, at }: { kind: string; look?: "wv-s" | "wv-detail"; children: ComponentChildren; at?: RefObject<HTMLDivElement> }) {
  const own = useRef<HTMLDivElement>(null);
  const box = at ?? own;
  useKeepFocus(box);
  return <div ref={box} class={`wv wv-${kind}${look ? ` ${look}` : ""}`} data-kind={kind}>{children}</div>;
}

function ActionBtn({ a, act }: { a: WgAction; act?: WgActions }) {
  const [busy, once] = useRunning();
  if (!act?.run) return <span class="wv-act-t">{a.label}</span>;
  return (
    <button type="button" class="wv-act" data-wact={a.id} aria-disabled={busy || undefined} onClick={(e) => { e.stopPropagation(); void once(() => act.run!(a)); }}>
      {a.icon && knownIcon(a.icon) && <Icon name={a.icon} size={12} />}{busy ? "Working…" : a.label}
    </button>
  );
}

/** The row's own tick box (an item action with the icon `check`), in the place of its icon: one press finishes the thing. */
function TickBtn({ a, title, act }: { a: WgAction; title: string; act?: WgActions }) {
  const [busy, once] = useRunning();
  const run = act?.run;
  if (!run) return <span class="wv-tick" aria-hidden="true" />;
  return (
    <button type="button" class="wv-tick" data-wact={a.id} data-busy={busy ? "" : undefined} aria-disabled={busy || undefined} aria-label={`${a.label}: ${title}`} title={a.label}
      onClick={(e) => { e.stopPropagation(); void once(() => run(a)); }}>
      <Icon name="check" size={10} stroke={2.4} />
    </button>
  );
}
const isTick = (a?: WgAction): a is WgAction => a?.icon === "check";

/** The widget's own buttons and its box, under whatever it shows. A preview draws the buttons as words, so a gallery card says what it can do. */
function Acts({ d, act, small, more = 0 }: { d: WgData; act?: WgActions; small?: boolean; /** Rows the card had no room for, when nothing else counts them. */ more?: number }) {
  const list = (d.actions ?? []).slice(0, small ? 1 : 3);
  const add = !small && act?.run ? d.add : undefined;
  if (!list.length && !add) return null;
  return (
    <div class="wv-acts">
      {list.length > 0 && <div class="wv-acts-row">{list.map((a) => <ActionBtn key={`${a.id}-${a.label}`} a={a} act={act} />)}</div>}
      {add && <AddBox add={add} act={act} rest={more > 0 ? `+${wgNumber(more)} more` : undefined} />}
    </div>
  );
}

/** A progress ring: the one value of a `progress` widget. Keeps the progressbar role, value and maximum. */
export function Ring({ value, max, label, size = 56, stroke = 6, center = true }: { value: number; max: number; label?: string; size?: number; stroke?: number; center?: boolean }) {
  const frac = Math.max(0, Math.min(1, max > 0 ? value / max : 0));
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return (
    <span class="wv-ring" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label ?? "Progress"} style={{ width: `${size}px`, height: `${size}px` }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle class="wv-ring-track" cx={size / 2} cy={size / 2} r={r} fill="none" stroke-width={stroke} />
        {frac > 0 && <circle class="wv-ring-arc" cx={size / 2} cy={size / 2} r={r} fill="none" stroke-width={stroke} stroke-linecap="round"
          stroke-dasharray={`${(c * frac).toFixed(2)} ${c.toFixed(2)}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
      </svg>
      {center && <span class="wv-ring-c num">{Math.round(frac * 100)}%</span>}
    </span>
  );
}

/** A bot's face for a row, or nothing when the row has none (or no seed to draw it from). It takes the icon's box, so the row does not move. */
const hasFace = (it: WgItem): boolean => typeof it.avatar?.seed === "string" && it.avatar.seed !== "";
function RowAvatar({ it }: { it: WgItem }) {
  const a = it.avatar;
  if (!a || !hasFace(it)) return null;
  // xs is 16px against the icon's 15px: the row's height and the text's left edge stay put. The row's title already names the bot, so the face is decoration.
  return <span class="wv-ic"><BotAvatar seed={a.seed} hue={a.hue} glyph={a.glyph} icon={a.icon} size="xs" /></span>;
}

function Bullet({ it }: { it: WgItem }) {
  if (hasFace(it)) return <RowAvatar it={it} />;
  const ic = knownIcon(it.icon);
  if (ic) return <span class="wv-ic" style={it.tint ? { color: tintVar(it.tint) } : undefined}><Icon name={ic} size={16} /></span>;
  // A point, never a ring: a ring is the box of a row that can be ticked off.
  return <span class="wv-bullet" data-tint={it.tint} aria-hidden="true" />;
}

/** A second line this short keeps to its own width at the end of a row of one line ("Due today"), so the title has the rest. */
const SHORT = 14;
/** `under`: the badge and the time stand on the second line, so the title has the first one to itself. */
function Row({ it, act, now, timeline, isNow, under }: { it: WgItem; act?: WgActions; now: number; timeline?: boolean; isNow?: boolean; under?: boolean }) {
  const tone = it.tint ? { color: tintVar(it.tint) } : undefined;
  const when = timeline && typeof it.time === "number" ? wgWhen(it.time, now) : "";
  const sub = typeof it.endsAt === "number" && !timeline ? dueSub(it, it.endsAt, now) : it.subtitle;
  const ago = !timeline && typeof it.time === "number" && it.endsAt === undefined && <span class="wv-time num">{wgAgo(it.time, now)}</span>;
  const second = when
    ? <span class={`wv-when num${isNow ? " wv-accent" : ""}`}><Icon name="clock" size={11} /><span class="wv-when-t">{when}{it.subtitle ? ` · ${it.subtitle}` : ""}</span></span>
    : sub && <span class="wv-sub" data-short={sub.length <= SHORT ? "" : undefined}>{localKeys(sub)}</span>;
  // The words come first and stay; the days stand before them, and leave whole where there is no room for both (widgets.css).
  const strip = dayCells(it.days).length > 0 && <DayStrip days={it.days} />;
  const last = strip ? <span class="wv-with-days">{second}{strip}</span> : second;
  const body = (
    <>
      {isTick(it.action) ? null : timeline ? (hasFace(it) ? <RowAvatar it={it} /> : <span class="wv-ic" style={tone}><Icon name={knownIcon(it.icon) ?? "cal"} size={16} /></span>) : <Bullet it={it} />}
      <span class="wv-t">
        <span class="wv-title">{it.title}</span>
        {under ? <span class="wv-under">{it.badge && <span class="wv-mark num" style={tone}>{it.badge}</span>}{last}{ago}</span> : last}
      </span>
      {!under && it.badge && <span class="wv-badge num" title={it.badge} data-tint={it.tint} style={tone}>{it.badge}</span>}
      {!under && ago}
    </>
  );
  return act?.open && it.open
    ? <button type="button" class="wv-row" onClick={() => act.open!(it.open!)} title={`Open ${it.title}`}>{body}</button>
    : <div class="wv-row">{body}</div>;
}

/** One line of a list: the tick box, the row, its button, and the menu with whatever else can be done with it. */
function ListRow({ it, act, now, timeline, hot, under, wrap }: { it: WgItem; act?: WgActions; now: number; timeline: boolean; hot: boolean; under?: boolean; wrap?: boolean }) {
  const { row, menu } = useRowMenu(it.more, it.title, act?.run);
  const button = it.action && !isTick(it.action) ? it.action : undefined;
  return (
    <li class="wv-li" data-now={hot ? "1" : undefined} data-btn={under && button ? "" : undefined} data-wrap={wrap ? "" : undefined} {...row}>
      {isTick(it.action) && <TickBtn a={it.action} title={it.title} act={act} />}
      <Row it={it} act={act} now={now} timeline={timeline} isNow={hot} under={under} />
      {button && <ActionBtn a={button} act={act} />}
      {menu}
    </li>
  );
}

/** Each row's words, for reckoning what fits beside its title. */
const rowWords = (d: WgData, now: number): RowWords[] => (d.items ?? []).map((it) => {
  const timeline = d.kind === "timeline", due = typeof it.endsAt === "number" && !timeline, timed = typeof it.time === "number" && !due;
  const button = it.action && it.action.icon !== "check" ? it.action : undefined, besides = !!it.badge || (timed && !timeline);
  return {
    text: it.title, ...(button && besides ? { pads: button.icon ? 32 : 16 } : {}),
    beside: [it.badge, it.action?.icon === "check" ? "" : it.action?.label, timed && !timeline ? wgAgo(it.time as number, now) : ""].filter(Boolean).join("   "),
    sub: [timed && timeline ? `  ${wgWhen(it.time as number, now)}` : due ? wgWhen(it.endsAt as number, now) : "", it.subtitle].filter(Boolean).join(" · "),
  };
});

/** The strip for the whole widget, unless the rows that are drawn have days of their own. */
const wholeDays = (d: WgData): WgDays | undefined => (dayCells(d.days).length && !(d.items ?? []).some((it) => dayCells(it.days).length) ? d.days : undefined);

/** Words after the figure that say it measures something ("25 min left", "8 min to go"), so it is no count of the rows. */
const MEASURES = /\b(min|mins|minutes?|hours?|days?|left|to go)\b/i;
/** The figure of a list or a timeline when it counts the rows: an app that sends only the first rows gives the whole count there. */
const valueCount = (d: WgData): number | undefined => (typeof d.value === "number" && (d.kind === "list" || d.kind === "timeline") && !MEASURES.test(`${d.unit ?? ""} ${d.subtitle ?? ""}`) ? d.value : undefined);
const wholeCount = (d: WgData): number => Math.max(d.items?.length ?? 0, (d.kind === "timeline" || d.unit ? undefined : valueCount(d)) ?? 0);

/** "+3 more": rows a card had no room for are counted, never silently dropped. */
function More({ n }: { n: number }) { return n > 0 ? <div class="wv-more num">+{wgNumber(n)} more</div> : null; }

/** The rows a card holds back, one press away. The caller keeps whether they are shown. */
export interface WgUnfold { open: boolean; toggle: () => void }

/** `form` is how the rows share a card's room (widgetRoom.ts); `count` false leaves "+3 more" to the card's footer or its headline. */
function ListView({ d, act, max: room, now, form, under, wraps, count = true, unfold }: { d: WgData; act?: WgActions; max: number; now: number; form?: RowForm; under?: boolean; wraps?: readonly number[]; count?: boolean; unfold?: WgUnfold }) {
  const all = d.items ?? [];
  const max = unfold?.open ? all.length : room;
  // A timeline with no room for all starts late enough to show what is on now or next.
  const from = d.kind === "timeline" ? Math.max(0, Math.min(nowIndex(all, now) - max + 1, all.length - max)) : 0;
  const items = all.slice(from, from + max);
  if (!items.length) return <EmptyView text={d.empty?.text ?? "Nothing here."} icon={emptyIcon(d)} action={d.empty?.action} act={act} />;
  const held = unfold ? all.length - Math.min(room, all.length) : 0;
  // Rows the app did not send cannot be shown, so they stay a count beside the button, once the ones it did send are shown: two
  // counts under one list ("Show 2 more", "+2 more") are a puzzle.
  const more = !count || (held && !unfold?.open) ? 0 : wholeCount(d) - (held ? all.length : items.length);
  const timeline = d.kind === "timeline";
  const hot = timeline ? nowIndex(items, now) : -1;
  const Tag = timeline ? "ol" : "ul";
  return (
    <Tag class={timeline ? "wv-list wv-agenda" : "wv-list"} role="list" data-rows={form} data-under={under ? "" : undefined}>
      {items.map((it, i) => <ListRow key={it.id ?? `${i}-${it.title}`} it={it} act={act} now={now} timeline={timeline} hot={i === hot} under={under} wrap={wraps?.includes(i + from)} />)}
      {/* One line for both: the rows held back here, and the ones the app did not send. */}
      {(held > 0 || more > 0) && (
        <li key="more" class="wv-li wv-more-li">
          {held > 0 && unfold && <button type="button" class="wv-more wv-more-b num" aria-expanded={unfold.open} onClick={(e) => { e.stopPropagation(); unfold.toggle(); }}>{unfold.open ? "Show fewer" : `Show ${wgNumber(held)} more`}</button>}
          {!(held > 0 && !unfold?.open) && <More n={more} />}
        </li>
      )}
    </Tag>
  );
}

/** For a surface that puts something between a widget's rows and its buttons (the menu bar window): the parts of `WidgetBody`, and how many rows there are in all. */
export { ADD_SAID_MS, ADD_WAIT_MS } from "./widgetAddBox";
export { DaysLine, Said, dayCells, dayValue, useSaid };
export { ListView as WidgetRows, Acts as WidgetActs, wholeCount as widgetCount };

function MetricView({ d, big }: { d: WgData; big?: boolean }) {
  return (
    <div class={`wv-metric${big ? " big" : ""}`}>
      <div class="wv-mrow">
        <span class="wv-value num" style={charsOf(d.value)} aria-label={`${d.title ?? ""} ${wgNumber(d.value)} ${d.unit ?? ""}`.trim()}>{wgNumber(d.value)}</span>
        {d.unit && <span class="wv-unit">{d.unit}</span>}
        {d.delta && <Delta delta={d.delta} />}
      </div>
      {d.caption && <div class="wv-cap">{d.caption}</div>}
    </div>
  );
}

function Delta({ delta }: { delta: { value: number; good?: boolean } }) {
  return <span class={`wv-delta num${delta.good === false ? " bad" : delta.good ? " good" : ""}`}><Icon name={delta.value >= 0 ? "up" : "down"} size={10} stroke={2} />{wgNumber(Math.abs(delta.value))}</span>;
}

/** The figure over a chart: the one the app gives it, else the newest point. */
function ChartFigure({ d }: { d: WgData }) {
  const last = d.series?.[0]?.points.at(-1), n = d.value ?? last?.[1];
  if (n === undefined || n === "") return null;
  return <div class="wv-mrow"><span class="wv-value num">{wgNumber(n)}</span>{d.unit && <span class="wv-unit">{d.unit}</span>}</div>;
}

/** `under` is the line under the chart: the series' name unless something else (or nothing) is given. */
function ChartView({ d, slots, tall, under = d.series?.[0]?.name }: { d: WgData; slots?: WgSlots; tall?: boolean; under?: string }) {
  if (slots?.chart) return <>{slots.chart(d)}</>;
  const s = d.series?.[0];
  const kind = d.chart ?? "line";
  const pts = (s?.points ?? []).filter((p) => Number.isFinite(p[1]));
  if (pts.length < 2) return <EmptyView text="Not enough data yet." />;
  const label = s?.name ? `${s.name} over time` : "Trend";
  if (kind === "bar") {
    const hi = Math.max(...pts.map((p) => p[1]), 0) || 1;
    const w = 100 / pts.length;
    return (
      <div class={`wv-chart${tall ? " tall" : ""}`}>
        <svg viewBox="0 0 100 28" preserveAspectRatio="none" role="img" aria-label={label}>
          {pts.map((p, i) => { const h = Math.max(1, (Math.max(0, p[1]) / hi) * 26); return <rect x={i * w + w * 0.18} y={28 - h} width={w * 0.64} height={h} rx="1" class="wv-bar-r" />; })}
        </svg>
        {under && <div class="wv-cap">{under}</div>}
      </div>
    );
  }
  const path = sparkPath(pts);
  return (
    <div class={`wv-chart${tall ? " tall" : ""}`}>
      <svg viewBox="0 0 100 28" preserveAspectRatio="none" role="img" aria-label={label}>
        {kind === "area" && <path d={`${path} L100 28 L0 28 Z`} class="wv-area" />}
        <path d={path} fill="none" class="wv-line" stroke-width="1.75" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      {under && <div class="wv-cap">{under}</div>}
    </div>
  );
}

function TableView({ d, max, count = true }: { d: WgData; max: number; count?: boolean }) {
  const cols = d.columns ?? [];
  const allRows = d.rows ?? [];
  const rows = allRows.slice(0, max);
  const numeric = cols.map((_, c) => rows.length > 0 && rows.every((r) => typeof r[c] === "number"));
  return (
    <div class="wv-table-wrap">
      <table class="wv-table">
        {cols.length > 0 && <thead><tr>{cols.map((c, i) => <th scope="col" class={numeric[i] ? "r" : ""}>{c}</th>)}</tr></thead>}
        <tbody>{rows.map((r) => <tr>{(cols.length ? cols : r).map((_, i) => <td class={numeric[i] ? "r num" : ""} title={String(r[i] ?? "")}>{typeof r[i] === "number" ? wgNumber(r[i]) : String(r[i] ?? "")}</td>)}</tr>)}</tbody>
      </table>
      {count && <More n={allRows.length - rows.length} />}
    </div>
  );
}

function MarkdownView({ src, slots, max, skip = 0 }: { src: string; slots?: WgSlots; max: number; skip?: number }) {
  if (slots?.markdown && !skip) return <div class="wv-md rich">{slots.markdown(src)}</div>;
  const lines = plainLines(src, max + skip).slice(skip);
  return lines.length ? <div class="wv-md">{lines.map((l) => <p>{l}</p>)}</div> : <EmptyView text="Nothing here." />;
}

function ProgressView({ d, big }: { d: WgData; big?: boolean }) {
  const p = d.progress ?? { value: 0, max: 100 };
  return (
    <div class="wv-progress">
      <Ring value={p.value} max={p.max} label={p.label ?? d.title ?? "Progress"} size={big ? 72 : 52} stroke={big ? 7 : 6} />
      <div class="wv-ptext">
        <span class="wv-pval"><span class="num">{wgNumber(p.value)}</span> <span class="wv-of">of {wgNumber(p.max)}</span></span>
        {p.label && <span class="wv-cap">{p.label}</span>}
      </div>
    </div>
  );
}

/** The picture beside the words: the app's own, else the one of its glance. A tick says "done", so it is there only when the app says so. */
const emptyIcon = (d: WgData): string | undefined => knownIcon(d.empty?.icon) ?? knownIcon(d.glance?.icon);

function EmptyView({ text, icon, action, act }: { text: string; icon?: string; action?: WgAction; act?: WgActions }) {
  return (
    <div class="wv-empty">
      {icon && <span class="wv-empty-ic" aria-hidden="true"><Icon name={icon} size={14} /></span>}
      <span class="wv-empty-t">{text}</span>
      {action && <ActionBtn a={action} act={act} />}
    </div>
  );
}

/** `more` rows the card had no room for are counted at the end of the line, when they are not counted under the rows. */
function Footer({ d, act, more = 0 }: { d: WgData; act?: WgActions; more?: number }) {
  if (!d.footer) return null;
  const rest = more > 0 && <span class="wv-foot-n num">+{wgNumber(more)} more</span>;
  const to = d.footer.open, open = act?.open;
  if (to && open) {
    const button = <button type="button" class="wv-foot" onClick={() => open(to)}><span class="wv-foot-t">{d.footer.text}</span><Icon name="right" size={11} /></button>;
    // The count is beside the button, not in it: it is no part of what the button is called.
    return rest ? <div class="wv-foot-line">{button}{rest}</div> : button;
  }
  return <div class="wv-foot"><span class="wv-foot-t">{d.footer.text}</span>{rest}</div>;
}

function DateLine({ now }: { now: number }) {
  const d = new Date(now);
  const weekday = d.toLocaleDateString(undefined, { weekday: "short" }), month = d.toLocaleDateString(undefined, { month: "short" }), day = <b class="wv-accent num">{d.getDate()}</b>;
  return (
    <span class="wv-meta wv-date">
      <Icon name="cal" size={12} />
      <span>{monthFirst() ? <>{weekday}, {month} {day}</> : <>{weekday} {day} {month}</>}</span>
    </span>
  );
}

// ---------------------------------------------------------------- panes

export interface WidgetBodyProps {
  data: WgData;
  /** The card's size; without one, the body draws everything (a sheet, the Dashboard's own view). */
  size?: WgSize;
  /** Most rows of a list, table or timeline (default by size). */
  rows?: number;
  act?: WgActions;
  slots?: WgSlots;
  now?: number;
  /** Makes "+3 more" under a list a button that shows them. */
  unfold?: WgUnfold;
}

/** One pane with the whole widget. At size `s` it is the compact form (the headline and one line). */
export function WidgetBody(p: WidgetBodyProps) {
  const d = useCountdown(p.data);
  const now = p.now ?? Date.now();
  const box = useRef<HTMLDivElement>(null);
  const fit = useFit(box);
  if (p.size === "s") return <SmallBody {...p} data={d} now={now} />;
  const max = p.rows ?? (p.size ? SIZE_ROWS[p.size] : 100);
  const under = crowds(rowWords(d, now).slice(0, max), fit.width || SIDE_WIDTH, fit.scale, textWidth(fit));
  let body: ComponentChildren;
  switch (d.kind) {
    case "metric": body = <MetricView d={d} big={p.size === "l" || p.size === "xl"} />; break;
    case "list": case "timeline": body = <ListView d={d} act={p.act} max={max} now={now} under={under} unfold={p.unfold} />; break;
    // A caller's own chart says its figures itself.
    case "chart": body = <>{!p.slots?.chart && <ChartFigure d={d} />}<ChartView d={d} slots={p.slots} tall={!!p.size && p.size !== "m"} /></>; break;
    case "table": body = <TableView d={d} max={max} />; break;
    case "markdown": body = <MarkdownView src={d.markdown ?? ""} slots={p.slots} max={max} />; break;
    // What the ring counts is listed under it, as the solid pane of a split card does, so its tick boxes are there too.
    case "progress": body = <><ProgressView d={d} big={p.size === "l" || p.size === "xl"} />{!!d.items?.length && <ListView d={d} act={p.act} max={max} now={now} under={under} unfold={p.unfold} />}</>; break;
    default: body = <EmptyView text={d.empty?.text ?? "Nothing here yet."} icon={emptyIcon(d)} action={d.empty?.action} act={p.act} />;
  }
  const days = wholeDays(d);
  // Beside a figure or a sentence where the card is wide enough for both, under it where it is not; under rows always.
  if (days) body = d.kind === "metric" || d.kind === "empty" ? <div class="wv-beside" data-tight={p.size === "m" && fit.scale > 1.15 ? "" : undefined}>{body}<DaysLine days={days} stop={!!p.act} /></div> : <>{body}<DaysLine days={days} stop={!!p.act} /></>;
  return (
    <Wv kind={d.kind} at={box}>
      <div class="wv-main">{body}</div>
      <Acts d={d} act={p.act} />
      {/* A medium card has no room for a line of text under a box: what the widget says comes first. */}
      {!(p.size === "m" && d.add && p.act?.run && !d.footer?.open) && <Footer d={d} act={p.act} />}
    </Wv>
  );
}

/** The figure is the time of the first row's clock: it is never broken before PM. */
const isClock = (d: WgData): boolean => typeof d.value === "string" && !!d.items?.[0]?.clock;

/** How long a figure written in words is ("$1,546.38"): on a small card a long one is drawn smaller, so it is never cut (widgets.css). */
const charsOf = (v: unknown): Record<string, number> | undefined => (typeof v === "string" && v.length > 6 ? { "--wv-chars": v.length } : undefined);

function SmallBody({ data: d, act, now = Date.now(), slots }: WidgetBodyProps) {
  let body: ComponentChildren;
  switch (d.kind) {
    case "metric": body = <MetricView d={d} />; break;
    case "list": case "timeline": {
      const items = d.items ?? [];
      if (!items.length) { body = <EmptyView text={d.empty?.text ?? "Nothing here."} icon={emptyIcon(d)} action={d.empty?.action} act={act} />; break; }
      const hot = d.kind === "timeline" ? Math.max(0, nowIndex(items, now)) : 0;
      // A figure that is the first row's own (a world clock) is said once: the line under it is the next row, with what it says.
      const next = d.kind === "list" && d.unit !== undefined && d.unit === items[0]?.title && d.value === items[0].badge ? items[1] : undefined;
      const it = next ?? items[hot];
      const n = listFigure(d);
      if (noFigure(d)) {
        // No count to say: the first row's words are the headline.
        const words = <><span class="wv-headline">{it.title}</span>{it.subtitle && <span class="wv-cap">{localKeys(it.subtitle)}</span>}</>;
        body = <div class="wv-small">{act?.open && it.open ? <button type="button" class="wv-row wv-say" onClick={() => act.open!(it.open!)} title={`Open ${it.title}`}>{words}</button> : <div class="wv-say">{words}</div>}</div>;
        break;
      }
      body = (
        <div class="wv-small">
          <div class="wv-mrow"><span class="wv-value num" style={charsOf(n)} data-clock={isClock(d) ? "" : undefined}>{wgNumber(n)}</span><span class="wv-unit">{d.subtitle && d.subtitle.length < 16 ? d.subtitle : d.unit ? d.unit : n === 1 ? countWord(d) : `${countWord(d)}s`}</span></div>
          {d.kind === "timeline" && typeof it.time === "number" && <span class="wv-when num wv-accent"><Icon name="clock" size={11} />{wgWhen(it.time, now)}</span>}
          {act?.open && it.open
            ? <button type="button" class="wv-row wv-first" onClick={() => act.open!(it.open!)}><Bullet it={it} /><span class="wv-title">{it.title}</span></button>
            : <div class="wv-row wv-first" data-badged={next?.badge ? "" : undefined}><Bullet it={it} /><span class="wv-title">{it.title}</span>{next?.badge && <span class="wv-badge num">{next.badge}</span>}</div>}
        </div>
      );
      break;
    }
    case "progress": {
      const pr = d.progress ?? { value: 0, max: 100 };
      // With a button under it there is no room for the words under the ring, so they stand beside it.
      if (d.actions?.length) { body = <div class="wv-progress"><Ring value={pr.value} max={pr.max} label={pr.label ?? d.title ?? "Progress"} size={52} stroke={6} />{pr.label && <div class="wv-ptext"><span class="wv-cap">{pr.label}</span></div>}</div>; break; }
      body = <div class="wv-small center"><Ring value={pr.value} max={pr.max} label={pr.label ?? d.title ?? "Progress"} size={64} stroke={7} />{pr.label && <span class="wv-cap">{pr.label}</span>}</div>;
      break;
    }
    case "chart": {
      body = <div class="wv-small"><ChartFigure d={d} /><ChartView d={d} slots={undefined} /></div>;
      void slots;
      break;
    }
    case "table": {
      const n = d.rows?.length ?? 0;
      body = <div class="wv-small"><div class="wv-mrow"><span class="wv-value num">{wgNumber(n)}</span><span class="wv-unit">{n === 1 ? "row" : "rows"}</span></div>{d.columns?.length ? <span class="wv-cap">{d.columns.join(" · ")}</span> : null}</div>;
      break;
    }
    case "markdown": body = <MarkdownView src={d.markdown ?? ""} max={3} />; break;
    default: body = <EmptyView text={d.empty?.text ?? "Nothing here yet."} icon={emptyIcon(d)} action={d.empty?.action} act={act} />;
  }
  // No row of a small card shows its own days, so the strip for all of them is drawn whenever there is one.
  return <Wv kind={d.kind} look="wv-s"><div class="wv-main" data-strip={dayCells(d.days).length ? "" : undefined}>{body}<DayStrip days={d.days} stop={!!act} /></div><Acts d={d} act={act} small /></Wv>;
}

/** Where the glass pane stands: across the top of a large card, so its rows have the whole width; beside the rows at m and xl. */
export const layoutFor = (size: WgSize): "top" | "side" => (size === "l" ? "top" : "side");

/** The glass pane of a split card: the headline (a count, a value, a ring), a label and the date. */
export function WidgetSummary({ data: d, size, now = Date.now(), live = false }: { data: WgData; size: WgSize; now?: number; /** In use, not a preview. */ live?: boolean }) {
  const top = layoutFor(size) === "top";
  const big = size === "l" || size === "xl";
  let head: ComponentChildren, label: string | undefined, meta: ComponentChildren = null;
  switch (d.kind) {
    case "list": case "timeline": {
      const items = d.items ?? [];
      const n = listFigure(d), plain = noFigure(d);
      head = plain ? d.subtitle && <span class="wv-headline">{d.subtitle}</span> : <span class="wv-value num" data-clock={isClock(d) ? "" : undefined}>{wgNumber(n)}</span>;
      label = plain ? undefined : d.subtitle ?? d.unit ?? (n === 1 ? countWord(d) : `${countWord(d)}s`);
      const hot = nowIndex(items, now);
      const nxt = hot >= 0 ? items[hot] : undefined;
      const time = nxt && typeof nxt.time === "number" ? <span class="wv-meta"><Icon name="clock" size={12} /><span>{nxt.time >= now ? "Next" : "Last"} <b class="num">{wgWhen(nxt.time, now)}</b></span></span> : null;
      // Across the top there is room for one thing at the end of the line: the next time, or the date.
      meta = top ? (d.kind === "timeline" && time) || <DateLine now={now} /> : (
        <>
          <DateLine now={now} />
          {time ?? (typeof d.updatedAt === "number" && <span class="wv-meta"><Icon name="refresh" size={12} /><span>{wgAgo(d.updatedAt, now)}</span></span>)}
        </>
      );
      break;
    }
    case "chart": {
      const pts = d.series?.[0]?.points ?? [];
      const last = pts[pts.length - 1], first = pts[0];
      // The figure is the newest point, unless the app says what it is (a week's total): then "since Monday" would not be about it.
      head = <><span class="wv-value num">{last ? wgNumber(d.value ?? last[1]) : "–"}</span>{d.unit && <span class="wv-unit">{d.unit}</span>}</>;
      label = d.series?.[0]?.name || d.caption;
      if (d.value === undefined && last && first && first !== last) meta = <span class="wv-meta"><Delta delta={{ value: Math.round((last[1] - first[1]) * 100) / 100 }} /><span>since {String(first[0])}</span></span>;
      break;
    }
    case "table": {
      const n = d.rows?.length ?? 0;
      head = <span class="wv-value num">{wgNumber(n)}</span>;
      label = d.subtitle ?? (n === 1 ? "row" : "rows");
      // Across the top the columns are named right under it.
      meta = !top && d.columns?.length ? <span class="wv-meta wv-cols">{d.columns.slice(0, 4).join(" · ")}</span> : null;
      break;
    }
    case "progress": {
      const pr = d.progress ?? { value: 0, max: 100 };
      // Across the top: a small ring beside its count when the rows below are what is left, else the count, over a large ring.
      if (top && !d.items?.length) { head = <span class="wv-value num">{wgNumber(pr.value)}</span>; label = `of ${wgNumber(pr.max)}`; break; }
      head = <Ring value={pr.value} max={pr.max} label={pr.label ?? d.title ?? "Progress"} size={top ? 44 : big ? 96 : 62} stroke={top ? 5 : big ? 9 : 7} />;
      // The other pane has the words, where there is room for them. When it lists what is left, the count is said here.
      label = d.items?.length ? `${wgNumber(pr.value)} of ${wgNumber(pr.max)}` : undefined;
      break;
    }
    case "markdown": {
      const [first] = plainLines(d.markdown ?? "", 1);
      head = <span class="wv-headline">{first}</span>;
      label = d.subtitle;
      break;
    }
    case "metric": head = <><span class="wv-value num">{wgNumber(d.value)}</span>{d.unit && <span class="wv-unit">{d.unit}</span>}</>; label = d.caption; break;
    default: head = null; label = d.empty?.text;
  }
  // How it is going says more beside the figure than the date does.
  const days = wholeDays(d);
  if (days) meta = size === "xl" ? <DaysLine days={days} stop={live} /> : <DayStrip days={days} letters stop={live} />;
  return (
    <div class={`wv-sum wv-sum-${d.kind}`} data-kind={d.kind}>
      {head && <div class="wv-sum-head">{head}</div>}
      {label && <div class="wv-label">{label}</div>}
      {meta && <div class="wv-sum-meta">{meta}</div>}
    </div>
  );
}

/** The headline of the other pane says how many there are in all, so when "+1 more" has no room under them it stands in the box. */
const headlineCounts = (d: WgData): boolean => d.kind !== "progress" && (d.value === undefined || (valueCount(d) ?? -1) >= (d.items?.length ?? 0));

/** The solid pane of a split card: what the glass pane summarized, in rows. */
export function WidgetDetail(p: WidgetBodyProps & { size: WgSize }) {
  const d = p.data;
  const now = p.now ?? Date.now();
  const top = layoutFor(p.size) === "top";
  const box = useRef<HTMLDivElement>(null);
  const fit = useFit(box);
  // The rows share the pane with the widget's own buttons, its box and its footer line.
  const listed = d.kind === "table" ? (d.rows?.length ?? 0) : (d.items?.length ?? 0);
  const plan: RowPlan = planRows({
    size: p.size, rows: listed, total: d.kind === "table" ? listed : wholeCount(d), counted: headlineCounts(d),
    twoLine: (d.items ?? []).some((it) => it.subtitle || dayCells(it.days).length > 0 || (d.kind === "timeline" && typeof it.time === "number")),
    timeline: d.kind === "timeline",
    titles: rowWords(d, now),
    buttons: (d.actions ?? []).slice(0, 3), box: !!(d.add && p.act?.run), footer: !!d.footer,
    scale: fit.scale, width: fit.width, height: fit.height, below: fit.below, measure: textWidth(fit),
  });
  const max = p.rows ?? plan.max;
  const counts = !plan.footer && (plan.more || p.rows !== undefined || !headlineCounts(d));
  const list = <ListView d={d} act={p.act} max={max} now={now} form={p.rows === undefined ? plan.form : undefined} under={plan.under} wraps={p.rows === undefined ? plan.wraps : undefined} count={counts} />;
  let body: ComponentChildren;
  switch (d.kind) {
    case "list": case "timeline": body = list; break;
    // The glass pane says the series' name, so under the chart there is only a caption that says something else.
    case "chart": body = <ChartView d={d} slots={p.slots} tall under={d.series?.[0]?.name && d.caption !== d.series[0].name ? d.caption : ""} />; break;
    case "table": body = <TableView d={d} max={max} count={!plan.footer} />; break;
    case "markdown": body = <MarkdownView src={d.markdown ?? ""} max={(p.size === "m" ? 2 : 6) + 1} skip={1} />; break;
    case "progress": {
      const pr = d.progress ?? { value: 0, max: 100 };
      if (d.items?.length) { body = list; break; }
      if (top) { body = <div class="wv-pring"><Ring value={pr.value} max={pr.max} label={pr.label ?? d.title ?? "Progress"} size={132} stroke={11} />{pr.label && <span class="wv-sub">{pr.label}</span>}</div>; break; }
      const left = Math.max(0, pr.max - pr.value);
      body = (
        <div class="wv-pdetail">
          <span class="wv-pbig"><span class="num">{wgNumber(pr.value)}</span><span class="wv-of"> of {wgNumber(pr.max)}</span></span>
          {pr.label && <span class="wv-sub">{pr.label}</span>}
          {/* A label that already says what is left ("12 min left") is not said twice, and what is finished has no "0 left". */}
          {left > 0 && !/\bleft\b/i.test(pr.label ?? "") && <span class="wv-when num wv-accent">{wgNumber(left)} left</span>}
        </div>
      );
      break;
    }
    default: body = <WidgetBody {...p} />;
  }
  return (
    <Wv kind={d.kind} look="wv-detail" at={box}>
      <div class="wv-main">{body}</div>
      {SPLIT_KINDS.has(d.kind) && <Acts d={d} act={p.act} more={listed > 0 && d.kind !== "table" && !counts && !plan.footer ? wholeCount(d) - Math.min(max, listed) : 0} />}
      {SPLIT_KINDS.has(d.kind) && plan.footer && <Footer d={d} act={p.act} more={listed > 0 && !(p.size === "m" && headlineCounts(d)) ? (d.kind === "table" ? listed : wholeCount(d)) - Math.min(max, listed) : 0} />}
    </Wv>
  );
}

// ---------------------------------------------------------------- privacy and states

/** A widget at the `redacted` level: the lines the app did not mark private, a bar where something private was, and why. */
export function RedactedBody({ lines, note, rows = 3 }: { lines: { text?: string }[]; note: string; rows?: number }) {
  const shown = lines.slice(0, rows);
  return (
    <div class="wv wv-rd" role="list" aria-label={note}>
      {shown.length > 0
        ? shown.map((l, i) => (l.text !== undefined ? <div key={i} class="wv-rd-line" role="listitem">{l.text}</div> : <span key={i} class="wv-rd-bar" role="listitem" aria-label="Hidden" />))
        : <span class="wv-rd-bar" aria-hidden="true" />}
      <div class="wv-cap wv-rd-note">{note}</div>
    </div>
  );
}

/** A widget at the `glance` level: one short line (and an icon), never an item. */
export function GlanceBody({ text, icon, tint }: { text: string; icon?: string; tint?: string }) {
  return <div class="wv wv-glance" data-tint={tint}>{knownIcon(icon) && <Icon name={icon!} size={16} />}<span>{localKeys(text)}</span></div>;
}

/** A widget hidden for the audience (locked, presenting). */
export function HiddenBody({ text }: { text: string }) {
  return <div class="wv wv-hidden" role="status"><Icon name="eyeoff" size={16} /><span>{text}</span></div>;
}

/** The size of a state line's words (widgets.css). */
const STATE_PX = 11.5;
/**
 * The line under a widget that is out of date, paused, failing or off, with its one fix. Where the whole has no room its last part
 * leaves (widgetSay.ts); the tooltip and a screen reader keep all of it. `short` is what the button is called in a small card.
 */
export function WidgetStateLine({ tone = "warn", icon, text, action, role = "status", class: cls }: { tone?: "warn" | "danger" | "muted"; icon?: string; text: string; action?: { label: string; short?: string; onClick: () => void }; role?: "status" | "alert"; class?: string }) {
  const words = useRef<HTMLSpanElement>(null);
  const said = useSaid(words, STATE_PX);
  return (
    <div class={`wv-state ${tone}${cls ? ` ${cls}` : ""}`} role={role}>
      {icon && <Icon name={icon} size={12} />}
      <span ref={words} class="t" title={text}><Said text={text} said={said(text)} /></span>
      {action && <button type="button" aria-label={action.short ? action.label : undefined} onClick={action.onClick}>{action.short ? <><span class="wv-state-l">{action.label}</span><span class="wv-state-s">{action.short}</span></> : action.label}</button>}
    </div>
  );
}

export function WidgetSkeleton() {
  return <div class="wv-skel" role="status" aria-label="Loading"><span style={{ width: "46%", height: "12px" }} /><span style={{ width: "88%" }} /><span style={{ width: "72%" }} /><span style={{ width: "58%" }} /></div>;
}

// ---------------------------------------------------------------- the card

export interface WidgetCardProps {
  size: WgSize;
  title: string;
  /** The header chip's icon (an AppIcon, or an Icon). */
  icon?: ComponentChildren;
  style?: WgStyle | null;
  preset?: WgPreset | null;
  /** The widget's data: the card composes the glass and solid panes itself. */
  data?: WgData | null;
  /** Anything else for the one pane (a loading skeleton, an error, a redacted body, the Dashboard's built-ins). Wins over `data`. */
  body?: ComponentChildren;
  /** State lines under the body. */
  footer?: ComponentChildren;
  /** Small controls in the top corner (refresh, options). */
  tools?: ComponentChildren;
  /** Extra chip content after the title (a count). */
  chipExtra?: ComponentChildren;
  act?: WgActions; slots?: WgSlots; rows?: number; now?: number;
  /** No header chip (the Dashboard's greeting). */
  bare?: boolean;
  class?: string;
  label?: string;
  attrs?: JSX.HTMLAttributes<HTMLDivElement> & Record<string, unknown>;
}

/** The slab: frosted glass with a rim, a pill header chip, and at m/l/xl the glass summary beside the solid detail pane. */
export function WidgetCard(p: WidgetCardProps) {
  const theme = widgetThemeAttrs(p.style, p.preset);
  const d = useCountdown(p.body === undefined ? p.data ?? null : null);
  // A caller's rich Markdown reader draws the whole text: it is not cut into a headline and the rest.
  const split = !!d && splitFor(d, p.size, p.style) && !(d.kind === "markdown" && p.slots?.markdown);
  const now = p.now ?? Date.now();
  const head = p.bare ? null : (
    <div class="wg-hd">
      <span class="wg-chip">{p.icon && <span class="wg-chip-ic">{p.icon}</span>}<span class="wg-chip-t">{p.title}</span>{p.chipExtra}</span>
    </div>
  );
  const { style: extraStyle, class: extraClass, ...attrs } = (p.attrs ?? {}) as Record<string, unknown>;
  return (
    <div
      {...attrs}
      class={`wg${theme.class ? ` ${theme.class}` : ""}${p.class ? ` ${p.class}` : ""}${extraClass ? ` ${extraClass as string}` : ""}`}
      data-wpreset={theme["data-wpreset"]} data-wmode={theme["data-wmode"]} data-wtint={theme["data-wtint"]}
      data-wsize={p.size} data-wkind={d?.kind} data-split={split ? "1" : undefined} data-wlay={split ? layoutFor(p.size) : undefined} data-bare={p.bare ? "1" : undefined}
      aria-label={p.label}
      style={{ ...theme.style, ...((extraStyle as Record<string, string>) ?? {}) }}
    >
      {split && d ? (
        <>
          <div class="wg-glass">{head}<WidgetSummary data={d} size={p.size} now={now} live={!!p.act} /></div>
          <div class="wg-solid"><WidgetDetail data={d} size={p.size} act={p.act} slots={p.slots} rows={p.rows} now={now} />{p.footer}</div>
        </>
      ) : (
        <div class="wg-one">
          {head}
          <div class="wg-body">{p.body !== undefined ? p.body : d ? <WidgetBody data={d} size={p.size} act={p.act} slots={p.slots} rows={p.rows} now={now} /> : null}</div>
          {p.footer}
        </div>
      )}
      {p.tools && <div class="wg-tools">{p.tools}</div>}
    </div>
  );
}
