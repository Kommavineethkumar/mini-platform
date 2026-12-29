// Who can do what in an app made in Builder whose records are shared (docs/design/builder-team-data.md, "Who can do what"): one choice
// for everybody, and one for each person who needs another. A choice holds from the press on, for the app, its data and Mini's agent:
// the Portal checks every read and change (crates/mini-portal/src/service/collab_roles.rs).
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Dialog, Empty, ErrorNote, Field, Listbox, Skeleton, Waiting } from "@mini/kit";
import type { TeamLevel } from "@mini/sdk/team-roles";
import { SaidWhenSettled } from "../pages/common/said";
import { LEVEL, LEVELS_FOR_ALL, LEVELS_FOR_ONE, LEVELS_TO_LOOK, forProject, maySay, mineSays, outOfReach, personRows, roleDone, type AppRoles, type ForProject, type PersonRow } from "../state/appRoles";
import { closeWhoCanDo, namesGo, readApp, readProject, rolesSheet, sayLevels, sayRole, type RolesSheet } from "../state/appRolesStore";
import { openHand, type Left } from "../state/handWorkStore";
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
/** Names in a sentence: "Asha, Ben and 3 others". */
const andOf = (all: readonly string[]): string => { const few = all.length > 4 ? [...all.slice(0, 3), `${all.length - 3} others`] : all; return few.length < 2 ? few.join("") : `${few.slice(0, -1).join(", ")} and ${few[few.length - 1]}`; };
type Pick = TeamLevel | typeof SAME;
const option = (l: TeamLevel) => ({ value: l, ...LEVEL[l] });

function AppRolesFor({ it }: { it: RolesSheet }) {
  const { scope, name, project } = it, names = namesOf(scope), me = scope.self ?? null, offline = connection.value !== "online";
  const [got, setGot] = useState<{ lists: Lists; app: AppRoles; inside: ReadonlyMap<string, string> | null } | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [saving, setSaving] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [q, setQ] = useState(""), [left, setLeft] = useState<readonly Left[]>([]);
  const live = useRef(true), busy = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // The list shows what the Portal holds: it is read again after every change, and when somebody comes back to this window.
  useEffect(() => {
    let last = true;
    Promise.all([readLists(scope), readApp(it), readProject(it)]).then(([lists, app, inside]) => { if (last) { setGot({ lists, app, inside }); setFailed(false); } }, () => { if (last) setFailed(true); });
    return () => { last = false; };
  }, [turn, accessTurn.value]);
  useEffect(() => { const again = () => setTurn((n) => n + 1); addEventListener("focus", again); return () => removeEventListener("focus", again); }, []);

  // Who left with records still theirs. It is one more thing to do here, so the window does not wait for it.
  const manages = got?.app.can === "manage" && got.app.shared;
  useEffect(() => {
    if (!manages || !scope.self) return;
    void import("../state/handWorkDo").then((m) => m.readLeftIn(scope, it.appId)).then((l) => { if (live.current) setLeft(l); }, () => { /* the rest of the window is not about it */ });
  }, [manages]);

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
    namesGo(it, app, now);
    const level = can ?? now?.roles?.all ?? "edit", words = (l: TeamLevel) => roleDone(name, names.workspace, person?.looks && l !== "none" ? "view" : l, who);
    toast(words(level), { action: "Undo", undo: true, onAction: () => void (async () => {
      const before = await readApp(it).catch(() => null), no = before ? await sayRole(it, before, was, who) : "Mini could not reach your team's Portal. Try again.";
      toast(no ?? words(was ?? before?.roles?.all ?? "edit"), no ? { icon: "warn" } : {});
      await again();
    })() });
  };

  const keepTo = async (app: AppRoles, f: ForProject) => {
    if (busy.current || !project) return;
    busy.current = true; setSaving(SAME); setError(null);
    const was = app.roles?.all ?? "edit", why = await sayLevels(it, app, f.all, f.people), now = await again();
    busy.current = false;
    if (live.current) { setSaving(null); setError(why); } else if (why) toast(why, { icon: "warn" });
    if (why) return;
    namesGo(it, app, now);
    toast(f.without.length ? `${andOf(f.without)} can see the records in ${name} now` : `Only the people of ${project.name} ${app.shared ? `can see the records in ${name} now` : `will see the records in ${name}`}`, { action: "Undo", undo: true, onAction: () => void (async () => {
      const before = await readApp(it).catch(() => null), no = before ? await sayLevels(it, before, was, f.people.map((p) => ({ ...p, can: p.was }))) : "Mini could not reach your team's Portal. Try again.";
      toast(no ?? "It is as it was before", no ? { icon: "warn" } : {});
      await again();
    })() });
  };

  const rows = got ? personRows(got.lists, names, me, got.app) : [], may = !!got && maySay(got.app) && !!me;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), found = rows.filter((p) => { const t = `${p.name} ${p.how}`.toLowerCase(); return words.every((w) => t.includes(w)); });
  const all = got?.app.roles?.all ?? "edit", keeper = got?.app.keeper;
  const kept = may && got?.inside ? forProject(rows, got.inside, all) : null, leftHere = left.reduce((n, g) => n + g.n, 0);
  const beyond = got?.inside ? outOfReach(rows, got.inside) : [];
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
        {kept && project && <div class="who-do-project">
          <span class="who-sees-text"><span>{kept.without.length ? `${andOf(kept.without)} ${kept.without.length === 1 ? "is" : "are"} in ${project.name} and cannot see it` : `Only for ${project.name}?`}</span>
            <small>{kept.without.length ? "Nothing is chosen for them yet" : `${andOf(kept.names)}. Whoever joins ${project.name} later is let in here`}</small></span>
          <Button onClick={() => void keepTo(got.app, kept)} disabled={!!saving || offline}>{kept.without.length ? "Let them see it" : `Only ${project.name}`}</Button>
        </div>}
        {project && beyond.length > 0 && <p class="who-sees-note">{`${andOf(beyond)} ${beyond.length === 1 ? "is" : "are"} in ${project.name} but not in ${names.workspace}, so these records are not shown to them.`}</p>}
        {!!left.length && <div class="who-do-project">
          <span class="who-sees-text"><span>{andOf(left.map((g) => g.name || "Someone"))} left, and {leftHere === 1 ? "1 record here is" : `${leftHere} records here are`} still theirs</span>
            <small>You choose who takes {leftHere === 1 ? "it" : "them"} on</small></span>
          <Button onClick={() => { closeWhoCanDo(); openHand(scope, left[0].id); }} disabled={!!saving || offline}>Give to a teammate…</Button>
        </div>}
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
