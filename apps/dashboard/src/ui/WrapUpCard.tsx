// Wrap up the day (Labs, `labsWrapup`): the card that closes the day, the small line written the evening before, and the folded
// state between them. App.tsx mounts it only while the lab is on and the dashboard is the person's own to look at. The words and
// what they rest on are in core/wrapup.ts. While the card is open the suggestion shelves wait (`wrapOpen`), and while the setup
// checklist shows the card waits behind one button: one block at a time. What is still open can be dealt with from here (core/closeDay.ts, OpenPart.tsx), and
// once nothing is left the parts fold to one line.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Field, Icon, IconButton, MenuItem, MenuSep, Popover, Spinner } from "@mini/kit";
import { nothingOpen, openTasks, otherLines, readable, writeCheckin } from "../core/closeDay";
import { HOURS, NOTE_MAX, buildWrap, dayAfter, dayOf, hourWord, notesDue, phaseOf, type WrapInput, type WrapNote, type WrapSection, type WrapSource } from "../core/wrapup";
import type { OpenTarget } from "../core/types";
import type { Store } from "../store";
import { WrapUp } from "../wrapUpState";
import { audience, redact } from "./Redacted";
import { wrapOpen } from "./ctx";
import { DayClosed, OpenPart, WrapLines, useFollow } from "./OpenPart";

const MENU_WIDTH = 220;
const full = (privacy: string | undefined) => redact({ kind: "list", items: [] }, privacy).level === "full";

/** Each app's part passes the same check as that app's own widget, as in Today. */
function veiled(i: WrapInput): WrapInput {
  const veil = (s: WrapSource): WrapSource => (s.installed && !full(s.privacy) ? { ...s, hidden: true } : s);
  return { ...i, runs: veil(i.runs), focus: veil(i.focus), board: veil(i.board), schedule: veil(i.schedule) };
}

export function WrapUpCard({ store, setupOn }: { store: Store; setupOn: boolean }) {
  const wrap = useMemo(() => new WrapUp(store), [store]);
  useEffect(() => () => wrap.dispose(), [wrap]);
  const [anyway, setAnyway] = useState(false); // opened by hand while the setup checklist shows
  void audience.value; // subscribe: `redact` reads the current audience
  const now = store.minute.value;
  const record = wrap.record.value;
  const seen = full("private");
  const phase = record ? phaseOf(record, now) : "not-yet";
  const waits = setupOn && !anyway;
  const open = seen && phase === "open" && !waits;
  useEffect(() => { wrapOpen.value = open; return () => { wrapOpen.value = false; }; }, [open]);
  const away = store.hiddenSince.value !== null;
  useEffect(() => { if (away) wrap.stale(); }, [away, wrap]);
  useEffect(() => { if (open && !away) void wrap.read(); }, [open, now, wrap, away]);
  // Done and Open again replace the button that was pressed: the keyboard stays at the one that took its place.
  const back = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  useEffect(() => { if (pressed.current) { pressed.current = false; back.current?.querySelector<HTMLElement>(".wu-again button")?.focus(); } }, [phase]);
  if (!record || !seen) return null;
  const fold = (on: boolean) => { pressed.current = true; wrap.done(on); if (on) store.say("Folded until tomorrow."); };
  return (
    <div ref={back} class="wu" data-mini-region="wrapup" data-mini-region-label="Wrap up the day">
      <Notes wrap={wrap} now={now} />
      {phase === "open" && waits && <Button size="sm" kind="ghost" onClick={() => setAnyway(true)}>Wrap up the day</Button>}
      {open && <Card store={store} wrap={wrap} now={now} from={record.from} onDone={() => fold(true)} />}
      {phase === "folded" && !waits && (
        <div class="wu-folded"><Icon name="check" size={13} /><span>Done for today</span>
          <span class="wu-again"><Button size="sm" kind="ghost" onClick={() => fold(false)}>Open again</Button></span></div>
      )}
    </div>
  );
}

/** What the person wrote for today on an earlier evening, until it is ticked off. */
function Notes({ wrap, now }: { wrap: WrapUp; now: number }) {
  const record = wrap.record.value, last = wrap.ticked.value;
  if (!record) return null;
  const due: (WrapNote & { off?: boolean })[] = notesDue(record, now);
  if (last && now <= last.at) due.push({ ...last, off: true });
  if (!due.length) return null;
  due.sort((a, b) => a.day.localeCompare(b.day));
  const yesterday = (day: string) => dayAfter(new Date(`${day}T12:00`).getTime()) === dayOf(now);
  return (
    <ul class="wu-notes" aria-label="What you wrote for today">
      {due.map((n) => (
        <li key={n.day} data-off={n.off ? "" : undefined}>
          <Checkbox checked={!!n.off} onChange={(v) => (v ? wrap.tick(n) : wrap.untick())} label={<><span class="wu-note-t">{n.text}</span>
            <span class="wu-when">{n.off ? "Ticked off" : yesterday(n.day) ? "One thing for today" : `Written ${new Date(`${n.day}T12:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}`}</span></>} />
        </li>
      ))}
    </ul>
  );
}

function Card({ store, wrap, now, from, onDone }: { store: Store; wrap: WrapUp; now: number; from: number; onDone: () => void }) {
  const input = wrap.input.value;
  const today = dayOf(now);
  const [words, setWords] = useState(() => wrap.record.peek()?.notes.find((n) => n.day === today)?.text ?? "");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const v = input ? veiled(input) : null, w = v ? buildWrap(v, now) : null;
  const close = wrap.close;
  const tasks = openTasks(v && readable(v.board) ? v.board.out : null, v?.schedule.hidden ? [] : close.passed.value, close.moves.value, now);
  const others = otherLines(w?.sections.find((s) => s.id === "open")?.lines ?? []);
  // Once the last open thing is dealt with the parts fold to one line. A day that had nothing open to begin with keeps its parts.
  const clear = !!v && nothingOpen(v, others, tasks);
  const hadOpen = useRef(false);
  if (v && !clear) hadOpen.current = true;
  const [parts, setParts] = useState(false);
  const folded = clear && hadOpen.current && !parts;
  const box = useRef<HTMLDivElement>(null), follow = useFollow(box, tasks.busy);
  const go = (t: OpenTarget) => { wrap.stale(true); store.open(t); };
  const pick = (fn: () => void) => () => { setMenu(null); fn(); };
  return (
    <section class="wu-card" aria-labelledby="wu-title" data-testid="wrapup">
      <div class="wu-head">
        <h2 class="wu-title" id="wu-title">Wrap up the day</h2>
        {wrap.busy.value && input && <span class="wu-busy" role="status"><Spinner size={10} /><span class="sr">Checking again</span></span>}
        <IconButton icon="more" label="More for Wrap up the day" haspopup="menu" expanded={!!menu} onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setMenu(menu ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
        }} />
        {menu && (
          <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="More for Wrap up the day" onClose={() => setMenu(null)}>
            <MenuItem icon="refresh" onClick={pick(() => void wrap.read(true))}>Check again</MenuItem>
            <MenuSep />
            {HOURS.map((h) => <MenuItem key={h} check={h === from} onClick={pick(() => { wrap.from(h); if (new Date().getHours() < h) store.say(`It shows from ${hourWord(h)}.`); })}>{`Show from ${hourWord(h)}`}</MenuItem>)}
          </Popover>
        )}
      </div>
      <div ref={box}>
        {!w ? <p class="wu-none" role="status">Reading your day…</p>
          : folded ? <DayClosed close={close} tasks={tasks} now={now} go={go} follow={follow} onShow={() => { follow(""); setParts(true); }} />
          : <div class="wu-parts">{w.sections.map((s) => <Part key={s.id} s={s}>
            {s.id === "open" && (others.length || tasks.rows.length || tasks.planned.length || tasks.moved.length)
              ? <OpenPart close={close} others={others} tasks={tasks} team={wrap.team} now={now} go={go} follow={follow} />
              : s.lines.length ? <WrapLines lines={s.lines} go={go} label={`wu-h-${s.id}`} /> : <p class="wu-none">{s.empty}</p>}
          </Part>)}</div>}
        <span class="sr" role="status">{close.said.value}</span>
      </div>
      {w?.notes.map((n) => <p key={n} class="wu-none">{n}</p>)}
      <div class="wu-tomorrow">
        <Field label="One thing for tomorrow" value={words} placeholder="Write one thing to start with"
          hint="Kept on this device. It shows here from tomorrow until you tick it off." onInput={(v) => { const t = v.slice(0, NOTE_MAX); setWords(t); wrap.note(t); }} />
        <span class="wu-end">
          {close.offers.value.checkin && <Button kind="ghost" title="Open Check-ins with what you finished today picked. Nothing is posted until you post it." onClick={() => go(writeCheckin(Date.now()))}>Write a check-in</Button>}
          <span class="wu-again"><Button kind="primary" onClick={onDone}>Done for today</Button></span>
        </span>
      </div>
    </section>
  );
}

function Part({ s, children }: { s: WrapSection; children: ComponentChildren }) {
  return <div class="wu-part" data-part={s.id}><h3 class="wu-h" id={`wu-h-${s.id}`}>{s.title}</h3>{children}</div>;
}
