// Labs · Stream: Come back to it (core/stream/later.ts), the view's side. Each entry has a clock button that sends it forward
// (Later today, Tomorrow morning, Next week, In a month); while it waits the entry says when it comes back; when its time comes
// it is back at the bottom of the stream, by the box, with Mark done, Later again and Go to entry. A companion's suggested time
// shows under its reply as one button the person may press. Kept in the Agent's own storage; nothing is sent anywhere.
import { Button, IconButton, MenuItem, MenuSep, Popover, useFieldId } from "@mini/kit";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { timeLabel, writtenWhen } from "../../core/stream/days";
import { excerpt } from "../../core/stream/echoes";
import type { StreamEntry } from "../../core/stream/entries";
import { LATER_KEY, dropLater, laterChoices, putLater, readLater, splitLater, whenLabel, type Later } from "../../core/stream/later";
import { updateKv } from "../../core/store";
import type { KvStore } from "../../core/types";
import type { StreamTools } from "./Stream";

/** Who suggested a time, kept with it when the person takes a companion's suggestion. */
export type LaterBy = Later["by"];

export interface LaterApi {
  list: Later[];
  unconfirmed?: boolean;
  /** Send an entry forward to `at` (replacing any time it had). */
  set: (noteId: string, at: number, by?: LaterBy) => Promise<void>;
  /** Take the reviewed reminder off the list, without removing a replacement from another view. */
  clear: (item: Later) => Promise<void>;
  refresh: () => Promise<void>;
}

type LaterEdit = (cur: Later[]) => Later[];

/** Project pending edits immediately, but preserve the last confirmed list if the store cannot be read. */
export function useLater(kv: KvStore, on: boolean, clock: () => number, tick: unknown): LaterApi {
  const scope = useMemo(() => ({
    confirmed: [] as Later[],
    pending: [] as LaterEdit[],
    tail: undefined as Promise<void> | undefined,
    readEpoch: 0,
    missedWrite: false,
    unconfirmed: false,
  }), [kv]);
  const visit = useMemo(() => ({ scope, on }), [scope, on]);
  const current = useRef(visit);
  current.current = visit;
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const [display, setDisplay] = useState<{ scope: typeof scope; list: Later[]; unconfirmed: boolean }>();
  const publish = useCallback(() => {
    if (alive.current && current.current.scope === scope) {
      setDisplay({ scope, list: scope.pending.reduce((list, edit) => edit(list), scope.confirmed), unconfirmed: scope.unconfirmed });
    }
  }, [scope]);
  const refresh = useCallback(async () => {
    const started = current.current;
    // A completed write can settle after Stream is off. Reconcile when it is opened again.
    if (!alive.current || !started.on || started.scope !== scope || scope.pending.length) return;
    const read = ++scope.readEpoch;
    let v: unknown;
    try {
      v = await kv.get<unknown>(LATER_KEY);
    } catch {
      return; // Unreadable is not empty.
    }
    if (current.current !== started || scope.readEpoch !== read) return;
    scope.confirmed = readLater(v);
    scope.unconfirmed = false;
    publish();
  }, [kv, scope, publish]);
  useEffect(() => { if (on) void refresh(); }, [on, refresh, tick]);
  const write = useCallback(async (edit: LaterEdit) => {
    scope.readEpoch++;
    scope.pending.push(edit);
    publish();

    // Write this single shared list in intent order. A failed edit can leave the projection without
    // undoing another edit that has already been confirmed or is still pending.
    const run = async () => {
      try {
        scope.confirmed = readLater(await updateKv<unknown>(kv, LATER_KEY, (raw) => {
          const stored = readLater(raw);
          const next = edit(stored);
          return next === stored ? undefined : next;
        }));
      } catch {
        scope.missedWrite = true;
        scope.unconfirmed = true;
      } finally {
        scope.pending.shift();
        publish();
      }
    };
    const job = scope.tail ? scope.tail.then(run) : run();
    scope.tail = job;
    await job;
    if (scope.tail === job) {
      scope.tail = undefined;
      if (scope.missedWrite) {
        scope.missedWrite = false;
        if (alive.current && current.current.scope === scope) await refresh();
      }
    }
  }, [kv, scope, publish, refresh]);
  const set = useCallback((noteId: string, at: number, by?: LaterBy) => {
    const item = { noteId, at, setAt: clock(), ...(by ? { by } : {}) };
    return write((cur) => putLater(cur, item));
  }, [write, clock]);
  const clear = useCallback((item: Later) => write((cur) => {
    const latest = cur.find((row) => row.noteId === item.noteId);
    // This click belongs to the reminder shown on that card, not a newer time another view chose.
    if (!latest || latest.at !== item.at || latest.setAt !== item.setAt ||
      latest.by?.botId !== item.by?.botId || latest.by?.botName !== item.by?.botName) return cur;
    return dropLater(cur, item.noteId);
  }), [write]);
  return useMemo(() => ({
    list: display?.scope === scope ? display.list : [],
    unconfirmed: display?.scope === scope && display.unconfirmed,
    set, clear, refresh,
  }), [display, scope, set, clear, refresh]);
}

/** The menu of times, opened from a button. `current` adds a way to take the entry off the list. */
function LaterMenu({ at, clock, current, onPick, onClear, onClose, label }: { at: { x: number; y: number }; clock: () => number; current?: Later; onPick: (t: number) => void; onClear?: () => void; onClose: () => void; label: string }) {
  const now = clock();
  return (
    <Popover x={at.x} y={at.y} width={260} label={label} onClose={onClose}>
      {laterChoices(now).map((c) => (
        <MenuItem key={c.id} icon="clock" sub={whenLabel(c.at, now)} onClick={() => { onClose(); onPick(c.at); }}>{c.label}</MenuItem>
      ))}
      {current && onClear && (
        <>
          <MenuSep />
          <MenuItem icon="x" onClick={() => { onClose(); onClear(); }}>Don't bring it back</MenuItem>
        </>
      )}
    </Popover>
  );
}

const anchor = (e: MouseEvent) => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.left, y: r.bottom + 4 };
};

/** Beside an entry's time: the clock button that sends it forward, pressed while it waits. */
export function LaterButton({ entry, item, clock, dueNow, api }: { entry: StreamEntry; item?: Later; clock: () => number; dueNow: number; api: LaterApi }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const waiting = item && item.at > dueNow ? item : undefined;
  return (
    <span class="st-later-btn" data-on={waiting ? "true" : undefined}>
      <IconButton icon="clock" size={14} label={waiting ? `Change when this comes back (${whenLabel(waiting.at, dueNow)})` : "Come back to this"} haspopup="menu" expanded={!!at} pressed={!!waiting}
        onClick={(e) => setAt(at ? null : anchor(e))} />
      {at && <LaterMenu at={at} clock={clock} current={item} label={`Come back to your entry from ${timeLabel(entry.createdAt)}`} onPick={(t) => void api.set(entry.id, t)} onClear={item ? () => void api.clear(item) : undefined} onClose={() => setAt(null)} />}
    </span>
  );
}

/** Under an entry that waits: when it comes back, and a way to keep it here instead. */
export function LaterLine({ item, now, dueNow, api }: { item: Later; now: number; dueNow: number; api: LaterApi }) {
  if (item.at <= dueNow) return null;
  return (
    <div class="st-later-line">
      <span>{`Comes back ${whenLabel(item.at, now)}${item.by ? `, as ${item.by.botName} suggested` : ""}.`}</span>
      <button type="button" class="st-link-btn" onClick={() => void api.clear(item)}>Don't bring it back</button>
    </div>
  );
}

/** Under a companion's reply: its suggested time as one button. Not shown once the entry has a time, or when the time has passed. */
export function LaterSuggestion({ noteId, followUpAt, botId, botName, item, now, dueNow, api }: { noteId: string; followUpAt?: number; botId: string; botName: string; item?: Later; now: number; dueNow: number; api: LaterApi }) {
  if (followUpAt === undefined || followUpAt <= dueNow || item) return null;
  return (
    <div class="st-suggest">
      <span>{`${botName} suggests coming back to this ${whenLabel(followUpAt, now)}.`}</span>
      <Button size="sm" kind="ghost" icon="clock" onClick={() => void api.set(noteId, followUpAt, { botId, botName })}>Bring it back then</Button>
    </div>
  );
}

/** By the box: the entries whose time has come, oldest first, each with Mark done, Later again and Go to entry. */
export function BackForYou({ api, tools, clock }: { api: LaterApi; tools: StreamTools; clock: () => number }) {
  const headId = useFieldId("st-back");
  const { due } = splitLater(api.list, tools.dueNow, (id) => tools.entries.has(id));
  const notice = api.unconfirmed ? <p class="st-note" role="status">Couldn't confirm the reminder change.</p> : null;
  if (!due.length) return notice;
  return (
    <section class="st-back" aria-labelledby={headId}>
      <h2 class="st-day-head" id={headId}>Back for you</h2>
      {notice}
      <ul class="st-back-list">
        {due.flatMap((l) => {
          const entry = tools.entries.get(l.noteId);
          return entry ? [<BackCard key={l.noteId} item={l} entry={entry} tools={tools} clock={clock} api={api} />] : [];
        })}
      </ul>
    </section>
  );
}

function BackCard({ item, entry, tools, clock, api }: { item: Later; entry: StreamEntry; tools: StreamTools; clock: () => number; api: LaterApi }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <li class="st-back-card">
      <p class="st-back-text">{excerpt(entry.body, 280) || "Empty note"}</p>
      <p class="st-back-meta">{`You wrote this ${writtenWhen(entry.createdAt, tools.now)}${item.by ? `. ${item.by.botName} suggested coming back to it` : ""}.`}</p>
      <div class="st-back-row">
        <Button size="sm" kind="primary" icon="check" onClick={() => void api.clear(item)}>Mark done</Button>
        <Button size="sm" kind="ghost" icon="clock" haspopup="menu" expanded={!!at} onClick={(e) => setAt(at ? null : anchor(e))}>Later again</Button>
        <Button size="sm" kind="ghost" onClick={() => tools.jump(item.noteId)}>Go to entry</Button>
      </div>
      {at && <LaterMenu at={at} clock={clock} label="Bring it back again" onPick={(t) => void api.set(item.noteId, t, item.by)} onClose={() => setAt(null)} />}
    </li>
  );
}
