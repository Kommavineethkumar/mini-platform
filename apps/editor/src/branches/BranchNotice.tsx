// The line over a file after a switch (Labs, `labsBranches`): the file is not on this branch, or changes were put aside here
// on the way out and can come back. One at a time, among the Editor's own notices.
import { ago, Banner, Button } from "@mini/kit";
import { basename } from "../paths";
import { type Branches, useBranchState } from "./useBranches";

/** Whether there is anything to say over `path`. */
export const branchNotice = (b: Branches, path: string | undefined): boolean => b.on && ((path !== undefined && b.gone.has(path)) || !!b.waiting);

export function BranchNotice({ branches: b, path, edited, onClose, onCopy }: { branches: Branches; path?: string; edited: boolean; onClose(path: string): void; onCopy(path: string): void }) {
  const busy = !!useBranchState(b.host).busy;
  const gone = path !== undefined ? b.gone.get(path) : undefined;
  if (gone && path !== undefined) return (
    <Banner class="ed-ext" layout="bleed" role="status" icon="branch"
      action={edited ? <Button size="sm" onClick={() => onCopy(path)}>Save a copy</Button> : <Button size="sm" onClick={() => onClose(path)}>Close it</Button>}>
      {basename(path)} is not on {gone.on}. You still see it as it was{gone.from ? ` on ${gone.from}` : ""}{edited ? ", with your edits" : ""}.
    </Banner>
  );
  const s = b.waiting;
  if (!s) return null;
  return (
    <Banner class="ed-ext" layout="bleed" role="status" icon="box"
      action={<><Button size="sm" disabled={busy} onClick={() => { void b.host.bringBack(s); }}>Bring them back</Button><Button size="sm" kind="ghost" onClick={() => b.later(s)}>Not now</Button></>}>
      You put changes aside on {s.branch} {ago(s.at).toLowerCase()}.
    </Banner>
  );
}
