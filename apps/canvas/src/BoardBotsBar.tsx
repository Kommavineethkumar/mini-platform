// Tag a bot on the board: the strip at the top of Comments that lists the bots added to this board, adds one of mine
// (with an optional purpose, so one bot can be on a board twice for different jobs), and removes one. Also the list of
// bots the comment composer offers after `@`. Shown only while the Canvas Labs switch `labsTagBots` is on.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, frameHidden, IconButton, useListMotion } from "@mini/kit";
import { MAX_PURPOSE, botLabel, botUnavailable, suggestBots, tagQuery, type BoardBot, type MyBot } from "./boardBots";
import type { BoardBotsView } from "./useBoardBots";

const ownsFocus = (source: HTMLButtonElement) => {
  const doc = source.ownerDocument;
  return doc.hasFocus() && !frameHidden(doc) && doc.activeElement === source;
};

export function BoardBotsBar({ view, readOnly, canEdit }: { view: BoardBotsView; readOnly: boolean; canEdit?(): boolean }) {
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState("");
  const [purpose, setPurpose] = useState("");
  const [composing, setComposing] = useState(false);
  const liveComposition = useRef(false);
  const compose = (next: boolean) => { liveComposition.current = next; setComposing(next); };
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const currentReadOnly = useRef(readOnly);
  currentReadOnly.current = readOnly;
  const writing = useRef(false);
  const editing = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const bot = useRef<HTMLSelectElement>(null);
  const reason = useRef<HTMLInputElement>(null);
  const canWrite = () => !currentReadOnly.current && (canEdit?.() ?? true);
  const openingFrom = useRef<{ trigger: HTMLButtonElement; cached: boolean }>();
  const open = (event: MouseEvent) => {
    if (!canWrite() || writing.current) return;
    const trigger = event.currentTarget as HTMLButtonElement;
    const cached = !view.mineError && !!view.mine?.some(candidate => !botUnavailable(candidate));
    openingFrom.current = ownsFocus(trigger) ? { trigger, cached } : undefined;
    editing.current = true;
    setAdding(true);
    setProblem(null);
    if (view.mine === null || view.mineError) view.listMine();
  };
  useLayoutEffect(() => {
    const source = openingFrom.current;
    openingFrom.current = undefined;
    const target = form.current;
    if (!source || !adding || !editing.current || !canWrite() || !target?.isConnected) return;
    const { trigger, cached } = source;
    const doc = target.ownerDocument;
    if (trigger.ownerDocument !== doc || !doc.hasFocus() || frameHidden(doc)) return;
    if (doc.activeElement && doc.activeElement !== trigger && doc.activeElement !== doc.body) return;
    // Keep focus in the form while its directory is unavailable. A later result must not place focus.
    const field = bot.current;
    const ready = cached && field?.isConnected && !field.disabled && !!field.value;
    (ready ? field : target).focus({ preventScroll: true });
  }, [adding]);
  const close = () => { compose(false); editing.current = false; setAdding(false); setProblem(null); };
  const chosen = pick ? view.mine?.find((b) => b.id === pick && !botUnavailable(b)) : view.mine?.find((b) => !botUnavailable(b));
  const add = async () => {
    if (!canWrite() || !editing.current || writing.current || liveComposition.current) return;
    const selected = view.mine?.find(b => b.id === bot.current?.value);
    if ((pick && !chosen) || !selected || botUnavailable(selected)) return;
    const submittedPurpose = reason.current?.value ?? "";
    writing.current = true;
    setPending(true); setProblem(null);
    try {
      const why = await view.add(selected, submittedPurpose);
      if (!canWrite()) return;
      if (why) { setProblem(why); return; }
      setPurpose(""); close();
    } catch (error) {
      if (canWrite()) setProblem(error instanceof Error ? error.message : String(error));
    } finally { writing.current = false; setPending(false); }
  };
  const remove = async (key: string) => {
    if (!canWrite() || writing.current) return;
    writing.current = true;
    setPending(true); setProblem(null);
    try { await view.remove(key); }
    catch (error) { if (canWrite()) setProblem(error instanceof Error ? error.message : String(error)); }
    finally { writing.current = false; setPending(false); }
  };
  const row = useRef<HTMLDivElement>(null);
  useListMotion(row, view.bots.map((b) => b.key));
  const tagHint = "Type @ in a comment to tag one. Only comments you write start your bots, and each answer is posted in its thread for everyone on this board to read.";
  // With bots on the board the chips already say how to tag them, so the longer sentence waits in the strip's title.
  const quiet = !readOnly && view.bots.length > 0;
  return (
    <section class="fb-bots" aria-label="Bots on this board" title={quiet ? tagHint : undefined}>
      <div ref={row} class="fb-bots-row">
        <span class="fb-bots-title sr-only">Bots on this board</span>
        {view.bots.map((b) => (
          <span key={b.key} data-flip-key={b.key} class="fb-bot" title={`Type @${botLabel(b)} in a comment to tag it`}>
            @{botLabel(b)}
            {!readOnly && <IconButton icon="x" label={`Remove ${botLabel(b)} from this board`} disabled={pending} onClick={() => void remove(b.key)} />}
          </span>
        ))}
        {!readOnly && !adding && <Button size="sm" kind="ghost" icon="plus" disabled={pending} onClick={open}>Add a bot</Button>}
      </div>
      {!readOnly && adding && (
        <form ref={form} class="fb-bots-add" aria-label="Add a bot to this board" tabIndex={-1} onSubmit={(e) => { e.preventDefault(); void add(); }}>
          {view.mine === null && <p class="chat-note" role="status">Listing your bots…</p>}
          {view.mine !== null && !view.mine.length && !view.mineError && <p class="chat-note">You have no bots yet. Make one in Agent › Bots, with a mention trigger, and add it here.</p>}
          {!!view.mine?.length && <>
            <label class="chat-input">Bot
              <select ref={bot} disabled={pending} value={chosen?.id ?? ""} onChange={(e) => setPick((e.currentTarget as HTMLSelectElement).value)}>
                {!chosen && <option value="" disabled>Choose a bot</option>}
                {view.mine.map((b: MyBot) => {
                  const why = botUnavailable(b);
                  return <option key={b.id} value={b.id} disabled={!!why}>{b.title}{why ? ` (${why})` : ""}</option>;
                })}
              </select>
            </label>
            <label class="chat-input">For (optional)
              <input ref={reason} type="text" readOnly={pending} value={purpose} maxLength={MAX_PURPOSE} placeholder="Design reviews"
                onCompositionStart={() => compose(true)} onCompositionEnd={(e) => { setPurpose(e.currentTarget.value); compose(false); }}
                onInput={(e) => setPurpose((e.currentTarget as HTMLInputElement).value)} />
            </label>
          </>}
          <ErrorNote error={view.mineError} />
          {view.mineError && <Button type="button" size="sm" kind="ghost" disabled={pending} onClick={(e) => {
            if (!canWrite() || !editing.current || writing.current) return;
            const source = e.currentTarget as HTMLButtonElement, target = form.current;
            const preserve = !!target?.contains(source) && ownsFocus(source);
            view.listMine();
            if (preserve && target?.isConnected && form.current === target && ownsFocus(source)) {
              target.focus({ preventScroll: true });
            }
          }}>Retry bot list</Button>}
          <Button size="sm" kind="ghost" disabled={pending} onClick={() => { if (!writing.current) close(); }}>Cancel</Button>
          <Button type="submit" size="sm" kind="primary" disabled={!chosen || pending || composing}>{pending ? "Adding…" : "Add bot"}</Button>
        </form>
      )}
      {!readOnly && <ErrorNote error={problem} />}
      {!quiet && (readOnly || !adding) && <p class="chat-note">{readOnly
        ? "Your access to this board is view only, so you can't tag bots here."
        : "Add one of your bots, then tag it with @ in a frame comment and it answers in the thread."}</p>}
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
