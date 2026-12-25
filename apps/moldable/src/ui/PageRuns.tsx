// How a shared page ran for people: a quiet line at its top, with each person's own line inside. All of it is words a teammate's device
// sent; reading them runs nothing.
import { useMemo, useState } from "preact/hooks";
import { ago, Banner, Button, Dialog, Disclosure, ErrorNote } from "@mini/kit";
import type { Snippet } from "../core/notebook";
import { countsSaid, failedSaid, isNow, placeOf, runEntry, runSaid, secretInRun, summaryOf, type PageRun, type RunEntry, type TeamRun } from "../core/pageRuns";

/** What one person's run says, under the line that says whose it is. `said`: that line has the only error in it. `onGo`: brings up the snippet that failed. */
function RunBody({ run, snippets, said, onGo }: { run: PageRun; snippets: Snippet[]; said?: boolean; onGo?(part: string): void }) {
  const more = run.stopped - run.failed.length;
  return (
    <>
      <p class="sf-muted">{countsSaid(run)}</p>
      {run.failed.length > 0 && !said && (
        <ul class="sf-ran-failed">
          {run.failed.map((f) => (
            <li key={f.part}>
              <span class="sf-error-text">{failedSaid(f, snippets)}</span>
              {onGo && snippets.some((s) => s.id === f.part) && <Button size="sm" onClick={() => onGo(f.part)}>Go to snippet {placeOf(f, snippets)}</Button>}
            </li>
          ))}
          {more > 0 && <li class="sf-muted">{more} more failed</li>}
        </ul>
      )}
    </>
  );
}

interface Props {
  /** Newest first. */
  runs: TeamRun[];
  /** The page as it reads now. */
  snippets: Snippet[];
  onGo(part: string): void;
  /** Absent for a person who may only look. */
  onRemove?(run: TeamRun): Promise<void>;
  /** This person looks after the team, so they can remove anyone's. */
  all?: boolean;
}

export function PageRuns({ runs, snippets, onGo, onRemove, all }: Props) {
  const [error, setError] = useState("");
  const { title, only, older } = summaryOf(runs, snippets);
  const when = (r: TeamRun) => [ago(r.at), !isNow(r, snippets) && "for an older version", r.waiting && "waiting for a connection"].filter(Boolean).join(", ");
  const remove = (run: TeamRun) => { setError(""); onRemove?.(run).catch((e: Error) => setError(e.message)); };
  return (
    <Disclosure class="sf-ran" title={title} sub={only ? when(only) : older && "For an older version"}>
      <ul class="sf-ran-people" aria-label="How this page ran for people">
        {runs.map((r) => (
          <li key={r.key}>
            <p class="sf-p"><strong dir="auto">{r.mine ? "You" : r.by}</strong> <span class="sf-muted">{when(r)}</span></p>
            <RunBody run={r} snippets={snippets} onGo={onGo} />
            {(r.mine || all) && onRemove && <Button size="sm" onClick={() => remove(r)}>Remove how it ran for {r.mine ? "me" : `${r.by}…`}</Button>}
          </li>
        ))}
      </ul>
      <ErrorNote error={error} />
    </Disclosure>
  );
}

interface ShareProps {
  run: PageRun;
  snippets: Snippet[];
  /** This person's name, as the others see it. */
  me: string;
  /** The team's name. */
  team: string;
  offline: boolean;
  /** This person has told of an earlier run, which this one replaces. */
  again: boolean;
  onShare(entry: Omit<RunEntry, "by">): Promise<void>;
  onClose(): void;
}

/** Shows exactly what goes to the team, before anything leaves this device: what is drawn here is what is sent. */
export function ShareRun({ run, snippets, me, team, offline, again, onShare, onClose }: ShareProps) {
  const goes = useMemo(() => runEntry(run), [run]), secret = useMemo(() => secretInRun(run), [run]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const share = async () => {
    setBusy(true);
    setError("");
    try { await onShare(goes); } catch (e) { setError(e instanceof Error ? e.message : "How it ran could not be shared. Try again."); setBusy(false); }
  };
  return (
    <Dialog title="Share how it ran" width={440} onClose={() => { if (!busy) onClose(); }}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy || !!secret} onClick={() => void share()}>Share how it ran</Button></>}>
      <div class="sf-share">
        <p class="sf-p" data-tells>Everyone in {team} sees this at the top of the page.{again && " It takes the place of what you shared before."}</p>
        <section class="sf-ran-goes" aria-label="What everyone sees">
          <p class="sf-p">{runSaid({ ...goes, by: me, mine: false }, snippets)}</p>
          <RunBody run={goes} snippets={snippets} said={goes.stopped === 1} />
        </section>
        <dl class="sf-goes">
          <dt>Shared</dt><dd>What you see above, with your name</dd>
          <dd>Which version of the page you ran{isNow(goes, snippets) ? "" : `. Someone changed its scripts${goes.given ? " or answers" : ""} since, so it reads as an older version`}</dd>
          <dt>Not shared</dt><dd>Your results, the lines the scripts printed, and the files they read</dd>
        </dl>
        {secret && <Banner tone="danger" role="alert">{secret}</Banner>}
        {offline && <p class="sf-muted" role="status">You are offline. It goes to the team when you are back online.</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
