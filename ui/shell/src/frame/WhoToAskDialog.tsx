// Who to ask about what in a workspace or project (docs/design/project-starters.md, "Who to ask"). It is read first: each topic with
// the person who looks after it, how things are with them, and a message to them. Whoever may change the place can write the list
// here too. Nothing is kept until "Save", and the notice takes it back.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Button, Dialog, Empty, ErrorNote, Field, IconButton, Select, Skeleton, Waiting } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { useRowMotion } from "../pages/common/hooks";
import type { Kept } from "../state/firstStepsStore";
import type { Member } from "../state/newHere";
import { peopleHere } from "../state/peopleHere";
import { placeName, placeWord } from "../state/starters";
import { toast } from "../state/store";
import { statusClock, statusOf } from "../state/teamStatus";
import { statusWords } from "../state/teamStatusLogic";
import { NOTE_MAX, TOPICS_MAX, TOPIC_MAX, findTopics, inOrder, sameTopics, unfinished, type AskList, type Draft, type Topic } from "../state/whoToAsk";
import { askSheet, askable, canWriteTo, closeAsk, keepAsk, newTopicId, readAsk, undoAsk, writeTo } from "../state/whoToAskStore";
import { focusFrontView } from "./focusReturn";
import "./whoToAsk.css";

export function WhoToAskDialog() {
  const it = askSheet.value;
  return it ? <WhoToAsk key={it.scope.key} scope={it.scope} find={it.find ?? ""} /> : null;
}

interface Read { list: AskList | null; people: Member[]; whole: boolean }
/** Looking for a topic is offered once the list is longer than a glance. */
const LONG = 7;
/** What a topic may be, for a team that starts from nothing. */
const LIKE: [string, string][] = [["Billing", "Invoices, the company card"], ["Design", "Logos, colours, slides"], ["Access", "Accounts, keys, doors"]];
const blank = (): Draft => ({ id: newTopicId(), topic: "" });
const cut = (v: string, max: number): string => [...v].slice(0, max).join("");

function WhoToAsk({ scope, find }: { scope: CollabScope; find: string }) {
  const word = placeWord(scope), may = scope.capabilities.canWrite;
  const [read, setRead] = useState<Read | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0), [writing, setWriting] = useState(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    setFailed(false);
    Promise.all([readAsk(scope), askable(scope)]).then(([list, who]) => { if (live.current) { setRead({ list, ...who }); if (!list && may) setWriting(true); } }, () => { if (live.current) setFailed(true); });
  }, [turn]);
  if (read && writing) return <Write scope={scope} read={read} onRead={(list) => { if (live.current) setRead({ ...read, list }); }} onCancel={read.list ? () => setWriting(false) : closeAsk} />;
  return (
    <Dialog class="who-to-ask" title={`Who to ask in ${placeName(scope)}`} sub={`Who looks after what in this ${word}.`} width={560} onClose={closeAsk} footer={<>
      {may && read?.list && <Button onClick={() => setWriting(true)}>Change the list</Button>}
      <Button onClick={closeAsk}>Close</Button>
    </>}>
      {failed ? (
        <Empty icon="warn" title={`Mini could not read this ${word}`} sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
      ) : !read ? (
        <Waiting class="who-ask-write" role="status" aria-label={`Reading who to ask in ${placeName(scope)}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
      ) : !read.list ? (
        <Empty icon="users" title="Nobody is named yet" sub={`Someone who can change this ${word} can write who looks after what.`} />
      ) : <Topics scope={scope} read={read} list={read.list} find={find} />}
    </Dialog>
  );
}

function Topics({ scope, read, list, find }: { scope: CollabScope; read: Read; list: AskList; find: string }) {
  const [q, setQ] = useState(find), here = new Set(peopleHere.value.map((p) => p.id)), known = new Set(read.people.map((p) => p.userId));
  const shown = useMemo(() => findTopics(inOrder(list.topics), q), [list, q]);
  return <>
    {(list.topics.length >= LONG || find) && <Field ariaLabel="Find a topic or a person" placeholder="Find a topic or a person" icon="search" value={q} onInput={setQ} />}
    {shown.length ? <ul class="who-ask" aria-label="Who to ask">{shown.map((t) => <Row key={t.id} t={t} me={t.who.id === scope.self?.id} gone={read.whole && !known.has(t.who.id)} here={here.has(t.who.id)} />)}</ul>
      : <p class="who-ask-none" role="status">Nothing here is about “{q.trim()}”.</p>}
    <p class="who-ask-none">{list.by.id === scope.self?.id ? "You" : list.by.name} wrote this list.</p>
  </>;
}

function Row({ t, me, gone, here }: { t: Topic; me: boolean; gone: boolean; here: boolean }) {
  const says = statusOf(t.who.id), status = says ? statusWords(says, statusClock.value) : "";
  const how = gone ? "is not in this team any more" : status || (here && !me ? "Here now" : "");
  return (
    <li>
      <Avatar name={t.who.name} size={28} />
      <span class="who-ask-text">
        <span class="who-ask-topic">{t.topic}</span>
        <span>{me ? "You" : t.who.name}{gone ? ` ${how}` : ""}{!gone && how && <small data-here={!status && here ? "" : undefined}> · {how}</small>}</span>
        {t.note && <small>{t.note}</small>}
      </span>
      {!me && !gone && canWriteTo.value && <Button size="sm" label={`Write to ${t.who.name} about ${t.topic}`} onClick={() => { if (writeTo(t.who)) { closeAsk(); focusFrontView(); } }}>Write a message</Button>}
    </li>
  );
}

function Write({ scope, read, onRead, onCancel }: { scope: CollabScope; read: Read; onRead: (list: AskList | null) => void; onCancel: () => void }) {
  const place = placeName(scope), word = placeWord(scope), was = read.list;
  const [rows, setRows] = useState<Draft[]>(() => (was ? [...was.topics] : [blank(), blank(), blank()])), [focus, setFocus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  const live = useRef(true), list = useRef<HTMLUListElement>(null);
  useRowMotion(list, rows.map((r) => r.id));
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { if (focus) { list.current?.querySelector<HTMLElement>(`[data-topic="${focus}"] input`)?.focus(); setFocus(null); } }, [focus]);
  const said = rows.filter((r) => r.topic.trim() || r.note?.trim() || r.who), half = unfinished(rows), empty = !said.length;
  const same = !half && sameTopics(said, was?.topics ?? []);
  const change = (id: string, to: Partial<Draft>) => { setRows(rows.map((r) => (r.id === id ? { ...r, ...to } : r))); setError(undefined); };
  const add = (after = rows.length - 1) => { if (rows.length >= TOPICS_MAX) return; const r = blank(); setRows([...rows.slice(0, after + 1), r, ...rows.slice(after + 1)]); setFocus(r.id); };
  const drop = (i: number) => { const next = rows.filter((_, n) => n !== i); if (!next.length) next.push(blank()); setRows(next); setError(undefined); setFocus(next[Math.min(i, next.length - 1)].id); };
  const people = (r: Draft) => {
    const all = read.people.map((p) => ({ value: p.userId, label: p.userId === scope.self?.id ? `${p.name} (you)` : p.name }));
    const left = r.who && !all.some((p) => p.value === r.who?.id) ? [{ value: r.who.id, label: read.whole ? `${r.who.name} (not here any more)` : r.who.name }] : [];
    return [{ value: "", label: "Choose a person" }, ...left, ...all];
  };
  const name = (id: string): Topic["who"] | undefined => { const p = read.people.find((x) => x.userId === id); return p && { id: p.userId, name: p.name }; };

  const save = async () => {
    if (busy || same) return;
    if (half) { setError(half.says); setFocus(half.id); return; }
    setBusy(true); setError(undefined);
    try {
      const kept: Kept = await keepAsk(scope, said, was);
      if (live.current) closeAsk();
      toast(empty ? `The list of who to ask in ${place} is gone` : `Everyone in ${place} can see who to ask`, { action: "Undo", undo: true, onAction: () => { void undoAsk(scope, kept); } });
    } catch (e) {
      // What is there now comes first, so that the next save goes over that.
      const now = await readAsk(scope).catch(() => undefined);
      if (live.current) { if (now !== undefined) onRead(now); setError((e as Error).message); setBusy(false); } else toast((e as Error).message, { icon: "warn" });
    }
  };
  return (
    <Dialog class="who-to-ask" title={`Who to ask in ${place}`} sub={`Name who looks after what in this ${word}. Everyone here can read it, and find it by typing the topic in the command bar.`} width={760} onClose={busy ? undefined : closeAsk} footer={<>
      <Button onClick={onCancel} disabled={busy}>Cancel</Button>
      <Button kind="primary" onClick={() => void save()} disabled={busy || same}>{busy ? "Saving…" : empty && was ? "Take the list away" : "Save the list"}</Button>
    </>}>
      <ul class="who-ask-write" ref={list} aria-label="Who to ask">
        {rows.map((r, i) => (
          <li key={r.id} data-topic={r.id} data-flip-key={r.id}>
            <Field ariaLabel={`Topic ${i + 1}`} value={r.topic} placeholder={was ? "What it is about" : LIKE[i]?.[0] ?? "What it is about"} disabled={busy} onInput={(v) => change(r.id, { topic: cut(v, TOPIC_MAX) })} onEnter={() => add(i)} />
            <Field ariaLabel={`What else topic ${i + 1} covers`} value={r.note ?? ""} placeholder={was ? "What else it covers" : LIKE[i]?.[1] ?? "What else it covers"} disabled={busy} onInput={(v) => change(r.id, { note: cut(v, NOTE_MAX) })} onEnter={() => add(i)} />
            <Select ariaLabel={`Who to ask about topic ${i + 1}`} value={r.who?.id ?? ""} options={people(r)} disabled={busy} onChange={(v) => change(r.id, { who: name(v) ?? (v === r.who?.id ? r.who : undefined) })} />
            <IconButton icon="trash" label={`Take out topic ${i + 1}`} disabled={busy} onClick={() => drop(i)} />
          </li>
        ))}
      </ul>
      <div class="who-ask-line">
        <Button size="sm" icon="plus" onClick={() => add()} disabled={busy || rows.length >= TOPICS_MAX}>Add a topic</Button>
        <p>{rows.length >= TOPICS_MAX ? `${TOPICS_MAX} topics are the most a list holds.` : "Mini does not tell anyone that you named them, so ask them first."}</p>
      </div>
      <ErrorNote error={error} />
    </Dialog>
  );
}
