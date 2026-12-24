import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Empty, Icon, Spinner } from "@mini/kit";
import type { TeamView } from "../core/teamViews";
import type { TeamViews } from "../teamViews";
import { CodeView } from "./BasicViews";
import { DiscussButton } from "./DiscussButton";
import { focusLost } from "./hooks";
import type { Discussion } from "./useShared";
import type { TeamRoom } from "./useTeam";

/** The person's own copy of a shared view. `newer`: the team has another version than the one it was taken from. */
export interface OwnCopy { newer: boolean; edited: boolean; on: boolean }
interface Props {
  view: TeamView;
  team: string;
  copyOf(v: TeamView): OwnCopy | undefined;
  talk?: Discussion;
  /** Takes the version that was read here, which may not be the newest by now. */
  onAdd(read: TeamView): void;
  onOpenCopy(): void;
  onUpdate(read: TeamView): void;
  /** Opens it with the team. Absent while the person has no copy that is on. */
  onTogether?(): void;
  /** The view as people use it together, in the place of its script. */
  children?: ComponentChildren;
  onScript(): void;
  /** Absent for who may not: anyone but its owner and who looks after the team. */
  onStop?(): void;
}

/** A view the team shares, to read. Nothing of it runs here: what runs is the person's own copy, once they turned that on. */
export function SharedView({ view: latest, team, copyOf, talk, onAdd, onOpenCopy, onUpdate, onTogether, onScript, onStop, children }: Props) {
  // The script stays as it is while it is being read, so a press never takes one that nobody has seen.
  const [read, setRead] = useState(latest.source);
  const view = latest.mine ? latest : { ...latest, source: read }, changed = view.source !== latest.source;
  const copy = copyOf(view), newer = copy?.newer;
  return (
    <article class="sf-tool-edit" aria-label={view.title}>
      <div class="sf-toolbar">
        <h2 class="sf-page-title sf-grow">{view.title}</h2>
        <DiscussButton talk={talk} />
        {onStop && <Button onClick={onStop}>Stop sharing…</Button>}
        {children && <Button onClick={onScript}>Show the script</Button>}
        {copy ? <Button kind={newer || onTogether || children ? undefined : "primary"} onClick={onOpenCopy}>{view.mine ? "Open my view" : "Open my copy"}</Button> : <Button kind="primary" icon="plus" onClick={() => onAdd(view)}>Add a copy</Button>}
        {onTogether && <Button kind={newer ? undefined : "primary"} icon="users" onClick={onTogether}>Open together</Button>}
        {newer && !children && <Button kind="primary" onClick={() => onUpdate(view)}>{copy.edited ? "Replace my copy" : "Update my copy"}</Button>}
      </div>
      <div class="sf-shared-about">
        <p class="sf-muted">{view.mine ? `Shared by you with ${team}.${latest.waiting ? " It is waiting for a connection." : ""}` : `Shared by ${view.by}.${children ? "" : " Read the script before you add it. It does not run here."}`}</p>
        {view.together && (
          <p class="sf-p">What people do in this view is seen by everyone in {team}, with their name.
            {children || onTogether || latest.waiting ? "" : !copy ? " Add a copy and turn it on to use it with them." : copy.on ? " Your copy has no part to use together." : " Turn your copy on to use it with them."}</p>
        )}
        {view.about && <p class="sf-p">{view.about}</p>}
        {changed && <p class="sf-p" role="status">{latest.by} changed this view while you were reading. <Button size="sm" onClick={() => { setRead(latest.source); if (children) onScript(); }}>Show the new version</Button></p>}
        {newer && !changed && (
          <p class="sf-p" role="status"><Icon name="refresh" size={12} /> {children ? "The team has a newer version than your copy. Show the script to read it before you take it." : "This is a newer version than your copy."}
            {children ? "" : copy.edited ? " Taking it replaces what you changed in yours." : ""}{copy.on ? " Your copy is on, so the new script is used at once." : ""}</p>
        )}
      </div>
      {children ?? <div class="sf-script"><CodeView kind="code" source={view.source} /></div>}
    </article>
  );
}

/** The team's group in the list of views. `about`: a few words on a view beside who shared it. */
export function SharedViews({ team, selected, about, onSelect }: { team: TeamRoom<TeamViews>; selected?: string; about(v: TeamView): string | undefined; onSelect(key: string): void }) {
  const { name, book, state } = team, status = book?.status, look = !book?.canWrite, offline = status === "offline";
  const say = (words: ComponentChildren) => <p class="sf-muted" role="status">{words}</p>;
  let body: ComponentChildren;
  if (state === "failed") body = <div class="sf-group-say" role="alert"><p class="sf-muted">The shared views could not be opened.</p><Button size="sm" onClick={team.retry}>Try again</Button></div>;
  else if (!book || status === "loading") body = say(<><Spinner size={12} /> Opening…</>);
  else if (status === "access-removed" || status === "closed") body = say("You no longer have access to these views.");
  else {
    body = (
      <>
        {(offline || look) && say(!look ? "You are offline. What you share goes out when you are back." : offline ? "You are offline. You can still read these views." : "You can add these to your own views. Your access is view only.")}
        {!book.views.length && <p class="sf-muted">{look ? "Nothing shared yet." : "Nothing shared yet. Share one of yours from its More menu."}</p>}
        <ul>
          {book.views.map((v) => (
            <li key={v.key}>
              <button type="button" class="sf-tool-title sf-shared-row" aria-current={v.key === selected ? "true" : undefined} onClick={() => onSelect(v.key)}>
                <span class="sf-opt-title">{v.title}</span><span class="sf-opt-sub">{[v.by, about(v)].filter(Boolean).join(", ")}</span>
              </button>
            </li>
          ))}
        </ul>
      </>
    );
  }
  return (
    <section class="sf-group" aria-label={`Shared with ${name}`}>
      <header class="sf-group-head"><h3 title={`Shared with ${name}`}>Shared with {name}</h3></header>
      {body}
    </section>
  );
}

/** In the place of a shared view that is not here. */
export function ViewMissing({ team, onClose }: { team: TeamRoom<TeamViews> | null; onClose(): void }) {
  const status = team?.book?.status;
  // It went while the person was reading it: the keyboard goes to what is said here, not to a button.
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (focusLost()) box.current?.focus(); }, []);
  if (team?.state === "opening" || status === "loading") return <div class="sf-center"><Spinner /></div>;
  const [title, sub] = !team ? ["That view is shared with a team", "Switch to that workspace, then open it again."]
    : status === "offline" ? ["That view is not on this device yet", "You are offline. It opens when you are back online, if it is still shared."]
    : status === "live" ? ["That view is no longer shared", "If you added a copy, it is still among your own views."]
    : ["This shared view cannot be opened now"];
  return <div ref={box} class="sf-center" tabIndex={-1}><Empty icon="puzzle" title={title} sub={sub} action={<Button onClick={onClose}>Close</Button>} /></div>;
}
