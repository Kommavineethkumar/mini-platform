// "History of this file" (Labs, `labsGitMarks`): the last commits that touched one file, newest first, and what each did to it.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { GitCommit } from "@mini/types";
import { Button, EmptyPanel, Icon, Sheet } from "@mini/kit";
import { relativeTime } from "../core";
import { DiffPane } from "./DiffPane";
import { specOf, whyNot } from "./model";
import { inCommit } from "./versions";

/** Commits asked for at first, and with each "Show earlier commits"; the host gives 500 at most. */
const SOME = 30, ALL = 500;
const NAMES = { left: "the version before", right: "this commit" };
const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** `was`: the name the file had in the last commit, when it was renamed since. */
export function FileHistory({ path, was, onClose }: { path: string; was?: string; onClose: () => void }) {
  const file = was ?? path, name = path.slice(path.lastIndexOf("/") + 1);
  const [limit, setLimit] = useState(SOME), [tries, setTries] = useState(0);
  const [commits, setCommits] = useState<GitCommit[]>(), [failed, setFailed] = useState("");
  const [open, setOpen] = useState<GitCommit>();
  const list = useRef<HTMLUListElement>(null), back = useRef<string>(), detail = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let live = true;
    setFailed("");
    mini.git.log({ paths: [specOf(file)], limit }).then((all) => { if (live) setCommits(all); }, (e) => { if (live) setFailed(whyNot(e).words); });
    return () => { live = false; };
  }, [file, limit, tries]);
  // The keyboard goes along: to the commit that was opened, and back to its row.
  useLayoutEffect(() => {
    if (open) { back.current = open.sha; detail.current?.focus({ preventScroll: true }); }
    else if (back.current) list.current?.querySelector<HTMLElement>(`[data-sha="${back.current}"]`)?.focus();
  }, [open]);

  return <Sheet title={`History of ${name}`} width={860} onClose={onClose} scrim>
    {open ? <div class="cmp git-commit">
      <div class="git-commit-head">
        <Button size="sm" kind="ghost" icon="left" onClick={() => setOpen(undefined)}>All commits</Button>
        <h3 ref={detail} tabIndex={-1}>{open.subject || "No message"}</h3>
        <p title={`Commit ${open.sha}`}>{open.author} · {when(open.at)}</p>
      </div>
      <DiffPane key={open.sha} load={() => inCommit(file, open)} stamp={open.sha} names={NAMES} label={`What this commit changed in ${name}`} />
    </div>
      : failed ? <EmptyPanel kind="error" title="The history could not be read" body={failed} action={{ label: "Try again", icon: "refresh", onClick: () => setTries((n) => n + 1) }} />
      : !commits ? <EmptyPanel kind="loading" title="Reading the history" />
      : !commits.length ? <EmptyPanel icon="history" title="No commit holds this file yet" body="Its history begins when it is committed for the first time." />
      : <>
        {was && <p class="git-note">Up to your last commit it was called {was}.</p>}
        <ul ref={list} class="git-commits" aria-label="Commits, newest first">{commits.map((c) => <li key={c.sha}>
          <button type="button" data-sha={c.sha} onClick={() => setOpen(c)}>
            <span class="git-commit-text"><strong>{c.subject || "No message"}</strong><small><span class="git-who">{c.author}</span><span title={when(c.at)}>{relativeTime(c.at) || when(c.at)}</span></small></span>
            <Icon name="right" size={13} />
          </button>
        </li>)}</ul>
        {commits.length >= limit && limit < ALL && <Button size="sm" kind="ghost" onClick={() => setLimit((n) => Math.min(ALL, n * 4))}>Show earlier commits</Button>}
      </>}
  </Sheet>;
}
