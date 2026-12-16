import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type CollabRoom } from "@mini/sdk";
import { notificationWords, type OrgNotification } from "@mini/types";
import { CollabAvatarStack, CollabStatusPill, useCollabRoom } from "@mini/kit";
import { onTaskChanges } from "./taskRefresh";

export function useBoardPresence(enabled: boolean, selected: string | null) {
  const [room, setRoom] = useState<CollabRoom<unknown, unknown> | null>(null);
  const opened = useRef<typeof room>(null);
  useEffect(() => {
    if (!enabled || !mini.collab) return;
    let generation = 0;
    const retire = () => {
      const old = opened.current;
      opened.current = null;
      old?.close();
      setRoom(null);
    };
    const open = async (scopeKey?: string) => {
      const current = ++generation;
      // A delayed or refused join must not leave the previous scope's handle in the board.
      if (scopeKey !== undefined && opened.current?.scope.key !== scopeKey) retire();
      try {
        const next = await mini.collab.room("board");
        if (current !== generation) {
          next.close();
          return;
        }
        opened.current?.close();
        opened.current = next;
        setRoom(next);
      } catch {
        /* Presence does not prevent the board from loading. */
      }
    };
    const off = mini.collab.onScope((scope) => void open(scope.key));
    void open();
    return () => {
      generation++;
      off();
      retire();
    };
  }, [enabled]);
  useEffect(() => {
    if (room && opened.current === room) room.setPresence({ selection: selected ? [selected] : [], editing: null });
  }, [room, selected]);
  return room;
}
type BoardRoom = Pick<CollabRoom<unknown, unknown>, "scope" | "readOnly" | "status" | "entries" | "arrangement" | "presence" | "subscribe">;

export type FollowBlock = "draft" | "busy";
export type FollowDraftPause = { room: BoardRoom; target: string };
type FollowProps = { onOpen: (id: string) => boolean | "draft"; onDraftPause?: (pause: FollowDraftPause | null) => void };

export function BoardCollaboration({ room, ...follow }: { room: BoardRoom | null } & FollowProps) {
  if (!room) return null;
  const { account, orgId, workspaceId, projectId, key } = room.scope;
  return <ScopedBoardCollaboration key={JSON.stringify([account, orgId, workspaceId, projectId, key])} room={room} {...follow} />;
}

function ScopedBoardCollaboration({ room, onOpen, onDraftPause }: { room: BoardRoom } & FollowProps) {
  const activeRoom = useRef<BoardRoom>();
  const row = useRef<HTMLDivElement>(null);
  const followControl = useRef<HTMLSelectElement>(null);
  const closedFocus = useRef<BoardRoom>();
  const state = useCollabRoom(room);
  const [following, follow] = useState("");
  const currentFollow = useRef("");
  const handledSelection = useRef<string>();
  const followSelection = useCallback((id?: string) => {
    // Presence snapshots also repeat the peer's current selection on unrelated updates.
    if (id && id === handledSelection.current) return;
    // A blocked target still retries only on a later presence update or deliberate selection.
    const opened = id && onOpen(id);
    handledSelection.current = opened === true ? id : undefined;
    onDraftPause?.(id && opened === "draft" ? { room, target: id } : null);
  }, [onOpen, onDraftPause, room]);
  const [followEnded, setFollowEnded] = useState(false);
  const [activity, setActivity] = useState<string[]>([]);
  useLayoutEffect(() => {
    activeRoom.current = room;
    onDraftPause?.(null);
    // A replacement can have the same scope key without carrying the old room's departure event.
    const session = currentFollow.current;
    const peer = session ? room.presence().find(peer => peer.session === session) : undefined;
    if (peer?.selection?.[0] !== handledSelection.current) handledSelection.current = undefined;
    if (session && !peer) {
      currentFollow.current = "";
      follow("");
      setFollowEnded(true);
    }
    const offStatus = room.subscribe("status", () => {
      if (activeRoom.current !== room) return;
      if (room.status === "access-removed") onDraftPause?.(null);
      if (room.status !== "closed") return;
      onDraftPause?.(null);
      if (document.activeElement === followControl.current) closedFocus.current = room;
      currentFollow.current = "";
      handledSelection.current = undefined;
      follow("");
      setFollowEnded(false);
    });
    return () => { activeRoom.current = undefined; offStatus(); };
  }, [room, onDraftPause]);
  useLayoutEffect(() => {
    if (state.status !== "closed" || closedFocus.current !== room) return;
    closedFocus.current = undefined;
    if (document.activeElement === document.body) row.current?.querySelector<HTMLElement>('[role="status"][data-state="closed"]')?.focus();
  }, [room, state.status]);
  useEffect(
    () =>
      room.subscribe("presence", (e) => {
        if (activeRoom.current !== room || room.status === "closed") return;
        setActivity((current) =>
          [
            ...e.joined.map((p) => `${p.name} joined the board`),
            ...e.left.map((p) => `${p.name} left the board`),
            ...current,
          ].slice(0, 20),
        );
        const session = currentFollow.current;
        const peer = e.peers.find((p) => p.session === session);
        if (session && !peer && e.left.some(p => p.session === session)) {
          currentFollow.current = "";
          handledSelection.current = undefined;
          follow("");
          setFollowEnded(true);
        }
        if (peer) followSelection(peer.selection?.[0]);
        else if (session) onDraftPause?.(null);
      }),
    [room, followSelection, onDraftPause],
  );
  useEffect(
    () =>
      room.subscribe("change", (e) => {
        if (activeRoom.current !== room) return;
        setActivity((current) =>
          [
            `${e.by?.name ?? "A teammate"} updated shared content`,
            ...current,
          ].slice(0, 20),
        );
      }),
    [room],
  );
  useEffect(() => {
    return mini.on("portal.event", (event) => {
      if (activeRoom.current !== room) return;
      if (typeof event.action !== "string" || !event.action.startsWith("task."))
        return;
      const { account, orgId, workspaceId, projectId } = room.scope;
      // The organization feed includes other boards this person can read. This list is for the open board.
      if (event.account !== account || event.orgId !== orgId || event.workspaceId !== workspaceId ||
          (event.projectId ?? undefined) !== projectId) return;
      const action = event.action;
      const detail =
        event.detail && typeof event.detail === "object" ? event.detail : {};
      const title = "title" in detail ? String(detail.title) : "A task";
      setActivity((items) =>
        [
          `${title}: ${action.replace(/^task\./, "").replaceAll(".", " ")}`,
          ...items,
        ].slice(0, 20),
      );
    });
  }, [room]);
  // The row shows only what applies: the status pill when the room needs attention, the follow picker when someone is here
  // (or a follow is running or just ended), and recent activity once something happened. Alone and live, it takes no space.
  const pill = state.status === "offline" || state.status === "access-removed" || state.status === "closed";
  const canFollow = state.status !== "closed" && (state.peers.length > 0 || !!following || followEnded);
  if (!pill && !canFollow && !activity.length) return null;
  return (
    <div ref={row} class="tb-team">
      {pill && <CollabStatusPill
        scope={room.scope}
        status={state.status}
        peers={state.peers}
      />}
      <CollabAvatarStack peers={state.peers} />
      {canFollow && <select
        ref={followControl}
        class="inp sm collab-follow"
        aria-label="Follow teammate"
        value={following}
        onChange={(e) => {
          // The SDK can close before Preact removes the old native select.
          if (activeRoom.current !== room || room.status === "closed") return;
          const id = e.currentTarget.value;
          const peer = id ? room.presence().find((p) => p.session === id) : undefined;
          if (id && !peer) return;
          currentFollow.current = id;
          handledSelection.current = undefined;
          follow(id);
          setFollowEnded(false);
          followSelection(peer?.selection?.[0]);
        }}
      >
        <option value="">Follow a teammate</option>
        {state.peers.map((p) => (
          <option key={p.session} value={p.session}>
            {p.name}
            {p.editing ? " · editing" : " · viewing"}
          </option>
        ))}
      </select>}
      {state.status !== "closed" && followEnded && <span class="muted" role="status">Stopped following. Choose them again to keep following.</span>}
      {activity.length > 0 && <details class="collab-disclosure">
        <summary>Recent activity</summary>
        {activity.length ? (
          <ul>
            {activity.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        ) : (
          <p>Nothing has happened yet.</p>
        )}
      </details>}
    </div>
  );
}

export function BoardMentions({
  account,
  org,
  onOpen,
  defaultOpen = false,
  onClosed,
}: {
  account: string;
  org: string;
  onOpen(id: string, active: () => boolean): void | boolean | Promise<boolean | "routed">;
  /** Start open, as a panel the board's More menu opened (the load runs from this state, not from a toggle event). */
  defaultOpen?: boolean;
  /** Called when the person closes the disclosure. */
  onClosed?: () => void;
}) {
  const [items, setItems] = useState<OrgNotification[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(defaultOpen);
  const [notice, setNotice] = useState("");
  const disclosure = useRef<HTMLDetailsElement>(null);
  const scope = useMemo(() => ({
    live: false, read: 0, marking: new Set<string>(), acknowledged: new Map<string, { taskId: string; commentId: string }>(),
  }), [account, org, open]);
  const readUpdateSent = (item: OrgNotification) => {
    const acknowledged = scope.acknowledged.get(item.id);
    return item.kind === "task" && acknowledged?.taskId === item.taskId && acknowledged.commentId === item.commentId;
  };
  const refresh = async () => {
    if (!scope.live) return;
    const read = ++scope.read;
    setLoading(true);
    const current = () => scope.live && read === scope.read;
    try {
      const r = await mini.portal.request<{ notifications: OrgNotification[] }>(
        account, "GET", `orgs/${encodeURIComponent(org)}/notifications`,
      );
      if (current()) { setItems(r.notifications); setLoadError(""); }
    } catch (e) { if (current()) setLoadError(String(e)); }
    finally { if (current()) setLoading(false); }
  };
  useEffect(() => {
    if (!open) return;
    scope.live = true;
    void refresh();
    const off = onTaskChanges(() => void refresh(), { account, org });
    return () => { scope.live = false; off(); };
  }, [scope]);
  const openTask = async (item: OrgNotification) => {
    // The native details element closes before the toggle event and effect cleanup run.
    const active = () => scope.live && disclosure.current?.open === true;
    if (!active() || item.kind === "message" || scope.marking.has(item.id)) return;
    scope.marking.add(item.id);
    setNotice("");
    setError("");
    try {
      const opened = await onOpen(item.taskId, active);
      if (!active() || opened === false) return;
      if (opened === "routed") {
        if (!item.readAt) setNotice("Asked Mini to open the other board. This stays unread until you open the mention from that board.");
        return;
      }
      if (item.readAt || readUpdateSent(item)) return;
      const receipt = await mini.portal.request<{ ok?: boolean }>(account, "POST",
        `orgs/${encodeURIComponent(org)}/notifications/${encodeURIComponent(item.id)}/read`, {});
      // Acknowledgement is enough to avoid replaying this update in this visit, not to infer readAt.
      if (active() && item.kind === "task" && receipt?.ok === true) {
        scope.acknowledged.set(item.id, { taskId: item.taskId, commentId: item.commentId });
      }
      await refresh();
    } catch (e) {
      if (active()) setError(String(e));
    } finally { scope.marking.delete(item.id); }
  };
  return (
    <details ref={disclosure} class="collab-disclosure" onToggle={(e) => { const now = e.currentTarget.open; setOpen(now); if (!now) onClosed?.(); }} open={open}>
      <summary>Mentions</summary>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {loading && items === null && <p role="status">Checking mentions…</p>}
      {loadError && <>
        <p role="alert">Could not load mentions. {items?.length ? "Showing the last confirmed mentions. " : ""}{loadError}</p>
        <button type="button" class="btn sm" disabled={loading} onClick={() => void refresh()}>Retry mentions</button>
      </>}
      {items?.length === 0 && !loadError && !loading && <p>No mentions yet.</p>}
      {items?.map((item) => (
        <p key={item.id}>
          <b>{notificationWords(item).who}</b>
          {item.kind === "task" || item.kind === "message" ? ": " : ` ${notificationWords(item).action}: `}
          {item.body}{" "}
          <button
            class="btn sm"
            disabled={item.kind === "message"}
            onClick={() => void openTask(item)}
          >
            Open task
          </button>
          {!item.readAt && (readUpdateSent(item) ? " · Read update sent; status not yet confirmed" : " · Unread")}
        </p>
      ))}
    </details>
  );
}
