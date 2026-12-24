// "Kept by teams" in Library › Shared: everything on a team shelf or in an open discussion, over the workspaces and projects this
// person can see, under the name of each. Home shows what is recent; this is the whole of it, from the same reads (TeamItems.tsx).
// Nothing is read before this view is chosen, and nothing here writes.
import { useState } from "preact/hooks";
import { Button, Section } from "@mini/kit";
import { placeId } from "../itemDiscussions";
import { EmptyState, LoadingRows, SearchBox } from "../kitx";
import { useSession } from "../session";
import { TEAM_PLACES, findRows, foundChips, itemText, placesOf } from "../teamItems";
import { bare } from "../util";
import { AppChips, ItemRows, NotChecked, rowOf, useTeamItems, withYou } from "./TeamItems";

export function KeptByTeams() {
  const s = useSession();
  return <KeptList key={JSON.stringify([s.account, s.me.user.id, s.org.id])} />;
}

function KeptList() {
  const s = useSession(), me = bare(s.me.user.id);
  const places = placesOf(s.org.workspaces), asked = places.slice(0, TEAM_PLACES);
  const { reads, failed, loading, again } = useTeamItems(asked, asked.length > 0);
  const [q, setQ] = useState("");
  const [pick, setPick] = useState("");
  if (asked.length > 0 && !reads) return <LoadingRows rows={4} />;
  const all = (reads ?? []).flatMap(({ at, read }) => read.items.map((i) => { const row = rowOf(i, read); return { row, app: i.app, name: row.app, at: at.name }; }));
  const found = findRows(all, q, (r) => `${itemText(r.row.item)} ${r.name} ${r.at}`);
  const chips = foundChips(all, found, pick), chip = chips.find((c) => c.apps[0] === pick);
  const shown = (chip ? found.filter((r) => chip.apps.includes(r.app)) : found).map((r) => r.row);
  const groups = (reads ?? []).map(({ at }) => { const id = placeId(at.place); return { id, name: at.name, rows: shown.filter((r) => placeId(r.item.place) === id) }; }).filter((g) => g.rows.length > 0);
  return <>
    {(all.length > 1 || q !== "") && <search class="portal-toolbar"><SearchBox value={q} onInput={setQ} placeholder="Find by title, note, app or place" page /></search>}
    <AppChips chips={chips} total={found.length} pick={pick} onPick={setPick} />
    {groups.map((g) => (
      <Section key={g.id} title={g.name} sub={withYou(g.rows, me) || undefined}><ItemRows rows={g.rows} label={`Kept or discussed in ${g.name}`} /></Section>
    ))}
    {groups.length === 0 && (all.length > 0
      ? <EmptyState icon="filter" title="Nothing matches" sub="Try another word, or look at every app." action={<Button onClick={() => { setQ(""); setPick(""); }}>Show everything</Button>} />
      : !failed && <EmptyState icon="pin" title="Nothing kept yet" sub="Keep a board, note or file for the team from its own menu and it shows up here." />)}
    {places.length > asked.length && <p class="muted pt-team-note">These are from the first {asked.length} of your {places.length} workspaces and projects.</p>}
    {failed && <NotChecked words="Some workspaces and projects could not be checked." checking={loading} onRetry={() => void again()} />}
  </>;
}
