// Shared UI plumbing on top of @mini/kit: async data, toasts, confirm dialogs, small widgets.
import { Fragment, type ComponentChildren, type RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Badge, Button, Dialog, Empty, ErrorNote, Icon, IconButton, MenuItem, MenuSep, PageHead as KitPageHead, Pill, Popover, Skeleton, Toast, inShell, Waiting } from "@mini/kit";
import { mini } from "@mini/sdk";
import { type PortalError, plainText, toPortalError } from "./host";
import type { LiveScope } from "./live";
import { avatarLook, initialsOf } from "./avatar";
import { missingRouteToast, premendedOn, usePremended } from "./premended";
import { PremendedError } from "./premendedCard";
import { pageRead } from "./keptReads";
import { withFreshPortalReads } from "./portal";
import { caughtUp, olderAnswers } from "./olderAnswers";
import { Count, answered } from "./moves";
import { useSaidOver } from "./reach";
import { SlashHint, usePageSearch } from "./pageSearch";

// ---------------------------------------------------------------- toasts

interface ToastUndo { label: string; run: () => unknown }
interface ToastItem { id: number; text: string; icon: string; undo?: ToastUndo; said?: string }
let toasts: ToastItem[] = [];
let toastSeq = 0;
const toastSubs = new Set<() => void>();
const emitToasts = () => toastSubs.forEach((f) => { f(); });

/** `undo` puts a way back on the toast (instead of Dismiss) and keeps it up for 12 seconds so it can be reached. `said` is only read out: what the page shows by itself, like which field is wrong. */
export function toast(text: string, kind: "ok" | "error" = "ok", undo?: ToastUndo, said?: string) {
  const id = ++toastSeq;
  const next: ToastItem = { id, text: kind === "error" ? plainText(text) : text, icon: kind === "ok" ? "check" : "warn", undo, said };
  // Saying the same thing again replaces the one showing instead of stacking a copy under it.
  toasts = [...toasts.filter((t) => t.undo || t.text !== next.text || t.icon !== next.icon).slice(-3), next];
  emitToasts();
  setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); emitToasts(); }, undo ? 12000 : kind === "ok" ? 4000 : 7000);
}

let said = "";
/** Reads one sentence out and shows nothing: for news the page already shows, like the field that kept a save back. Saying it again reads it again. */
export function say(text: string): void {
  said = said === text ? `${text}\u00a0` : text;
  emitToasts();
}

export function ToastHost() {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); toastSubs.add(f); return () => { toastSubs.delete(f); }; }, []);
  return (
    <div aria-live="polite" style={{ position: "fixed", left: 0, right: 0, bottom: 18, display: "flex", flexDirection: "column", alignItems: "center", gap: "var(--sp-2)", zIndex: 60, pointerEvents: "none" }}>
      <span class="sr-only">{said}</span>
      {toasts.map((t) => <div key={t.id} style={{ pointerEvents: "auto" }}><Toast text={t.said ? <>{t.text}<span class="sr-only"> {t.said}</span></> : t.text} icon={t.icon} action={t.undo ? t.undo.label : "Dismiss"} onAction={() => { toasts = toasts.filter((x) => x.id !== t.id); emitToasts(); if (t.undo) void t.undo.run(); }} /></div>)}
    </div>
  );
}

// ---------------------------------------------------------------- confirm

interface ConfirmReq { title: string; body?: ComponentChildren; confirmLabel: string; danger?: boolean; resolve: (ok: boolean) => void }
let confirmReq: ConfirmReq | null = null;
const confirmSubs = new Set<() => void>();

/** Ask before a destructive action. An aborted scope dismisses only its own confirmation. */
export function confirmDialog(o: { title: string; body?: ComponentChildren; confirmLabel?: string; danger?: boolean; signal?: AbortSignal }): Promise<boolean> {
  const signal = o.signal;
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const request: ConfirmReq = {
      title: o.title, body: o.body, confirmLabel: o.confirmLabel ?? "Confirm", danger: o.danger ?? true,
      resolve: (ok) => {
        signal?.removeEventListener("abort", dismiss);
        resolve(ok);
      },
    };
    const dismiss = () => {
      if (confirmReq !== request) return;
      confirmReq = null;
      request.resolve(false);
      confirmSubs.forEach((f) => { f(); });
    };
    confirmReq?.resolve(false);
    confirmReq = request;
    signal?.addEventListener("abort", dismiss, { once: true });
    confirmSubs.forEach((f) => { f(); });
  });
}

export function ConfirmHost() {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); confirmSubs.add(f); return () => { confirmSubs.delete(f); }; }, []);
  const r = confirmReq;
  if (!r) return null;
  const done = (ok: boolean) => { if (confirmReq !== r) return; confirmReq = null; r.resolve(ok); tick((n) => n + 1); };
  return (
    <Dialog title={r.title} width={440} onClose={() => done(false)}
      footer={<><Button onClick={() => done(false)}>Cancel</Button><Button kind={r.danger ? "danger" : "primary"} onClick={() => done(true)}>{r.confirmLabel}</Button></>}>
      <div class="muted" style={{ fontSize: "var(--fs-body)" }}>{r.body}</div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- data

export interface Resource<T> {
  data: T | undefined; error: PortalError | null; loading: boolean; reload: () => Promise<void>; set: (v: T) => void;
  /** When `data` was loaded or set (ms since epoch); kept while a reload fails, so a page can say how old it is. */
  loadedAt?: number;
}

/**
 * Whether a `mini:portal.invalidate` flush (its `detail`) should reload a resource that declared `live`. Without a
 * declaration every flush reloads it; `[]` means no flush does; otherwise only a flush naming one of its scopes. A flush
 * that names no scopes at all is treated as "everything changed".
 */
export function flushReloads(detail: unknown, live: readonly LiveScope[] | undefined): boolean {
  if (!live) return true;
  const scopes = (detail as { scopes?: unknown } | null | undefined)?.scopes;
  if (!Array.isArray(scopes)) return true;
  return live.some((s) => scopes.includes(s));
}

/**
 * Load data when `deps` change; keeps the previous value while reloading. `skip` pauses loading. `live` names the
 * scopes whose changes the data shows (see `flushReloads`); a resource on a screen that live refresh reaches should
 * declare it, so that a change to tasks does not refetch the catalog. `portalsWord`: never what was kept from before a lost
 * connection (keptReads.ts), for what is written on from here.
 */
export function useResource<T>(fn: () => Promise<T>, deps: unknown[], skip = false, live?: readonly LiveScope[], portalsWord = false): Resource<T> & { captureSet: () => (v: T) => void } {
  const [state, setState] = useState<{ data?: T; error: PortalError | null; loading: boolean; loadedAt?: number }>({ error: null, loading: !skip });
  const seq = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const liveRef = useRef(live);
  liveRef.current = live;
  const shown = useRef(false);
  shown.current = state.data !== undefined;
  const loadInternal = useCallback(async (forceFresh: boolean) => {
    const mine = ++seq.current;
    const ended = portalsWord || (forceFresh && shown.current) ? undefined : pageRead();
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const older = olderAnswers();
      const data = await (forceFresh ? withFreshPortalReads(() => fnRef.current()) : fnRef.current());
      if (mine === seq.current) setState({ data, error: null, loading: false, loadedAt: Date.now() });
      // What was held from minutes ago is on show at once; what the portal says now takes its place.
      if (!forceFresh && olderAnswers() !== older) void caughtUp().then(async () => {
        if (mine !== seq.current) return;
        const now = await fnRef.current();
        if (mine === seq.current) setState({ data: now, error: null, loading: false, loadedAt: Date.now() });
      }).catch(() => { /* what is on show stays, and its own Try again or the next change reads it */ });
    } catch (e) {
      if (mine === seq.current) setState((s) => ({ data: s.data, error: toPortalError(e), loading: false, loadedAt: s.loadedAt }));
    } finally { ended?.(); }
  }, []);
  const reload = useCallback(() => loadInternal(true), [loadInternal]);
  useEffect(() => {
    if (!skip) void loadInternal(false); else setState((s) => ({ ...s, loading: false }));
    const onPortalChange = (e: Event) => { if (!skip && flushReloads((e as CustomEvent).detail, liveRef.current)) void loadInternal(true); };
    window.addEventListener("mini:portal.invalidate", onPortalChange);
    return () => { window.removeEventListener("mini:portal.invalidate", onPortalChange); seq.current++; };
  }, [...deps, skip]);
  const set = (v: T) => setState({ data: v, error: null, loading: false, loadedAt: Date.now() });
  // Independently verified reads can replace loads that started before them, but not newer reloads.
  const captureSet = () => {
    const before = seq.current;
    return (v: T) => {
      if (before !== seq.current) return;
      seq.current++;
      set(v);
    };
  };
  return { data: state.data, error: state.error, loading: state.loading, loadedAt: state.loadedAt, reload, set, captureSet };
}

/** Standard loading, error and empty handling around a resource. */
export function Async<T>({ res, children, isEmpty, empty, rows = 4 }: { res: Resource<T>; children: (data: T) => ComponentChildren; isEmpty?: (d: T) => boolean; empty?: ComponentChildren; rows?: number }) {
  const older = useSaidOver(res.error);
  if (res.error && res.data === undefined) return <ErrorState error={res.error} onRetry={res.reload} read />;
  if (res.data === undefined) return <LoadingRows rows={rows} />;
  return (
    <>
      {res.error && !older && <div style={{ marginBottom: "var(--sp-25)" }}><ErrorState error={res.error} onRetry={res.reload} read loadedAt={res.loadedAt} /></div>}
      {isEmpty?.(res.data) && empty ? empty : children(res.data)}
    </>
  );
}

/** Keeps the height of what it held while the next thing loads, so a changed filter does not pull the page up and push it down again. */
export function Steady({ busy, children }: { busy: boolean; children?: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  const held = useRef(0);
  useLayoutEffect(() => { if (!busy) held.current = box.current?.offsetHeight ?? 0; });
  return <div ref={box} style={{ minWidth: 0, minHeight: busy && held.current > 0 ? held.current : undefined }}>{children}</div>;
}

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <Waiting role="status" aria-label="Loading" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)", padding: "var(--sp-15) var(--sp-05)" }}>
      {Array.from({ length: rows }, (_, i) => <div key={i} style={{ display: "flex", flexDirection: "column", gap: 7 }}><Skeleton width={`${62 - (i % 3) * 14}%`} height={11} /><Skeleton width={`${38 + (i % 2) * 12}%`} height={9} /></div>)}
    </Waiting>
  );
}

/**
 * A failed load. With Pre-mended on (the shell's word, premended.ts), a portal failure is the three-part card: what happened,
 * what is safe (`read`: a failed read changed nothing; `loadedAt`: the page still shows data from then), and the one thing
 * to do. A caller's own sentence (a string) keeps today's line either way. Offline, a read that did not get through is one
 * quiet line: the page says once, on top, what happened, and it is read again when the connection is back.
 */
export function ErrorState({ error, onRetry, read, loadedAt }: { error: PortalError | string; onRetry?: () => void; read?: boolean; loadedAt?: number }) {
  const mended = usePremended(), said = useSaidOver(typeof error === "string" ? null : error);
  if (said && read) return <p class="muted pt-away">Not available without a connection.</p>;
  if (mended && typeof error !== "string") return <PremendedError error={error} onRetry={onRetry ? () => onRetry() : undefined} read={read} loadedAt={loadedAt} />;
  const e = typeof error === "string" ? { message: error, code: "" } : error;
  return <Failed error={plainText(e.message)}>{onRetry && <Button size="sm" onClick={() => onRetry()}>Try again</Button>}</Failed>;
}

/** What went wrong, in the kit's error look, with the button that tries again beside it, or under it when there is no room. */
export function Failed({ error, children }: { error: string | null | undefined; children?: ComponentChildren }) {
  return error ? <div class="pt-failed"><ErrorNote error={error} />{children}</div> : null;
}

export const EmptyState = Empty;

/** Run a mutation: shows the result and refreshes unless its UI scope ended. Returns true on success. */
export async function run<T>(what: { doing?: string; done: string | ((r: T) => string); undo?: ToastUndo; signal?: AbortSignal; /** Words a refusal for this action in place of the portal's generic text; nothing said leaves that. */ fail?: (e: unknown) => string | undefined }, fn: () => Promise<T>, after?: () => unknown): Promise<boolean> {
  try {
    const r = await fn();
    if (what.signal?.aborted) return true;
    toast(typeof what.done === "function" ? what.done(r) : what.done, "ok", what.undo);
    answered();
    try { await after?.(); } catch { /* the refresh failing is shown by its own resource */ }
    return true;
  } catch (e) {
    if (what.signal?.aborted) return false;
    // Pre-mended (STA-06): a route this portal does not have says so, instead of the portal's bare "No such endpoint.".
    const pe = toPortalError(e);
    toast(what.fail?.(e) ?? ((premendedOn() && missingRouteToast(pe)) || pe.message), "error");
    return false;
  }
}

/** The words of a refused save, for `toast`'s `said`: the first problem whole, then the names of the others. */
export function problemsSaid(problems: readonly (readonly [name: string, problem: string])[]): string {
  const [first, ...rest] = problems;
  if (!first) return "";
  return `${first[0]}: ${first[1]}${rest.length ? ` Also ${rest.map(([name]) => name).join(", ")}.` : ""}`;
}

const SAID_WITH = '[role="group"], [role="radiogroup"], fieldset, input, select, textarea, button';

/**
 * Has the first control in `ref` described by the words with these ids ("" for none), for a kit control that takes no
 * `describedBy` of its own (Toggle, Select). Checked after every render, since the control may have been replaced.
 */
export function useSaidWith(ref: RefObject<HTMLElement>, ids: string): void {
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(SAID_WITH);
    if (!el) return;
    if (ids) el.setAttribute("aria-describedby", ids);
    else el.removeAttribute("aria-describedby");
  });
}

/** `useSaidWith` around one control. It draws no box, so nothing moves. */
export function SaidWith({ ids, children }: { ids: string; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  useSaidWith(ref, ids);
  return <div ref={ref} style={{ display: "contents" }}>{children}</div>;
}

/** Re-render on an interval (countdowns). */
export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(Date.now());
  // A frame the shell has parked ticks nothing; becoming visible again re-renders at once, then resumes.
  useEffect(() => mini.activeInterval(() => setNow(Date.now()), ms, { resume: "always" }), [ms]);
  return now;
}

/** Disable a button while a handler runs. */
export function useBusy(): [boolean, <T>(fn: () => Promise<T>) => Promise<T | undefined>] {
  const [busy, setBusy] = useState(false);
  const wrap = useCallback(async <T,>(fn: () => Promise<T>) => { setBusy(true); try { return await fn(); } finally { setBusy(false); } }, []);
  return [busy, wrap];
}

// ---------------------------------------------------------------- small widgets

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* sandboxed frames may refuse; fall back below */ }
  if (typeof document === "undefined") return false;
  const previousFocus = document.activeElement;
  const ta = document.createElement("textarea");
  try {
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    return document.execCommand("copy");
  } catch { return false; }
  finally {
    const hadFocus = document.activeElement === ta;
    ta.remove();
    if (hadFocus && previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
  }
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const onClick = async () => {
    const ok = await copyText(text);
    toast(ok ? "Copied" : "Could not copy. Select the text and copy it by hand.", ok ? "ok" : "error");
  };
  return <Button size="sm" icon="copy" onClick={onClick}>{label}</Button>;
}

/** A person's initials on a colour whose text clears 4.5:1 (the kit's own avatar does not; see ./avatar). */
export function Avatar({ name, size = 24 }: { name: string; size?: number }) {
  const { bg, fg } = avatarLook(name);
  return <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: "var(--r-round)", background: bg, color: fg, fontSize: Math.round(size * 0.42), fontWeight: "var(--fw-semibold)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{initialsOf(name)}</span>;
}

export function Who({ name, sub, size = 24 }: { name: string; sub?: ComponentChildren; size?: number }) {
  return <span class="pt-who"><Avatar name={name} size={size} /><span class="pt-who-words"><span class="pt-who-name" title={name}>{name}</span>{sub && <span class="muted pt-who-sub">{sub}</span>}</span></span>;
}

const STATUS_PILL_MAP: Record<string, ["ok" | "warn" | "danger" | "progress" | "neutral", string]> = {
  active: ["ok", "Active"], approved: ["ok", "Approved"], allowed: ["ok", "Allowed"], pending: ["warn", "Pending"], offboarding: ["warn", "Offboarding"],
  rejected: ["danger", "Sent back"], blocked: ["danger", "Blocked"], denied: ["danger", "Denied"], revoked: ["danger", "Revoked"], removed: ["neutral", "Removed"],
  withdrawn: ["neutral", "Withdrawn"], expired: ["neutral", "Expired"], accepted: ["ok", "Accepted"], required: ["progress", "Required"], available: ["neutral", "Suggested"],
};

export function StatusPill({ status }: { status: string }) {
  const [kind, label] = STATUS_PILL_MAP[status] ?? ["neutral", status.charAt(0).toUpperCase() + status.slice(1)];
  return <Pill kind={kind} dot>{label}</Pill>;
}

export function RiskPill({ risk }: { risk: string }) {
  return <Pill kind={risk === "high" ? "danger" : risk === "medium" ? "warn" : "neutral"}>{risk.charAt(0).toUpperCase() + risk.slice(1)}</Pill>;
}

const NOTE_ICON = { neutral: undefined, info: "var(--info-ink)", warn: "var(--warn-ink)", err: "var(--danger-ink)", ok: "var(--ok-ink)" } as const;
const NOTE_TONE = { neutral: ["transparent", "var(--muted)"], info: ["var(--info-wash)", "var(--ink)"], warn: ["var(--warn-wash)", "var(--ink)"], err: ["var(--danger-wash)", "var(--ink)"], ok: ["var(--ok-wash)", "var(--ink)"] } as const;

/** A note. `tone` picks the vision's `.nt` wash: info (accent), warn, err or ok. Neutral has no tint: muted text and its
 *  icon, so only notes that need attention stand out; with no box to fill, it starts on the page's own left edge.
 *  `action` is its one button: beside the words, under them when there is no room. */
export function Note({ children, icon = "info", tone = "neutral", action }: { children?: ComponentChildren; icon?: string; tone?: keyof typeof NOTE_TONE; action?: ComponentChildren }) {
  const [bg, fg] = NOTE_TONE[tone];
  return <div role={tone === "warn" || tone === "err" ? "status" : undefined} style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start", padding: tone === "neutral" ? "var(--sp-05) 0" : "9px var(--sp-3)", borderRadius: "var(--r-lg)", background: bg, color: fg, fontSize: "var(--pt-fs-sm)" }}><span style={{ display: "flex", flex: "none", height: "1lh", alignItems: "center", color: NOTE_ICON[tone] }}><Icon name={icon} size={14} /></span><div class={action ? "pt-note-act" : undefined} style={{ flex: 1, minWidth: 0 }}>{action ? <><div>{children}</div>{action}</> : children}</div></div>;
}

/** One extra action behind a "More" menu. `danger` marks a destructive row, `check` a row that is on, and `sep` draws a
 *  separator before the row. */
export interface PageHeadMoreItem { label: string; icon?: string; onClick: () => void; danger?: boolean; check?: boolean; sep?: boolean }
type PageHeadProps = Parameters<typeof KitPageHead>[0] & {
  /** Less used actions. When given, one "More actions" button follows `right` and opens them as a menu, so a section keeps
   *  one primary and at most two secondary actions in view. */
  more?: PageHeadMoreItem[];
};

/** A "⋯" button and its menu of less used actions, anchored under the button (above it and from its left edge with `up`, for sheet footers).
 *  `label` names the button and the menu ("More for Design review" on a row). Renders nothing without items. */
export function MoreMenu({ items, label = "More actions", up }: { items: PageHeadMoreItem[]; label?: string; up?: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!items.length) return null;
  return (
    <>
      <IconButton icon="more" label={label} haspopup="menu" expanded={at !== null}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : up ? { x: r.left, y: r.top - 4 } : { x: r.right - 220, y: r.bottom + 4 }); }} />
      {at && (
        <Popover x={Math.max(8, at.x)} y={at.y} up={up} width={220} label={label} onClose={() => setAt(null)}>
          {items.map((m) => <Fragment key={m.label}>
            {m.sep && <MenuSep />}
            <MenuItem icon={m.icon} danger={m.danger} check={m.check} onClick={() => { setAt(null); m.onClick(); }}>{m.label}</MenuItem>
          </Fragment>)}
        </Popover>
      )}
    </>
  );
}

/** `right` plus the optional "More actions" menu after it. */
function headRight(right: ComponentChildren, more: PageHeadMoreItem[] | undefined): ComponentChildren {
  if (!more?.length) return right;
  return <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>{right}<MoreMenu items={more} /></div>;
}

/** A section's head. Standalone it is the kit's PageHead. In Mini's shell the header already shows the section (Shell
 *  sets it as the live title next to the Portal's name), so the visible title is dropped and the heading stays for
 *  screen readers; the summary line, the count and the actions stay on one compact row. */
export function PageHead(props: PageHeadProps) {
  const { more, ...kitProps } = props;
  const right = headRight(props.right, more);
  if (!inShell()) return <KitPageHead {...kitProps} right={right} />;
  const { title, sub, count } = props;
  if (count === undefined && !sub && !right) return <h1 class="sr-only">{title}</h1>;
  return (
    <div class="portal-head embedded">
      <h1 class="sr-only">{title}</h1>
      {count !== undefined && <Badge><Count n={count} /></Badge>}
      {sub && <div class="muted portal-head-sub">{sub}</div>}
      {right && <div class="portal-head-right">{right}</div>}
    </div>
  );
}

/** A section's page: padding shrinks in narrow panes (portal.css). */
export function Page({ children }: { children?: ComponentChildren }) {
  return <div class="portal-page">{children}</div>;
}

/** Width of an element, kept current with a rAF-coalesced ResizeObserver (0 until measured). */
export function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [w, setW] = useState(0);
  const obs = useRef<ResizeObserver | null>(null);
  const raf = useRef(0);
  const ref = useCallback((el: T | null) => {
    obs.current?.disconnect();
    obs.current = null;
    if (raf.current) { cancelAnimationFrame(raf.current); raf.current = 0; }
    if (!el) return;
    setW(Math.round(el.getBoundingClientRect().width));
    if (typeof ResizeObserver === "undefined") return;
    let pending = 0;
    obs.current = new ResizeObserver((entries) => {
      const e = entries[0];
      if (!e) return;
      pending = Math.round(e.contentRect.width);
      if (raf.current) return;
      raf.current = requestAnimationFrame(() => {
        raf.current = 0;
        setW(pending);
      });
    });
    obs.current.observe(el);
  }, []);
  useEffect(() => () => { obs.current?.disconnect(); if (raf.current) cancelAnimationFrame(raf.current); }, []);
  return [ref, w];
}

/** Save text as a file through a download link; false when the frame refuses (the caller can copy instead). */
export function downloadText(name: string, text: string, type = "text/csv;charset=utf-8"): boolean {
  try {
    const url = URL.createObjectURL(new Blob(["\ufeff", text], { type }));
    const a = document.createElement("a");
    a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  } catch { return false; }
}

/** Search box styled like the kit's inputs. */
/** A search field for a list. Esc clears it. */
/** A search field. `page` marks the open page's own search, where "/" goes; the field shows the key while it is empty. */
export function SearchBox({ value, onInput, placeholder = "Search", page = false }: { value: string; onInput: (v: string) => void; placeholder?: string; page?: boolean }) {
  const field = useRef<HTMLInputElement>(null);
  const slash = usePageSearch(field, page);
  return (
    <div class="portal-searchbox">
      <span style={{ position: "absolute", left: 9, top: 0, bottom: 0, display: "flex", alignItems: "center", color: "var(--muted)", pointerEvents: "none" }}><Icon name="search" size={16} /></span>
      <input ref={field} class="inp" type="search" aria-label={placeholder} placeholder={placeholder} value={value} onInput={(e) => onInput((e.target as HTMLInputElement).value)} style={{ paddingLeft: 30, paddingRight: slash && value === "" ? 34 : undefined }}
        // Esc empties a search that has words in it, and stays in the field; an empty search lets Esc through (a sheet closes).
        onKeyDown={(e) => { if (e.key === "Escape" && value !== "" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onInput(""); } }} />
      {slash && value === "" && <SlashHint what="search this page" within />}
    </div>
  );
}

/**
 * A choice that reads as words in a sentence ("In every workspace, next date first") and opens as an ordinary select. The
 * native control lies over its own words, so it is as wide as what is picked and not as wide as its longest option.
 * `words` says the options the way the sentence needs them; without it the option's label is used.
 */
export function QuietSelect<T extends string>({ label, value, options, words, set = false, onChange }: { label: string; value: T; options: readonly { value: T; label: string }[]; words?: (label: string, value: T) => string; /** Picked by the person, so it stands out from its plain start. */ set?: boolean; onChange: (v: T) => void }) {
  const now = options.find((o) => o.value === value)?.label ?? "";
  return (
    <span class={`portal-quiet${set ? " set" : ""}`}>
      <span aria-hidden="true">{words ? words(now, value) : now}</span><Icon name="down" size={12} />
      <select aria-label={label} value={value} onChange={(e) => onChange((e.target as HTMLSelectElement).value as T)}>
        {options.map((o) => <option key={o.value} value={o.value} selected={o.value === value}>{o.label}</option>)}
      </select>
    </span>
  );
}

/** Says how many a search or a filter left, once the typing has paused; nothing is shown. Mounted with no words in it, so that the first ones are heard. */
export function SaysFound({ text }: { text: string }) {
  const settled = useDebounced(text, 600);
  return <span class="sr-only" role="status">{settled}</span>;
}

export function useDebounced<T>(v: T, ms = 250): T {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}
