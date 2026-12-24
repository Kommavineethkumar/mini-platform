// See how a file got here (Labs, `labsHistory`): the card about the line the caret is on. Who changed it last, when and why, what it
// was before, and from there the change before that one, as far back as the line goes.
import { useEffect } from "preact/hooks";
import { Button, Checkbox, formatShortcut, IconButton, Popover, Spinner } from "@mini/kit";
import { dedented, exactTime } from "./model";
import { CommitId, Initial, useAnswer, When } from "./parts";
import type { History, LineCard as Card } from "./useHistory";
import "./history.css";

/** Lines of the old text the card draws. */
const SHOWN = 80;
/** As the card for a change does: the title takes the focus, so a stray Enter does nothing. */
const takesFocus = (el: HTMLElement | null) => el?.setAttribute("autofocus", "");

export function LineCard({ card, history }: { card: Card; history: History }) {
  const { asks } = history, step = card.steps[card.index], commit = step?.commit ?? null, sha = commit?.sha ?? null;
  const info = useAnswer(sha && `${card.repo}\0${sha}`, () => asks.info(card.repo, sha ?? ""));
  const cut = useAnswer(step?.was && !step.before ? card.repo || "." : null, () => asks.cutOff(card.repo));
  const full = info.got && info.got.sha === sha ? info.got : null, was = step?.was, more = (was?.length ?? 0) - SHOWN, begins = !!was && !step?.before;
  const title = card.note ? "No history here" : !step ? "Looking up this line…" : commit ? commit.subject || "No message" : "Not committed yet";
  useEffect(() => { document.querySelector<HTMLElement>(".hi-card h2")?.focus({ preventScroll: true }); }, [card.index]);
  const stops = begins && sha !== null && !!cut.got?.has(sha);
  return (
    <Popover x={card.x} y={card.y} up={card.up} width={Math.min(480, window.innerWidth - 16)} label={title} role="dialog" modal onClose={history.closeCard}>
      <div class="hi-card" aria-busy={card.busy}>
        <div class="hi-card-head">
          <h2 tabIndex={-1} ref={takesFocus}>{title}</h2>
          {card.index > 0 && <IconButton icon="left" size={14} label="Back to the later change" onClick={() => void history.walk(-1)} />}
        </div>
        {card.note && <p class="hi-says">{card.note}</p>}
        {commit && <>
          <p class="hi-meta"><Initial name={commit.author} /><span class="hi-by">{commit.author || "Unknown"}</span><When at={commit.at} /><CommitId sha={commit.sha} /></p>
          <p class="hi-exact">{exactTime(commit.at)}{step && step.path.split("/").pop() !== card.name ? `. The file was called ${step.path} then.` : ""}</p>
          {full?.body && <section class="hi-body" aria-label="The whole message" /* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, and must be reachable to scroll from the keyboard */ tabIndex={0}>{full.body}</section>}
        </>}
        {was && (was.length > 0 ? <>
          <p class="hi-lead">{step?.before ? "What was here before" : "This line was new. It took the place of"}</p>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long part scrolls here, and must be reachable to scroll from the keyboard */}
          <pre tabIndex={0}>{dedented(was.slice(0, SHOWN)).join("\n") || " "}{more > 0 ? `\n… and ${more.toLocaleString("en-US")} more ${more === 1 ? "line" : "lines"}` : ""}</pre>
        </> : <p class="hi-says">{stops ? "History on this computer stops at this commit. What came before was not downloaded with the repository." : step?.before ? "This commit changed the lines around it." : commit && !commit.previous ? "The file began with this commit." : "This line was new."}</p>)}
        {card.busy && <p class="hi-says" role="status"><Spinner size={12} color="var(--muted)" label="" /> {was ? "Looking further back…" : "Looking up what it was before…"}</p>}
        <div class="hi-card-acts">
          <Button size="sm" kind="ghost" onClick={history.showFile}>History of the file</Button>
          {(step?.before || card.steps[card.index + 1]) && <Button size="sm" kind={commit ? "ghost" : ""} disabled={card.busy} onClick={() => void history.walk(1)}>The change before this one</Button>}
          {commit && <Button size="sm" onClick={() => history.showCommit(commit.sha, { repo: card.repo, file: step?.path })}>Open this commit</Button>}
        </div>
        <div class="hi-card-foot"><Checkbox checked={history.words} onChange={history.setShown} label={<span class="hi-exact">Show this at the end of the line I am on. This card is always at {formatShortcut("Shift+Alt+L")}.</span>} /></div>
      </div>
    </Popover>
  );
}
