// Tag a bot on the board: the strip at the top of Comments that lists the bots added to this board, adds one of mine
// (with an optional purpose, so one bot can be on a board twice for different jobs), and removes one. Also the list of
// bots the comment composer offers after `@`. Shown only while the Canvas Labs switch `labsTagBots` is on.
import { useState } from "preact/hooks";
import { Button, ErrorNote, IconButton } from "@mini/kit";
import { MAX_PURPOSE, botLabel, botUnavailable, suggestBots, tagQuery, type BoardBot, type MyBot } from "./boardBots";
import type { BoardBotsView } from "./useBoardBots";

export function BoardBotsBar({ view, readOnly }: { view: BoardBotsView; readOnly: boolean }) {
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState("");
  const [purpose, setPurpose] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const open = () => { setAdding(true); setProblem(null); if (view.mine === null) view.listMine(); };
  const chosen = view.mine?.find((b) => b.id === pick) ?? view.mine?.find((b) => !botUnavailable(b));
  const add = async () => {
    if (!chosen) return;
    const why = await view.add(chosen, purpose);
    if (why) { setProblem(why); return; }
    setPurpose(""); setAdding(false); setProblem(null);
  };
  return (
    <section class="fb-bots" aria-label="Bots on this board">
      <div class="fb-bots-row">
        <span class="fb-bots-title">Bots on this board</span>
        {view.bots.map((b) => (
          <span key={b.key} class="fb-bot" title={`Type @${botLabel(b)} in a comment to tag it`}>
            @{botLabel(b)}
            <IconButton icon="x" label={`Remove ${botLabel(b)} from this board`} onClick={() => void view.remove(b.key)} />
          </span>
        ))}
        {!adding && <Button size="sm" kind="ghost" icon="plus" onClick={open}>Add a bot</Button>}
      </div>
      {adding && (
        <form class="fb-bots-add" aria-label="Add a bot to this board" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          {view.mine === null && <p class="chat-note" role="status">Listing your bots…</p>}
          {view.mine !== null && !view.mine.length && !view.mineError && <p class="chat-note">You have no bots yet. Make one in Agent › Bots, with a mention trigger, and add it here.</p>}
          {!!view.mine?.length && <>
            <label class="chat-input">Bot
              <select value={chosen?.id ?? ""} onChange={(e) => setPick((e.currentTarget as HTMLSelectElement).value)}>
                {view.mine.map((b: MyBot) => {
                  const why = botUnavailable(b);
                  return <option key={b.id} value={b.id} disabled={!!why}>{b.title}{why ? ` (${why})` : ""}</option>;
                })}
              </select>
            </label>
            <label class="chat-input">For (optional)
              <input type="text" value={purpose} maxLength={MAX_PURPOSE} placeholder="design crits"
                onInput={(e) => setPurpose((e.currentTarget as HTMLInputElement).value)} />
            </label>
          </>}
          <ErrorNote error={view.mineError ?? problem} />
          <Button size="sm" kind="ghost" onClick={() => { setAdding(false); setProblem(null); }}>Cancel</Button>
          <Button type="submit" size="sm" kind="primary" disabled={!chosen}>Add</Button>
        </form>
      )}
      <p class="chat-note">{view.bots.length
        ? readOnly
          ? "Your access to this canvas is view only, so you can't tag bots here."
          : "Type @ in a comment to tag one. Only comments you write start your bots, and each answer is posted in its thread for everyone on this board to read."
        : "Add one of your bots, then tag it with @ in a frame comment and it answers in the thread."}</p>
    </section>
  );
}

/** The bots that match the `@word` before the caret, or nothing when no `@word` is being typed. */
export function tagChoices(tags: readonly BoardBot[] | undefined, text: string, caret: number): { at: { start: number; query: string }; bots: BoardBot[] } | null {
  if (!tags?.length) return null;
  const at = tagQuery(text, caret);
  if (!at) return null;
  const bots = suggestBots(tags, at.query);
  return bots.length ? { at, bots } : null;
}

export function TagList({ bots, active, onPick }: { bots: readonly BoardBot[]; active: number; onPick(b: BoardBot): void }) {
  return (
    <ul class="fb-taglist" aria-label="Bots to tag">
      {bots.map((b, i) => (
        <li key={b.key}>
          <button type="button" class="fb-tag" tabIndex={-1} aria-current={i === active ? "true" : undefined}
            onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(b)}>@{botLabel(b)}</button>
        </li>
      ))}
    </ul>
  );
}
