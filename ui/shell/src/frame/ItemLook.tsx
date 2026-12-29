// "Ask for a look", in an item's discussion (docs/design/collaboration-framework.md, "Asking for a look"): the form that asks people
// whether the item looks good, in the composer's place, and the line at the top that says who said so and who has not looked. The
// question itself is drawn as any other (ItemQuestion.tsx). Drawn by ItemDiscussion.tsx, in the same sheet.
import { recordOfKey } from "@mini/types/recordLinks";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, Checkbox, ErrorNote, Icon, MenuItem, Popover } from "@mini/kit";
import type { Person } from "@mini/sdk/conversations";
import { LOOK_NOTE_MAX, LOOK_PEOPLE_MAX, askedOf, lookSaid } from "@mini/types/itemQuestion";
import { SaidWhenSettled } from "../pages/common/said";
import { announce } from "../state/announce";
import type { DiscussedItem } from "../state/itemDiscussionsLogic";
import { lookWords } from "../state/itemLook";
import { askForLook, lookOn, waitingFor, type Asked } from "../state/itemQuestions";
import { learnNames, nameFor, type Thread } from "../state/itemThread";
import { toast } from "../state/store";
import { placeOf, type NameOf } from "./ItemOutcomes";
import { usePeople } from "./MentionList";
import { CoverInstead, StatusHint } from "./StatusHint";
import { useWhoLooks, useWhoReaches } from "./useWhoLooks";
import { tasksToTell, tellTasks, type Asker, type OnTask } from "../state/lookTasks";

/** What the form is opened with: nobody yet, or those a look was asked of before. */
export interface LookAsk { people: Person[]; instead?: Asked }

// ---------------------------------------------------------------- the button that asks

const MENU_W = 248;

/** "Ask…" beside Send: for a look, or a question of one's own. */
export function AskMenu({ disabled, onLook, onQuestion }: { disabled: boolean; onLook: () => void; onQuestion: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const run = (f: () => void) => () => { setAt(null); f(); };
  return (
    <>
      <Button class="idisc-ask" size="sm" kind="ghost" disabled={disabled} haspopup="menu" expanded={!!at}
        onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: b.left, y: b.top - 4 }); }}>Ask…</Button>
      {at && (
        <Popover x={at.x} y={at.y} up width={MENU_W} onClose={() => setAt(null)} label="Ask">
          <MenuItem icon="eye" sub="See who says it looks good" onClick={run(onLook)}>Ask for a look…</MenuItem>
          <MenuItem icon="chat" sub="Your question, with answers to pick" onClick={run(onQuestion)}>Ask with answers…</MenuItem>
        </Popover>
      )}
    </>
  );
}

// ---------------------------------------------------------------- at the top: how it stands

/** For everyone who reads the discussion. It is left out while the same look waits for this person: that line stands there already. */
export function LookLine({ t, nameOf, onGo, onAgain, onRemind }: { t: Thread; nameOf: NameOf; onGo: (a: Asked) => void; onAgain: (ask: LookAsk) => void; onRemind: (people: Person[]) => void }) {
  const now = Date.now(), on = lookOn(t, now), me = t.item.scope.self?.id;
  const who = on ? [...new Set([...on.look.good, ...on.look.changes, ...on.look.left])] : [];
  const strangers = who.filter((id) => id !== me).map((id) => `user:${id}`).filter((a) => !nameFor(t.names, a)).join(" ");
  useEffect(() => { if (strangers) void learnNames(t.ref, strangers.split(" ")); }, [t.ref, strangers]);
  if (!on || waitingFor(t, now).some((w) => w.m.id === on.m.id)) return null;
  const { look } = on, people = (ids: readonly string[]): Person[] => ids.map((id) => ({ address: `user:${id}`, name: nameOf(`user:${id}`) }));
  const mine = t.canWrite && on.m.from === `user:${me}`, good = !look.changes.length && !look.left.length && !look.before.length;
  return (
    <div class="idisc-decs">
      <button type="button" class="idisc-dec" onClick={() => onGo(on)}>
        <Icon name={good ? "check" : "eye"} size={13} />
        <span class="idisc-decl">{lookWords(look, me, nameOf)}</span>
      </button>
      {mine && (look.before.length > 0 || look.changes.length > 0
        ? <Button size="sm" kind="ghost" onClick={() => onAgain({ people: people(askedOf(on.m)), instead: on })}>Ask again…</Button>
        : look.open && look.left.length > 0 && <Button size="sm" kind="ghost" onClick={() => onRemind(people(look.left))}>{look.left.length === 1 ? `Remind ${nameOf(`user:${look.left[0]}`)}…` : `Remind ${look.left.length} people…`}</Button>)}
      {t.canWrite && look.changes.length > 0 && <TellTask key={on.m.id} t={t} at={on.m.at} by={look.changes.map((id) => ({ id, name: nameOf(`user:${id}`) }))} />}
    </div>
  );
}

/** The item is on a task of the Board and somebody asks for changes: one press writes that on the task. Nothing for an item that is on none, and once it is told. */
function TellTask({ t, at, by }: { t: Thread; at: number; by: Asker[] }) {
  const [tasks, setTasks] = useState<OnTask[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [told, setTold] = useState("");
  const after = useRef<HTMLParagraphElement>(null), title = t.item.title ?? "";
  useEffect(() => { let here = true; void tasksToTell(t.item, title, at).then((list) => { if (here) setTasks(list); }, () => {}); return () => { here = false; }; }, [t.ref, at]);
  useEffect(() => { if (told && document.activeElement === document.body) after.current?.focus({ preventScroll: true }); }, [told]);
  if (told) return <p class="idisc-quiet idisc-told" ref={after} tabIndex={-1}>{told}</p>;
  if (!tasks.length) return null;
  const go = async () => {
    setBusy(true); setFailed("");
    const r = await tellTasks(t.item, title, tasks, at, by), words = `${tasks.length === 1 ? `Written on the task “${tasks[0].title}”.` : `Written on ${tasks.length} tasks.`}${r.told.length ? ` ${new Intl.ListFormat("en").format(r.told)} ${r.told.length === 1 ? "is" : "are"} told.` : ""}`;
    setBusy(false);
    if (r.left.length) { setTasks(r.left); setFailed(r.error ?? "Try again."); return; }
    setTold(words); announce(words);
  };
  return (
    <>
      <Button size="sm" kind="ghost" icon="kanban" busy={busy} disabled={busy} title={tasks.map((x) => x.title).join(", ")} onClick={() => void go()}>{tasks.length === 1 ? `Tell the task “${tasks[0].title}”` : `Tell its ${tasks.length} tasks`}</Button>
      {failed && <ErrorNote error={`The task was not told. ${failed}`} />}
    </>
  );
}

// ---------------------------------------------------------------- asking

const PEOPLE_SHOWN = 8;

export function LookForm({ t, item, title, ask, onDone }: { t: Thread; item: DiscussedItem; title: string; ask: LookAsk; onDone: () => void }) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Person[]>(ask.people);
  const [note, setNote] = useState("");
  const [any, setAny] = useState(!!ask.instead && lookSaid(ask.instead.q.text).any);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const id = useId();
  const found = usePeople(item, q), looks = useWhoLooks(item.scope), { blind } = useWhoReaches(item), not = new Set([...looks, ...blind]), full = picked.length >= LOOK_PEOPLE_MAX;
  // Whoever is picked stays in the list while another name is looked for.
  const people = [...picked.filter((p) => !found.people.some((x) => x.address === p.address)), ...found.people];
  // After the menu that opened this has given the keyboard back.
  useEffect(() => { const wait = setTimeout(() => search.current?.focus(), 0); return () => clearTimeout(wait); }, []);
  const go = async () => {
    if (!picked.length || busy) return;
    setBusy(true); setFailed(null);
    const r = await askForLook({ ...t, item: { ...item, title } }, picked, note, ask.instead, any);
    setBusy(false);
    if (!r.ok) { setFailed(r.message); return; }
    if (r.warning) toast(r.warning, { icon: "warn" }); else announce("Asked.");
    onDone();
  };
  const none = found.status === "failed" ? "Mini cannot look people up right now. Check the connection and type the name again." : found.status === "ready" ? "No one found." : "Looking for people";
  return (
    <form class="idisc-foot idisc-hand idisc-task" aria-labelledby={`${id}-t`} onSubmit={(e) => { e.preventDefault(); void go(); }}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onDone(); } }}>
      <h3 id={`${id}-t`}>{recordOfKey(item.key) ? `Ask for approval${ask.instead ? " again" : ""}` : ask.instead ? "Ask for another look" : "Ask for a look"}</h3>
      <input ref={search} class="inp" type="search" aria-label="Find a person" placeholder="Name or email" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
      <SaidWhenSettled text={!found.people.length ? none : q.trim() && found.status === "ready" ? `${found.people.length} found` : ""} />
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset has a frame and a legend of its own */}
      <div class="idisc-pick" role="group" aria-label="Who to ask" aria-busy={found.status === "busy"}>
        {people.slice(0, Math.max(PEOPLE_SHOWN, picked.length)).map((p) => {
          // Somebody who may only look could never answer, and the look would wait for them. One who was asked before can be left out.
          const on = picked.some((x) => x.address === p.address), to = p.address.slice(5), mute = not.has(to);
          return <Checkbox key={p.address} checked={on} disabled={busy || ((full || mute) && !on)} label={p.name} {...(mute ? { sub: blind.has(to) ? "Cannot see this, so cannot be asked" : "Can only look here, so cannot answer" } : {})} onChange={(v) => setPicked(v ? [...picked, p] : picked.filter((x) => x.address !== p.address))} />;
        })}
        {!people.length && <p class="idisc-quiet">{none}</p>}
        {people.length > Math.max(PEOPLE_SHOWN, picked.length) && <p class="idisc-quiet">Type a name to find someone else.</p>}
      </div>
      {picked.length > 1 && <Checkbox checked={any} disabled={busy} label="One yes is enough" onChange={setAny} />}
      <StatusHint scope={item.scope} item={item} people={picked.map((p) => ({ id: p.address.slice(5), name: p.name }))} />
      <CoverInstead scope={item.scope} people={picked} not={not} does="Ask" disabled={busy} onChoose={(cover, was) => { setPicked(picked.map((p) => (p.address === was.address ? cover : p))); search.current?.focus(); }} />
      <textarea class="inp" rows={2} aria-label="Note" placeholder="What to look at (optional)" maxLength={LOOK_NOTE_MAX} value={note} readOnly={busy} onInput={(e) => setNote(e.currentTarget.value)} />
      {failed && <ErrorNote error={`Not asked. ${failed}`} />}
      <p class="idisc-quiet">{full ? `You can ask ${LOOK_PEOPLE_MAX} people at most.` : `They get a notification. Everyone in ${placeOf(t)} sees who says it looks good and who has not looked.`}</p>
      <div class="idisc-send">
        <Button size="sm" onClick={onDone}>Cancel</Button>
        <Button type="submit" kind="primary" size="sm" busy={busy} disabled={busy || !picked.length}>Ask</Button>
      </div>
    </form>
  );
}
