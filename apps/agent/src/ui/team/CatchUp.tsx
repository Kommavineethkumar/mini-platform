// What teammates shared since the last visit, read by this person's own agent: the newest few go along on one new chat, with the
// question about them in the message box. Nothing is sent until the person sends it. docs/design/agent-shared-chats.md
import { Button } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { shareWords } from "../../core/team/jobs";
import type { SharedChat, SharedCopy } from "../../core/team/shared";
import type { Controller } from "../controller";
import { messageBox } from "../keyFocus";
import type { TeamHost } from "./useTeamChats";

/** So many go along at once. Each has room to say something, and the message holds no more chips than this. */
export const TOGETHER = 6;

const plain = (n: number) => `${n} ${n === 1 ? "chat" : "chats"}`;

/** What is new to this person, newest first. Their own chats never are. */
export const news = (host: Pick<TeamHost, "rows" | "mark">): SharedChat[] => host.rows.filter((r) => host.mark(r));

/** Shown from two on: with one, reading it is quicker. */
export function CatchUp({ c, host, onOpenChat }: { c: Controller; host: TeamHost; onOpenChat: (id?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const all = news(host), some = all.slice(0, TOGETHER);
  const ends = useRef<AbortController>();
  useEffect(() => () => ends.current?.abort(), []);
  if (some.length < 2 && !busy) return null;
  const go = async () => {
    const stop = new AbortController();
    ends.current = stop;
    setBusy(true);
    setError("");
    const read = await Promise.allSettled(some.map(async (chat): Promise<{ chat: SharedChat; copy: SharedCopy }> => ({ chat, copy: await host.read(chat, stop.signal) })));
    if (stop.signal.aborted) return;
    setBusy(false);
    const got = read.flatMap((r) => r.status === "fulfilled" ? [r.value] : []), missed = some.length - got.length;
    if (!got.length) { setError(shareWords(read.find((r) => r.status === "rejected")?.reason)); return; }
    c.catchUp(got);
    onOpenChat();
    if (missed) try { c.mini.ui.toast(`${plain(missed)} couldn't be read, so ${missed === 1 ? "it was" : "they were"} left out`); } catch { /* outside the shell */ }
    requestAnimationFrame(() => messageBox()?.focus({ preventScroll: true }));
  };
  return <div class="tc-catch">
    <Button size="sm" icon="chat" disabled={busy || host.state !== "live"} title="They go along on a new chat of your own. Nothing is sent until you send it." onClick={() => void go()}>
      {busy ? `Reading ${plain(some.length)}…` : `Catch up on ${all.length > some.length ? `the ${some.length} newest chats` : `${some.length} new chats`}`}
    </Button>
    {error && <p class="tc-quiet" role="alert">{error}</p>}
  </div>;
}
