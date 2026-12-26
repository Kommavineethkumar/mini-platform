import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type CollabRoom } from "@mini/sdk";
import { notificationWords, type OrgNotification } from "@mini/types";
import { Avatar, CollabAvatarStack, CollabStatusPill, Icon, useCollabRoom } from "@mini/kit";
import { MentionText } from "./parts";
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

type OpenFollowedTask = (id: string) => boolean;

export function BoardCollaboration({ room, onOpen, offlineSaid = false }: { room: BoardRoom | null; onOpen: OpenFollowedTask; /** The board says so itself. */ offlineSaid?: boolean }) {
  if (!room) return null;
  const { account, orgId, workspaceId, projectId, key } = room.scope;
  return <ScopedBoardCollaboration key={JSON.stringify([account, orgId, workspaceId, projectId, key])} room={room} onOpen={onOpen} offlineSaid={offlineSaid} />;
}

function ScopedBoardCollaboration({ room, onOpen, offlineSaid }: { room: BoardRoom; onOpen: OpenFollowedTask; offlineSaid: boolean }) {
  const activeRoom = useRef<BoardRoom>();
  const state = useCollabRoom(room);
  const [following, follow] = useState("");
  const currentFollow = useRef("");
  const handledSelection = useRef<string>();
  const followSelection = useCallback((id?: string) => {
    // Presence snapshots also repeat the peer's current selection on unrelated updates.
    if (id === handledSelection.current) return;
    // A dirty task or an unloaded target can be retried on a later presence update.
    handledSelection.current = id && onOpen(id) ? id : undefined;
  }, [onOpen]);
  const [followEnded, setFollowEnded] = useState(false);
  const [activity, setActivity] = useState<string[]>([]);
  useLayoutEffect(() => {
    activeRoom.current = room;
    // A replacement can have the same scope key without carrying the old room's departure event.
    const session = currentFollow.current;
    const peer = session ? room.presence().find(peer => peer.session === session) : undefined;
    if (peer?.selection?.[0] !== handledSelection.current) handledSelection.current = undefined;
    if (session && !peer) {
      currentFollow.current = "";
      follow("");
      setFollowEnded(true);
    }
    return () => { activeRoom.current = undefined; };
  }, [room]);
  useEffect(
    () =>
      room.subscribe("presence", (e) => {
        if (activeRoom.current !== room) return;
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
      }),
    [room, followSelection],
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
  // It stands in the board's head line and keeps to it: the list of activity opens over the board.
  const pill = (state.status === "offline" && !offlineSaid) || state.status === "access-removed" || state.status === "closed";
  const canFollow = state.peers.length > 0 || !!following || followEnded;
  if (!pill && !canFollow && !activity.length) return null;
  return (
    <div class="tb-team">
      {pill && <CollabStatusPill
        scope={room.scope}
        status={state.status}
        peers={state.peers}
      />}
      <CollabAvatarStack peers={state.peers} />
      {canFollow && <select
        class="inp sm collab-follow"
        aria-label="Follow teammate"
        value={following}
        onChange={(e) => {
          if (activeRoom.current !== room) return;
          const id = e.currentTarget.value;
          currentFollow.current = id;
          handledSelection.current = undefined;
          follow(id);
          setFollowEnded(false);
          const peer = state.peers.find((p) => p.session === id);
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
      {followEnded && <span class="tb-team-said muted" role="status" title="Stopped following. Choose them again to keep following.">Stopped following. Choose them again to keep following.</span>}
      {activity.length > 0 && <details class="collab-disclosure"
        onKeyDown={(e) => { if (e.key !== "Escape" || !e.currentTarget.open) return; e.stopPropagation(); e.currentTarget.open = false; e.currentTarget.querySelector("summary")?.focus(); }}
        onFocusOut={(e) => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) e.currentTarget.open = false; }}>
        <summary title="Recent activity"><Icon name="history" size={13} /> <span>Recent activity</span></summary>
        {activity.length ? (
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
          <ul class="tb-team-log" aria-label="Recent activity" tabIndex={0}>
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
  people = [],
  onOpen,
  defaultOpen = false,
  onClosed,
}: {
  account: string;
  org: string;
  /** The people the board knows, to name who a mention points at. */
  people?: readonly { id: string; name: string }[];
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
        if (!item.readAt) setNotice("Asked Mini to show the other board beside this one. This stays unread until you open the mention from that board.");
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
      if (active()) setError(e instanceof Error ? e.message : String(e));
    } finally { scope.marking.delete(item.id); }
  };
  return (
    <details ref={disclosure} class="collab-disclosure set-disc tb-mentions" onToggle={(e) => { const now = e.currentTarget.open; setOpen(now); if (!now) onClosed?.(); }} open={open}>
      <summary>Mentions</summary>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {loading && items === null && <p role="status">Checking mentions…</p>}
      {loadError && <>
        <p role="alert">Could not load mentions. {items?.length ? "Showing the last confirmed mentions. " : ""}{loadError}</p>
        <button type="button" class="btn sm" disabled={loading} onClick={() => void refresh()}>Retry mentions</button>
      </>}
      {items?.length === 0 && !loadError && !loading && <p>No mentions yet.</p>}
      {items?.some(item => item.kind === "message") && <p class="muted">To open a message mention, go to Home → Needs you in Portal and choose Open message.</p>}
      {items?.map((item) => (
        <p key={item.id} class="tb-mention-row">
          <span aria-hidden="true"><Avatar name={notificationWords(item).who || "?"} size={20} /></span>
          <span class="tb-mention-text" id={`tb-mention-${item.id}`}>
            <b>{notificationWords(item).who}</b>
            {item.kind === "message" ? ` ${notificationWords(item).action} a message: ` : item.kind === "task" ? ": " : ` ${notificationWords(item).action}: `}
            <MentionText text={item.body ?? ""} people={people} />
            {!item.readAt && <span class="tb-mention-new">{readUpdateSent(item) ? " · Read update sent; status not yet confirmed" : " · Unread"}</span>}
          </span>
          {item.kind !== "message" && <button type="button" class="btn sm" aria-describedby={`tb-mention-${item.id}`} onClick={() => void openTask(item)}>Open task</button>}
        </p>
      ))}
    </details>
  );
}
