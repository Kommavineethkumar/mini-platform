// mini://updates, "Page updates": what is new on the pages the person watches, and when Mini tells them. The daily summary opens
// it. Opening a row, or its check mark, is having looked: the row goes here and everywhere else, with an Undo until the next change.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Disclosure, Empty, Field, IconButton, PageHead, SettingRow, Toggle, ago, useDelayed, useListMotion } from "@mini/kit";
import { QUIET_FROM, QUIET_TO, SUMMARY_AT, isClock, isQuietClock, summaryClock, type UpdatePrefs } from "../core/updateSummary";
import { followPageUpdates, loadPageUpdates, markSeen, pageUpdates, saveOnPhone, saveUpdatePrefs, setRightAway, updatePrefs, updatesOnPhone, type PageUpdate } from "../pageUpdates";
import { newWords } from "../watch/posts/words";
import { openWatchHistory } from "../watchPages";
import { SiteTile, placeOf } from "./common";
import { focusFell } from "./focusFell";
import "./PageUpdates.css";

/** "9:00 AM" or "09:00", as this computer writes it. */
export const clockWords = (clock: string): string => new Date(2000, 0, 1, Number(clock.slice(0, 2)), Number(clock.slice(3))).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** The person's choices in one line, so the times are known without opening them. */
export function timesWords(p: UpdatePrefs): string {
  const at = summaryClock(p);
  return [at ? `One summary at ${clockWords(at)}.` : "No summary.", p.quiet && `Quiet from ${clockWords(p.quiet.from)} to ${clockWords(p.quiet.to)}.`].filter(Boolean).join(" ");
}

/** What the page says now, and what it said before when that is one short line too. The page's own words. */
function Words({ u }: { u: PageUpdate }) {
  const now = u.quote ?? u.added?.[0], before = u.gone?.length === 1 && u.added?.length === 1 ? u.gone[0] : undefined;
  if (u.posts) return <span class="pu-now" dir="auto">{u.posts.n > 1 ? newWords(u.posts, u.ask) : u.now}</span>;
  if (!now) return <span class="pu-now">{u.gone?.[0] ? <>No longer says “<span dir="auto">{u.gone[0]}</span>”</> : "Changed"}</span>;
  return <><span class="pu-now" dir="auto">{now}</span>{before && <span class="pu-was">Before: <span dir="auto">{before}</span></span>}</>;
}

/** Several new posts, each a press away. Reading one leaves the others here. */
function Posts({ u, onOpen }: { u: PageUpdate; onOpen(u: PageUpdate): void }) {
  const list = u.posts?.list.filter((p) => p.url) ?? [], more = (u.posts?.n ?? 0) - list.length;
  return (
    <ul class="pu-posts" aria-label={`New on ${u.title}`}>
      {list.map((p) => { const { quote: _q, ...rest } = u; return <li key={p.url}><button type="button" dir="auto" onClick={() => onOpen({ ...rest, url: p.url ?? u.url, title: p.title })}>{p.title}</button></li>; })}
      {more > 0 && <li class="muted">and {more} more</li>}
    </ul>
  );
}

export function PageUpdatesPage({ onOpen }: { onOpen(u: PageUpdate): void }) {
  useEffect(followPageUpdates, []);
  const { status, list, watching } = pageUpdates.value, now = Date.now(), slow = useDelayed(status === "loading");
  const [said, setSaid] = useState<{ text: string; ids: string[] } | null>(null), [problem, setProblem] = useState("");
  const heading = useRef<HTMLSpanElement>(null), rows = useRef<HTMLUListElement>(null);
  useListMotion(rows, list.map((u) => u.id));
  const run = async (step: () => Promise<unknown>, sorry: string, after?: () => void) => {
    setProblem("");
    try { await step(); after?.(); } catch { setProblem(sorry); }
    if (focusFell()) heading.current?.focus({ preventScroll: true });
  };
  const seen = (us: readonly PageUpdate[], text: string) => run(() => markSeen(us.map((u) => u.id)), "Couldn’t save that. Try again.", () => setSaid({ text, ids: us.map((u) => u.id) }));
  const undo = () => { const ids = said?.ids ?? []; setSaid(null); void run(() => markSeen(ids, false), "Couldn’t undo that. Try again."); };
  return (
    <div class="int"><div class="int-in pu-page" data-testid="page-updates">
      <PageHead icon="eye" title={<span ref={heading} tabIndex={-1}>Page updates</span>} count={list.length || undefined}
        right={list.length > 1 ? <Button size="sm" kind="ghost" icon="check" onClick={() => void seen(list, `Marked ${list.length} pages as seen.`)}>Mark all as seen</Button> : undefined} />
      {slow && <p role="status">Loading your updates…</p>}
      {status === "unavailable" && <div><p role="alert">Couldn’t load the updates.</p><Button size="sm" onClick={() => void loadPageUpdates()}>Try again</Button></div>}
      <div class="pu-said" role="status">{said && <>{said.text}<Button size="sm" kind="ghost" onClick={undo}>Undo</Button></>}</div>
      {problem && <p role="alert">{problem}</p>}
      {status === "ready" && !list.length && <Empty icon="eye" title="Nothing new" sub={watching ? "When a page you watch changes, it shows here." : "Pages you ask Mini to watch show here when they change."} />}
      {list.length > 0 && (
        <ul ref={rows} class="hist-rows" aria-label="Pages that changed">
          {list.map((u) => (
            <li class="hist-row pu-row" key={u.id} data-flip-key={u.id}>
              <SiteTile url={u.url} title={u.title} />
              <button type="button" class="lnk" onClick={() => { onOpen(u); void run(() => markSeen([u.id]), "The page is open, but it couldn’t be marked as seen."); }}>
                <span class="ti" dir="auto">{u.title}</span>
                <Words u={u} />
                <span class="ho">{[placeOf(u.url, u.title), ago(u.at, now), !u.posts && u.times > 1 && `changed ${u.times} times`, u.rightAway && u.goesOn && "tells you right away"].filter(Boolean).join(" · ")}</span>
              </button>
              {!u.posts && u.times > 1 && <IconButton icon="history" size={14} label={`See each change of ${u.title}`} title="See each change" onClick={() => void openWatchHistory(u.id)} />}
              {u.goesOn && <IconButton icon="bell" size={14} pressed={u.rightAway} active={u.rightAway} label={`Tell me right away when ${u.title} changes`} title={u.rightAway ? "Tells you right away. Press to wait for the summary instead" : "Tell me right away next time"}
                onClick={() => void run(() => setRightAway(u.id, !u.rightAway), "Couldn’t save that. Try again.")} />}
              <IconButton icon="check" size={14} label={`Mark ${u.title} as seen`} title="Mark as seen" onClick={() => void seen([u], `Marked “${u.title}” as seen.`)} />
              {u.posts && u.posts.n > 1 && <Posts u={u} onOpen={onOpen} />}
            </li>
          ))}
        </ul>
      )}
      <Times onSave={(p) => run(() => saveUpdatePrefs(p), "Couldn’t save the time. Try again.")} onPhone={(on) => run(() => saveOnPhone(on), "Couldn’t save that. Try again.")} />
    </div></div>
  );
}

/** A time field that keeps what is typed until it is a whole time. */
function Clock({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) {
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  return <Field ariaLabel={label} type="time" value={typed} width="fit-content" onInput={(v) => { setTyped(v); if (isClock(v) && v !== value) onChange(v); }} />;
}

function Times({ onSave, onPhone }: { onSave(p: UpdatePrefs): void; onPhone(on: boolean): void }) {
  const p = updatePrefs.value, { summaryAt: at, quiet } = p, moved = !!at && isQuietClock(at, quiet);
  return (
    <Disclosure title="When Mini tells you" sub={timesWords(p)} class="pu-times">
      <SettingRow first title="Daily summary" sub={moved && quiet ? `Comes at ${clockWords(quiet.to)}, when your quiet hours end.` : "All changes in one notice. None on a day without changes."}
        control={<span class="pu-ctl">{at && <Clock label="Time of the summary" value={at} onChange={(v) => onSave({ ...p, summaryAt: v })} />}<Toggle on={!!at} label="Daily summary" onChange={(on) => onSave({ ...p, summaryAt: on ? SUMMARY_AT : null })} /></span>} />
      <SettingRow title="Quiet hours" sub="No notices about pages between these times."
        control={<span class="pu-ctl">{quiet && <><Clock label="Quiet hours start" value={quiet.from} onChange={(from) => onSave({ ...p, quiet: { ...quiet, from } })} /><span class="muted">to</span><Clock label="Quiet hours end" value={quiet.to} onChange={(to) => onSave({ ...p, quiet: { ...quiet, to } })} /></>}
          <Toggle on={!!quiet} label="Quiet hours" onChange={(on) => onSave({ ...p, quiet: on ? { from: QUIET_FROM, to: QUIET_TO } : null })} /></span>} />
      <SettingRow title="On your paired phone" sub="Shows what changed in Mini on a phone you paired, while it is open there. Nothing goes to its lock screen."
        control={<Toggle on={updatesOnPhone.value} label="On your paired phone" onChange={onPhone} />} />
    </Disclosure>
  );
}
