// "What it can touch": a map of Mini and this computer where the parts an app can reach are lit, sensitive ones amber.
// Every tile is also a sentence for screen readers (list semantics underneath), and the map is one Tab stop with the
// arrows moving between tiles (kit useRovingGrid). In the install review a lit tile switches that permission on or
// off; on an installed app's page a lit tile revokes it, and for a short while the tile it revoked says so, with an
// Undo when the host can put that very grant back (touchMap.ts revokeFromMap / undoMapRevoke). Round fifty-three, "tick it
// again": such a tile stays pressable for 10 minutes (TILE_UNDO_MS), and pressing it again puts back exactly what that press
// took, as its Undo does; the toast's Undo still lasts 10 seconds. Beside the map, "In plain
// words" says in one sentence what the app could do with each lit tile, lit together with the tile in focus; in a narrow
// pane or sheet the map takes its compact form (two columns of one-line tiles, the list under it). On an installed app's
// page, "Used versus allowed" sets what agents used in the last 30 days (activity log) against what the app holds: each
// lit tile says how often, tiles no agent used take a dashed line, and a summary says it in words. It only shows.
// Across your apps (Settings, Privacy and data): every installed app on one map; a lit tile names the apps that can reach
// it, and a press picks it so the page can list them (each with its own Revoke there). The map itself never acts.
// Round one hundred: on an installed app's map, an area taken back from any map says, while it stays out of reach, when it
// was taken back and whether the app heard it at once (touchTaken.ts), long after the toast is gone. It only shows.
// Round one hundred and three: across your apps too. A tile says which apps it was taken back from and when, and a tile no
// app reaches any more, which says so, can still be pressed to pick it, so the page can list what each app heard. It only shows.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Icon, useRovingGrid, SETTLE_SM, useSettle } from "@mini/kit";
import type { Grant } from "@mini/types";
import { useAction } from "./hooks";
import { OWN_FOCUS, focusIsLost } from "./keepPlace";
import {
  TOUCH_UNDO_MS, USE_WINDOW_DAYS, andList, inSentence, putBackText, lastUsedText, opsText, plainWords, revokeFromMap, switchedOff, tileName, tileStatus, touchAreas,
  holdersText, useStateOf, useSummary, useText,
  type AgentUse, type MapMode, type MapRevoke, type PlainLine, type RevokeApi, type TouchLine, type TouchTile, type UseState,
} from "./touchMap";
import { keepPutBack, putBack, putBacksFor } from "./touchPutBack";
import { noteTaken, takenFor, takenText } from "./touchTaken";
import { hereWords } from "./hereWords";
import { tellAccess, withTold } from "../../frame/touchTold";
import "./touchMap.css";

export interface CapabilityMapProps {
  lines: readonly TouchLine[];
  /** Review: lit and off tiles switch the permission (automatic ones excepted). */
  onToggle?: (id: string, on: boolean) => void;
  /** Installed: a lit tile revokes what the app holds. */
  onRevoke?: (id: string) => void;
  /** Installed: an off tile is something it asks for and may not use; a press asks the person to allow it. */
  onAllow?: (id: string) => void;
  busy?: boolean;
  title?: string;
  /** Installed: tiles revoked from the map a moment ago, each with its inline "Revoked · Undo" while the undo window lasts. */
  recent?: readonly RecentRevoke[];
  /**
   * Installed: what each area taken back from a map says while it stays out of reach, by capability (touchTaken.ts): when it
   * was taken back and whether the app heard it. Across your apps: which apps it was taken back from (`takenAcrossText`), on
   * a lit tile or a dim one; a dim tile with it can be picked. Only shows.
   */
  taken?: Readonly<Record<string, string>>;
  /** Installed: when an agent last used each capability (activity log); a lit tile with an entry says so. */
  lastUsed?: Readonly<Record<string, number>>;
  /**
   * Installed: agent use over the last 30 days (activity log) and when the app first held each capability (grants).
   * With it, each lit tile says how often an agent used it, tiles no agent used are marked, and a short summary under
   * the map says what agents used and what they didn't. It only shows: revoking stays a press on the tile.
   */
  use?: AgentUse;
  heldSince?: Readonly<Record<string, number>>;
  /** The app's name, for the "In plain words" list ("Terminal Buddy could open terminal sessions on this Mac."). */
  appName?: string;
  /**
   * The compact form: two columns of one-line tiles with the list under the map. The map also takes it by itself when
   * it is narrower than 460px (a split pane, a sheet); this forces it in a wider place.
   */
  compact?: boolean;
  /**
   * What the app can reach comes first, alone and in one row without the areas' headings: the parts out of its reach are one
   * line that names a few, with a button that lights the whole map. A review says over the row that a press switches one off. For the moment before installing, where a long list of what it cannot do hid what it can.
   * On an installed app's page too: there the tiles keep their own form, and everything the app asks for, was just revoked or
   * was taken back stays in sight, whatever it can reach now.
   */
  brief?: boolean;
  /** With `brief`: areas that stay in sight out of reach too, by capability (the ones a stopped widget sent the person here for). */
  keep?: readonly string[];
  /**
   * Across your apps: a press on a lit tile picks it (the page lists the apps that hold it) instead of revoking.
   * `holders` names the apps that can reach each lit tile; `picked` is the tile picked now.
   */
  onPick?: (id: string) => void;
  picked?: string;
  holders?: Readonly<Record<string, readonly string[]>>;
}

/**
 * A tile revoked a moment ago. `onUndo` absent: the host cannot put it back, and `note` says why. `until`: when its
 * put-back ends; until then a press on the tile itself puts it back ("tick it again").
 */
export interface RecentRevoke { id: string; onUndo?: () => void; undoing?: boolean; note?: string; until?: number }

let seq = 0;

/** "It can't reach anything else, such as files, Git, terminal and 16 more." */
export function awayText(names: readonly string[], reachesSome: boolean): string {
  const few = names.slice(0, 3).map(inSentence), more = names.length - few.length;
  return `It can't reach ${reachesSome ? "anything else" : "anything outside itself"}, such as ${more > 0 ? `${few.join(", ")} and ${more} more` : andList(few)}.`;
}

/** Over a review's row: that a press switches a part off, and which ones it can't. Nothing when there is nothing to switch. */
export function switchHint(tiles: readonly Pick<TouchTile, "asked" | "autoGranted">[]): string | undefined {
  const asked = tiles.filter((t) => t.asked);
  if (!asked.some((t) => !t.autoGranted)) return undefined;
  return `Press one to switch it off or on.${asked.some((t) => t.autoGranted) ? " Those marked Automatic stay on." : ""}`;
}

export function CapabilityMap(props: CapabilityMapProps) {
  const all = touchAreas(props.lines);
  const [whole, setWhole] = useState(false);
  // Something this version stopped asking for is news, so it stays in sight with what the app can reach. So does what the person
  // just revoked (its Undo is on the tile) or took back (the tile says when, and whether the app heard).
  const inSight = (t: TouchTile) => t.state !== "dim" || t.dropped || Boolean(props.taken?.[t.id]) || Boolean(props.recent?.some((r) => r.id === t.id)) || Boolean(props.keep?.includes(t.id));
  const away = props.brief ? all.flatMap((a) => a.tiles).filter((t) => !inSight(t)) : [];
  const row = Boolean(props.brief) && !whole;
  // One row for the few that are lit: a heading over each single tile left more gaps than map.
  const areas = row ? [{ id: "reach", name: "", tiles: all.flatMap((a) => a.tiles).filter((t) => !away.includes(t)) }].filter((a) => a.tiles.length > 0) : all;
  const tiles = areas.flatMap((a) => a.tiles);
  const grid = useRovingGrid<HTMLDivElement>(tiles.length);
  // Everything it can't reach joins the map, or leaves it again: another map in the same place, so it settles as one.
  useSettle(grid.props.ref, whole, SETTLE_SM);
  const mode: MapMode = props.onPick ? "across" : props.onRevoke ? "installed" : "review";
  const [uid] = useState(() => `cmap${++seq}`);
  const anyLit = tiles.some((t) => t.state === "lit");
  const anyRevocable = mode === "installed" && tiles.some((t) => t.state === "lit" && !t.autoGranted);
  // Across your apps: an area no app reaches now that was taken back from one can still be picked, to list what each heard.
  const takenOf = (t: TouchTile): string | undefined =>
    mode === "across" || (mode === "installed" && t.state !== "lit") ? props.taken?.[t.id] : undefined;
  const anyTakenDim = mode === "across" && tiles.some((t) => t.state === "dim" && takenOf(t));
  const hint = props.brief && mode === "review" && props.onToggle ? switchHint(tiles) : undefined;
  const anyNew = tiles.some((t) => t.isNew && !t.wider);
  const anyWider = tiles.some((t) => t.wider);
  // Round sixty-one: on an installed app's page, the access its recent update added (library/trialTouch.ts).
  const sinceVersion = tiles.find((t) => t.since)?.since;
  const who = (id: string) => { const n = props.holders?.[id]; return n?.length ? holdersText(n) : undefined; };
  const says = plainWords(areas, mode, props.appName, mode === "across" ? who : undefined);
  const off = mode === "review" || props.onAllow ? switchedOff(areas) : [];
  // The tile and its line light together: the tile under the pointer, else the tile with focus; a line under the
  // pointer lights its tile. Focus never moves on its own; the list's only Tab stops are the "More" of a long reason.
  const [hover, setHover] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const current = hover ?? focused;
  const capOf = (e: Event): string | undefined => {
    const el = (e.target as Element | null)?.closest?.("[data-cap],[data-says]");
    return el?.getAttribute("data-cap") ?? el?.getAttribute("data-says") ?? undefined;
  };
  const use = mode === "installed" ? props.use : undefined;
  const since = props.heldSince ?? {};
  const usage = use ? useSummary(areas, use, since, props.appName) : undefined;
  let i = -1;
  return (
    <section class="cmap" aria-labelledby={`${uid}-h`} data-mode={mode} data-form={props.compact ? "compact" : undefined} data-row={row && mode !== "installed" ? "" : undefined} data-testid="capability-map">
      <div class="cmap-head">
        <span class="cmap-title" id={`${uid}-h`}>{props.title ?? "What it can touch"}</span>
        <span class="cmap-legend" aria-hidden="true">
          <span><i class="cmap-key" data-k="lit" />Can reach</span>
          <span><i class="cmap-key" data-k="amber" />Sensitive</span>
          {anyNew && <span><i class="cmap-key" data-k="new" />New</span>}
          {anyWider && <span><i class="cmap-key" data-k="wider" />Wider</span>}
          {sinceVersion && <span><i class="cmap-key" data-k="new" />{`Added in ${sinceVersion}`}</span>}
          {usage && usage.quiet.length > 0 && <span><i class="cmap-key" data-k="quiet" />{`No agent use in ${USE_WINDOW_DAYS} days`}</span>}
          {(!row || tiles.some((t) => t.state === "dim")) && <span><i class="cmap-key" data-k="dim" />Out of reach</span>}
        </span>
      </div>
      {hint && <p class="cmap-hint" data-testid="cmap-hint">{hint}</p>}
      <div class="cmap-body" onPointerOver={(e) => setHover(capOf(e))} onPointerLeave={() => setHover(undefined)}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: only follows which tile has the keyboard; every action is on the tiles */}
        <div class="cmap-mapcol"
          onFocusIn={(e) => {
            // Only for the keyboard: a sheet that opens with its first tile focused must not look as if someone pointed at it.
            const el = e.target as Element | null;
            setFocused(el?.matches?.(":focus-visible") ? el.closest("[data-cap]")?.getAttribute("data-cap") ?? undefined : undefined);
          }}
          onKeyUp={(e) => {
            // WebKit does not call focus moved by a script (the arrows here) focus-visible: the key that brought it says so.
            if (/^(Tab|Arrow|Home$|End$)/.test(e.key)) setFocused((e.target as Element | null)?.closest?.("[data-cap]")?.getAttribute("data-cap") ?? undefined);
          }}
          onFocusOut={(e) => { const to = e.relatedTarget as Node | null; if (!to || !e.currentTarget.contains(to)) setFocused(undefined); }}>
          <div class="cmap-areas" {...grid.props} {...OWN_FOCUS}>
            {areas.map((a) => (
              // biome-ignore lint/a11y/useSemanticElements: an area of the map, not a form; a fieldset brings a form's box and disabled semantics
              <div class="cmap-area" role="group" aria-labelledby={a.name ? `${uid}-${a.id}` : `${uid}-h`}>
                {a.name && <div class="cmap-area-h" id={`${uid}-${a.id}`}>{a.name}</div>}
                {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a ul styled list-style: none */}
                <ul class="cmap-tiles" role="list">
                  {a.tiles.map((t) => {
                    i++;
                    return <Tile key={t.id} t={t} mode={mode} current={current === t.id} tabIndex={grid.tabIndex(i)} busy={props.busy} onToggle={props.onToggle} onRevoke={props.onRevoke} onAllow={props.onAllow}
                      onPick={props.onPick} picked={props.picked === t.id} who={mode === "across" && t.state === "lit" ? who(t.id) : undefined}
                      recent={mode === "installed" ? props.recent?.find((r) => r.id === t.id) : undefined}
                      taken={takenOf(t)}
                      lastUsed={mode === "installed" && t.state === "lit" ? props.lastUsed?.[t.id] : undefined}
                      used={use && t.state === "lit" ? { state: useStateOf(t.id, use, since), text: useText(t.id, use, since), tip: opsText(use.byCap[t.id]) } : undefined} />;
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>
        {(says.length > 0 || off.length > 0) && <PlainWords uid={uid} says={says} off={off} installed={mode === "installed"} current={current} />}
      </div>
      {usage && usage.sentences.length > 0 && (
        <section class="cmap-use" aria-labelledby={`${uid}-use`} data-testid="cmap-use">
          <div class="cmap-says-h" id={`${uid}-use`}>Used versus allowed</div>
          {usage.sentences.map((t) => <p>{t}</p>)}
        </section>
      )}
      <div class="cmap-foot muted">
        {away.length > 0 && !whole ? awayText(away.map((t) => t.name), tiles.some((t) => t.state !== "dim")) : mode === "across"
          ? (anyLit ? "Nothing else is lit: no app can reach anything else. Press a lit area to see which apps can reach it." : "Nothing is lit: no app reaches anything outside itself.")
          : anyLit ? "Nothing else is lit: it cannot reach anything else." : "Nothing is lit: it reaches nothing outside itself."}
        {off.length > 0 && mode === "installed" && " Press an area marked Not allowed to allow it."}
        {anyRevocable && " Press a lit area that isn’t marked Automatic to revoke it."}
        {mode === "installed" && anyLit && !anyRevocable && " The lit areas are automatic and can’t be revoked here."}
        {anyTakenDim && " Press an area that was taken back to see what each app heard."}
        {mode === "installed" && props.recent?.some((r) => r.onUndo && !tiles.some((t) => t.id === r.id && t.state === "lit")) && " Press a revoked area again to put it back."}
        {away.length > 0 && <button type="button" class="cmap-more" aria-expanded={whole} onClick={() => setWhole(!whole)}>{whole ? "Show less" : "Show everything it can't reach"}</button>}
      </div>
    </section>
  );
}

function Tile({ t, mode, current, tabIndex, busy, onToggle, onRevoke, onAllow, onPick, picked, who, recent, taken, lastUsed, used }: {
  t: TouchTile; mode: MapMode; current: boolean; tabIndex: 0 | -1; busy?: boolean;
  onToggle?: (id: string, on: boolean) => void; onRevoke?: (id: string) => void; onAllow?: (id: string) => void;
  /** Across your apps: a press picks the tile; `who` names the apps that can reach it. */
  onPick?: (id: string) => void; picked?: boolean; who?: string;
  recent?: RecentRevoke; lastUsed?: number;
  /** Installed, an area out of reach: when it was taken back from a map and what the app did (touchTaken.ts). */
  taken?: string;
  /** Agent use of this lit tile in the window (Used versus allowed): replaces the plain "Last used" line. */
  used?: { state: UseState; text: string; tip: string };
}) {
  const status = tileStatus(t, mode);
  const undoRef = useRef<HTMLButtonElement>(null);
  const hasUndo = Boolean(recent?.onUndo);
  // The pressed tile turns from a button into a plain tile once the grant is gone, which drops focus on the page: the
  // inline Undo takes it, or the tile itself when there is no undo, so the keyboard stays where the person was.
  const plainRef = useRef<HTMLDivElement>(null), plainId = useId();
  const revoked = Boolean(recent) && t.state !== "lit";
  useEffect(() => {
    if ((hasUndo || revoked) && focusIsLost()) (undoRef.current ?? plainRef.current)?.focus();
  }, [hasUndo, revoked]);
  const after = recent && (
    <span class="cmap-undo" data-testid="cmap-undo">
      <span>Revoked</span>
      {recent.onUndo
        ? <>{" · "}<button ref={undoRef} type="button" class="cmap-undo-btn" aria-disabled={recent.undoing ? "true" : undefined}
            aria-label={`Undo: allow ${t.name} again`} onClick={() => { if (!recent.undoing) recent.onUndo?.(); }}>{recent.undoing ? "Undoing…" : "Undo"}</button></>
        : recent.note && <span class="muted">{` · ${recent.note}`}</span>}
    </span>
  );
  const body = (
    <>
      <span class="cmap-top">
        <Icon name={t.info.sensitive && t.state === "lit" ? "warn" : t.icon} size={14} />
        <span class="cmap-name">{t.name}</span>
        {t.isNew && <span class="cmap-tag" data-k={t.wider ? "wider" : "new"} aria-hidden="true">{t.wider ? "Wider" : "New"}</span>}
        {t.since && <span class="cmap-tag" data-k="new" aria-hidden="true">Added</span>}
      </span>
      {t.state !== "dim" && <span class="cmap-sentence">{hereWords(t.info.sentence)}</span>}
      {t.dropped && <span class="cmap-tags" aria-hidden="true"><span class="cmap-tag" data-k="dropped">No longer asks</span></span>}
      {who && <span class="cmap-last" data-testid="cmap-who">{who}</span>}
      {taken && <span class="cmap-last" data-testid="cmap-taken">{taken}</span>}
      {used ? <span class="cmap-last" data-testid="cmap-use-line">{used.text}</span>
        : lastUsed !== undefined && <span class="cmap-last" data-testid="cmap-last">{lastUsedText(lastUsed)}</span>}
      {(t.state === "off" || t.perUse || t.autoGranted) && (
        <span class="cmap-tags" aria-hidden="true">
          {t.state === "off" && <span class="cmap-tag">{mode === "installed" ? "Not allowed" : "Off"}</span>}
          {t.perUse && <span class="cmap-tag">Asks each time</span>}
          {t.autoGranted && <span class="cmap-tag">Automatic</span>}
        </span>
      )}
      <span class="sr-only">{t.state === "dim" ? ": " : ". "}{status}</span>
    </>
  );
  const attrs = {
    class: "cmap-tile",
    "data-state": t.state,
    "data-amber": t.amber ? "" : undefined,
    "data-new": t.isNew ? "" : undefined,
    "data-wider": t.wider ? "" : undefined,
    "data-since": t.since,
    "data-dropped": t.dropped ? "" : undefined,
    "data-cap": t.id,
    "data-current": current ? "" : undefined,
    "data-use": used?.state,
    "data-picked": picked ? "" : undefined,
    title: t.state === "dim" ? `${t.name}: out of reach${t.dropped ? ". This version no longer asks for it" : ""}` : [hereWords(t.info.sentence), t.actions?.join(", ") ?? "", t.reason ? `Why: ${t.reason}` : "", used?.tip ?? ""].filter(Boolean).join(". "),
  };
  const toggles = mode === "review" && onToggle && t.asked && !t.autoGranted;
  const revokes = mode === "installed" && onRevoke && t.state === "lit" && !t.autoGranted;
  const allows = mode === "installed" && onAllow && t.state === "off";
  // "Tick it again": a tile revoked from the map that can still come back is a button whose press is its Undo.
  const putsBack = mode === "installed" && t.state !== "lit" && recent?.onUndo;
  if (putsBack && recent) {
    const says = putBackText(recent.until);
    return (
      <li class="cmap-cell" data-grid-cell>
        <button type="button" {...attrs} data-revoked="" data-grid-focus tabIndex={tabIndex} aria-disabled={busy || recent.undoing ? "true" : undefined}
          title={`${t.name}: ${says}`} onClick={() => { if (!busy && !recent.undoing) recent.onUndo?.(); }}>
          <span class="cmap-top">
            <Icon name={t.icon} size={14} />
            <span class="cmap-name">{t.name}</span>
            <span class="cmap-tag" data-k="revoked" aria-hidden="true">{recent.undoing ? "Putting back…" : "Revoked"}</span>
          </span>
          <span class="cmap-sentence">{hereWords(t.info.sentence)}</span>
          {taken && <span class="cmap-last" data-testid="cmap-taken">{taken}</span>}
          <span class="sr-only">. {says}</span>
        </button>
        {after}
      </li>
    );
  }
  const picks = mode === "across" && onPick && (t.state === "lit" || (t.state === "dim" && taken));
  if (picks) {
    // A dim tile picked only for what was taken back says so to a screen reader; a lit one's status already says what a press does.
    const why = t.state === "dim" ? <span class="sr-only"> Press to see what each app heard.</span> : null;
    return (
      <li class="cmap-cell" data-grid-cell>
        <button type="button" {...attrs} data-taken={t.state === "dim" ? "" : undefined} data-grid-focus tabIndex={tabIndex} aria-pressed={Boolean(picked)} onClick={() => onPick?.(t.id)}>{body}{why}</button>
      </li>
    );
  }
  if (toggles || revokes || allows) {
    return (
      <li class="cmap-cell" data-grid-cell>
        <button type="button" {...attrs} data-grid-focus tabIndex={tabIndex} aria-disabled={busy ? "true" : undefined}
          aria-pressed={toggles ? t.state === "lit" : undefined}
          onClick={() => { if (busy) return; if (toggles) onToggle?.(t.id, t.state !== "lit"); else if (allows) onAllow(t.id); else onRevoke?.(t.id); }}>{body}</button>
        {after}
      </li>
    );
  }
  // The arrows stop here too, so it says what it is: a group, called by the words in it.
  // biome-ignore lint/a11y/useSemanticElements: a tile of plain words, not a fieldset of a form
  return <li class="cmap-cell" data-grid-cell><div ref={plainRef} {...attrs} id={plainId} role="group" aria-labelledby={plainId} data-grid-focus tabIndex={tabIndex}>{body}</div>{after}</li>;
}

/**
 * "In plain words" (screen 14): beside the map, or under it when there is no room, one sentence for each lit tile with
 * the app's own reason, and what was switched off in a review. The line for the tile in focus or under the pointer is
 * lit with it. A plain list: every action stays on the tiles.
 */
/** A reason longer than this is folded to two lines on an installed app's page. */
export const LONG_REASON = 140;

/**
 * An app's own reason on its page. A long one is two lines with "More", so the list of what the app can reach is read at a
 * glance; what it can reach and "Sensitive" are never part of the fold. A review, where the person decides, shows it whole.
 */
function Reason({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (text.length <= LONG_REASON) return <span class="cmap-says-why">Its reason: {text}</span>;
  return (
    <span class="cmap-says-why">
      <span class="cmap-says-reason" data-folded={open ? undefined : ""}>Its reason: {text}</span>
      <button type="button" class="cmap-says-more" aria-expanded={open} aria-label={open ? "Less of this reason" : "More of this reason"} onClick={() => setOpen(!open)}>{open ? "Less" : "More"}</button>
    </span>
  );
}

function PlainWords({ uid, says, off, installed, current }: { uid: string; says: readonly PlainLine[]; off: readonly string[]; installed?: boolean; current?: string }) {
  return (
    <section class="cmap-says" aria-labelledby={`${uid}-says`} data-testid="cmap-says">
      <div class="cmap-says-h" id={`${uid}-says`}>In plain words</div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a ul styled list-style: none */}
      <ul role="list">
        {says.map((l) => (
          <li key={l.id} data-says={l.id} data-current={current === l.id ? "" : undefined}>
            <span class="cmap-dot" data-amber={l.amber ? "" : undefined} data-new={l.isNew ? "" : undefined} aria-hidden="true" />
            <span class="cmap-says-text">
              <span>{hereWords(l.text)}</span>
              {l.reason && (installed ? <Reason text={l.reason} /> : <span class="cmap-says-why">Its reason: {l.reason}</span>)}
              {l.notes.length > 0 && <span class="cmap-says-notes">{l.notes.join(" · ")}</span>}
            </span>
          </li>
        ))}
        {off.length > 0 && (
          <li data-says-off="">
            <span class="cmap-dot" data-off="" aria-hidden="true" />
            <span class="cmap-says-text muted">{installed ? `Not allowed: ${andList(off)}.` : `Switched off: ${andList(off)}. It won't get ${off.length === 1 ? "this" : "these"}.`}</span>
          </li>
        )}
      </ul>
    </section>
  );
}

/** A yes from a review or a dev folder has no undo, but it can be given again at any time (AllowAccess.tsx). */
export const ALLOW_AGAIN = "You can allow it again on its page in the Library";

type MapGrant = Pick<Grant, "id" | "capability" | "decision" | "grantedBy">;
export type MapNotify = (text: string, o?: { action?: string; onAction?: () => void; icon?: string; ttl?: number }) => void;

/**
 * Press-to-revoke on an installed app's map, with its undo. A press revokes everything held for that capability; when
 * every grant it took is one the host keeps a tombstone for, a toast with Undo and the tile's inline "Revoked · Undo"
 * put back exactly those grants (never a new or wider one: the host re-inserts the stored grant). Otherwise the tile
 * says how to allow it again. `notify` is the shell's toast; `reload` refetches the app.
 * Round fifty-five: a revoke that can be put back is kept in the window's put-backs (touchPutBack.ts) for 10 minutes, keyed by
 * `appId`, so it is still there after leaving the page and coming back, and a revoke made on Settings' across-apps map shows
 * here as a revoked tile too. Every place shares one put-back per press.
 */
export function useMapRevoke(o: { api: RevokeApi; grants: readonly MapGrant[]; appId?: string; appName: string; notify: MapNotify; reload: () => void; /** How a revoke with no undo is given back, said where the map is not on the app's own page. */ again?: string }) {
  const act = useAction();
  // Only a revoke with no undo stays here, for its note's 10 seconds; one Mini can put back lives in the window's put-backs.
  const [notes, setNotes] = useState<Record<string, { r: MapRevoke; note: string }>>({});
  const timers = useRef(new Map<string, { r: MapRevoke; t: ReturnType<typeof setTimeout> }>());
  const live = useRef(o);
  live.current = o;
  const key = o.appId ?? o.appName;
  useEffect(() => () => { for (const x of timers.current.values()) clearTimeout(x.t); }, []);
  /** Take a note off its tile, if it still belongs to this press (a newer press on the same tile keeps its own). */
  const dropNote = (id: string, r?: MapRevoke) => {
    setNotes((cur) => {
      if (!cur[id] || (r && cur[id]?.r !== r)) return cur;
      const { [id]: _gone, ...rest } = cur;
      return rest;
    });
    const x = timers.current.get(id);
    if (x && (!r || x.r === r)) { clearTimeout(x.t); timers.current.delete(id); }
  };
  const undo = async (r: MapRevoke) => {
    const { api, appName, appId, notify, reload, grants } = live.current;
    act.setError(undefined);
    const out = await putBack(api, { appName, r }, grants);
    if (!out) return;
    if ("said" in out) {
      // Round sixty-nine: the app's open views hear that it can reach the area again (frame/touchTold.ts).
      const tell = out.back ? tellAccess(appId, [], [out.back]) : undefined;
      notify(withTold(out.said, appName, tell ? await tell : false));
    } else act.setError(out.error);
    reload();
  };
  const revoke = async (id: string) => {
    const { api, grants, appName, appId, notify, reload } = live.current;
    const r = await act.run(() => revokeFromMap(api, grants, id));
    if (!r) return;
    // Round sixty-nine: the app's open views are told at once that it lost the area (frame/touchTold.ts); the toast, once
    // they answered, says so. The tile and its put-back do not wait for them.
    const tell = tellAccess(appId, [id]);
    // Round one hundred: the tile keeps a record of when it was taken back and whether the app heard it (touchTaken.ts).
    noteTaken({ appId: key, appName, r }, tell);
    const lost = `${appName} can no longer reach ${tileName(id)}`;
    dropNote(id);
    if (r.undoable) {
      // A revoke Mini can put back stays on its tile for 10 minutes ("tick it again"), here and on Settings' map.
      keepPutBack({ appId: key, appName, r });
      notify(withTold(lost, appName, tell ? await tell : false), { action: "Undo", onAction: () => { void undo(r); }, ttl: TOUCH_UNDO_MS });
    } else {
      const note = live.current.again ?? ALLOW_AGAIN;
      setNotes((cur) => ({ ...cur, [id]: { r, note } }));
      timers.current.set(id, { r, t: setTimeout(() => dropNote(id, r), TOUCH_UNDO_MS) });
      notify(withTold(`${lost}. ${r.ended ? `${r.ended}. ` : ""}${note}.`, appName, tell ? await tell : false));
    }
    reload();
  };
  // A tile held again by a newer yes no longer offers its put-back (putBacksFor leaves it out; its timer ends it).
  const kept: RecentRevoke[] = putBacksFor(key, o.grants)
    .map((p) => ({ id: p.cap, undoing: p.undoing, until: p.until, onUndo: () => { void undo(p.r); } }));
  const list: RecentRevoke[] = [...Object.entries(notes).filter(([id]) => !kept.some((k) => k.id === id)).map(([id, x]) => ({ id, note: x.note })), ...kept];
  const taken = Object.fromEntries(Object.entries(takenFor(key, o.grants)).map(([cap, t]) => [cap, takenText(t)]));
  return { revoke, recent: list, taken, busy: act.busy, error: act.error };
}
