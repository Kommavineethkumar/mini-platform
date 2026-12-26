// The line over a page a teammate has something to say about: who put it on the team reading list and why, and the passages they point
// out on it, one at a time with the way to each. It stands until the person says they have read it or puts it away. That they see it,
// or have the page open, is told to nobody (../teamPages.ts, ../teamPassages.ts).
import { useEffect, useRef } from "preact/hooks";
import { Avatar, Button, IconButton } from "@mini/kit";
import { isNeeded, neededNow, neededWords } from "../core/teamNeeded";
import { isNew, type TeamRow } from "../core/teamPages";
import { shortQuote } from "../core/teamPassages";
import { repliesToMe } from "../core/teamReplies";
import { mini } from "../mini";
import { discussTeamPage, teamPassages, teamPlace, teamReplies } from "../teamPages";
import { sayOverPage } from "../pageNotice";
import { askTake, myTake } from "../teamTakes";
import { askReply } from "../teamReplies";
import { goToPassage, hideTeamLine, lineAt, newPassages, newReplies, readTeamPage, setLineAt } from "../teamPassages";
import { useStepSettle } from "./rowMotion";
import "./TeamPages.css";

export function TeamPageNote({ row, tabId, onDone }: { row: TeamRow; tabId: string; /** The line has gone with the button that was pressed: focus belongs on the page. */ onDone(): void }) {
  // Why the page is there comes first, unless it was read before and only the passages are new.
  const page = useRef(isNew(row)).current;
  // One's own passages are here once somebody else said something back.
  const replies = teamReplies.value, passages = (teamPassages.value[row.id] ?? []).filter((p) => !p.mine || replies[p.id]?.some((r) => !r.mine)), steps = [...(page ? [undefined] : []), ...passages], n = steps.length;
  // By id and not by place: a passage that comes or goes while the line stands does not change which one is read.
  const first = useRef(page ? "" : newPassages(row.id)[0]?.id ?? newReplies(row.id)[0]?.passage.id ?? "").current, at = lineAt.value[row.id] ?? first;
  const found = steps.findIndex((s) => (s?.id ?? "") === at), i = Math.max(0, found), now = steps[i];
  const go = (quote: string) => void goToPassage(tabId, quote);
  const next = () => { const to = steps[(i + 1) % n]; setLineAt(row.id, to?.id ?? ""); if (to) go(to.quote); };
  // Next: the words that were asked for settle where the others stood.
  const words = useRef<HTMLSpanElement>(null);
  useStepSettle(now?.id ?? "", () => (words.current ? [words.current] : null));
  // The last passage was taken off while its page was read already: nothing is left to say.
  useEffect(() => { if (!n) onDone(); }, [n]);
  if (!n) return null;
  const today = Date.now();
  // The last word of somebody else is what is new on a passage of one's own, or on one that was replied to before.
  const so = now ? replies[now.id] ?? [] : [], back = now && repliesToMe(now, so).at(-1);
  const by = back?.by ?? now?.by ?? row.by, who = by.name || "A teammate";
  const read = async () => {
    const r = await readTeamPage(row);
    if (typeof r === "string") { mini.ui.toastError(r); return; }
    onDone();
    // Now is when somebody knows what the page was worth: once, and never for a page they said it of already.
    if (!myTake(row.id)) sayOverPage("Marked as read.", { label: "Add a takeaway…", run: () => askTake(row) });
  };
  return (
    <section class="prompt-bar tp-note" aria-label={`From ${who}, on the team reading list`}>
      <Avatar name={who} size={22} />
      <span ref={words} class="prompt-t" dir="auto" aria-live="polite"><b>{who}</b>{now
        ? <>{back ? ` replies: ${back.reply} ` : now.say ? `: ${now.say} ` : " points out "}<q class="tp-q" title={now.quote}>{shortQuote(now.quote, 120)}</q></>
        : row.why ? <>{": "}{row.why}</> : " put this page on the team reading list."}{!now && isNeeded(row, today) && <>{" "}<span class={`tp-needed${neededNow(row.needed, today) ? " now" : ""}`}>{`${neededWords(row.needed, today)}.`}</span></>}</span>
      <span class="tp-acts">
        {now && <Button size="sm" kind="ghost" icon="eye" label="Show the passage on the page" onClick={() => go(now.quote)}>Show</Button>}
        {now && !teamPlace.value.readOnly && <Button size="sm" kind="ghost" title={so.length ? "Read the replies, and reply" : undefined} onClick={() => askReply(now)}>{so.length ? `Reply (${so.length})` : "Reply"}</Button>}
        {n > 1 && <><span class="tp-at muted">{`${i + 1} of ${n}`}</span><Button size="sm" kind="ghost" title={steps[(i + 1) % n] ? "Go to the next passage" : "Back to why the page is here"} onClick={next}>Next</Button></>}
        <Button size="sm" kind="ghost" icon="chat" onClick={() => void discussTeamPage(row)}>Discuss</Button>
        {!teamPlace.value.readOnly && <Button size="sm" kind="ghost" icon="check" onClick={() => void read()}>Mark as read</Button>}
        <IconButton icon="x" label="Hide this note" onClick={() => { hideTeamLine(row); onDone(); }} />
      </span>
    </section>
  );
}
