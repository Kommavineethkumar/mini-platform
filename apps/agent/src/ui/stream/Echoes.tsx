// Labs · Stream: Echoes (core/stream/echoes.ts), the view's side. Under a companion's reply, a link to each earlier entry it
// points back at, showing that entry's own words and when you wrote it; under the earlier entry, a line saying it came up again
// and where. Either jumps to the other entry. Nothing is drawn for a note the stream does not have, nor, in a Room, for one
// written in another Room (`tools.reach`, Customs).
import { Icon } from "@mini/kit";
import { writtenWhen } from "../../core/stream/days";
import { echoesIn, excerpt, type Backlink } from "../../core/stream/echoes";
import type { StreamTools } from "./Stream";

/** Under a reply: links to the earlier entries it points back at. `text` is the reply's summary and text as stored. */
export function EchoLinks({ text, noteId, tools }: { text: string; noteId: string; tools: StreamTools }) {
  const echoes = echoesIn(text, tools.reach, noteId).flatMap(({ noteId: id }) => {
    const entry = tools.reach.get(id);
    if (!entry) return [];
    const when = writtenWhen(entry.createdAt, tools.now);
    const words = excerpt(entry.body) || "Empty note";
    return [{ id, when, words, name: `Go to what you wrote ${when}: ${words}` }];
  });
  if (!echoes.length) return null;
  return (
    <ul class="st-echoes" aria-label={echoes.length === 1 ? "Points back to 1 earlier entry" : `Points back to ${echoes.length} earlier entries`}>
      {echoes.map((echo) => {
        const { id, when, words, name } = echo;
        // Disambiguate only equal, visible labels from reachable notes, without adding private words or IDs.
        const matching = echoes.filter((other) => other.name === name);
        const position = matching.length > 1 ? `, ${matching.indexOf(echo) + 1} of ${matching.length}` : "";
        return (
          <li key={id}>
            <button type="button" class="st-echo" aria-label={name + position} onClick={() => tools.jump(id)}>
              <Icon name="history" size={13} />
              <span class="st-echo-text">{words}</span>
              <span class="st-echo-when">{when}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Under an earlier entry: where it came up again, by which companion. */
export function Backlinks({ list, tools }: { list: readonly Backlink[]; tools: StreamTools }) {
  const shown = list.flatMap((b) => {
    const from = tools.reach.get(b.fromNoteId);
    return from ? [{ b, when: writtenWhen(from.createdAt, tools.now) }] : [];
  });
  if (!shown.length) return null;
  const counts = new Map<string, number>();
  const seen = new Map<string, number>();
  for (const { when } of shown) counts.set(when, (counts.get(when) ?? 0) + 1);
  return (
    <ul class="st-backlinks" aria-label="Came up again">
      {shown.map(({ b, when }) => {
        const total = counts.get(when) ?? 1;
        const ordinal = (seen.get(when) ?? 0) + 1;
        seen.set(when, ordinal);
        const position = total > 1 ? `, ${ordinal} of ${total}` : "";
        return (
          <li key={`${b.fromNoteId}:${b.botId}`} class="st-backlink">
            <Icon name="history" size={13} />
            <span>{`${b.botName} brought this up again under what you wrote ${when}.`}</span>
            <button type="button" class="st-link-btn" aria-label={`Go there: what you wrote ${when}${position}`} onClick={() => tools.jump(b.fromNoteId)}>Go there</button>
          </li>
        );
      })}
    </ul>
  );
}
