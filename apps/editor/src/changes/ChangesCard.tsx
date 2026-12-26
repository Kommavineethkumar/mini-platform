// See what you changed (Labs, `labsChanges`): the card a mark opens, and the count in the status bar.
import { useEffect, useState } from "preact/hooks";
import { Button, formatShortcut, IconButton, Popover } from "@mini/kit";
import { changeTitle, countLabel } from "./model";
import type { Changes } from "./useChanges";

/** Lines the card draws; Copy and Put it back take all of them. */
const SHOWN = 200;

/** The popover gives the focus to what carries `autofocus`: the title, so a stray Enter changes nothing. It is set once the title
 *  is in the page, because a browser refuses the attribute itself inside an app's frame. */
const takesFocus = (el: HTMLElement | null) => el?.setAttribute("autofocus", "");

/** `next`: the next file that changed since the last commit (../gitchanges), offered on the last change of this one. */
export function ChangesCard({ changes, next }: { changes: Changes; next?: { name: string; path: string; go(): void } }) {
  const c = changes.card;
  if (!c) return null;
  const { change, before } = c, title = changeTitle(change), more = before.length - SHOWN;
  const one = change.kind === "added" && change.now === change.nowTo;
  return (
    <Popover x={c.x} y={c.y} up={c.up} width={Math.min(440, window.innerWidth - 16)} label={title} role="dialog" modal onClose={changes.closeCard}>
      <div class="ed-was">
        <div class="ed-was-head">
          <h2 tabIndex={-1} ref={takesFocus}>{title}</h2>
          {c.total > 1 && <>
            <span class="ed-was-of">{c.index + 1} of {c.total}</span>
            <IconButton icon="up" size={14} label="Previous change" shortcut="Shift+Alt+F5" onClick={() => changes.step(-1)} />
            <IconButton icon="down" size={14} label="Next change" shortcut="Alt+F5" onClick={() => changes.step(1)} />
          </>}
        </div>
        {before.length ? <>
          <p class="ed-was-lead">{change.kind === "removed" ? "What was here" : "What it said before"}</p>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long part scrolls here, and must be reachable to scroll from the keyboard */}
          <pre tabIndex={0}>{before.slice(0, SHOWN).map((line, i, all) => <span key={i} class="ed-was-line">{line || (all.length === 1 ? " " : "")}{i < all.length - 1 ? "\n" : ""}</span>)}{more > 0 ? `\n… and ${more} more ${more === 1 ? "line" : "lines"}` : ""}</pre>
        </> : <p class="ed-was-lead">{one ? "This line is new." : "These lines are new."}</p>}
        <div class="ed-was-acts">
          {next && c.index === c.total - 1 && <Button size="sm" kind="ghost" icon="right" class="ed-was-next" title={next.path} onClick={() => { changes.closeCard(); next.go(); }}><span class="gitc-name">Go on to {next.name}</span></Button>}
          {before.length > 0 && <Button size="sm" kind="ghost" icon="copy" onClick={changes.copy}>Copy</Button>}
          <Button size="sm" onClick={changes.putBack}>{before.length ? "Put it back" : one ? "Remove this line" : "Remove these lines"}</Button>
        </div>
      </div>
    </Popover>
  );
}

/** "3 changes" in the status bar: a press goes to the next one. A leaf, so typing never draws the Editor again for it. */
export function ChangeCount({ changes }: { changes: Changes }) {
  const { count } = changes;
  const [n, setN] = useState(count.now);
  useEffect(() => { setN(count.now()); return count.subscribe(setN); }, [count]);
  if (!changes.on || !n) return null;
  return <button type="button" class="sb ed-changes-count" title={`Go to the next change (${formatShortcut("Alt+F5")})`} onClick={() => changes.step(1)}>{countLabel(n)}</button>;
}
