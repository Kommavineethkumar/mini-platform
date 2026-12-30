// "Check these cards": the cards the Agent made from a note, an article or a PDF, before any of them is kept (suggest.ts). Each stands
// with the words it is from, so it can be checked without opening the source, and one press opens the source there.
import { Button, Checkbox, EmptyPanel, ErrorNote, IconButton, Select, Skeleton, useDelayed } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { call, openSource, words } from "./api";
import { counted } from "./days";
import type { DeckRow, Pair } from "./decks";
import { EditCard } from "./dialogs";
import { Top, useEscape, Words } from "./parts";
import { kindWord, sourceOf, sourceTitle } from "./source";
import type { SuggestRow, Waiting } from "./suggest";
import { waitingWords } from "./suggest";
import type { Look } from "./suggestRun";

/** On the list of decks and on a deck's page: cards wait to be checked. The newest first; the next ones show when it is done with. */
export function WaitingLine({ waiting, onCheck }: { waiting: readonly Waiting[]; onCheck: (id: string) => void }) {
  const [first] = waiting;
  if (!first) return null;
  const more = waiting.length - 1;
  return (
    <div class="news waiting">
      <p role="status">{`${waitingWords(first)} from `}<Words>{`“${first.title}”`}</Words>{` to check.${more ? ` Cards from ${counted(more, "other source")} wait too.` : ""}`}</p>
      <Button onClick={() => onCheck(first.id)}>Check cards</Button>
    </div>
  );
}

const HEADS = { new: "New cards", change: "Cards that change", gone: "" } as const;
/** Ticked from the start: what is safe to keep. A number the source does not have, and a card in the person's own words, wait for their tick. */
const fits = (r: SuggestRow) => r.kind !== "gone" && !r.odd?.length && !r.was?.yours;
const NEW_NAME = "";

export function SuggestView({ id, decks, tell, refresh, onTouched, onLeave, onKept, onAgain }: { id: string; decks: readonly DeckRow[]; tell: Tell; refresh: () => Promise<void>; /** Whether something here was changed and is not kept yet. */ onTouched: (on: boolean) => void; onLeave: () => void; onKept: (deck: string) => void; /** They wait again: Undo was pressed. */ onAgain: () => void }) {
  const [data, setData] = useState<Look | null>(null), [error, setError] = useState("");
  const [off, setOff] = useState<ReadonlyMap<number, boolean>>(new Map()), [edits, setEdits] = useState<ReadonlyMap<number, Pair>>(new Map());
  const [to, setTo] = useState<string | null>(null), [editing, setEditing] = useState<SuggestRow | null>(null);
  const busy = useRef(false), slow = useDelayed(!data);
  useEscape(onLeave);
  useEffect(() => {
    let live = true;
    call("flashcards.suggested.get.v1", { id }).then((d) => { if (live) setData(d); }, (e: unknown) => { if (live) setError(words(e)); });
    return () => { live = false; };
  }, [id]);
  const rows = data?.rows ?? [], ticked = (r: SuggestRow) => off.get(r.n) ?? fits(r);
  const chosen = useMemo(() => rows.filter(ticked), [rows, off]);
  const touched = to !== null || edits.size > 0 || rows.some((r) => ticked(r) !== fits(r));
  useEffect(() => { onTouched(touched); return () => onTouched(false); }, [touched]);
  const top = <Top title="Check these cards" back={{ label: "All decks", go: onLeave }} />;
  if (!data) return <div class="column">{top}{error ? <><ErrorNote error={error} /><div><Button onClick={onLeave}>Go to your decks</Button></div></> : slow && <><Skeleton height={72} radius={8} /><Skeleton height={72} radius={8} /></>}</div>;
  if (!rows.length) return <div class="column">{top}<EmptyPanel title="Nothing is left to check" body="The cards these were about are no longer there." action={{ label: "Go to your decks", onClick: onLeave }} /></div>;

  const { source } = data, what = kindWord(source), adds = rows.some((r) => r.kind === "new");
  const deck = to ?? data.deck.id ?? NEW_NAME, there = decks.find((d) => d.id === deck);
  const out = chosen.filter((r) => r.kind === "gone").length, kept = chosen.length - out;

  /** `none`: nothing is ticked, and the cards that are there stay as they are. */
  async function finish(none: boolean) {
    if (busy.current) return;
    busy.current = true;
    try {
      const items = none ? [] : chosen.map((r) => ({ n: r.n, ...edits.get(r.n) }));
      const r = await call("flashcards.suggested.keep.v1", { id, deck: deck || data?.deck.name, items });
      const back = async () => { const { stayed } = await call("flashcards.suggested.undo.v1", { id }); onAgain(); if (stayed) tell(`${counted(stayed, "card")} you changed or reviewed since ${stayed === 1 ? "was" : "were"} left as ${stayed === 1 ? "it is" : "they are"}.`); };
      await refresh();
      const did = [r.added && `Added ${counted(r.added, "card")} to ${r.deck.name}`, r.changed && `${r.added ? "changed" : "Changed"} ${counted(r.changed, "card")}`, r.removed && `${r.added || r.changed ? "took out" : "Took out"} ${r.removed}`].filter(Boolean).join(", ");
      if (r.deck.id && !none) onKept(r.deck.id); else onLeave();
      tell(did ? `${did}.` : none && adds ? "Discarded. None of these cards was added." : "Your cards stay as they are.", back);
    } catch (e) { setError(words(e)); }
    busy.current = false;
  }

  const row = (r: SuggestRow) => {
    const now = edits.get(r.n) ?? r, at = sourceOf(source, r.quote, r.page), odd = edits.has(r.n) ? undefined : r.odd;
    return (
      <li key={r.n} class="suggested" data-off={ticked(r) ? undefined : ""}>
        <Checkbox checked={ticked(r)} onChange={(v) => setOff(new Map(off).set(r.n, v))} label={<><span class="sr-only">{r.kind === "gone" ? "Take out: " : "Keep: "}</span><Words lines>{now.front}</Words></>} />
        {r.kind !== "gone" && <IconButton icon="edit" label={`Edit ${now.front}`} onClick={() => setEditing({ ...r, ...now })} />}
        <div class="says">
          <Words lines>{now.back}</Words>
          {r.kind === "change" && r.was && (r.was.front !== now.front || r.was.back !== now.back) && <p class="muted">Now: {r.was.front !== now.front && <><Words>{r.was.front}</Words>{": "}</>}<Words>{r.was.back}</Words></p>}
          {!!odd?.length && <p class="warn">{`${odd.map((o) => `“${o}”`).join(" and ")} ${odd.length === 1 ? "is" : "are"} not in the ${data.checked ? what : "words below"}. Check it before you keep this card.`}</p>}
          {r.was?.yours && r.kind !== "gone" && <p class="warn">You wrote or changed this card yourself. Tick it to use the new words.</p>}
          {r.was?.where && <p class="muted">{`In ${r.was.deckName}, shared with ${r.was.where}: it changes for everyone there.`}</p>}
          {r.quote && <blockquote><Words>{r.quote}</Words>{r.kind !== "gone" && at && <> <Button kind="ghost" size="sm" label={`See it in the ${what}: ${now.front}`} onClick={() => openSource(at, tell)}>{r.page ? `See page ${r.page}` : `See it in the ${what}`}</Button></>}</blockquote>}
        </div>
      </li>
    );
  };
  const groups = (["new", "change", "gone"] as const).map((kind) => ({ kind, rows: rows.filter((r) => r.kind === kind) })).filter((g) => g.rows.length);
  return (
    <div class="column">
      {top}
      <div class="news">
        <p>{`From the ${what} `}<Words>{`“${sourceTitle(source)}”`}</Words>{data.checked ? ". Tick the ones to keep." : `. Mini could not read the ${what} again, so compare each card with the words below it.`}</p>
        <Button size="sm" onClick={() => openSource(source, tell)}>{`Open the ${what}`}</Button>
      </div>
      {adds && (
        <Select label="Add them to" value={deck} onChange={setTo} options={[...(data.deck.id ? [] : [{ value: NEW_NAME, label: `${data.deck.name} (new deck)` }]), ...decks.map((d) => ({ value: d.id, label: d.team ? `${d.name}, shared with ${d.team.where}` : d.name }))]}
          hint={there?.team ? `Everyone in ${there.team.where} who has this deck gets them, without the link to your ${what}.` : undefined} />
      )}
      {groups.map((g) => (
        <section key={g.kind} class="block" aria-label={HEADS[g.kind] || `No longer in the ${what}`}>
          {(groups.length > 1 || g.kind !== "new") && <h2>{HEADS[g.kind] || `No longer in the ${what}`}</h2>}
          {g.kind === "gone" && <p class="muted">Tick a card to take it out. The others stay as they are.</p>}
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="suggestions">{g.rows.map(row)}</ul>
        </section>
      ))}
      <div class="do sticky">
        <Button kind="primary" disabled={!chosen.length} onClick={() => finish(false)}>{kept || !out ? `Keep ${counted(kept, "card")}${out ? `, take out ${out}` : ""}` : `Take out ${counted(out, "card")}`}</Button>
        <Button kind="ghost" onClick={() => finish(true)}>{adds ? "Discard all" : "Leave my cards as they are"}</Button>
        <ErrorNote error={error} />
      </div>
      {editing && <EditCard card={editing} single onClose={() => setEditing(null)} onSave={async (sides) => { setEdits(new Map(edits).set(editing.n, sides)); setOff(new Map(off).set(editing.n, true)); setEditing(null); }} />}
    </div>
  );
}
