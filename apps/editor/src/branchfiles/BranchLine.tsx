// Files for each branch (Labs, `labsBranchWork`): the one line after the branch changed.
import { Banner, Button } from "@mini/kit";
import { putAtPrompt } from "../handOff";
import { offerWords, onWords } from "./model";
import { hereWords } from "../setaside/model";
import type { SetAside } from "../setaside/useSetAside";
import type { BranchFiles } from "./useBranchFiles";

/** A command longer than this is cut on the line; its tooltip has all of it. */
const SHOWN = 48;
const cut = (s: string) => (s.length > SHOWN ? `${s.slice(0, SHOWN - 1)}…` : s);

/** One question at a time: the files that were open first, then what was set aside on this branch. */
export function BranchLine({ work, aside }: { work: BranchFiles; aside: SetAside }) {
  const { offer, failed } = work, { here } = aside;
  if (here && !offer?.reopen.length) return (
    <Banner class="ed-ext" layout="bleed" role="status" icon="branch" action={<>
      <Button size="sm" onClick={() => { work.notNow(); void aside.bringBack(here.sha); }}>Bring back</Button>
      <Button size="sm" kind="ghost" onClick={() => aside.open({ what: "look", sha: here.sha })}>See the changes</Button>
      <Button size="sm" kind="ghost" onClick={() => { work.notNow(); aside.notHere(); }}>Not now</Button>
    </>}>
      {[...(offer ? [offerWords(offer, work.open).ask, ...offerWords(offer, work.open).more] : [onWords(here.branch ?? "", work.git?.project)]), hereWords(here)].join(" ")}
    </Banner>
  );
  if (!offer) return null;
  const { ask, more } = offerWords(offer, work.open);
  return (
    <Banner class="ed-ext" layout="bleed" role="status" icon="branch" action={offer.reopen.length ? <>
      <Button size="sm" disabled={work.busy} onClick={() => void work.reopen()}>Reopen</Button>
      <Button size="sm" kind="ghost" onClick={work.notNow}>Not now</Button>
    </> : <Button size="sm" kind="ghost" onClick={work.notNow}>Dismiss</Button>}>
      {[ask, ...more].join(" ")}
      {failed && <> The last run that failed here: <button type="button" class="ed-branch-run" title={`${failed.command}\nPuts it at the prompt in Terminal, for you to start`} onClick={() => void putAtPrompt(failed.command, failed.folder)}>{cut(failed.command)}</button></>}
    </Banner>
  );
}
