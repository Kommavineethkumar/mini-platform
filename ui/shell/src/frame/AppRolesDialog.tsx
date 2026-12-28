// Who can do what in an app made in Builder whose records are shared (docs/design/builder-team-data.md, "Who can do what"): one choice
// for everybody, and one for each person who needs another. A choice holds from the press on, for the app, its data and Mini's agent:
// the Portal checks every read and change (crates/mini-portal/src/service/collab_roles.rs).
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Dialog, Empty, ErrorNote, Field, Listbox, Skeleton, Waiting } from "@mini/kit";
import type { TeamLevel } from "@mini/sdk/team-roles";
import { SaidWhenSettled } from "../pages/common/said";
import { LEVEL, LEVELS_FOR_ALL, LEVELS_FOR_ONE, LEVELS_TO_LOOK, maySay, mineSays, personRows, roleDone, type AppRoles, type PersonRow } from "../state/appRoles";
import { closeWhoCanDo, readApp, rolesSheet, sayRole, type RolesSheet } from "../state/appRolesStore";
import { connection, toast } from "../state/store";
import { namesOf, type Lists } from "../state/whoCanSee";
import { accessTurn, readLists } from "../state/whoCanSeeStore";
import "./whoCanSee.css";
import "./appRoles.css";

export function AppRolesDialog() {
  const it = rolesSheet.value;
  return it ? <AppRolesFor key={`${it.scope.key} ${it.appId} ${it.key}`} it={it} /> : null;
}

/** Looking for a person is offered once the list is longer than a glance, and this many are shown at once. */
const LONG = 7, SHOWN = 40, PICK_W = 210, MENU_W = 300;
const SAME = "same";
type Pick = TeamLevel | typeof SAME;
const option = (l: TeamLevel) => ({ value: l, ...LEVEL[l] });

function AppRolesFor({ it }: { it: RolesSheet }) {
  const { scope, name } = it, names = namesOf(scope), me = scope.self ?? null, offline = connection.value !== "online";
  const [got, setGot] = useState<{ lists: Lists; app: AppRoles } | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [saving, setSaving] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [q, setQ] = useState("");
  const live = useRef(true), busy = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // The list shows what the Portal holds: it is read again after every change, and when somebody comes back to this window.
  useEffect(() => {
    let last = true;
    Promise.all([readLists(scope), readApp(it)]).then(([lists, app]) => { if (last) { setGot({ lists, app }); setFailed(false); } }, () => { if (last) setFailed(true); });
    return () => { last = false; };
  }, [turn, accessTurn.value]);
  useEffect(() => { const again = () => setTurn((n) => n + 1); addEventListener("focus", again); return () => removeEventListener("focus", again); }, []);

  const again = async () => { try { const app = await readApp(it); if (live.current) setGot((g) => g && { ...g, app }); return app; } catch { return null; } };
  /** `person` null: everybody. `can` null: the person goes with everybody. Undo says what was said before, over what this wrote. */
  const say = async (app: AppRoles, can: TeamLevel | null, person: PersonRow | null) => {
    if (busy.current) return;
    busy.current = true; setSaving(person?.id ?? SAME); setError(null);
    const was = person ? (person.own ?? null) : (app.roles?.all ?? "edit"), who = person && { id: person.id, name: person.name };
    const why = await sayRole(it, app, can, who), now = await again();
    busy.current = false;
    if (live.current) { setSaving(null); setError(why); } else if (why) toast(why, { icon: "warn" });
    if (why) return;
    const level = can ?? now?.roles?.all ?? "edit", words = (l: TeamLevel) => roleDone(name, names.workspace, person?.looks && l !== "none" ? "view" : l, who);
    toast(words(level), { action: "Undo", undo: true, onAction: () => void (async () => {
      const before = await readApp(it).catch(() => null), no = before ? await sayRole(it, before, was, who) : "Mini could not reach your team's Portal. Try again.";
      toast(no ?? words(was ?? before?.roles?.all ?? "edit"), no ? { icon: "warn" } : {});
      await again();
    })() });
  };

  const rows = got ? personRows(got.lists, names, me, got.app) : [], may = !!got && maySay(got.app) && !!me;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), found = rows.filter((p) => { const t = `${p.name} ${p.how}`.toLowerCase(); return words.every((w) => t.includes(w)); });
  const all = got?.app.roles?.all ?? "edit", keeper = got?.app.keeper;
  const old = got && got.app.can === null, shut = got?.app.can === "none";
  return (
    <Dialog class="who-can-do" title={`Who can do what in ${name}`} sub={`This is about the records this app shares in ${names.workspace}. What people keep for themselves stays theirs.`} width={560} onClose={closeWhoCanDo} footer={<Button onClick={closeWhoCanDo}>Done</Button>}>
      {failed && !got ? (
        <Empty icon="warn" title="Mini could not read who can do what" sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
      ) : !got ? (
        <Waiting class="who-sees-wait" role="status" aria-label="Reading who can do what"><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
      ) : old ? (
        <Empty icon="users" title="Everyone who can change things here can change every record" sub="To choose who can do what, your team's Portal has to be updated. Whoever runs it can do that." />
      ) : shut ? (
        <Empty icon="lock" title="These records are not shared with you" sub={keeper?.name ? `${keeper.name} looks after this app, and can change that.` : "Whoever looks after this app can change that."} />
      ) : <>
        {!may && <p class="who-sees-sum">{mineSays(got.app.can ?? "view")}</p>}
        {!may && <p class="who-sees-note">{keeper?.name ? `${keeper.name} looks after this app. They` : "Whoever looks after this app"} and the people who run {names.workspace} can change this.</p>}
        {may && !got.app.shared && <p class="who-sees-note">These records are not shared yet. What you choose here holds once they are.</p>}
        <div class="who-do-all">
          <span class="who-sees-text"><span>Everyone in {names.workspace}</span><small>Unless something else is chosen for a person below</small></span>
          {may ? <Listbox<TeamLevel> ariaLabel={`What everyone in ${names.workspace} can do`} value={all} options={LEVELS_FOR_ALL.map(option)} onChange={(l) => void say(got.app, l, null)} width={PICK_W} menuWidth={MENU_W} disabled={!!saving || offline} /> : <span class="who-do-says">{LEVEL[all].label}</span>}
        </div>
        {error && <ErrorNote error={error} />}
        {may && offline && <p class="who-sees-note">You are offline. You can change this when you are connected.</p>}
        {rows.length > LONG && <Field ariaLabel="Find a person" placeholder="Find a person" icon="search" value={q} onInput={setQ} />}
        <ul class="who-sees" aria-label="People">{found.slice(0, SHOWN).map((p) => (
          <li key={p.id} aria-busy={saving === p.id || undefined}>
            <Avatar name={p.name} size={28} />
            <span class="who-sees-text"><span>{p.name}{p.id === me?.id && <small> (you)</small>}</span><small>{p.fixed ?? p.how}</small></span>
            {may && !p.fixed
              ? <Listbox<Pick> ariaLabel={`What ${p.name} can do`} value={p.looks ? p.can : p.own ?? SAME} width={PICK_W} menuWidth={MENU_W} disabled={!!saving || offline}
                  options={p.looks ? LEVELS_TO_LOOK.map(option) : [{ value: SAME, label: "Same as everyone", sub: LEVEL[all].label }, ...LEVELS_FOR_ONE.map(option)]}
                  onChange={(l) => void say(got.app, l === SAME || (p.looks && l === (all === "none" ? "none" : "view")) ? null : l, p)} />
              : <span class="who-do-says">{LEVEL[p.can].label}</span>}
          </li>
        ))}</ul>
        <SaidWhenSettled text={!q.trim() ? "" : found.length ? `${found.length} found` : `Nobody here is called “${q.trim()}”.`} />
        {!found.length && <p class="who-sees-note">Nobody here is called “{q.trim()}”.</p>}
        {found.length > SHOWN && <p class="who-sees-note">And {found.length - SHOWN} more. Type a name to find somebody.</p>}
        {rows.some((p) => p.looks) && may && <p class="who-sees-note">Guests and viewers of {names.workspace} never change anything here, whatever you choose for everyone.</p>}
      </>}
    </Dialog>
  );
}
