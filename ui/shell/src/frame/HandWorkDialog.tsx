// Handing work over (docs/design/project-starters.md, "Hand over your work"): everything that is with somebody in a workspace or
// project, ticked, and the teammate who takes it on. Nothing moves until the button, which says what will. What somebody who left
// still has is handed on here too. The notice takes it back.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Empty, ErrorNote, Select, Skeleton, TextArea } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { canTakeOn } from "../state/handRecordsLogic";
import { WORDS_MAX, cleanNote, countOf, countWords, groupsOf, stayedWords, workOf, type Piece, type Who } from "../state/handWork";
import { canTakeBack, handWork, readWork, recordsOf, undoHand, type Taker, type Work } from "../state/handWorkDo";
import { closeHand, handSheet, lookLeft, workLeft } from "../state/handWorkStore";
import { STARTER_APPS } from "../state/starterApps";
import { placeName, placeWord, starterAppHere } from "../state/starters";
import { dayFromKey } from "../state/starterSets";
import { toast } from "../state/store";
import { StatusHint } from "./StatusHint";
import "./handWork.css";

export function HandWorkDialog() {
  const it = handSheet.value, self = it?.scope.self;
  return it && self ? <Hand key={it.scope.key} scope={it.scope} whose={it.from ?? self.id} me={{ id: self.id, name: self.name }} /> : null;
}

const day = (key: string): string => { const at = dayFromKey(key); return at ? new Date(at).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : key; };
const isAre = (n: number): string => (n === 1 ? "is" : "are");

/** Of a longer list this many are shown first. */
const SHOWN = 8;

function Hand({ scope, me, whose }: { scope: CollabScope; me: Who; whose: string }) {
  const place = placeName(scope), word = placeWord(scope);
  const [read, setRead] = useState<Work | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [fromId, setFrom] = useState(whose), [toId, setTo] = useState(""), [off, setOff] = useState<ReadonlySet<string>>(new Set()), [open, setOpen] = useState<ReadonlySet<string>>(new Set()), [words, setWords] = useState("");
  const [busy, setBusy] = useState(false), [done, setDone] = useState(0), [error, setError] = useState<string | undefined>();
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    setFailed(false);
    readWork(scope).then((w) => { if (live.current) setRead(w); }, () => { if (live.current) setFailed(true); });
  }, [turn]);

  const gone = read?.gone.find((g) => g.id === fromId), from: Who = gone ? { id: gone.id, name: gone.name } : me, mine = from.id === me.id;
  const all = useMemo(() => (read ? workOf(from.id, { board: read.board, talks: read.talks ?? [], topics: read.ask?.topics ?? [], records: recordsOf(read, { id: from.id, names: gone?.names }, me.id) }, day) : []), [read, from.id]);
  // Somebody else's work can be taken on by the person who is looking at it.
  const takers: Taker[] = [...(mine ? [] : [me]), ...(read?.people ?? [])], to = takers.find((p) => p.id === toId) ?? (takers.length === 1 ? takers[0] : undefined);
  // An app they may not change records in: what is in it would be with nobody who can go on with it. This person can, or it would not be listed.
  const shut = (p: Piece): boolean => p.kind === "record" && !!to && to.id !== me.id && !canTakeOn(p.record.of, to);
  const chosen = all.filter((p) => !off.has(p.key) && !shut(p)), what = countWords(countOf(chosen)), self = to?.id === me.id;
  const tick = (keys: readonly string[], on: boolean) => { const next = new Set(off); for (const k of keys) if (on) next.delete(k); else next.add(k); setOff(next); setError(undefined); };

  const give = async () => {
    if (busy || !to || !chosen.length) return;
    setBusy(true); setDone(0); setError(undefined);
    try {
      const gave = await handWork(scope, { ...from, names: gone?.names }, to, chosen, cleanNote(words), (n) => { if (live.current) setDone(n); }, read ?? undefined);
      const moved = { tasks: gave.tasks.length, talks: gave.talks.length, topics: gave.topics?.titles.length ?? 0, records: gave.records.length }, n = moved.tasks + moved.talks + moved.topics + moved.records;
      const untold = !self && !gave.told ? ` Mini could not leave your note for ${to.name}, so tell them yourself.` : "", whom = self ? "you" : to.name;
      const back = canTakeBack(scope, gave), undo = back ? { action: back === "all" || n === moved.records ? "Undo" : "Undo the records", undo: true, onAction: () => { void undoHand(scope, gave); } } : {};
      toast(`${countWords(moved)} ${isAre(n)} with ${whom} now.${untold}`, { ...undo, ...(untold ? { icon: "warn", ttl: 10_000 } : {}) });
      if (workLeft.peek()) void lookLeft(true);
      if (!gave.stayed.length) { if (live.current) closeHand(); return; }
      const why = `${n} of ${chosen.length} ${isAre(n)} with ${whom} now. ${stayedWords(gave.stayed)}`;
      if (!live.current) { toast(why, { icon: "warn", ttl: 10_000 }); return; }
      // What did not move is offered again, as it is now.
      setError(why); setBusy(false); setTurn(turn + 1);
      if (gave.told) setWords("");
    } catch (e) {
      const why = (e as Error).message;
      if (live.current) { setError(why); setBusy(false); setTurn(turn + 1); } else toast(why, { icon: "warn" });
    }
  };

  return (
    <Dialog class="hand-work" title={!read && whose !== me.id ? `Hand over work in ${place}` : mine ? `Hand over your work in ${place}` : `Hand over what ${from.name || "someone who left"} was doing in ${place}`} sub={`${mine || !read ? "Going away, or moving to something else? " : ""}One teammate takes on what you choose, and finds it on Home.`} width={560} onClose={busy ? undefined : closeHand} footer={<>
      <Button onClick={closeHand} disabled={busy}>{read && !all.length ? "Close" : "Cancel"}</Button>
      {read && !!all.length && !!takers.length && <Button kind="primary" onClick={() => void give()} disabled={busy || !to || !chosen.length}>
        {busy ? `Handing over ${Math.min(done + 1, chosen.length)} of ${chosen.length}…` : !chosen.length ? "Hand over" : self ? `Take on ${what}` : `Hand over ${what}`}
      </Button>}
    </>}>
      {failed && !read ? (
        <Empty icon="warn" title={`Mini could not read this ${word}`} sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
      ) : !read ? (
        <div class="hand-part" role="status" aria-label={`Reading what is with you in ${place}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></div>
      ) : <>
        {!!read.gone.length && <Select label="Whose work" value={from.id} disabled={busy} onChange={(v) => { setFrom(v); setOff(new Set()); setError(undefined); }}
          options={[{ value: me.id, label: "Yours" }, ...read.gone.map((g) => ({ value: g.id, label: `${g.name ? `${g.name}, who left` : "Someone who left"} (${g.n})` }))]} />}
        {!all.length ? (
          <Empty icon="check" title={mine ? `Nothing here is with you` : `Nothing here is with ${from.name || "them"}`} sub={`No open task, discussion, topic or record in this ${word} waits for ${mine ? "you" : "them"}.`} />
        ) : !takers.length ? (
          <Empty icon="users" title="Nobody here can take it on" sub={`Add someone who can change this ${word} first.`} />
        ) : <>
          <Select label="Who takes it on" value={to?.id ?? ""} disabled={busy} onChange={(v) => { setTo(v); setError(undefined); }}
            options={[...(to ? [] : [{ value: "", label: "Choose a teammate" }]), ...takers.map((p) => ({ value: p.id, label: p.id === me.id ? `${p.name || "Me"} (you)` : p.name }))]} />
          <StatusHint scope={scope} people={to && !self ? [{ id: to.id, name: to.name }] : []} />
          {groupsOf(all).map((g) => {
            const { list } = g, no = shut(list[0]), on = list.filter((p) => !off.has(p.key) && !shut(p)).length, full = open.has(g.key) || list.length <= SHOWN + 2;
            return (
              <fieldset key={g.key} class="hand-part" disabled={busy || no}>
                <legend class="lbl">{g.title}</legend>
                {no && <p class="hand-note">{to?.name} cannot change records in {g.title}, so these stay. Whoever manages the app can let them, in “Who can do what”.</p>}
                {list.length > 2 && !no && <div class="hand-all"><span>{on} of {list.length} chosen</span>
                  <Button size="sm" kind="ghost" label={`${on < list.length ? "Choose all" : "Choose none"}: ${g.title}`} disabled={busy} onClick={() => tick(list.map((p) => p.key), on < list.length)}>{on < list.length ? "Choose all" : "Choose none"}</Button></div>}
                {(full ? list : list.slice(0, SHOWN)).map((p) => <Checkbox key={p.key} checked={!off.has(p.key) && !no} onChange={(v) => tick([p.key], v)} label={p.title} sub={p.sub} disabled={busy || no} />)}
                {!full && <Button size="sm" kind="ghost" label={`Show all ${list.length}: ${g.title}`} onClick={() => setOpen(new Set([...open, g.key]))}>Show all {list.length}</Button>}
              </fieldset>
            );
          })}
          {!self && <TextArea label="What should they know?" rows={3} value={words} maxLength={WORDS_MAX} disabled={busy} onInput={setWords} placeholder="Where things stand, what comes next, who is waiting" hint={`Everyone in this ${word} can read it.`} />}
        </>}
        {!read.talks && <p class="hand-note">Mini could not read the discussions here, so none are listed.</p>}
        {(!read.apps.missed || !!read.apps.missed.length) && <p class="hand-note">Mini could not read the records {read.apps.missed ? `of ${read.apps.missed.join(", ")}` : "of the apps your team made"}, so none of those are listed.</p>}
        {mine && !!all.length && starterAppHere(STARTER_APPS.event.id) && <p class="hand-note">Meetings you host stay with you. Change those in Schedule.</p>}
      </>}
      <ErrorNote error={error} />
    </Dialog>
  );
}
