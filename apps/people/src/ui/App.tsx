// People: the list on one side, one thing at a time on the other (a person, adding, an import, two cards that may be one, or
// the days that come next). In a narrow pane they take turns. What is where, and every write, is decided here.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useBrought, windowOpen } from "@mini/bring/brought";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { startWithOf } from "@mini/sdk/startWith";
import { Button, Chip, ChipGroup, EmptyPanel, ErrorNote, Field, Icon, IconButton, Kbd, MenuItem, MenuSep, openedFrom, Popover, Skeleton, type StackToast, ToastStack } from "@mini/kit";
import { call, explain } from "../client";
import { anyoneThere, readEveryone } from "../keepintouch-client";
import { coming, passed } from "../core/days";
import { readContactsFile } from "../core/file";
import { readWorkbook } from "@mini/bring/sheet";
import { findPeople, whyFound } from "../core/find";
import { byGroupName, inGroup } from "../core/groups";
import { fits, type Lack, lacks, lacksOf, type Only } from "../core/lacks";
import { byPerson, type Connection, connectionsOf } from "../core/links";
import { companiesOf, companyKey, lastNameOf, type Order } from "../core/order";
import { overNewer } from "../core/newer";
import { planImport, samePairs } from "../core/same";
import { writeVcard } from "../core/vcard";
import type { Change, Contact, Draft, Filled, FileRead, ImportPlan, Link, Mine, SavedGroup } from "../types";
import { AddSomeone, CardCode, ImportLook, PersonPage, SamePeople, GroupPage, SeveralPeople } from "../later";
import { type Adding, hasTyped, NOTHING_TYPED } from "./AddSomeone";
import { useAgentRow } from "./AgentRow";
import { ComingUp, COMING_DAYS, PASSED_DAYS, SoonSaid } from "./ComingUp";
import { copyText } from "@mini/kit/src/copyText";
import { TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { saveFile } from "./device";
import { saysPicture } from "./drawPhoto";
import { isoDay } from "./days";
import { partFrom, settleInto } from "./flight";
import { focusBox } from "./First";
import { covered, typing } from "./focus";
import { keepLeftAt, type LeftAt, readLeftAt } from "./leftAt";
import { OrderRows, orderSaid } from "./OrderRows";
import { type ListHandle, PeopleList } from "./PeopleList";
import type { Form } from "./PersonFields";
import { changePhoto, fileWithPhotos, pictureOf, showPhoto } from "./photos";
import { RecentChanges } from "./RecentChanges";
import { leftSaid, OnlyChip, OnlyEmpty, ToComplete } from "./ToComplete";
import { useWhileShown } from "./useWhileShown";
import { type CopyKind, copiedSaid, formWithTag, oneEach, taggedSaid } from "./several";
import { GroupEmpty, type GroupForm, GroupLine, NEW_GROUP } from "./SavedGroups";
import { type ListRead, PASTED } from "../core/list";
import { useArrivals } from "./useArrivals";
import { usePicks } from "./usePicks";
import { groupPeople, knownTags, peopleSaid, sameSaid, shownName, tagsInSight, tagsOf, whySaid } from "./words";

/** Under this the list and the page take turns. */
const NARROW = 620;
/** Days ahead that earn a row at the top of the list. */
const SOON = 14;

type Place =
  | { at: "none" } | { at: "coming" } | { at: "add" } | { at: "same" } | { at: "complete" }
  | { at: "person"; id: string }
  /** A saved group being made or changed. */
  | { at: "group"; form: GroupForm; key: number; unsaved?: true }
  /** `there`: they come from Keep in touch, which holds this many. `list`: from a pasted text, which `kept` lets go of. */
  | { at: "import"; fileName: string; read: FileRead; plan: ImportPlan; there?: number; list?: { count: number; kept: () => void } };

const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
/** On Linux the window hears of a dropped file and is not given it: a list of addresses that reads as empty. A link's can be read. */
const mayBeUngiven = (e: DragEvent) => { const types = [...(e.dataTransfer?.types ?? [])]; return !types.includes("Files") && types.includes("text/uri-list") && !types.includes("text/plain"); };
/** Only pictures are held. A window that does not say what is held before it is dropped answers no. */
const holdsPicture = (e: DragEvent) => { const held = [...(e.dataTransfer?.items ?? [])]; return held.length > 0 && held.every((i) => i.type.startsWith("image/")); };

/** A table in a spreadsheet is read like a CSV file with the same rows. */
async function readChosen(f: File): Promise<FileRead> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  const book = /\.xlsx$/i.test(f.name) ? await readWorkbook(bytes).catch(() => null) : null;
  return readContactsFile(book ? new TextEncoder().encode(book.text) : bytes, f.name);
}

export function App() {
  const [people, setPeople] = useState<Contact[] | null>(null);
  const [links, setLinks] = useState<Link[] | null>(null);
  const [apart, setApart] = useState<string[]>([]);
  /** The person's own card, whose code is open, and whether they were asked which card is theirs. */
  const [me, setMe] = useState<Mine | null>(null);
  const [showing, setShowing] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [place, setPlace] = useState<Place>({ at: "none" });
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const [allTags, setAllTags] = useState(false);
  /** The order the list stands in, and what else it is narrowed to: cards without a birthday, everyone from one company. */
  const [sorting, setSorting] = useState<Order>("first");
  const [only, setOnly] = useState<Only | null>(null);
  /** The saved groups, and the one the list shows. */
  const [saved, setSaved] = useState<SavedGroup[]>([]);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [adding, setAdding] = useState<Adding>(NOTHING_TYPED);
  const [ready, setReady] = useState(false);
  const [forms, setForms] = useState<Readonly<Record<string, Form>>>({});
  /** The card being added, and the cards being edited: back after Mini closed on them. */
  const kept = useKeptForm(mini, "people", "", { adding, forms }, (v) => { setAdding(v.adding); setForms(v.forms); });
  const [toasts, setToasts] = useState<(StackToast & { change?: string })[]>([]);
  const [menu, setMenu] = useState<{ x: number; y: number; order?: true } | null>(null);
  const [changesOpen, setChangesOpen] = useState(false);
  const [dropping, setDropping] = useState<false | "file" | "picture">(false);
  const [today, setToday] = useState(() => isoDay(new Date()));
  const [narrow, setNarrow] = useState(() => mini.view?.slot === "sidebar-panel" || (window.innerWidth || 1000) < NARROW);
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const list = useRef<ListHandle>(null);
  const left = useRef<LeftAt>({ person: null, top: 0 });
  const names = useMemo(() => new Map((people ?? []).map((c) => [c.id, shownName(c)])), [people]);
  const linked = useMemo(() => byPerson(links ?? []), [links]);
  const connected = (id: string): Connection[] => connectionsOf(id, linked.get(id) ?? [], (other) => names.get(other));
  const now = useRef({ people: people ?? [], me, place, today, connected });
  now.current = { people: people ?? [], me, place, today, connected };

  // ---- reading
  /** Read beside the contacts, which are shown without waiting for it. The last reading that was asked for counts. */
  const reading = useRef(0);
  const loadLinks = useCallback(async () => {
    const mine = ++reading.current;
    try { const { links: all } = await call("people.links.v1", undefined); if (mine === reading.current) setLinks(all); } catch { /* The page says nothing about connections until they can be read. */ }
  }, []);
  const readingGroups = useRef(0);
  const loadGroups = useCallback(async () => {
    const mine = ++readingGroups.current;
    try { const { groups: all } = await call("people.groups.v1", undefined); if (mine === readingGroups.current) setSaved(byGroupName(all)); } catch { /* The list does without them until they can be read. */ }
  }, []);
  const load = useCallback(async () => {
    void loadLinks(); void loadGroups();
    try {
      const [all, no, own] = await Promise.all([call("people.list.v1", undefined), call("people.notsame.list.v1", undefined), call("people.me.v1", undefined)]);
      now.current.me = own.me;
      setPeople(all.people); setApart(no.pairs); setMe(own.me); setFailed(null);
      return all.people;
    } catch (e) { setFailed(explain(e)); return null; }
  }, []);
  const params = useRef<Record<string, unknown> | undefined>(undefined);
  const follow = (p: unknown) => {
    const { person, add, card } = (p ?? {}) as { person?: unknown; add?: unknown; card?: unknown };
    if (add === true) open({ at: "add" });
    // The first step is on the page already while nobody is here; with people there is nothing to start.
    else if (startWithOf(p) === "first") { if (!now.current.people.length && now.current.place.at !== "import") focusBox(root.current); }
    else if (card === true) {
      const own = now.current.people.find((c) => c.id === now.current.me?.id);
      if (own) setShowing(own.id); else { setAsking(true); setPlace({ at: "none" }); }
    }
    else if (typeof person === "string" && person) {
      if (now.current.people.some((c) => c.id === person)) openPerson(person);
      else say("That person is not in People any more.", { kind: "warn" });
    }
  };
  const acts = useRef({ follow, arrive: (_intent: unknown, _data: unknown) => {} });
  useEffect(() => {
    let live = true, soon = 0;
    params.current = mini.view?.params as Record<string, unknown> | undefined;
    void Promise.all([load(), readLeftAt()]).then(([all, at]) => {
      if (!live) return;
      left.current = at;
      setSorting(at.order ?? "first");
      setReady(true);
      if (!all) return;
      now.current.people = all;
      if (at.person && all.some((c) => c.id === at.person)) setPlace({ at: "person", id: at.person });
      acts.current.follow(params.current);
    });
    const offs = [
      mini.on("command", ({ name, args }) => { if (name === "view.params") acts.current.follow(args); }),
      mini.on("intent", (i) => acts.current.arrive(i.intent, i.data)),
      mini.on("visibility", (v) => { if (v) { setToday(isoDay(new Date())); void load(); } }),
      // A change made in another view of People.
      mini.on("storage.changed", () => { window.clearTimeout(soon); soon = window.setTimeout(() => { void load(); }, 300); }),
    ];
    const day = () => setToday(isoDay(new Date()));
    window.addEventListener("focus", day);
    // Midnight comes while People stays open and in sight too. A look each minute also holds after the computer slept.
    const minute = window.setInterval(day, 60_000);
    return () => { live = false; window.clearTimeout(soon); window.clearInterval(minute); window.removeEventListener("focus", day); for (const off of offs) off(); };
  }, []);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => { const w = el.clientWidth; if (w) setNarrow(mini.view?.slot === "sidebar-panel" || w < NARROW); };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [people === null, ready]);

  // ---- what the person sees
  const all = people ?? [];
  const tags = useMemo(() => tagsOf(all), [people]);
  const tagNow = tag && tags.some((t) => t.tag === tag) ? tag : null;
  const wanted = query.trim();
  /** Names without a card, by whose page they are on: typing one finds that person. */
  const onlyNames = useMemo(() => {
    const out = new Map<string, string>();
    for (const { of, name } of links ?? []) if (name) out.set(of, out.has(of) ? `${out.get(of)}\n${name}` : name);
    return out;
  }, [links]);
  const companies = useMemo(() => companiesOf(all), [people]);
  const onlyNow = only && (only.kind === "lacks" || companies.has(only.key)) ? only : null;
  const groupNow = groupId ? saved.find((g) => g.id === groupId) : undefined;
  /** Everyone in it, worked out from the cards as they are now. */
  const members = useMemo(() => (groupNow ? inGroup(all, groupNow, today) : []), [people, groupNow, today]);
  /** All of them, whatever is searched for or tagged: "3 left" stays true. */
  const onlyCount = useMemo(() => (onlyNow ? all.reduce((n, c) => n + Number(fits(c, onlyNow)), 0) : 0), [people, onlyNow]);
  const found = useMemo(() => {
    const some = groupNow ? members : tagNow || onlyNow ? all.filter((c) => (!tagNow || c.tags.includes(tagNow)) && (!onlyNow || fits(c, onlyNow))) : all;
    return wanted ? findPeople(some, wanted, onlyNames) : some;
  }, [people, tagNow, onlyNow, groupNow, members, wanted, onlyNames]);
  const foundBy = (c: Contact) => { const why = whyFound(c, wanted, onlyNames.get(c.id)); return why ? whySaid(why) : ""; };
  const grouped = (some: Contact[]) => groupPeople(some, sorting, { today, companies });
  const groups = useMemo(() => (wanted ? (found.length ? [{ key: "found", label: "", people: found }] : []) : grouped(found)), [found, wanted, sorting, today]);
  const pairs = useMemo(() => samePairs(all, apart), [people, apart]);
  const mine = me ? all.find((c) => c.id === me.id) : undefined;
  // Mini closed while someone was being added: the page is there again. What People was opened for goes first.
  useEffect(() => { if (kept.back && ready && hasTyped(adding) && !Object.keys(params.current ?? {}).length) setPlace({ at: "add" }); }, [kept.back, ready]);
  const soon = useMemo(() => coming(all, today, COMING_DAYS), [people, today]);
  const near = useMemo(() => soon.filter((c) => c.inDays <= SOON), [soon]);
  const past = useMemo(() => passed(all, today, PASSED_DAYS), [people, today]);
  const openId = place.at === "person" ? place.id : null;
  const contact = openId ? all.find((c) => c.id === openId) : undefined;
  const order = useMemo(() => groups.flatMap((g) => g.people.map((c) => c.id)), [groups]);
  const picks = usePicks(all, order, openId);
  const going = useRef({ only: onlyNow, order, narrow });
  going.current = { only: onlyNow, order, narrow };

  const shown = showing ? all.find((c) => c.id === showing) : undefined;

  // ---- moving about
  const cameFrom = useRef<ReturnType<typeof openedFrom> | null>(null);
  const open = (to: Place) => {
    picks.end();
    setShowing(null);
    if (now.current.place.at === "none" || now.current.place.at === "person") cameFrom.current = openedFrom();
    setPlace(to);
  };
  const openPerson = (id: string) => {
    picks.end();
    left.current = { ...left.current, person: id };
    keepLeftAt(left.current);
    setPlace({ at: "person", id });
  };
  /** Back to the person who was open before, or to the list. Focus goes where the person came from. */
  const close = (toList?: boolean) => {
    // The look of a pasted list was one step on from the box, which still has the text.
    if (place.at === "import" && place.list && !toList) { setPlace({ at: "add" }); return; }
    const was = place.at, id = left.current.person;
    const stay = !toList && was !== "person" && !narrow && id && now.current.people.some((c) => c.id === id);
    setPlace(stay ? { at: "person", id } : { at: "none" });
    if (!stay && was === "person") { left.current = { ...left.current, person: null }; keepLeftAt(left.current); }
    requestAnimationFrame(() => {
      const from = was === "person" ? null : cameFrom.current?.(root.current);
      cameFrom.current = null;
      if (from) from.focus();
      else if (now.current.people.length) list.current?.focus(id ?? undefined);
      else root.current?.querySelector<HTMLElement>("button")?.focus();
    });
  };
  // ---- what the list shows
  const chooseOrder = (next: Order) => {
    setMenu(null); setSorting(next);
    const { order: _was, ...at } = left.current;
    left.current = { ...at, top: 0, ...(next === "first" ? {} : { order: next }) };
    keepLeftAt(left.current);
  };
  const showOnly = (next: Only) => { setQuery(""); setTag(null); setGroupId(null); setOnly(next); };
  /** One thing at a time: a tag and a group take each other's place. */
  const showTag = (next: string | null) => { setGroupId(null); setTag(next); };
  const showGroup = (id: string | null) => { setTag(null); setOnly(null); setGroupId(id); };
  /** Beside the list the first of them opens, so that going through them starts at once. */
  const pickLack = (what: Lack) => {
    const first = grouped(all.filter((c) => lacks(c, what)))[0]?.people[0]?.id;
    showOnly({ kind: "lacks", what });
    if (first && !narrow) openPerson(first); else setPlace({ at: "none" });
    requestAnimationFrame(() => list.current?.focus(first));
  };
  const showCompany = (c: Contact) => {
    showOnly({ kind: "company", key: companyKey(c.company) });
    if (narrow) { setPlace({ at: "none" }); requestAnimationFrame(() => list.current?.focus(c.id)); }
  };
  const endOnly = () => { setOnly(null); requestAnimationFrame(() => list.current?.focus(openId ?? undefined)); };
  /** After a card was completed: the next one that still misses the same, or the end of them in the list. `was`: before the save. */
  const goOn = (saved: Contact, was: typeof going.current): string => {
    const { only: missing, order: ids } = was, at = ids.indexOf(saved.id), { place: here, people: some } = now.current;
    if (missing?.kind !== "lacks" || at < 0 || lacks(saved, missing.what) || here.at !== "person" || here.id !== saved.id) return "";
    const waits = new Set(some.filter((c) => c.id !== saved.id && lacks(c, missing.what)).map((c) => c.id)), rest = [...ids.slice(at + 1), ...ids.slice(0, at)].filter((id) => waits.has(id));
    if (rest[0]) { openPerson(rest[0]); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".pp-main [data-edit] button")?.focus()); }
    else if (was.narrow) setPlace({ at: "none" });
    // In one column the list, which says it, is out of sight.
    return was.narrow && rest.length ? leftSaid(missing.what, waits.size) : "";
  };
  // In one column the page takes the list's place: focus goes to the way back, unless the page takes it (Add).
  const single = narrow && place.at !== "none" && !picks.on;
  useEffect(() => { if (single && !root.current?.querySelector(".pp-main")?.contains(document.activeElement)) root.current?.querySelector<HTMLElement>(".pp-main .pp-back button")?.focus(); }, [single, openId]);

  // ---- toasts
  const seq = useRef(0);
  const say = (text: string, o: { change?: Change; sub?: string; icon?: string; kind?: StackToast["kind"]; actions?: StackToast["actions"] } = {}) => {
    const id = ++seq.current, change = o.change?.id;
    setToasts((t) => [...t.slice(-3), { id, text, kind: o.kind ?? "neutral", icon: o.icon ?? (o.kind === "warn" || o.kind === "danger" ? "warn" : "check"), duration: 8000, ...(o.sub ? { sub: o.sub } : {}), ...(change ? { change } : {}),
      ...(o.change ? { actions: [{ label: "Undo", run: () => undo(o.change as Change) }] } : o.actions ? { actions: o.actions.map((a) => (a.label === "Undo" ? { ...a, run: () => { setToasts((now) => now.filter((x) => x.id !== id)); return a.run(); } } : a)) } : {}) }]);
    return id;
  };
  const agentRow = useAgentRow(() => setMenu(null), say);
  const planOf = (read: FileRead): ImportPlan => planImport(read.drafts, now.current.people, (id) => now.current.connected(id).map((c) => c.name));
  /** The box to type someone in is on screen: on its own page, or as the first page while nobody is here. */
  const onBox = place.at === "add" || (place.at === "none" && !asking && people?.length === 0);
  const sent = useArrivals({
    ready: ready && people !== null, onAdd: onBox && !picks.on && !showing, held: place.at === "import" && place.plan.add.length + place.plan.fill.length > 0, adding, setAdding, today,
    openList: (list, kept) => lookOver(list, kept), openAdd: () => open({ at: "add" }), openFile: (fileName, read) => open({ at: "import", fileName, read, plan: planOf(read) }),
    warn: (text) => say(text, { kind: "warn" }), startedOver: (undone) => say("Started over with the new text", { actions: [{ label: "Undo", run: undone }] }),
  });
  acts.current = { follow, arrive: sent.arrive };
  const lookOver = ({ read, count }: ListRead, kept: () => void) => open({ at: "import", fileName: PASTED, read, plan: planOf(read), list: { count, kept } });
  const undo = async (change: Change) => {
    try {
      const r = await call("people.undo.v1", { change: change.id });
      setToasts((t) => t.filter((x) => x.change !== change.id));
      const after = await load();
      if (after && now.current.place.at === "person" && !after.some((c) => c.id === (now.current.place as { id: string }).id)) setPlace({ at: "none" });
      say(r.kept ? `${r.undone ? "Taken back, but" : "Nothing was taken back:"} ${r.kept === 1 ? "1 card was" : `${r.kept} cards were`} edited since and ${r.kept === 1 ? "stays as it is" : "stay as they are"}` : "Taken back");
    } catch (e) { say(explain(e), { kind: "danger" }); }
  };
  /** Mod+Z: the newest change whose toast is still up. */
  const undoLast = () => { void [...toasts].reverse().find((x) => x.change)?.actions?.[0]?.run(); };

  // ---- writing
  const put = (c: Contact) => {
    const into = (list: Contact[]) => (list.some((x) => x.id === c.id) ? list.map((x) => (x.id === c.id ? c : x)) : [...list, c]);
    now.current.people = into(now.current.people);
    setPeople((was) => into(was ?? []));
  };
  /** Saves go one after the other, so that the second of two quick ones starts from the card that the first one made. */
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  /** The cards written from here: which `updatedAt` came after which. A card that only went on here did not change "somewhere else". */
  const ours = useRef(new Map<string, number>());
  const wrote = (was: Contact | undefined, c: Contact) => { if (was && was.updatedAt !== c.updatedAt) ours.current.set(`${c.id} ${c.updatedAt}`, was.updatedAt); };
  const onlyHere = (from: Contact, c: Contact): boolean => { for (let at: number | undefined = c.updatedAt; at !== undefined; at = ours.current.get(`${c.id} ${at}`)) if (at === from.updatedAt) return true; return false; };
  /** `from`: the card that `next` was made of. When there is a newer one by now, only what was changed is put on it. */
  const saveContact = (next: Draft & { id: string }, said: string, from: Contact, anyway?: boolean, o: { photo?: string; sub?: string } = {}) => {
    const run = async () => {
      const newest = ((anyway && await load()) || now.current.people).find((c) => c.id === next.id) ?? from;
      const over = newest.updatedAt !== from.updatedAt && (anyway || onlyHere(from, newest));
      const before = going.current;
      const r = await call("people.save.v1", { contact: over ? { ...overNewer(from, next, newest), id: next.id } : next, was: over ? newest.updatedAt : from.updatedAt, ...(o.photo ? { photo: o.photo } : {}) });
      wrote(newest, r.contact);
      showPhoto(r.contact.photo, o.photo);
      put(r.contact);
      return { r, before };
    };
    const done = saving.current.then(run);
    saving.current = done.catch(() => {});
    return done.then(({ r, before }) => {
      const sub = o.sub ?? goOn(r.contact, before);
      say(said, { change: r.change, ...(sub ? { sub } : {}) });
    });
  };
  const add = async (draft: Draft, card: HTMLElement | null) => {
    const parting = partFrom(card);
    const { contact: c, change } = await call("people.save.v1", { contact: { ...draft, tags: knownTags(draft.tags, tags.map((t) => t.tag)) }, ...(adding.photo ? { photo: adding.photo } : {}) });
    showPhoto(c.photo, adding.photo);
    setAdding(NOTHING_TYPED);
    setQuery(""); setTag(null); setOnly(null); setGroupId(null);
    put(c);
    left.current = { ...left.current, person: c.id };
    keepLeftAt(left.current);
    // Wide: the page opens and the list shows where the card went. One column: the list, with the new row in sight.
    setPlace(narrow ? { at: "none" } : { at: "person", id: c.id });
    say(`${shownName(c)} is in People`, { change });
    requestAnimationFrame(() => { void list.current?.show(c.id).then((row) => { settleInto(row, parting); if (now.current.place.at !== "add") row?.focus({ preventScroll: true }); }); });
  };
  const fill = async (next: Contact) => {
    const { createdAt: _c, updatedAt: _u, ...card } = next;
    const { photo } = adding, from = now.current.people.find((c) => c.id === next.id) ?? next;
    await saveContact(card, `Added to ${shownName(next)}`, from, false, photo ? (next.photo ? { sub: "They have a photo already, and it stays." } : { photo }) : {});
    setAdding(NOTHING_TYPED);
    openPerson(next.id);
  };
  const remove = async (c: Contact) => {
    try {
      const { change } = await call("people.remove.v1", { ids: [c.id] });
      const order = groups.flatMap((g) => g.people), at = order.findIndex((x) => x.id === c.id), beside = order[at + 1] ?? order[at - 1];
      setPeople((was) => (was ?? []).filter((x) => x.id !== c.id));
      left.current = { ...left.current, person: null };
      keepLeftAt(left.current);
      setPlace({ at: "none" });
      say(`Removed ${shownName(c)}`, { change });
      requestAnimationFrame(() => { if (beside) void list.current?.show(beside.id).then((row) => row?.focus({ preventScroll: true })); });
    } catch (e) { say(explain(e), { kind: "danger" }); }
  };

  const setPhoto = async (c: Contact, files: File[] | null) => {
    try { const r = await changePhoto(c.id, files); wrote(c, r.contact); put(r.contact); if (r.change) say(r.change.label, { change: r.change }); } catch (e) { say(explain(e), { kind: "danger" }); }
  };

  /** A picture for whoever is being added: made small now, and kept with the card. The last one chosen counts, and none that comes after the box started over. */
  const [drawing, setDrawing] = useState(0);
  const chosen = useRef(0), box = useRef(0);
  box.current = sent.box;
  const addPhoto = async (files: File[]) => {
    const mine = ++chosen.current, at = box.current;
    setDrawing((n) => n + 1);
    try { const photo = await pictureOf(files); if (mine === chosen.current && at === box.current) setAdding((was) => ({ ...was, photo })); }
    catch (e) { say(explain(e), { kind: "danger" }); }
    finally { setDrawing((n) => n - 1); }
  };

  // ---- who belongs together
  const connect = async (of: Contact, who: { to?: string; name?: string }, word: string) => {
    const { change } = await call("people.connect.v1", { of: of.id, ...who, ...(word ? { word } : {}) });
    await loadLinks();
    if (change) say(change.label, { change });
  };
  /** Taking one off, or making a card of a name: `load` reads what is there after. */
  const changeLink = async (run: () => Promise<{ change: Change | null }>, after: () => Promise<unknown>) => {
    try { const { change } = await run(); await after(); if (change) say(change.label, { change }); } catch (e) { say(explain(e), { kind: "danger" }); await loadLinks(); }
  };

  // ---- several people at once
  /** Focus goes back to the row the person was on, unless it is somewhere that stays. */
  const stopPicking = (at = picks.last()) => {
    picks.end();
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      if (list.current) list.current.focus(at ?? undefined); else root.current?.querySelector<HTMLElement>(".pp-search input, button")?.focus();
    });
  };
  const tagSeveral = async (tag: string, adding: boolean) => {
    try {
      const some = picks.picked, r = await call("people.tag.v1", { ids: some.map((c) => c.id), ...(adding ? { add: tag } : { remove: tag }) });
      const after = await load();
      for (const c of some) { const next = after?.find((x) => x.id === c.id); if (next) wrote(c, next); }
      setForms((was) => Object.fromEntries(Object.entries(was).map(([id, f]) => [id, after?.find((c) => c.id === id)?.tags.includes(tag) === adding ? formWithTag(f, tag, adding) : f])));
      say(taggedSaid(tag, adding, r), r.change ? { change: r.change } : {});
    } catch (e) { say(explain(e), { kind: "danger" }); await load(); }
  };
  const removeSeveral = async () => {
    const some = picks.picked, gone = new Set(some.map((c) => c.id));
    try {
      const { change } = await call("people.remove.v1", { ids: [...gone] });
      const first = order.findIndex((id) => gone.has(id)), beside = order.find((id, i) => i > first && !gone.has(id)) ?? [...order].reverse().find((id) => !gone.has(id));
      setPeople((was) => (was ?? []).filter((c) => !gone.has(c.id)));
      if (left.current.person && gone.has(left.current.person)) { left.current = { ...left.current, person: null }; keepLeftAt(left.current); setPlace({ at: "none" }); }
      say(`Removed ${some.length === 1 && some[0] ? shownName(some[0]) : peopleSaid(some.length)}`, { change });
      stopPicking(beside ?? null);
    } catch (e) { say(explain(e), { kind: "danger" }); await load(); }
  };
  const copySeveral = async (kind: CopyKind, some = picks.picked) => {
    const { values, none } = oneEach(some, kind);
    if (await copyText(values.join(", "))) say(copiedSaid(kind, values.length, none));
    else say("Mini could not copy that from here.", { kind: "danger" });
  };

  // ---- saved groups
  const pages = useRef(0);
  const editGroup = (form: GroupForm) => { if (place.at !== "group" || place.form !== form) open({ at: "group", form, key: ++pages.current }); };
  const groupChip = (id?: string) => requestAnimationFrame(() => { const chip = id ? root.current?.querySelector<HTMLElement>(`[data-groups] [id="pp-${id}"]`) : null; if (chip) chip.focus(); else list.current?.focus(); });
  const keepGroup = async (form: GroupForm & { createdAt?: number }) => {
    const { group } = await call("people.groups.save.v1", { group: form });
    readingGroups.current++;
    setSaved((was) => byGroupName([...was.filter((g) => g.id !== group.id), group]));
    return group;
  };
  /** Back in the list, which shows who is in it. */
  const saveGroup = async (form: GroupForm) => {
    const was = saved.find((g) => g.id === form.id), group = await keepGroup(form);
    setQuery(""); showGroup(group.id);
    setPlace(!narrow && left.current.person && all.some((c) => c.id === left.current.person) ? { at: "person", id: left.current.person } : { at: "none" });
    say(`Saved the group “${group.name}”`, was ? { actions: [{ label: "Undo", run: async () => { try { await keepGroup(was); } catch (e) { say(explain(e), { kind: "danger" }); } } }] } : {});
    groupChip(group.id);
  };
  const deleteGroup = async (group: SavedGroup) => {
    try {
      await call("people.groups.remove.v1", { id: group.id });
      readingGroups.current++;
      setSaved((was) => was.filter((g) => g.id !== group.id));
      setGroupId(null);
      if (place.at === "group" && place.form.id === group.id) setPlace({ at: "none" });
      say(`Deleted the group “${group.name}”`, { sub: "The people in it are still here.", actions: [{ label: "Undo", run: async () => { try { await keepGroup(group); showGroup(group.id); groupChip(group.id); } catch (e) { say(explain(e), { kind: "danger" }); } } }] });
      groupChip();
    } catch (e) { say(explain(e), { kind: "danger" }); }
  };

  // ---- the person's own card
  const markMe = async (next: Mine | null, said: string) => {
    const was = mine ? me : null;
    try {
      setMe((await call("people.me.set.v1", { me: next })).me);
      setAsking(false);
      say(said, { actions: [{ label: "Undo", run: () => void markMe(was, was ? "Marked as you" : "No longer marked as you") }] });
      return true;
    } catch (e) { say(explain(e), { kind: "danger" }); return false; }
  };
  /** What was ticked is kept one after the other, so the last one stays. Not in the way: a choice not kept is only made again. */
  const keeping = useRef<Promise<unknown>>(Promise.resolve());
  const keepShown = (id: string, show: string[]) => {
    if (id !== me?.id) return;
    setMe({ id, show });
    keeping.current = keeping.current.then(() => call("people.me.set.v1", { me: { id, show } })).catch(() => {});
  };

  // ---- files
  const readFiles = async (files: File[]) => {
    if (!files.length) return;
    const fileName = files.length === 1 ? (files[0] as File).name : `${files.length} files`;
    let read: FileRead;
    try {
      const each = await Promise.all(files.map(async (f) => readChosen(f)));
      const leftOut: Record<string, number> = {};
      for (const r of each) for (const [k, n] of Object.entries(r.left)) leftOut[k] = (leftOut[k] ?? 0) + n;
      const sum = (k: "empty" | "shortened") => each.reduce((n, r) => n + r[k], 0), drafts = each.flatMap((r) => r.drafts);
      const problem = drafts.length ? undefined : each.find((r) => r.problem)?.problem;
      read = { drafts, empty: sum("empty"), shortened: sum("shortened"), left: leftOut, ...(problem ? { problem } : {}) };
    } catch { read = { drafts: [], empty: 0, left: {}, shortened: 0, problem: "The file could not be opened. Check that it is still where it was, then choose it again." }; }
    open({ at: "import", fileName, read, plan: planOf(read) });
  };
  const importAll = async (fileName: string, more: Draft[], filled: Filled[], kept?: () => void) => {
    const r = await call("people.import.v1", { fileName, add: more.map((d) => ({ ...d, tags: knownTags(d.tags, tags.map((t) => t.tag)) })), fill: filled });
    kept?.();
    await load();
    setPlace({ at: "none" });
    left.current = { ...left.current, person: null };
    say([r.added ? `Added ${peopleSaid(r.added)}` : "", r.filled ? `${r.added ? "updated" : "Updated"} ${peopleSaid(r.filled)}` : ""].filter(Boolean).join(" and "), { change: r.change });
    requestAnimationFrame(() => list.current?.focus());
  };
  /** Everyone in Keep in touch, looked over like a file. Read on this press, and nothing is kept before the button there. */
  const { found: inTouch } = useWhileShown("", anyoneThere);
  const bringing = useRef(false);
  const bringIn = async () => {
    if (bringing.current) return;
    bringing.current = true;
    const wait = say("Reading Keep in touch…", { icon: "clock" });
    try {
      const { read, total } = await readEveryone();
      if (read.drafts.length) open({ at: "import", fileName: "Keep in touch", read, plan: planImport(read.drafts, now.current.people), there: total });
      else say("There is nobody in Keep in touch yet.", { kind: "warn" });
    } catch (e) { if ((e as { name?: unknown }).name !== "AbortError") say(explain(e), { kind: "danger" }); }
    finally { bringing.current = false; setToasts((t) => t.filter((x) => x.id !== wait)); }
  };
  /** `bare`: only what is on these cards, for one that holds what the person ticked. */
  const saveAs = async (some: Contact[], name: string, bare?: true) => {
    const related = bare ? undefined : (c: Contact) => connected(c.id);
    let parts: BlobPart[], missed = 0;
    if (!related || !some.some((c) => c.photo)) parts = [writeVcard(some, false, related)];
    else {
      const wait = some.length > 1 ? say("Getting the photos…", { icon: "clock" }) : 0;
      try { ({ parts, missed } = await fileWithPhotos(some, related)); } catch (e) { say(`The file was not saved. ${explain(e)}`, { kind: "danger" }); return; } finally { setToasts((t) => t.filter((x) => x.id !== wait)); }
    }
    if (!saveFile(name, parts, "text/vcard;charset=utf-8")) say("The file could not be saved from here.", { kind: "danger" });
    // Nothing else says so: the file goes where this computer keeps what it saves.
    else if (!missed) say("Saved as a file", { sub: name });
    else say(`${missed === 1 ? "1 photo" : `${missed} photos`} could not be read and ${missed === 1 ? "is" : "are"} not in the file.`, { kind: "warn" });
  };
  const fileOf = (c: Contact) => `${shownName(c).replace(/[\\/:*?"<>|]+/g, " ").trim() || "contact"}.vcf`;
  const saveOne = (c: Contact) => saveAs([c], fileOf(c));
  const choose = () => file.current?.click();
  useBrought((take) => onBroughtFiles(mini, take), (given) => {
    if (!people) return false;
    if (windowOpen()) return "Finish what is open in People first.";
    void readFiles(given.map((f) => f.file));
    return undefined;
  });

  // Files dropped anywhere on the app. Leaving is counted, since every element on the way says it too.
  const over = useRef(0);
  /** Whose page a picture goes to: it is open, and in sight. */
  const photoOn = contact && !forms[contact.id] && !picks.on && !showing ? contact : undefined;
  const takesPicture = !!photoOn || (onBox && !picks.on && !showing);
  const drag = {
    onDragEnter: (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); over.current++; setDropping(takesPicture && holdsPicture(e) ? "picture" : "file"); } },
    onDragOver: (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; } else if (mayBeUngiven(e)) e.preventDefault(); },
    onDragLeave: (e: DragEvent) => { if (hasFiles(e) && --over.current <= 0) { over.current = 0; setDropping(false); } },
    onDrop: (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); over.current = 0; setDropping(false); const files = [...(e.dataTransfer?.files ?? [])]; if (takesPicture && files.length && files.every(saysPicture)) void (photoOn ? setPhoto(photoOn, files) : addPhoto(files)); else void readFiles(files); } else if (mayBeUngiven(e) && !e.dataTransfer?.getData("text/uri-list")) { e.preventDefault(); say("Linux doesn't hand People a dropped file.", { ...(takesPicture ? { sub: "For a picture, press the photo." } : {}), kind: "warn", actions: [{ label: "Choose contacts file", run: choose }] }); } },
  };

  // ---- keys
  const keys = useRef((_e: KeyboardEvent) => {});
  keys.current = (e) => {
    if (e.defaultPrevented || e.isComposing || covered()) return;
    const mod = (e.metaKey || e.ctrlKey) && !e.altKey, k = e.key.toLowerCase();
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target);
    if ((plain && k === "/") || (mod && !e.shiftKey && k === "f")) {
      e.preventDefault();
      if (narrow && place.at !== "none") setPlace({ at: "none" });
      requestAnimationFrame(() => { const box = search.current?.querySelector("input"); box?.focus(); box?.select(); });
    } else if ((plain || mod) && !e.shiftKey && k === "n") { e.preventDefault(); if (place.at !== "add") open({ at: "add" }); }
    else if (mod && !e.shiftKey && k === "z" && !typing(e.target)) { e.preventDefault(); undoLast(); }
    else if (e.key === "Escape" && picks.on) { e.preventDefault(); stopPicking(); }
    else if (e.key === "Escape" && place.at !== "none" && (narrow || place.at !== "person")) { e.preventDefault(); close(); }
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keys.current(e); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, []);

  // ---- drawing
  /** A line over the list went with the button in it: the keyboard goes on in the list. */
  const onInList = () => requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) list.current?.focus(); });
  const again = () => {
    setFailed(null);
    // The button goes while they are read: the keyboard goes on in the list, or on the button again when they still cannot be.
    void load().then(() => requestAnimationFrame(() => { if (document.activeElement && document.activeElement !== document.body) return; if (list.current) list.current.focus(); else root.current?.querySelector<HTMLElement>("button")?.focus(); }));
  };
  if (!people || !ready) return (
    <div class="pp mini-root" ref={root} data-narrow={narrow ? "" : undefined}>
      {failed
        ? <div class="pp-center"><EmptyPanel kind="error" title="Your contacts could not be opened" body={failed} action={{ label: "Try again", onClick: again }} /></div>
        : <div class="pp-side"><div class="pp-skel-rows" role="status" aria-label="Opening your contacts">{Array.from({ length: 8 }, (_, i) => <div key={i}><Skeleton width={32} height={32} radius={16} /><span><Skeleton height={11} width={`${64 - (i * 13) % 30}%`} /><Skeleton height={9} width={`${46 - (i * 7) % 20}%`} /></span></div>)}</div></div>}
    </div>
  );

  const back = narrow && place.at !== "none" ? <span class="pp-back"><IconButton icon="left" label="Back to the list" onClick={() => close(true)} /></span>
    : place.at === "add" || place.at === "import" || place.at === "same" || place.at === "complete" || place.at === "group" || (place.at === "coming" && all.length) ? <span class="pp-back"><IconButton icon="x" label="Close" onClick={() => close()} /></span> : undefined;
  /** Nobody is here: the box for the first one is the page, unless a file is looked over or the person's own card was asked for. */
  const first = all.length === 0 && place.at !== "import" && !asking;
  const empty = all.length === 0 && place.at !== "add" && place.at !== "import" && !first;
  const showList = all.length > 0 && !single;
  const showPage = first || (!empty && !(narrow && place.at === "none"));
  // Groups come first: the person made them to press them. Both share the room of one line, and "More" shows the rest of both.
  const inSight = tagsInSight([...saved.map((g) => ({ tag: `${g.name}   ` })), ...tags]);
  const shownGroups = allTags ? saved : saved.slice(0, inSight), shownTags = allTags ? tags : tags.slice(0, Math.max(0, inSight - saved.length));
  if (groupNow && !shownGroups.includes(groupNow)) shownGroups.push(groupNow);
  if (tagNow && !shownTags.some((t) => t.tag === tagNow)) shownTags.push(tags.find((t) => t.tag === tagNow) as (typeof tags)[number]);

  const atCompany = contact ? companies.get(companyKey(contact.company))?.count ?? 0 : 0;
  const hiddenBy = [wanted && "your search", tagNow && "the tag you chose", groupNow && "the group you chose", onlyNow && "what you chose to see"].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " and $1");

  let page: ComponentChildren = null;
  if (place.at === "add" || first) page = <AddSomeone key={sent.box} note={sent.note ?? (hasTyped(adding) && <TypedBack kept={{ ...kept, startOver: () => setAdding(NOTHING_TYPED) }} />)} adding={adding} onAdding={setAdding} people={all} today={today} tags={tags.map((t) => t.tag)} onSave={add} onOpen={openPerson} onFill={fill} back={back}
    onList={(list) => lookOver(list, () => setAdding(({ photo }) => ({ ...NOTHING_TYPED, ...(photo ? { photo } : {}) })))}
    picture={{ over: dropping === "picture", busy: drawing > 0, onFiles: (files) => void addPhoto(files), onRemove: () => setAdding(({ photo: _gone, ...was }) => was) }}
    first={first ? { ways: <><Button kind="ghost" onClick={choose}>Import a contacts file</Button>{inTouch && <Button kind="ghost" onClick={() => void bringIn()}>Import from Keep in touch</Button>}</> } : undefined} />;
  else if (place.at === "import") page = <ImportLook key={place.fileName} fileName={place.fileName} read={place.read} plan={place.plan} there={place.there} list={place.list?.count} back={back} onImport={(a, f) => importAll(place.fileName, a, f, place.list?.kept)} onClose={() => close()} onOther={choose}
    onDone={place.list && (() => { place.list?.kept(); close(true); })} />;
  else if (place.at === "same") page = <SamePeople pairs={pairs} people={all} back={back} onDone={(last) => (last ? openPerson(last) : close())}
    onMerge={async (keep, drop, result) => { const r = await call("people.merge.v1", { keep: keep.id, drop: drop.id, result }); if (left.current.person === drop.id) left.current = { ...left.current, person: keep.id }; await load(); say(`Merged into ${shownName(r.contact)}`, { change: r.change }); }}
    onApart={async (a, b) => {
      const pair = { a: a.id, b: b.id }, names = [...new Set([a, b].map(shownName))];
      await call("people.notsame.v1", pair); await load();
      say(`Kept as two people: ${names.join(" and ")}`, { actions: [{ label: "Undo", run: async () => { try { await call("people.notsame.v1", { ...pair, again: true }); await load(); } catch (e) { say(explain(e), { kind: "danger" }); } } }] });
    }} />;
  else if (place.at === "complete") page = <ToComplete people={all} onPick={pickLack} back={back} />;
  else if (place.at === "group") page = <GroupPage key={place.key} start={place.form} unsaved={place.unsaved} people={all} today={today} companies={companies} groups={saved} back={back} onSave={saveGroup} onClose={() => close()}
    onLeft={(form) => { const id = say("The group was not saved", { kind: "warn", actions: [{ label: "Go on with it", run: () => { setToasts((t) => t.filter((x) => x.id !== id)); open({ at: "group", form, key: ++pages.current, unsaved: true }); } }] }); }} />;
  else if (contact) page = <PersonPage key={contact.id} contact={contact} today={today} tags={tags.map((t) => t.tag)} back={back}
    form={forms[contact.id] ?? null} onForm={(f) => setForms((was) => { const { [contact.id]: _gone, ...rest } = was; return f ? { ...rest, [contact.id]: f } : rest; })}
    onSave={saveContact} onReload={async () => { await load(); }} onRemove={() => void remove(contact)}
    photo={{ over: dropping === "picture", onFiles: (files) => void setPhoto(contact, files), onRemove: () => void setPhoto(contact, null) }}
    onLost={(name, text) => say(`What you wrote about ${name} was not saved`, { kind: "danger", actions: [{ label: "Copy it", run: () => copyText(text) }] })}
    connected={{ people: all, list: links && connected(contact.id), onOpen: openPerson, onConnect: (who, word) => connect(contact, who, word),
      onDisconnect: (c) => void changeLink(() => call("people.disconnect.v1", { link: c.link.id }), loadLinks), onJoin: (c, to) => void changeLink(() => call("people.connect.v1", { of: contact.id, to, ...(c.word ? { word: c.word } : {}) }), loadLinks), onCard: (c) => void changeLink(() => call("people.connect.card.v1", { link: c.link.id }), load) }}
    onSaveFile={() => saveOne(contact)} onSay={say} company={atCompany > 1 ? { count: atCompany, onShow: () => showCompany(contact) } : undefined} mine={contact.id === mine?.id} onShowCode={() => setShowing(contact.id)}
    onMine={() => void (contact.id === mine?.id ? markMe(null, "No longer marked as you") : markMe({ id: contact.id }, "Marked as you. “Show my card” is under More, above the list"))}
    onYes={asking && !mine ? () => void markMe({ id: contact.id }, "Marked as you").then((ok) => { if (ok) setShowing(contact.id); }) : undefined} />;
  else page = <ComingUp list={soon} past={past} personOf={(id) => all.find((c) => c.id === id)} onOpen={openPerson} back={back} />;

  const several = picks.on && <SeveralPeople picks={picks} shown={order.length} hiddenBy={hiddenBy} tags={tags.map((t) => t.tag)} bar={narrow}
    onTag={tagSeveral} onCopy={copySeveral} onRemove={removeSeveral} onClose={() => stopPicking()} onSaveFile={() => { const [one] = picks.picked; if (one) saveAs(picks.picked, picks.picked.length === 1 ? fileOf(one) : `${peopleSaid(picks.picked.length)}.vcf`); }} />;

  return (
    <div class="pp mini-root" ref={root} data-narrow={narrow ? "" : undefined} {...drag}>
      <input ref={file} type="file" hidden multiple accept=".vcf,.vcard,.csv,.xlsx,text/vcard,text/csv" aria-hidden="true" tabIndex={-1} onChange={(e) => { const el = e.currentTarget, files = [...(el.files ?? [])]; el.value = ""; void readFiles(files); }} />
      {empty && (
        <div class="pp-center">
          <EmptyPanel level={1} icon="user" title="Add your own card first" body="Type your name and how to reach you. It stays on this device, and you choose what a code shows."
            action={{ label: "Add yourself", onClick: () => open({ at: "add" }) }} secondary={{ label: "Import a contacts file", onClick: choose }} />
        </div>
      )}
      {showList && (
        <aside class="pp-side" aria-label="Your contacts">
          <div class="pp-head">
            {/* biome-ignore lint/a11y/noStaticElementInteractions: moves from the search box into the list */}
            <div class="pp-search" ref={search} onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); list.current?.focus(); }
              else if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); setQuery(""); }
            }}>
              <Field type="search" value={query} onInput={setQuery} placeholder="Search" ariaLabel="Search people" icon="search" onEnter={() => { const first = found[0]; if (wanted && first) { if (picks.on) picks.toggle(first.id); else openPerson(first.id); } }}
                trailing={query ? <IconButton icon="x" size={14} label="Clear the search" onClick={() => { setQuery(""); search.current?.querySelector("input")?.focus(); }} /> : <span class="pp-search-key" aria-hidden="true"><Kbd>/</Kbd></span>} />
            </div>
            <Button kind={picks.on ? undefined : "primary"} onClick={() => open({ at: "add" })}>{hasTyped(adding) && place.at !== "add" ? "Go on adding" : "Add someone"}</Button>
            <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); }} />
          </div>
          {failed && <div class="pp-note"><ErrorNote error={`${failed} This is how your contacts were a moment ago.`} /><Button size="sm" onClick={() => void load().then(onInList)}>Try again</Button></div>}
          {asking && !mine && <div class="pp-lines"><div class="pp-line pp-line-same"><Icon name="user" size={14} /><span class="pp-line-text" role="status">Pick your own card, or add it.</span><IconButton icon="x" size={14} label="Not now" onClick={() => { setAsking(false); onInList(); }} /></div></div>}
          {onlyNow && <OnlyChip only={onlyNow} company={onlyNow.kind === "company" ? companies.get(onlyNow.key)?.name : undefined} count={onlyCount} onEnd={endOnly} />}
          {!wanted && tags.length + saved.length > 0 && (
            <div class="pp-filter" data-groups={saved.length ? "" : undefined}><ChipGroup label={saved.length ? "Show one group or tag" : "Show one tag"}>
              {shownGroups.map((g) => <Chip key={g.id} id={`pp-${g.id}`} size="sm" icon={groupNow === g ? undefined : "users"} title={`Group: ${g.name}`} pressed={groupNow === g} onClick={() => showGroup(groupNow === g ? null : g.id)}><bdi>{g.name}</bdi></Chip>)}
              {shownTags.map((t) => <Chip key={t.tag} size="sm" pressed={tagNow === t.tag} onClick={() => showTag(tagNow === t.tag ? null : t.tag)}><bdi>{t.tag}</bdi></Chip>)}
              {tags.length + saved.length > inSight && <Chip size="sm" expanded={allTags} onClick={() => setAllTags(!allTags)}>{allTags ? "Fewer" : "More"}</Chip>}
            </ChipGroup></div>
          )}
          {groupNow && <GroupLine key={groupNow.id} group={groupNow} people={members} onCopy={(kind) => void copySeveral(kind, members)} onSaveFile={() => void saveAs(members, `${groupNow.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "group"}.vcf`)}
            onSelect={() => { if (!members.every((c) => picks.has(c.id))) picks.group(members.map((c) => c.id)); requestAnimationFrame(() => list.current?.focus()); }} onEdit={() => editGroup(groupNow)} onDelete={() => void deleteGroup(groupNow)} />}
          {!wanted && !tagNow && !onlyNow && !groupNow && (near.length + past.length > 0 || pairs.length > 0) && (
            <div class="pp-lines">
              {near.length + past.length > 0 && <button type="button" class="pp-line" aria-current={!picks.on && (place.at === "coming" || (place.at === "none" && !narrow)) ? "true" : undefined} onClick={() => open({ at: "coming" })}><Icon name="cal" size={14} /><span class="pp-line-text"><b>{near.length ? "Coming up" : "Just passed"}</b><span class="pp-row-under"><SoonSaid list={near.length ? near : past} /></span></span></button>}
              {pairs.length > 0 && place.at !== "same" && <div class="pp-line pp-line-same"><Icon name="usercopy" size={14} /><span class="pp-line-text">{sameSaid(pairs)}</span><Button size="sm" label={`Look: ${sameSaid(pairs)}`} onClick={() => open({ at: "same" })}>Look</Button></div>}
            </div>
          )}
          {wanted && found.length > 0 && <p class="pp-found" aria-hidden="true">{peopleSaid(found.length)}</p>}
          <span class="sr-only" role="status">{(wanted || tagNow || groupNow) && found.length > 0 ? peopleSaid(found.length) : ""}</span>
          {found.length > 0
            ? <PeopleList groups={groups} openId={openId} onOpen={openPerson} start={left.current.top} handle={list} picks={picks} narrowed={!!(wanted || tagNow || onlyNow || groupNow)} view={`${wanted}|${tagNow ?? ""}|${groupNow?.id ?? ""}|${onlyNow ? JSON.stringify(onlyNow) : ""}|${sorting}`} typedFor={sorting === "last" ? lastNameOf : undefined} underFor={wanted ? foundBy : undefined} onAbove={() => search.current?.querySelector("input")?.focus()} onScroll={(top) => { if (wanted || tagNow || onlyNow || groupNow) return; left.current = { ...left.current, top }; keepLeftAt(left.current); }} />
            : !wanted && groupNow
            ? <GroupEmpty group={groupNow} onEdit={() => editGroup(groupNow)} onEnd={() => { showGroup(null); requestAnimationFrame(() => list.current?.focus()); }} />
            : !wanted && onlyNow
            ? <OnlyEmpty only={onlyNow} tag={onlyCount > 0 ? tagNow : null} others={lacksOf(all).length > 0} focus={narrow} onEnd={endOnly} onOthers={() => { setOnly(null); open({ at: "complete" }); }} onAllTags={() => setTag(null)} />
            : <EmptyPanel size="compact" icon="search" announce title={`No one found for “${wanted}”`} body="Search looks at names, companies, tags, numbers and addresses." action={{ label: "Clear the search", onClick: () => { setQuery(""); search.current?.querySelector("input")?.focus(); } }}
              secondary={wanted ? { label: `Add “${wanted.length > 30 ? `${wanted.slice(0, 29)}…` : wanted}”`, icon: "plus", onClick: () => { if (!hasTyped(adding)) setAdding({ ...NOTHING_TYPED, text: wanted }); setQuery(""); open({ at: "add" }); } } : undefined} />}
          {narrow && several}
        </aside>
      )}
      {/* The page waits, unseen, while people are selected: what was being written or chosen on it is still there after. */}
      {showPage && <main class="pp-main" hidden={picks.on}>{page}</main>}
      {!narrow && several && <main class="pp-main">{several}</main>}
      <span class="sr-only" role="status">{picks.said}</span>
      {menu?.order && <Popover x={menu.x} y={menu.y} width={250} label="Order" onClose={() => setMenu(null)}><OrderRows order={sorting} companies={companies.size > 0} onOrder={chooseOrder} /></Popover>}
      {menu && !menu.order && (
        <Popover x={menu.x} y={menu.y} width={250} label="More" onClose={() => setMenu(null)}>
          {mine && <><MenuItem icon="qr" onClick={() => { setMenu(null); setShowing(mine.id); }}>Show my card…</MenuItem><MenuSep /></>}
          <MenuItem icon="upload" onClick={() => { setMenu(null); choose(); }}>Import contacts…</MenuItem>
          {inTouch && <MenuItem icon="users" onClick={() => { setMenu(null); void bringIn(); }}>Import from Keep in touch…</MenuItem>}
          <MenuItem icon="download" onClick={() => { setMenu(null); saveAs(all, "contacts.vcf"); }}>Save all as a file…</MenuItem>
          {all.length > 1 && <MenuItem icon="check" onClick={() => { setMenu(null); if (picks.on) stopPicking(); else { picks.begin(); requestAnimationFrame(() => list.current?.focus()); } }}>{picks.on ? "Stop selecting" : "Select people"}</MenuItem>}
          {all.length > 1 && <MenuItem icon="plus" onClick={() => { setMenu(null); editGroup(NEW_GROUP); }}>New group…</MenuItem>}
          <MenuSep />
          {all.length > 1 && <MenuItem icon="sliders" sub={orderSaid(sorting)} onClick={() => setMenu({ ...menu, order: true })}>Order…</MenuItem>}
          <MenuItem icon="edit" onClick={() => { setMenu(null); open({ at: "complete" }); }}>Find cards to complete…</MenuItem>
          <MenuSep />
          <MenuItem icon="history" onClick={() => { setMenu(null); setToasts([]); setChangesOpen(true); }}>Recent changes…</MenuItem>
          {agentRow}
        </Popover>
      )}
      {shown && <CardCode key={shown.id} contact={shown} mine={shown.id === mine?.id} show={shown.id === mine?.id ? me?.show : undefined} onShow={(show) => keepShown(shown.id, show)} onSaveFile={(card) => saveAs([card], fileOf(card), true)} onClose={() => setShowing(null)} />}
      {changesOpen && <RecentChanges onClose={() => setChangesOpen(false)} onUndo={async (c) => { const r = await call("people.undo.v1", { change: c.id }); setToasts((t) => t.filter((x) => x.change !== c.id)); await load(); if (r.kept) say(`${r.kept === 1 ? "1 card was" : `${r.kept} cards were`} edited since and ${r.kept === 1 ? "stays as it is" : "stay as they are"}`); }} />}
      {dropping === "file" && <div class="pp-drop" aria-hidden="true"><span><Icon name="users" size={18} />{takesPicture ? "Drop a contacts file, or a picture for this person" : "Drop a contacts file to look it over"}</span></div>}
      <ToastStack items={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} pauseOnHover pauseWhenHidden undoWindowMs={8000} />
    </div>
  );
}
