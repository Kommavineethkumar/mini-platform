// Cards that wait for an answer (wanted.ts): the line on the deck's page, and the dialog that goes through them one by one.
import { mini } from "@mini/sdk";
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { addAll, takeBack, words } from "./api";
import { counted } from "./days";
import { pairProblem, tidy } from "./decks";
import { focusField, SideField, Words } from "./parts";
import type { Ways } from "./useWays";
import type { Wanted } from "./wanted";

export function WantedLine({ wanted, me, mayWrite, onOpen }: { wanted: readonly Wanted[]; me: string; mayWrite: boolean; onOpen: () => void }) {
  const first = wanted[0], [can, setCan] = useState(false);
  useEffect(() => mini.shared?.onInfo?.((info) => setCan(info.available)), []);
  if (!first) return null;
  const own = first.from === me, same = wanted.every((w) => w.from === first.from), n = wanted.length;
  return (
    <div class="news">
      <p role="status">{!same ? `${counted(n, "card")} need an answer.` : <>{own ? "You ask" : <><bdi>{first.who}</bdi> asks</>}{n === 1 ? " for the answer to a card." : ` for the answers to ${counted(n, "card")}.`}</>}</p>
      {/* Mini's discussion of the deck, where naming a teammate sends them the way here. */}
      {mayWrite && <span class="do">{own && same && can && <Button size="sm" kind="ghost" onClick={() => mini.shared?.discuss()}>Ask someone</Button>}
        <Button size="sm" onClick={onOpen}>{own ? (n === 1 ? "Show it" : "Show them") : n === 1 ? "Answer it" : "Answer them"}</Button></span>}
    </div>
  );
}

/** One card after the other: the front that somebody left, and room for its back. */
export function AnswerCards({ deck, wanted, ways, tell, refresh, onClose }: { deck: string; wanted: readonly Wanted[]; ways: Ways; tell: Tell; refresh: () => Promise<void>; onClose: () => void }) {
  const [card, setCard] = useState<Wanted | undefined>(wanted[0]), [back, setBack] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const at = wanted.findIndex((w) => w.id === card?.id), gone = at < 0 && !busy, others = wanted.filter((w) => w.id !== card?.id);
  // The next one is ready to be written.
  useEffect(() => { focusField(form.current, 0); }, [card?.id]);
  // Its field is gone with it, so the focus goes on to the button.
  useEffect(() => { if (gone) [...(form.current?.closest("[role=dialog]")?.querySelectorAll("button") ?? [])].at(-1)?.focus(); }, [gone]);
  if (!card) return null;
  const own = card.from === ways.me;

  /** On to the one after this, from the last to the first; without any the dialog has nothing more to ask. */
  function next() {
    const to = wanted.slice(at + 1)[0] ?? others[0];
    setBack(""); setError("");
    if (to) setCard(to); else onClose();
  }
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try { await work(); next(); } catch (e) { setError(words(e)); }
    setBusy(false);
    await refresh();
  }
  const save = (w: Wanted) => {
    const pair = { front: w.front, back: tidy(back) }, problem = pair.back ? pairProblem(pair) : "Write the answer first.";
    if (problem) { setError(problem); focusField(form.current, 0); return; }
    void run(async () => {
      // Off the list first: when that cannot be sent, nothing has happened and the answer is still in the field.
      const undo = await ways.unwant(w), added = await addAll(deck, [pair], false).catch(async (e) => { await undo(); throw e; });
      ways.did("answered a question");
      tell(`Added for everyone in ${ways.place}.`, async () => { await takeBack(added.undo); await undo(); });
    });
  };
  const away = (w: Wanted) => run(async () => { const undo = await ways.unwant(w); tell("You no longer ask for it.", undo); });

  return (
    <Dialog title={own ? "You ask for this answer" : "Do you know the answer?"} sub={wanted.length > 1 && !gone ? `${at + 1} of ${wanted.length}` : undefined} width={420} onClose={onClose}
      footer={gone ? <Button kind="primary" onClick={next}>{others.length ? "Next card" : "Close"}</Button> : <>
        {own && <Button onClick={() => void away(card)}>Take it back</Button>}
        {others.length > 0 ? <Button onClick={next}>Skip</Button> : !own && <Button onClick={onClose}>Cancel</Button>}
        <Button kind="primary" onClick={() => save(card)}>Add card</Button>
      </>}>
      <div class="form" ref={form}>
        <div class="asked-card">
          <Words lines>{card.front}</Words>
          {!own && <span class="muted"><bdi>{card.who}</bdi> asks</span>}
        </div>
        {gone ? <p role="status">This card no longer needs an answer.</p>
          : <SideField label="Back" value={back} onInput={(v) => { setBack(v); setError(""); }} rows={3} onEnter={() => save(card)} />}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
