// Says for the chats their owner chose, while this Agent is open, that their agent is working, waits for them, or has finished.
// Nothing to see here. Its room is open only while there is something to say. docs/design/agent-shared-chats.md
import type { CollabScope } from "@mini/sdk";
import { useCollabRoom } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { say, type ListRoom } from "../../core/team/jobs";
import { AGAIN_MS, checkDoing, type DoingState, NOW_ROOM } from "../../core/team/now";
import { shownRunStatus } from "../childRequests";
import type { Controller, UiState } from "../controller";
import { useRoom } from "./rooms";

/** A step that asks and is answered at once says nothing, and neither does a state that lasts a moment. */
const SETTLE_MS = 1200;

/** How one of the person's own chats is doing, as its row in the side bar has it. */
function stateOf(s: UiState, chatId: string): DoingState | undefined {
  const sess = s.sessions[chatId];
  const status = sess?.running ? sess.waiting ? "running" : shownRunStatus(s, s.runs[sess.runId ?? ""]) ?? "running" : s.convs.find((x) => x.id === chatId)?.lastStatus;
  return status === "running" ? "working" : status === "waiting" ? "waiting" : undefined;
}

export function Beacon({ c, s, scope, tells }: { c: Controller; s: UiState; scope: CollabScope; /** The person's chats, by share. */ tells: Readonly<Record<string, string>> }) {
  /** What was last said of each share, and when. */
  const said = useRef(new Map<string, { is: DoingState; at: number }>());
  const [turn, setTurn] = useState(0);
  const now = Object.entries(tells).flatMap(([share, chat]): [string, DoingState][] => {
    const is = stateOf(s, chat);
    // Finished is only said after this device said that it was working.
    return is ? [[share, is]] : said.current.has(share) && said.current.get(share)?.is !== "finished" ? [[share, "finished"]] : [];
  });
  const wanted = now.map(([id, is]) => `${id}:${is}`).join(" ");
  const { room } = useRoom(c.mini, now.length ? NOW_ROOM : null, scope.key, checkDoing), live = useCollabRoom(room);
  const ready = !!room && live.status === "live" && !live.readOnly && !!scope.self?.id;
  useEffect(() => { for (const id of said.current.keys()) if (!(id in tells)) said.current.delete(id); }, [tells]);
  useEffect(() => {
    if (!ready || !scope.self) return;
    const me = { id: scope.self.id, name: (scope.self.name || "Someone").trim() || "Someone" };
    let current = true;
    const go = async () => {
      for (const [id, is] of now) {
        const last = said.current.get(id);
        if (last?.is === is && Date.now() - last.at < AGAIN_MS - 1000) continue;
        try { await say(room as unknown as ListRoom, me, id, is); } catch { continue; } // The next turn says it again.
        said.current.set(id, { is, at: Date.now() });
        if (!current) return;
      }
      if (now.some(([, is]) => is === "finished")) setTurn((n) => n + 1); // Nothing left to say closes the room.
    };
    const soon = setTimeout(() => void go(), SETTLE_MS), again = setInterval(() => void go(), AGAIN_MS);
    return () => { current = false; clearTimeout(soon); clearInterval(again); };
  }, [ready, room, wanted, turn]);
  return null;
}
