import { useEffect, useState } from "preact/hooks";
import type { CollabScope } from "@mini/types";
import { namesOf, whoSees } from "../state/whoCanSee";
import { readLists } from "../state/whoCanSeeStore";
import { readReach } from "../state/appRolesStore";

const NOBODY: ReadonlySet<string> = new Set();
const listed = new Intl.ListFormat("en");

/** The people here who may only look, by user id, for a form that asks teammates for something they would have to write. Read once when
 *  `on`; until then, and when it can not be read, nobody: the form asks as it always did. */
export function useWhoLooks(scope: CollabScope, on = true): ReadonlySet<string> {
  const [ids, setIds] = useState(NOBODY);
  useEffect(() => {
    if (!on) return;
    let up = true;
    setIds(NOBODY);
    readLists(scope).then((l) => { if (up) setIds(new Set(whoSees(l, namesOf(scope), scope.self ?? null, true).people.filter((p) => p.reach === "look").map((p) => p.id))); }, () => { /* said without it */ });
    return () => { up = false; };
  }, [scope.key, on]);
  return ids;
}

const ALL: { looks: ReadonlySet<string>; blind: ReadonlySet<string> } = { looks: NOBODY, blind: NOBODY };
/** The same for one record of an app: whoever may only look at that app's shared records too, and whoever does not see them at all. */
export function useWhoReaches({ scope, appId }: { scope: CollabScope; appId: string }): typeof ALL {
  const looks = useWhoLooks(scope), [app, setApp] = useState(ALL);
  useEffect(() => {
    let up = true;
    setApp(ALL);
    readReach(scope, appId).then((r) => { if (up && r) setApp(r); }, () => { /* said without it */ });
    return () => { up = false; };
  }, [scope.key, appId]);
  return app === ALL ? { looks, blind: NOBODY } : { looks: new Set([...looks, ...app.looks]), blind: app.blind };
}

/** Whether somebody of the place does not see a record of an app. Its discussion is everybody's there, and says so then. */
export function useSomeBlind({ scope, appId }: { scope: CollabScope; appId: string }): boolean {
  const [some, setSome] = useState(false);
  useEffect(() => {
    let up = true;
    setSome(false);
    readReach(scope, appId).then((r) => { if (up) setSome(!!r?.blind.size); }, () => { /* said without it */ });
    return () => { up = false; };
  }, [scope.key, appId]);
  return some;
}

/** "Vic can only look here, so they cannot answer." Empty when everybody chosen can do what is asked. */
export function onlyLookWords(people: readonly { id: string; name: string }[], looks: ReadonlySet<string>, cannot: string): string {
  const who = people.filter((p) => looks.has(p.id)).map((p) => p.name);
  return who.length ? `${listed.format(who)} can only look here, so they cannot ${cannot}.` : "";
}
