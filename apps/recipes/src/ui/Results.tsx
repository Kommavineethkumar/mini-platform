// Sharing what a run made (../teamResults.ts): the button on a finished run, the dialog that shows and lets the person change what
// goes before it goes, the results on the Shared tab and the sheet that shows one. What teammates wrote is only ever plain text:
// nothing in it can be pressed, and no picture in it is fetched.
import { Button, Dialog, Field, Icon, LinkButton, Sheet, TextArea, useListMotion, useRovingGrid } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useMemo, useRef, useState } from "preact/hooks";
import type { Recipe, RunRecord } from "../core";
import { maskSecrets } from "../readable";
import { RESULTS_MOST, RESULT_TEXT_MOST, RESULT_TITLE_MOST, type TeamResult, cleanLine, cleanText, madeBy, makingRoom, secretIn, seriesOf } from "../teamResults";
import { DiscussButton, copyText } from "./parts";
import { useFocusStays } from "./focus";
import { MAY_NAME_ONLY_ME, useOnlyMeSaid } from "./onlyMeSaid";
import type { Discuss } from "./sharedItem";
import { StopSharing, useTrying } from "./Suggest";
import type { Team } from "./useTeam";

const dayOf = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
/** "3:10 PM" for today, else the day. */
export const when = (at: number) => (new Date(at).toDateString() === new Date().toDateString() ? new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : dayOf(at));
/** "Kim, 3:10 PM, from Weekly summary" */
const resultLine = (r: TeamResult) => [r.mine ? "You" : r.by, when(r.at), r.recipe && `from ${r.recipe}`].filter(Boolean).join(", ");
const WhoWhen = ({ r }: { r: TeamResult }) => <><bdi>{r.mine ? "You" : r.by}</bdi>, {when(r.at)}</>;
/** The same on screen, where a name written from right to left leaves the time after it in place. */
const ResultLine = ({ r }: { r: TeamResult }) => <><WhoWhen r={r} />{r.recipe && <>, from <bdi>{r.recipe}</bdi></>}</>;

/** What looks like a password or key is not to go. `secret`: the line it is in, with it hidden; `what`: what can't be done with it. */
export const SecretNote = ({ secret, what, onHide }: { secret: string | null; what: "shared" | "sent"; onHide: () => void }) => (secret
  ? <div class="rf-note" role="status"><Icon name="warn" size={14} /><span class="rt-say">This looks like a password or key, so it can’t be {what} yet: {secret}</span><Button size="sm" onClick={(e) => { const box = (e.currentTarget as HTMLElement).closest(".rf"); onHide(); box?.querySelector("textarea")?.focus(); }}>Hide it</Button></div> : null);

// ---------------------------------------------------------------- sharing one

/** On a finished run that gave something to read, for someone who may share with this team. */
export function ShareResultButton({ run, team, onShare }: { run: RunRecord; team?: Team | null; onShare?: (run: RunRecord) => void }) {
  const made = useMemo(() => madeBy(run), [run]);
  return made && onShare && team?.canWrite ? <Button size="sm" icon="share" onClick={() => onShare(run)}>Share result…</Button> : null;
}

/** What would go to the team, to change first. The text on screen is all of it: what a step gave is only added to that text. */
export function ShareResultDialog({ team, recipe, run, onDone }: { team: Team; recipe: Recipe; run: RunRecord; onDone: () => void }) {
  const [made] = useState(() => madeBy(run));
  const [title, setTitle] = useState(() => `${cleanLine(recipe.title)}, ${dayOf(run.at)}`);
  const [text, setText] = useState(made?.text ?? "");
  const { busy, trying, error } = useTrying();
  const name = cleanLine(maskSecrets(recipe.title));
  const from = team.own(recipe.id) ?? team.origin(recipe.id);
  const secret = secretIn(cleanLine(title)) ?? secretIn(cleanText(text));
  const longTitle = [...title.trim()].length > RESULT_TITLE_MOST;
  const over = cleanText(text).length - RESULT_TEXT_MOST;
  const old = makingRoom(team.results), onlyMe = useOnlyMeSaid(run, recipe);
  const share = () => trying(async () => {
    await team.shareResult({ title, recipe: name, text, ...(from ? { from: from.key } : {}) }, old, run.at);
    mini.ui.toast(team.offline ? `“${cleanLine(title)}” will be shared with ${team.name} once you are back online` : `Shared “${cleanLine(title)}” with ${team.name}`);
    onDone();
  });
  const cancel = () => { if (!busy) onDone(); };
  return (
    <Dialog title={`Share this result with ${team.name}`} label="Share a result" width={540} onClose={cancel}
      sub={`Everyone in ${team.name} can read and copy it, with your name. Only what you see here is shared.`}
      footer={<><Button onClick={cancel} disabled={busy}>Cancel</Button><Button kind="primary" icon="share" onClick={() => void share()} disabled={busy || onlyMe === "asking" || !!secret || longTitle || over > 0 || !cleanLine(title) || !cleanText(text)}>{busy ? "Sharing…" : "Share result"}</Button></>}>
      <div class="rf">
        {onlyMe === "yes" && <div class="rf-note" role="status"><Icon name="warn" size={14} /><span class="rt-say">{MAY_NAME_ONLY_ME}</span></div>}
        <Field label="Title" value={title} onInput={setTitle} error={longTitle ? "This title is too long. Shorten it first." : undefined} />
        <TextArea label="Result" value={text} onInput={setText} rows={10} resizable error={over > 0 ? `This is ${over.toLocaleString()} ${over === 1 ? "character" : "characters"} too long to share. Shorten it first.` : undefined} />
        {!!made?.steps.length && (
          <details class="rc-more">
            <summary>Add what a step gave</summary>
            <ul class="rd rs-steps">
              {made.steps.map((s, i) => {
                const part = `${s.name}\n${s.text}`, there = text.includes(part);
                return (
                  <li key={i}>
                    <span class="rd-main"><span class="rd-t">{s.name}</span><span class="rc-sub rs-start">{s.text.replace(/\s+/g, " ").slice(0, 160)}</span></span>
                    <Button size="sm" label={`${there ? "Remove" : "Add"}: ${s.name}`} onClick={() => setText((t) => (there ? t.replace(part, () => "") : `${t.trimEnd()}\n\n${part}`).trim())}>{there ? "Remove" : "Add"}</Button>
                  </li>
                );
              })}
            </ul>
          </details>
        )}
        <div class="rc-sub rv-text">It says that it came from “{name}”.{from ? " Teammates can open that shared recipe from it." : ""}</div>
        <SecretNote secret={secret} what="shared" onHide={() => { setTitle(maskSecrets(cleanLine(title))); setText(maskSecrets(cleanText(text))); }} />
        {old.length > 0 && <div class="rf-note"><Icon name="warn" size={14} /><span class="rt-say">You already share {RESULTS_MOST} results, the most one person can. Sharing this one stops sharing your oldest: {old.map((r) => `“${r.title}” from ${when(r.at)}`).join(", ")}.</span></div>}
        {error}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- the Shared tab

/** So many are on screen before the rest is asked for. */
const FIRST = 6;

export const resultMatches = (r: TeamResult, words: string): boolean => `${r.title} ${r.recipe} ${r.by} ${r.text}`.toLowerCase().includes(words);

export function ResultCards({ results, offline, view, onOpen }: { results: readonly TeamResult[]; offline: boolean; /** What was searched for. */ view: string; onOpen: (key: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all || view ? results : results.slice(0, FIRST);
  const grid = useRovingGrid(shown.length);
  useListMotion(grid.props.ref, shown.map((r) => r.key), { view });
  return (
    <section class="rc-sec" aria-labelledby="rc-sec-results">
      <div class="rc-sec-h"><h2 id="rc-sec-results">Results</h2></div>
      <div {...grid.props} class="rc-grid" data-mini-region="result-grid" data-mini-region-label="Shared results">
        {shown.map((r, i) => (
          // biome-ignore lint/a11y/useSemanticElements: the card a recipe has, with a title and lines in it
          <div key={r.key} data-flip-key={r.key} class="card rc-card" role="button" data-grid-cell data-grid-focus tabIndex={grid.tabIndex(i)} aria-label={`Result: ${r.title}`} aria-describedby={`${r.key}-meta`} onClick={() => onOpen(r.key)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(r.key); } }}>
            <div class="title" dir="auto">{r.title}</div>
            <div class="desc" dir="auto">{r.text.slice(0, 200).replace(/\s+/g, " ")}</div>
            <div class="meta" id={`${r.key}-meta`}>
              <span class="rt-who"><Icon name="users" size={12} /><span title={resultLine(r)}><ResultLine r={r} /></span></span>
              {offline && r.waiting && <span><Icon name="cloudoff" size={12} />Waiting for a connection</span>}
            </div>
          </div>
        ))}
      </div>
      {!view && results.length > FIRST && <div><LinkButton expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${results.length} results`}</LinkButton></div>}
    </section>
  );
}

/** So many of a recipe's results are in sight before the rest is asked for. */
const NEWEST = 3;

/** On a shared recipe: what was shared from it, newest first. */
export function RecipeResults({ team, from, onOpen }: { team: Team; from: string; onOpen: (key: string) => void }) {
  const [all, setAll] = useState(false);
  const rows = seriesOf(team.results, from);
  return rows.length === 0 ? null : (
    <section class="rc-group" aria-label="Results">
      <div class="lbl rf-lbl">Results</div>
      {(all ? rows : rows.slice(0, NEWEST)).map((r) => (
        <div key={r.key} class="rt-line">
          <span class="rt-say"><bdi>{r.title}</bdi> <span class="rc-sub"><WhoWhen r={r} />{team.offline && r.waiting && ", waiting for a connection"}</span></span>
          <Button size="sm" label={`Open the result ${r.mine ? "you" : r.by} shared: ${r.title}`} onClick={() => onOpen(r.key)}>Open</Button>
        </div>
      ))}
      {rows.length > NEWEST && <div><LinkButton expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length} results`}</LinkButton></div>}
    </section>
  );
}

// ---------------------------------------------------------------- reading one

export function ResultSheet({ itemKey, team, discuss, onOpen, onClose }: { itemKey: string; team: Team; discuss?: Discuss; /** Look at a shared recipe, or at another result. */ onOpen: (key: string) => void; onClose: () => void }) {
  const live = team.results.find((r) => r.key === itemKey);
  const last = useRef(live);
  if (live) last.current = live;
  // By its key: another result can take the place of this one.
  const [stopping, setStopping] = useState<string | null>(null);
  const r = last.current?.key === itemKey ? last.current : undefined;
  // The others from the same recipe, to read last week's after this week's. Newest first.
  const series = live ? seriesOf(team.results, live.from) : [], at = series.findIndex((x) => x.key === itemKey);
  const later = series[at - 1], earlier = series[at + 1];
  useFocusStays(`${!!later} ${!!earlier}`, ".rs-series button");
  if (!r) return null;
  const go = (to: TeamResult) => { setStopping(null); onOpen(to.key); };
  const gone = !live && team.phase === "open";
  const source = r.from ? team.items.find((t) => t.key === r.from) : undefined;
  return (
    <>
      <Sheet title={r.title} sub={<ResultLine r={r} />} width={540} onClose={onClose} label={`Shared result ${r.title}`}
        footer={<div class="rc-foot">{r.mine && team.canWrite && !gone && <Button kind="ghost" onClick={() => setStopping(r.key)}>Stop sharing…</Button>}<div>
          {gone ? <Button onClick={onClose}>Close</Button> : <><DiscussButton discuss={discuss} /><Button kind="primary" icon="copy" onClick={() => copyText(r.text, "Result copied")}>Copy result</Button></>}
        </div></div>}>
        <div class="rf">
          {gone ? <div class="rf-note" role="status"><Icon name="warn" size={14} /><span class="rt-say">{r.mine ? "You" : r.by} stopped sharing this.</span></div> : <>
            {r.waiting && team.offline && <div class="rf-note quiet" role="status"><Icon name="cloudoff" size={14} /><span>{team.name} can see it once you are back online.</span></div>}
            {series.length > 1 && (
              <div class="rt-line rs-series">
                <span class="rt-say" role="status">{later ? (earlier ? "One" : "The oldest") : "The newest"} of {series.length} results from this recipe</span>
                {later && <Button size="sm" label={`Later: ${later.title}`} onClick={() => go(later)}>Later</Button>}
                {earlier && <Button size="sm" label={`Earlier: ${earlier.title}`} onClick={() => go(earlier)}>Earlier</Button>}
              </div>
            )}
            <div class="rv-text rs-text" dir="auto">{r.text}</div>
            {source && <div class="rt-line"><Icon name="wand" size={14} /><span class="rt-say">Made with the shared recipe “{source.opened.recipe.title}”.</span><Button size="sm" onClick={() => onOpen(source.key)}>Open the recipe</Button></div>}
          </>}
        </div>
      </Sheet>
      {stopping === r.key && <StopSharing team={team} title={r.title} sub={`Nobody in ${team.name} can open it any more. What people already copied stays with them.`}
        stop={() => team.stopResult(r)} onDone={(did) => { setStopping(null); if (did) onClose(); }} />}
    </>
  );
}
