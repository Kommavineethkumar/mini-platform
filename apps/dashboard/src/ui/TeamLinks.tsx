// The Team links widget: the links a team keeps together, on the dashboard of whoever put it there. Every such widget and the
// editor (TeamLinksEditor.tsx) share one list and one room (teamLinksState.ts). A link always shows where it goes, since
// somebody else wrote its title.
import { useEffect, useMemo } from "preact/hooks";
import { Button, EmptyPanel, Icon } from "@mini/kit";
import { linkIcon } from "../core/links";
import { siteShown, type TeamLink } from "../core/teamLinks";
import type { Store, WState } from "../store";
import { teamLinks } from "../teamLinksState";
import { openLink, useScrollCue } from "./builtins";
import { modal, useStore } from "./ctx";
import { targetName } from "./LinksEditor";

/** Where a link goes, in words: the site, or what it opens in Mini. */
export const goesTo = (store: Store, l: TeamLink): string => (l.url !== undefined ? siteShown(l.url) : `${targetName(store, l)} in Mini`);
export const teamIcon = (l: TeamLink): string => linkIcon({ id: l.key, title: l.title, ...(l.url !== undefined ? { url: l.url } : { app: l.app, view: l.view }) });

const edit = (add?: boolean) => { modal.value = { t: "team-links", ...(add ? { add } : {}) }; };

export function TeamLinksView({ state, preview }: { state: WState; preview?: boolean }) {
  // A preview reads nothing: it says what the widget is for, and the room stays shut.
  if (preview) return <EmptyPanel size="compact" fill icon="users" title="The links your team keeps together show here." />;
  return <Shared refreshed={state.at} />;
}

function Shared({ refreshed }: { refreshed?: number }) {
  const store = useStore();
  const team = useMemo(() => teamLinks(store), [store]);
  useEffect(() => team.hold(), [team]);
  // The tile's own Refresh is a way to try again, too.
  useEffect(() => { if (team.failed.peek()) void team.retry(); }, [team, refreshed]);
  const links = team.list.value, writes = team.canWrite.value, failed = team.failed.value;
  const scroller = useScrollCue<HTMLDivElement>([links?.length]);

  if (!store.orgWorkspace()) return <EmptyPanel size="compact" fill icon="users" title="Team links show in a team workspace." body="For links of your own, add Quick links." />;
  if (!team.scope.value) return <EmptyPanel size="compact" fill icon="users" title="Team links are not part of your personal copy." />;
  if (team.shut.value) return <EmptyPanel size="compact" fill icon="lock" title="You can't see these team links any more." />;
  if (!links && failed) return <EmptyPanel size="compact" fill icon="warn" title="Team links could not be opened." actions={<Button size="sm" kind="ghost" onClick={() => void team.retry()}>Try again</Button>} />;
  if (!links) return <EmptyPanel size="compact" fill kind="loading" title="Opening team links…" />;
  const note = team.offline.value ? "Offline. This is the list as you last saw it." : failed ? "This is the list as you last saw it." : "";
  if (!links.length) return writes
    ? <EmptyPanel size="compact" fill icon="users" title={`Keep the links everyone in ${team.place()} needs in one place.`} actions={<Button size="sm" kind="ghost" haspopup="dialog" onClick={() => edit(true)}>Add a link</Button>} />
    : <EmptyPanel size="compact" fill icon="users" title="No team links yet." body="Members of the team can add them." />;
  return (
    <div class="tl dash-scroll" ref={scroller}>
      <ul class="tl-all" aria-label="Team links">
        {links.map((l) => {
          const where = goesTo(store, l);
          return (
            <li key={l.key}>
              <button type="button" class="tl-link" data-link={l.key} title={`${l.title}\n${l.url ?? where}`} onClick={() => void openLink(store, l)}>
                <span class="lk-ic"><Icon name={teamIcon(l)} size={14} /></span>
                <span class="tl-tx"><span class="tl-t" dir="auto">{l.title}</span>{where !== l.title && <span class="tl-to" dir="ltr">{where}</span>}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {(note || writes) && (
        <div class="tl-foot">
          {writes && <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => edit()}>Edit links</Button>}
          {note && <span class="tl-note" role="status">{note}</span>}
          {failed && <Button size="sm" kind="ghost" onClick={() => void team.retry()}>Try again</Button>}
        </div>
      )}
    </div>
  );
}
