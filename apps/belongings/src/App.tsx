import { type BroughtFile, useBrought } from "@mini/bring";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { mineId, mineKey } from "@mini/sdk/linked";
import { onStartWith } from "@mini/sdk/startWith";
import { Badge, Button, Chip, ChipGroup, EmptyPanel, ErrorNote, SearchField, IconButton, MenuItem, pickReceipt, Popover, RemindMeDialog, Segmented, Select, Sheet, SETTLE_SM, Skeleton, ToastStack, useKeepFocus, useListMotion, useSettle, type StackToast, textPx } from "@mini/kit";
import { useBesidePlace } from "@mini/kit/src/besidePlace";
import { formIn, LeftForm } from "@mini/kit/src/keptForm";
import { useWide } from "@mini/kit/src/useWide";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { copyText } from "@mini/kit/src/copyText";
import { belongings, explain } from "./api";
import { currencyOf } from "@mini/types/currencies";
import { CurrencyDialog, DeletedDialog, InsuranceDialog, LendDialog, MorningDialog, PricesDialog, ImportDialog, AskDialog, BookDialog, BrokenDialog, CareDialog, CheckDialog, DayDialog, GoesDialog, RecallDialog, StepBackDialog, TellDialog, WantDialog, MoveDialog, SharedList, SharedPage, ThingForm, ThingPage } from "./later";
import { ExportDialog } from "./ExportDialog";
import { readSent, startOf } from "./fromApp";
import { ExampleLine, exampleThing, FirstThing, focusFirst, isExample } from "./FirstThing";
import { dateText, localDay } from "./days";
import { type Picture, readPictures } from "./image";
import { type AskRow, booked, type Booking, itemKey, needsMe, type Row as SharedRow, spanText, stateText } from "./equipment";
import { coming, search, type Filter, type ThingRow } from "./rows";
import { cut } from "./forSchedule";
import { sameHolder } from "./recall";
import { someText } from "./together";
import { PlaceCards, PlaceHead, placeName, RenameDialog } from "./Places";
import { type Place, placesIn, placeText, thingsText } from "./placeList";
import { placePaper, printPaper } from "./printPlace";
import { sayMoney } from "./viewMoney";
import { teamListText } from "./teamList";
import { fold, PHOTOS_MAX, type ThingFields } from "./thing";
import { keepers } from "./keeper";
import type { Start } from "./ThingForm";
import { ThingList } from "./ThingList";
import type { Morning } from "./reminder";
import { clockText, useMorning } from "./useMorning";
import { type Back, type Equipment, useEquipment } from "./useEquipment";
import { coversOf, useCover, useThings } from "./useThings";
import { answeredFor, isWantKey, type WantRow } from "./wanted";
import type { Undo } from "./worker";

const TITLE = "Belongings";
/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;
/** Room for “Remind me in the morning” with its time. */
const MORE_WIDTH = 290;
/** Below this the whole list is in sight, and a search box is one more thing to read. */
const SEARCH_FROM = 8;
const FILTER_WORDS: readonly [Exclude<Filter, "gone">, string][] = [["warranty", "Under warranty"], ["lent", "Lent out"], ["returnable", "Can still be returned"]];

const NONE: readonly string[] = [];

/** Whether the things stand by place, as this device was left. */
const BY_PLACE = "mini.belongings.byPlace";
const wasByPlace = (): boolean => { try { return localStorage.getItem(BY_PLACE) === "1"; } catch { return false; } };
const keepByPlace = (on: boolean): void => { try { if (on) localStorage.setItem(BY_PLACE, "1"); else localStorage.removeItem(BY_PLACE); } catch { /* the next time starts with the list */ } };

type Open = { kind: "add"; start?: Start } | { kind: "edit" | "lend" | "remind"; row: ThingRow } | { kind: "insurance" | "prices" | "currency" | "deleted" | "morning" | "export" } | { kind: "import"; brought?: BroughtFile[] } | { kind: "rename" | "move"; place: Place }
  | { kind: "tell"; thing?: ThingRow } | { kind: "check" | "stepBack" } | { kind: "want"; what: string } | { kind: "haveOne"; want: WantRow } | { kind: "retell" | "day" | "ask" | "book" | "broken" | "care" | "goes"; shared: SharedRow } | { kind: "recall"; rows: SharedRow[] };
/** The small forms about a shared thing whose words are kept, and what was being done with each. */
const LEFT = { book: "booking", ask: "asking for", broken: "writing what is wrong with", care: "writing down the care of" } as const;
const isLeft = (kind: string): kind is keyof typeof LEFT => kind in LEFT;

/** A thing of the team's, from the launcher or the widget. */
const sharedOf = (params: unknown): string | null => { const key = (params as { shared?: unknown } | null | undefined)?.shared; return typeof key === "string" && key ? key : null; };
const thingOf = (params: unknown): string | null => {
  const id = (params as { thing?: unknown } | null | undefined)?.thing;
  return typeof id === "string" ? id : null;
};
const focusRow = (id: string | undefined) => requestAnimationFrame(() => (id && document.querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"] button`) || document.querySelector<HTMLElement>("[data-page-scroll] .btn.primary"))?.focus());

/** What the second column holds. The column itself comes and goes beside the list; another thing in it settles into its place. */
function BesideCard({ id, children }: { id: string; children: ComponentChildren }) {
  const card = useRef<HTMLDivElement>(null);
  useSettle(card, id, SETTLE_SM);
  return <div ref={card} class="bl-beside-card mini-home-card">{children}</div>;
}

export function App() {
  const { list, version, error, reload } = useThings();
  const wide = useWide();
  const { morning, setMorning } = useMorning();
  const [openId, setOpenId] = useState<string | null>(() => thingOf(mini.view?.params));
  const [dialog, setDialog] = useState<Open | null>(null);
  useBrought((take) => onBroughtFiles(mini, take), (brought) => {
    // Which things are here already is part of the preview, and something half written stays.
    if (!list) return false;
    if (dialog && dialog.kind !== "import") return "Finish or close what is open in Belongings first.";
    setDialog({ kind: "import", brought });
  });
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [toasts, setToasts] = useState<StackToast[]>([]);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [chosenPlace, setPlace] = useState("");
  const [filter, setFilter] = useState<Filter | undefined>();
  const [workspace, setWorkspace] = useState(() => mini.context?.workspace);
  /** The things by where they are, and the place that is open there. */
  const [byPlace, setByPlace] = useState(wasByPlace), [roomKey, setRoom] = useState<string | null>(null);
  /** The other name of the place that is open, while and after it is renamed: it stays open when that is done, and when it is taken back. */
  const otherName = useRef<string | null>(null);
  /** The team's things in front of the person's own, and which of them is open. */
  const [onTeam, setOnTeam] = useState(false), [sharedKey, setSharedKey] = useState<string | null>(null);
  /** A teammate's link, or a thing chosen in the launcher, that waits for the list. */
  const [sent, setSent] = useState<string | null>(() => sharedOf(mini.view?.params));
  /** One of the person's own things, from what it is linked to in another app: it waits for the list too. */
  const [wanted, setWanted] = useState<string | null>(null);
  /** A thing that another app hands over, until the form for it opens. */
  const [bought, setBought] = useState(() => readSent(mini.view?.params, localDay(Date.now())));
  const toastId = useRef(0);
  const beside = useRef<HTMLElement>(null), goAlong = useRef(false);
  const close = () => setDialog(null);
  const sharing = dialog?.kind === "tell" ? dialog.thing : undefined, cover = useCover(sharing?.id ?? "", sharing?.photos ?? 0, version);

  // Nothing here yet: the form for the first thing has the keyboard. A team's own list is another page.
  const none = !!list && !list.things.length, [startAsked, setStartAsked] = useState(false);
  useEffect(() => onStartWith(mini, "first", () => setStartAsked(true)), []);
  useEffect(() => { if (none && !onTeam) focusFirst(); }, [none]);
  useEffect(() => { if (startAsked && list) { setStartAsked(false); if (none && !dialog) focusFirst(); } }, [startAsked, list]);

  const rows = list?.things ?? [], today = list?.today ?? "", currency = list?.currency ?? "USD";
  const place = list?.places.find((p) => fold(p) === fold(chosenPlace)) ?? "";
  const shown = useMemo(() => search(rows, { query, place, filter }), [rows, query, place, filter]);
  const places = useMemo(() => placesIn(rows, today), [rows, today]);
  // One place alone, or none, is the list itself. What was open can have been emptied or renamed somewhere else.
  const canPlace = places.length > 1, onPlaces = byPlace && canPlace, inRoom = (key: string | null) => (key === null ? undefined : places.find((p) => p.key === key));
  const room = onPlaces && roomKey !== null ? inRoom(roomKey) ?? inRoom(otherName.current) : undefined;
  const narrowed = query.trim() || place || filter ? `${query}\n${place}\n${filter ?? ""}` : "";
  const shared = useEquipment(workspace, today || localDay(Date.now()), () => failed(new Error("A change you made as the connection dropped could not be saved. The list shows what the team has.")));
  const { team, me } = shared, teamTab = !!team && onTeam;
  const open = teamTab ? undefined : rows.find((r) => r.id === openId), openShared = teamTab && sharedKey ? shared.rowOf(sharedKey) : undefined;
  const forMe = shared.rows.filter((r) => needsMe(r, me, today)).length + answeredFor(shared.wants, me).length;
  // The list moves aside for the thing opened beside it, and back; the first thing takes the place of the empty page.
  const all = useRef<HTMLElement>(null), first = useRef<HTMLDivElement>(null);
  useKeepFocus(all);
  useBesidePlace(all, ".bl-main", wide ? open?.id ?? openShared?.key : null);
  useListMotion(all, wide && (open ?? openShared) ? ["list", "beside"] : ["list"], { selector: ":scope > :is(.bl-main, .bl-beside)", aside: true, ready: !!list });
  useListMotion(first, NONE, { view: teamTab ? "team" : !rows.length ? "none" : onPlaces ? `places ${room ? `in ${room.key}` : ""}` : "", ready: !!list });

  useEffect(() => mini.on("params", (p) => { const id = thingOf(p), key = sharedOf(p); if (id) { setOnTeam(false); setOpenId(id); } if (key) setSent(key); const thing = readSent(p, localDay(Date.now())); if (thing) setBought(thing); }), []);
  useEffect(() => {
    if (!list) return;
    const soon = coming(list.things, list.today).length;
    mini.ui.setTitle(TITLE, soon ? `${soon} coming up` : list.things.length ? list.summary : undefined);
  }, [list]);

  useEffect(() => mini.on("context", (c) => { setWorkspace(c.workspace); setOnTeam(false); setSharedKey(null); setRoom(null); }), []);
  // The thing on show is one the whole team can open, so Mini gives it a discussion and "Hand to a teammate". A person's own never is.
  const shownShared = openShared && { key: openShared.key, title: openShared.item.name }, linkable = open ? { key: mineKey(open.id), title: open.name } : shownShared;
  useEffect(() => { mini.shared?.show(shownShared ?? null); }, [shownShared?.key, shownShared?.title]);
  useEffect(() => { mini.shared?.linkable?.(linkable ?? null); }, [linkable?.key, linkable?.title]);
  useEffect(() => mini.shared?.onOpen((key) => { const id = mineId(key); if (id !== null) setWanted(id); else setSent(key); }), []);
  useEffect(() => {
    if (!wanted || !list) return;
    setWanted(null);
    if (!list.things.some((t) => t.id === wanted)) { failed(new Error("That thing is not there any more.")); return; }
    setOnTeam(false);
    setOpenId(wanted);
  }, [wanted, list]);
  useEffect(() => {
    if (!sent || !list) return;
    if (team && shared.state === "opening") return;
    setSent(null);
    if (!team) { failed(new Error("That thing is shared in a team's workspace. Switch to that workspace, then open it again.")); return; }
    setOnTeam(true);
    if (shared.state !== "ready") return; // the tab says why
    if (isWantKey(sent)) return; // it is on the list, for as long as somebody looks for it
    if (shared.rowOf(sent)) setSharedKey(sent); else failed(new Error("That thing is no longer shared."));
  }, [sent, list, team, shared.state]);

  // Its form opens once nothing else is: what is half written here is never put away for it.
  useEffect(() => { if (bought && dialog) tell(`${bought.name ? `“${cut(bought.name, 40)}”` : "What you handed over"} waits. Finish or close what is open here first.`); }, [bought]);
  useEffect(() => {
    if (!bought || !list || dialog) return;
    setBought(null); setOnTeam(false);
    setDialog({ kind: "add", start: startOf(bought, list.currency) });
  }, [bought, list, dialog]);

  /** In a wide pane the page opens after the whole list, so a thing opened with the keyboard takes it along; Escape brings it back. */
  const openThing = (id: string, keyboard: boolean) => { goAlong.current = keyboard; setOpenId(id); };
  useEffect(() => { if (goAlong.current && (openId || sharedKey)) beside.current?.focus(); goAlong.current = false; }, [openId, sharedKey]);
  const openTeams = (key: string, keyboard: boolean) => { goAlong.current = keyboard; setOnTeam(true); setSharedKey(key); };

  const drop = (id: StackToast["id"]) => setToasts((all) => all.filter((t) => t.id !== id));
  const failed = (e: unknown) => setToasts((all) => [...all, { id: ++toastId.current, text: explain(e), kind: "warn", duration: TOAST_MS }]);
  function tell(text: string, back?: () => Promise<void>, show?: () => void) {
    const id = ++toastId.current;
    const undo = async () => { drop(id); try { await back?.(); } catch (e) { failed(e); } };
    const actions = [...(show ? [{ label: "Open", run: () => { drop(id); show(); } }] : []), ...(back ? [{ label: "Undo", run: () => void undo() }] : [])];
    setToasts((all) => [...all, { id, text, duration: TOAST_MS, ...(actions.length ? { actions } : {}) }]);
  }
  const say = (text: string, undo?: Undo | Undo[], show?: string) =>
    tell(text, undo && (async () => {
      let left: string | undefined, wrong: unknown;
      // One of several that cannot be taken back, because it was changed since, does not keep the others from it.
      for (const u of [undo].flat()) try { left = (await mini.call<{ message?: string } | undefined>(u.action, u.input))?.message; } catch (e) { wrong ??= e; }
      await reload();
      if (wrong) throw wrong;
      // Taking back an import says what it left in place.
      if (left) tell(left);
    }), show ? () => openThing(show, true) : undefined);
  /** Runs a change made outside a dialog, where a problem has no form to show in. */
  const attempt = async (work: () => Promise<void>) => { try { await work(); } catch (e) { failed(e); await reload(); } };

  // Each of these closes its dialog once the change is kept; a problem stays in the dialog, beside what was typed.
  async function add(fields: ThingFields, pictures: Picture[], again = false) {
    const { thing, undo } = await belongings.call("belongings.add.v1", fields);
    if (!again) close();
    await attempt(async () => { for (const p of pictures) await belongings.call("belongings.photo.add.v1", { id: thing.id, ...p }); });
    await reload();
    say(`Added: ${thing.name}`, undo, again ? undefined : thing.id);
  }
  /** The first thing, or the example: its page opens, with the day its warranty ends. */
  async function addFirst(fields: ThingFields) {
    const { thing, undo } = await belongings.call("belongings.add.v1", fields);
    await reload();
    setOpenId(thing.id);
    if (!isExample(thing)) say(`Added: ${thing.name}`, undo);
  }
  async function edit(row: ThingRow, fields: ThingFields) {
    const { thing, undo } = await belongings.call("belongings.update.v1", { id: row.id, ...fields });
    close();
    await reload();
    say(`Saved: ${thing.name}`, undo);
  }
  /** One after the other, each with its way back. One that cannot be saved leaves those before it as they are, and says why in the window. */
  async function setPrices(prices: { row: ThingRow; price: number }[]) {
    const undos: Undo[] = [];
    try {
      for (const { row, price } of prices) {
        const { undo } = await belongings.call("belongings.update.v1", { id: row.id, price });
        if (undo) undos.push(undo);
      }
    } finally {
      await reload();
      if (undos.length) say(undos.length === 1 ? `Price saved: ${prices[0]?.row.name}` : `${undos.length} prices saved`, undos);
    }
    setDialog({ kind: "insurance" });
  }
  /** Puts things in another place, one after the other, all taken back in one press. What could not be moved stays, and the form says why. */
  async function putIn(all: readonly ThingRow[], to: string, words: (n: number) => string) {
    const undos: Undo[] = [];
    try {
      for (const { id } of all) {
        const { undo } = await belongings.call("belongings.update.v1", { id, place: to });
        if (undo) undos.push(undo);
      }
    } finally {
      await reload();
      if (undos.length) say(words(undos.length), undos);
    }
    close();
  }
  const moveTo = (all: readonly ThingRow[], to: string) => putIn(all, to, (n) => (n === 1 ? `Moved to ${to}: ${all[0]?.name}` : `${thingsText(n)} moved to ${to}`));
  async function rename(place: Place, name: string) {
    otherName.current = fold(name);
    await putIn([...place.things, ...place.gone], name, () => `${place.name} is now ${name}`);
    otherName.current = place.key;
    setRoom(fold(name));
  }
  const money = (minor: number) => sayMoney(minor, currency);
  const copyPlace = (place: Place) => attempt(async () => {
    if (!(await copyText(placeText(place, money)))) throw new Error("The list could not be copied from this window.");
    say(`Copied: ${placeName(place)}`);
  });
  const printPlace = (place: Place) => attempt(async () => {
    const name = placeName(place);
    if (!(await printPaper(name, placePaper(place, name, await coversOf(place.things), today, money)))) throw new Error("This window cannot print. Copy the list instead.");
  });
  const showPlaces = (on: boolean) => { keepByPlace(on); setByPlace(on); setRoom(null); if (on) { setQuery(""); setPlace(""); setFilter(undefined); } };
  const leaveRoom = () => { const key = room?.key; setRoom(null); requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-place="${CSS.escape(key || "nowhere")}"]`)?.focus()); };
  async function lend(row: ThingRow, loan: { to: string; since: string; back: string }) {
    const { thing, undo } = await belongings.call("belongings.lend.v1", { id: row.id, ...loan, change: !!row.lent, ...(row.lent ? { expected: { to: row.lent.to, since: row.lent.since, back: row.lent.back ?? null } } : {}) });
    close();
    await reload();
    say(row.lent ? `Loan changed: ${thing.name}` : `Lent to ${thing.lent?.to}: ${thing.name}`, undo);
  }
  const isBack = (row: ThingRow) => attempt(async () => {
    const { thing, undo } = await belongings.call("belongings.returned.v1", { id: row.id });
    await reload();
    say(`Back: ${thing.name}`, undo);
  });
  const markGone = (row: ThingRow, gone: boolean) => attempt(async () => {
    const { thing, undo } = await belongings.call("belongings.gone.v1", { id: row.id, gone });
    await reload();
    say(gone ? `Marked sold or gone: ${thing.name}.${stays(row)}` : `Back in your list: ${thing.name}`, undo);
  });
  const remove = (row: ThingRow) => attempt(async () => {
    // Its neighbour in the group it is in: what is sold or gone is folded away below the rest.
    const group = (room ? [...room.things, ...room.gone] : shown).filter((r) => !r.gone === !row.gone), at = group.findIndex((r) => r.id === row.id), next = (group[at + 1] ?? group[at - 1])?.id;
    const { undo } = await belongings.call("belongings.delete.v1", { id: row.id });
    setOpenId(null);
    await reload();
    say(`Deleted: ${row.name}.${stays(row)}`, undo);
    focusRow(next);
  });

  async function addPictures(row: ThingRow, files: File[]) {
    if (adding) return;
    setAdding(true);
    const undos: Undo[] = [];
    await attempt(async () => {
      const { pictures, left } = await readPictures(files, PHOTOS_MAX - row.photos);
      for (const words of left) failed(new Error(words));
      for (const p of pictures) {
        const { undo } = await belongings.call("belongings.photo.add.v1", { id: row.id, ...p });
        if (undo) undos.push(undo);
      }
    });
    if (undos.length) say(`${undos.length === 1 ? "Photo" : `${undos.length} photos`} added: ${row.name}`, undos);
    await reload();
    setAdding(false);
  }
  const firstPhoto = (row: ThingRow, photo: string) => attempt(async () => { await belongings.call("belongings.photo.first.v1", { id: row.id, photo }); await reload(); });
  const removePhoto = (row: ThingRow, photo: string) => attempt(async () => {
    const { undo } = await belongings.call("belongings.photo.remove.v1", { id: row.id, photo });
    await reload();
    say(`Photo removed: ${row.name}`, undo);
  });
  async function setCurrency(code: string) {
    const { undo } = await belongings.call("belongings.currency.set.v1", { currency: code });
    close();
    await reload();
    say(`Prices are now in ${currencyOf(code).name}`, undo);
  }

  async function remind(m: Morning) {
    await setMorning(m);
    close();
    say(m.on ? `Reminder on, at ${clockText(m.at)}` : "Reminder off");
  }

  /** What the team sees of a thing on the person's own list. */
  const seen = (row: ThingRow): SharedRow | undefined => (team ? shared.rowOf(itemKey(row.id)) : undefined);
  const stays = (row: ThingRow) => (seen(row) ? ` ${team} still sees it.` : "");
  // The team's things. A change made from a form closes it once the team has it; a problem stays in the form.
  const quick = (work: () => Promise<Back | undefined>, words: string) => void (async () => { try { tell(words, await work()); } catch (e) { failed(e); } })();
  const named = (r: SharedRow) => r.item.name;
  /** Said to whoever takes a thing: who has it next. */
  const then = (r: SharedRow) => { const b = booked(r.item, today).find((x) => x.id !== me.id); return b ? `. ${b.name} has booked it from ${dateText(b.from, today)}.` : ""; };
  /** A teammate was quicker with some of them. */
  const fewer = (done: SharedRow[], all: SharedRow[]) => (done.length < all.length ? `. ${all.length - done.length === 1 ? `Someone changed ${named(all.find((r) => !done.includes(r)) as SharedRow)} first.` : `Someone changed the other ${all.length - done.length} first.`}` : "");
  const several = (all: SharedRow[], work: Equipment["takeAll"], words: string) => void (async () => { try { const { done, back } = await work(all); tell(`${words} ${someText(done)}${fewer(done, all)}`, back); } catch (e) { failed(e); } })();
  const onShared = {
    onOpen: (r: SharedRow, keyboard: boolean) => openTeams(r.key, keyboard),
    onAdd: () => setDialog({ kind: "tell" }), onRemind: () => setDialog({ kind: "morning" }),
    onCopy: () => void attempt(async () => {
      if (!(await copyText(teamListText(team ?? "the team", shared.rows, today)))) throw new Error("The list could not be copied from this window.");
      say("Copied as text");
    }),
    onTake: (r: SharedRow) => quick(() => shared.take(r), `You have it: ${named(r)}${then(r)}`),
    onUnbook: (r: SharedRow, b: Booking) => quick(() => shared.unbook(r, b), `No longer booked ${spanText(b, today)}: ${named(r)}`),
    onBack: (r: SharedRow) => quick(() => shared.returned(r), `Back: ${named(r)}`),
    onHand: (r: SharedRow, to: AskRow) => quick(() => shared.hand(r, to), `${to.name} has it: ${named(r)}`),
    onNotNow: (r: SharedRow, to: AskRow) => quick(async () => { await shared.notNow(to); return undefined; }, `${to.name} sees “not now”: ${named(r)}`),
    onUnask: (r: SharedRow) => quick(() => shared.unask(r), `You no longer ask for it: ${named(r)}`),
    onStop: (r: SharedRow) => quick(async () => { const back = await shared.stop(r); setSharedKey(null); focusRow(undefined); return back; }, `No longer shared: ${named(r)}`),
    onWorks: (r: SharedRow) => quick(() => shared.works(r), `It works again: ${named(r)}`), onBroken: (r: SharedRow) => setDialog({ kind: "broken", shared: r }),
    onLooked: (r: SharedRow, there: boolean) => quick(() => shared.looked(r, there), there ? `Seen today: ${named(r)}` : `The team sees that you did not find it: ${named(r)}`),
    onOffer: (r: SharedRow) => quick(() => shared.offer([r]), `The team sees that it needs someone: ${named(r)}`), onEndOffer: (r: SharedRow) => quick(() => shared.endOffer(r), `No longer asked: ${named(r)}`),
    onLookAfter: (r: SharedRow) => quick(() => shared.lookAfter(r), `You look after it now: ${named(r)}`), onStepBack: () => setDialog({ kind: "stepBack" }),
    onWant: (what: string) => setDialog({ kind: "want", what }), onHaveOne: (want: WantRow) => setDialog({ kind: "haveOne", want }), onEndWant: (w: WantRow) => quick(() => shared.endWant(w), `No longer asked: ${w.want.what}`),
    onCheck: () => setDialog({ kind: "check" }), onEndCheck: () => quick(() => shared.endCheck(), "The check is over. What was not found still says so."),
    onCare: (r: SharedRow) => setDialog({ kind: "care", shared: r }), onCareEnd: (r: SharedRow) => quick(() => shared.setCare(r, null), `No more regular care: ${named(r)}`), onCared: (r: SharedRow) => quick(() => shared.caredFor(r), `Done today: ${named(r)}`),
    // With what else the same person has: somebody who leaves is asked once for all of it.
    onRecall: (r: SharedRow) => setDialog({ kind: "recall", rows: sameHolder(shared.rows, r, me) }), onEndRecall: (r: SharedRow) => quick(() => shared.endRecall(r), `No longer asked back: ${named(r)}`),
    onTakeAll: (all: SharedRow[]) => several(all, shared.takeAll, "You have"), onBackAll: (all: SharedRow[]) => several(all, shared.returnedAll, "Back:"), onGoes: (r: SharedRow) => setDialog({ kind: "goes", shared: r }),
    onDay: (r: SharedRow) => setDialog({ kind: "day", shared: r }), onAsk: (r: SharedRow) => setDialog({ kind: "ask", shared: r }), onBook: (r: SharedRow) => setDialog({ kind: "book", shared: r }), onEdit: (r: SharedRow) => setDialog({ kind: "retell", shared: r }),
  };
  async function kept(work: Promise<Back>, words: string) { const back = await work; close(); tell(words, back); }

  const closePage = () => { const id = teamTab ? sharedKey : openId; if (teamTab) setSharedKey(null); else setOpenId(null); if (id) focusRow(id); };
  const theirs = open && seen(open);
  const sharedPage = openShared && <SharedPage key={openShared.key} row={openShared} today={today} shared={shared} {...onShared} {...(rows.some((r) => itemKey(r.id) === openShared.key) ? { onOwn: () => { setOnTeam(false); openThing(openShared.key.slice(2), true); } } : {})} />;
  const page = open && <ThingPage key={open.id} row={open} today={today} version={version} currency={currency} adding={adding}
    {...(team ? { team: { name: team, can: shared.can, onShare: () => setDialog({ kind: "tell", thing: open }), onOpen: () => openTeams(itemKey(open.id), true), ...(theirs ? { sees: stateText(theirs.item, me, today) } : {}) } } : {})}
    onEdit={(row) => setDialog({ kind: "edit", row })} onLike={(row) => setDialog({ kind: "add", start: { like: row } })} onRemind={(row) => setDialog({ kind: "remind", row })} onLend={(row) => setDialog({ kind: "lend", row })} onBack={(row) => void isBack(row)} onGone={(row, gone) => void markGone(row, gone)} onDelete={(row) => void remove(row)}
    onPictures={(row, files) => void addPictures(row, files)} onFirst={(row, photo) => void firstPhoto(row, photo)} onRemovePhoto={(row, photo) => void removePhoto(row, photo)} onSaved={(words) => say(words)} onFail={(m) => failed(new Error(m))} />;
  const form = { places: list?.places ?? [], today, currency, onClose: close };
  /** Which form it is, for one about a shared thing (`leftShared`). */
  const about = (kind: keyof typeof LEFT, r: SharedRow) => formIn(`${kind}:${r.key}`, shared.key);
  // An import that was taken back takes the older line that offers its Undo along.
  const dialogs = dialog && (
    dialog.kind === "add" ? <ThingForm {...form} {...(dialog.start ? { start: dialog.start } : {})} onSave={add} />
    : dialog.kind === "edit" ? <ThingForm {...form} row={dialog.row} onSave={(f) => edit(dialog.row, f)} />
    : dialog.kind === "remind" ? <RemindMeDialog what={{ text: dialog.row.name, about: { app: mini.app.id, params: { thing: dialog.row.id }, ...(mini.context.workspace ? { workspace: mini.context.workspace } : {}) } }}
        invoke={mini.invoke} onClose={close} onSet={(said) => say(said)} />
    : dialog.kind === "lend" ? <LendDialog row={dialog.row} people={list?.people ?? []} today={today} onSave={(loan) => lend(dialog.row, loan)} onClose={close} />
    : dialog.kind === "import" ? <ImportDialog rows={rows} brought={dialog.brought} today={today} currency={currency} onSay={(words, undo) => { if (!undo) setToasts([]); say(words, undo); }} reload={reload} onClose={close} />
    : dialog.kind === "export" ? <ExportDialog count={rows.length} today={today} currency={currency} onSay={say} onClose={close} />
    : dialog.kind === "tell" ? <TellDialog form={dialog.thing ? undefined : formIn("add", shared.key)} team={team ?? ""} own={!!dialog.thing} cover={cover} {...(dialog.thing ? { start: dialog.thing } : {})} onClose={close} onSave={async (told) => {
      const { key, back } = await shared.share(told, dialog.thing?.id);
      close(); tell(`${dialog.thing ? "Shared" : "Added"}: ${told.name.trim()}`, back, () => openTeams(key, true));
    }} />
    : dialog.kind === "want" ? <WantDialog form={formIn("want", shared.key)} team={team ?? ""} what={dialog.what} today={today} onSave={(what, by) => kept(shared.want(what, by), `${team ?? "The team"} sees that you look for it: ${what.trim()}`)} onClose={close} />
    : dialog.kind === "haveOne" ? <TellDialog team={team ?? ""} start={{ name: dialog.want.want.what }} wanted={dialog.want.want.name} onClose={close} onSave={async (told) => {
      const { key, back } = await shared.answer(dialog.want, told);
      close(); tell(`Added for ${dialog.want.want.name}: ${told.name.trim()}`, back, () => openTeams(key, true));
    }} />
    : dialog.kind === "retell" ? <TellDialog form={formIn(`edit:${dialog.shared.key}`, shared.key)} team={team ?? ""} item={dialog.shared.item} {...(dialog.shared.picture ? { picture: dialog.shared.picture } : {})} onSave={(told) => kept(shared.change(dialog.shared, told), `Saved: ${told.name.trim()}`)} onClose={close} />
    : dialog.kind === "day" ? <DayDialog item={dialog.shared.item} today={today} onSave={(day) => kept(shared.dueBack(dialog.shared, day), `${day ? "The team sees when it is back" : "The day is taken away"}: ${named(dialog.shared)}`)} onClose={close} />
    : dialog.kind === "book" ? <BookDialog form={about("book", dialog.shared)} row={shared.rowOf(dialog.shared.key) ?? dialog.shared} rows={shared.rows} me={me} today={today} onClose={close} onSave={async (all, from, to) => {
      const { done, back } = await shared.bookAll(all, from, to);
      close(); tell(`Booked ${spanText({ from, to }, today)}: ${someText(done)}${fewer(done, all)}`, back);
    }} />
    : dialog.kind === "goes" ? <GoesDialog row={dialog.shared} rows={shared.rows} onSave={(others) => kept(shared.goWith(dialog.shared, others), others.length ? `These go together now: ${named(dialog.shared)} and ${others.length === 1 ? shared.rowOf(others[0] ?? "")?.item.name ?? "one more" : `${others.length} more`}` : `It goes on its own now: ${named(dialog.shared)}`)} onClose={close} />
    : dialog.kind === "ask" ? <AskDialog form={about("ask", dialog.shared)} row={dialog.shared} onSave={(note) => kept(shared.ask(dialog.shared, note), `You asked for it: ${named(dialog.shared)}`)} onClose={close} />
    : dialog.kind === "broken" ? <BrokenDialog form={about("broken", dialog.shared)} row={dialog.shared} me={me} team={team ?? ""} onSave={(note) => kept(shared.broken(dialog.shared, note), `The team sees that it does not work: ${named(dialog.shared)}`)} onClose={close} />
    : dialog.kind === "care" ? <CareDialog form={about("care", dialog.shared)} item={dialog.shared.item} {...(dialog.shared.care ? { care: dialog.shared.care } : {})} me={me} today={today} onSave={(told) => kept(shared.setCare(dialog.shared, told), `Regular care saved: ${named(dialog.shared)}`)}
      onEnd={() => { const r = dialog.shared; close(); onShared.onCareEnd(r); }} onClose={close} />
    : dialog.kind === "recall" ? <RecallDialog rows={dialog.rows} today={today} onSave={(all, by) => kept(shared.recall(all, by), `${all[0]?.item.holder?.name} is asked to bring back ${all.length === 1 && all[0] ? named(all[0]) : `${all.length} things`}`)} onClose={close} />
    : dialog.kind === "check" ? <CheckDialog team={team ?? ""} count={shared.rows.length} onSave={() => kept(shared.startCheck(), `${team ?? "The team"} is asked to look`)} onClose={close} />
    : dialog.kind === "stepBack" ? <StepBackDialog team={team ?? ""} all={keepers(shared.rows, me)} me={me} onSave={(all) => kept(shared.offer(all), `${team ?? "The team"} sees that ${all.length === 1 ? `it needs someone: ${all[0]?.item.name}` : `${all.length} things need someone`}`)} onClose={close} />
    : dialog.kind === "insurance" ? <InsuranceDialog today={today} onPrices={() => setDialog({ kind: "prices" })} onSaved={(words) => say(words)} onClose={close} />
    : dialog.kind === "prices" ? <PricesDialog rows={rows.filter((r) => !r.gone && !r.price)} currency={currency} onSave={setPrices} onClose={() => setDialog({ kind: "insurance" })} />
    : dialog.kind === "rename" ? <RenameDialog place={dialog.place} places={places} onSave={(name) => rename(dialog.place, name)} onClose={close} />
    : dialog.kind === "move" ? <MoveDialog place={dialog.place} places={places} currency={currency} onSave={moveTo} onClose={close} />
    : dialog.kind === "currency" ? <CurrencyDialog currency={currency} onSave={setCurrency} onClose={close} />
    : dialog.kind === "morning" ? <MorningDialog morning={morning} onSave={remind} onClose={close} />
    : <DeletedDialog onRestore={async (id) => { await belongings.call("belongings.restore.v1", { id }); setToasts([]); await reload(); }} onClear={async () => { await belongings.call("belongings.deleted.clear.v1", {}); setToasts([]); await reload(); }} onClose={close} />
  );
  const addButton = { label: "Add thing", onClick: () => setDialog({ kind: "add", ...(room?.name || place ? { start: { brief: true, place: room?.name || place } } : {}) }), haspopup: "dialog" as const };
  const chips = FILTER_WORDS.filter(([f]) => list && (list.counts[f] > 0 || filter === f));
  const example = rows.find((r) => isExample(r) && !r.gone);
  const shownPage = page || sharedPage, shownName = open?.name ?? openShared?.item.name ?? "";
  const searching = !onPlaces && (rows.length >= SEARCH_FROM || !!query);

  const leftLoan = (form: string) => {
    if (!form.startsWith("lend:")) return null;
    const row = rows.find((r) => r.id === form.slice(5) && !r.gone);
    return row ? { title: `You were ${row.lent ? "changing the loan of" : "lending"} “${row.name}”`, goOn: () => setDialog({ kind: "lend", row }) } : "gone" as const;
  };

  const leftShared = (form: string) => {
    if (form === "want") return { title: "You were asking who has a thing", goOn: () => setDialog({ kind: "want", what: "" }) };
    const cut = form.indexOf(":"), kind = form.slice(0, cut), row = shared.rowOf(form.slice(cut + 1));
    if (!isLeft(kind)) return null;
    return row ? { title: `You were ${LEFT[kind]} “${row.item.name}”`, goOn: () => setDialog({ kind, shared: row }) } : "gone" as const;
  };

  return (
    <main ref={all} class="mini-root belongings" data-beside={wide && shownPage ? "" : undefined} data-page-scroll>
      <h1 class="sr-only">{TITLE}</h1>
      {!list ? (error ? <div class="bl-main"><EmptyPanel fill kind="error" level={2} title="Your things could not be opened" body={error} action={{ label: "Try again", onClick: () => void reload() }} /></div> : <div class="bl-main" aria-hidden="true"><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></div>)
        : <div ref={first} class="bl-main">
          {team && <Segmented label="Whose things" value={teamTab ? "team" : "mine"} onChange={(v) => setOnTeam(v === "team")} items={[{ value: "mine", label: "Yours" }, { value: "team", label: <span class="bl-tab">{team}{forMe > 0 && <><Badge>{forMe}</Badge><span class="sr-only"> for you</span></>}</span> }]} />}
          {error && <ErrorNote error={error} />}
          {!teamTab && <LeftForm key={workspace} host={mini} what="a thing" busy={!!dialog} nameOf={(id) => rows.find((r) => r.id === id)?.name}
            onGoOn={(id) => { const row = rows.find((r) => r.id === id); setDialog(row ? { kind: "edit", row } : { kind: "add" }); }} other={leftLoan} />}
          {teamTab && shared.can && <LeftForm key={shared.key} host={mini} list={shared.key} what="a shared thing" busy={!!dialog} nameOf={(key) => shared.rowOf(key)?.item.name}
            onGoOn={(key) => { const row = key ? shared.rowOf(key) : undefined; setDialog(row ? { kind: "retell", shared: row } : { kind: "tell" }); }} other={leftShared} />}
          {teamTab ? <SharedList shared={shared} today={today} openKey={wide ? sharedKey : null} {...onShared} /> : rows.length === 0 ? (
            <EmptyPanel fill level={2} icon="box" title="What do you own, and where is it?" body="Write a thing down once. Years later you still find its serial number, its warranty and who borrowed it.">
              <FirstThing today={today} onAdd={addFirst} onMore={(start) => setDialog({ kind: "add", start })} onExample={() => addFirst(exampleThing(today))} onImport={() => setDialog({ kind: "import" })} />
              {list.deleted > 0 && <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => setDialog({ kind: "deleted" })}>Deleted things</Button>}
            </EmptyPanel>
          ) : <>
            <header class="bl-head">
              <p class="bl-sum mini-home-figure">{list.summary}</p>
              <Button kind="primary" icon="plus" haspopup="dialog" onClick={addButton.onClick}>Add thing</Button>
              <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: Math.max(8, r.right - MORE_WIDTH), y: r.bottom + 4 }); }} />
            </header>
            {canPlace && <Segmented label="Show" value={onPlaces ? "places" : "all"} onChange={(v) => showPlaces(v === "places")} items={[{ value: "all", label: "All things" }, { value: "places", label: "By place" }]} />}
            {!onPlaces && (searching || list.places.length > 1 || chips.length > 0) && <div class="bl-filters">
              {searching && <SearchField label="Search your things" placeholder="Search" value={query} onInput={setQuery} />}
              {list.places.length > 1 && <Select ariaLabel="Place" width={textPx(140)} value={place} onChange={setPlace} options={[{ value: "", label: "All places" }, ...list.places.map((p) => ({ value: p, label: p }))]} />}
              {chips.length > 0 && <ChipGroup label="Show only">{chips.map(([f, words]) => <Chip key={f} pressed={filter === f} count={list.counts[f]} onClick={() => setFilter(filter === f ? undefined : f)}>{words}</Chip>)}</ChipGroup>}
            </div>}
            {/* Nothing found is said by the panel below. */}
            <p class="sr-only" role="status">{narrowed && shown.length > 0 ? `${shown.length} ${shown.length === 1 ? "thing" : "things"} found` : ""}</p>
            {room ? <>
                <PlaceHead place={room} currency={currency} onLeave={leaveRoom} onMove={() => setDialog({ kind: "move", place: room })} onRename={() => setDialog({ kind: "rename", place: room })} onCopy={() => void copyPlace(room)} onPrint={() => void printPlace(room)} />
                <ThingList rows={[...room.things, ...room.gone]} today={today} narrowed={`in ${room.key || "nowhere"}`} version={version} openId={wide ? openId : null} onOpen={(r, keyboard) => openThing(r.id, keyboard)} onBack={(r) => void isBack(r)} />
              </>
              : onPlaces ? <PlaceCards places={places} currency={currency} version={version} onOpen={(key) => { otherName.current = null; setRoom(key); }} />
              : shown.length === 0
              ? <EmptyPanel size="compact" icon="search" announce title={query.trim() ? `Nothing fits “${query.trim()}”` : "Nothing fits"} action={{ label: "Show all things", onClick: () => { setQuery(""); setPlace(""); setFilter(undefined); } }}
                  secondary={query.trim() ? { label: `Add “${cut(query.trim(), 30)}”`, icon: "plus", haspopup: "dialog", onClick: () => setDialog({ kind: "add", start: { brief: true, name: query.trim(), ...(place ? { place } : {}) } }) } : undefined} />
              : <ThingList rows={shown} today={today} narrowed={narrowed} version={version} openId={wide ? openId : null} onOpen={(r, keyboard) => openThing(r.id, keyboard)} onBack={(r) => void isBack(r)} />}
            {example && <ExampleLine onRemove={() => void remove(example)} />}
          </>}
        </div>}
      {wide && shownPage && (
        // Escape puts the thing away, as it does the sheet a narrow pane shows it in.
        <aside ref={beside} tabIndex={-1} class="bl-beside" aria-label={shownName} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) closePage(); }}>
          <BesideCard id={open?.id ?? sharedKey ?? ""}><header class="bl-beside-head"><h2>{shownName}</h2><IconButton icon="x" label="Close" onClick={closePage} /></header>{shownPage}</BesideCard>
        </aside>
      )}
      {!wide && shownPage && <Sheet title={shownName} width={420} scrim onClose={closePage}>{shownPage}</Sheet>}
      {more && <Popover x={more.x} y={more.y} width={MORE_WIDTH} label="More" onClose={() => setMore(null)}>
        <MenuItem icon="shield" onClick={() => { setMore(null); setDialog({ kind: "insurance" }); }}>For insurance</MenuItem>
        <MenuItem icon="image" onClick={() => { setMore(null); pickReceipt((ask) => mini.intents.send(ask), (m) => failed(new Error(m))); }}>Add from a receipt</MenuItem>
        <MenuItem icon="upload" onClick={() => { setMore(null); setDialog({ kind: "import" }); }}>Import</MenuItem>
        <MenuItem icon="download" onClick={() => { setMore(null); setDialog({ kind: "export" }); }}>Export</MenuItem>
        <MenuItem icon="globe" sub={currency} onClick={() => { setMore(null); setDialog({ kind: "currency" }); }}>Currency</MenuItem>
        <MenuItem icon="bell" sub={morning.on ? clockText(morning.at) : undefined} onClick={() => { setMore(null); setDialog({ kind: "morning" }); }}>Remind me in the morning</MenuItem>
        {(list?.deleted ?? 0) > 0 && <MenuItem icon="trash" onClick={() => { setMore(null); setDialog({ kind: "deleted" }); }}>Deleted things</MenuItem>}
      </Popover>}
      {dialogs}
      <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} />
    </main>
  );
}
