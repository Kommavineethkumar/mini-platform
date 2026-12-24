// The line at the foot of a pane while the command in it keeps running and has printed an error (Labs, What to do after a command
// fails): what it printed, Go to the line, Ask the Agent, Dismiss. The same line, box and rules as after a failure
// (afterFailBar.tsx), which draws it. One line however many there are, and the same error printed again only counts up.
import { Button, Icon, IconButton, useKeepClear } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useRef } from "preact/hooks";
import { countWords, flat } from "./problems";
import { maskedText } from "./secretCover";
import type { ServerSaid } from "./serverErrors";

export interface ServerNow { said: ServerSaid; dismiss(): void }

/** "The server printed an error", "… an error 12 times", "… 3 errors". `quiet`: without the count, for a screen reader. */
export function serverWords({ found, times, server }: Pick<ServerSaid, "found" | "times" | "server">, quiet = false): string {
  const what = found.errors === 1 && !found.more ? "an error" : countWords(found);
  return `The ${server ? "server" : "running command"} printed ${what}${times > 1 && !quiet ? ` ${times} times` : ""}`;
}

export function ServerLine({ said, at, canAsk, cover, onStart, onOpen, onAsk, onClose }: { said: ServerSaid; /** The one opened last, -1 for none. */ at: number; canAsk: boolean; cover: boolean; onStart(): void; onOpen(): void; onAsk(): void; onClose(): void }) {
  const line = useRef<HTMLElement | null>(null);
  useKeepClear(mini.ui, () => line.current);
  const all = flat(said.found), i = at + 1 < all.length ? at + 1 : 0, next = all[i];
  if (!next) return null;
  const words = serverWords(said), message = cover ? maskedText(next.problem.message) : next.problem.message, several = all.length > 1 && at >= 0;
  return (
    <section ref={(e) => { line.current = e; }} class="after-line" aria-label="From the command that is running">
      <button type="button" class="after-said" data-kind="danger" title={`${words}. Show where the command started.`} aria-label={`${words}. Show where the command started`} onClick={onStart}><Icon name="danger" size={12} /><span class="after-words">{words}</span></button>
      <span class="sr-only" role="status">{serverWords(said, true)}</span>
      <Button size="sm" onClick={onOpen} title={`${next.file.name}, line ${next.problem.line}: ${message}`} label={several ? `Go to error ${i + 1} of ${all.length}` : "Go to the line"}>{several ? `Next: ${i + 1} of ${all.length}` : "Go to the line"}</Button>
      <span class="after-why" title={message}>{message}</span>
      <span class="after-acts">
        {canAsk && <Button size="sm" kind="ghost" icon="agent" label="Ask the Agent" title="Ask the Agent about it. Nothing is sent until you send it" onClick={onAsk}><span class="after-fold">Ask the Agent</span></Button>}
        <IconButton icon="x" label="Dismiss" size={14} onClick={onClose} />
      </span>
    </section>
  );
}
