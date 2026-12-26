// People in the launcher, as the palette uses them: asks Board who is in the workspace in front once an opening, Keep in touch and
// People (the person's own contacts) for a typed name a moment after typing stops, and what you have together with someone when their row is selected or was asked for.
// Only read-only actions, and the Portal's list of your own conversations, which the shell reads already. Everything is kept in
// memory while the launcher is open, and dropped when it closes, the workspace changes or Mini locks.
import { signal } from "@preact/signals";
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { ActionInfo, Context } from "@mini/types";
import { api } from "../../api/client";
import type { CrossHit } from "../../state/crossSearch";
import { PORTAL_APP } from "../../state/inboxLogic";
import { lettingGo } from "../../state/letGo";
import { CARD_NAMES, CARD_REACH, EVENTS_LIST, KEPT_GET, KEPT_SEARCH, PEOPLE_LIST, TASKS_LIST, contactsOf, keptHas, keptPeople, nameMatch, openTasks, readPerson, sharedEvents, teamPeople, threadWith, whoIsMeant, withContacts, withKept, type Contact, type FoundPerson, type Together, type Want } from "../../state/people";
import { aboutOf, abouts, openTeam } from "../../state/aboutStore";
import { peopleHere } from "../../state/peopleHere";
import { placeOf } from "../../state/peopleHereLogic";
import { addDays, dateOrder } from "../../state/quickAdd";
import type { PaletteItem } from "../../state/rank";
import { dateValue } from "../../state/snoozePick";
import { appById, contexts } from "../../state/store";
import { PEOPLE_PREFIX, runPeopleCommand } from "../peopleCommands";
import type { RowAction } from "../picker/Actions";
import { teamKnown } from "../../state/teamFindLive";
import { mayRun } from "../../state/teamWrites";
import { holdFloating } from "./floating";
import type { PaletteGroup } from "./bar";
import { helperItem, helperOf, placeHelpers, useHelpers, type HelperRow } from "./helpers";
import { CONTACTS_APP, KEPT_APP, canList, personItem, personOf, personVerbs, placePeople, taskFor, type PeopleHave, type PersonRow, type PersonVerb } from "./people";

const about = (id: string): { does?: string } | null => aboutOf(id) ?? null;

const AFTER_MS = 180, REST_MS = 120, WAIT_MS = 2500;
/** How far ahead shared events are looked for. Schedule answers for at most 31 days. */
const AHEAD_DAYS = 30;

/** What was read about each person, by workspace and person. A person being read has no entry yet. */
const known = signal<ReadonlyMap<string, Together>>(new Map());
const asking = new Set<string>();
let opening = 0;
function forgetPeople(): void { opening++; asking.clear(); if (known.peek().size) known.value = new Map(); }

/** An app's answer to one of its read-only actions, or null: not installed, refused, failed or too slow. */
async function read(actions: readonly ActionInfo[], id: string, input: Record<string, unknown>, context: Context | undefined, invoke = api.invoke): Promise<unknown> {
  if (!canList(actions, id)) return null;
  return soon(invoke({ action: id, input, ...(context ? { context } : {}) }).then((r) => (r.status === "ok" ? r.output ?? null : null)));
}
async function soon<T>(p: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), WAIT_MS); });
  try { return await Promise.race([p, late]); } catch { return null; } finally { clearTimeout(timer); }
}

/** With the tasks of the one person asked for in the list, their own row is about them again, and says so when there are none. */
const rowFor = (p: FoundPerson, want: Want, listed: boolean, t: Together | null): PersonRow =>
  (want !== "tasks" || !listed ? { person: p, want } : { person: t?.tasks && !t.tasks.hits.length ? { ...p, state: "No open tasks on this board" } : p, want: "person" });
const portalHere = (): boolean => appById.value.get(PORTAL_APP)?.enabled === true;
const meIn = (context: Context | undefined): string => contexts.value?.accounts.find((a) => a.id === context?.account)?.user.id ?? "";

async function askTogether(p: FoundPerson, actions: readonly ActionInfo[], context: Context | undefined, me: string): Promise<Together> {
  if (p.from === "kept") { const got = await read(actions, KEPT_GET, { id: p.id, talks: 1 }, context); return got ? keptHas(got) : {}; }
  // What a contact's card holds came with the name.
  if (p.from === "card") return {};
  const ws = context?.workspace ?? "", now = Date.now(), person = `user:${p.id}`;
  const app = (id: string) => actions.find((a) => a.id === id)?.appId ?? "";
  const [tasks, events, threads] = await Promise.all([
    read(actions, TASKS_LIST, { assignee: person, limit: 100 }, context),
    read(actions, EVENTS_LIST, { person: p.id, from: dateValue(now), to: dateValue(addDays(now, AHEAD_DAYS)), limit: 40 }, context),
    context?.account && context.org && me && portalHere() ? soon(api.portal<unknown>(context.account, "GET", `orgs/${encodeURIComponent(context.org)}/conversations?kind=dm`)) : null,
  ]);
  let shared: CrossHit[] | undefined;
  try { shared = events ? sharedEvents(events, app(EVENTS_LIST), ws, now) : undefined; } catch { /* Schedule could not read them */ }
  return { ...(tasks ? { tasks: openTasks(tasks, app(TASKS_LIST), ws) } : {}), ...(shared ? { events: shared } : {}), ...(threads ? { thread: threadWith(threads, me, p.id, p.name) } : {}) };
}

export interface PeopleOptions {
  /** Off while Mini is locked, or when only one place or one kind of thing is looked in. */
  on: boolean;
  standalone: boolean;
  q: string;
  actions: readonly ActionInfo[];
  context?: Context;
  /** Which opening of the launcher this is: a floating one shown again starts afresh. */
  session: number;
  /** Rows are about to come in, so the selected one can be followed. */
  before: () => void;
}
export interface PeopleDeps {
  close: () => void;
  /** Open a view with its params, through the main window from the floating launcher. */
  open: (appId: string, params: Record<string, unknown>) => void;
  fill: (text: string) => void;
  join: (h: CrossHit) => void;
  said: (text: string) => void;
  notice: (text: string) => void;
  /** Open an address, here a new email, as a link does. */
  link: (url: string) => void;
}

const isPerson = (it: PaletteItem | undefined): boolean => !!personOf(it) || !!helperOf(it);
const APP_OF = { portal: PORTAL_APP, kept: KEPT_APP, contacts: CONTACTS_APP } as const;
let order: ReturnType<typeof dateOrder> | null = null;

export function usePeople({ on, standalone, q, actions, context, session, before }: PeopleOptions) {
  const ws = context?.workspace ?? "", team = !!context?.account && !!context.org, me = meIn(context);
  const ask = useMemo(() => (on ? readPerson(q) : null), [on, q]);
  const [board, setBoard] = useState<{ ws: string; out: unknown } | null>(null);
  const [kept, setKept] = useState<{ ws: string; name: string; list: FoundPerson[] }>({ ws, name: "", list: [] });

  const [cards, setCards] = useState<{ name: string; list: Contact[] }>({ name: "", list: [] });
  useEffect(() => { setBoard(null); setKept({ ws, name: "", list: [] }); setCards({ name: "", list: [] }); forgetPeople(); return forgetPeople; }, [ws, session, on]);
  // Who is in the workspace: once, at the first words. A personal workspace has nobody else in it, so nothing is asked there.
  const wanted = team && !!ask && canList(actions);
  useEffect(() => {
    if (!wanted || board?.ws === ws) return;
    let live = true;
    void read(actions, PEOPLE_LIST, {}, context).then((out) => { if (live) { before(); setBoard({ ws, out }); } });
    return () => { live = false; };
  }, [wanted, ws, board, actions]);
  // The floating launcher does not hear who is here, so it does not say that anyone is away.
  const here = on && team && !standalone ? peopleHere.value : null;
  const mates = useMemo(() => (team ? teamPeople(board?.ws === ws ? board.out : null, here?.map((p) => ({ id: p.id, name: p.name, place: placeOf(p), ...(p.item ? { item: p.item.title } : {}) })) ?? null, me) : []), [team, board, here, me, ws]);

  // Keep in touch and People are told the addresses of the teammates the words name, which are on screen already, and say who has
  // one, so that a teammate is one row with their card and with themself in Keep in touch.
  const theirMail = useMemo(() => (ask ? mates.flatMap((p) => (p.email && nameMatch(ask.name, p) ? [p.email] : [])).slice(0, 20).join("\n") : ""), [ask, mates]);
  const name = ask && ask.want !== "tasks" && ask.want !== "assign" && canList(actions, KEPT_SEARCH) ? ask.name : "";
  useEffect(() => {
    if (!name) return;
    let live = true;
    const asked = lettingGo(api.invoke);
    const t = setTimeout(() => {
      void read(actions, KEPT_SEARCH, { query: name, limit: 20, ...(theirMail ? { emails: theirMail.split("\n") } : {}) }, context, asked.invoke).then((out) => { if (live) { before(); setKept({ ws, name, list: keptPeople(out) }); } });
    }, AFTER_MS);
    return () => { live = false; clearTimeout(t); asked.stop(); };
  }, [name, theirMail, ws, actions]);

  // Contacts are the same in every workspace, but what was read of them goes with the rest, so they are asked again.
  const called = ask && ask.want !== "tasks" && ask.want !== "assign" && canList(actions, CARD_NAMES) ? ask.name : "";
  useEffect(() => {
    if (!called) return;
    let live = true;
    const asked = lettingGo(api.invoke);
    const t = setTimeout(() => {
      void read(actions, CARD_NAMES, { query: called, ...(theirMail ? { emails: theirMail.split("\n") } : {}) }, context, asked.invoke).then((out) => { if (live) { before(); setCards({ name: called, list: contactsOf(out) }); } });
    }, AFTER_MS);
    return () => { live = false; clearTimeout(t); asked.stop(); };
  }, [called, theirMail, ws, actions]);
  const list = useMemo(() => withContacts(withKept(mates, kept.ws === ws && name ? kept.list : []), called ? cards.list : []), [mates, kept, ws, name, called, cards]);
  const meant = useMemo(() => whoIsMeant(ask, list), [ask, list]);
  const tasks = useMemo(() => { order ??= dateOrder(); return taskFor(meant, actions, Date.now(), order); }, [meant, actions]);

  const keyOf = (p: FoundPerson): string => `${ws}\n${p.key}`;
  /** A teammate who is in Keep in touch too, as that app has them: what it holds is asked, and kept, apart. */
  const inKept = (p: FoundPerson): FoundPerson | null => (p.from === "team" && p.kept ? { key: `kept:${p.kept}`, id: p.kept, from: "kept", name: p.name, here: false, state: "" } : null);
  const look = (p: FoundPerson): void => {
    const too = inKept(p);
    if (too) look(too);
    const key = keyOf(p), mine = opening;
    if (known.peek().has(key) || asking.has(key)) return;
    asking.add(key);
    void askTogether(p, actions, context, me).then((t) => {
      if (mine !== opening) return;
      asking.delete(key);
      before();
      known.value = new Map(known.peek()).set(key, t);
    });
  };
  // "tasks for Sam" and "call Sam" are answered by what is read, so the one they name is read at once.
  const only = meant && meant.people.length === 1 && (meant.ask.want === "tasks" || meant.ask.want === "call" || meant.ask.want === "email") ? meant.people[0]?.p : undefined;
  useEffect(() => { if (only) look(only); }, [only?.key, only?.kept, actions]);

  const all = known.value;
  const togetherWith = (p: FoundPerson): Together | null => { const t = all.get(keyOf(p)), too = inKept(p), k = too && all.get(keyOf(too)); return t ? { ...k, ...t } : null; };
  const portal = on && team && portalHere() && mayRun({ id: "platform.team.message.send.v1" });
  const have = (): PeopleHave => ({ actions, portal, standalone, now: Date.now(), did: (id) => !!teamKnown.peek()?.did.has(id), about });
  const items = useMemo(() => (meant && !tasks.length ? meant.people.flatMap(({ p }) => personItem(rowFor(p, meant.ask.want, !!only, togetherWith(p)), togetherWith(p), have()) ?? []) : []), [meant, tasks, all, actions, portal, abouts.value]);
  const theirs = only && meant?.ask.want === "tasks" ? togetherWith(only)?.tasks ?? null : null;
  // By what they can help with, unless the words ask for something of a person already.
  const helpers = useHelpers({ on: on && team && portalHere() && (!ask || ask.want === "person") && !tasks.length, q, account: context?.account, org: context?.org, me, session, before });
  const place = useCallback((groups: PaletteGroup[], keep = 0) => placeHelpers(placePeople(groups, meant, items, theirs, q, keep, standalone ? undefined : about), helpers, q, keep, new Set(items.flatMap((i) => { const p = personOf(i)?.person; return p?.from === "team" ? [p.id] : []; }))), [meant, items, theirs, q, abouts.value, helpers]);
  /** Their profile first, then a message to them. */
  const helperVerbs = ({ helper: h }: HelperRow): PersonVerb[] => [
    { id: "profile", title: "Open their profile", icon: "user", short: "open their profile", does: { do: "open", app: "portal", params: { section: "people", person: h.id } } },
    ...(portal ? [{ id: "message", title: `Message ${h.name.split(" ")[0]}`, icon: "chat", short: "message them", does: { do: "open", app: "portal", params: { section: "messages", to: h.name } } } satisfies PersonVerb] : []),
  ];

  const verbs = (it: PaletteItem | undefined): PersonVerb[] => { const r = personOf(it), h = helperOf(it); if (h) return helperVerbs(h); return r ? personVerbs(r, togetherWith(r.person), have()) : []; };
  const act = (v: PersonVerb, d: PeopleDeps): void => {
    const x = v.does;
    switch (x.do) {
      case "open": d.close(); d.open(APP_OF[x.app], x.params); return;
      case "fill": d.fill(x.text); return;
      case "join": d.join(x.hit); return;
      case "goto": case "follow": if (!runPeopleCommand(`${PEOPLE_PREFIX}${x.do === "goto" ? "go" : "follow"}:${x.id}`)) d.notice("They have left, or closed what they had open."); return;
      case "about": d.close(); openTeam({ who: x.id }); return;
      case "copy": void holdFloating(navigator.clipboard.writeText(x.text).then(() => d.said(x.said), () => d.notice("Mini could not copy that."))); d.close(); return;
      case "reach": void read(actions, CARD_REACH, { id: x.id, what: x.field }, context).then(async (out) => {
        const text = (out as { value?: unknown } | null)?.value;
        if (typeof text !== "string" || !text) { d.notice("People did not give it. Open their card there."); return; }
        if (x.write) { d.close(); d.link(`mailto:${encodeURIComponent(text).replace(/%40/g, "@")}`); return; }
        try { await navigator.clipboard.writeText(text); d.close(); d.said(x.field === "phone" ? "Copied the phone number." : "Copied the email."); } catch { d.notice("Mini could not copy that."); }
      }); return;
      case "contact": void read(actions, KEPT_GET, { id: x.id, contact: true, talks: 1 }, context).then(async (out) => {
        const text = (out as { person?: { contact?: Record<string, unknown> } } | null)?.person?.contact?.[x.field];
        if (typeof text !== "string" || !text) { d.notice("Keep in touch did not give it. Open them there."); return; }
        try { await navigator.clipboard.writeText(text); d.close(); d.said(x.field === "phone" ? "Copied the phone number." : "Copied the email."); } catch { d.notice("Mini could not copy that."); }
      });
    }
  };
  return {
    /** Rows for a task typed for someone: they stand with, and in place of, the launcher's other things to add. */
    tasks, items: helpers.length ? [...items, ...helpers.map(helperItem)] : items, place, verbs, act, look, togetherWith,
    /** Return on one of these rows. False when it is another kind of row. */
    run(it: PaletteItem, d: PeopleDeps): boolean {
      if (!isPerson(it)) return false;
      const v = verbs(it)[0];
      if (v) act(v, d);
      return true;
    },
    verb: (it: PaletteItem | undefined): string | null => (isPerson(it) ? verbs(it)[0]?.short ?? "do nothing" : null),
    /** The Actions menu of one of these rows; null for any other. */
    menu: (it: PaletteItem, d: PeopleDeps): RowAction[] | null => (isPerson(it) ? verbs(it).map((v) => ({ id: v.id, title: v.title, icon: v.icon, run: () => act(v, d) })) : null),
  };
}
export type People = ReturnType<typeof usePeople>;
export { REST_MS as PERSON_REST_MS };
