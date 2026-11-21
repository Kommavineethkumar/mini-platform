import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import {
  CollabAvatarStack,
  CollabStatusPill,
  Section,
  Button,
  useCollabRoom,
} from "@mini/kit";
import type { CollabRoom } from "@mini/sdk";
import { notificationWords, type OrgNotification } from "@mini/types";
import { notifications, readNotification } from "../portal";
import { useLive, useSession } from "../session";
import { bare } from "../util";
import { openBoard } from "./Projects";
import { BlockedEscalation } from "./BlockedEscalation";

export function CollaborationInbox() {
  const s = useSession();
  const org = bare(s.org.id);
  const [items, setItems] = useState<OrgNotification[]>([]);
  const [error, setError] = useState("");
  const [room, setRoom] = useState<CollabRoom<unknown, unknown> | null>(null);
  const state = useCollabRoom(room);
  const refresh = () =>
    notifications(org)
      .then(setItems)
      .catch((e) => setError(String(e)));
  useEffect(() => {
    void refresh();
    if (!mini.collab) return;
    let generation = 0;
    let opened: CollabRoom<unknown, unknown> | null = null;
    const open = async () => {
      const current = ++generation;
      try {
        const next = await mini.collab.room("portal");
        if (current !== generation) {
          next.close();
          return;
        }
        opened?.close();
        opened = next;
        setRoom(next);
      } catch {
        /* Presence is optional. */
      }
    };
    const off = mini.collab.onScope(() => void open());
    void open();
    return () => {
      generation++;
      off();
      opened?.close();
    };
  }, [org]);
  useLive(["tasks"], () => void refresh());
  return (
    <Section
      title="Mentions inbox"
      sub="Mentions of you, and tasks assigned to you or your bots, across your organisation."
    >
      {room && (
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <CollabStatusPill
            scope={room.scope}
            peers={state.peers}
            status={state.status}
          />
          <CollabAvatarStack peers={state.peers} />
        </div>
      )}
      <BlockedEscalation org={org} routedToMe />
      {error && <p role="alert">{error}</p>}
      {items.length === 0 && (
        <p class="muted">
          You're all caught up. Mention a teammate with @ in a task comment.
        </p>
      )}
      {items.map((item) => (
        <div key={item.id} class="portal-row">
          <div style={{ flex: 1 }}>
            <b>{notificationWords(item).who}</b> {notificationWords(item).action} <b>{item.title}</b>
            {(item.kind === "task" || item.kind === "message") && <p>{item.body}</p>}
          </div>
          <Button
            size="sm"
            onClick={() => {
              // A mention in a message opens its thread at that message, here in Portal's Messages.
              if (item.kind === "message") s.go("messages", { conversation: item.conversationId, message: item.messageId });
              else openBoard(s, { workspaceId: item.workspaceId ?? "", projectId: item.projectId, task: item.taskId });
              void readNotification(org, item.id).then(refresh);
            }}
          >
            {item.kind === "message" ? "Open message" : "Open thread"}
          </Button>
          {!item.readAt && <span aria-label="Unread">●</span>}
        </div>
      ))}
    </Section>
  );
}
