// Send to my phone, on the phone: a card at the top of Remote for each link or text the person sent from their computer. A link says
// its site and opens in this phone's browser only when Open is pressed; a text is shown as text, with its "- [ ]" lines as boxes
// that are ticked on this phone only. Done takes a card away here at once and, after a moment to change one's mind, from the
// computer. What is held comes with every Remote state (../tophone.ts checks it again as it arrives); the phone tells the computer
// two things and no more: that it showed an item, and that the person is done with it.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Checkbox, Icon, ago } from "@mini/kit";
import type { RemoteAppDescriptor, RemoteCommandResult } from "../protocol";
import { linesOf, phoneWord, siteOf, withTicks, type PhoneItem, type ToPhone, type ToPhoneWire } from "../tophone";
import { AppGlyph } from "./bits";
import { copyText } from "./copyText";

/** Done can be undone for this long; only then is the computer told. */
export const UNDO_MS = 6000;
/** Lines of a text shown before "Show all". */
export const LINES_FIRST = 10;
const CHARS_FIRST = 700;
/** Cards shown before "Show N more". */
export const CARDS_FIRST = 2;
const KEEP_MARKS_MS = 4 * 86_400_000;
const MAX_MARKS = 20;

/** What this phone remembers of the items: which it is done with, and the lines the person ticked. In this browser only. */
interface Marks { done: Record<string, number>; ticks: Record<string, { at: number; lines: number[] }> }
const empty = (): Marks => ({ done: {}, ticks: {} });
export const marksKey = (sessionId: string) => `mini.remote.${sessionId}.tophone`;
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

export function parseMarks(raw: unknown, now: number): Marks {
  const out = empty();
  if (!isObj(raw)) return out;
  const fresh = (at: unknown): at is number => typeof at === "number" && Math.abs(now - at) < KEEP_MARKS_MS;
  for (const [id, at] of Object.entries(isObj(raw.done) ? raw.done : {}).slice(-MAX_MARKS)) if (fresh(at)) out.done[id] = at;
  for (const [id, t] of Object.entries(isObj(raw.ticks) ? raw.ticks : {}).slice(-MAX_MARKS)) {
    if (isObj(t) && fresh(t.at) && Array.isArray(t.lines)) out.ticks[id] = { at: t.at, lines: t.lines.filter((n): n is number => Number.isInteger(n) && (n as number) >= 0).slice(0, 2000) };
  }
  return out;
}
function readMarks(sessionId: string, now: number): Marks {
  try { const v = globalThis.localStorage?.getItem(marksKey(sessionId)); return v ? parseMarks(JSON.parse(v), now) : empty(); } catch { return empty(); }
}
function writeMarks(sessionId: string, m: Marks) {
  try { globalThis.localStorage?.setItem(marksKey(sessionId), JSON.stringify(m)); } catch { /* kept until the page closes */ }
}

export interface FromComputerDeps {
  sessionId: string;
  digest: ToPhone | null;
  /** The link to the computer is up now. */
  online: boolean;
  send(w: ToPhoneWire): Promise<RemoteCommandResult>;
  /** This phone, for "Seen on iPhone". */
  phone?: string;
}

export interface FromComputerApi {
  items: PhoneItem[];
  /** Items not shown on this phone yet (the badge while another tab is open). */
  fresh: number;
  /** The one just marked done, while it can be put back. */
  undoable: PhoneItem | null;
  ticksOf(id: string): number[];
  tick(id: string, line: number): void;
  done(x: PhoneItem): void;
  undo(): void;
  /** The cards are on screen: the computer is told each was seen, once. */
  shown(): void;
  /** The person did something with it here, so it is what they can carry on with on the computer. */
  opened(id: string): void;
}

export function useFromComputer({ sessionId, digest, online, send, phone }: FromComputerDeps): FromComputerApi {
  const who = phone ?? phoneWord(globalThis.navigator?.userAgent ?? "");
  const [marks, setMarks] = useState<Marks>(() => readMarks(sessionId, Date.now()));
  const [undoable, setUndoable] = useState<PhoneItem | null>(null);
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const update = useCallback((f: (m: Marks) => Marks) => setMarks((m) => { const n = f(m); writeMarks(sessionId, n); return n; }), [sessionId]);
  const items = (digest?.items ?? []).filter((x) => !(x.id in marks.done));
  const told = useRef(new Set<string>());

  const shown = useCallback(() => {
    if (document.visibilityState === "hidden") return;
    const now = (digest?.items ?? []).filter((x) => !(x.id in marks.done));
    if (now.some((x) => !seen.has(x.id))) setSeen((s) => new Set([...s, ...now.map((x) => x.id)]));
    if (!online) return;
    for (const x of now) {
      if (x.seen || told.current.has(x.id)) continue;
      told.current.add(x.id);
      void send({ tophone: 1, kind: "seen", id: x.id, phone: who }).then((r) => {
        // A phone that may only read is refused every time, so it is not asked again; a dropped link is.
        if (!r.ok && r.error?.code !== "forbidden") told.current.delete(x.id);
      });
    }
  }, [digest, marks, online, send, who, seen]);

  const lastOpen = useRef("");
  const opened = useCallback((id: string) => {
    if (lastOpen.current === id || !online) return;
    lastOpen.current = id;
    void send({ tophone: 1, kind: "open", id, phone: who }).then((r) => { if (!r.ok && r.error?.code !== "forbidden") lastOpen.current = ""; });
  }, [online, send, who]);

  // Done goes to the computer once the moment to undo it has passed, or when the link is back.
  const finishing = useRef(new Set<string>());
  useEffect(() => {
    if (!online || !digest) return;
    const waits = digest.items.filter((x) => x.id in marks.done && !finishing.current.has(x.id));
    if (!waits.length) return;
    const timers = waits.map((x) => setTimeout(() => {
      finishing.current.add(x.id);
      void send({ tophone: 1, kind: "done", id: x.id, phone: who }).then((r) => { if (!r.ok && r.error?.code !== "forbidden") finishing.current.delete(x.id); });
    }, Math.max(0, (marks.done[x.id] ?? 0) + UNDO_MS - Date.now())));
    return () => timers.forEach(clearTimeout);
  }, [online, digest, marks.done, send, who]);
  useEffect(() => {
    if (!undoable) return;
    const t = setTimeout(() => setUndoable(null), Math.max(0, (marks.done[undoable.id] ?? 0) + UNDO_MS - Date.now()));
    return () => clearTimeout(t);
  }, [undoable, marks.done]);

  return {
    items, undoable, shown, opened,
    fresh: items.filter((x) => !x.seen && !seen.has(x.id)).length,
    ticksOf: (id) => marks.ticks[id]?.lines ?? [],
    tick: (id, line) => update((m) => {
      const lines = m.ticks[id]?.lines ?? [];
      return { ...m, ticks: { ...m.ticks, [id]: { at: Date.now(), lines: lines.includes(line) ? lines.filter((n) => n !== line) : [...lines, line] } } };
    }),
    done: (x) => { update((m) => ({ ...m, done: { ...m.done, [x.id]: Date.now() } })); setUndoable(x); },
    undo: () => {
      if (!undoable) return;
      const id = undoable.id;
      update((m) => { const { [id]: _gone, ...rest } = m.done; return { ...m, done: rest }; });
      setUndoable(null);
    },
  };
}

/** `apps`: the computer's apps, for the mark of the one a card came from (a card carries its name only). */
export interface FromComputerProps { from: FromComputerApi; apps?: readonly RemoteAppDescriptor[]; say(text: string, kind?: "ok" | "err" | "info"): void; haptic?(): void }

export function FromComputer({ from, apps, say, haptic }: FromComputerProps) {
  const { items, undoable, shown } = from;
  const [all, setAll] = useState(false);
  useEffect(() => {
    shown();
    document.addEventListener("visibilitychange", shown);
    return () => document.removeEventListener("visibilitychange", shown);
  }, [shown]);
  if (!items.length && !undoable) return null;
  const first = all ? items : items.slice(0, CARDS_FIRST);
  return (
    <section class="fc" aria-label="From your computer">
      {undoable && (
        <p class="fc-undo" role="status"><span class="fc-undo-text">Done with “{undoable.title}”.</span>
          <button type="button" class="tb-btn sm" onClick={() => { haptic?.(); from.undo(); }}>Undo</button></p>
      )}
      {first.map((x, i) => <Card key={x.id} x={x} top={i === 0} from={from} apps={apps} say={say} haptic={haptic} />)}
      {items.length > first.length && <button type="button" class="tb-btn fc-more" onClick={() => setAll(true)}>Show {items.length - first.length} more</button>}
    </section>
  );
}

/** Words at the top of the page for this long are being read. */
export const READING_MS = 5000;

function Card({ x, top, from, apps, say, haptic }: { x: PhoneItem; top?: boolean } & FromComputerProps) {
  const [whole, setWhole] = useState(false);
  const reads = !!top && x.kind === "text", opened = from.opened;
  useEffect(() => {
    if (!reads) return;
    const t = setTimeout(() => { if (document.visibilityState !== "hidden") opened(x.id); }, READING_MS);
    return () => clearTimeout(t);
  }, [reads, x.id, opened]);
  const ticks = from.ticksOf(x.id);
  const share = typeof globalThis.navigator?.share === "function";
  const out = () => (x.kind === "link" ? x.url : withTicks(x.text, ticks));
  const copy = async () => {
    haptic?.();
    from.opened(x.id);
    if (await copyText(out())) say(x.kind === "link" ? "Link copied." : "Text copied.", "ok");
    else say("This browser did not allow the copy. Press and hold the words to copy them.", "err");
  };
  const shareIt = () => {
    haptic?.();
    // The phone's own sheet; closing it is not a failure.
    void navigator.share(x.kind === "link" ? { title: x.title, url: x.url } : { title: x.title, text: out() })
      .catch((e: unknown) => { if ((e as { name?: string })?.name !== "AbortError") say("This phone could not share it.", "err"); });
  };
  const site = x.kind === "link" ? siteOf(x.url) : "";
  const app = x.from ? apps?.find((a) => a.name === x.from && a.iconSvg) : undefined;
  const lines = x.kind === "text" ? linesOf(x.text, ticks) : [];
  // A list is for ticking, so Copy stands back in it, and Done steps forward once every box is ticked.
  const boxes = lines.filter((l) => l.box), allTicked = boxes.length > 0 && boxes.every((l) => l.box?.done);
  let count = 0, chars = 0;
  while (count < lines.length && count < LINES_FIRST && chars < CHARS_FIRST) chars += lines[count++]?.text.length ?? 0;
  const long = count < lines.length || chars > CHARS_FIRST * 2;
  const shown = whole || !long ? lines : lines.slice(0, count);
  return (
    <article class="deck-sec fc-card" aria-label={`From your computer: ${x.title}`}>
      <div class="fc-head">
        {app ? <AppGlyph app={app} size={16} via="direct" /> : <Icon name={x.kind === "link" ? "globe" : "doc"} size={14} />}
        <span class="fc-from">{x.from ? `From ${x.from} on your computer` : "From your computer"}</span>
        {x.at > 0 && <span class="num">{ago(x.at)}</span>}
      </div>
      <strong class="fc-title">{x.title}</strong>
      {site && site !== x.title && <span class="fc-site">{site}</span>}
      {x.kind === "text" && (
        <div class={`fc-text${long && !whole ? " clipped" : ""}`}>
          {shown.map((l, i) => i === 0 && l.head && l.text === x.title ? null : l.box
            ? <div key={i} class="fc-tick" style={{ paddingInlineStart: `calc(${l.box.indent} * var(--sp-4))` }}>
                <Checkbox checked={l.box.done} onChange={() => { haptic?.(); from.opened(x.id); from.tick(x.id, i); }} label={<span class={l.box.done ? "fc-off" : undefined}>{l.text}</span>} />
              </div>
            : <p key={i} class={`fc-line${l.head ? " head" : ""}`}>{l.text}</p>)}
        </div>
      )}
      {long && <button type="button" class="tb-btn sm fc-all" aria-expanded={whole} onClick={() => { from.opened(x.id); setWhole(!whole); }}>{whole ? "Show less" : "Show all"}</button>}
      {ticks.length > 0 && <p class="fc-note">Ticks stay on this phone.</p>}
      {x.kind === "text" && x.cut && <p class="fc-note">Only the first part was sent. The rest is on your computer.</p>}
      <div class="fc-acts">
        {x.kind === "link"
          ? <a class="tb-btn on fc-open" href={x.url} target="_blank" rel="noopener noreferrer" onClick={() => { haptic?.(); from.opened(x.id); }}><Icon name="popout" size={14} />Open</a>
          : <button type="button" class={`tb-btn${boxes.length ? "" : " on"}`} onClick={() => void copy()}><Icon name="copy" size={14} />Copy</button>}
        {x.kind === "link" && <button type="button" class="tb-btn" onClick={() => void copy()}><Icon name="copy" size={14} />Copy</button>}
        {share && <button type="button" class="tb-btn" onClick={shareIt}>Share</button>}
        <button type="button" class={`tb-btn fc-done${allTicked ? " on" : ""}`} aria-label={`Done with “${x.title}”`} onClick={() => { haptic?.(); from.done(x); }}><Icon name="check" size={14} />Done</button>
      </div>
    </article>
  );
}
