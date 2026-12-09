// Shared page chrome: states from X1 (loading, error, empty), icons, copy, confirm.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, Dialog, ErrorCard, ErrorNote, Icon, Skeleton, Tile, textPx } from "@mini/kit";
import { api } from "../../api/client";
import { labKind, labPremended } from "../../state/labSignals";
import { humanError } from "./errors";
import { failureNote, reconnectDelay, type StagedFix } from "./fixPlanners";
import { fixAction, kindFailure, plainEnough } from "./kindFailures";
import { fallbackIcon, iconSource, svgDataUrl } from "./svg";

/** Root of a page: fills the pane, positions sheets. */
export function Page({ children }: { children?: ComponentChildren }) {
  return <div style={{ position: "relative", height: "100%", minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden", background: "var(--ground)" }}>{children}</div>;
}

/** Scrolling content column. */
export function Body({ children, max = 1120, pad = "22px 28px 32px", gap = 18 }: { children?: ComponentChildren; max?: number; pad?: string; gap?: number }) {
  return (
    <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
      <div style={{ maxWidth: max, margin: "0 auto", padding: pad, display: "flex", flexDirection: "column", gap }}>{children}</div>
    </div>
  );
}

export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", padding: "var(--sp-15) 0" }}>
      <Skeleton width={120} height={12} />
      {Array.from({ length: rows }, (_, i) => <Skeleton width={i % 2 ? "82%" : "96%"} height={10} />)}
      <Skeleton height={64} radius={10} />
    </div>
  );
}

/** Where a staged fix stands: staged (Fix it), running, applied (Undo), or undoing. */
export type FixPhase = "staged" | "applying" | "applied" | "undoing";

/** A staged fix with its state, from `useStagedFix`, for ErrorState's `fix`. */
export interface HeldFix {
  fix: StagedFix;
  /** What went wrong, as it was when the fix was staged (kept while the fix runs and after, when the error itself is gone). */
  message: string;
  phase: FixPhase;
  /** Why the last apply or undo did not work, in plain words. */
  error?: string;
  apply: () => void;
  undo: () => void;
}

/** Holds a planner's staged fix (Pre-mended, fixPlanners.ts) and runs it. While it runs and after it ran, the card keeps the
 *  fix it applied even though the error, and so the plan, are gone, so Undo stays within the card; after Undo the newest
 *  plan shows again (or none, if nothing is wrong any more). Pass undefined when the lab is off. */
export function useStagedFix(plan: StagedFix | undefined, message: string | undefined): HeldFix | undefined {
  const [s, setS] = useState<{ phase: FixPhase; fix?: StagedFix; message?: string; error?: string; for?: string }>({ phase: "staged" });
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const set = (v: typeof s) => { if (live.current) setS(v); };
  const fix = s.phase === "staged" ? plan : s.fix;
  const said = (s.phase === "staged" ? message : s.message) ?? "";
  if (!fix) return undefined;
  return {
    fix,
    message: said,
    phase: s.phase,
    error: s.for === fix.id ? s.error : undefined,
    apply: () => {
      if (s.phase !== "staged") return;
      set({ phase: "applying", fix, message: said });
      fix.apply().then(() => set({ phase: "applied", fix, message: said }), (e) => set({ phase: "staged", error: humanError(e), for: fix.id }));
    },
    undo: () => {
      if (s.phase !== "applied") return;
      set({ phase: "undoing", fix, message: said });
      fix.undo().then(() => set({ phase: "staged" }), (e) => set({ phase: "applied", fix, message: said, error: humanError(e), for: fix.id }));
    },
  };
}

/** Runs `retry` again by itself while it is given: after `delay(attempt)` (by default `reconnectDelay`: 2 s, doubling to 30 s)
 *  each time the last try settled, and (with `onOnline`) at once when the browser comes back online. `now` tries at once and
 *  starts the waits over. `nextAt` is when the next try is due (for a countdown), undefined while one runs. Stops when
 *  `retry` is taken away or the card goes (a retry that worked removes the card). */
function useRetryUntilBack(retry: (() => unknown) | undefined, o: { delay?: (attempt: number) => number; onOnline?: boolean; key?: string } = {}): { busy: boolean; now: () => void; nextAt?: number } {
  const [busy, setBusy] = useState(false);
  const [nextAt, setNextAt] = useState<number | undefined>(undefined);
  const latest = useRef(retry);
  latest.current = retry;
  const delayRef = useRef(o.delay ?? reconnectDelay);
  delayRef.current = o.delay ?? reconnectDelay;
  const tryNow = useRef<(() => void) | undefined>(undefined);
  const on = !!retry;
  const onOnline = o.onOnline !== false;
  useEffect(() => {
    if (!on) return undefined;
    let live = true, running = false, attempt = 0, waiting = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setBusy(false); // a try the last run started may still settle, after this one took over
    const schedule = () => {
      clearTimeout(timer);
      const ms = delayRef.current(attempt++);
      setNextAt(Date.now() + ms);
      timer = setTimeout(run, ms);
    };
    function run() {
      if (!live || running || !latest.current) return;
      // No reloads while the window is hidden: the try waits until it is shown again.
      if (typeof document !== "undefined" && document.visibilityState === "hidden") { waiting = true; return; }
      clearTimeout(timer);
      running = true;
      setBusy(true);
      setNextAt(undefined);
      let out: unknown;
      try { out = latest.current(); } catch { /* a throwing retry is one more failed try */ }
      void Promise.resolve(out).catch(() => {}).then(() => {
        running = false;
        if (!live) return;
        setBusy(false);
        schedule();
      });
    }
    const again = () => { attempt = 0; run(); };
    tryNow.current = again;
    const shown = () => { if (waiting && document.visibilityState !== "hidden") { waiting = false; run(); } };
    if (onOnline) window.addEventListener("online", again);
    document.addEventListener("visibilitychange", shown);
    schedule();
    return () => { live = false; clearTimeout(timer); if (onOnline) window.removeEventListener("online", again); document.removeEventListener("visibilitychange", shown); tryNow.current = undefined; };
  }, [on, onOnline, o.key]);
  return { busy: on && busy, now: () => tryNow.current?.(), nextAt: on ? nextAt : undefined };
}

/** Seconds left until `at`, ticking once a second while `at` is set (at least 1 while it has not come). */
function useSecondsLeft(at: number | undefined): number | undefined {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (at === undefined) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [at]);
  return at === undefined ? undefined : Math.max(1, Math.ceil((at - now) / 1000));
}

/** X1 "Page failed to load": icon tile, what happened, one sentence of why, one primary action.
 *  With the Pre-mended lab on (labs.premended), the kit's three-part ErrorCard instead: What happened (`error`), What is safe
 *  (`safe`, drawn only when the caller passes it, because only the caller knows it is true) and One thing to do (`todo`, or
 *  "Try again." when there is a retry), with Try again as its one action and `details` behind Details. Given `fix` (a
 *  planner's staged fix, from `useStagedFix`), ③ is the staged fix and its diff, the action is "Fix it", and once it ran the
 *  card says what changed and offers Undo. With no fix, a host or network it cannot reach or a full disk gets the words of
 *  `failureNote` where the caller gave none, and for the first the card tries `onRetry` again by itself until it works (so
 *  `onRetry` must be a reload of what failed to load, as it is for every caller). A portal that asked Mini to slow down (429,
 *  errors.ts `portalSlowDown`) gets a warning card that counts its wait down, tries once the wait is over, and offers
 *  "Try again now". With the lab off the markup is exactly
 *  the old state; `safe`, `todo`, `details` and `fix` are not drawn, and nothing is retried.
 *  With Kind failures on (labs.kind), the same card, and its words come from the shared catalogue (kindFailures.ts) read
 *  from `cause` (the error itself) or else from `error`: ① says what happened in plain words, the code and the system's
 *  words go behind Details, ② and ③ fill in where the caller gave none, and when trying again cannot help the one action is
 *  the fix Mini can make (reload the window, open the Settings row that decides). A staged fix still comes first. A portal
 *  429 is the catalogue's rate-limit kind, on the same warning card with the same countdown and "Try again now". */
export function ErrorState({ error, cause, onRetry, title = "Mini cannot load this", safe, todo, details, fix, autoRetry = true }: {
  error: string;
  /** The error itself, when the caller has it (`useLoad`'s `cause`), so Kind failures can read its code. */
  cause?: unknown;
  onRetry?: () => void;
  /** Let the card run `onRetry` by itself for a host it cannot reach or a portal 429 (the default). False where a retry is
   *  costly or remounts the card (an app frame's reload): the card then promises no try of its own, and Try again stays. */
  autoRetry?: boolean;
  title?: string;
  /** What this failure did not change or lose. Pass it only where that is true for the call site (a failed read changes nothing). */
  safe?: ComponentChildren;
  /** The one thing to do, as a sentence. Defaults to "Try again." when `onRetry` is given. */
  todo?: ComponentChildren;
  /** Technical words (a code, a log line) for the card's Details. */
  details?: ComponentChildren;
  /** Pre-mended: the staged fix, from `useStagedFix`. Only drawn with the lab on. */
  fix?: HeldFix;
}) {
  // Pre-mended: a host or network it cannot reach, or a full disk, gets true words from `failureNote` (no fix exists); for the
  // first, this card tries again by itself, which is what lets it say so. Only with the lab on.
  const kind = labKind.value;
  const note = (labPremended.value || kind) && !fix ? failureNote(error, { canRetry: !!onRetry && autoRetry }) : undefined;
  // A portal 429 (STA-18): the wait it asked for, then one try; a try turned away again says how long anew (`key`).
  const limit = note?.kind === "limit" ? note.waitMs : undefined;
  const auto = useRetryUntilBack(note?.retries ? onRetry : undefined, limit !== undefined ? { delay: () => limit, onOnline: false, key: error } : {});
  const left = useSecondsLeft(limit !== undefined ? auto.nextAt : undefined);
  const retryIn = limit !== undefined && note?.retries
    ? <span class="mini-retry-in" aria-live="off">{left !== undefined ? `Mini will try again in ${left} ${left === 1 ? "second" : "seconds"}.` : "Mini is trying again."}</span>
    : undefined;
  if (kind && !fix) {
    const f = kindFailure(cause ?? error, { canRetry: !!onRetry, autoRetry: !!note?.retries });
    const retry = onRetry && (note?.retries
      ? { label: auto.busy ? "Trying again…" : limit !== undefined ? "Try again now" : "Try again", icon: "refresh", onClick: auto.now, disabled: auto.busy }
      : { label: "Try again", icon: "refresh", onClick: onRetry });
    // Where trying again cannot help, the one action is the fix Mini can make (unless the caller said its own ③).
    const made = !f.retryHelps && !todo && f.fix && f.fix.id !== "retry" ? fixAction(f.fix) : undefined;
    const action = made ? { label: made.label, icon: f.fix?.id === "reload" ? "refresh" : "right", onClick: made.run } : retry;
    // A failure the catalogue does not know keeps the caller's words, when they are plain enough to lead.
    const happened = f.known || !plainEnough(error) ? f.happened : error;
    return (
      <div class="mini-error-state" style={{ display: "flex", justifyContent: "center", padding: "var(--sp-6) var(--sp-4)" }}>
        <div style={{ width: "100%", maxWidth: 520 }}>
          <ErrorCard
            title={title}
            tone={f.kind === "rule" || f.kind === "forbidden" || f.kind === "grant" || f.kind === "locked" ? "blocked" : f.kind === "rate" || limit !== undefined ? "warn" : "error"}
            happened={happened}
            safe={retryIn ? <>{safe ?? f.safe ?? note?.safe} {retryIn}</> : safe ? (note?.retries ? <>{safe} {note.also}</> : safe) : f.safe}
            todo={todo ?? f.todo ?? (onRetry ? "Try again." : undefined)}
            action={action}
            details={details ?? f.details}
            attrs={{ "data-kind": f.kind, ...(made ? { "data-kind-fix": f.fix!.id } : {}), ...(note ? { "data-failure": note.kind } : {}) }}
          />
        </div>
      </div>
    );
  }
  if (labPremended.value || kind) {
    const ran = fix && (fix.phase === "applied" || fix.phase === "undoing");
    const busy = fix && (fix.phase === "applying" || fix.phase === "undoing");
    const failed = fix?.error && <span class="mini-fix-failed"> It did not work: {fix.error}</span>;
    return (
      <div class="mini-error-state" style={{ display: "flex", justifyContent: "center", padding: "var(--sp-6) var(--sp-4)" }}>
        <div style={{ width: "100%", maxWidth: 520 }}>
          {fix ? (
            <ErrorCard
              title={ran ? "Fixed" : title}
              tone={ran ? "ok" : "error"}
              happened={error}
              safe={safe}
              staged={{ change: <>{ran ? fix.fix.done : fix.fix.summary}{failed}</>, diff: fix.fix.diff }}
              labels={ran ? { staged: "What changed" } : undefined}
              action={ran ? onRetry && { label: "Try again", icon: "refresh", onClick: onRetry } : { label: fix.phase === "applying" ? "Fixing…" : "Fix it", icon: "check", onClick: fix.apply, disabled: busy }}
              undo={ran ? { label: fix.phase === "undoing" ? "Undoing…" : "Undo", onClick: fix.undo, disabled: busy } : undefined}
              details={details}
              attrs={{ "data-fix": fix.fix.id, "data-fix-phase": fix.phase }}
            />
          ) : (
            <ErrorCard
              title={title}
              tone={limit !== undefined ? "warn" : "error"}
              happened={error}
              safe={retryIn
                ? <>{safe ?? note?.safe} {retryIn}</>
                : note?.retries && safe ? <>{safe} {note.also}</> : safe ?? note?.safe}
              todo={todo ?? note?.todo ?? (onRetry ? "Try again." : undefined)}
              action={onRetry && (note?.retries
                ? { label: auto.busy ? "Trying again…" : limit !== undefined ? "Try again now" : "Try again", icon: "refresh", onClick: auto.now, disabled: auto.busy }
                : { label: "Try again", icon: "refresh", onClick: onRetry })}
              details={details}
              attrs={note ? { "data-failure": note.kind } : undefined}
            />
          )}
        </div>
      </div>
    );
  }
  return (
    <div role="alert" style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: "var(--sp-25)", padding: 36 }}>
      <Tile icon="warn" size={40} color="var(--muted)" bg="var(--wash)" radius={12} />
      <div style={{ fontSize: "var(--fs-title)", fontWeight: "var(--fw-semibold)" }}>{title}</div>
      <div class="muted" style={{ fontSize: textPx(12.5), maxWidth: 380 }}>{error}</div>
      {onRetry && <Button icon="refresh" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

const iconCache = new Map<string, string | null>();
/** Resolve an icon URL to a safe data URL (fetched once, cached). `undefined` while loading, `null` when unusable. */
function useIconData(url: string | undefined): string | null | undefined {
  const [v, setV] = useState<string | null | undefined>(() => (url ? iconCache.get(url) : null));
  useEffect(() => {
    if (!url) { setV(null); return; }
    if (iconCache.has(url)) { setV(iconCache.get(url)); return; }
    let live = true;
    fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status))))).then((t) => svgDataUrl(t) ?? null).catch(() => null)
      .then((d) => { iconCache.set(url, d); if (live) setV(d); });
    return () => { live = false; };
  }, [url]);
  return v;
}

/** App glyph as a rich squircle tile. Package icons are validated as safe SVG data URLs (see svg.ts) and drawn via <img>. */
export function AppIcon({ icon, appId, name, category, size = 40 }: { icon?: string; appId?: string; name?: string; category?: string; size?: number }) {
  const inline = iconSource(icon);
  const remote = inline?.kind === "url" ? inline.url : !inline && appId ? api.iconUrl(appId) : undefined;
  const fetched = useIconData(remote);
  const src = inline?.kind === "data" ? inline.url : fetched ?? undefined;
  const radius = Math.round(size * 0.225);
  if (src) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        draggable={false}
        width={size}
        height={size}
        class="mini-app-icon"
        style={{ width: size, height: size, flex: "none", objectFit: "contain", display: "inline-block" } as JSX.CSSProperties}
      />
    );
  }
  return <Tile icon={fallbackIcon(name, category)} size={size} radius={radius} />;
}

export function CopyButton({ text, label = "Copy", onCopied }: { text: string; label?: string; onCopied?: () => void }) {
  const [done, setDone] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(t.current), []);
  return (
    <Button size="sm" icon={done ? "check" : "copy"} onClick={async () => {
      try { await navigator.clipboard.writeText(text); } catch { /* clipboard may be blocked; the text is still selectable */ }
      setDone(true); onCopied?.();
      clearTimeout(t.current);
      t.current = setTimeout(() => setDone(false), 1500);
    }}>{done ? "Copied" : label}</Button>
  );
}

/** Monospace block for commands and JSON. */
export function Code({ children, copy }: { children: string; copy?: boolean }) {
  return (
    <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start", background: "var(--field)", borderRadius: "var(--r-md)", boxShadow: "var(--pill-shadow)", padding: "var(--sp-2) var(--sp-25)" }}>
      <pre class="mono" style={{ margin: 0, flex: 1, minWidth: 0, fontSize: "var(--fs-sm)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{children}</pre>
      {copy && <CopyButton text={children} />}
    </div>
  );
}

export function Chips({ items }: { items: string[] }) {
  return <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-15)" }}>{items.map((s) => <Chip>{s}</Chip>)}</div>;
}

/** Caption row used above grouped lists. */
export function Cap({ children }: { children?: ComponentChildren }) {
  return <div class="cap" style={{ marginBottom: "var(--sp-05)" }}>{children}</div>;
}

export function ConfirmDialog(props: {
  title: string; sub?: string; children?: ComponentChildren; confirm: string; danger?: boolean; busy?: boolean; error?: string;
  onConfirm: () => void; onClose: () => void; width?: number; disabled?: boolean;
}) {
  return (
    <Dialog title={props.title} sub={props.sub} width={props.width ?? 460} onClose={props.onClose}
      footer={<>
        <Button onClick={props.onClose} disabled={props.busy}>Cancel</Button>
        <Button kind={props.danger ? "danger" : "primary"} onClick={props.onConfirm} disabled={props.busy || props.disabled}>{props.busy ? "Working..." : props.confirm}</Button>
      </>}>
      {props.children}
      <ErrorNote error={props.error} />
    </Dialog>
  );
}

/** Row used by lists of things with an icon, text and trailing controls. */
export function ListRow({ lead, title, sub, right, onClick, selected }: { lead?: ComponentChildren; title: ComponentChildren; sub?: ComponentChildren; right?: ComponentChildren; onClick?: () => void; selected?: boolean }) {
  const common = { style: { display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", borderRadius: 10, width: "100%", border: 0, textAlign: "left" as const, background: selected ? "var(--sel)" : "transparent" } };
  const body = (
    <>
      {lead}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: "var(--fs-body)", fontWeight: 550, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</div>
        {sub && <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</div>}
      </div>
      {right}
    </>
  );
  return onClick ? <button type="button" class="row" onClick={onClick} {...common} style={{ ...common.style, height: "auto" }}>{body}</button> : <div {...common}>{body}</div>;
}

export function BackLink({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} style={{ border: 0, background: "transparent", color: "var(--muted)", display: "inline-flex", alignItems: "center", gap: "var(--sp-1)", padding: 0, fontSize: textPx(12.5), alignSelf: "flex-start" }}><Icon name="left" size={13} />{label}</button>;
}
