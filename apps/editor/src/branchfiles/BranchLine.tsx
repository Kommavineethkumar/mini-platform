// Files for each branch (Labs, `labsBranchWork`): the one line after the branch changed.
import { Banner, Button } from "@mini/kit";
import { putAtPrompt } from "../handOff";
import { offerWords } from "./model";
import type { BranchFiles } from "./useBranchFiles";

/** A command longer than this is cut on the line; its tooltip has all of it. */
const SHOWN = 48;
const cut = (s: string) => (s.length > SHOWN ? `${s.slice(0, SHOWN - 1)}…` : s);

export function BranchLine({ work }: { work: BranchFiles }) {
  const { offer, failed } = work;
  if (!offer) return null;
  const { ask, more } = offerWords(offer, work.open);
  return (
    <Banner class="ed-ext" layout="bleed" role="status" icon="branch" action={offer.reopen.length ? <>
      <Button size="sm" disabled={work.busy} onClick={() => void work.reopen()}>Reopen</Button>
      <Button size="sm" kind="ghost" onClick={work.notNow}>Not now</Button>
    </> : <Button size="sm" kind="ghost" onClick={work.notNow}>OK</Button>}>
      {[ask, ...more].join(" ")}
      {failed && <> The last run that failed here: <button type="button" class="ed-branch-run" title={`${failed.command}\nPuts it at the prompt in Terminal, for you to start`} onClick={() => void putAtPrompt(failed.command, failed.folder)}>{cut(failed.command)}</button></>}
    </Banner>
  );
}
