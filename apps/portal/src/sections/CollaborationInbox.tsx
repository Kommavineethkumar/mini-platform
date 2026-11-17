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
import {
  notifications,
  readNotification,
  type MentionNotification,
} from "../portal";
import { useLive, useSession } from "../session";
import { bare } from "../util";
import { openBoard } from "./Projects";

export function CollaborationInbox() {
  const s = useSession();
  const org = bare(s.org.id);
  const [items, setItems] = useState<MentionNotification[]>([]);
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
      sub="Comments that mention you across your organisation."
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
      {error && <p role="alert">{error}</p>}
      {items.length === 0 && (
        <p class="muted">
          You're all caught up. Mention a teammate with @ in a task comment.
        </p>
      )}
      {items.map((item) => (
        <div key={item.id} class="portal-row">
          <div style={{ flex: 1 }}>
            <b>{item.sender}</b> mentioned you in <b>{item.title}</b>
            <p>{item.body}</p>
          </div>
          <Button
            size="sm"
            onClick={() => {
              openBoard(s, {
                workspaceId: item.workspaceId,
                projectId: item.projectId,
                task: item.taskId,
              });
              void readNotification(org, item.id).then(refresh);
            }}
          >
            Open thread
          </Button>
          {!item.readAt && <span aria-label="Unread">●</span>}
        </div>
      ))}
    </Section>
  );
}
