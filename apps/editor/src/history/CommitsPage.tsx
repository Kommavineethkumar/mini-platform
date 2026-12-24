/** biome-ignore-all lint/a11y/noNoninteractiveTabindex: a box of text that scrolls has to be reached with the keyboard */
// See how a file got here (Labs, `labsHistory`): the latest commits of the repository, newest first, with the message and the
// files of the one the list is on beside it.
import { Fragment } from "preact";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, Icon, IconButton, Spinner } from "@mini/kit";
import { fileIcon } from "../fileIcon";
import { FileName } from "../fileName";
import { basename, dirname } from "../paths";
import { Late, type Page } from "./asks";
import { About } from "./CommitPage";
import { CommitRow } from "./FilePage";
import { count, dayStarts, FILE_WORD, fits } from "./model";
import { Again, Busy, FileCounts, Head, listKeys, Middle, useAnswer, useList, wrongWords } from "./parts";
import type { History, Screen } from "./useHistory";

/** Files named beside the list; the commit's own page has all of them. */
const NAMED = 60;

export function CommitsPage({ screen, history, wide, deep, shown }: { screen: Extract<Screen, { kind: "commits" }>; history: History; wide: boolean; deep: boolean; shown: boolean }) {
  const { asks, gen } = history, { repo } = screen;
  const [page, setPage] = useState<Page | null>(null), [error, setError] = useState<unknown>(null), [busy, setBusy] = useState(false), [tries, retry] = useState(0);
  const [q, setQ] = useState(""), [at, setAt] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null), root = useRef<HTMLDivElement>(null), id = useId();
  const latest = useRef({ page, busy }); latest.current = { page, busy };
  useEffect(() => {
    let here = true;
    asks.commits(repo, null).then((got) => { if (here) { setPage(got); setError(null); } }, (e: unknown) => { if (here && !(e instanceof Late)) setError(e); });
    return () => { here = false; };
  }, [repo, gen, tries, asks]);
  const more = useCallback(async () => {
    const { page: had, busy: wait } = latest.current;
    if (!had?.more || wait) return;
    latest.current.busy = true; setBusy(true);
    try { setPage(await asks.commits(repo, had)); } catch (e) { if (!(e instanceof Late)) setError(e); } finally { latest.current.busy = false; setBusy(false); }
  }, [asks, repo]);
  const words = q.trim(), found = useAnswer(words.length > 1 ? `${words}\0${gen}` : null, () => asks.found(repo, words), 250), landed = found.of === `${words}\0${gen}`;
  // While git looks through all of them, those already here that fit.
  const rows = useMemo(() => (!words ? page?.list ?? [] : landed && found.got ? found.got.list : (page?.list ?? []).filter((c) => fits(c, words))), [page, words, landed, found.got]);
  const i = Math.max(0, rows.findIndex((c) => c.sha === at)), c = rows[i], days = useMemo(() => dayStarts(rows, Date.now()), [rows]);
  const loadMore = !words && page?.more ? () => void more() : null, onScroll = useList(list, i, rows.length, loadMore);
  const info = useAnswer(c && wide ? c.sha : null, () => asks.info(repo, c?.sha ?? ""), 70), full = info.got;
  const cut = useAnswer(rows.length && !loadMore && !words ? repo || "." : null, () => asks.cutOff(repo)), stops = !words && !loadMore && rows.some((r) => cut.got?.has(r.sha));

  const ready = rows.length > 0;
  useLayoutEffect(() => { if (shown && document.activeElement !== field.current) (ready ? list.current : root.current)?.focus({ preventScroll: true }); }, [ready && !words, shown]);
  const open = (file?: string) => { if (c) history.showCommit(c.sha, { repo, over: true, ...(file ? { file } : {}) }); };
  const rowsNow = useRef(rows); rowsNow.current = rows;
  const pick = useCallback((rowId: string) => { const r = rowsNow.current[Number(rowId.slice(rowId.lastIndexOf("-") + 1))]; if (!r) return; setAt(r.sha); if (!wide) history.showCommit(r.sha, { repo, over: true }); }, [wide, repo, history.showCommit]);
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented && e.target === field.current && q) { e.preventDefault(); setQ(""); return; }
    if (e.target === list.current || e.target === field.current) listKeys(e, { at: i, count: rows.length, list, to: (n) => setAt(rows[n]?.sha ?? null), enter: () => open() });
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys of the list, heard in one place
    <div ref={root} class="hi-page" tabIndex={-1} onKeyDown={keys}>
      <Head title="All commits" deep={deep} onBack={history.goBack} onClose={history.close}>
        {rows.length > 0 && <Button size="sm" kind="ghost" title="What differs between two branches or commits, or one of them and your files now" onClick={() => history.showCompare({ from: "", to: null }, { repo, over: true })}>Compare</Button>}
      </Head>
      <div class="hi-sides">
        <div class="hi-list-side">
          {((page?.list.length ?? 0) > 1 || q) && <div class="hi-find"><Icon name="search" size={13} /><input ref={field} type="text" value={q} placeholder="Find by words or person" aria-label="Find a commit by words or person" role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={c ? `${id}-${i}` : undefined} spellcheck={false} autocomplete="off" onInput={(e) => { setQ(e.currentTarget.value); setAt(null); }} />{q && <IconButton icon="x" size={12} label="Clear" onClick={() => { setQ(""); field.current?.focus(); }} />}</div>}
          <div class="hi-told" role="status">{words && landed ? `${count(rows.length, "commit")} found` : ""}</div>
          {error && !rows.length ? <Middle><Empty icon="history" title="Can't show the commits" sub={wrongWords(error)} action={<Again of={error} onClick={() => { setError(null); retry((n) => n + 1); }} />} /></Middle>
            : !page ? <Busy label="Reading the commits" />
            : !rows.length ? (words ? words.length > 1 && !landed ? <Busy label="Looking through the commits" /> : <Middle><p class="hi-quiet">No commit says “{words}”.</p></Middle> : <Middle><Empty icon="history" title="No commits yet" sub="Nothing has been committed here yet." /></Middle>)
            : <div ref={list} class="hi-list" id={id} role="listbox" aria-label="Commits, newest first" tabIndex={0} aria-activedescendant={c ? `${id}-${i}` : undefined} onScroll={onScroll}>
              {rows.map((r, n) => <Fragment key={r.sha}>{days.has(n) && <div class="hi-day" role="presentation">{days.get(n)}</div>}<CommitRow id={`${id}-${n}`} c={r} here={n === i} note={r.parents.length > 1 ? "merge" : undefined} onAt={pick} /></Fragment>)}
              <p class="hi-end" role="presentation">{loadMore || busy ? <Spinner size={12} color="var(--muted)" label="Reading more" /> : words ? (found.got?.more ? "Only the newest that fit are listed." : count(rows.length, "commit")) : stops ? "History on this computer stops here. Older commits were not downloaded; git fetch --unshallow in Terminal gets them." : count(rows.length, "commit")}</p>
            </div>}
        </div>
        {wide && c && (
          <div class="hi-read">
            {info.error && info.of === c.sha ? <Middle><Empty icon="warn" title="Can't show this commit" sub={wrongWords(info.error)} action={<Again of={info.error} onClick={info.again} />} /></Middle>
              : !full ? <Busy label="Reading the commit" /> : (
              <div class="hi-glance" aria-busy={full.sha !== c.sha}>
                <div class="hi-glance-head"><About c={full} onCommit={(sha) => history.showCommit(sha, { repo, over: true })} /><Button size="sm" onClick={() => open()}>Open this commit</Button></div>
                <div class="hi-sum"><span>{count(full.fileCount, "file")}</span><FileCounts f={{ additions: full.additions, deletions: full.deletions, binary: false }} /></div>
                <ul class="hi-files">
                  {full.files.slice(0, NAMED).map((x) => <li key={x.path}><button type="button" class={`hi-file${x.status === "deleted" ? " gone" : ""}`} title={x.oldPath ? `${x.oldPath} → ${x.path}` : x.path} onClick={() => open(x.path)}>
                    <Icon name={fileIcon(basename(x.path))} size={14} /><span class="hi-file-n"><span class="n"><FileName name={basename(x.path)} /></span><span class="d">{dirname(x.path)}</span></span><FileCounts f={x} /><span class="hi-kind">{x.status === "modified" ? "" : FILE_WORD[x.status]}</span>
                  </button></li>)}
                  {full.fileCount > NAMED && <li class="hi-end">and {(full.fileCount - NAMED).toLocaleString("en-US")} more, on the commit's page</li>}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
