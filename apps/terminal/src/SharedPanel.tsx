// "Shared by your team": the runbooks and commands people in the workspace shared, newest first, after the runbooks that are planned within
// a day, and one command opened to read (a runbook opens in RunbookPanel.tsx). Everything here was written by others and arrives cleaned
// (commandShare.ts `readShared`): it is shown as text, never as HTML and never in xterm, and nothing in it runs. "Put at the prompt" types
// the command into the person's own shell without Enter.
import type { CollabStatus } from "@mini/sdk";
import { Badge, Button, Dialog, EmptyPanel, Icon, ListRow, useKeepFocus, useListMotion } from "@mini/kit";
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { ending } from "./cmdLog";
import { linesLeftOut, runLine, runWord, shareTitle } from "./commandShare";
import { nextPlan, soonFirst, whenWords } from "./plan";
import { doneWord, stepsWord } from "./runbook";
import type { TeamRunbook } from "./runbookRoom";
import { Names } from "./RunThroughs";
import { dayWord } from "./runThrough";
import { latest, newsAt, type TeamShare } from "./shareRoom";
import { SidePanel, since } from "./SidePanel";
import { Suggestions, type SuggestActs } from "./Suggestions";
import "./teamShare.css";

export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 20_000); return () => clearInterval(t); }, []);
  return Math.max(now, Date.now());
}

/** `failed`: the room could not be opened. */
export type RoomState = CollabStatus | "failed";
const isShut = (state: RoomState) => state === "access-removed" || state === "closed";
/** What stands in the place of what the team shared while it cannot be shown, or null. */
export function notHere(state: RoomState, onRetry: () => void) {
  return state === "failed" ? <EmptyPanel icon="cloudoff" size="compact" title="Could not reach what your team shared" body="Check your connection. Your terminal is not affected." action={{ label: "Try again", onClick: onRetry }} />
    : isShut(state) ? <EmptyPanel icon="lock" size="compact" announce title="You no longer have access" body="Ask someone who manages this workspace." />
    : state === "loading" ? <EmptyPanel kind="loading" size="compact" title="Getting what your team shared" /> : null;
}

/** In the place of one that is not here: not loaded yet, or not shared any more. */
export const missing = (state: RoomState, onRetry: () => void) => notHere(state, onRetry) ?? (state === "offline"
  ? <EmptyPanel icon="cloudoff" size="compact" announce title="Not on this device yet" body="You are offline. It opens when you are back online, if it is still shared." />
  : <EmptyPanel icon="eyeoff" size="compact" announce title="This is no longer shared" body="It was taken off your team's list." />);

/**
 * While the keyboard is in the list each row keeps its place and a new one goes last; the order is made anew once it has left. A press on
 * a row takes the keyboard out of the rows, to the panel around them, where buttons take no focus (Safari's engine): that is not leaving.
 */
function useStill<T extends { key: string }>(list: RefObject<HTMLElement>, rows: readonly T[]): T[] {
  const held = useRef(false), order = useRef<string[]>([]), [, again] = useState(0);
  const at = document.activeElement;
  held.current = !!at && (!!list.current?.contains(at) || (held.current && at === list.current?.closest("aside")));
  const has = new Map(rows.map((r) => [r.key, r])), was = held.current ? order.current : [], known = new Set(was);
  order.current = [...was, ...rows.map((r) => r.key).filter((k) => !known.has(k))];
  useEffect(() => {
    const panel = list.current?.closest("aside");
    let t: ReturnType<typeof setTimeout> | undefined;
    // A moment later, when it is known where the keyboard went: to the next row, for one that is gone.
    const left = () => { clearTimeout(t); t = setTimeout(() => { if (held.current) again((n) => n + 1); }); };
    panel?.addEventListener("focusout", left);
    return () => { clearTimeout(t); panel?.removeEventListener("focusout", left); };
  }, []);
  return order.current.flatMap((k) => has.get(k) ?? []);
}

export interface SharedPanelProps {
  shares: readonly TeamShare[];
  books: readonly TeamRunbook[];
  /** The runbook the person comes back from: its row has the keyboard. */
  from: string | null;
  state: RoomState;
  /** The person may share too. */
  canShare: boolean;
  /** Came since this time: marked as new while the list stays open. */
  lookedAt: number;
  over: boolean;
  focus: boolean;
  onRead(s: TeamShare): void;
  onOpenBook(b: TeamRunbook): void;
  onNewBook(): void;
  onShareLast(): void;
  onRetry(): void;
  onClose(): void;
}

export function SharedPanel(p: SharedPanelProps) {
  const now = useNow(), list = useRef<HTMLUListElement>(null), bookList = useRef<HTMLUListElement>(null), body = useRef<HTMLDivElement>(null);
  useKeepFocus(body); // a row can go while the keyboard is on it
  const [at, setAt] = useState(p.from);
  const shares = latest(p.shares), books = useStill(body, latest(soonFirst(p.books, now))), all = [...books, ...shares];
  useListMotion(list, shares.map((s) => s.key));
  useListMotion(bookList, books.map((b) => b.key));
  const tabRow = all.some((s) => s.key === at) ? at : all[0]?.key;
  const shut = isShut(p.state);
  /** The rows stand here. In their place there may be a note that the list could not be loaded, and then nothing is counted. */
  const listed = all.length > 0 && !shut && p.state !== "failed";

  const row = (s: TeamShare) => {
    const end = s.run ? ending({ running: !!s.run.running, exit: s.run.exit }) : null;
    const when = s.waiting ? "not sent yet" : since(s.at, now);
    const n = s.suggestions.length, worked = s.suggestions.find((x) => x.worked);
    return (
      <ListRow data-prow="" tabIndex={s.key === tabRow ? 0 : -1} onFocus={() => setAt(s.key)} onClick={() => p.onRead(s)} aria-haspopup="dialog" tip={s.command || undefined}
        lead={<span data-kind={end?.kind}><Icon name={end?.icon ?? "doc"} size={14} /></span>}
        title={<code class="cmd">{shareTitle(s)}</code>} sub={<>
          <bdi>{s.by}</bdi>{["", when, s.run ? runWord(s.run) : "Text", ...(n > 0 && !worked ? [`${n} ${n === 1 ? "suggestion" : "suggestions"}`] : [])].join(" · ")}
          {/* What helped stands in the list, for whoever has the same error. */}
          {worked && <span class="shareworked"><span class="sr-only">. </span>Worked: <code class="cmd">{worked.command}</code></span>}
        </>}
        trail={newsAt(s) > p.lookedAt && <span class="sharenew"><span class="sr-only">, </span>New</span>} />
    );
  };

  const last = (x: { at: number; people: string[] }) => <>{dayWord(x.at, now)} by <Names of={x.people} /></>;
  const bookRow = (b: TeamRunbook) => {
    // What is ahead stands in the place of what was.
    const next = nextPlan(b.plans, now), under = (words: ComponentChildren) => <span class="booklastdone"><span class="sr-only">. </span>{words}</span>;
    return (
    <ListRow data-prow="" tabIndex={b.key === tabRow ? 0 : -1} onFocus={() => setAt(b.key)} onClick={() => p.onOpenBook(b)}
      lead={<Icon name="list" size={14} />} title={b.title} sub={<><bdi>{b.by}</bdi> · {b.waiting ? "not sent yet" : b.done ? doneWord(b.done, b.steps.length) : stepsWord(b.steps.length)}
        {b.lastDone && (b.done === b.steps.length ? <>, {last(b.lastDone)}</> : !next && under(<>Last done {last(b.lastDone)}</>))}
        {next && under(<>Planned for {whenWords(next.when, now)}, by <Names of={[next.by]} /></>)}</>}
      trail={!b.mine && b.got > p.lookedAt && <span class="sharenew"><span class="sr-only">, </span>{b.at > p.lookedAt ? "New" : "Changed"}</span>} />
    );
  };

  return (
    <SidePanel title="Shared by your team" over={p.over} focus={p.focus} onClose={p.onClose} note={listed ? String(all.length) : undefined}
      bar={p.state === "offline" && <div class="spanel-bar sharebar" role="status"><Icon name="cloudoff" size={14} />You are offline, so the latest may be missing.</div>}
      footer={p.canShare && all.length > 0 && !shut && <>
        <Button size="sm" icon="plus" onClick={p.onNewBook}>New runbook…</Button>
        <Button size="sm" icon="share" onClick={p.onShareLast}>Share the last command…</Button>
      </>}>
      <div ref={body}>{listed ? <>
          {books.length > 0 && <h3 class="spanel-group">Runbooks</h3>}
          {books.length > 0 && <ul class="spanel-rows" ref={bookList}>{books.map((b) => <li key={b.key} data-flip-key={b.key}>{bookRow(b)}</li>)}</ul>}
          {books.length > 0 && shares.length > 0 && <h3 class="spanel-group">Commands</h3>}
          {shares.length > 0 && <ul class="spanel-rows" ref={list}>{shares.map((s) => <li key={s.key} data-flip-key={s.key}>{row(s)}</li>)}</ul>}
          {all.length < p.books.length + p.shares.length && <p class="spanel-none">Older ones are not listed.</p>}
        </>
        : notHere(p.state, p.onRetry) ?? <EmptyPanel icon="users" size="compact" title="Nothing shared yet"
            body={p.canShare ? "Share a command and what it printed, or write down the steps of a task, and your team finds it here. They see only what you send." : "When someone shares a command or a runbook, you find it here."}
            {...(p.canShare ? { action: { label: "Share the last command…", onClick: p.onShareLast }, secondary: { label: "New runbook…", onClick: p.onNewBook } } : {})} />}</div>
    </SidePanel>
  );
}

/** Mini's own discussion of what is open; absent where there is none to have. */
export interface Talk { count: number; open(): void }
export const Discuss = ({ count, open }: Talk) => <Button icon="chat" label={count ? `Discuss, ${count} ${count === 1 ? "message" : "messages"}` : undefined} onClick={open}>Discuss{count > 0 && <Badge>{count}</Badge>}</Button>;

export interface ReadShareProps {
  /** Undefined while it is not here: not loaded yet, or not shared any more. */
  share: TeamShare | undefined;
  state: RoomState;
  discuss?: Talk | undefined;
  onCopy(text: string, said: string): void;
  /** Absent with no terminal in front. */
  onPut?: ((command: string) => void) | undefined;
  /** Absent for someone who may only read. */
  suggest?: SuggestActs | undefined;
  onStop(s: TeamShare): void;
  onRetry(): void;
  onClose(): void;
}

export function ReadShare(p: ReadShareProps) {
  const now = useNow();
  const s = p.share, talk = p.discuss, unsent = p.suggest?.kept()?.command.trim();
  if (!s) return (
    <Dialog title="Shared command" width={420} onClose={p.onClose}>
      {missing(p.state, p.onRetry)}
      {unsent && <section aria-label="What you were about to suggest">
        <div class="sharehead"><h3>What you were about to suggest</h3><Button size="sm" kind="ghost" icon="copy" onClick={() => p.onCopy(unsent, "Copied the command")}>Copy command</Button></div>
        <pre class="sharepre cmd">{unsent}</pre>
      </section>}
    </Dialog>
  );
  const ran = runLine(s.run), canPut = !!p.onPut && !!(s.command || s.suggestions.length);
  return (
    <Dialog width={720} onClose={p.onClose} title={s.mine ? "You shared this" : `Shared by ${s.by}`} sub={[s.waiting ? "Not sent yet" : since(s.at, now), ran].filter(Boolean).join(" · ").replace(/^./, (c) => c.toUpperCase())}
      footer={(s.mine || talk || canPut) && <>
        {s.mine && <Button kind="ghost" onClick={() => p.onStop(s)}>Stop sharing</Button>}
        <span class="sharehint">{canPut ? "It does not run until you press Enter" : ""}</span>
        {talk && <Discuss {...talk} />}
        {s.command && p.onPut && <Button icon="term" onClick={() => p.onPut?.(s.command)}>Put at the prompt</Button>}
      </>}>
      {s.note && <p class="sharenote" dir="auto">{s.note}</p>}
      {s.command && <section aria-label="Command">
        <div class="sharehead"><h3>Command</h3><Button size="sm" kind="ghost" icon="copy" onClick={() => p.onCopy(s.command, "Copied the command")}>Copy command</Button></div>
        <pre class="sharepre cmd" tabIndex={s.command.length > 400 ? 0 : undefined /* long enough to scroll: the keyboard has to reach it */}>{s.command}</pre>
      </section>}
      <section aria-label={s.run ? "What it printed" : "Text"}>
        <div class="sharehead"><h3>{s.run ? "What it printed" : "Text"}</h3>{s.output && <Button size="sm" kind="ghost" icon="copy" onClick={() => p.onCopy(s.output, "Copied")}>{s.run ? "Copy output" : "Copy text"}</Button>}</div>
        {s.left > 0 && <p class="shareleft">{linesLeftOut(s.left)}</p>}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long output scrolls, and the keyboard has to reach it */}
        {s.output ? <pre class="sharepre" tabIndex={0}>{s.output}</pre> : <p class="shareleft">Nothing was printed, or it was left out.</p>}
      </section>
      <Suggestions share={s} now={now} acts={p.suggest} onPut={p.onPut} />
    </Dialog>
  );
}
