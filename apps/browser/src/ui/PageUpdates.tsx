// mini://updates, "Page updates": what is new on the pages the person watches, and when Mini tells them. The daily summary opens
// it. Opening a row, or its check mark, is having looked: the row goes here and everywhere else, with an Undo until the next change.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Disclosure, Empty, Field, IconButton, MenuItem, PageHead, SettingRow, Toggle, ago, useDelayed, useListMotion } from "@mini/kit";
import { QUIET_FROM, QUIET_TO, SUMMARY_AT, isClock, isQuietClock, summaryClock, type UpdatePrefs } from "../core/updateSummary";
import { followPageUpdates, loadPageUpdates, markSeen, pageUpdates, saveOnPhone, saveUpdatePrefs, setRightAway, updatePrefs, updatesOnPhone, type PageUpdate } from "../pageUpdates";
import { displayUrl } from "../core/url";
import { clockWords } from "../watch/core/list";
import { newWords } from "../watch/posts/words";
import { HISTORY_LABEL, openWatchHistory } from "../watchPages";
import { ROW_MENU_WIDTH } from "./Pages";
import { Popup, SiteTile, anchorBelow, placeOf } from "./common";
import { focusFell } from "./focusFell";
import "./ReadLater.css";
import "./PageUpdates.css";

/** The person's choices in one line, so the times are known without opening them. */
export function timesWords(p: UpdatePrefs): string {
  const at = summaryClock(p);
  return [at ? `One summary at ${clockWords(at)}.` : "No summary.", p.quiet && `Quiet from ${clockWords(p.quiet.from)} to ${clockWords(p.quiet.to)}.`].filter(Boolean).join(" ");
}

/** What the page says now, and what it said before when that is one short line too. The page's own words. */
function Words({ u }: { u: PageUpdate }) {
  const now = u.quote ?? u.added?.[0], before = u.gone?.length === 1 && u.added?.length === 1 ? u.gone[0] : undefined;
  if (u.posts) return <span class="pu-now" dir="auto">{u.posts.n > 1 || u.posts.more ? newWords(u.posts, u.ask) : u.now}</span>;
  if (!now) return <span class="pu-now">{u.gone?.[0] ? <>No longer says “<span dir="auto">{u.gone[0]}</span>”</> : "Changed"}</span>;
  return <><span class="pu-now" dir="auto">{now}</span>{before && <span class="pu-was">Before: <span dir="auto">{before}</span></span>}</>;
}

/** Several new posts, each a press away. Reading one leaves the others here. */
function Posts({ u, onOpen }: { u: PageUpdate; onOpen(u: PageUpdate): void }) {
  const list = u.posts?.list.filter((p) => p.url) ?? [], more = (u.posts?.n ?? 0) - list.length, { quote: _q, ...rest } = u;
  return (
    <ul class="pu-posts" aria-label={`New on ${u.title}`}>
      {list.map((p) => <li key={p.url}><button type="button" title={p.title} dir="auto" onClick={() => onOpen({ ...rest, url: p.url ?? u.url, title: p.title })}>{p.title}</button></li>)}
      {more > 0 && <li class="muted">and {more} more</li>}
      {u.posts?.more && <li><button type="button" onClick={() => onOpen(rest)}>There may be more. Open the site</button></li>}
    </ul>
  );
}

/** Whether there is more to see of how it changed than the row says. */
const hasMore = (u: PageUpdate): boolean => !u.posts && u.times > 1;

export function PageUpdatesPage({ onOpen }: { onOpen(u: PageUpdate): void }) {
  useEffect(followPageUpdates, []);
  const { status, list, watching } = pageUpdates.value, now = Date.now(), slow = useDelayed(status === "loading");
  const [said, setSaid] = useState<{ text: string; ids: string[] } | null>(null), [problem, setProblem] = useState("");
  const heading = useRef<HTMLSpanElement>(null), rows = useRef<HTMLUListElement>(null);
  useListMotion(rows, list.map((u) => u.id));
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; opener: HTMLElement } | null>(null), menuRow = menu ? list.find((u) => u.id === menu.id) : undefined;
  const closeMenu = () => { const opener = menu?.opener; setMenu(null); if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  const gone = useRef<number>();
  const run = async (step: () => Promise<unknown>, sorry: string, after?: () => void) => {
    setProblem("");
    try { await step(); after?.(); } catch { gone.current = undefined; setProblem(sorry); }
    if (focusFell()) heading.current?.focus({ preventScroll: true });
  };
  // A row that is seen takes its button with it: the keyboard goes on to the same button of the row now in its place, and to the heading after the last one.
  useLayoutEffect(() => {
    const at = gone.current;
    gone.current = undefined;
    if (at === undefined || !focusFell()) return;
    const left = rows.current?.querySelectorAll<HTMLElement>("[data-seen] button") ?? [];
    (left[Math.min(at, left.length - 1)] ?? heading.current)?.focus({ preventScroll: true });
  }, [list]);
  // As in Read later and Watched pages: plain Up and Down walk the pages, whose rows each hold several controls.
  const rowKey = (e: KeyboardEvent) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const links = [...(rows.current?.querySelectorAll<HTMLElement>(".lnk") ?? [])], at = links.indexOf(e.currentTarget as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    links[at + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
  };
  const seen = (us: readonly PageUpdate[], text: string) => run(() => markSeen(us.map((u) => u.id)), "Couldn’t save that. Try again.", () => setSaid({ text, ids: us.map((u) => u.id) }));
  const undo = () => { const ids = said?.ids ?? []; setSaid(null); void run(() => markSeen(ids, false), "Couldn’t undo that. Try again."); };
  return (
    <div class="int"><div class="int-in rl-page pu-page" data-testid="page-updates">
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
            <li class="hist-row rl-row pu-row" key={u.id} data-flip-key={u.id} onContextMenu={(e) => { const opener = e.currentTarget.querySelector<HTMLElement>(".lnk"); if (opener && (u.goesOn || hasMore(u))) { e.preventDefault(); setMenu({ id: u.id, x: e.clientX, y: e.clientY, opener }); } }}>
              <SiteTile url={u.url} title={u.title} />
              <button type="button" class="lnk" title={`${u.title}\n${displayUrl(u.url)}`} onKeyDown={rowKey} onClick={() => { onOpen(u); void run(() => markSeen([u.id]), "The page is open, but it couldn’t be marked as seen."); }}>
                <span class="ti" dir="auto">{u.title}</span>
                <Words u={u} />
                <span class="ho">{[placeOf(u.url, u.title), ago(u.at, now), !u.posts && u.times > 1 && `changed ${u.times} times`].filter(Boolean).join(" · ")}</span>
              </button>
              <span class="row-acts rl-done" data-seen=""><Button size="sm" kind="ghost" icon="check" label={`Mark ${u.title} as seen`} title="Mark as seen" onClick={() => { gone.current = list.indexOf(u); void seen([u], `Marked “${u.title}” as seen.`); }}><span class="rl-word">Mark as seen</span></Button></span>
              {(u.goesOn || hasMore(u)) && <span class="row-acts rl-done"><IconButton icon="more" size={13} label={`More for ${u.title}`} haspopup="menu" expanded={menu?.id === u.id} onClick={(e) => { const opener = e.currentTarget as HTMLElement; setMenu(menu?.id === u.id ? null : { id: u.id, ...anchorBelow(opener, ROW_MENU_WIDTH), opener }); }} /></span>}
              {u.posts && (u.posts.n > 1 || u.posts.more) && <Posts u={u} onOpen={onOpen} />}
            </li>
          ))}
        </ul>
      )}
      {menu && menuRow && (
        <Popup x={menu.x} y={menu.y} width={ROW_MENU_WIDTH} label="Page actions" onClose={closeMenu}>
          {hasMore(menuRow) && <MenuItem icon="history" onClick={() => { closeMenu(); void openWatchHistory(menuRow.id); }}>{HISTORY_LABEL}</MenuItem>}
          {menuRow.goesOn && <MenuItem icon="bell" check={menuRow.rightAway} onClick={() => { closeMenu(); void run(() => setRightAway(menuRow.id, !menuRow.rightAway), "Couldn’t save that. Try again."); }}>Tell me right away</MenuItem>}
        </Popup>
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
