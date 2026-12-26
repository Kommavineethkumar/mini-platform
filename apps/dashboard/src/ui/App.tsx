import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, EmptyPanel, Icon, MenuItem, MenuSep, Toast, Toolbar as KitToolbar, ToolbarButton, inShell, SETTLE_SM, Waiting, useSettle } from "@mini/kit";
import { signal } from "@preact/signals";
import { historyKey } from "../core/history";
import { StoreCtx, catalogDrag, editing as editSignal, modal, sending, toBar, weekAhead, weekReview, wrapOpen } from "./ctx";
import { Grid } from "./Grid";
import { ForEveryone, MoreMenu } from "./MoreMenu";
import { DashTabs, goByDigit } from "./DashTabs";
import { SendTile } from "./SendTile";
import { Suggested, cards } from "./Suggested";
import { WrittenForYou } from "./WrittenForYou";
import { SendChecks } from "./SendChecks";
import { ConfirmTile } from "./ActionTile";
import { PinAsk } from "./PinAsk";
import { KeepAdded, NoneHere, useProjectTiles } from "./ProjectTiles";
import { PulseStrip, useSetupAndPulse } from "./Setup";
import { FirstCard } from "./FirstCard";
import { useLazy } from "./lazy";
import { audience } from "./Redacted";
import { labOn } from "../core/labs";
import { fromSharedKey } from "../core/goals";
import { shelfCards } from "../core/suggested";
import { notices } from "../noticesState";
import type { Store } from "../store";
import type { DashWriter } from "../dashWriter";

const loadCatalog = () => import("./Catalog");
const loadGallery = () => import("./Gallery");
const loadBuilder = () => import("./Builder");
const loadNew = () => import("./NewDashboard");
const loadDialogs = () => import("./Dialogs");
const loadChoices = () => import("./ChoicesDialog");
const loadCalm = () => import("./CalmToggle");
const loadLook = () => import("./LookDialog");
const loadWrapUp = () => import("./WrapUpCard");
const loadWeek = () => import("./WeekAheadCard");
const loadReview = () => import("./WeekReviewCard");
const loadTeam = () => import("./TeamToday");
const loadTeamLinks = () => import("./TeamLinksEditor");
const loadSince = () => import("./Since");
const loadNotices = () => import("./Notices");
const loadNotice = () => import("./NoticeDialog");
const loadQuestions = () => import("./Questions");
const loadQuestion = () => import("./QuestionDialog");
const loadDates = () => import("./TeamDates");
const loadDate = () => import("./DateDialog");
const loadGoals = () => import("./Goals");
const loadGoal = () => import("./GoalPanel");
const loadGoalEdit = () => import("./GoalDialog");
const loadDuty = () => import("./DutyDialog");
const loadParts = () => import("./DayPartsLine");

/** Beside the grid the catalog takes nothing from it. In a narrow pane it stands above it (styles.css, 700px) and would push the widgets a person came to change out of sight. */
const besideGrid = (): boolean => { try { return !window.matchMedia("(max-width: 700px)").matches; } catch { return true; } };
/** The catalog panel in edit mode (open by default where it fits beside the grid; "Add widget" shows or hides it). */
export const catalogOpen = signal(besideGrid());

/** Keys closer together than this are words, not commands. */
const WORDS_MS = 700;

/** True when "E" should enter or leave edit mode: a bare E typed outside any text field. */
export function isEditKey(e: KeyboardEvent): boolean {
  if (e.key.toLowerCase() !== "e" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.defaultPrevented || e.isComposing || e.repeat) return false;
  const t = e.target as HTMLElement | null;
  return !t?.closest?.("input,textarea,select,[contenteditable],[contenteditable=''],[role=textbox]");
}

function Toolbar({ store, embedded }: { store: Store; embedded: boolean }) {
  const editing = store.editing.value;
  const fixed = store.fixed.value;
  const startsHere = store.policy.value.startPage === "dashboard";
  // Only what changed (Labs): mounted while editing too (it shows nothing then), so the look it compares with is kept.
  const calmOn = labOn(store.mine.value, "labsCalmboard");
  const calmMod = useLazy(loadCalm, calmOn);
  return (
    <header class="bar" data-mini-region="toolbar" data-mini-region-label="Toolbar">
      {!embedded && <h1>Dashboard</h1>}
      {fixed && <span class="muted org-note" role="note"><Icon name="lock" size={13} /> Your organisation sets this dashboard</span>}
      {!fixed && startsHere && <span class="muted org-note" role="note"><Icon name="info" size={13} /> Your organisation opens Mini here</span>}
      {editing && !fixed && <span class="muted org-note edit-hint" role="note">Drag to move · Shift and drop on a widget to stack · E to finish</span>}
      <span class="grow" />
      {calmOn && calmMod && <calmMod.CalmToggle store={store} />}
      {editing && !fixed ? (
        <KitToolbar roving={false} role="toolbar" label="Edit dashboard" class="bar-btns">
          {store.canUndo.value && <ToolbarButton kind="ghost" icon="undo" title="Undo your last change" keyshortcuts="Meta+Z Control+Z" onClick={() => { store.undo(); if (!store.canUndo.value) toBar(); }}>Undo</ToolbarButton>}
          <ToolbarButton kind="primary" icon="plus" pressed={catalogOpen.value} onClick={() => (catalogOpen.value = !catalogOpen.value)}>Add widget</ToolbarButton>
          <ToolbarButton kind="plain" title="Done (E)" keyshortcuts="E" onClick={() => { store.editing.value = false; void store.flush(); }}>Done</ToolbarButton>
          <EditMore store={store} />
        </KitToolbar>
      ) : (
        <KitToolbar roving={false} label="Dashboard actions" class="bar-btns">
          <ToolbarButton kind="ghost" icon="refresh" label="Refresh all widgets" onClick={() => { store.refreshAll(); void store.loadPulse(); }}>Refresh</ToolbarButton>
          {!fixed && <ToolbarButton kind="plain" icon="edit" title="Edit dashboard (E)" keyshortcuts="E" onClick={() => { store.editing.value = true; }}>Edit</ToolbarButton>}
          {!fixed && !store.pages.several.value && <NewMore />}
          {fixed && noticesHere(store) && (notices(store).canWrite.value || store.datesHidden.value || store.goalsHidden.value) && <FixedMore store={store} />}
        </KitToolbar>
      )}
    </header>
  );
}

/** With one dashboard there is no row of them yet: this is where a second one starts. */
function NewMore() {
  return (
    <MoreMenu label="More" menu="More for your Dashboard">{(pick) => (
      <>
        <MenuItem icon="plus" onClick={pick(() => { modal.value = { t: "new-dashboard" }; })}>New dashboard…</MenuItem>
        <MenuItem icon="layers" onClick={pick(() => { modal.value = { t: "presets" }; })}>Change the layout…</MenuItem>
      </>
    )}</MoreMenu>
  );
}

/** How long a toast stays: longer when it offers Undo, and as long as the pointer or the keyboard is on it. */
const TOAST_MS = 4200, OFFER_MS = 8000;

function ToastLine({ store }: { store: Store }) {
  const offer = store.toastOffer.value, undo = store.toastUndo.value;
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return;
    const h = setTimeout(() => { store.toastText.value = undefined; }, offer || undo ? OFFER_MS : TOAST_MS);
    return () => clearTimeout(h);
  }, [held, offer, undo]);
  const act = () => { const tile = store.history.value[offer ?? "undo"].at(-1)?.tile; if (offer === "redo") store.redo(true); else store.undo(true); if (!tile) toBar(); };
  const own = undo && (() => { store.toastText.value = undefined; toBar(); undo(); });
  return (
    <div class="toast-pos" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocusIn={() => setHeld(true)} onFocusOut={() => setHeld(false)}>
      <Toast text={store.toastText.value} icon={store.toastIcon.value} {...(own ? { action: "Undo", onAction: own } : offer ? { action: offer === "undo" ? "Undo" : "Redo", onAction: act } : {})} />
      <KeepAdded store={store} />
    </div>
  );
}

/** Notices, questions, the team's dates and its goals show in a team workspace on every dashboard, also one the organization fixed: that is where everyone looks. */
const noticesHere = (store: Store): boolean => Boolean(store.doc.value && store.orgWorkspace());

/** On a dashboard the organization set there is neither Team today nor Edit, so a notice, a question, a date or a goal for everyone starts here. */
function FixedMore({ store }: { store: Store }) {
  return <MoreMenu label="More" menu="More for this dashboard">{(pick) => <><ForEveryone store={store} pick={pick} /><ShowHidden store={store} pick={pick} /></>}</MoreMenu>;
}

/** The way back for the team's dates and goals, once the person hid them. */
function ShowHidden({ store, pick }: { store: Store; pick: (fn: () => void) => () => void }) {
  return (
    <>
      {store.datesHidden.value && <MenuItem icon="cal" onClick={pick(() => { store.showDates(true); store.say("If your team has dates coming up, they show on your Dashboard again."); })}>Show Coming up</MenuItem>}
      {store.goalsHidden.value && <MenuItem icon="flag" onClick={pick(() => { store.showGoals(true); store.say("If your team has goals, they show on your Dashboard again."); })}>Show Team goals</MenuItem>}
    </>
  );
}

/** Team today belongs to a team workspace, on a dashboard that is the person's own to arrange. */
const teamHere = (store: Store): boolean => Boolean(store.doc.value && !store.fixed.value && store.orgWorkspace());

/** The Editing bar's ⋯ menu: the dialogs that are not needed on every edit. It lives only while Editing, so leaving closes it. */
function EditMore({ store }: { store: Store }) {
  const open = (m: NonNullable<typeof modal.value>) => () => { modal.value = m; };
  return (
    <MoreMenu label="More" menu="More dashboard options">{(pick) => (
      <>
        <MenuItem icon="wand" onClick={pick(open({ t: "builder" }))}>Build widget…</MenuItem>
        <MenuItem icon="layers" onClick={pick(open({ t: "presets" }))}>Layouts…</MenuItem>
        <MenuItem icon="download" onClick={pick(open({ t: "io" }))}>Export or import…</MenuItem>
        {weekAhead.value?.hidden && <MenuItem icon="cal" onClick={pick(() => { weekAhead.peek()?.show(); store.say("The week ahead is back at the top of your Dashboard."); })}>Show The week ahead</MenuItem>}
        {weekReview.value?.hidden && <MenuItem icon="note" onClick={pick(() => { weekReview.peek()?.show(); store.say("Your week in review is back at the top of your Dashboard."); })}>Show Your week in review</MenuItem>}
        {teamHere(store) && store.teamHidden.value && <MenuItem icon="users" onClick={pick(() => { store.showTeam(true); store.say("Team today is back at the top of your Dashboard."); })}>Show Team today</MenuItem>}
        {teamHere(store) && <ShowHidden store={store} pick={pick} />}
        {/* Their place is Team today's own menu; while that is hidden, here. */}
        {teamHere(store) && store.teamHidden.value && <ForEveryone store={store} pick={pick} />}
        <MenuSep />
        <MenuItem icon="history" danger onClick={pick(open({ t: "reset" }))}>Reset…</MenuItem>
      </>
    )}</MoreMenu>
  );
}

export function App({ store, writer }: { store: Store; writer?: DashWriter }) {
  const doc = store.doc.value;
  const m = modal.value;
  const showCatalog = Boolean(doc && store.editing.value && !store.fixed.value && catalogOpen.value);
  const catalogMod = useLazy(loadCatalog, showCatalog);
  const galleryMod = useLazy(loadGallery, m?.t === "gallery");
  const builderMod = useLazy(loadBuilder, m?.t === "builder");
  const newMod = useLazy(loadNew, m?.t === "new-dashboard" || m?.t === "page");
  const choicesMod = useLazy(loadChoices, m?.t === "choices");
  const dialogsMod = useLazy(loadDialogs, m?.t === "io" || m?.t === "reset" || m?.t === "presets" || m?.t === "settings");
  const teamLinksMod = useLazy(loadTeamLinks, m?.t === "team-links");
  const noticesOn = noticesHere(store);
  const sinceMod = useLazy(loadSince, noticesOn);
  const noticesMod = useLazy(loadNotices, noticesOn);
  const noticeMod = useLazy(loadNotice, m?.t === "notice" && noticesOn);
  const questionsMod = useLazy(loadQuestions, noticesOn);
  const questionMod = useLazy(loadQuestion, m?.t === "question" && noticesOn);
  const dateMod = useLazy(loadDate, m?.t === "date" && noticesOn);
  const goalMod = useLazy(loadGoal, m?.t === "goal" && noticesOn);
  const goalEditMod = useLazy(loadGoalEdit, m?.t === "goal-edit" && noticesOn);
  const dutyMod = useLazy(loadDuty, m?.t === "duty" && noticesOn);
  // A teammate's key for one of the goals: it opens once this Dashboard is there.
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => { try { return mini.shared?.onOpen?.(setAsked); } catch { return undefined; } }, []);
  useEffect(() => {
    if (!asked || !doc) return;
    const key = fromSharedKey(asked);
    setAsked(null);
    if (key && noticesOn) modal.value = { t: "goal", key }; else store.say("That goal is not in this workspace.", "warn");
  }, [asked, doc, noticesOn]);
  // Look closer (Labs): switched off, or the layout being edited, the large view closes with it.
  const lookOn = m?.t === "look" && labOn(store.mine.value, "labsLookcloser") && !store.editing.value;
  const lookMod = useLazy(loadLook, lookOn);
  useEffect(() => { if (m?.t === "look" && !lookOn) modal.value = null; }, [m, lookOn]);
  // A sheet opened over an offered Undo has its own buttons where the toast would be: the toast goes, Undo stays in the bar.
  useEffect(() => { if (m && (store.toastOffer.value || store.toastUndo.value)) store.toastText.value = undefined; }, [m, store]);
  // Escape leaves edit mode when nothing else is open.
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && store.editing.value && !modal.value && !editSignal.value && !catalogDrag.value && !(e.target as HTMLElement)?.closest?.("input,textarea,select")) store.editing.value = false; };
    // E enters edit mode, and leaves it again, when nothing else is open. In the middle of words, typed with no field to take them,
    // an e is a letter.
    let typed = -Infinity;
    const ed = (e: KeyboardEvent) => {
      const words = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey, going = e.timeStamp - typed < WORDS_MS;
      if (words && (going || e.key.toLowerCase() !== "e")) typed = e.timeStamp;
      if (going) return;
      if (goByDigit(store, e)) { typed = -Infinity; return; }
      if (!isEditKey(e) || !store.doc.value || store.fixed.value || modal.value || editSignal.value || catalogDrag.value) return;
      e.preventDefault();
      if (store.editing.value) { store.editing.value = false; void store.flush(); } else store.editing.value = true;
    };
    // ⌘Z or Ctrl+Z takes the last change back: while editing, or while the toast offers it.
    const un = (e: KeyboardEvent) => {
      const way = historyKey(e), own = store.toastText.value ? store.toastUndo.value : undefined;
      if (way === "undo" && own && !modal.value && !catalogDrag.value) { e.preventDefault(); store.toastText.value = undefined; own(); return; }
      if (!way || modal.value || catalogDrag.value || !(store.editing.value || (store.toastText.value && store.toastOffer.value === way))) return;
      if (way === "undo" ? store.undo() : store.redo()) e.preventDefault();
    };
    window.addEventListener("keydown", k);
    window.addEventListener("keydown", ed);
    window.addEventListener("keydown", un);
    return () => { window.removeEventListener("keydown", k); window.removeEventListener("keydown", ed); window.removeEventListener("keydown", un); };
  }, [store]);
  // Several dashboards: the row of them, and which cards come with the first one only (the day's, the team's and the suggestions).
  const tabsOn = Boolean(doc) && store.pages.several.value, first = store.pages.first.value, shownPage = store.page.value;
  const scroller = useRef<HTMLDivElement>(null), placeOf = useRef(new Map<string, number>());
  // Another dashboard settles where the last one stood, at the place it was left at.
  useSettle(scroller, shownPage, SETTLE_SM);
  useLayoutEffect(() => { const el = scroller.current; if (el && tabsOn) el.scrollTop = placeOf.current.get(shownPage) ?? 0; }, [shownPage]);
  useEffect(() => { if (first) writer?.visible(); sending.value = null; editSignal.value = null; }, [shownPage]);
  useEffect(() => { store.pins.askNew = () => { if (store.fixed.peek()) store.say("Your organisation sets this dashboard, so it can't be changed here.", "info"); else modal.value = { t: "new-dashboard" }; }; }, [store]);
  useSetupAndPulse(store);
  useProjectTiles(store);
  // While the first-run checklist shows, the suggestion shelves wait behind one quiet button: one block at a time.
  const [showShelves, setShowShelves] = useState(false);
  const setupOn = first && !!(store.setup.value && !store.setup.value.dismissed);
  const nSug = shelfCards(cards.value, doc, audience.value).length;
  // Wrap up the day (Labs): never on a dashboard the organization fixed. While its card is open the shelves wait the same way.
  const wrapOn = Boolean(doc && first && !store.editing.value && !store.fixed.value && labOn(store.mine.value, "labsWrapup"));
  const wrapMod = useLazy(loadWrapUp, wrapOn);
  // The week ahead (Labs): the same, and it stays (drawing nothing) while editing, where the bar's menu brings it back once hidden.
  const weekOn = Boolean(doc && first && !store.fixed.value && labOn(store.mine.value, "labsWeekahead"));
  const weekMod = useLazy(loadWeek, weekOn);
  // Your week in review (Labs): the same. While its card is open the other two wait behind one button each, and asking for one folds it.
  const reviewOn = Boolean(doc && first && !store.fixed.value && labOn(store.mine.value, "labsWeekreview"));
  const reviewMod = useLazy(loadReview, reviewOn);
  const reviewOpen = reviewOn && weekReview.value?.open === true, instead = () => weekReview.peek()?.aside();
  // Team today: in a team workspace, unless the person hid it. While the checklist shows it waits behind one button, too.
  const teamOn = teamHere(store);
  useEffect(() => { if (noticesOn) void store.loadTeam(); }, [store, noticesOn]);
  const [teamAnyway, setTeamAnyway] = useState(false);
  const teamShown = teamOn && first && store.teamHidden.value === false && store.setup.value !== null;
  const teamWaits = teamShown && setupOn && !teamAnyway;
  const teamMod = useLazy(loadTeam, teamShown && !teamWaits);
  // The team's dates stand beside it, and wait with it. Hiding the one leaves the other.
  const datesShown = noticesOn && first && store.datesHidden.value === false && store.setup.value !== null && !teamWaits;
  const datesMod = useLazy(loadDates, datesShown);
  const goalsShown = noticesOn && first && store.goalsHidden.value === false && store.setup.value !== null && !teamWaits;
  const goalsMod = useLazy(loadGoals, goalsShown);
  // Since you last looked tells of the parts that are on this Dashboard: false is one the person has off, undefined one that still waits.
  const onIt = (off: boolean | null, shown: boolean) => (off === true ? false : shown || undefined);
  const linksOn = !!doc?.items.some((i) => i.ref.t === "builtin" && i.ref.id === "team-links");
  const here = { notices: true, questions: true, dates: onIt(store.datesHidden.value, datesShown), goals: onIt(store.goalsHidden.value, goalsShown), duties: onIt(store.fixed.value || store.teamHidden.value, teamShown && !teamWaits), links: linksOn || (store.dayParts.on ? undefined : false) };
  // A dashboard for each part of the day (Labs): the line under the tiles, and the clock behind it (so it stays while editing).
  const partsOn = Boolean(doc && store.dayParts.on);
  const partsMod = useLazy(loadParts, partsOn);
  const afterWrap = wrapOn && wrapOpen.value && !showShelves;
  const writtenWaits = afterWrap && nSug === 0 && !!writer?.on.value && writer.proposals().length > 0;
  const holdShelves = first && (setupOn || afterWrap) && !showShelves && nSug > 0;
  // The shell names the app; the title reports the mode or the open sheet.
  const embedded = inShell();
  const [scrolled, setScrolled] = useState(false);
  const activeTitle = m?.t === "gallery" ? "Add widget" : m?.t === "builder" ? (m.edit ? "Edit widget" : "Build widget") : m?.t === "io" ? "Export or import"
    : m?.t === "reset" ? "Reset" : m?.t === "settings" || m?.t === "choices" ? "Widget settings" : m?.t === "team-links" ? "Team links" : m?.t === "notice" ? "Notice" : m?.t === "question" ? "Ask the team" : m?.t === "date" ? "Coming up" : m?.t === "goal" || m?.t === "goal-edit" ? "Team goals" : m?.t === "new-dashboard" ? "New dashboard" : m?.t === "page" ? "Name and look" : m?.t === "duty" ? "Duties" : store.editing.value ? "Editing" : tabsOn ? store.pages.current.name : "Overview";
  useEffect(() => { try { mini.ui?.setTitle?.(activeTitle, "Dashboard"); } catch { /* not hosted */ } }, [activeTitle]);

  return (
    <StoreCtx.Provider value={store}>
      <div data-tone={tabsOn ? store.pages.current.tone : undefined} class={`dash${tabsOn ? " mini-tone" : ""}${store.editing.value ? " is-editing" : ""}${embedded ? " embedded" : ""}`} data-scrolled={scrolled ? "" : undefined}>
        {doc && <Toolbar store={store} embedded={embedded} />}
        {tabsOn && <DashTabs store={store} />}
        <div class="dash-body">
        {showCatalog && catalogMod && <catalogMod.Catalog />}
        <div class="scroll" ref={scroller} {...(tabsOn ? { id: "dash-board", role: "tabpanel", "aria-labelledby": `dash-tab-${shownPage}` } : {})} data-mini-region="content" data-mini-region-label="Dashboard" onScroll={(e) => { const y = (e.currentTarget as HTMLElement).scrollTop; placeOf.current.set(store.page.peek(), y); setScrolled(y > 2); }}>
          {store.loadError.value && <div class="blank-start" role="alert"><EmptyPanel icon="warn" level={2} title="Couldn't load your dashboard" body={store.loadError.value} action={{ label: "Try again", icon: "refresh", onClick: () => void store.load() }} /></div>}
          {noticesOn && sinceMod && <sinceMod.SinceTop store={store} here={here} />}
          {noticesOn && noticesMod && <noticesMod.NoticesTop store={store} />}
          {noticesOn && questionsMod && <questionsMod.QuestionsTop store={store} />}
          {doc && <PulseStrip store={store} />}
          {doc && first && <FirstCard store={store} />}
          {reviewOn && reviewMod && <reviewMod.WeekReviewCard store={store} waits={setupOn} />}
          {wrapOn && wrapMod && <wrapMod.WrapUpCard store={store} setupOn={setupOn} behind={reviewOpen} onAsk={instead} />}
          {weekOn && weekMod && <weekMod.WeekAheadCard store={store} waits={setupOn || reviewOpen || (wrapOn && wrapOpen.value)} onAsk={instead} />}
          {teamWaits && <div class="setup-wrap"><Button size="sm" kind="ghost" onClick={() => setTeamAnyway(true)}>Show Team today</Button></div>}
          {((teamShown && !teamWaits) || datesShown || goalsShown) && (
            <div class="tops">
              {teamShown && !teamWaits && teamMod && <teamMod.TeamTodayCard store={store} pressed={teamAnyway} />}
              {datesShown && datesMod && <datesMod.TeamDatesCard store={store} />}
              {goalsShown && goalsMod && <goalsMod.TeamGoalsCard store={store} />}
            </div>
          )}
          {writtenWaits && <div class="setup-wrap"><Button size="sm" kind="ghost" onClick={() => setShowShelves(true)}>Show suggestions</Button></div>}
          {doc && holdShelves && <div class="setup-wrap"><Button size="sm" kind="ghost" onClick={() => setShowShelves(true)}>{`Show ${nSug} suggestion${nSug === 1 ? "" : "s"}`}</Button></div>}
          {doc && first && !holdShelves && <Suggested store={store} />}
          {doc && first && !holdShelves && !afterWrap && <WrittenForYou store={store} writer={writer} />}
          {!doc ? !store.loadError.value && <Waiting class="boot" role="status"><span class="sr">Loading your dashboard…</span><i class="sk" /><i class="sk" /><i class="sk" /><i class="sk" /><i class="sk" /></Waiting>
            : doc.items.length === 0 && !store.editing.value ? (
              <EmptyPanel class="blank-start" icon="grid" level={2}
                title={store.fixed.value ? "No team widgets are available" : "Your dashboard is empty"}
                body={store.fixed.value ? "The widgets set by your organisation aren't available in this workspace." : "Add widgets from your apps, or build your own."}
                action={store.fixed.value ? undefined : { label: "Add widget", icon: "plus", onClick: () => { store.editing.value = true; catalogOpen.value = true; } }}
                secondary={store.fixed.value ? undefined : { label: "Use the default dashboard", onClick: () => store.resetToDefault() }} />
            ) : <Grid />}
          {doc && <NoneHere store={store} />}
          {partsOn && partsMod && <partsMod.DayPartsLine store={store} />}
          {doc && first && !store.editing.value && <SendChecks />}
        </div>
        </div>
        <div class="sr" aria-live="polite" role="status">{store.announce.value}</div>
        {store.toastText.value && <ToastLine key={store.toastN.value} store={store} />}
        <ConfirmTile />
        <PinAsk />
        {lookOn && lookMod && <lookMod.LookDialog store={store} id={m.id} />}
        {m?.t === "gallery" && galleryMod && <galleryMod.Gallery />}
        {m?.t === "builder" && builderMod && <builderMod.Builder edit={m.edit} seedAction={m.seed?.decl?.action} />}
        <SendTile store={store} />
        {m?.t === "new-dashboard" && newMod && <newMod.NewDashboard />}
        {m?.t === "page" && newMod && <newMod.PageDialog key={m.id} id={m.id} />}
        {m?.t === "io" && dialogsMod && <dialogsMod.IODialog />}
        {m?.t === "reset" && dialogsMod && <dialogsMod.ResetDialog />}
        {m?.t === "presets" && dialogsMod && <dialogsMod.PresetsDialog />}
        {m?.t === "team-links" && teamLinksMod && <teamLinksMod.TeamLinksEditor add={m.add} />}
        {m?.t === "notice" && noticesOn && noticeMod && <noticeMod.NoticeDialog key={m.id ?? "new"} id={m.id} />}
        {m?.t === "question" && noticesOn && questionMod && <questionMod.QuestionDialog key={m.id ?? "new"} id={m.id} />}
        {m?.t === "date" && noticesOn && dateMod && <dateMod.DateDialog key={m.key ?? "new"} id={m.key} />}
        {m?.t === "goal" && noticesOn && goalMod && <goalMod.GoalPanel key={m.key} id={m.key} />}
        {m?.t === "goal-edit" && noticesOn && goalEditMod && <goalEditMod.GoalDialog key={m.key ?? "new"} id={m.key} />}
        {m?.t === "choices" && choicesMod && <choicesMod.ChoicesDialog key={m.id} id={m.id} />}
        {m?.t === "duty" && noticesOn && dutyMod && <dutyMod.DutyDialog key={m.key ?? "new"} id={m.key} />}
        {m?.t === "settings" && dialogsMod && <dialogsMod.SettingsDialog instance={m.instance} add={m.add} />}
      </div>
    </StoreCtx.Provider>
  );
}
