// Find pages by what they said (Labs, `labsPageWords`; docs/design/find-by-words.md), on the History page: the pages that say what
// was typed, each with the sentence, and one line that says how much is kept, with the way to forget it. Loads with the first
// History page opened while the lab is on. Page text is only ever drawn as text.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, MenuItem, MenuSep, useDelayed } from "@mini/kit";
import { fileSize } from "../core/downloadDays";
import { hostOf } from "../core/url";
import { showCopy, findWords, forgetWords, letGo, spaceUsed, warmUp, wordsRound, type WordHit, type WordHits } from "../pageWords";
import { SiteTile } from "./common";
import { PageRowMenu, useRowMenu } from "./Pages";
import "./PageWords.css";

/** A sentence with its matches marked. */
export function Marked({ text, marks }: { text: string; marks: readonly (readonly [number, number])[] }) {
  const out = [];
  let at = 0;
  for (const [a, b] of marks) { out.push(text.slice(at, a), <mark key={a} class="found">{text.slice(a, b)}</mark>); at = b; }
  return <>{out}{text.slice(at)}</>;
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const WHOLE = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const when = (t: number, now: number) => (sameDay(t, now) ? TIME : DAY).format(t);

/** The words stay in memory while History shows, and leave it a moment after. */
let showing = 0;
function useWords() {
  useEffect(() => {
    showing++;
    warmUp();
    return () => { showing--; setTimeout(() => { if (!showing) letGo(); }, 1000); };
  }, []);
}

const FIRST = 5, STEP = 10, TYPING_MS = 90;

export interface WordsAsked { q: string; site?: string; since?: number; until?: number }

/**
 * The pages whose own words hold what was typed. `onFound` hears how many there are (null while the first answer is on its way), so
 * the page around it does not say that nothing was found. What was found stays in place while the next letters are looked up.
 */
export function PageWordsResults({ asked, onOpen, onOpenBackground, onFound, onKey }: {
  asked: WordsAsked; onOpen(hit: WordHit, query: string): void; onOpenBackground?(url: string, profile?: string): void;
  onFound(n: number | null, open?: () => void): void; onKey(e: KeyboardEvent): void;
}) {
  const [found, setFound] = useState<(WordHits & { q: string }) | null>(null);
  const [most, setMost] = useState(FIRST), [problem, setProblem] = useState(false);
  const menu = useRowMenu(), round = wordsRound.value, list = useRef<HTMLUListElement>(null), grew = useRef<number>();
  const key = JSON.stringify([asked.q, asked.site, asked.since, asked.until]);
  useWords();
  useEffect(() => { setMost(FIRST); }, [key]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      findWords(asked.q, most, { site: asked.site, since: asked.since, until: asked.until }).then(
        (r) => { if (live) { setFound({ ...r, q: asked.q }); setProblem(false); } },
        () => { if (live) { setFound({ hits: [], more: false, q: asked.q }); setProblem(true); } });
    }, found && found.q !== asked.q ? TYPING_MS : 0);
    return () => { live = false; clearTimeout(t); };
  }, [key, most, round]);
  const hits = found?.hits ?? [], first = hits[0], slow = useDelayed(!found, 500);
  useEffect(() => { onFound(found ? hits.length : null, first && found?.q === asked.q ? () => onOpen(first, asked.q) : undefined); }, [found, asked.q]);
  useEffect(() => () => onFound(null), []);
  // "Show more" goes down or away with the rows it brings: the keyboard goes on at the first of them.
  useLayoutEffect(() => {
    if (grew.current === undefined || hits.length <= grew.current) return;
    list.current?.querySelectorAll<HTMLButtonElement>(".lnk")[grew.current]?.focus({ preventScroll: true });
    grew.current = undefined;
  }, [hits.length]);
  if (problem) return <p role="alert" class="pw-note">Mini couldn’t look through the pages you read. Close History and open it again.</p>;
  // The first search after History opened may still be waiting for thousands of pages.
  if (!found && slow) return <p role="status" class="pw-note muted">Looking inside the pages you read…</p>;
  if (!hits.length) return null;
  const now = Date.now(), picked = menu.at && hits.find((h) => h.k === menu.at?.id);
  return (
    <section class="pw" aria-label="Pages that said this">
      <h2 class="start-sec pw-head">Pages that said this</h2>
      <ul class="hist-rows" ref={list}>
        {hits.map((h) => (
          <li key={h.k}>
            <div class="hist-row pw-row">
              <span class="time num" title={`Read ${WHOLE.format(h.seen)}`}>{when(h.seen, now)}</span>
              <SiteTile url={h.url} title={h.title} />
              <button type="button" class="lnk" onKeyDown={onKey} onClick={() => onOpen(h, asked.q)} onContextMenu={(e) => menu.atPointer(h.k, e)}
                onAuxClick={(e) => { if (e.button === 1 && onOpenBackground) { e.preventDefault(); onOpenBackground(h.url, h.profile); } }} title={`Open at this sentence: ${h.url}`}>
                <span class="pw-top"><span class="ti" dir="auto">{h.title || hostOf(h.url)}</span><span class="ho">{hostOf(h.url)}</span></span>
                <span class="pw-said" dir="auto"><Marked text={h.text} marks={h.marks} /></span>
              </button>
              <span class="row-acts"><IconButton icon="more" label={`More for ${h.title || h.url}`} size={13} haspopup="menu" expanded={menu.at?.id === h.k} onClick={(e) => menu.below(h.k, e)} /></span>
            </div>
          </li>
        ))}
      </ul>
      {found?.more && <div class="pw-more"><Button size="sm" kind="ghost" onClick={(e) => { if (e.currentTarget === document.activeElement) grew.current = hits.length; setMost((n) => n + STEP); }}>Show more pages</Button></div>}
      {picked && <PageRowMenu menu={menu} label="Page actions" url={picked.url} ways={{ background: onOpenBackground && ((u) => onOpenBackground(u, picked.profile)) }}>
        <MenuItem icon="file" onClick={menu.pick(() => showCopy(picked, asked.q))}>Show Mini’s copy</MenuItem>
        <MenuSep />
        <MenuItem icon="eyeoff" onClick={menu.pick(() => forgetWords({ pages: [picked] }))}>Forget this page’s words</MenuItem>
      </PageRowMenu>}
    </section>
  );
}

/** One line under the search: what it looks through besides titles, how much room that takes, and the way to forget it. */
export function PageWordsKept() {
  const [used, setUsed] = useState<{ pages: number; bytes: number } | null>(null);
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [note, setNote] = useState<"" | "done" | "problem">("");
  useWords();
  const round = wordsRound.value, acts = useRef<HTMLSpanElement>(null), move = useRef(false);
  useEffect(() => { let live = true; spaceUsed().then((u) => { if (live) setUsed(u); }, () => {}); return () => { live = false; }; }, [round]);
  // The button that was pressed goes: the keyboard goes to Cancel, or back to where it was.
  useLayoutEffect(() => { if (!move.current) return; move.current = false; acts.current?.querySelector<HTMLButtonElement>("button:last-child")?.focus({ preventScroll: true }); }, [asking]);
  if (!used) return null;
  const ask = (on: boolean) => { move.current = true; setNote(""); setAsking(on); };
  const forget = async () => {
    setBusy(true);
    try { await forgetWords(); setNote("done"); } catch { setNote("problem"); }
    setBusy(false); setAsking(false);
  };
  const pages = `${used.pages.toLocaleString()} ${used.pages === 1 ? "page" : "pages"}`;
  return (
    <div class="pw-kept">
      <span class="muted">{note === "done" ? "Mini forgot the words of the pages you read." : used.pages
        ? asking ? `Forget the words of ${pages}? Your history stays. This can’t be undone.` : `Search also finds words inside ${pages} you read. They take ${fileSize(used.bytes) ?? "no space"} on this device.`
        : "Search also finds words inside pages you read. Stay on a page for a moment and Mini keeps its words on this device."}</span>
      {used.pages > 0 && <span class="pw-acts" ref={acts}>{asking
        ? <><Button size="sm" kind="danger" disabled={busy} onClick={() => void forget()}>Forget</Button><Button size="sm" disabled={busy} onClick={() => ask(false)}>Cancel</Button></>
        : <Button size="sm" kind="ghost" onClick={() => ask(true)}>Forget all…</Button>}</span>}
      <span role="status" class="sr-only">{note === "done" ? "Mini forgot the words of the pages you read." : ""}</span>
      {note === "problem" && <span role="alert" class="pw-note">Mini couldn’t confirm that everything was forgotten. Try again.</span>}
    </div>
  );
}
