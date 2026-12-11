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
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, useRovingGrid } from "@mini/kit";
import type { Grant } from "@mini/types";
import { useAction } from "./hooks";
import {
  TILE_UNDO_MS, TOUCH_UNDO_MS, USE_WINDOW_DAYS, andList, heldAnew, putBackText, lastUsedText, opsText, plainWords, revokeFromMap, switchedOff, tileName, tileStatus, touchAreas, undoMapRevoke, undoRefusal,
  holdersText, useStateOf, useSummary, useText,
  type AgentUse, type MapMode, type MapRevoke, type PlainLine, type RevokeApi, type TouchLine, type TouchTile, type UseState,
} from "./touchMap";
import "./touchMap.css";

export interface CapabilityMapProps {
  lines: readonly TouchLine[];
  /** Review: lit and off tiles switch the permission (automatic ones excepted). */
  onToggle?: (id: string, on: boolean) => void;
  /** Installed: a lit tile revokes what the app holds. */
  onRevoke?: (id: string) => void;
  busy?: boolean;
  title?: string;
  /** Installed: tiles revoked from the map a moment ago, each with its inline "Revoked · Undo" while the undo window lasts. */
  recent?: readonly RecentRevoke[];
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

export function CapabilityMap(props: CapabilityMapProps) {
  const areas = touchAreas(props.lines);
  const tiles = areas.flatMap((a) => a.tiles);
  const grid = useRovingGrid<HTMLDivElement>(tiles.length);
  const mode: MapMode = props.onPick ? "across" : props.onRevoke ? "installed" : "review";
  const [uid] = useState(() => `cmap${++seq}`);
  const anyLit = tiles.some((t) => t.state === "lit");
  const anyNew = tiles.some((t) => t.isNew && !t.wider);
  const anyWider = tiles.some((t) => t.wider);
  const who = (id: string) => { const n = props.holders?.[id]; return n?.length ? holdersText(n) : undefined; };
  const says = plainWords(areas, mode, props.appName, mode === "across" ? who : undefined);
  const off = mode === "review" ? switchedOff(areas) : [];
  // The tile and its line light together: the tile under the pointer, else the tile with focus; a line under the
  // pointer lights its tile. Focus never moves on its own, and the list adds no Tab stop.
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
    <section class="cmap" aria-labelledby={`${uid}-h`} data-mode={mode} data-form={props.compact ? "compact" : undefined} data-testid="capability-map">
      <div class="cmap-head">
        <span class="cmap-title" id={`${uid}-h`}>{props.title ?? "What it can touch"}</span>
        <span class="cmap-legend" aria-hidden="true">
          <span><i class="cmap-key" data-k="lit" />Can reach</span>
          <span><i class="cmap-key" data-k="amber" />Sensitive</span>
          {anyNew && <span><i class="cmap-key" data-k="new" />New</span>}
          {anyWider && <span><i class="cmap-key" data-k="wider" />Wider</span>}
          {usage && usage.quiet.length > 0 && <span><i class="cmap-key" data-k="quiet" />{`No agent use in ${USE_WINDOW_DAYS} days`}</span>}
          <span><i class="cmap-key" data-k="dim" />Out of reach</span>
        </span>
      </div>
      <div class="cmap-body" onPointerOver={(e) => setHover(capOf(e))} onPointerLeave={() => setHover(undefined)}>
        <div class="cmap-mapcol"
          onFocusIn={(e) => setFocused((e.target as Element | null)?.closest?.("[data-cap]")?.getAttribute("data-cap") ?? undefined)}
          onFocusOut={(e) => { const to = e.relatedTarget as Node | null; if (!to || !e.currentTarget.contains(to)) setFocused(undefined); }}>
          <div class="cmap-areas" {...grid.props}>
            {areas.map((a) => (
              // biome-ignore lint/a11y/useSemanticElements: an area of the map, not a form; a fieldset brings a form's box and disabled semantics
              <div class="cmap-area" role="group" aria-labelledby={`${uid}-${a.id}`}>
                <div class="cmap-area-h" id={`${uid}-${a.id}`}>{a.name}</div>
                {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a ul styled list-style: none */}
                <ul class="cmap-tiles" role="list">
                  {a.tiles.map((t) => {
                    i++;
                    return <Tile key={t.id} t={t} mode={mode} current={current === t.id} tabIndex={grid.tabIndex(i)} busy={props.busy} onToggle={props.onToggle} onRevoke={props.onRevoke}
                      onPick={props.onPick} picked={props.picked === t.id} who={mode === "across" && t.state === "lit" ? who(t.id) : undefined}
                      recent={mode === "installed" ? props.recent?.find((r) => r.id === t.id) : undefined}
                      lastUsed={mode === "installed" && t.state === "lit" ? props.lastUsed?.[t.id] : undefined}
                      used={use && t.state === "lit" ? { state: useStateOf(t.id, use, since), text: useText(t.id, use, since), tip: opsText(use.byCap[t.id]) } : undefined} />;
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>
        {(says.length > 0 || off.length > 0) && <PlainWords uid={uid} says={says} off={off} current={current} />}
      </div>
      {usage && usage.sentences.length > 0 && (
        <section class="cmap-use" aria-labelledby={`${uid}-use`} data-testid="cmap-use">
          <div class="cmap-says-h" id={`${uid}-use`}>Used versus allowed</div>
          {usage.sentences.map((t) => <p>{t}</p>)}
        </section>
      )}
      <div class="cmap-foot muted">
        {mode === "across"
          ? (anyLit ? "Nothing else is lit: no app can reach anything else. Press a lit area to see which apps can reach it." : "Nothing is lit: no app reaches anything outside itself.")
          : anyLit ? "Nothing else is lit: it cannot reach anything else." : "Nothing is lit: it reaches nothing outside itself."}
        {mode === "installed" && anyLit && " Press a lit area to revoke it."}
        {mode === "installed" && props.recent?.some((r) => r.onUndo && !tiles.some((t) => t.id === r.id && t.state === "lit")) && " Press a revoked area again to put it back."}
      </div>
    </section>
  );
}

function Tile({ t, mode, current, tabIndex, busy, onToggle, onRevoke, onPick, picked, who, recent, lastUsed, used }: {
  t: TouchTile; mode: MapMode; current: boolean; tabIndex: 0 | -1; busy?: boolean;
  onToggle?: (id: string, on: boolean) => void; onRevoke?: (id: string) => void;
  /** Across your apps: a press picks the tile; `who` names the apps that can reach it. */
  onPick?: (id: string) => void; picked?: boolean; who?: string;
  recent?: RecentRevoke; lastUsed?: number;
  /** Agent use of this lit tile in the window (Used versus allowed): replaces the plain "Last used" line. */
  used?: { state: UseState; text: string; tip: string };
}) {
  const status = tileStatus(t, mode);
  const undoRef = useRef<HTMLButtonElement>(null);
  const hasUndo = Boolean(recent?.onUndo);
  // The pressed tile turns from a button into a plain tile once the grant is gone, which drops focus on the page: the
  // inline Undo takes it, so the keyboard stays where the person was.
  useEffect(() => {
    if (!hasUndo) return;
    const a = document.activeElement;
    if (!a || a === document.body) undoRef.current?.focus();
  }, [hasUndo]);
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
      </span>
      {t.state !== "dim" && <span class="cmap-sentence">{t.info.sentence}</span>}
      {t.dropped && <span class="cmap-tags" aria-hidden="true"><span class="cmap-tag" data-k="dropped">No longer asks</span></span>}
      {who && <span class="cmap-last" data-testid="cmap-who">{who}</span>}
      {used ? <span class="cmap-last" data-testid="cmap-use-line">{used.text}</span>
        : lastUsed !== undefined && <span class="cmap-last" data-testid="cmap-last">{lastUsedText(lastUsed)}</span>}
      {(t.state === "off" || t.perUse || t.autoGranted) && (
        <span class="cmap-tags" aria-hidden="true">
          {t.state === "off" && <span class="cmap-tag">Off</span>}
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
    "data-dropped": t.dropped ? "" : undefined,
    "data-cap": t.id,
    "data-current": current ? "" : undefined,
    "data-use": used?.state,
    "data-picked": picked ? "" : undefined,
    title: t.state === "dim" ? `${t.name}: out of reach${t.dropped ? ". This version no longer asks for it" : ""}` : [t.info.sentence, t.reason ? `Why: ${t.reason}` : "", used?.tip ?? ""].filter(Boolean).join(". "),
  };
  const toggles = mode === "review" && onToggle && t.asked && !t.autoGranted;
  const revokes = mode === "installed" && onRevoke && t.state === "lit" && !t.autoGranted;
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
          <span class="cmap-sentence">{t.info.sentence}</span>
          <span class="sr-only">. {says}</span>
        </button>
        {after}
      </li>
    );
  }
  const picks = mode === "across" && onPick && t.state === "lit";
  if (picks) {
    return (
      <li class="cmap-cell" data-grid-cell>
        <button type="button" {...attrs} data-grid-focus tabIndex={tabIndex} aria-pressed={Boolean(picked)} onClick={() => onPick?.(t.id)}>{body}</button>
      </li>
    );
  }
  if (toggles || revokes) {
    return (
      <li class="cmap-cell" data-grid-cell>
        <button type="button" {...attrs} data-grid-focus tabIndex={tabIndex} aria-disabled={busy ? "true" : undefined}
          aria-pressed={toggles ? t.state === "lit" : undefined}
          onClick={() => { if (busy) return; if (toggles) onToggle?.(t.id, t.state !== "lit"); else onRevoke?.(t.id); }}>{body}</button>
        {after}
      </li>
    );
  }
  return <li class="cmap-cell" data-grid-cell><div {...attrs} data-grid-focus tabIndex={tabIndex}>{body}</div>{after}</li>;
}

/**
 * "In plain words" (screen 14): beside the map, or under it when there is no room, one sentence for each lit tile with
 * the app's own reason, and what was switched off in a review. The line for the tile in focus or under the pointer is
 * lit with it. A plain list: every action stays on the tiles.
 */
function PlainWords({ uid, says, off, current }: { uid: string; says: readonly PlainLine[]; off: readonly string[]; current?: string }) {
  return (
    <section class="cmap-says" aria-labelledby={`${uid}-says`} data-testid="cmap-says">
      <div class="cmap-says-h" id={`${uid}-says`}>In plain words</div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a ul styled list-style: none */}
      <ul role="list">
        {says.map((l) => (
          <li key={l.id} data-says={l.id} data-current={current === l.id ? "" : undefined}>
            <span class="cmap-dot" data-amber={l.amber ? "" : undefined} data-new={l.isNew ? "" : undefined} aria-hidden="true" />
            <span class="cmap-says-text">
              <span>{l.text}</span>
              {l.reason && <span class="cmap-says-why">Its reason: {l.reason}</span>}
              {l.notes.length > 0 && <span class="cmap-says-notes">{l.notes.join(" · ")}</span>}
            </span>
          </li>
        ))}
        {off.length > 0 && (
          <li data-says-off="">
            <span class="cmap-dot" data-off="" aria-hidden="true" />
            <span class="cmap-says-text muted">Switched off: {andList(off)}. It won't get {off.length === 1 ? "this" : "these"}.</span>
          </li>
        )}
      </ul>
    </section>
  );
}

type MapGrant = Pick<Grant, "id" | "capability" | "decision" | "grantedBy">;
export type MapNotify = (text: string, o?: { action?: string; onAction?: () => void; icon?: string; ttl?: number }) => void;

/**
 * Press-to-revoke on an installed app's map, with its undo. A press revokes everything held for that capability; when
 * every grant it took is one the host keeps a tombstone for, a toast with Undo and the tile's inline "Revoked · Undo"
 * put back exactly those grants (never a new or wider one: the host re-inserts the stored grant). Otherwise the tile
 * says there is no undo here. `notify` is the shell's toast; `reload` refetches the app.
 */
export function useMapRevoke(o: { api: RevokeApi; grants: readonly MapGrant[]; appName: string; notify: MapNotify; reload: () => void }) {
  const act = useAction();
  const [recent, setRecent] = useState<Record<string, { r: MapRevoke; undoing?: boolean; note?: string; until?: number }>>({});
  const timers = useRef(new Map<string, { r: MapRevoke; t: ReturnType<typeof setTimeout> }>());
  // A press is undone once: the toast's Undo and the tile's share it.
  const spent = useRef(new WeakSet<MapRevoke>());
  const live = useRef(o);
  live.current = o;
  useEffect(() => () => { for (const x of timers.current.values()) clearTimeout(x.t); }, []);
  /** Take the inline line off the tile, if it still belongs to this press (a newer press on the same tile keeps its own). */
  const drop = (id: string, r: MapRevoke) => {
    setRecent((cur) => {
      if (cur[id]?.r !== r) return cur;
      const { [id]: _gone, ...rest } = cur;
      return rest;
    });
    const x = timers.current.get(id);
    if (x?.r === r) { clearTimeout(x.t); timers.current.delete(id); }
  };
  const undo = async (r: MapRevoke) => {
    if (!r.undoable || spent.current.has(r)) return;
    spent.current.add(r);
    const { api, appName, notify, reload, grants } = live.current;
    const id = r.capability;
    // Held again by a newer yes since: putting the old grant back too would add a second one, so nothing is restored.
    if (heldAnew(r, grants)) { drop(id, r); notify(`${appName} can already reach ${tileName(id)} again, from a newer yes`); return; }
    setRecent((cur) => { const x = cur[id]; return x?.r === r ? { ...cur, [id]: { ...x, undoing: true } } : cur; });
    act.setError(undefined);
    try {
      await undoMapRevoke(api, r);
      drop(id, r);
      notify(`${appName} can reach ${tileName(id)} again`);
    } catch (e) {
      drop(id, r);
      act.setError(undoRefusal(e));
    }
    reload();
  };
  const revoke = async (id: string) => {
    const { api, grants, appName, notify, reload } = live.current;
    const held = grants.filter((g) => g.capability === id && g.decision !== "deny");
    const r = await act.run(() => revokeFromMap(api, grants, id));
    if (!r) return;
    const fromInstall = held.some((g) => r.deleted.includes(g.id) && g.grantedBy === "user");
    const note = r.undoable ? undefined : fromInstall ? "Allowed when it was installed, so there is no undo here" : "There is no undo here";
    const prev = timers.current.get(id);
    if (prev) clearTimeout(prev.t);
    // A revoke Mini can put back stays on its tile for 10 minutes ("tick it again"); a note that there is no undo goes sooner.
    const ms = r.undoable ? TILE_UNDO_MS : TOUCH_UNDO_MS;
    setRecent((cur) => ({ ...cur, [id]: { r, note, until: r.undoable ? Date.now() + ms : undefined } }));
    timers.current.set(id, { r, t: setTimeout(() => drop(id, r), ms) });
    const said = `${appName} can no longer reach ${tileName(id)}`;
    if (r.undoable) notify(said, { action: "Undo", onAction: () => { void undo(r); }, ttl: TOUCH_UNDO_MS });
    else notify(`${said}. ${note}.`);
    reload();
  };
  // A tile held again by a newer yes no longer offers its put-back (the record goes with the next revoke or its timer).
  const list: RecentRevoke[] = Object.entries(recent).filter(([, x]) => !heldAnew(x.r, o.grants))
    .map(([id, x]) => ({ id, undoing: x.undoing, note: x.note, until: x.until, onUndo: x.r.undoable ? () => { void undo(x.r); } : undefined }));
  return { revoke, recent: list, busy: act.busy, error: act.error };
}
