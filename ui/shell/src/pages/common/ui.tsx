// Shared page chrome: states from X1 (loading, error, empty), icons, copy, confirm.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { BusyButton, Button, Chip, Dialog, ErrorCard, ErrorNote, ICON_STACK_MIN, Icon, IconStack, Skeleton, Tile, Waiting } from "@mini/kit";
import { api } from "../../api/client";
import { iconPack, packIcon, packLayers } from "../../state/iconPacks";
import { labKind, labPremended } from "../../state/labSignals";
import { humanError } from "./errors";
import { failureNote, horizonWords, reconnectDelay, UNDO_HORIZON_MS, type FixPart, type StagedFix, type TrialResult } from "./fixPlanners";
import { canKeep, dropKept, readKept, saveKept, type FixKeep } from "./fixKeep";
import { clock } from "./format";
import { fixAction, kindFailure, plainEnough } from "./kindFailures";
import { denialTarget, readDenial } from "./denial";
import { DenialCard } from "./DenialCard";
import { useKeepPlace } from "./keepPlace";
import { fallbackIcon, iconSource, isLineIcon, svgDataUrl } from "./svg";
import "./pages.css";
import "./techDetails.css";

/** Root of a page: fills the pane, positions sheets, and keeps the keyboard's place when the control that had it goes (keepPlace.ts). */
export function Page({ children, ownFocus }: { children?: ComponentChildren; /** The page moves focus itself on every change. */ ownFocus?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useKeepPlace(ref, !ownFocus);
  return <div ref={ref} style={{ position: "relative", height: "100%", minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden", background: "var(--ground)" }}>{children}</div>;
}

/** Scrolling content column. */
export function Body({ children, max = 1120, pad = "22px 28px 32px", gap = 18 }: { children?: ComponentChildren; max?: number; pad?: string; gap?: number }) {
  return (
    // Positioned, so what is placed out of the flow inside (the lines only a screen reader hears) scrolls with the page. Else it made the
    // page under this one taller than its pane, and a jump to a row near the end slid the whole page up, leaving an empty band.
    <div data-page-scroll="" style={{ position: "relative", flex: 1, minHeight: 0, overflow: "auto" }}>
      <div style={{ maxWidth: max, margin: "0 auto", padding: pad, display: "flex", flexDirection: "column", gap }}>{children}</div>
    </div>
  );
}

export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <Waiting role="status" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", padding: "var(--sp-15) 0" }}>
      <span class="sr-only">Loading…</span>
      <Skeleton width={120} height={12} />
      {Array.from({ length: rows }, (_, i) => <Skeleton width={i % 2 ? "82%" : "96%"} height={10} />)}
      <Skeleton height={64} radius={10} />
    </Waiting>
  );
}

/** Where a staged fix stands: staged (Fix it), running, applied (Undo), or undoing. */
export type FixPhase = "staged" | "applying" | "applied" | "undoing";

/** One change of a fix that changes several things, with its tick and, after a try on a copy, its result. */
export interface HeldPart extends FixPart {
  ticked: boolean;
  result?: { pass: boolean; note: string };
}

/** "Try it on a copy" for a fix with several changes: where the try stands for the ticks as they are now. */
export interface HeldTrial {
  /** none: not tried with these ticks; running; passed or failed: tried with exactly these ticks. */
  state: "none" | "running" | "passed" | "failed";
  /** The ticks changed after the last try, so it no longer counts. */
  stale: boolean;
  /** The try's own sentence (or why it could not run). */
  said?: string;
  run: () => void;
}

/** A staged fix with its state, from `useStagedFix`, for ErrorState's `fix`. */
export interface HeldFix {
  fix: StagedFix;
  /** What went wrong, as it was when the fix was staged (kept while the fix runs and after, when the error itself is gone). */
  message: string;
  phase: FixPhase;
  /** Why the last apply or undo did not work, in plain words. */
  error?: string;
  /** The changes, when the fix has several: every one with its tick while staged, then only the ones that ran. */
  parts?: HeldPart[];
  /** Tick or untick a change (only while staged). */
  toggle: (key: string, on: boolean) => void;
  /** Given for a fix with several changes and a way to try them: Fix it waits until the ticked changes work on a copy. */
  trial?: HeldTrial;
  /** Fix it may run: something is ticked and, where there is a trial, it passed with these very ticks. */
  canApply: boolean;
  /** What changed, in one sentence, for the changes that ran. */
  done: string;
  /** How long Undo stays after the fix ran, in milliseconds; 0 when it cannot be undone. */
  undoFor: number;
  /** The fix ran and Undo is no longer possible: its time passed (or it never had any). */
  undoGone: boolean;
  /** Undo is kept on this device past leaving the page (the card was given a keep and the fix can be kept). */
  keeps?: boolean;
  /** The fix ran earlier, before this page was opened, and this card was rebuilt from what was kept. */
  kept?: boolean;
  /** When Undo goes, once the fix ran. */
  until?: number;
  apply: () => void;
  undo: () => void;
}

type FixHold = { phase: FixPhase; fix?: StagedFix; message?: string; error?: string; for?: string; picked?: readonly string[]; until?: number; kept?: boolean };

/** The card a kept fix stands for (fixKeep.ts), rebuilt as applied with its Undo, or undefined. */
function fromKept(k: FixKeep | undefined): FixHold | undefined {
  if (!k) return undefined;
  const rec = readKept(k.source, k.scope);
  if (!rec) return undefined;
  const fix = k.revive(rec);
  if (!fix) { dropKept(k.source, k.scope, rec.id); return undefined; }
  return { phase: "applied", fix, message: rec.message, picked: rec.picked, until: rec.until, kept: true };
}

/** Holds a planner's staged fix (Pre-mended, fixPlanners.ts) and runs it. While it runs and after it ran, the card keeps the
 *  fix it applied even though the error, and so the plan, are gone, so Undo stays within the card for the fix's horizon
 *  (`undoFor`, 10 minutes by default), then goes; after Undo the newest plan shows again (or none, if nothing is wrong any
 *  more). A fix with several changes keeps a tick for each (all on at first) and applies only the ticked ones; with a
 *  `trial`, Fix it waits until "Try it on a copy" passed with exactly the ticks as they are. Fix it is always the person's
 *  press: nothing here applies anything by itself. Pass undefined when the lab is off.
 *  Given `keep` (fixKeep.ts `keepFix`), a fix that ran is kept on this device until its horizon, so leaving the page or
 *  reloading does not lose its Undo: the card comes back as "Fixed" with Undo until that time. It goes after Undo, once the
 *  time passes, or when the failure is back exactly as it was (the fix no longer holds). */
export function useStagedFix(plan: StagedFix | undefined, message: string | undefined, keep?: FixKeep): HeldFix | undefined {
  const keepRef = useRef(keep);
  keepRef.current = keep;
  const [s, setS] = useState<FixHold>(() => fromKept(keep) ?? { phase: "staged" });
  const [off, setOff] = useState<{ for: string; keys: readonly string[] }>();
  const [tr, setTr] = useState<{ for: string; sig: string; running: boolean; result?: TrialResult; failed?: string }>();
  const [, setTick] = useState(0);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const set = (v: typeof s) => { if (live.current) setS(v); };
  const setTrial = (v: typeof tr) => { if (live.current) setTr(v); };
  // Undo's horizon: draw again the moment it passes, so Undo goes and the card says so (and a kept Undo is forgotten).
  useEffect(() => {
    if (s.phase !== "applied" || s.until === undefined) return undefined;
    const id = s.fix?.id;
    const t = setTimeout(() => {
      const k = keepRef.current;
      if (k && id) dropKept(k.source, k.scope, id);
      if (live.current) setTick((n) => n + 1);
    }, Math.max(0, s.until - Date.now()));
    return () => clearTimeout(t);
  }, [s.phase, s.until]);
  // The page's context changed (or the lab came on): a kept fix from elsewhere goes and this context's own, if any, shows.
  const keyOf = keep ? `${keep.source}\n${keep.scope}` : "";
  const firstKey = useRef(keyOf);
  useEffect(() => {
    if (firstKey.current === keyOf) return;
    firstKey.current = keyOf;
    setS((cur) => (cur.phase === "staged" || cur.kept ? fromKept(keepRef.current) ?? { phase: "staged" } : cur));
  }, [keyOf]);
  // A kept fix whose failure is back exactly as it was no longer holds (it was undone or reverted elsewhere): the plan shows.
  const back = s.phase === "applied" && !!s.kept && !!plan && plan.id === s.fix?.id;
  useEffect(() => {
    if (!back) return;
    const k = keepRef.current;
    if (k && s.fix) dropKept(k.source, k.scope, s.fix.id);
    set({ phase: "staged" });
  }, [back]);
  const fix = s.phase === "staged" || back ? plan : s.fix;
  const said = (s.phase === "staged" || back ? message : s.message) ?? "";
  if (!fix) return undefined;
  const staged = s.phase === "staged" || back;
  const ran = !back && (s.phase === "applied" || s.phase === "undoing");
  const all = fix.parts && fix.parts.length > 1 ? fix.parts : undefined;
  const unticked = off?.for === fix.id ? off.keys : [];
  const picked = all ? all.filter((p) => !unticked.includes(p.key)).map((p) => p.key) : undefined;
  const sig = picked ? picked.join("\n") : "";
  const mine = tr?.for === fix.id ? tr : undefined;
  const same = mine?.sig === sig;
  const result = same && !mine?.running ? mine?.result : undefined;
  const trial: HeldTrial | undefined = all && fix.trial ? {
    state: mine?.running && same ? "running" : result ? (result.pass ? "passed" : "failed") : same && mine?.failed ? "failed" : "none",
    stale: !!mine && !same && !mine.running,
    said: result?.said ?? (same ? mine?.failed : undefined),
    run: () => {
      if (!staged || !picked?.length || (mine?.running && same) || !fix.trial) return;
      const id = fix.id, at = sig;
      setTrial({ for: id, sig: at, running: true });
      fix.trial(picked).then(
        (r) => setTrial({ for: id, sig: at, running: false, result: r }),
        (e) => setTrial({ for: id, sig: at, running: false, failed: `The copy could not be tried: ${humanError(e)}` }),
      );
    },
  } : undefined;
  const canApply = staged && (!picked || picked.length > 0) && (!trial || trial.state === "passed");
  const undoFor = Math.max(0, fix.undoFor ?? UNDO_HORIZON_MS);
  const keeps = !!keep && !!fix.keep && undoFor > 0 && (!!s.kept || canKeep());
  /** Keep the fix that just ran, so its Undo survives leaving the page. */
  const keepRan = (ranPicked: readonly string[] | undefined, until: number) => {
    const k = keepRef.current;
    if (!k || !fix.keep || undoFor <= 0) return;
    let data: unknown;
    try { data = fix.keep(ranPicked); } catch { return; }
    if (data === undefined) return;
    const ranParts = all?.filter((p) => !ranPicked || ranPicked.includes(p.key));
    saveKept({
      v: 1, id: fix.id, source: k.source, scope: k.scope, message: said, summary: fix.summary,
      done: ranPicked && fix.doneFor ? fix.doneFor(ranPicked) : fix.done,
      diff: ranParts ? ranParts.flatMap((p) => [`− ${p.label}: ${p.from}`, `+ ${p.label}: ${p.to}`]) : [...fix.diff],
      ...(ranParts ? { parts: ranParts.map((p) => ({ ...p })) } : {}),
      ...(ranPicked ? { picked: [...ranPicked] } : {}),
      until, undoFor, data,
    });
  };
  const ranPicked = ran ? s.picked : undefined;
  const parts: HeldPart[] | undefined = all && (ran
    ? all.filter((p) => !ranPicked || ranPicked.includes(p.key)).map((p) => ({ ...p, ticked: true }))
    : all.map((p) => {
      const r = result?.parts.find((x) => x.key === p.key);
      return { ...p, ticked: !unticked.includes(p.key), result: r && { pass: r.pass, note: r.note } };
    }));
  return {
    fix,
    message: said,
    phase: back ? "staged" : s.phase,
    error: s.for === fix.id ? s.error : undefined,
    parts,
    toggle: (key, on) => {
      if (!staged || !all) return;
      const keys = unticked.filter((k) => k !== key);
      setOff({ for: fix.id, keys: on ? keys : [...keys, key] });
    },
    trial,
    canApply,
    done: ranPicked && fix.doneFor ? fix.doneFor(ranPicked) : fix.done,
    undoFor,
    undoGone: ran && s.phase === "applied" && (undoFor === 0 || (s.until !== undefined && Date.now() >= s.until)),
    keeps,
    kept: ran && !!s.kept,
    until: ran ? s.until : undefined,
    apply: () => {
      if (!canApply) return;
      set({ phase: "applying", fix, message: said, picked });
      fix.apply(picked).then(
        () => {
          const until = Date.now() + undoFor;
          keepRan(picked, until);
          set({ phase: "applied", fix, message: said, picked, until });
        },
        (e) => set({ phase: "staged", error: humanError(e), for: fix.id }),
      );
    },
    undo: () => {
      if (!ran || s.phase !== "applied" || undoFor === 0 || (s.until !== undefined && Date.now() >= s.until)) return;
      const was = s;
      set({ ...was, phase: "undoing" });
      fix.undo(was.picked).then(
        () => {
          const k = keepRef.current;
          if (k) dropKept(k.source, k.scope, fix.id);
          set({ phase: "staged" }); setTrial(undefined);
        },
        (e) => set({ ...was, phase: "applied", error: humanError(e), for: fix.id }),
      );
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

/** The staged fix's changing line (ErrorCard's polite status): where a try on a copy stands, and how long Undo stays, or that
 *  it is gone. Plain words; nothing here is a promise the card does not keep. */
function fixStatus(f: HeldFix): ComponentChildren {
  const span = f.undoFor > 0 ? horizonWords(f.undoFor) : "";
  const away = f.keeps ? ", even if you leave this page" : "";
  if (f.phase === "applied" || f.phase === "undoing") {
    if (f.undoFor === 0) return <span class="mini-fix-horizon">This one cannot be undone.</span>;
    if (f.undoGone) return <span class="mini-fix-horizon">Undo is no longer available. It stays for {span} after a fix runs, and that time has passed.</span>;
    return f.kept && f.until !== undefined
      ? <span class="mini-fix-horizon">You ran this fix earlier. Mini kept its Undo on this device until {clock(f.until)}.</span>
      : <span class="mini-fix-horizon">Undo stays on this card for {span}{away}.</span>;
  }
  const horizon = <span class="mini-fix-horizon">{f.undoFor === 0 ? "Once it runs, it cannot be undone." : `Once it runs, Undo stays on this card for ${span}${away}.`}</span>;
  const none = f.parts && !f.parts.some((p) => p.ticked);
  const t = f.trial;
  const trial = none ? "Nothing is ticked, so there is nothing to fix."
    : !t ? undefined
    : t.state === "running" ? "Trying the ticked changes on a copy…"
    : t.state === "passed" ? `${t.said ?? ""} Fix it makes the ticked changes for real.`
    : t.state === "failed" ? `${t.said ?? ""} Fix it stays off. Untick what fails and try again, or leave it as it is.`
    : t.stale ? "You changed the ticks, so the last try no longer counts. Try it on a copy again."
    : "Fix it turns on once the ticked changes work on a copy.";
  return <>{trial && <span class="mini-fix-trial">{trial} </span>}{horizon}</>;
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
 *  "Try again now". A fix with several changes draws a tick by each (Fix it applies only the ticked ones) and, when its
 *  planner can try it, "Try it on a copy": Fix it stays off until the ticked changes passed on the copy, each with its own
 *  result. Every fix says how long Undo stays, and once that passes Undo goes with a plain line. With the lab off the old plain
 *  state: what happened, then `safe` and `todo` as lines and `details` behind Technical details when the caller gave them;
 *  `fix` is not drawn, and nothing is retried.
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
  // After a try on a copy, focus goes to what comes next: Fix it when the copy passed, the try again when it did not.
  const box = useRef<HTMLDivElement>(null);
  const tried = labPremended.value ? fix?.trial?.state : undefined;
  useEffect(() => {
    if (tried !== "passed" && tried !== "failed") return;
    const acts = box.current?.querySelector(".mini-fail-acts");
    const b = tried === "passed" ? acts?.querySelector<HTMLButtonElement>("button.primary") : acts?.querySelector<HTMLButtonElement>("button:not(.primary)");
    (b && !b.disabled ? b : undefined)?.focus();
  }, [tried]);
  const retryIn = limit !== undefined && note?.retries
    ? <span class="mini-retry-in" aria-live="off">{left !== undefined ? `Mini will try again in ${left} ${left === 1 ? "second" : "seconds"}.` : "Mini is trying again."}</span>
    : undefined;
  // Pre-mended, STA-07: an action a rule blocked, or a request declined or left to expire, names the rule (opening it in the
  // Trust ledger) or offers Ask again (the caller's own retry). Before Kind failures, whose words for these are generic.
  const denial = labPremended.value && !fix ? readDenial(cause ?? error) ?? (cause !== undefined ? readDenial(error) : undefined) : undefined;
  if (denial) {
    const open = fixAction({ id: "settings", label: "", section: "agent", row: "trust" });
    return (
      <div class="mini-error-state" style={{ display: "flex", justifyContent: "center", padding: "var(--sp-6) var(--sp-4)" }}>
        <div style={{ width: "100%", maxWidth: 520 }}>
          <DenialCard denial={denial} title={title} onRetry={onRetry}
            onOpen={open ? (line, to) => fixAction({ id: "settings", label: "", ...denialTarget({ line, to }) })?.run() : undefined} />
        </div>
      </div>
    );
  }
  if (kind && !fix) {
    const f = kindFailure(cause ?? error, { canRetry: !!onRetry, autoRetry: !!note?.retries });
    const retry = onRetry && (note?.retries
      ? { label: auto.busy ? "Trying again…" : limit !== undefined ? "Try again now" : "Try again", icon: "refresh", onClick: auto.now, disabled: auto.busy }
      : { label: "Try again", icon: "refresh", onClick: onRetry });
    // Where trying again cannot help, the one action is the fix Mini can make (unless the caller said its own ③).
    const made = !f.retryHelps && !todo && f.fix && f.fix.id !== "retry" ? fixAction(f.fix) : undefined;
    // A refusal Mini knows and has no fix for (no permission, something this Mini cannot do) gets no button at all:
    // Try again beside "ask whoever manages this Mini" would promise what cannot happen. Toasts already do the same.
    // Locked, declined and unusable input are different: there, trying again is right once the person has acted.
    const noFix = !made && !todo && (f.kind === "forbidden" || f.kind === "unsupported" || f.kind === "grant");
    const action = made ? { label: made.label, icon: f.fix?.id === "reload" ? "refresh" : "right", onClick: made.run } : noFix ? undefined : retry;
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
            todo={todo ?? f.todo ?? (onRetry && !noFix ? "Try again." : undefined)}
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
      <div class="mini-error-state" ref={box} style={{ display: "flex", justifyContent: "center", padding: "var(--sp-6) var(--sp-4)" }}>
        <div style={{ width: "100%", maxWidth: 520 }}>
          {fix ? (
            <ErrorCard
              title={ran ? "Fixed" : title}
              tone={ran ? "ok" : "error"}
              happened={error}
              safe={safe}
              staged={{
                change: <>{ran ? fix.done : fix.fix.summary}{failed}</>,
                diff: fix.parts ? fix.parts.map((p) => ({
                  text: `− ${p.label}: ${p.from}`, then: `+ ${p.label}: ${p.to}`, checked: p.ticked,
                  result: p.result && (p.result.pass ? "pass" as const : "fail" as const), note: p.result?.note,
                })) : fix.fix.diff,
                onToggleLine: fix.parts && !ran ? (i, on) => { const p = fix.parts?.[i]; if (p) fix.toggle(p.key, on); } : undefined,
                status: fixStatus(fix),
              }}
              labels={ran ? { staged: "What changed" } : fix.parts ? { diff: "Changes in this fix" } : undefined}
              action={ran ? onRetry && { label: "Try again", icon: "refresh", onClick: onRetry } : { label: fix.phase === "applying" ? "Fixing…" : "Fix it", icon: "check", onClick: fix.apply, disabled: busy || !fix.canApply }}
              secondary={fix.trial && !ran ? { label: fix.trial.state === "running" ? "Trying on a copy…" : "Try it on a copy", icon: "copy", onClick: fix.trial.run, disabled: busy || fix.trial.state === "running" || !fix.parts?.some((p) => p.ticked) } : undefined}
              undo={ran && !fix.undoGone ? { label: fix.phase === "undoing" ? "Undoing…" : "Undo", onClick: fix.undo, disabled: busy } : undefined}
              details={details}
              attrs={{ "data-fix": fix.fix.id, "data-fix-phase": fix.phase, "data-kept": fix.kept ? "true" : undefined, "data-trial": fix.trial?.state, "data-undo": ran ? (fix.undoGone ? "gone" : "open") : undefined }}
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
    <div role="alert" style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: "var(--sp-25)", padding: "var(--sp-8) var(--sp-6)" }}>
      <Tile icon="warn" size={40} color="var(--muted)" bg="var(--wash)" radius={12} />
      <div style={{ fontSize: "var(--fs-title)", fontWeight: "var(--fw-semibold)" }}>{title}</div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)", maxWidth: 380 }}>{error}</div>
      {safe && <div class="muted" style={{ fontSize: "var(--fs-sm)", maxWidth: 380 }}>{safe}</div>}
      {todo && <div style={{ fontSize: "var(--fs-sm)", maxWidth: 380 }}>{todo}</div>}
      {details && (
        <details class="muted tech-disc" style={{ fontSize: "var(--fs-sm)", maxWidth: 380, textAlign: "start" }}>
          <summary>Technical details</summary>
          <div class="mono" style={{ overflowWrap: "anywhere" }}>{details}</div>
        </details>
      )}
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

const NO_LAYERS: readonly string[] = [];
/** The pack's layers of an app's icon, back first; none until they arrive, and none for an icon the pack does not draw. */
function usePackLayers(appId: string | undefined, wanted: boolean): readonly string[] {
  const pack = iconPack.value;
  const [layers, setLayers] = useState(NO_LAYERS);
  useEffect(() => {
    setLayers(NO_LAYERS);
    if (!appId || !wanted) return;
    let live = true;
    void packLayers(appId, pack).then((found) => { if (live) setLayers(found); });
    return () => { live = false; };
  }, [appId, wanted, pack]);
  return layers;
}

/**
 * App glyph as a rich squircle tile. The icon pack in use comes first for an app it draws (state/iconPacks.ts): those
 * files are the shell's own, and at 28 px or more the icon parts its layers on hover and focus (the kit's IconStack).
 * Otherwise the package's icon, validated as a safe SVG data URL (see svg.ts) and drawn via <img>, in one piece.
 */
export function AppIcon({ icon, appId, packId = appId, name, category, size = 40 }: { icon?: string; appId?: string; /** The id of an app that is not installed: the icon pack may draw it, the host has no icon to give. */ packId?: string; name?: string; category?: string; size?: number }) {
  const packed = packId ? packIcon(packId) : undefined;
  const inline = packed ? undefined : iconSource(icon);
  const remote = packed ? undefined : inline?.kind === "url" ? inline.url : !inline && appId ? api.iconUrl(appId) : undefined;
  const fetched = useIconData(remote);
  const src = packed ?? (inline?.kind === "data" ? inline.url : fetched ?? undefined);
  const layers = usePackLayers(packId, !!packed && size >= ICON_STACK_MIN);
  const radius = Math.round(size * 0.225);
  if (packed && size >= ICON_STACK_MIN) return <IconStack flat={packed} layers={layers} size={size} />;
  if (src && !packed && isLineIcon(src)) {
    const mask = `url("${src}") center / contain no-repeat`;
    return <span aria-hidden="true" class="mini-app-icon" style={{ width: size, height: size, display: "inline-block", background: "currentColor", WebkitMask: mask, mask } as JSX.CSSProperties} />;
  }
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
        style={{ width: size, height: size, flex: "none", objectFit: "contain", display: "inline-block", "--mini-icon-size": `${size}px` } as JSX.CSSProperties}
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

/** Caption row used above grouped lists: a heading, so a screen reader can jump between the parts of a long sheet. */
export function Cap({ children }: { children?: ComponentChildren }) {
  return <h3 class="cap" style={{ margin: "0 0 var(--sp-05)" }}>{children}</h3>;
}

export function ConfirmDialog(props: {
  title: string; sub?: string; children?: ComponentChildren; confirm: string; danger?: boolean; busy?: boolean; error?: string;
  onConfirm: () => void; onClose: () => void; width?: number; disabled?: boolean;
  /** What the confirm button says once the work has run 3 s, naming the step ("Deleting…"). */
  busyLabel?: string;
}) {
  return (
    <Dialog title={props.title} sub={props.sub} width={props.width ?? 460} onClose={props.onClose}
      footer={<>
        <Button onClick={props.onClose} disabled={props.busy}>Cancel</Button>
        <BusyButton kind={props.danger ? "danger" : "primary"} onClick={props.onConfirm} busy={!!props.busy} disabled={props.disabled} busyLabel={props.busyLabel ?? "Working…"}>{props.confirm}</BusyButton>
      </>}>
      {props.children}
      <ErrorNote error={props.error} />
    </Dialog>
  );
}

/** Row used by lists of things with an icon, text and trailing controls. */
export function ListRow({ lead, title, sub, right, onClick, selected }: { lead?: ComponentChildren; title: ComponentChildren; sub?: ComponentChildren; right?: ComponentChildren; onClick?: () => void; selected?: boolean }) {
  const common = { class: "pg-row", "data-selected": selected ? "true" : undefined, style: { background: selected ? "var(--sel)" : "transparent" } };
  const body = (
    <>
      {lead}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-medium)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</div>
        {sub && <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</div>}
      </div>
      {right}
    </>
  );
  return onClick ? <button type="button" onClick={onClick} {...common} aria-current={selected ? "true" : undefined} class="row pg-row" style={{ ...common.style, height: "auto" }}>{body}</button> : <div {...common}>{body}</div>;
}

export function BackLink({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} class="pg-back" style={{ border: 0, background: "transparent", display: "inline-flex", alignItems: "center", gap: "var(--sp-1)", padding: 0, minHeight: "var(--hit-sm)", fontSize: "var(--fs-sm)", alignSelf: "flex-start" }}><Icon name="left" size={13} />{label}</button>;
}
