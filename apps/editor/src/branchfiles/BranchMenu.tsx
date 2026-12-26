// Files for each branch (Labs, `labsBranchWork`), in the status bar: the branch, and the list of the others. A press on one puts
// `git switch` at Terminal's prompt; the person starts it there. With Review and commit on, the branch already stands in the bar
// (../commit/BranchCount.tsx), so only the arrow that opens the list goes beside it.
import { Icon, MenuItem, Popover } from "@mini/kit";
import { platformKind } from "@mini/kit/src/platform";
import { useState } from "preact/hooks";
import { putAtPrompt, sentPath } from "../handOff";
import { branchRows } from "./model";
import type { BranchFiles } from "./useBranchFiles";

/** Rows of the list before "Show more". */
const ROWS = 8;

export function BranchMenu({ work, beside }: { work: BranchFiles; beside: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [most, setMost] = useState(ROWS);
  const { git } = work;
  if (!git) return null;
  const { current, project, dir } = git, says = project ? `${project}, ${current}` : current, some = git.branches.some((b) => b.name !== current);
  const name = <><Icon name="branch" size={12} /><span class="ed-branch-n">{says}</span></>;
  if (!some) return beside ? null : <span class="sb ed-branch-one" title={project ? `Project ${project}, branch ${current}` : `Branch ${current}`}>{name}</span>;
  const show = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMost(ROWS); setAt({ x: r.left, y: r.top - 6 }); };
  const rows = at ? branchRows(git.branches, current, work.sets(), Date.now(), platformKind() === "windows") : [], shown = rows.length <= most + 1 ? rows : rows.slice(0, most);
  return <>
    <button type="button" class={`sb ed-branch${beside ? " ed-branch-more" : ""}`} aria-label={beside ? "Other branches" : `${project ? `Project ${project}, branch` : "Branch"} ${current}. See the other branches`} title={beside ? "Other branches" : project ? `Project ${project}, branch ${current}` : `Branch ${current}`} aria-haspopup="menu" aria-expanded={!!at} onClick={show}>
      {!beside && name}<Icon name="up" size={11} />
    </button>
    {at && (
      <Popover x={at.x} y={at.y} up width={Math.min(360, window.innerWidth - 16)} label="Other branches" onClose={() => setAt(null)}>
        <p class="ed-lastrun-note">{project ? `${project} is on ${current}` : `You're on ${current}`}. Choose a branch to put the command that changes to it in Terminal, for you to start.</p>
        {shown.map((r) => <MenuItem key={r.name} icon="branch" sub={r.sub} disabled={!r.command} onClick={() => { setAt(null); if (r.command) void putAtPrompt(r.command, dir ? sentPath(dir) : undefined); }}>{r.name}</MenuItem>)}
        {shown.length < rows.length && <MenuItem icon="down" onClick={() => setMost(most + 20)}>Show more</MenuItem>}
      </Popover>
    )}
  </>;
}
