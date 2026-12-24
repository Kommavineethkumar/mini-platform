// Over a list of changes, in a folder that holds several projects: which one the list is of, and the others with what changed there.
// With one project only its name stands there, and where the workspace folder is the repository none of this is drawn.
import { Icon, MenuItem, Popover, Spinner } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { repoHere, repoName, type RepoSeen } from "./here";
import { useRepoDir } from "./useRepoHere";
import "./repos.css";

/** Rows before "Show more". */
const ROWS = 8;
const changedWord = (n: number): string => (n ? `${n.toLocaleString("en-US")} changed` : "nothing changed");

/** `branch`: in words, as the place says it. `class`: the look the branch has there. */
export function RepoChoice({ branch, class: look }: { branch: string; class: string }) {
  const dir = useRepoDir(), button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), [seen, setSeen] = useState<RepoSeen[] | null>(null), [most, setMost] = useState(ROWS);
  const open = !!at;
  useEffect(() => {
    if (!open) return;
    let here = true;
    setSeen(null); setMost(ROWS);
    void repoHere.look(true).then((all) => { if (here) setSeen(all); });
    return () => { here = false; };
  }, [open]);
  const name = repoName(dir, repoHere.all), words = `${name}, ${branch}`, body = <><Icon name="branch" size={12} /><span>{words}</span></>;
  if (repoHere.all.length < 2) return <span class={look} title={`Project ${dir}, branch ${branch}`}>{body}</span>;
  // The ones with something to look at come first.
  const rows = seen && [...seen.filter((r) => r.changed), ...seen.filter((r) => !r.changed)], shown = rows && (rows.length <= most + 1 ? rows : rows.slice(0, most));
  const close = () => { setAt(null); button.current?.focus({ preventScroll: true }); };
  return <>
    <button ref={button} type="button" class={`${look} ed-repo`} aria-haspopup="menu" aria-expanded={open} aria-label={`Project ${words}. See the other projects in this folder`} title={`Project ${dir}, branch ${branch}`}
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 4 }); }}>{body}<Icon name="down" size={11} /></button>
    {at && (
      <Popover x={at.x} y={at.y} width={Math.min(320, window.innerWidth - 16)} label="Projects in this folder" onClose={close}>
        {!shown && <p class="ed-lastrun-note"><Spinner size={12} color="var(--muted)" /> Looking at the projects…</p>}
        {shown?.map((r) => <MenuItem key={r.dir} icon="folder" check={r.dir === dir} sub={`${r.branch ?? "no branch"}, ${changedWord(r.changed)}`} onClick={() => { close(); repoHere.pick(r.dir); }}>{repoName(r.dir, repoHere.all)}</MenuItem>)}
        {shown && rows && shown.length < rows.length && <MenuItem icon="down" onClick={() => setMost(most + 20)}>Show more</MenuItem>}
      </Popover>
    )}
  </>;
}
