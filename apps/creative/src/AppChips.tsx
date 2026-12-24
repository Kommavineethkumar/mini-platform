// The apps a session led to (appsMade.ts): a quiet chip with the app's name under the card it was made from, and beside the Board's and
// the follow-up's for the whole session (LedTo.tsx). Builder is asked when the session opens and each time the person comes back,
// which is also how one just made shows up; never on a timer.
import { createContext } from "preact";
import { useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, MenuItem } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { aboutApp, appsHere, appsOf, askMade, keptMade, madeWrites, openMade, ORIGIN_APPS, type HeardApp, type MadeApp } from "./appsMade";
import { offered, taskPlace } from "./cardTasks";
import { ListChip } from "./OnTasks";
import type { UsePlans } from "./PlanChips";

const APP_ICON = "puzzle";
/** Coming back is heard more than once (the view, the window): one look is enough. */
const AGAIN_MS = 1000;

export interface CardApps { of: ReadonlyMap<string, readonly MadeApp[]>; open(a: MadeApp): void }
const Apps = createContext<CardApps | null>(null);
export const AppsProvider = Apps.Provider;

/** The apps a card was made into, beside its task. Nothing on a card that was not. */
export function CardAppChips({ id }: { id: string }) {
  const b = useContext(Apps), all = b?.of.get(id);
  if (!b || !all) return null;
  return <>{all.map((a) => (a.opens ? (
    <button key={a.project} type="button" class="card-task card-app" title={aboutApp(a)} aria-label={`Made into the app ${a.name}. ${aboutApp(a)}`} onClick={() => b.open(a)}>
      <Icon name={APP_ICON} size={12} /><span class="ell">{a.name}</span>
    </button>
  ) : (
    <span key={a.project} class="card-task card-app" title={aboutApp(a)}>
      <Icon name={APP_ICON} size={12} /><span class="ell"><span class="sr-only">Made into the app </span>{a.name}<span class="sr-only">. {aboutApp(a)}</span></span>
    </span>
  )))}</>;
}

export const appRows = (apps: readonly MadeApp[], open: (a: MadeApp) => void, pick: (run: () => void) => () => void) =>
  apps.map((a) => <MenuItem key={a.project} icon={APP_ICON} sub={a.opens === "builder" ? "In Builder" : a.opens ? "In your Mini" : aboutApp(a)} disabled={!a.opens} onClick={pick(() => open(a))}>{a.name}</MenuItem>);

/** The apps made from the whole session; `up`: their list opens above it, for the recap's foot. */
export function SessionAppsChip({ apps, open, up = false }: { apps: readonly MadeApp[]; open: (a: MadeApp) => void; up?: boolean }) {
  const [a] = apps;
  if (!a) return null;
  const words = `App ${a.name}`;
  if (apps.length > 1) return <ListChip class="made-app" icon={APP_ICON} title="Apps made from this session" words={`${apps.length} apps`} up={up} rows={(pick) => appRows(apps, open, pick)} />;
  if (a.opens) return <Button class="on-tasks made-app" kind="ghost" size="sm" icon={APP_ICON} title={aboutApp(a)} label={`${words}. ${aboutApp(a)}`} onClick={() => open(a)}><span class="on-tasks-words">{words}</span></Button>;
  return <span class="on-tasks made-app plain" title={aboutApp(a)}><Icon name={APP_ICON} size={14} /><span class="on-tasks-words">{words}</span><span class="sr-only">. {aboutApp(a)}</span></span>;
}

/** The apps the open session led to: from the whole of it (`apps`), and from its cards (`value`, for `AppsProvider` around the board). */
export function useAppsMade(o: UsePlans): { apps: readonly MadeApp[]; value: CardApps } {
  const { room, session } = o, scope = room?.scope as CollabScope | undefined;
  const place = useMemo(() => (o.ready ? taskPlace(scope) : undefined), [scope?.key, scope?.account, o.ready]);
  const kept = useMemo(() => (o.ready ? keptMade(o.entries) : []), [o.entries, o.ready]);
  const at = place ? JSON.stringify([place.key, session]) : "";
  const [said, setSaid] = useState<{ at: string; apps: HeardApp[] | null } | null>(null);
  const [here, setHere] = useState<ReadonlySet<string> | null>(null);
  const now = useRef({ ...o, place });
  now.current = { ...o, place };

  useEffect(() => {
    if (!at) return;
    let turn = 0, last = 0;
    const look = async () => {
      const { place: where, room: r } = now.current;
      if (!where || Date.now() - last < AGAIN_MS) return;
      last = Date.now();
      const mine = ++turn;
      // An action nobody offers is a failed request in Mini's log, so the list is read first.
      const can = (await offered())?.has(ORIGIN_APPS);
      if (mine !== turn) return;
      const apps = can ? await askMade(where, session).catch(() => undefined) : null;
      // An answer that did not come says nothing: what was read before stays.
      if (mine !== turn || apps === undefined) return;
      setSaid({ at, apps });
      const { room: still, readonly, me } = now.current;
      // Only where others are, and only by someone who can write there now; else the next look does it.
      if (!apps || !r || r !== still || readonly || !where.context || r.status !== "live") return;
      for (const w of madeWrites(apps, (id) => r.get(id), me, Date.now())) void r.update(w.id, w.value, { ifSeq: w.ifSeq }).catch(() => { /* the next look will */ });
    };
    let off = () => {};
    const back = () => { void look(); };
    try { off = mini.onActive((active) => { if (active) back(); }); } catch { back(); /* a host that does not say */ }
    window.addEventListener("focus", back);
    return () => { turn++; off(); window.removeEventListener("focus", back); };
  }, [at]);

  // Which apps this person has is asked once, and only when there is a published one that is not in their own Builder.
  const heard = said?.at === at ? said.apps : null;
  const others = !!at && kept.some((k) => k.app && (k.by.id !== o.me.id || (heard && !heard.some((h) => h.project === k.project))));
  useEffect(() => {
    if (!others) return;
    let live = true;
    void appsHere().then((ids) => { if (live) setHere(ids); });
    return () => { live = false; };
  }, [others, at]);

  // The same list as before while nothing in it changed, so a vote draws no chip again.
  const seen = useRef<{ key: string; apps: readonly MadeApp[] }>({ key: "[]", apps: [] });
  const list = kept.length || heard ? appsOf(kept, heard, here, o.me.id, (card) => room?.get(card)?.value.t === "card") : [];
  const key = JSON.stringify(list);
  if (key !== seen.current.key) seen.current = { key, apps: list };
  const apps = seen.current.apps;
  return useMemo(() => {
    const of = new Map<string, MadeApp[]>();
    for (const a of apps) if (a.card) of.set(a.card, [...(of.get(a.card) ?? []), a]);
    const open = (a: MadeApp) => {
      const { place: where, room: r } = now.current;
      if (where) void openMade(where, a).then((why) => { if (why && now.current.room === r) now.current.failed(why); });
    };
    return { apps: apps.filter((a) => !a.card), value: { of, open } };
  }, [apps]);
}
