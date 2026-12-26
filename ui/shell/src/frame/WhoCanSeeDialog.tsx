// Who can see this (docs/design/collaboration-framework.md): everybody who can see the place an item is shared in, who of them can
// change it, and why. Someone who can only look reads here what makes it so, and can ask a person who can change that. The Portal
// decides who sees what; this only reads it out. Nothing is sent until "Send".
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Dialog, Empty, ErrorNote, Field, IconButton, MenuItem, MenuSep, Popover, Select, Skeleton, TextArea, Waiting } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { SaidWhenSettled } from "../pages/common/said";
import type { Member } from "../state/newHere";
import { guestsScope, openGuests } from "../state/guestsStore";
import { placeName, placeWord } from "../state/starters";
import { askConfirm, connection, toast } from "../state/store";
import { ASK_MAX, askDraft, deedMeans, deedWords, deedsFor, findSeers, namesOf, summary, whoCanLift, whoSees, whyLook, type Deed, type Lists, type Seer } from "../state/whoCanSee";
import { accessTurn, askFor, closeWhoSees, doDeed, readLists, seeSheet } from "../state/whoCanSeeStore";
import "./whoCanSee.css";

export function WhoCanSeeDialog() {
  const it = seeSheet.value;
  return it ? <WhoCanSee key={`${it.scope.key} ${it.item ?? ""}`} scope={it.scope} item={it.item} ask={it.ask === true} /> : null;
}

/** Looking for a person is offered once the list is longer than a glance, and a group shows this many at once. */
const LONG = 7, SHOWN = 40, MENU_W = 260;

function WhoCanSee({ scope, item, ask }: { scope: CollabScope; item?: string; ask: boolean }) {
  const place = placeName(scope), word = placeWord(scope);
  const [lists, setLists] = useState<Lists | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0), [asking, setAsking] = useState(ask), [q, setQ] = useState("");
  // A read that is overtaken by a later one says nothing any more: the list shows the last change, whichever answer comes first.
  useEffect(() => {
    let last = true;
    setFailed(false);
    readLists(scope).then((l) => { if (last) setLists(l); }, () => { if (last) setFailed(true); });
    return () => { last = false; };
  }, [turn, accessTurn.value]);
  const names = namesOf(scope), may = scope.capabilities.canWrite;
  const seen = lists && whoSees(lists, names, scope.self ?? null, may), me = seen?.people.find((p) => p.id === scope.self?.id);
  const lift = lists && me?.why ? whoCanLift(me.why, lists, me.id) : [];
  if (asking && lists && me && !may && lift.length) return <Ask scope={scope} item={item} me={me} lift={lift} onBack={() => setAsking(false)} />;
  const act = (d: Deed) => {
    const means = deedMeans(d, names, place);
    if (means) askConfirm({ ...means, danger: d.kind === "out", run: async () => { await doDeed(scope, d); } }); else void doDeed(scope, d);
  };
  const found = seen ? findSeers(seen.people, q) : [];
  const group = (title: string, people: Seer[]) => people.length > 0 && (
    <section aria-label={title}>
      <h3 class="who-sees-head">{title}<span class="num">{people.length}</span></h3>
      <ul class="who-sees">{people.slice(0, SHOWN).map((p) => (
        <li key={p.id}>
          <Avatar name={p.name} size={28} />
          <span class="who-sees-text"><span>{p.name}{p.id === scope.self?.id && <small> (you)</small>}</span>{p.how && <small>{p.how}</small>}</span>
          {lists && me && <PersonMenu name={p.name} deeds={deedsFor(lists, names, me.id, p.id)} words={(d) => deedWords(d, names, place)} onPick={act} />}
        </li>
      ))}</ul>
      {people.length > SHOWN && <p class="who-sees-note">And {people.length - SHOWN} more. Type a name to find somebody.</p>}
    </section>
  );
  return (
    <Dialog class="who-can-see" title={`Who can see ${item ? `“${item}”` : place}`} sub={item ? `It is shared in ${place}, and everyone who can see that ${word} can see it.` : `Everyone who can see this ${word} can see what is shared in it.`} width={520} onClose={closeWhoSees} footer={<Button onClick={closeWhoSees}>Close</Button>}>
      {failed ? (
        <Empty icon="warn" title="Mini could not read who can see this" sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
      ) : !seen ? (
        <Waiting class="who-sees-wait" role="status" aria-label="Reading who can see this"><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
      ) : <>
        <p class="who-sees-sum">{summary(seen)}</p>
        {!may && (
          <div class="who-sees-why">
            <p>{whyLook(me?.why, names)}</p>
            {lift.length > 0 && <Button size="sm" onClick={() => setAsking(true)}>Ask for access…</Button>}
          </div>
        )}
        {seen.people.length > LONG && <Field ariaLabel="Find a person" placeholder="Find a person" icon="search" value={q} onInput={setQ} />}
        {group("Can change it", found.filter((p) => p.reach === "change"))}
        {group("Can look, not change it", found.filter((p) => p.reach === "look"))}
        <SaidWhenSettled text={!q.trim() ? "" : found.length ? `${found.length} found` : `Nobody here is called “${q.trim()}”.`} />
        {!found.length && <p class="who-sees-note">Nobody here is called “{q.trim()}”.</p>}
        {!seen.whole && <p class="who-sees-note">Everyone in {names.workspace} can see this too. Only people in that workspace can read who they are.</p>}
        {seen.people.some((p) => p.guest) && guestsScope.value && <Button size="sm" kind="ghost" class="who-sees-more" onClick={() => { closeWhoSees(); openGuests(); }}>See what each guest can open…</Button>}
        <p class="who-sees-note">Whoever runs the Portal for {names.org} can also see what is on it.</p>
      </>}
    </Dialog>
  );
}

/** What whoever manages the place can do about one person. Nothing is drawn for somebody else, or when nothing can be done here. */
function PersonMenu({ name, deeds, words, onPick }: { name: string; deeds: Deed[]; words: (d: Deed) => string; onPick: (d: Deed) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!deeds.length) return null;
  return <>
    <IconButton icon="more" label={`Change what ${name} can do`} haspopup="menu" expanded={!!at} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: r.right - MENU_W, y: r.bottom + 4 }); }} />
    {at && <Popover x={at.x} y={at.y} width={MENU_W} label={`What ${name} can do`} onClose={() => setAt(null)}>
      {deeds.map((d, i) => [d.kind === "out" && i > 0 && <MenuSep key="sep" />, <MenuItem key={d.kind} danger={d.kind === "out"} onClick={() => { setAt(null); onPick(d); }}>{words(d)}</MenuItem>])}
    </Popover>}
  </>;
}

/** The person's own question to somebody who can give them more access. A guest cannot write messages here, so they take the words with them. */
function Ask({ scope, item, me, lift, onBack }: { scope: CollabScope; item?: string; me: Seer; lift: Member[]; onBack: () => void }) {
  const place = placeName(scope), first = askDraft(place, me.why, item);
  const [to, setTo] = useState(lift[0].userId), [text, setText] = useState(first), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const who = lift.find((m) => m.userId === to) ?? lift[0], offline = connection.value !== "online";
  const send = async () => {
    if (busy || !text.trim()) return;
    setBusy(true); setError(null);
    const why = await askFor(scope, who.userId, text.trim());
    if (!why) { toast(`Your question is with ${who.name}`); if (live.current) closeWhoSees(); return; }
    if (live.current) { setBusy(false); setError(why); } else toast(`${who.name} did not get your question. ${why}`, { icon: "warn" });
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text.trim()); toast("Copied"); closeWhoSees(); }
    catch { setError("Mini could not copy this. Select the words and copy them yourself."); }
  };
  return (
    <Dialog class="who-can-see" title="Ask for access" sub={me.guest ? `Guests cannot write messages here. Copy these words, and send them to ${lift.length === 1 ? who.name : "one of the people below"} your own way.` : `Your question goes to ${lift.length === 1 ? who.name : "the person you choose"} as a message.`} width={520} typed={[text]} first="textarea" onClose={busy ? undefined : closeWhoSees} footer={<>
      <Button onClick={onBack} disabled={busy}>See who can see this</Button>
      {me.guest ? <Button kind="primary" onClick={() => void copy()} disabled={!text.trim()}>Copy</Button> : <Button kind="primary" onClick={() => void send()} disabled={busy || offline || !text.trim()} title={offline ? "You are offline" : undefined}>Send to {who.name}</Button>}
    </>}>
      <p class="who-sees-note">{whyLook(me.why, namesOf(scope))}</p>
      {me.guest ? lift.length > 1 && <p class="who-sees-note">{lift.slice(0, 5).map((m) => m.name).join(", ")}{lift.length > 5 ? ` and ${lift.length - 5} more` : ""} can change this.</p>
        : lift.length > 1 && <Select label="Who to ask" value={to} options={lift.map((m) => ({ value: m.userId, label: m.name }))} onChange={setTo} disabled={busy} />}
      <TextArea label="What to say" value={text} onInput={(v) => { setText(v); setError(null); }} rows={4} maxLength={ASK_MAX} disabled={busy} />
      {error && <ErrorNote error={error} />}
    </Dialog>
  );
}
