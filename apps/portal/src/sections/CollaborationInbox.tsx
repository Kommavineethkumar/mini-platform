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
import { notifications, readNotification, refreshExternalReview } from "../portal";
import { externalReviewWords } from "../externalReview";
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
            {item.externalReview && <ExternalReviewLine review={item.externalReview} onRefreshed={refresh} />}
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

/** The linked external item on an inbox row: open it at the source, see whether Mini is current, and what is whose. */
function ExternalReviewLine({ review, onRefreshed }: { review: NonNullable<OrgNotification["externalReview"]>; onRefreshed: () => void }) {
  const w = externalReviewWords(review, Date.now());
  const [busy, setBusy] = useState(false);
  const color = w.tone === "ok" ? "var(--ok, #1a7f37)" : w.tone === "warn" ? "var(--warn, #9a6700)" : "var(--muted, #6e7781)";
  return (
    <div class="muted" style={{ marginTop: 4, fontSize: 13 }} aria-label="Linked external review">
      <div>
        {w.label} · {w.upstream} ·{" "}
        {w.href ? <a href={w.href} target="_blank" rel="noopener noreferrer">{w.open} ↗</a> : <span>{w.open}</span>}
      </div>
      <div style={{ color }} role="status">
        {w.status}{" "}
        {review.state !== "disconnected" && (
          <Button size="sm" disabled={busy} onClick={() => {
            setBusy(true);
            void refreshExternalReview(review.id).catch(() => undefined).finally(() => { setBusy(false); onRefreshed(); });
          }}>
            Check now
          </Button>
        )}
      </div>
      <div>{w.mirrored}. {w.miniOwned}.</div>
    </div>
  );
}
