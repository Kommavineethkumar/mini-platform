/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list (or the field over it) keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the list side, which has the focus */
// See how a file got here (Labs, `labsHistory`): the commits of one file, or of a few of its lines, newest first, with the one the
// list is on read beside it. In a narrow pane the two take turns.
import { Fragment } from "preact";
import { memo } from "preact/compat";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { GitFileCommit } from "@mini/types";
import { Button, Empty, Icon, IconButton, Spinner } from "@mini/kit";
import { FileName } from "../fileName";
import { basename } from "../paths";
import { changesBetween } from "../changes/model";
import { Late, MOST_SEARCHED, type Page, type Where } from "./asks";
import { type CommitLine, count, dayStarts, fits, linesBefore, partsFrom } from "./model";
import { Again, Busy, Head, Initial, listKeys, Middle, useAnswer, useList, When, wrongWords } from "./parts";
import { type Item, type Look, Reading } from "./Reading";
import { type Passage, traceLines } from "./trace";
import { type History, NOT_IN_GIT, type Screen, traceAsk } from "./useHistory";

/** Steps back of the lines that are looked for at a time. */
const PASSAGES = 12;
interface Row { key: string; commit: (CommitLine & { parents?: string[] }) | null; path: string; oldPath?: string; passage?: Passage }

export const CommitRow = memo(function CommitRow({ id, c, here, note, onAt }: { id: string; c: CommitLine | null; here: boolean; note?: string; onAt(id: string): void }) {
  const title = c ? c.subject || "No message" : "Not committed yet";
  return (
    <div id={id} class="hi-row" role="option" aria-selected={here} aria-label={`${title}${c ? `, ${c.author || "Unknown"}` : ""}${note ? `, ${note}` : ""}`} onClick={() => onAt(id)}>
      {c ? <Initial name={c.author} /> : <span class="hi-init" aria-hidden="true"><Icon name="edit" size={11} /></span>}
      <span class="hi-row-t" title={title}>{title}</span>
      <span class="hi-row-w">{c && <When at={c.at} />}</span>
      <span class="hi-row-s">{c ? c.author || "Unknown" : "Your edits since the last commit"}{note && <span class="hi-row-n"> · {note}</span>}</span>
    </div>
  );
});

export function FilePage({ screen, history, wide, deep, shown }: { screen: Extract<Screen, { kind: "file" }>; history: History; wide: boolean; deep: boolean; shown: boolean }) {
  const { asks, gen } = history, { path } = screen, name = basename(path);
  const [span, setSpan] = useState(screen.lines);
  const [where, setWhere] = useState<Where | null>(null);
  const [page, setPage] = useState<Page | null>(null), [error, setError] = useState<unknown>(null), [busy, setBusy] = useState(false);
  const [state, setState] = useState<{ head: string | null; now: string[] | null; last: string[] | null } | null>(null);
  const [passages, setPassages] = useState<{ list: Passage[]; more: boolean; edited: boolean } | null>(null);
  const [q, setQ] = useState(""), [at, setAt] = useState<string | null>(screen.at ?? null), [look, setLook] = useState<Look>("did"), [reading, setReading] = useState(false);
  const list = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null), root = useRef<HTMLDivElement>(null), id = useId();
  const latest = useRef({ page, busy, passages }); latest.current = { page, busy, passages };
  const [tries, retry] = useState(0);

  // What the file is now, and the first of its commits; again when the branch moved, as far down the list as it was.
  useEffect(() => {
    let here = true;
    void (async () => {
      try {
        const w = await asks.where(path), had = latest.current.page?.list.length ?? 0;
        const all = async () => { let got = await asks.ofFile(w.repo, w.path, null); while (here && got.more && got.list.length < had) got = await asks.ofFile(w.repo, w.path, got); return got; };
        const before = async () => { const head = await asks.head(w.repo), old = head ? await asks.old(w.repo, head.sha, w.path) : null; return { head: head?.sha ?? null, last: old?.kind === "text" ? old.lines : null }; };
        const [got, { head, last }, now] = await Promise.all([all(), before(), history.nowOf(path)]);
        if (!here) return;
        setWhere(w); setState({ head, now, last }); setPage(got); setError(null);
      } catch (e) { if (here && !(e instanceof Late)) setError(e); }
    })();
    return () => { here = false; };
  }, [path, gen, tries]);

  // The lines, followed back a few steps at a time.
  const walk = useRef<AsyncGenerator<Passage, void> | null>(null);
  const further = useCallback(async (n: number) => {
    const w = walk.current;
    if (!w || latest.current.busy) return;
    latest.current.busy = true; setBusy(true);
    try {
      for (let i = 0; i < n; i++) {
        const r = await w.next();
        if (walk.current !== w) return;
        if (r.done) { setPassages((p) => (p ? { ...p, more: false } : p)); break; }
        setPassages((p) => (p ? { ...p, list: [...p.list, r.value] } : p));
      }
    } catch (e) { if (walk.current === w && !(e instanceof Late)) setError(e); } finally { if (walk.current === w) { latest.current.busy = false; setBusy(false); } }
  }, []);
  useEffect(() => {
    walk.current = null; latest.current.busy = false; setBusy(false);
    if (!span || !where || !state) { setPassages(null); return; }
    const { head, now, last } = state;
    if (!head || !now || !last) { setPassages({ list: [], more: false, edited: false }); return; }
    const before = linesBefore(partsFrom(changesBetween(last, now), last, now), [span]);
    setPassages({ list: [], more: true, edited: before.touched.length > 0 });
    walk.current = traceLines(traceAsk(asks, where.repo), { sha: head, path: where.path }, before.spans);
    void further(PASSAGES);
    return () => { walk.current = null; };
  }, [span, where, state, asks, further]);

  const more = useCallback(async (): Promise<void> => {
    const { page: had, busy: wait } = latest.current;
    if (!had?.more || wait || !where) return;
    latest.current.busy = true; setBusy(true);
    try { setPage(await asks.ofFile(where.repo, where.path, had)); } catch (e) { if (!(e instanceof Late)) setError(e); } finally { latest.current.busy = false; setBusy(false); }
  }, [asks, where]);
  // A search is over all of the file's commits, so the rest of them is read first.
  const words = span ? "" : q.trim();
  useEffect(() => { if (words && page?.more && !busy && page.list.length < MOST_SEARCHED) void more(); }, [words, page, busy, more]);
  const said = useAnswer(words.length > 1 && where && page && !page.more ? `${words}\0${page.list.length}` : null, () => asks.saying(where?.repo ?? "", where?.path ?? "", words), 250);

  const edits = !!state?.now && !!state.last && (state.now.length !== state.last.length || state.now.some((l, i) => l !== state.last?.[i]));
  const rows = useMemo<Row[]>(() => {
    if (span) return [...(passages?.edited ? [{ key: "now", commit: null, path: where?.path ?? "" }] : []), ...(passages?.list ?? []).map((p) => ({ key: p.commit.sha, commit: p.commit, path: p.path, ...(p.commit.previous && p.commit.previous.path !== p.path ? { oldPath: p.commit.previous.path } : {}), passage: p }))];
    if (!page) return []; // the edits alone would look like all there is
    const of = (c: GitFileCommit): Row => ({ key: c.sha, commit: c, path: c.path ?? where?.path ?? "", ...(c.oldPath ? { oldPath: c.oldPath } : {}) });
    const commits = page.list.filter((c) => !words || fits(c, words) || (said.of?.startsWith(`${words}\0`) && said.got?.has(c.sha)));
    return [...(edits && !words ? [{ key: "now", commit: null, path: where?.path ?? "" }] : []), ...commits.map(of)];
  }, [span, passages, page, words, said.got, said.of, edits, where]);
  const i = Math.max(0, rows.findIndex((r) => r.key === at)), row = rows[i];
  const days = useMemo(() => dayStarts(rows.map((r) => r.commit ?? { at: Date.now() }), Date.now()), [rows]);
  const loadMore = span ? (passages?.more ? () => void further(PASSAGES) : null) : page?.more ? () => void more() : null;
  const onScroll = useList(list, i, rows.length, loadMore);
  const cut = useAnswer(where && rows.length && !loadMore ? where.repo || "." : null, () => asks.cutOff(where?.repo ?? ""));
  const stops = !loadMore && !words && rows.some((r) => r.commit && cut.got?.has(r.commit.sha));

  const ready = !!rows.length, showsList = wide || !reading;
  // The keyboard begins in the list, and comes back to it with the page.
  useLayoutEffect(() => { if (shown && showsList && document.activeElement !== field.current) (ready ? list.current : root.current)?.focus({ preventScroll: true }); }, [ready, shown, showsList]);
  const pick = useCallback((rowId: string) => { const n = Number(rowId.slice(rowId.lastIndexOf("-") + 1)), r = rowsNow.current[n]; if (r) { setAt(r.key); setReading(true); } }, []);
  const rowsNow = useRef(rows); rowsNow.current = rows;
  const read = () => { if (!wide) setReading(true); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".hi-body-pane, .hi-body-pane .cm-content")?.focus({ preventScroll: true })); };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented) {
      if (!wide && reading) { e.preventDefault(); setReading(false); return; }
      if (e.target === field.current && q) { e.preventDefault(); setQ(""); return; }
    }
    if (e.target === list.current || e.target === field.current) listKeys(e, { at: i, count: rows.length, list, to: (n) => setAt(rows[n]?.key ?? null), enter: read });
  };
  const item: Item | null = row && state ? {
    sha: row.commit?.sha ?? null, subject: row.commit ? row.commit.subject || "No message" : "Not committed yet", path: row.path, ...(row.commit ? { author: row.commit.author, at: row.commit.at } : {}), ...(row.oldPath ? { oldPath: row.oldPath } : {}),
    ...(row.passage ? { lines: row.passage.lines, ...(row.passage.commit.previous ? { parent: row.passage.commit.previous.sha } : {}) } : (page?.list.find((c) => c.sha === row.key)?.parents[0] ? { parent: page?.list.find((c) => c.sha === row.key)?.parents[0] } : {})),
  } : null;

  const waiting = !error && (span ? !passages || (!rows.length && passages.more) : !page || (!!words && !rows.length && (page.more || busy))), found = words ? rows.length : 0;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys of the list and its field, heard in one place
    <div ref={root} class="hi-page" tabIndex={-1} onKeyDown={keys}>
      {showsList && <Head title={<>History of <FileName name={name} /></>} deep={deep} onBack={history.goBack} onClose={history.close}>
        {!!page?.list.length && <Button size="sm" kind="ghost" onClick={() => history.showCommits({ over: true })}>All commits</Button>}
      </Head>}
      <div class="hi-sides">
        {showsList && (
          <div class="hi-list-side">
            {span ? <p class="hi-line"><span>{span.from === span.to ? `Only line ${span.from}` : `Only lines ${span.from}–${span.to}`}</span><Button size="sm" kind="ghost" onClick={() => { setSpan(undefined); setAt(null); }}>Whole file</Button></p>
              : (page?.list.length ?? 0) > 1 || q ? <div class="hi-find"><Icon name="search" size={13} /><input ref={field} type="text" value={q} placeholder="Find by words or person" aria-label="Find a commit of this file by words or person" aria-controls={id} aria-activedescendant={row ? `${id}-${i}` : undefined} role="combobox" aria-expanded="true" spellcheck={false} autocomplete="off" onInput={(e) => { setQ(e.currentTarget.value); setAt(null); }} />{q && <IconButton icon="x" size={12} label="Clear" onClick={() => { setQ(""); field.current?.focus(); }} />}</div> : null}
            <div class="hi-told" role="status">{words && !waiting ? `${count(found, "commit")} found` : ""}</div>
            {error && !rows.length ? <Middle><Empty icon="history" title="Can't show the history" sub={wrongWords(error)} action={<Again of={error} onClick={() => { setError(null); retry((n) => n + 1); }} />} /></Middle>
              : waiting ? <Busy label={span ? "Following these lines back" : words ? "Looking through the commits" : "Reading the history"} />
              : !rows.length ? <Middle>{words ? <p class="hi-quiet">No commit of this file says “{words}”.</p> : <Empty icon="history" title="No history yet" sub={state && !state.head ? "Nothing has been committed here yet." : NOT_IN_GIT} />}</Middle>
              : <div ref={list} class="hi-list" id={id} role="listbox" aria-label={`Commits that changed ${name}, newest first`} tabIndex={0} aria-activedescendant={row ? `${id}-${i}` : undefined} onScroll={onScroll}>
                {rows.map((r, n) => <Fragment key={r.key}>
                  {r.commit && days.has(n) ? <div class="hi-day" role="presentation">{days.get(n)}</div> : r.commit && n > 0 && !rows[n - 1]?.commit ? <div class="hi-day" role="presentation">{days.get(0)}</div> : null}
                  <CommitRow id={`${id}-${n}`} c={r.commit} here={n === i} note={r.oldPath ? `${basename(r.oldPath) === basename(r.path) ? "Moved" : "Renamed"} from ${basename(r.oldPath) === basename(r.path) ? r.oldPath : basename(r.oldPath)}` : undefined} onAt={pick} />
                </Fragment>)}
                <p class="hi-end" role="presentation">{busy || loadMore ? <Spinner size={12} color="var(--muted)" label="Reading more" /> : stops ? "History on this computer stops here. Older commits were not downloaded; git fetch --unshallow in Terminal gets them."
                  : words ? `${count(found, "commit")} of ${(page?.list.length ?? 0).toLocaleString("en-US")}` : span ? "These lines begin here. Commits that only took lines out from between them are not listed." : count(page?.list.length ?? 0, "commit")}</p>
              </div>}
          </div>
        )}
        {(wide || reading) && item && where && <Reading history={history} repo={where.repo} item={item} look={item.sha ? look : "did"} onLook={setLook} file={path} now={state?.now} head={state?.head ?? null} narrow={!wide} onList={() => setReading(false)} />}
      </div>
    </div>
  );
}
