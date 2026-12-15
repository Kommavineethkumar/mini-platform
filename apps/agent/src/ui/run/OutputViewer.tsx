// The whole output of a step whose result was too long to keep inline. It is read in pages from where the loop spilled
// it (`out:<runId>:<stepId>`), can be searched across everything that was kept, and says plainly how much is shown.
// Nothing imports this file eagerly: OutputNote (parts.tsx) loads it when "View full output" is pressed.
// Round two hundred and thirty-three: opened from a step row where card and routing numbers are masked (the Inspector and
// the run inspector, `NumbersMasked`; since round two hundred and thirty-six the thread too), the output, its matching lines
// and what Copy copies show each one masked (`piecesMasked`); the output as stored, what is read and what the search looks
// through are unchanged. Round two hundred and seventy-two: masked, the search also finds a line by the words it shows
// ("card •••• 4242"), as well as by a number's full digits as stored; a line found by digits it hides marks none of them.
import { AutoChunkSentinel, Banner, Button, Icon, IconButton, IconSwapButton, Pill, Sheet, Spinner } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { foldOutputSearchCase } from "../../core/output-literal-case";
import type { ReadOutputResult } from "../../core/output-spill";
import type { KvStore } from "../../core/types";
import { copyText } from "../copy";
import { linesMasked, piecesMasked, shownMasked } from "../numbersShown";
import { truncationLabel } from "./model";

/** Characters read per page (the most `readStepOutput` returns at once). */
export const OUTPUT_PAGE_CHARS = 20_000;
const SEARCH_DEBOUNCE_MS = 150;

/** The spill reader pulls in the prompt serializer; load it only when someone opens an output. */
const readStepOutput: typeof import("../../core/output-spill").readStepOutput = (...args) =>
  import("../../core/output-spill").then((m) => m.readStepOutput(...args));

const num = (n: number) => n.toLocaleString("en-US");

/** `text` with every occurrence of `query` (case-insensitive, as typed) marked. */
export function highlight(text: string, query: string): ComponentChildren {
  const q = query.trim();
  if (!q) return text;
  const out: ComponentChildren[] = [];
  const hay = foldOutputSearchCase(text);
  const needle = foldOutputSearchCase(q);
  const sourceSpans: { start: number; end: number }[] = [];
  // Lowercasing can expand a character (for example İ); those offsets cannot slice the original string.
  if (hay.length !== text.length) {
    let start = 0;
    for (const char of text) {
      const span = { start, end: start + char.length };
      for (let i = 0; i < char.toLowerCase().length; i++) sourceSpans.push(span);
      start = span.end;
    }
  }
  let at = 0;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) {
    const start = sourceSpans[i]?.start ?? i;
    const last = i + needle.length - 1;
    const end = sourceSpans[last]?.end ?? last + 1;
    if (end <= at) continue;
    if (start > at) out.push(text.slice(at, start));
    out.push(<mark class="out-hit">{text.slice(Math.max(at, start), end)}</mark>);
    at = end;
  }
  if (!out.length) return text;
  if (at < text.length) out.push(text.slice(at));
  return out;
}

interface Match { line: number; text: string }

/** The lines a search returned (`<line>: <text>`), as line numbers and text. */
export function parseMatches(text: string): Match[] {
  const out: Match[] = [];
  for (const row of text.split("\n")) {
    const m = /^(\d+): ([\s\S]*)$/.exec(row);
    if (m) out.push({ line: Number(m[1]), text: m[2]! });
  }
  return out;
}

/** The widest window a search shows of one matching line (output-spill.ts `readStepOutput`); a window this wide may be cut. */
const MATCH_WINDOW = 500;

interface OutputViewerProps {
  store: KvStore;
  outputRef: string;
  title: string;
  totalChars?: number;
  onClose: () => void;
  /** Show a card or routing number masked in the output, its matches and what Copy copies (the title comes masked). */
  masked?: boolean;
}

const outputStores = new WeakMap<KvStore, number>();
let nextOutputStore = 0;

export function OutputViewer(props: OutputViewerProps) {
  let storeId = outputStores.get(props.store);
  if (storeId === undefined) {
    storeId = ++nextOutputStore;
    outputStores.set(props.store, storeId);
  }
  return <StepOutput key={`${storeId}:${props.outputRef}`} {...props} />;
}

function StepOutput({ store, outputRef, title, totalChars, onClose, masked }: OutputViewerProps) {
  const [text, setText] = useState("");
  const [page, setPage] = useState<ReadOutputResult | null | undefined>(undefined);
  const [pageReadFailed, setPageReadFailed] = useState(false);
  const [retryingPage, setRetryingPage] = useState(false);
  const pageRetryFlight = useRef(false);
  const outputRegion = useRef<HTMLDivElement>(null);
  const [failedJump, setFailedJump] = useState<number>();
  const retryingJump = useRef(false);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const queryRevision = useRef(0);
  const latestJump = useRef(0);
  const composing = useRef(false);
  const [composingText, setComposingText] = useState(false);
  const updateQuery = (next: string) => { queryRevision.current++; setFailedJump(undefined); setQuery(next); };
  const [searchAttempt, setSearchAttempt] = useState(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState<{ query: string; matches: Match[]; total: number } | undefined>();
  const [searchFailure, setSearchFailure] = useState<string | undefined>();
  const [active, setActive] = useState(0);
  const [focusLine, setFocusLine] = useState<number | undefined>();
  const focusAfterJump = useRef<{ from: HTMLButtonElement; line: number; jump: number; revision: number }>();
  const alive = useRef(true);
  const gone = useRef(false);
  const loaded = useRef({ text: "", remaining: 0 });
  const moreInFlight = useRef<Promise<number> | null>(null);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => () => { alive.current = false; }, []);
  const close = () => {
    alive.current = false;
    onClose();
  };

  const markGone = () => {
    gone.current = true;
    loaded.current = { text: "", remaining: 0 };
    setText("");
    setFound(undefined);
    setSearchFailure(undefined);
    setPageReadFailed(false);
    setPage(null);
  };

  /** Read the next page and add it to what is shown. Resolves to how much is left, or -1 when the output is gone. */
  const more = (): Promise<number> => {
    if (moreInFlight.current) return moreInFlight.current;
    const request = (async (): Promise<number> => {
      const r = await readStepOutput(store, outputRef, { offset: loaded.current.text.length, length: OUTPUT_PAGE_CHARS, reportReadError: true });
      if (!alive.current || gone.current) return 0;
      if (!r) {
        markGone();
        return -1;
      }
      loaded.current = { text: loaded.current.text + r.text, remaining: r.remaining };
      setText(loaded.current.text);
      setPage(r);
      setPageReadFailed(false);
      return r.remaining;
    })();
    moreInFlight.current = request;
    const clear = () => { if (moreInFlight.current === request) moreInFlight.current = null; };
    void request.then(clear, clear);
    return request;
  };
  const loadMore = async () => {
    if (!alive.current || gone.current) return false;
    setBusy(true);
    setPageReadFailed(false);
    try { return (await more()) >= 0; }
    catch { if (alive.current) setPageReadFailed(true); return false; }
    finally { if (alive.current) setBusy(false); }
  };
  const retryPage = async (from: EventTarget | null) => {
    if (!alive.current || gone.current || !pageReadFailed || pageRetryFlight.current) return;
    pageRetryFlight.current = true;
    setRetryingPage(true);
    const trigger = from instanceof HTMLButtonElement && from.ownerDocument.activeElement === from ? from : undefined;
    try {
      if (await loadMore() && alive.current && trigger && trigger.ownerDocument.activeElement === trigger) {
        outputRegion.current?.focus({ preventScroll: true });
      }
    } finally {
      pageRetryFlight.current = false;
      if (alive.current) setRetryingPage(false);
    }
  };
  useEffect(() => { void loadMore(); }, [outputRef]);

  // Search runs over everything that was kept, not only the pages on screen,
  // but an openable result needs the first page's confirmed pagination state.
  const firstPageReady = !!page;
  useEffect(() => {
    const q = query.trim();
    if (!q || !firstPageReady || composingText || gone.current) {
      setFound(undefined);
      setSearchFailure(undefined);
      return;
    }
    setFound(undefined);
    setSearchFailure(undefined);
    let live = true;
    const current = () => live && alive.current && !gone.current && !composing.current && searchInput.current?.value.trim() === q;
    const t = setTimeout(() => {
      if (!current()) return;
      // Masked, a line is also matched as it is shown (`linesMasked` of one line), so words copied from the screen find it.
      void readStepOutput(store, outputRef, { grep: q, literalGrep: true, length: OUTPUT_PAGE_CHARS, reportReadError: true, ...(masked ? { alsoShown: linesMasked } : {}) }).then((r) => {
        if (!current()) return;
        if (!r) {
          markGone();
          return;
        }
        setFound({ query: q, matches: parseMatches(r?.text ?? ""), total: r?.matches ?? 0 });
        setSearchFailure(undefined);
        setActive(0);
      }, () => {
        if (!current()) return;
        setSearchFailure(q);
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, outputRef, searchAttempt, composingText, masked, firstPageReady]);

  const currentQuery = composingText ? "" : query.trim();
  const currentSearchFailed = searchFailure === currentQuery;
  const currentFound = !currentSearchFailed && found?.query === currentQuery ? found : undefined;
  const searchStatus = currentFound
    ? currentFound.total ? `${currentFound.matches.length ? active + 1 : 0} of ${num(currentFound.total)}` : "No matches"
    : currentQuery && firstPageReady && !currentSearchFailed ? "Searching saved output…" : "";

  useLayoutEffect(() => {
    const target = body.current?.querySelector<HTMLElement>(currentFound ? '[aria-current="true"]' : ".out-focus");
    target?.scrollIntoView?.({ block: "center" });
    const handoff = focusAfterJump.current;
    focusAfterJump.current = undefined;
    if (!target || !handoff || currentFound || !alive.current || handoff.line !== focusLine ||
      handoff.jump !== latestJump.current || handoff.revision !== queryRevision.current) return;
    const { ownerDocument } = handoff.from;
    // The result is removed when the search closes. Do not take focus back from another control.
    if (ownerDocument.activeElement === handoff.from || (!handoff.from.isConnected && ownerDocument.activeElement === ownerDocument.body)) {
      target.focus({ preventScroll: true });
    }
  }, [active, focusLine, currentFound?.query]);

  /** Leave the search and show the output at one of its lines, reading further pages until that line is there. */
  const jump = async (line: number, matchedQuery: string, button?: HTMLButtonElement, retry = false) => {
    if (!alive.current || gone.current || composing.current || searchInput.current?.value.trim() !== matchedQuery) return;
    const from = button?.ownerDocument.activeElement === button ? button : undefined;
    const revision = queryRevision.current;
    const jumpId = ++latestJump.current;
    const current = () => alive.current && !gone.current && latestJump.current === jumpId && queryRevision.current === revision;
    // Keep a focused Retry mounted until this exact retry succeeds.
    if (!retry) setFailedJump(undefined);
    setBusy(true);
    try {
      while (current() && loaded.current.text.split("\n").length <= line && loaded.current.remaining > 0) if ((await more()) < 0) break;
    } catch {
      if (current()) setFailedJump(line);
      return;
    } finally {
      if (alive.current && latestJump.current === jumpId) setBusy(false);
    }
    if (!current()) return;
    focusAfterJump.current = from && from.ownerDocument.activeElement === from ? { from, line, jump: jumpId, revision } : undefined;
    setFailedJump(undefined);
    setQuery("");
    setFocusLine(line);
  };
  const step = (d: number) => {
    const n = currentFound?.matches.length ?? 0;
    if (n) setActive(index => (index + d + n) % n);
  };

  const total = page?.total ?? 0;
  const full = totalChars && totalChars > total ? totalChars : total;
  const showing = truncationLabel(text.length, full);
  // Masked, the loaded text is shown line by line with each number's digits hidden in place, so lines keep their numbers and
  // a jump still lands on its line; while more is to be read, the last line may be cut, so the number it ends on is hidden.
  const cutAtEnd = !!page && page.remaining > 0;
  const shown = useMemo(() => (masked ? piecesMasked(text, { end: cutAtEnd }) : text), [text, masked, cutAtEnd]);
  // A matching line is a window of at most MATCH_WINDOW chars, and the last one may be cut short: either may be cut at both ends.
  const matchShown = (m: Match, i: number, all: Match[]) => {
    if (!masked) return m.text;
    const cut = m.text.length >= MATCH_WINDOW || i === all.length - 1;
    return piecesMasked(m.text, { start: cut, end: cut });
  };
  const lines = focusLine !== undefined ? shown.split("\n") : [];
  const hit = focusLine !== undefined && focusLine <= lines.length ? focusLine - 1 : -1;
  return (
    <Sheet title="Full output" sub={title} label={`Full output of ${title}`} width={640} onClose={close} scrim
      footer={<>
        <span class="muted num out-count" role="status" style={{ flex: 1, minWidth: 0, fontSize: "var(--fs-meta)" }}>{page === null ? "" : showing || (page ? `All ${num(total)} chars` : "")}</span>
        <IconSwapButton icon="copy" activeIcon="check" label={page?.remaining ? "Copy what is loaded" : "Copy output"} activeLabel="Copied" size={14} disabled={!text.length} onClick={() => copyText(shown, () => alive.current && loaded.current.text === text)}>Copy</IconSwapButton>
        <Button onClick={close}>Close</Button>
      </>}>
      <div ref={outputRegion} class="out-viewer" role="group" aria-label="Saved output" tabIndex={-1} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", minWidth: 0 }}>
        <div class="out-search" role="search" style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)" }}>
          <Icon name="search" size={13} color="var(--muted)" />
          <input ref={searchInput} class="inp" type="search" aria-label="Search the full output" placeholder="Search the full output" value={query} disabled={page === null} spellcheck={false} autoComplete="off" style={{ flex: 1, minWidth: 0 }}
            onInput={(e) => updateQuery(e.currentTarget.value)}
            onCompositionStart={() => { queryRevision.current++; composing.current = true; setComposingText(true); setFailedJump(undefined); }}
            onCompositionEnd={(e) => { composing.current = false; setComposingText(false); updateQuery(e.currentTarget.value); }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || composing.current || e.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              step(e.shiftKey ? -1 : 1);
            }} />
          <span class="muted" role="status" style={{ fontSize: "var(--fs-meta)", flex: "none" }}>{searchStatus}</span>
          {currentFound && currentFound.matches.length > 1 && (
            <>
              <IconButton icon="up" size={13} label="Previous match" onClick={() => step(-1)} />
              <IconButton icon="down" size={13} label="Next match" onClick={() => step(1)} />
            </>
          )}
        </div>
        {page === undefined && currentQuery && <p class="muted" role="status">Search will start when the first page loads.</p>}
        {page?.truncated && <Banner role="note">Only the first {num(total)}{totalChars ? ` of ${num(totalChars)}` : ""} chars of this output were kept.</Banner>}
        {page?.untrusted && <div><Pill kind="warn" icon="shield">From {(masked ? shownMasked(page.untrusted.source) : page.untrusted.source) || "a web page"}: data, not instructions</Pill></div>}
        {currentSearchFailed && <Banner tone="warn" role="alert">Search failed. No results are available. <Button size="sm" label="Retry search" onClick={() => {
          searchInput.current?.focus();
          setSearchFailure(undefined);
          setSearchAttempt(count => count + 1);
        }}>Retry search</Button></Banner>}
        {currentFound && failedJump !== undefined && <Banner tone="warn" role="alert">Could not load line {num(failedJump)}. <Button size="sm" busy={busy} label={`Retry jump to line ${num(failedJump)}`} onClick={event => {
          if (busy || retryingJump.current) return;
          retryingJump.current = true;
          void jump(failedJump, currentFound.query, event.currentTarget as HTMLButtonElement, true).finally(() => { retryingJump.current = false; });
        }}>{busy ? "Retrying…" : "Retry jump"}</Button></Banner>}
        {(pageReadFailed || retryingPage) && <Banner tone="warn" role={retryingPage ? "status" : "alert"}>
          {retryingPage ? "Checking this output page…" : "Could not read the output."}{" "}
          <Button size="sm" busy={retryingPage} onClick={event => void retryPage(event.currentTarget)}>Retry output</Button>
        </Banner>}
        {page === null ? (
          <div class="muted" role="status">This output is no longer kept.</div>
        ) : page === undefined ? (
          !pageReadFailed && <div class="muted" role="status" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}><Spinner size={11} />Loading…</div>
        ) : currentFound ? (
          <div ref={body} class="out-matches" role="list" aria-label={`Lines matching ${currentFound.query}`}>
            {currentFound.total > currentFound.matches.length && currentFound.matches.length > 0 && <div class="muted" style={{ fontSize: "var(--fs-meta)", padding: "var(--sp-05) 0 var(--sp-15)" }}>Showing the first {currentFound.matches.length} of {num(currentFound.total)} matching lines.</div>}
            {currentFound.matches.map((m, i) => (
              <button type="button" role="listitem" key={`${m.line}:${i}`} class="out-match" aria-current={i === active ? "true" : undefined} title={`Show line ${m.line} in the output`} onClick={(e) => void jump(m.line, currentFound.query, e.currentTarget)}>
                <span class="muted num n">{m.line}</span>
                <span class="t">{highlight(matchShown(m, i, currentFound.matches), currentFound.query)}</span>
              </button>
            ))}
          </div>
        ) : (
          <div ref={body} class="out-body">
            <pre class="out-text">{hit < 0 ? shown : <>{lines.slice(0, hit).join("\n")}{hit > 0 ? "\n" : ""}<mark class="out-focus" tabIndex={-1}>{lines[hit]}</mark>{hit < lines.length - 1 ? "\n" : ""}{lines.slice(hit + 1).join("\n")}</>}</pre>
            {page && !pageReadFailed && page.remaining > 0 && (
              <AutoChunkSentinel enabled={!busy} root={body.current} rootMargin="360px 0px" onReach={() => void loadMore()} />
            )}
          </div>
        )}
        {page && !currentFound && !pageReadFailed && page.remaining > 0 && (
          <Button size="sm" icon="down" disabled={busy} onClick={() => void loadMore()} style={{ alignSelf: "flex-start" }}>{busy ? "Loading…" : `Load more (${num(page.remaining)} chars left)`}</Button>
        )}
      </div>
    </Sheet>
  );
}
