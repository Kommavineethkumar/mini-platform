// See how a file got here (Labs, `labsHistory`): one commit as a page. Its message, who and when, the files it changed, and what it
// did to the one the list is on.
import { useLayoutEffect, useRef } from "preact/hooks";
import type { GitCommitInfo } from "@mini/types";
import { Button, Empty, Icon } from "@mini/kit";
import { join } from "../paths";
import { ChangedList } from "./ChangedList";
import { committedBy, exactTime, lineToday, shortId } from "./model";
import { Again, Busy, CommitId, Head, Initial, Middle, useAnswer, When, wrongWords } from "./parts";
import type { History, Screen } from "./useHistory";

/** The message, the people and the dates. `onCommit`: opens another one, for what a merge joined. */
export function About({ c, onCommit }: { c: GitCommitInfo; onCommit?(sha: string): void }) {
  const by = committedBy(c);
  return (
    <div class="hi-commit">
      <h3>{c.subject || "No message"}</h3>
      <p class="hi-meta"><Initial name={c.author} /><span class="hi-by" title={c.email}>{c.author || "Unknown"}</span><When at={c.at} /><CommitId sha={c.sha} /></p>
      <p class="hi-exact">{exactTime(c.at)}{by ? `. Committed by ${by}${Math.abs(c.committedAt - c.at) > 86_400_000 ? ` on ${exactTime(c.committedAt)}` : ""}.` : ""}</p>
      {c.refs.length > 0 && <p class="hi-refs">{c.refs.slice(0, 6).map((r) => <span key={`${r.kind}${r.name}`} title={r.kind === "tag" ? "Tag" : r.kind === "remote" ? "Branch on the server" : "Branch"}><Icon name={r.kind === "tag" ? "pin" : "branch"} size={11} />{r.name}</span>)}{c.refs.length > 6 && <span>and {c.refs.length - 6} more</span>}</p>}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long message scrolls here, and must be reachable to scroll from the keyboard */}
      {c.body && <section class="hi-body" aria-label="The rest of the message" tabIndex={0}>{c.body}</section>}
      {c.parents.length > 1 && <p class="hi-exact">A merge: it joined {c.parents.map((p, i) => <>{i > 0 && (i === c.parents.length - 1 ? " and " : ", ")}{onCommit ? <button type="button" class="hi-link" key={p} title="Open this commit" onClick={() => onCommit(p)}>{shortId(p)}</button> : shortId(p)}</>)}. Below is what it brought into the first of them.</p>}
    </div>
  );
}

export function CommitPage({ screen, history, wide, deep, shown }: { screen: Extract<Screen, { kind: "commit" }>; history: History; wide: boolean; deep: boolean; shown: boolean }) {
  const { asks } = history, { repo } = screen, info = useAnswer(`${repo}\0${screen.rev}`, () => asks.info(repo, screen.rev)), c = info.got;
  const head = <Head title="Commit" deep={deep} onBack={history.goBack} onClose={history.close}>
    {c && <Button size="sm" kind="ghost" title="What differs between this commit and your files now" onClick={() => history.showCompare({ from: c.sha, to: null }, { repo, over: true })}>Compare with now</Button>}
    {!deep && <Button size="sm" kind="ghost" onClick={() => history.showCommits({ over: true })}>All commits</Button>}
  </Head>;
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (shown && !c) root.current?.focus({ preventScroll: true }); }, [shown, !c]);
  if (info.error || !c) return (
    <div ref={root} class="hi-page" tabIndex={-1}>
      {head}
      {info.error ? <Middle><Empty icon="history" title="Can't show this commit" sub={(info.error as { detail?: { reason?: string } }).detail?.reason === "no_such_revision" ? "There is no commit with this id in this folder's repository. It may not be downloaded yet." : wrongWords(info.error)} action={<Again of={info.error} onClick={info.again} />} /></Middle> : <Busy label="Reading the commit" />}
    </div>
  );
  return (
    <ChangedList history={history} repo={repo} of={c.sha} files={c.files} more={c.fileCount - c.files.length} sum={c} first={screen.file} at={c.sha} label="Files this commit changed" shown={shown} wide={wide} head={head}
      top={<About c={c} onCommit={(sha) => history.showCommit(sha, { repo, over: true })} />}
      none={<Middle><p class="hi-quiet">{c.parents.length > 1 ? "This merge brought nothing new into the first of them." : "This commit changed no files."}</p></Middle>}
      change={(f) => asks.change(repo, c.sha, [f.path, ...(f.oldPath ? [f.oldPath] : [])])}
      today={async (f, line) => { const [then, now] = [await asks.old(repo, c.sha, f.path), await history.nowOf(join(repo, f.path))]; return now && then.kind === "text" ? lineToday(then.lines, now, line) : line; }} />
  );
}
