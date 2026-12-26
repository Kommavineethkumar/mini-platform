// Labs · Stream companions: named bots that read what you jot down and reply right under an entry, unasked, only when they have
// something worth saying (core/stream/companions.ts). This wraps the Stream view: the rail gets a Companions section (each one's
// face, name and what it is doing now, Manage, and Add a companion), each entry its companions' replies, and the composer's
// post wakes them. Replies are read from the Agent's own storage, where the worker keeps them (core/stream/wake.ts).
// It also adds the stream's memory in both directions: Echoes (a reply's links back to the earlier entries it points at, and
// under those a line that they came up again, Echoes.tsx) and Come back to it (send an entry forward; it is back by the box
// when its time comes, and a companion may suggest the time, Later.tsx). In a Room (Customs), each post is recorded as written
// there (roomData.ts), so the stream can show one Room's entries and companions' echoes never reach across a wall.
import { Button, useFieldId } from "@mini/kit";
import { botIconFor } from "@mini/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { cleanRoom } from "../../core/memory/rooms";
import { repliesByNote, type StreamReply } from "../../core/stream/companions";
import { timeLabel } from "../../core/stream/days";
import { backlinks, echoText, type Backlink } from "../../core/stream/echoes";
import type { StreamEntry } from "../../core/stream/entries";
import { streamOn } from "../../core/stream/gate";
import type { Later } from "../../core/stream/later";
import type { KvStore } from "../../core/types";
import { type BotFaceLook, BotLookFace } from "../BotFace";
import { Markdown } from "../markdown";
import { useNoteRooms } from "./roomData";
import { addCompanion, addWords, checkCompanion, companionKv, loadCompanions, loadReplies, manageCompanion, registerSweep, wakeCompanions, type CompanionMini, type CompanionView } from "./companionData";
import { Backlinks, EchoLinks } from "./Echoes";
import { BackForYou, LaterButton, LaterLine, LaterSuggestion, useLater, type LaterApi } from "./Later";
import { StreamView, type StreamTools, type StreamViewMini } from "./Stream";

export type StreamCompanionsMini = StreamViewMini & CompanionMini;

/** How often companions and replies are read again: quickly while one is at work or an entry was just posted, slowly otherwise. */
export const COMPANIONS_FAST_MS = 4_000;
export const COMPANIONS_SLOW_MS = 30_000;
/** After a post, replies are looked for quickly this long (the companions read one after another). */
const AFTER_POST_MS = 3 * 60_000;
/** A reply longer than this many characters, or lines, starts folded. */
export const FOLD_CHARS = 320;
export const FOLD_LINES = 4;

/** Whether a reply's text starts folded. */
export const foldable = (text: string): boolean => text.length > FOLD_CHARS || text.split("\n").filter((l) => l.trim()).length > FOLD_LINES;

const busy = (c: CompanionView) => c.state === "Reading" || c.state === "Thinking" || c.state === "Writing";

function useCompanions(mini: StreamCompanionsMini, kv: KvStore, on: boolean, o: { fastMs: number; slowMs: number }) {
  const [companions, setCompanions] = useState<CompanionView[] | null>(null);
  const [replies, setReplies] = useState<StreamReply[]>([]);
  const [wokeAt, setWokeAt] = useState(0);
  const alive = useRef(true);
  const reading = useRef(false);
  useEffect(() => () => { alive.current = false; }, []);

  const refresh = useCallback(async () => {
    if (reading.current) return;
    reading.current = true;
    try {
      const [cs, rs] = await Promise.all([loadCompanions(kv).catch(() => null), loadReplies(kv).catch(() => null)]);
      if (!alive.current) return;
      if (cs) setCompanions(cs);
      else setCompanions((prev) => prev ?? []);
      if (rs) setReplies(rs);
    } finally {
      reading.current = false;
    }
  }, [kv]);

  // Turned on (or opened): read, keep the sweep's schedule as it should be, and look once for what came while away.
  const swept = useRef(false);
  useEffect(() => {
    if (!on) return;
    void refresh();
    void registerSweep(mini).catch(() => undefined);
  }, [on, mini, refresh]);
  useEffect(() => {
    if (!on || swept.current || !companions?.length) return;
    swept.current = true;
    wakeCompanions(mini);
  }, [on, mini, companions]);

  const fast = !!companions?.some(busy) || (wokeAt > 0 && Date.now() - wokeAt < AFTER_POST_MS);
  useEffect(() => {
    if (!on) return;
    const tick = () => void refresh();
    const ms = fast ? o.fastMs : o.slowMs;
    if (mini.activeInterval) return mini.activeInterval(tick, ms, { resume: "overdue" });
    const t = setInterval(tick, ms);
    return () => clearInterval(t);
  }, [on, fast, mini, refresh, o.fastMs, o.slowMs]);

  const posted = useCallback((e: StreamEntry | null) => {
    if (!companions?.length) return;
    wakeCompanions(mini, e ?? undefined);
    setWokeAt(Date.now());
  }, [mini, companions]);

  const add = useCallback(async (name: string, focus: string, onWaiting: () => void) => {
    const r = await addCompanion(mini, name, focus, { onWaiting });
    if (r.kind === "ok") await refresh();
    return r;
  }, [mini, refresh]);

  return { companions, replies, posted, add };
}

/** The Stream view with its companions. Off (and silent) while the lab is off. */
export function StreamWithCompanions({ mini, now, fastMs = COMPANIONS_FAST_MS, slowMs = COMPANIONS_SLOW_MS }: { mini: StreamCompanionsMini; now?: () => number; fastMs?: number; slowMs?: number }) {
  const [on, setOn] = useState(() => streamOn(mini.settings));
  useEffect(() => mini.on("settings", (s) => setOn(streamOn(s as Record<string, unknown>))), [mini]);
  const kv = useMemo(() => companionKv(mini), [mini]);
  const clock = useMemo(() => now ?? Date.now, [now]);
  const { companions, replies, posted: wake, add } = useCompanions(mini, kv, on, { fastMs, slowMs });
  const rooms = useNoteRooms(kv, on, { activeInterval: mini.activeInterval });
  // A post made in a Room is recorded as written there (a stream per Room), then the companions are woken for it.
  const posted = useCallback((e: StreamEntry | null) => {
    const room = cleanRoom((mini as { room?: unknown }).room);
    if (e && room) rooms.record(e.id, room);
    wake(e);
  }, [mini, rooms, wake]);
  const later = useLater(kv, on, clock, replies);
  const byNote = useMemo(() => repliesByNote(replies), [replies]);
  const laterByNote = useMemo(() => new Map(later.list.map((l) => [l.noteId, l])), [later.list]);
  const faces = useMemo(() => new Map((companions ?? []).map((c) => [c.id, c])), [companions]);
  // Backlinks need the entries, which only the stream has: worked out once per (replies, entries).
  // In a Room they reach only the entries not walled in another Room (`tools.reach`).
  const backs = useRef<{ replies: StreamReply[]; entries: StreamTools["reach"]; map: Map<string, Backlink[]> } | null>(null);
  const backlinksOf = useCallback((tools: StreamTools) => {
    if (backs.current?.replies !== replies || backs.current.entries !== tools.reach) {
      backs.current = { replies, entries: tools.reach, map: backlinks(replies.map((r) => ({ ...r, text: replyWords(r) })), tools.reach) };
    }
    return backs.current.map;
  }, [replies]);
  const renderReplies = useCallback((e: StreamEntry, tools: StreamTools) => {
    const list = byNote.get(e.id);
    const item = laterByNote.get(e.id);
    const back = backlinksOf(tools).get(e.id);
    const waiting = !!item && item.at > tools.now;
    if (!list?.length && !waiting && !back?.length) return null;
    return (
      <>
        {item && <LaterLine item={item} now={tools.now} api={later} />}
        {back?.length ? <Backlinks list={back} tools={tools} /> : null}
        {list?.length ? <Replies list={list} faces={faces} tools={tools} item={item} later={later} /> : null}
      </>
    );
  }, [byNote, faces, laterByNote, backlinksOf, later]);
  const renderEntryTools = useCallback((e: StreamEntry) => <LaterButton entry={e} item={laterByNote.get(e.id)} clock={clock} api={later} />, [laterByNote, clock, later]);
  const renderEnd = useCallback((tools: StreamTools) => <BackForYou api={later} tools={tools} clock={clock} />, [later, clock]);
  return (
    <StreamView mini={mini} now={now} onPosted={posted} noteRooms={rooms.map} renderReplies={renderReplies} renderEntryTools={renderEntryTools} renderEnd={renderEnd}
      railExtra={<CompanionsRail mini={mini} companions={companions} onAdd={add} />} />
  );
}

/** A reply's words as echoes are found in them: its summary line and its text. */
const replyWords = (r: Pick<StreamReply, "summary" | "text">) => `${r.summary}\n${r.text}`;

/**
 * A companion's face, drawn as the Agent draws the bot everywhere else (BotLookFace): its picture or its chosen glyph,
 * else the orb its look's seed draws. A reply whose companion is gone keeps an orb, drawn from the bot's id. Beside the
 * name, so it is decoration to a screen reader.
 */
function Face({ id, c, state = "idle" }: { id: string; c?: CompanionView; state?: CompanionView["avatar"] }) {
  const look = c?.look;
  const face: BotFaceLook = { seed: look?.seed || id, hue: look?.hue, glyph: look?.glyph || undefined, icon: look?.icon ?? botIconFor({ seed: look?.seed, title: c?.name, tagline: c?.focus }), src: c?.src, drawn: look?.drawn };
  return <BotLookFace look={face} state={state} size="sm" />;
}

interface ReplyCtx {
  tools: StreamTools;
  item?: Later;
  later: LaterApi;
}

function Replies({ list, faces, ...ctx }: { list: StreamReply[]; faces: Map<string, CompanionView> } & ReplyCtx) {
  return (
    <ul class="st-reply-list" aria-label={list.length === 1 ? "1 reply" : `${list.length} replies`}>
      {list.map((r) => <li key={`${r.botId}:${r.noteId}`}><Reply r={r} c={faces.get(r.botId)} {...ctx} /></li>)}
    </ul>
  );
}

function Reply({ r, c, tools, item, later }: { r: StreamReply; c?: CompanionView } & ReplyCtx) {
  const id = useFieldId("st-reply");
  const known = (noteId: string) => tools.entries.has(noteId);
  const summary = echoText(r.summary, known) || r.summary;
  const text = echoText(r.text, known);
  const long = foldable(text);
  const [open, setOpen] = useState(false);
  const name = c?.name ?? r.botName;
  return (
    <article class="st-reply" aria-labelledby={`${id}-who`}>
      <Face id={r.botId} c={c} />
      <div class="st-reply-main">
        <div class="st-reply-head">
          <span class="st-reply-who" id={`${id}-who`}>{name}</span>
          <time class="st-time" dateTime={new Date(r.at).toISOString()}>{timeLabel(r.at)}</time>
        </div>
        <p class="st-reply-summary">{summary}</p>
        {text && (
          <div class="st-reply-text" id={`${id}-text`} data-folded={long && !open ? "true" : undefined}>
            <Markdown text={text} />
          </div>
        )}
        {text && long && (
          <button type="button" class="st-reply-more" aria-expanded={open} aria-controls={`${id}-text`} onClick={() => setOpen(!open)}>
            {open ? "Show less" : "Show more"}
          </button>
        )}
        <EchoLinks text={replyWords(r)} noteId={r.noteId} tools={tools} />
        <LaterSuggestion noteId={r.noteId} followUpAt={r.followUpAt} botId={r.botId} botName={name} item={item} now={tools.now} api={later} />
      </div>
    </article>
  );
}

function CompanionsRail({ mini, companions, onAdd }: { mini: CompanionMini; companions: CompanionView[] | null; onAdd: (name: string, focus: string, onWaiting: () => void) => Promise<{ kind: string }> }) {
  const headId = useFieldId("st-comp");
  const [adding, setAdding] = useState(false);
  return (
    <section class="st-companions" aria-labelledby={headId}>
      <h2 class="cap st-rail-head" id={headId}>Companions</h2>
      {companions === null ? null : companions.length === 0 && !adding ? (
        <p class="st-rail-hint">A companion reads what you write and replies under an entry when it has something worth saying.</p>
      ) : (
        <ul class="st-comp-list">
          {companions.map((c) => (
            <li key={c.id} class="st-comp">
              <Face id={c.id} c={c} state={c.avatar} />
              <div class="st-comp-main">
                <span class="st-comp-name">{c.name}</span>
                <span class="st-comp-state" data-state={c.state}>{c.state}</span>
              </div>
              <Button size="sm" kind="ghost" label={`Manage ${c.name}`} onClick={() => manageCompanion(mini, c.id)}>Manage</Button>
            </li>
          ))}
        </ul>
      )}
      {adding ? <AddForm onAdd={onAdd} onDone={() => setAdding(false)} /> : (
        <Button size="sm" kind="ghost" icon="plus" class="st-comp-add" onClick={() => setAdding(true)}>Add a companion</Button>
      )}
    </section>
  );
}

function AddForm({ onAdd, onDone }: { onAdd: (name: string, focus: string, onWaiting: () => void) => Promise<{ kind: string }>; onDone: () => void }) {
  const id = useFieldId("st-add");
  const [name, setName] = useState("");
  const [focus, setFocus] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { nameRef.current?.focus(); }, []);
  const submit = async (e: Event) => {
    e.preventDefault();
    if (saving) return;
    const bad = checkCompanion(name, focus);
    if (bad) {
      setNote(bad);
      return;
    }
    setSaving(true);
    setNote(null);
    const r = await onAdd(name, focus, () => setNote(addWords("waiting")));
    setSaving(false);
    if (r.kind === "ok") onDone();
    else setNote(addWords(r.kind as "missing" | "denied" | "failed"));
  };
  return (
    <form class="st-comp-form" onSubmit={submit} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onDone(); } }}>
      <label class="lbl" for={`${id}-name`}>Name</label>
      <input ref={nameRef} id={`${id}-name`} class="inp" value={name} maxLength={80} autoComplete="off" onInput={(e) => setName(e.currentTarget.value)} />
      <label class="lbl" for={`${id}-focus`}>Focus (optional)</label>
      <input id={`${id}-focus`} class="inp" value={focus} maxLength={80} placeholder="Pushes back on plans" autoComplete="off" aria-describedby={`${id}-note`} onInput={(e) => setFocus(e.currentTarget.value)} />
      <p id={`${id}-note`} class="st-rail-hint" role="status" aria-live="polite">{note ?? "It only reads your notes. Change it any time in the bot's settings."}</p>
      <div class="st-comp-form-row">
        <Button type="submit" size="sm" kind="primary" disabled={saving || !name.trim()}>{saving ? "Adding" : "Add"}</Button>
        <Button size="sm" kind="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
