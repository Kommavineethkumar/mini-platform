// Wrap up the day (Labs, `labsWrapup`): the card that closes the day, the small line written the evening before, and the folded
// state between them. App.tsx mounts it only while the lab is on and the dashboard is the person's own to look at. The words and
// what they rest on are in core/wrapup.ts. While the card is open the suggestion shelves wait (`wrapOpen`), and while the setup
// checklist shows the card waits behind one button: one block at a time.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Field, Icon, IconButton, MenuItem, MenuSep, Popover, Spinner } from "@mini/kit";
import { HOURS, NOTE_MAX, buildWrap, dayAfter, dayOf, hourWord, notesDue, phaseOf, type WrapInput, type WrapNote, type WrapSection, type WrapSource } from "../core/wrapup";
import type { Store } from "../store";
import { WrapUp } from "../wrapUpState";
import { audience, redact } from "./Redacted";
import { wrapOpen } from "./ctx";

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
  useEffect(() => { if (open) void wrap.read(); }, [open, now, wrap]);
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
  const w = input ? buildWrap(veiled(input), now) : null;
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
      {w ? (
        <div class="wu-parts">{w.sections.map((s) => <Part key={s.id} s={s} store={store} />)}</div>
      ) : <p class="wu-none" role="status">Reading your day…</p>}
      {w?.notes.map((n) => <p key={n} class="wu-none">{n}</p>)}
      <div class="wu-tomorrow">
        <Field label="One thing for tomorrow" value={words} placeholder="Write one thing to start with"
          hint="Kept on this device. It shows here from tomorrow until you tick it off." onInput={(v) => { const t = v.slice(0, NOTE_MAX); setWords(t); wrap.note(t); }} />
        <span class="wu-again"><Button kind="primary" onClick={onDone}>Done for today</Button></span>
      </div>
    </section>
  );
}

function Part({ s, store }: { s: WrapSection; store: Store }) {
  return (
    <div class="wu-part">
      <h3 class="wu-h" id={`wu-h-${s.id}`}>{s.title}</h3>
      {s.lines.length ? (
        <ul class="wu-lines" aria-labelledby={`wu-h-${s.id}`}>
          {s.lines.map((l) => (
            <li key={l.id}>
              <button type="button" class="wu-line" onClick={() => store.open(l.open)}>
                <span class="li-ic"><Icon name={l.icon} size={14} /></span>
                <span class="wu-line-t">{l.text}</span>
                {l.note && <span class="wu-when">{l.note}</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : <p class="wu-none">{s.empty}</p>}
    </div>
  );
}
