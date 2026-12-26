// "Calls this page makes" (Labs, `labsPageCalls`): a panel under the page, in the same frame as Page checks. The first line says
// what went wrong in words; a row says how and where a call went, how it ended, and when, on one time axis; "Watch what this does"
// leaves only what one press on the page caused. Nothing here is drawn, and no engine is asked, with the panel closed.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Banner, Button, Disclosure, Empty, Icon, IconButton, MenuItem, MenuSep, Skeleton } from "@mini/kit";
import { axisOf, endOf, filesLine, groupSaid, headline, isOwn, nameOf, resultSaid, sizeSaid, stateOf, statusMeans, timeSaid, watchedLine, type Axis, type Call, type Digest, type Group, type State } from "../core/calls";
import { cover } from "../core/cover";
import { callsShown, clockSaid, closeCalls, copyAddress, copyCurl, copyReport, digestFor, endWatch, getTests, look, NOT_KNOWN, noTests, openCalls, openInTests, pageHost, settling, shown, starting, startWatch, trackerFor, watch, whyNoCalls, type Look } from "../live";
import { Dock } from "../../pagecheck/ui/Dock";
import { panel, runView } from "../../pagecheck/checks";
import { mini } from "../../mini";
import { pages } from "../../pages";
import { activeTab } from "../../state";
import { anchorBelow, Popup } from "../../ui/common";
import "./pagecalls.css";

export const CALLS_LABEL = "Calls this page makes";
const sorry = (e: unknown) => mini.ui.toastError((e as Error)?.message || "That didn't work. Try again.");

/** Open the panel. A page check that runs or waits to be looked through keeps its place. */
export function showCalls(back?: () => void): void {
  const run = runView.peek();
  if ((run && !run.done) || panel.peek()?.view === "draft" || panel.peek()?.view === "choose") { mini.ui.toast("Finish the page check first."); return; }
  panel.value = null;
  openCalls(back);
}
/** The row in the Browser's More menu. */
export const PageCallsItem = ({ onDone }: { onDone(): void }) => <MenuItem icon="server" onClick={() => { onDone(); showCalls(); }}>{CALLS_LABEL}</MenuItem>;

export function PageCallsSurface() {
  // One panel at a time under the page: the one asked for last.
  if (!shown.value || panel.value) return null;
  return <CallsPanel />;
}

const ICON: Record<State, string> = { failed: "x", slow: "clock", ok: "check", timed: "minus" };
export const Sign = ({ state, size = 14 }: { state: State; size?: number }) => <span class="pn-sign" data-state={state} aria-hidden="true"><Icon name={ICON[state]} size={size} /></span>;

/** Narrow enough that the header has room for one button: copying goes into More (pagecalls.css hides it there at the same width). */
function useTight(): boolean {
  const [tight, setTight] = useState(innerWidth <= 480);
  useEffect(() => { const on = () => setTight(innerWidth <= 480); addEventListener("resize", on); return () => removeEventListener("resize", on); }, []);
  return tight;
}

function CallsPanel() {
  const tab = activeTab.value;
  void pages.value;
  const l = look.value, w = watch.value, no = whyNoCalls(tab), mine = l?.tabId === tab?.id ? l : null;
  const watching = !!w && w.tabId === mine?.tabId, on = watching && w?.to === undefined;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [oldest, setOldest] = useState(false);
  const tight = useTight();
  const { calls, alone } = useMemo(() => (mine ? callsShown(mine, watching ? w : null) : { calls: [], alone: 0 }), [mine, w, watching]);
  const d = useMemo(() => digestFor(calls), [calls, tab?.url]);
  const line = watching ? watchedLine(d) : headline(d, mine?.openedAt === undefined ? "in what Mini has of this tab" : "since the page opened");
  const ready = mine?.state === "ready", trouble = d.failed + d.slow + d.files.failed.length > 0;
  const put = (fn: () => void) => () => { setMenu(null); fn(); };
  const back = shown.value?.back;
  return (
    <Dock label={CALLS_LABEL} title={CALLS_LABEL} region="page-calls" back="Back to the page check" onBack={back ? () => { closeCalls(); back(); } : undefined} onClose={closeCalls}
      actions={ready && !no ? <>
        {trouble && !on && <span class="pn-copy"><Button size="sm" kind="ghost" icon="copy" onClick={() => void copyReport(d, line)}>Copy for a bug report</Button></span>}
        {on ? <Button size="sm" kind="primary" icon="check" onClick={() => void endWatch().catch(sorry)}>Done</Button>
          : <Button size="sm" kind="primary" icon="eye" disabled={starting.value} onClick={() => void startWatch().catch(sorry)}>{watching ? "Watch again" : "Watch what this does"}</Button>}
        {(!watching || (tight && trouble && !on)) && <IconButton icon="more" label="More" haspopup="menu" active={!!menu} onClick={(e) => setMenu(anchorBelow(e.currentTarget as Element, 220))} />}
      </> : undefined}>
      {noTests.value && <Banner tone="info" icon="download" title="Tests is not here yet." onDismiss={() => { noTests.value = false; }} dismissLabel="Not now" action={<Button size="sm" onClick={getTests}>Get Tests</Button>}>Get it from the Library, then press Open in Tests again.</Banner>}
      {no ? <Empty icon="server" title="No calls to show" sub={no} />
        : mine?.state === "unavailable" ? <Empty icon="warn" title="The calls couldn't be read" sub="The page may still be opening." action={<Button onClick={() => { const b = shown.peek(); shown.value = null; shown.value = b ?? {}; }}>Try again</Button>} />
        : !mine || !ready ? <div role="status" aria-busy="true" aria-label="Reading the page's calls">{[0, 1, 2].map((i) => <div key={i} style={{ padding: "var(--sp-2)" }}><Skeleton height={24} /></div>)}</div>
        : <Calls key={watching ? w?.from : mine.tabId} d={d} l={mine} line={line} mode={on ? "watching" : watching ? "watched" : "all"} oldest={oldest || watching} alone={alone} />}
      {menu && (
        <Popup label="More" x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)}>
          {!watching && <><MenuItem icon="down" check selected={!oldest} onClick={put(() => setOldest(false))}>Newest first</MenuItem>
          <MenuItem icon="up" check selected={oldest} onClick={put(() => setOldest(true))}>Oldest first</MenuItem></>}
          {(!trouble || tight) && <>{!watching && <MenuSep />}<MenuItem icon="copy" onClick={put(() => void copyReport(d, line))}>Copy for a bug report</MenuItem></>}
        </Popup>
      )}
    </Dock>
  );
}

function Calls({ d, l, line, mode, oldest, alone }: { d: Digest; l: Look; line: string; mode: "all" | "watching" | "watched"; oldest: boolean; alone: number }) {
  const [only, setOnly] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const host = pageHost(), bad = d.own.filter((g) => g.state === "failed" || g.state === "slow");
  // Failed before slow, each in the order they were sent. Without trouble left to show, everything is shown again.
  const picked = only && bad.length ? [...bad].sort((a, b) => Number(b.state === "failed") - Number(a.state === "failed")) : oldest ? d.own : [...d.own].reverse();
  const axis = useMemo(() => axisOf(picked.flatMap((g) => g.calls)), [d, only, oldest]);
  const again = d.repeated ? `${callName(d.repeated.says, host)} went out ${d.repeated.calls.length} times.` : "";
  const worst: State = d.failed ? "failed" : d.slow ? "slow" : d.told ? "ok" : "timed";
  if (mode === "watching") return (
    <div class="pn-watch">
      <p class="pn-watch-say" role="status"><span class="pn-beat" aria-hidden="true" />Do one thing on the page now, like pressing Save. Then press Done.</p>
      {d.own.length > 0 && <List groups={picked} axis={axis} host={host} open={open} setOpen={setOpen} />}
    </div>
  );
  if (mode === "watched" && settling.value && !d.own.length) return <p class="pn-watch-say" role="status"><span class="pn-beat" aria-hidden="true" />Waiting for the last answers.</p>;
  if (!d.own.length && !d.files.failed.length) return <>
    <Empty icon="server" title={mode === "watched" ? "That sent no calls" : "No calls yet"} sub={mode === "watched" ? "The page did it without a server, or the answer is still on its way. It shows here once it comes." : "When this page asks a server for something, or sends a form, it shows here once it is answered."}
      action={mode === "watched" ? <Button onClick={() => { watch.value = null; }}>Show all calls</Button> : undefined} />
    <Files d={d} l={l} host={host} />
    {alone > 0 && <Alone n={alone} />}
  </>;
  return <>
    <div class="pn-head">
      {d.own.length > 0 && <Sign state={worst} size={18} />}
      <div>
        <p class="pc-said" role="status">{line}</p>
        {again && <p class="pc-note">{again}</p>}
        {!d.told && <p class="pc-note">This engine only tells how long each took, not whether it failed.</p>}
      </div>
      {mode === "watched" ? <Button size="sm" kind="ghost" onClick={() => { watch.value = null; }}>Show all calls</Button>
        : bad.length > 0 && bad.length < d.own.length ? <Button size="sm" kind="ghost" pressed={only} onClick={() => setOnly(!only)}>{only ? "Show all calls" : bad.length === 1 ? "Show it" : "Show these"}</Button> : null}
    </div>
    {picked.length > 0 && <List groups={picked} axis={axis} host={host} open={open} setOpen={setOpen} />}
    <Files d={d} l={l} host={host} />
    {alone > 0 && <Alone n={alone} />}
  </>;
}
const Alone = ({ n }: { n: number }) => <p class="pc-note pn-alone">{n === 1 ? "1 call is left out: the page makes it" : `${n} calls are left out: the page makes them`} every few seconds by itself.</p>;
const callName = (c: Call, host: string) => nameOf(c, host, cover(c.url).path);

function List({ groups, axis, host, open, setOpen }: { groups: readonly Group[]; axis: Axis; host: string; open: string | null; setOpen(k: string | null): void }) {
  return (
    <div class="pn-table">
      <div class="pn-axis" aria-hidden="true"><span class="pn-scale" title={axis.breaks.length ? "Time in which nothing was under way is left out" : undefined}><i>0</i>{axis.breaks.map((x) => <b key={x} style={{ left: `${x * 100}%` }} />)}<i>{timeSaid(axis.ms)}</i></span></div>
      <ol class="pn-list">{groups.map((g) => <Row key={g.key} g={g} axis={axis} host={host} open={open === g.key} onOpen={() => setOpen(open === g.key ? null : g.key)} />)}</ol>
    </div>
  );
}

function Row({ g, axis, host, open, onOpen }: { g: Group; axis: Axis; host: string; open: boolean; onOpen(): void }) {
  const c = g.says, path = cover(c.url).path, n = g.calls.length;
  return (
    <li class="pn-item" data-open={open ? "" : undefined}>
      <button type="button" class="pn-row" aria-expanded={open} onClick={onOpen}>
        <Sign state={g.state} />
        <span class="pn-name" title={cover(c.url).url}>{c.method && <span class="pn-how">{c.method}</span>}<span class="pn-path">{c.host !== host && <span class="pn-host">{c.host}</span>}{path}</span>{n > 1 && <span class="pn-times num">{n} times</span>}</span>
        <span class="pn-said num" data-state={g.state}>{groupSaid(g)}</span>
        <span class="pn-track" aria-hidden="true">
          {axis.breaks.map((x) => <b key={x} style={{ left: `${x * 100}%` }} />)}
          {g.calls.map((x) => <i key={x.seq} data-state={stateOf(x)} style={{ left: `${axis.x(x.at) * 100}%`, width: `${Math.max(0, axis.x(endOf(x)) - axis.x(x.at)) * 100}%` }} />)}
        </span>
      </button>
      {open && <Detail g={g} />}
    </li>
  );
}

function Detail({ g }: { g: Group }) {
  const c = g.says, means = statusMeans(c), n = g.calls.length;
  const sent = `Sent at ${clockSaid(c.at)}${c.ms !== undefined ? `, took ${timeSaid(c.ms)}` : ""}${c.bytes ? `, ${sizeSaid(c.bytes)} came back` : ""}.`;
  return (
    <div class="pn-detail">
      {means && <p class="pn-means">{means}</p>}
      {n === 1 ? <p class="pc-note num">{sent}</p> : <ol class="pn-each">{g.calls.slice(-30).map((x) => <li key={x.seq} class="num"><Sign state={stateOf(x)} size={12} />{clockSaid(x.at)}<span>{resultSaid(x)}</span></li>)}</ol>}
      <p class="pn-url">{cover(c.url).url}</p>
      <div class="pn-acts">
        <Button size="sm" icon="popout" onClick={() => void openInTests(c)}>Open in Tests</Button>
        <Button size="sm" kind="ghost" icon="copy" onClick={() => void copyAddress(c)}>Copy address</Button>
        <Button size="sm" kind="ghost" icon="term" onClick={() => void copyCurl(c)}>Copy as curl</Button>
      </div>
      <p class="pc-note">{NOT_KNOWN} Add them in Tests before you send it.</p>
    </div>
  );
}

const KINDS: readonly [string, string][] = [["document", "Pages"], ["script", "Scripts"], ["stylesheet", "Styles"], ["image", "Pictures"], ["font", "Fonts"], ["media", "Sound and video"], ["", "Other files"]];
/** Pictures, styles, scripts, fonts and trackers: one line, and what kinds they are behind it. */
function Files({ d, l, host }: { d: Digest; l: Look; host: string }) {
  if (!d.files.n) return null;
  const tracker = trackerFor(host), rest = callsShown(l, watch.value).calls.filter((c) => !isOwn(c, tracker)), known = KINDS.map(([k]) => k).filter(Boolean);
  const trackers = rest.filter((c) => tracker(c.host)), files = rest.filter((c) => !tracker(c.host));
  const rows = [...KINDS.map(([k, name]) => ({ name, of: files.filter((c) => (k ? c.kind === k : !known.includes(c.kind))) })), { name: "Ads and analytics", of: trackers }].filter((r) => r.of.length);
  return (
    <div class="pn-files">
      <Disclosure title={filesLine(d.files)} defaultOpen={false}>
        {d.files.failed.length > 0 && <ul class="pn-lost">{d.files.failed.slice(0, 20).map((c) => <li key={c.seq}><Sign state="failed" size={12} /><span class="pn-path">{callName(c, host)}</span><span class="num">{resultSaid(c)}</span></li>)}</ul>}
        <dl class="pn-kinds">{rows.map((r) => <div key={r.name}><dt>{r.name}</dt><dd class="num">{r.of.length}{r.of.some((c) => c.bytes) ? ` · ${sizeSaid(r.of.reduce((n, c) => n + (c.bytes ?? 0), 0))}` : ""}</dd></div>)}</dl>
      </Disclosure>
    </div>
  );
}
