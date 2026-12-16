// Collaboration indicators (collaborative-sdk-and-accessibility § 3.4, § 7): the workspace status pill and its popover,
// the presence stack, the outline and name tag around what a peer has selected, a peer's pointer, and the hook that
// keeps a Preact view in step with a room. Meaning is never carried by colour alone: every state has its own icon
// shape, words and border style, and every peer hue is paired with a shape glyph and the name.
// CSS in tokens.css (.collab-pill, .collab-pop, .presence-stack, .peer-chip, .peer-outline, .peer-tag, .peer-cursor).
//
// The types here are structural on purpose: the kit does not import the SDK, and an SDK `CollabRoom`, `CollabScope` or
// `CollabPeer` (sdk/types/collab.ts) satisfies them as it is.
import { cloneElement, isValidElement, type ComponentChildren, type JSX } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, Portal, useFocusScope } from "./components";
import { reducedMotion } from "./motion";
import { useOverlayHold } from "./overlay";
import { minTopBelowTraffic } from "./trafficZone";

// ---------------------------------------------------------------- structural types

export type CollabRoleLike = "owner" | "admin" | "manager" | "developer" | "approver" | "member" | "guest" | "viewer" | (string & {});
export type CollabScopeKindLike = "personal" | "workspace" | "project";
export type CollabStatusLike = "loading" | "live" | "offline" | "access-removed" | "closed";

export interface CollabCapabilitiesLike { canRead: boolean; canWrite: boolean; canArrange: boolean; isPersonal: boolean }

export interface CollabScopeLike {
  kind: CollabScopeKindLike;
  key?: string;
  /** Human names for the pill and announcements. */
  label: { workspace: string; project?: string; org?: string };
  role: CollabRoleLike;
  capabilities: CollabCapabilitiesLike;
  self?: { id: string; name: string };
}

export interface CollabCursorLike { target?: string; x?: number; y?: number; anchor?: number; head?: number }

export interface CollabPeerLike {
  id: string;
  name: string;
  role: CollabRoleLike;
  session?: string;
  /** Index into the kit presence palette (taken modulo 8); always paired with a shape glyph and the name. */
  hue: number;
  selection?: string[];
  cursor?: CollabCursorLike;
  editing?: string;
  at?: number;
}

export interface CollabEntryLike<T> { id: string; value: T; seq: number; by: string; at: number }

/** The events `useCollabRoom` listens to. */
export type CollabRoomEventLike = "change" | "arrange" | "presence" | "access" | "status";

/** The read side of a room: what `useCollabRoom` needs, and nothing it does not. */
export interface CollabRoomLike<T = unknown, A = unknown> {
  readonly readOnly: boolean;
  readonly status: CollabStatusLike;
  entries(): CollabEntryLike<T>[];
  arrangement(): Record<string, A>;
  presence(): CollabPeerLike[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  subscribe(type: CollabRoomEventLike, cb: (e: any) => void): () => void;
}

// ---------------------------------------------------------------- peers: hue, shape, initials

/** One fixed shape per presence hue, so a peer is told apart without colour. */
export const PEER_SHAPES = ["●", "■", "▲", "◆", "★", "⬟", "⬢", "✚"] as const;
/** How many presence hues the kit has (`--peer-0` … `--peer-7`). */
export const PEER_HUES = PEER_SHAPES.length;

/** A hue index brought into 0-7 (negative, fractional and junk values included). */
export function peerHue(hue: number): number {
  const n = Number.isFinite(hue) ? Math.trunc(hue) : 0;
  return ((n % PEER_HUES) + PEER_HUES) % PEER_HUES;
}
/** The shape glyph that goes with a hue. */
export function peerShape(hue: number): string { return PEER_SHAPES[peerHue(hue)]!; }
/** Up to two initials: "Asha Rao" → "AR", "asha" → "A". */
export function peerInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  const first = [...words[0]!][0] ?? "";
  const last = words.length > 1 ? [...words[words.length - 1]!][0] ?? "" : "";
  return (first + last).toUpperCase();
}
/** "Asha (manager)": the accessible name of a peer wherever only a mark is drawn. */
export function peerName(peer: Pick<CollabPeerLike, "name" | "role">): string { return `${peer.name} (${peer.role})`; }

// ---------------------------------------------------------------- useCollabRoom

export interface CollabRoomState<T, A, R extends CollabRoomLike<T, A> = CollabRoomLike<T, A>> {
  room?: R;
  entries: CollabEntryLike<T>[];
  arrangement: Record<string, A>;
  peers: CollabPeerLike[];
  readOnly: boolean;
  status: CollabStatusLike;
}

function snapshot<T, A, R extends CollabRoomLike<T, A>>(room: R | null | undefined): CollabRoomState<T, A, R> {
  // No room yet reads as loading and read-only: nothing can be written to a room that is not there.
  if (!room) return { entries: [], arrangement: {}, peers: [], readOnly: true, status: "loading" };
  const status = room.status;
  return { room, entries: room.entries(), arrangement: room.arrangement(), peers: status === "closed" ? [] : room.presence(), readOnly: status === "closed" || room.readOnly, status };
}

function closedSnapshot<T, A, R extends CollabRoomLike<T, A>>(previous: CollabRoomState<T, A, R>): CollabRoomState<T, A, R> {
  // Closing retires presence and writes; keep the content already rendered from this handle.
  return previous.status === "closed" && previous.readOnly && !previous.peers.length
    ? previous
    : { ...previous, peers: [], readOnly: true, status: "closed" };
}

/**
 * Follow a room: entries, arrangement, peers, read-only and status, re-read whenever the room says they changed.
 * Pass the room when it has opened (`undefined` until then). The hook never closes the room; whoever opened it does.
 */
export function useCollabRoom<T = unknown, A = unknown, R extends CollabRoomLike<T, A> = CollabRoomLike<T, A>>(room: R | null | undefined): CollabRoomState<T, A, R> {
  const [state, setState] = useState(() => snapshot<T, A, R>(room));
  const lastRoom = useRef<R | null | undefined>(room);
  useEffect(() => {
    if (lastRoom.current !== room) {
      lastRoom.current = room;
      setState(snapshot<T, A, R>(room));
    }
    if (!room) return;
    const onChange = () => setState((prev) => (prev.room === room ? { ...prev, entries: room.entries() } : snapshot<T, A, R>(room)));
    const onArrange = () => setState((prev) => (prev.room === room ? { ...prev, arrangement: room.arrangement() } : snapshot<T, A, R>(room)));
    const onPresence = () => setState((prev) => (prev.room === room ? { ...prev, peers: room.presence() } : snapshot<T, A, R>(room)));
    const onAccess = () =>
      setState((prev) =>
        prev.room === room
          ? { ...prev, readOnly: room.readOnly, entries: room.entries(), arrangement: room.arrangement() }
          : snapshot<T, A, R>(room),
      );
    const onStatus = () => setState((prev) => {
      if (prev.room !== room) return snapshot<T, A, R>(room);
      const status = room.status;
      if (status === "closed") return closedSnapshot(prev);
      return status === prev.status ? prev : { ...prev, status };
    });
    const offs = [
      room.subscribe("change", onChange),
      room.subscribe("arrange", onArrange),
      room.subscribe("presence", onPresence),
      room.subscribe("access", onAccess),
      room.subscribe("status", onStatus),
    ];
    // Pick up any status/readOnly/peers/entries change that arrived between render and subscription without replacing unchanged arrays.
    setState((prev) => {
      if (prev.room !== room) return snapshot<T, A, R>(room);
      const nextStatus = room.status;
      if (nextStatus === "closed") return closedSnapshot(prev);
      const nextReadOnly = room.readOnly;
      const nextEntries = room.entries();
      const nextPeers = room.presence();
      const sameEntries =
        nextEntries.length === prev.entries.length &&
        nextEntries.every((e, i) => e === prev.entries[i] || (e.id === prev.entries[i]?.id && e.seq === prev.entries[i]?.seq && e.value === prev.entries[i]?.value));
      const samePeers =
        nextPeers.length === prev.peers.length &&
        nextPeers.every((p, i) => p === prev.peers[i] || (p.session === prev.peers[i]?.session && p.at === prev.peers[i]?.at && (p as { live?: unknown }).live === (prev.peers[i] as { live?: unknown } | undefined)?.live));
      if (sameEntries && samePeers && nextStatus === prev.status && nextReadOnly === prev.readOnly) return prev;
      return {
        ...prev,
        entries: sameEntries ? prev.entries : nextEntries,
        peers: samePeers ? prev.peers : nextPeers,
        readOnly: nextReadOnly,
        status: nextStatus,
      };
    });
    return () => { for (const off of offs) off(); };
  }, [room]);
  return state.room === (room ?? undefined) ? state : snapshot<T, A, R>(room);
}

// ---------------------------------------------------------------- status pill

export type CollabPillState = "personal" | "edit" | "readonly" | "copy";

/** Which of the pill's states applies (offline is separate: it is appended to any of them). */
export function collabPillState(scope: CollabScopeLike, personalCopy = false): CollabPillState {
  if (scope.kind === "personal" || scope.capabilities.isPersonal) return "personal";
  if (personalCopy) return "copy";
  return scope.capabilities.canWrite ? "edit" : "readonly";
}

const scopeName = (scope: CollabScopeLike) => (scope.kind === "project" ? scope.label.project ?? scope.label.workspace : scope.label.workspace);
const scopeWords = (scope: CollabScopeLike) =>
  scope.kind === "personal" ? `Personal workspace ${scope.label.workspace}`.trim() : `Team ${scope.kind === "project" ? "project" : "workspace"} ${scopeName(scope)}`;
const peopleWords = (n: number) => (n === 0 ? "no one else here" : n === 1 ? "1 person here" : `${n} people here`);

/** The short text drawn in the pill: "Personal", "Design review · Can edit", "… · Offline". */
export function collabPillText(scope: CollabScopeLike, o: { personalCopy?: boolean; offline?: boolean } = {}): string {
  const state = collabPillState(scope, o.personalCopy);
  const text = state === "personal" ? "Personal" : `${scopeName(scope)} · ${state === "edit" ? "Can edit" : state === "readonly" ? "View only" : "My copy"}`;
  return o.offline ? `${text} · Offline` : text;
}

/** The pill's accessible name, a full sentence: "Team workspace Design review, you can edit as member, 3 people here". */
export function collabPillSentence(scope: CollabScopeLike, o: { personalCopy?: boolean; offline?: boolean; people?: number } = {}): string {
  const state = collabPillState(scope, o.personalCopy);
  const parts = [scopeWords(scope)];
  if (state === "personal") parts.push("only you can see it");
  else {
    parts.push(state === "edit" ? `you can edit as ${scope.role}` : state === "readonly" ? `view only as ${scope.role}` : "working in my personal copy");
    parts.push(peopleWords(o.people ?? 0));
  }
  if (o.offline) parts.push("offline");
  return parts.join(", ");
}

/** What the role allows, in words. */
export function collabCapabilityWords(c: CollabCapabilitiesLike): string {
  if (c.canWrite && c.canArrange) return "You can view, edit and rearrange.";
  if (c.canWrite) return "You can view and edit. You can't change the shared arrangement.";
  if (c.canArrange) return "You can view and rearrange. You can't edit shared items.";
  return "You can view. You can't edit shared items or change the shared arrangement.";
}

const PILL_ICON: Record<CollabPillState, string> = { personal: "user", edit: "users", readonly: "users", copy: "usercopy" };

export interface CollabStatusPillProps {
  scope: CollabScopeLike;
  peers?: CollabPeerLike[];
  /** The room's status; `"offline"` appends the offline mark and word. */
  status?: CollabStatusLike | string;
  /** Narrow homes (a pane under 360 px): the text is hidden visually and stays the accessible name. */
  compact?: boolean;
  /** Short form for a live editable workspace. Use the icon when surrounding chrome already names it. */
  workspaceLabel?: "icon" | "name";
  /** A room may restrict an editor further than the workspace role does. */
  readOnly?: boolean;
  /** The person is working in their personal copy of this team scope. */
  personalCopy?: boolean;
  /** "Switch to my personal copy" (true) / "Back to team" (false). The button is shown only when this is given. */
  onPersonalCopy?: (on: boolean) => void;
  /** "Fork to Personal". The button is shown only when this is given. */
  onFork?: () => void;
  /** For read-only roles: who can grant edit access. */
  askWhom?: string;
  /** A readable name for what a peer is editing (`peer.editing` is an id). */
  editingLabel?: (id: string, peer: CollabPeerLike) => string | undefined;
  /** Controlled popover (e.g. opened by a `PresenceStack` overflow button). Uncontrolled when left out. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Workspace and collaboration status: a button whose accessible name is the full sentence, and a popover dialog with
 * the scope and role in words, what the role allows, who is here, and the personal-copy and fork actions.
 * Not a live region: callers announce changes themselves, so the pill does not chatter.
 */
export function CollabStatusPill(p: CollabStatusPillProps): JSX.Element {
  const { peers = [], personalCopy = false } = p;
  const scope = p.readOnly && p.scope.capabilities.canWrite
    ? { ...p.scope, capabilities: { ...p.scope.capabilities, canWrite: false } }
    : p.scope;
  const state = collabPillState(scope, personalCopy);
  const short = state === "edit" && scope.kind === "workspace" && p.status === "live" ? p.workspaceLabel : undefined;
  const compact = p.compact || short === "icon";
  const offline = p.status === "offline";
  const closed = p.status === "closed";
  const [own, setOwn] = useState(false);
  const [retired, setRetired] = useState(false);
  const wantedOpen = p.open ?? own;
  const open = wantedOpen && !retired;
  const setOpen = (v: boolean) => { if (p.open === undefined) setOwn(v); p.onOpenChange?.(v); };
  const btn = useRef<HTMLButtonElement>(null);
  const closedPill = useRef<HTMLSpanElement>(null);
  const popId = useId();
  const connection = useRef({ closed });
  if (connection.current.closed !== closed) connection.current = { closed };
  const opening = connection.current;
  const current = () => connection.current === opening && !opening.closed;
  // Read focus before replacing the old button or its popover. Don't pull focus out of other views.
  const doc = btn.current?.ownerDocument;
  const active = doc?.activeElement;
  const ownedFocus = closed && !!active && (active === btn.current || !!doc?.getElementById(popId)?.contains(active));
  useLayoutEffect(() => {
    if (closed && open) {
      // A caller controlling "open" may still hold its earlier choice. It isn't approval to open a replacement room.
      setRetired(true);
      if (p.open === undefined) setOwn(false);
      p.onOpenChange?.(false);
    } else if (!wantedOpen && retired) setRetired(false);
    if (ownedFocus && doc) queueMicrotask(() => {
      // The portal may remove its focused action after the parent commits. Never override a new focus target.
      if (connection.current === opening && doc.activeElement === doc.body) closedPill.current?.focus({ preventScroll: true });
    });
  }, [closed, open, wantedOpen, retired, ownedFocus, doc, opening, p.open, p.onOpenChange]);
  if (closed) {
    return <span class="collab-pill" data-state="closed" role="status" ref={closedPill} tabIndex={-1}>
      <Icon name="stop" size={14} />
      <span class="collab-pill-label">Collaboration closed</span>
    </span>;
  }
  if (p.status === "access-removed") {
    return <span class="collab-pill" data-state="readonly" data-readonly="true" role="status">
      <Icon name="lock" size={14} />
      <span class="collab-pill-label">Access removed</span>
    </span>;
  }
  return (
    <>
      <button
        ref={btn}
        type="button"
        class="collab-pill"
        data-state={state}
        data-readonly={state === "readonly" ? "true" : undefined}
        data-copy={state === "copy" ? "true" : undefined}
        data-offline={offline ? "true" : undefined}
        data-compact={compact ? "true" : undefined}
        aria-haspopup="dialog"
        aria-expanded={open ? "true" : "false"}
        aria-controls={open ? popId : undefined}
        aria-label={collabPillSentence(scope, { personalCopy, offline, people: peers.length })}
        title={compact ? collabPillText(scope, { personalCopy, offline }) : undefined}
        onClick={() => {
          if (!current()) return;
          if (retired) setRetired(false);
          setOpen(!open);
        }}
      >
        <span class="collab-pill-icon">
          <Icon name={PILL_ICON[state]} size={14} />
          {state === "readonly" && <span class="collab-pill-badge"><Icon name="lock" size={9} stroke={1.8} /></span>}
        </span>
        <span class="collab-pill-label">{short ? scopeName(scope) : collabPillText(scope, { personalCopy })}</span>
        {offline && <><Icon name="cloudoff" size={13} /><span class="collab-pill-label"> · Offline</span></>}
      </button>
      {open && <Portal><CollabPopover {...p} scope={scope} id={popId} state={state} offline={offline} anchor={btn}
        canAct={current} onClose={() => setOpen(false)} /></Portal>}
    </>
  );
}

const POP_WIDTH = 300;

function CollabPopover(p: CollabStatusPillProps & { id: string; state: CollabPillState; offline: boolean; anchor: { current: HTMLElement | null }; canAct: () => boolean; onClose: () => void }) {
  const { scope, peers = [], state, offline, anchor } = p;
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(p.onClose);
  close.current = p.onClose;
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const titleId = `${p.id}-title`;
  useOverlayHold("dialog");
  useFocusScope(ref, { onEscape: () => close.current(), trap: true });
  // Under the pill, kept inside the window.
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(POP_WIDTH, window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
      setPos({ left, top: Math.max(r.bottom + 6, minTopBelowTraffic(left, w)) });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);
  // A press anywhere else closes it. A press on the pill is left to the pill's own click, which toggles.
  useEffect(() => {
    const onDown = (e: Event) => {
      const t = e.target as Node | null;
      if (t && (ref.current?.contains(t) || anchor.current?.contains(t))) return;
      close.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, []);
  const act = (f: () => void) => () => { if (p.canAct()) { close.current(); f(); } };
  const readOnly = state === "readonly";
  const ask = p.askWhom ?? (scope.kind === "project" ? "Ask a project manager for edit access." : "Ask a workspace admin for edit access.");
  return (
    <div ref={ref} id={p.id} class="collab-pop" role="dialog" aria-labelledby={titleId} tabIndex={-1} style={pos ? { left: pos.left, top: pos.top } : { left: 8, top: 8, visibility: "hidden" }}>
      <div class="collab-pop-title" id={titleId}>{scopeWords(scope)}</div>
      {state === "personal"
        ? <p>Only you can see and change this workspace.</p>
        : <p>Your role is {scope.role}. {collabCapabilityWords(scope.capabilities)}</p>}
      {state === "copy" && <p>You are working in your personal copy. Your changes stay with you until you go back to the team.</p>}
      {offline && <p>You are offline. Changes are kept here and sent when the connection is back.</p>}
      {readOnly && <p class="collab-pop-ask">{ask}</p>}
      {state !== "personal" && (
        <>
          <div class="collab-pop-head">People here</div>
          {peers.length
            ? (
              <ul class="collab-pop-people">
                {peers.map((peer) => {
                  const editing = peer.editing ? p.editingLabel?.(peer.editing, peer) ?? peer.editing : undefined;
                  return (
                    <li key={peer.session ?? peer.id} data-peer-hue={peerHue(peer.hue)}>
                      <span class="peer-glyph" aria-hidden="true">{peerShape(peer.hue)}</span>
                      <span>{peer.name}, {peer.role}{editing ? `, editing ${editing}` : ""}</span>
                    </li>
                  );
                })}
              </ul>
            )
            : <p class="collab-pop-none">No one else is here.</p>}
        </>
      )}
      {state !== "personal" && (p.onPersonalCopy || p.onFork) && (
        <div class="collab-pop-actions">
          {p.onPersonalCopy && (
            <button type="button" class="btn" onClick={act(() => p.onPersonalCopy!(state !== "copy"))}>
              {state === "copy" ? "Back to team" : "Switch to my personal copy"}
            </button>
          )}
          {p.onFork && <button type="button" class="btn" onClick={act(p.onFork)}>Fork to Personal</button>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- presence

/**
 * Who is here: a list of marks, each initials plus the peer's shape glyph, named "Asha (manager)". Peers past `max`
 * fold into a "+N" button; `onOverflow` opens the full list (the pill popover).
 */
export function PresenceStack({ peers, max = 4, onOverflow }: { peers: CollabPeerLike[]; max?: number; onOverflow?: () => void }): JSX.Element | null {
  // Nobody else here: draw nothing, so an empty list never adds a gap to the column it sits in.
  if (!peers.length) return null;
  const limit = Math.max(0, Math.floor(max));
  const shown = peers.slice(0, limit);
  const more = peers.length - shown.length;
  return (
    <ul class="presence-stack" aria-label="People here">
      {shown.map((peer) => (
        <li key={peer.session ?? peer.id}>
          <span class="peer-chip" data-peer-hue={peerHue(peer.hue)} role="img" aria-label={peerName(peer)} title={peerName(peer)}>
            <span class="peer-glyph" aria-hidden="true">{peerShape(peer.hue)}</span>
            <span aria-hidden="true">{peerInitials(peer.name)}</span>
          </span>
        </li>
      ))}
      {more > 0 && (
        <li>
          <button type="button" class="presence-more" aria-haspopup="dialog" aria-label={`${more} more ${more === 1 ? "person" : "people"}, show everyone here`} onClick={onOverflow}>+{more}</button>
        </li>
      )}
    </ul>
  );
}

const TAG_ROOM = 28; // the tag's height plus its gap from the outline

/**
 * Marks what a peer has selected: a dotted outline (the focus ring is solid, so the two never read alike) and a name
 * tag drawn outside the outline, so it never covers the item or its focus ring. The tag goes below when there is no
 * room above, and hangs from the right edge when it would leave the window. The selected item is described by hidden
 * text: "Selected by Asha", or "Asha is editing" when the peer is editing it.
 */
export function PeerSelection({ peer, editing, block, children }: { peer: CollabPeerLike; editing?: boolean; block?: boolean; children?: ComponentChildren }): JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);
  const tag = useRef<HTMLSpanElement>(null);
  const descId = useId();
  const [place, setPlace] = useState<{ v: "top" | "bottom"; h: "start" | "end" }>({ v: "top", h: "start" });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const w = tag.current?.offsetWidth ?? 0;
    const v = r.top < TAG_ROOM ? "bottom" : "top";
    const h = w > 0 && r.left + w > window.innerWidth && r.right - w >= 0 ? "end" : "start";
    if (v !== place.v || h !== place.h) setPlace({ v, h });
  });
  const isEditing = editing ?? Boolean(peer.editing);
  // The description belongs on the item itself; with several children (or text) the wrapper stands in as a group.
  const single = isValidElement(children);
  const item = single
    ? cloneElement(children, { "aria-describedby": [(children.props as { "aria-describedby"?: string })["aria-describedby"], descId].filter(Boolean).join(" ") })
    : children;
  return (
    <span ref={ref} class="peer-outline" data-peer-hue={peerHue(peer.hue)} data-editing={isEditing ? "true" : undefined} data-block={block ? "true" : undefined} role={single ? undefined : "group"} aria-describedby={single ? undefined : descId}>
      {item}
      <span ref={tag} class="peer-tag" data-place={place.v} data-align={place.h} aria-hidden="true">
        <span class="peer-glyph">{peerShape(peer.hue)}</span>{peer.name}
      </span>
      <span id={descId} class="sr-only">{isEditing ? `${peer.name} is editing` : `Selected by ${peer.name}`}</span>
    </span>
  );
}

const CURSOR_STILL_MS = 250; // reduced motion: at most 4 position updates a second, no tweening

/** Under reduced motion the point follows at most four times a second; otherwise it is the point itself. */
function useStillPoint(x: number | undefined, y: number | undefined): { x?: number; y?: number } {
  const [shown, setShown] = useState({ x, y });
  const last = useRef(0);
  const still = reducedMotion();
  useEffect(() => {
    if (!still) return;
    const wait = Math.max(0, last.current + CURSOR_STILL_MS - Date.now());
    const t = window.setTimeout(() => { last.current = Date.now(); setShown({ x, y }); }, wait);
    return () => window.clearTimeout(t);
  }, [x, y, still]);
  return still ? shown : { x, y };
}

/**
 * A peer's pointer, drawn at `peer.cursor` (or `x`, `y`) inside the nearest positioned ancestor. Hidden from assistive
 * technology: where a pointer is means nothing non-visually; selection and editing are exposed by `PeerSelection`.
 */
export function PeerCursor({ peer, x, y }: { peer: CollabPeerLike; x?: number; y?: number }): JSX.Element | null {
  const at = useStillPoint(x ?? peer.cursor?.x, y ?? peer.cursor?.y);
  if (at.x === undefined || at.y === undefined) return null;
  return (
    <span class="peer-cursor" aria-hidden="true" data-peer-hue={peerHue(peer.hue)} style={{ transform: `translate(${at.x}px, ${at.y}px)` }}>
      <Icon name="cursor" size={16} />
      <span class="peer-tag"><span class="peer-glyph">{peerShape(peer.hue)}</span>{peer.name}</span>
    </span>
  );
}

/** Named presence component shared by boards and task sheets. */
export const CollabAvatarStack = PresenceStack;

/** Advisory field presence; the server still detects concurrent writes. */
export function CollabFieldLock({ peers, field, children }: { peers: CollabPeerLike[]; field: string; children?: ComponentChildren }): JSX.Element | null {
  const peer = peers.find(p => p.editing === field);
  // No field and nobody editing it: draw nothing rather than an empty box that takes a gap.
  if (!peer && (children == null || children === false || (Array.isArray(children) && children.length === 0))) return null;
  return <div class="collab-field-lock">{children}{peer && <small role="status" style={{display:"block",color:"var(--muted)",marginTop:"var(--sp-1)"}}>{peer.name} is editing this field. Conflicting changes will need review.</small>}</div>;
}
