import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type CollabRoom } from "@mini/sdk";
import { notificationWords, type OrgNotification } from "@mini/types";
import { CollabAvatarStack, CollabStatusPill, useCollabRoom } from "@mini/kit";
import { bare } from "./core";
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
interface BoardCollaborationProps {
  room: CollabRoom<unknown, unknown> | null;
  openId: string | null;
  onOpen(id: string): void;
}

export function BoardCollaboration({ room, ...props }: BoardCollaborationProps) {
  if (!room) return null;
  return <BoardPeople key={room.scope.key} room={room} {...props} />;
}

function BoardPeople({ room, openId, onOpen }: BoardCollaborationProps & { room: CollabRoom<unknown, unknown> }) {
  const state = useCollabRoom(room);
  const [following, follow] = useState("");
  const [activity, setActivity] = useState<string[]>([]);
  const peer = state.peers.find(p => p.session === following);
  const selected = peer?.selection?.[0];
  const last = useRef<{ session: string; task?: string }>();
  useEffect(() => {
    if (!peer) {
      last.current = undefined;
      if (following) follow("");
      return;
    }
    // A presence heartbeat must not reopen a dismissed task. A teammate
    // changing cards must never replace a task sheet with an unsaved draft.
    if (last.current?.session === following && last.current.task === selected) return;
    last.current = { session: following, task: selected };
    if (selected && !openId) onOpen(selected);
  }, [following, peer, selected, openId, onOpen]);
  useEffect(
    () =>
      room.subscribe("presence", (e) => {
        if (!e.joined.length && !e.left.length) return;
        setActivity((current) =>
          [
            ...e.joined.map((p) => `${p.name} joined the board`),
            ...e.left.map((p) => `${p.name} left the board`),
            ...current,
          ].slice(0, 20),
        );
      }),
    [room],
  );
  useEffect(
    () =>
      room.subscribe("change", (e) =>
        setActivity((current) =>
          [
            `${e.by?.name ?? "A teammate"} updated shared content`,
            ...current,
          ].slice(0, 20),
        ),
      ),
    [room],
  );
  useEffect(() => {
    const scope = room.scope;
    return mini.on("portal.event", (event) => {
      if (typeof event.action !== "string" || !event.action.startsWith("task."))
        return;
      if (event.account !== scope.account || typeof event.orgId !== "string" ||
          bare(event.orgId) !== bare(scope.orgId)) return;
      // The host reports bare IDs. Only display details from this board.
      if (scope.kind === "project") {
        if (typeof event.projectId !== "string" || bare(event.projectId) !== bare(scope.projectId)) return;
      } else if (event.projectId || typeof event.workspaceId !== "string" ||
                 bare(event.workspaceId) !== bare(scope.workspaceId)) return;
      const action = event.action;
      const detail =
        event.detail && typeof event.detail === "object" ? event.detail : {};
      const title = "title" in detail && typeof detail.title === "string" ? detail.title : "A task";
      setActivity((items) =>
        [
          `${title}: ${action.replace(/^task\./, "").replaceAll(".", " ")}`,
          ...items,
        ].slice(0, 20),
      );
    });
  }, [room]);
  return (
    <div
      style={{
        display: "flex",
        gap: "var(--sp-25)",
        alignItems: "center",
        flexWrap: "wrap",
      }}
    >
      <CollabStatusPill
        scope={room.scope}
        status={state.status}
        peers={state.peers}
      />
      <CollabAvatarStack peers={state.peers} />
      {state.peers.length > 0 && <select
        class="inp sm collab-follow"
        aria-label="Follow teammate"
        value={following}
        onChange={(e) => follow(e.currentTarget.value)}
      >
        <option value="">{following ? "Stop following" : "Follow teammate"}</option>
        {state.peers.map((p) => (
          <option key={p.session} value={p.session}>
            {p.name}
            {p.editing ? " · editing" : " · viewing"}
          </option>
        ))}
      </select>}
      <details class="collab-disclosure">
        <summary>Activity stream</summary>
        {activity.length ? (
          <ul>
            {activity.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        ) : (
          <p>Live board activity will appear here.</p>
        )}
      </details>
    </div>
  );
}

export function BoardMentions({
  account,
  org,
  onOpen,
}: {
  account: string;
  org: string;
  onOpen(id: string): void;
}) {
  const [items, setItems] = useState<OrgNotification[]>([]);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const scope = useMemo(() => ({ live: false, read: 0, marking: new Set<string>() }), [account, org, open]);
  const refresh = async () => {
    if (!scope.live) return;
    const read = ++scope.read;
    const current = () => scope.live && read === scope.read;
    try {
      const r = await mini.portal.request<{ notifications: typeof items }>(
        account, "GET", `orgs/${encodeURIComponent(org)}/notifications`,
      );
      if (current()) { setItems(r.notifications); setError(""); }
    } catch (e) { if (current()) setError(String(e)); }
  };
  useEffect(() => {
    if (!open) return;
    scope.live = true;
    void refresh();
    const off = onTaskChanges(() => void refresh(), { account, org });
    return () => { scope.live = false; off(); };
  }, [scope]);
  const openMention = async (item: OrgNotification) => {
    if (!scope.live) return;
    if (item.kind === "message") {
      mini.ui.openView({ app: "dev.mini.portal", view: "main", slot: "pane",
        params: { section: "messages", conversation: item.conversationId, message: item.messageId } });
    } else onOpen(item.taskId);
    if (item.readAt || scope.marking.has(item.id)) return;
    scope.marking.add(item.id);
    try {
      await mini.portal.request(account, "POST",
        `orgs/${encodeURIComponent(org)}/notifications/${encodeURIComponent(item.id)}/read`, {});
      await refresh();
    } catch (e) {
      if (scope.live) setError(String(e));
    } finally { scope.marking.delete(item.id); }
  };
  return (
    <details class="collab-disclosure" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Mentions inbox</summary>
      {error && <p role="alert">{error}</p>}
      {!items.length && <p>No mentions yet.</p>}
      {items.map((item) => (
        <p key={item.id}>
          <b>{notificationWords(item).who}</b>
          {item.kind === "task" || item.kind === "message" ? ": " : ` ${notificationWords(item).action}: `}
          {item.body}{" "}
          <button type="button" class="btn sm" onClick={() => void openMention(item)}>
            {item.kind === "message" ? "Open message" : "Open task"}
          </button>
          {!item.readAt && " · Unread"}
        </p>
      ))}
    </details>
  );
}
