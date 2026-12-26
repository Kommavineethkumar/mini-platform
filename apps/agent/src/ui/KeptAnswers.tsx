// The Kept list in the chat navigator (core/kept-answers.ts): the answers the person marked, newest first. A press opens the chat
// at that answer; the button beside it takes the mark off, with Undo (UndoNote.tsx).
import { ago, EmptyPanel, IconButton, ListRow } from "@mini/kit";
import { findKept, type KeptAnswer } from "../core/kept-answers";
import type { ConversationSummary } from "../core/types";
import { toastError } from "./common";
import type { Controller } from "./controller";

export function KeptAnswers({ c, kept, chats, query, onPicked, onAll, marked = 0 }: {
  c: Controller; kept: readonly KeptAnswer[]; chats: ReadonlyMap<string, ConversationSummary>; query: string; onPicked?: () => void; onAll: () => void; /** How many passages are highlighted in answers: their page is one press away. */ marked?: number;
}) {
  const all = kept.map((k) => ({ ...k, title: chats.get(k.chat)?.title ?? "" }));
  const rows = findKept(all, query);
  const highlights = marked > 0 && <ListRow icon="edit" title="Highlights" meta={marked.toLocaleString("en-US")} onClick={() => { c.set({ goPage: "highlights" }); onPicked?.(); }} />;
  if (all.length === 0) {
    return highlights || <EmptyPanel size="compact" icon="bookmark" announce title="No kept answers yet" body="Open the ⋯ menu under an answer and pick Keep this answer." action={{ label: "Show all chats", onClick: onAll }} />;
  }
  if (rows.length === 0) return <div class="ag-search-none"><div class="muted" role="status">No kept answer matches “{query}”.</div></div>;
  return (
    <>{!query && highlights}<ul class="ag-kept" aria-label="Kept answers">
      {rows.map((k) => (
        <li key={`${k.chat}:${k.item}`} class="ag-kept-row">
          <button type="button" class="hit" title="Open the chat at this answer" onClick={() => {
            void c.openKeptAnswer(k).catch((e: unknown) => toastError(c, e instanceof Error ? e.message : String(e)));
            onPicked?.();
          }}>
            <span class="ag-kept-text">{k.text}</span>
            <span class="s">{k.title} · {ago(k.at)}</span>
          </button>
          <IconButton icon="x" size={12} label={`Remove from kept answers: ${k.text.slice(0, 60)}`} onClick={() => { void c.unkeepAnswer(k).catch((e: unknown) => toastError(c, e instanceof Error ? e.message : String(e))); }} />
        </li>
      ))}
    </ul></>
  );
}
