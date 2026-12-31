import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useKeepFocus } from "./keepFocus";
import type { ComponentChildren, ComponentType, RefObject } from "preact";
import { Banner, Button, Chip, ChipGroup, Dialog, Icon, IconButton, MenuItem, Popover, Segmented, Skeleton, TextArea, inProjectFirst, inProjectLabel, motionLevel, pointerKind, useListMotion, useProjectHere, ToastStack, shortcutTitle, gridStep, useMakesRoom } from "@mini/kit";
import { draftOf } from "../core/blueprints";
import { HOME_STARTERS, SURPRISES, WORK_STARTERS, surprise } from "../core/examples";
import { APP_IDEAS, type OfferedIdea } from "../core/appIdeas";
import { neverMade } from "../core/neverMade";
import type { ProjectInfo } from "../core/persist";
import { type AppMark, faceFrom } from "../core/appIcon";
import { type AppsOrder, NO_PREFS, type StartPrefs, withOrder, withPin } from "../core/startPrefs";
import type { AppPicture } from "../core/pictures";
import { groupWays, wayLabel, waysCount } from "../core/ways";
import type { Draft } from "../core/types";
import type { ModelStatus } from "../core/app/model";
import { rowOf } from "../core/sideRows";
import { copyText } from "@mini/kit/src/copyText";
import { FaceTile } from "./AppFace";
import { useEnterSend } from "./useEnterSend";
import { useReplace } from "./useReplace";
import type { SeedOffer } from "../core/seed";
import { SeedOffers } from "./SeedCard";
import { AppIdeaCard } from "./AppIdeas";
import { StarterPicture } from "./StarterPictures";
import { READY, READY_CARDS } from "../core/ready";
import { ReadyChoice, useReadyChoice } from "./ReadyChoice";
import { drawFrame } from "./repaint";
import type { ReadyShelfProps } from "./ReadyShelf";
import type { OwnStarters, TeamStarters } from "./useStarters";
import { type OwnStartProps, useOwnStart } from "./OwnStart";
import { type SheetStartProps, useSheetStart } from "./SheetStart";
import { KeysDialog, START_KEYS } from "./WorkingSheets";
import { agoInside } from "./when";

/** Whether the person has worked on this draft, so Start offers "Continue <name>": a saved project, or a blueprint they changed. */
export function hasRecentWork(d: Draft): boolean {
  if (d.projectId !== undefined || d.app || d.visual || d.addon) return true;
  return JSON.stringify(d) !== JSON.stringify(draftOf(d.blueprint));
}

/** The name a kept app is shown with: its own, or what was asked for while there is no app yet. */
export const appName = (p: Pick<ProjectInfo, "name" | "ask">): string => p.name.trim() || p.ask || "Untitled app";

/** "Edited 5 min ago", "Edited yesterday", "Edited Dec 3", from the kit's `ago`. */
export function editedAgo(at: number, now = Date.now()): string {
  return `Edited ${agoInside(at, now)}`;
}

/** How long an app counts as new on Start: a day from when it was first kept. */
export const NEW_FOR_MS = 24 * 60 * 60_000;
/** Whether to mark an app "New" on Start: it was first kept within the last day. */
export const isNewApp = (a: Pick<ProjectInfo, "createdAt">, now = Date.now()): boolean =>
  typeof a.createdAt === "number" && now - a.createdAt >= 0 && now - a.createdAt < NEW_FOR_MS;

/** The full time an app was last changed, for the tooltip on "Edited 5 min ago": "Last edited Thursday, 17 December 2026 at 14:32". */
export function editedOn(at: number): string {
  try {
    return `Last edited ${new Date(at).toLocaleString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" })}`;
  } catch { return "Last edited"; }
}

const IDEAS: ReadonlySet<string> = new Set([...[...WORK_STARTERS, ...HOME_STARTERS, ...APP_IDEAS].map((x) => x.text), ...SURPRISES]);

/** The line under the describe box: how to send; for a word or two, a nudge to say more; for an idea as it came, that it can be changed. `touch`: a finger has no Shift+Enter, so the button is named instead. */
export function startHint(text: string, offers: readonly SeedOffer[] = [], touch = pointerKind() === "coarse"): string {
  if (IDEAS.has(text.trim()) || offers.some((o) => o.words === text.trim())) return "Change any of it first, or make it as it is";
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return words > 0 && words < 4
    ? "A few more words help: what it keeps track of, or who it's for"
    : touch ? "Tap Make it when you are ready" : "Enter to make it, Shift+Enter for a new line";
}

export interface StartScreenProps {
  /** What is in the box when Start opens (a suggestion Builder was opened with). */
  initial?: string;
  /** Where what is in the box is kept while Start is closed. Absent: it goes with Start. `kept`: what was in it before Mini closed. */
  words?: { get: () => string | undefined; set: (text: string) => void; kept?: string };
  /** The same for the form of "Your own list" (core/typedWords.ts). */
  listWords?: OwnStartProps["words"];
  /** The name of the draft to go back to, or undefined when there is none. */
  recent?: string;
  /** The app that is open now, when it is one of `apps`: its card comes first, marked, and pressing it goes on with it. */
  openId?: string;
  /** The person's model, or null while it is being looked up. */
  model: ModelStatus | null;
  onSend: (ask: string) => void;
  onContinue: () => void;
  /** Ideas made from the apps on this Mini (core/appIdeas.ts): each takes the place of a starter. */
  appIdeas?: readonly OfferedIdea[];
  /** Mini's "Connect a model" sheet (Settings › Models in an older Mini). Absent outside Mini, where the line has no action. */
  onChooseModel?: () => void;
  /** Builder's page in the Library, where its model grant lives. Absent outside Mini. */
  onOpenPermissions?: () => void;
  /** The person's kept apps, newest first; null while they are read. Absent: the "Your apps" list is not shown. */
  apps?: readonly ProjectInfo[] | null;
  /** Each app's own icon and colour, by app id. An app with neither shows its first letter. */
  marks?: Readonly<Record<string, AppMark>>;
  /** The kept apps this Mini has installed. */
  inMini?: ReadonlySet<string>;
  /** Open an installed app itself, not in Builder. */
  onOpenInMini?: (id: string) => void;
  /** App pictures (Labs): each app's own first screen, by app id. Absent: the lab is off. */
  pictures?: Readonly<Record<string, AppPicture>>;
  /** Other ways kept together (Labs): copies made with Try another way sit under the app they came from. */
  ways?: boolean;
  onOpenApp?: (id: string) => void;
  /** Opens Name and icon for an app. */
  onNameApp?: (id: string) => void;
  /** Keeps a copy of the app as a new app of its own; the one it came from does not change. */
  onDuplicateApp?: (id: string) => void;
  /** Move or copy the app to another workspace: Mini's own window asks which. Absent: it is switched off, or there is no other. */
  onCarryApp?: (id: string) => void;
  onDeleteApp?: (id: string) => void;
  /** Clears the apps whose first version never came, all at once. */
  onClearNeverMade?: () => void;
  /** The order of "Your apps" and the apps pinned to its top, and a way to change them. Absent: they last while Start is open. */
  prefs?: StartPrefs;
  onPrefs?: (change: (now: StartPrefs) => StartPrefs) => void;
  /** Which style the app is made in (Styles.tsx), in the box's foot. */
  style?: ComponentChildren;
  /** Opens a ready-made app as a new app of the person's own (core/ready). Absent: a starter only fills the box. */
  onUseReady?: ReadyShelfProps["onUse"];
  /** A ready-made page as this place has it, to try in the list of them. */
  dress?: (html: string) => string;
  /** Starters the person kept of their own apps, in the same list. */
  starters?: OwnStarters;
  /** Starters shared with the person's organisation, in the same list. */
  teamStarters?: TeamStarters;
  /** Keeps an app as one of them. */
  onKeepStarter?: (id: string) => void;
  /** The list of all ready-made apps, opened from outside Start (Mini's launcher): on one of them, or on all. A new `key` opens it again. */
  shelf?: { key: number; id?: string };
  /** It was opened, so the next time Start opens it does not. */
  onShelf?: () => void;
  theme?: "light" | "dark";
  /** Makes an app from a spreadsheet, with its rows beside it (ui/SheetStart.tsx). Absent: Start takes no file. */
  onUseSheet?: SheetStartProps["onMake"];
  /** Makes an app from a list of fields (ui/OwnStart.tsx). Absent: Start does not offer it. */
  onUseOwn?: OwnStartProps["onMake"];
  /** The apps that teammates show while they make them (ui/TeamShelf.tsx), under "Your apps". */
  team?: ComponentChildren;
  /** The apps that were moved to another workspace (ui/useMovedApps.tsx), under Your apps. */
  away?: ComponentChildren;
  /** What the team already has that is like the words in the box (ui/TeamSame.tsx), right under it. */
  same?: (text: string) => ComponentChildren;
  /** The other ways to begin that are switched on in Labs, like Set up by talking: each opens a page of its own. */
  moreWays?: readonly { label: string; icon: string; open: () => void }[];
  /** Opens the template picker (the studio's "What are you making?" sheet). */
  onTemplate?: () => void;
  /** A problem with the list (opening, renaming or deleting an app), in plain words. */
  notice?: string;
  /** What the person can do about it. */
  noticeAct?: { label: string; run: () => void };
  /** Said at the top while Builder's storage fails (ui/StorageNote.tsx). The list may then lack apps that are still kept, so it does not say that there are none. */
  trouble?: ComponentChildren;
  /**
   * Where the words in the box came from, when another app sent them (Make an app from this in Canvas or Creative): a small
   * note by the box, with the way back to that app when there is one, that the person can dismiss.
   */
  origin?: { text: string; icon: string; back?: string; onBack?: () => void; action?: { label: string; onClick: () => void }; onDismiss: () => void; trail?: ComponentChildren };
  /**
   * The project the app is for (Labs: Projects, core/forProject.ts), in the place of `origin` and never beside it. What is made goes in it.
   * `about` is what the project is for, when Mini sent it: it goes along with the words unless the person leaves it out.
   */
  forProject?: { name: string; color: string; about?: string; onLeaveOut?: () => void; onDismiss: () => void };
  /** Make an app from a sketch (Trail, Labs; ui/ArrivedSketch.tsx): the screen drawn on the board, under the note. */
  sketch?: ComponentChildren;
  /** Make an app from this (Labs; ui/SeedCard.tsx): what another app handed over, above the box, and the apps that suit it, under it. */
  seed?: { card: ComponentChildren; offers: readonly SeedOffer[]; /** It is a table: its card (ui/SeedSheet.tsx) stands in the place of all of these, and of the box. */ table?: ComponentChildren };
  /** The open app or a change to it was cut off (core/app/unfinished.ts): what it was, and the way on. */
  cutOff?: { text: string; onGoOn: () => void; onDiscard: () => void };
  /** Why a send from another app was not filled in, in plain words. */
  problem?: string;
  onDismissProblem?: () => void;
}

/** The pictures of what you can make, each a button. `titled`: pressing one puts its words in the box, and the title says which. */
function StarterCards({ onPick, titled, aria, ideas = [], onIdea }: { onPick: (ex: (typeof WORK_STARTERS)[number], from: HTMLElement) => void; titled?: boolean; aria?: (ex: (typeof WORK_STARTERS)[number]) => Record<string, unknown>; ideas?: readonly OfferedIdea[]; onIdea?: (text: string, from: HTMLElement) => void }) {
  return (
    <ul class="bd-start-cards">
      {ideas.map((idea) => <AppIdeaCard key={idea.label} idea={idea} onPick={(from) => onIdea?.(idea.text, from)} />)}
      {WORK_STARTERS.slice(0, WORK_STARTERS.length - ideas.length).map((ex) => (
        <li key={ex.label}>
          <button type="button" class="bd-start-card" data-picture={ex.picture} title={titled ? ex.text : undefined} onClick={(e) => onPick(ex, e.currentTarget)} {...aria?.(ex)}
            aria-labelledby={`bd-start-${ex.picture}`} aria-describedby={`bd-start-${ex.picture}-gives`}>
            <StarterPicture name={ex.picture} />
            <span class="bd-start-card-name"><span class="bd-start-card-icon"><Icon name={ex.icon} size={12} /></span><span id={`bd-start-${ex.picture}`}>{ex.label}</span></span>
            <span id={`bd-start-${ex.picture}-gives`} class="bd-start-card-gives muted small">{ex.gives}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The first screen (build plan §2 Start): one question, one box, starters for work, and the apps the person already made. */
export function StartScreen(p: StartScreenProps) {
  const { initial = "", recent, model, onSend, onContinue, onChooseModel, onOpenPermissions } = p;
  const noModel = model?.access === "none";
  const [text, setText] = useState(() => p.words?.get() ?? (initial || p.words?.kept || ""));
  const words = useRef(p.words);
  words.current = p.words;
  useEffect(() => { words.current?.set(text); }, [text]);
  // Read a moment after Start opened: an empty box takes them.
  useEffect(() => { const kept = p.words?.kept; if (kept) setText((now) => now || kept); }, [p.words?.kept]);
  const send = () => {
    const ask = text.trim();
    if (ask) onSend(ask);
  };
  const boxRef = useEnterSend(send);
  const [moreIdeas, setMoreIdeas] = useState(false);
  const ideas = useRef<HTMLElement>(null);
  useMakesRoom(ideas, moreIdeas ? "more" : "", ":scope > .bd-start-chips");
  // The open app is a card under Your apps. Continue is for work that has no card: a draft with no app yet, or one not in the list.
  const openCard = p.openId !== undefined && p.apps?.some((a) => a.id === p.openId) === true;
  const resume = recent !== undefined && !openCard && !(p.openId !== undefined && p.apps === null);
  // The one next step is typing, so the box has focus when Start opens and a keyboard user can begin at once.
  useEffect(() => { boxRef.current?.querySelector("textarea")?.focus({ preventScroll: true }); }, [boxRef]);
  // "?" anywhere outside a text field shows Start's keys.
  const [keysOpen, setKeysOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey || typingIn(e.target)) return;
      e.preventDefault();
      setKeysOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // An idea, Clear and "Make “…”" take the place of what is in the box; the person's own words can be put back.
  const { replace: fill, undo: putBack } = useReplace(text, setText, boxRef, (was) => !IDEAS.has(was.trim()) && !p.seed?.offers.some((o) => o.words === was.trim()));

  // A starter that is a finished app asks which the person wants: that app, or its words in the box.
  const choice = useReadyChoice(p.onUseReady, fill, (id) => openShelf(id));
  const sheet = useSheetStart(p.onUseSheet && { onMake: p.onUseSheet, words: text, onWords: fill, prominent: noModel, ...(model?.access === "ready" ? { onAsk: onSend } : {}) });
  const own = useOwnStart(p.onUseOwn && { onMake: p.onUseOwn, prominent: noModel, ...(p.listWords ? { words: p.listWords } : {}) });
  // A file that is dropped meanwhile has its own card, and this one comes back when that is closed.
  const table = !sheet.step && p.seed?.table;
  const ways = table ? null : sheet.step || own.step || <div class="bd-start-ways">{sheet.entry}{own.entry}
    {p.moreWays?.map((w) => <div key={w.label} class="bd-sheet-in"><Button kind="ghost" size="sm" icon={w.icon} onClick={w.open}>{w.label}</Button></div>)}</div>;
  // With no model a press makes the ready-made app at once: there is nothing to choose. A second press waits for the first.
  const making = useRef(false);
  const useReady = (id: string) => {
    if (making.current) return;
    making.current = true;
    void p.onUseReady?.(id).finally(() => { making.current = false; });
  };

  // All of the ready-made apps (ui/ReadyShelf.tsx), read when it is opened.
  const [shelf, setShelf] = useState<{ id?: string } | null>(null);
  const [Shelf, setShelfView] = useState<ComponentType<ReadyShelfProps> | null>(null);
  const openShelf = (id?: string) => {
    setShelf(id ? { id } : {});
    if (!Shelf) import("./ReadyShelf").then((m) => setShelfView(() => m.ReadyShelf), () => setShelf(null));
  };
  useEffect(() => { if (p.shelf && p.onUseReady) { openShelf(p.shelf.id); p.onShelf?.(); } }, [p.shelf?.key]);
  const seeAll = p.onUseReady && <Button kind="ghost" size="sm" haspopup="dialog" label="See all ready-made apps" onClick={() => openShelf()}>See all</Button>;

  // Your apps: a renamed app keeps the keyboard; a deleted one hands it to the app that took its place, or to the box above.
  // Watched from here, since the list itself goes with the last app.
  const start = useRef<HTMLElement>(null);
  useKeepFocus(start, ({ row, at }) => {
    const rows = start.current?.querySelectorAll<HTMLElement>(".bd-app") ?? [];
    return (row ?? rows[Math.min(at, rows.length - 1)])?.querySelector<HTMLElement>(".bd-app-open") ?? start.current?.querySelector<HTMLElement>(".bd-start-box textarea");
  }, { rows: ".bd-app", only: ".bd-app" });
  return (
    <main ref={start} class="bd-start" aria-labelledby="bd-start-h">
      <div class="bd-start-col">
        <div class="bd-start-intro">
          <h1 id="bd-start-h" class="bd-start-h">{table ? "Your table as an app" : p.seed ? "What should it become?" : "What do you want to make?"}</h1>
          <p class="bd-start-sub muted">{table ? "This is what was found in it. Change what is not right." : p.seed ? "Pick one below, or say it in your own words." : noModel && p.onUseReady ? "Pick a way to start. You get an app you can try straight away." : "Say it in a sentence. You get an app you can try straight away."}</p>
        </div>
        {p.problem && (
          <Banner tone="warn" role="status" title={p.problem}
            action={p.onDismissProblem && <Button size="sm" onClick={p.onDismissProblem}>Dismiss</Button>} />
        )}
        {p.cutOff && !p.trouble && (
          <Banner tone="info" role="status" title={p.cutOff.text}
            action={<span class="bd-start-cut"><Button size="sm" onClick={p.cutOff.onGoOn}>Go on</Button><Button kind="ghost" size="sm" onClick={p.cutOff.onDiscard}>Discard</Button></span>} />
        )}
        {/* One of these at a time, the one that can cost the person their work first. */}
        {p.trouble}
        {noModel && ways}
        {noModel && !table && p.onUseReady && (
          <section class="bd-start-ideas" aria-labelledby="bd-start-ready-h">
            <div class="bd-start-ideas-head"><h2 id="bd-start-ready-h" class="bd-start-cap muted small">Start with one that is ready to use</h2>{seeAll}</div>
            <StarterCards onPick={(ex) => useReady(READY_CARDS[ex.picture])} />
          </section>
        )}
        {!p.trouble && !table && model?.access === "denied" && (
          <Banner tone="warn" role="status" title="Builder isn't allowed to use a model yet."
            action={onOpenPermissions && <Button size="sm" onClick={onOpenPermissions}>Open permissions</Button>}>
            {model.message}
          </Banner>
        )}
        {p.origin && (
          <div class="bd-start-origin" role="note">
            {/* Trail (Labs, core/trail.ts): the whole path the words came by, in place of "From X: title"; its chips are the ways back. */}
            {p.origin.trail ? <span class="bd-start-origin-text bd-trail">{p.origin.trail}</span> : <>
              <Icon name={p.origin.icon} size={14} />
              <span class="bd-start-origin-text ell">{p.origin.text}</span>
              {p.origin.back && p.origin.onBack && <Button kind="ghost" size="sm" onClick={p.origin.onBack}>{p.origin.back}</Button>}
            </>}
            {p.origin.action && <Button kind="ghost" size="sm" onClick={p.origin.action.onClick}>{p.origin.action.label}</Button>}
            <IconButton icon="x" size={14} label="Dismiss where this came from" onClick={p.origin.onDismiss} />
          </div>
        )}
        {p.origin && p.sketch}
        {!p.origin && p.forProject && <ForProjectNote {...p.forProject} toBox={() => boxRef.current?.querySelector("textarea")?.focus({ preventScroll: true })} />}
        {table || p.seed?.card}
        {noModel && !table && <p class="bd-start-model muted small">{p.onUseReady ? "Or describe your own. " : ""}Builder needs a model to write it.</p>}
        <div class="bd-start-box" ref={boxRef} hidden={Boolean(table)} onPaste={sheet.onPaste}>
          <TextArea ariaLabel="Describe your app" placeholder="For example, an equipment log that shows who has what and when it is due back" rows={3}
            value={text} onInput={setText} />
          <div class="bd-start-foot">
            {p.style}
            <span class="muted small bd-start-hint" aria-live="polite">{!noModel ? startHint(text, p.seed?.offers) : text.trim() ? "Connect a model first. Your words stay here." : ""}</span>
            {putBack ? <Button kind="ghost" size="sm" title={shortcutTitle("Put back what you typed", "Mod+Z")} onClick={putBack}>Put back</Button>
              : text && <Button kind="ghost" size="sm" onClick={() => fill("")}>Clear</Button>}
            {/* The button says what a press does: with no model, that is connecting one. It leads once there are words waiting for it. */}
            {noModel && onChooseModel
              ? <Button kind={text.trim() && !sheet.step && !own.step ? "primary" : ""} size="sm" onClick={onChooseModel}>Connect a model</Button>
              : <Button kind={noModel || sheet.step || own.step ? "" : "primary"} size="sm" icon="send" onClick={send} disabled={!text.trim()}>Make it</Button>}
          </div>
        </div>
        {p.seed && !table && !noModel && <SeedOffers offers={p.seed.offers} words={text} onPick={fill} />}
        {!noModel && ways}
        {p.same?.(text)}
        {/* An idea only fills the box, which needs a model: until there is one, its picture makes the ready-made app, above. */}
        {!noModel && !p.seed && <section ref={ideas} class="bd-start-ideas" aria-labelledby="bd-start-ideas-h" data-more={moreIdeas ? "" : undefined}>
          <div class="bd-start-ideas-head">
            <h2 id="bd-start-ideas-h" class="bd-start-cap muted small">{!p.onUseReady ? "Or start from an idea" : p.appIdeas?.length ? "Or start with one of these" : "Or start with a ready-made app"}</h2>
            {seeAll}
            <Button kind="ghost" size="sm" icon="wand" title="Put a random idea in the box" onClick={() => fill(surprise(text))}>Surprise me</Button>
            <Button kind="ghost" size="sm" expanded={moreIdeas} onClick={() => setMoreIdeas(!moreIdeas)}>{moreIdeas ? "Fewer ideas" : "More ideas"}</Button>
          </div>
          <StarterCards titled={!p.onUseReady} aria={(ex) => choice.aria(READY_CARDS[ex.picture])} onPick={(ex, from) => choice.press(READY_CARDS[ex.picture], ex.text, from)}
            ideas={p.appIdeas} onIdea={(text, from) => choice.press(undefined, text, from)} />
          {choice.open && !choice.fromChip && <ReadyChoice {...choice.open} />}
          {moreIdeas && (
            <ChipGroup class="bd-start-chips" label="More ideas">
              {HOME_STARTERS.map((ex) => {
                const ready = READY.find((r) => r.name === ex.label)?.id;
                return (
                  <Chip key={ex.label} title={ex.text} {...(p.onUseReady && ready ? { expanded: choice.open?.ready.id === ready } : {})}
                    onClick={(e: MouseEvent) => choice.press(ready, ex.text, e.currentTarget as HTMLElement, true)}>{ex.label}</Chip>
                );
              })}
            </ChipGroup>
          )}
          {choice.open && choice.fromChip && moreIdeas && <ReadyChoice {...choice.open} />}
        </section>}
        {resume && <Button class="bd-start-continue" onClick={onContinue}>Continue {recent}</Button>}
        {p.apps !== undefined && <YourApps {...p} onMakeFrom={(words) => {
          fill(words);
          boxRef.current?.scrollIntoView?.({ block: "center", behavior: motionLevel() === "full" ? "smooth" : "auto" });
        }} />}
        {p.away}
        {p.team}
        <div class="bd-start-end muted small">
          {p.onTemplate && <button type="button" class="bd-start-end-btn" onClick={p.onTemplate}>Start from a template</button>}
          <button type="button" class="bd-start-end-btn" onClick={() => setKeysOpen(true)}>Keyboard shortcuts <span class="kbd" aria-hidden="true">?</span></button>
        </div>
      </div>
      {shelf && Shelf && p.onUseReady && (
        <Shelf theme={p.theme ?? "light"} {...(shelf.id ? { at: shelf.id } : {})} onUse={p.onUseReady} {...(p.dress ? { dress: p.dress } : {})} {...(p.starters ? { own: p.starters } : {})} {...(p.teamStarters ? { team: p.teamStarters } : {})} onClose={() => setShelf(null)}
          {...(noModel ? {} : { onDescribe: (words: string) => { setShelf(null); fill(words); } })} />
      )}
      {sheet.over}
      {keysOpen && <KeysDialog keys={START_KEYS} onClose={() => setKeysOpen(false)} />}
    </main>
  );
}

/** The project the app is for: one line by the box, and under it, when it goes along, what the project is for, to read or to leave out. */
function ForProjectNote({ name, color, about, onLeaveOut, onDismiss, toBox }: NonNullable<StartScreenProps["forProject"]> & { toBox: () => void }) {
  return (
    <div class="bd-start-for" role="note">
      <div class="bd-start-origin">
        <span class="bd-start-for-dot" aria-hidden="true" style={color ? { background: color } : undefined} />
        <span class="bd-start-origin-text ell" title="What you make goes in this project">For {name}</span>
        <IconButton icon="x" size={14} label={`Don't make it for ${name}`} onClick={() => { onDismiss(); toBox(); }} />
      </div>
      {about && (
        <div class="bd-start-for-about muted small">
          <details>
            <summary>What {name} is for goes along with your words</summary>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
            <p tabIndex={0}>{about}</p>
          </details>
          <Button kind="ghost" size="sm" onClick={() => { onLeaveOut?.(); toBox(); }}>Leave it out</Button>
        </div>
      )}
    </div>
  );
}

const MENU_WIDTH = 200;
/** How many kept apps it takes before "Your apps" offers a search: fewer fit in one look. */
export const APPS_SEARCH_FROM = 4;

/** The apps whose name holds every word of the search, in any case; all of them when the search is empty. */
export function matchApps(apps: readonly ProjectInfo[], query: string): ProjectInfo[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...apps];
  return apps.filter((a) => { const n = appName(a).toLowerCase(); return words.every((w) => n.includes(w)); });
}

/** The apps in the order the person picked: last changed first, or by name from A to Z. */
export function orderApps(apps: readonly ProjectInfo[], order: AppsOrder): ProjectInfo[] {
  return order === "name"
    ? [...apps].sort((a, b) => appName(a).localeCompare(appName(b), undefined, { sensitivity: "base", numeric: true }))
    : [...apps].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** A name cut into plain and matched parts, so the words a search found can be marked; one plain part when nothing matched. */
export function highlightParts(name: string, query: string): { text: string; hit: boolean }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [{ text: name, hit: false }];
  const lower = name.toLowerCase();
  const hit = new Array<boolean>(name.length).fill(false);
  for (const w of words) for (let i = lower.indexOf(w); i !== -1; i = lower.indexOf(w, i + 1)) hit.fill(true, i, i + w.length);
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < name.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.hit === hit[i]) last.text += name[i];
    else parts.push({ text: name[i], hit: hit[i] });
  }
  return parts.length ? parts : [{ text: name, hit: false }];
}

/** Pinned apps first, in the order they already had, then the rest. */
export function pinnedFirst(apps: readonly ProjectInfo[], pins: readonly string[]): ProjectInfo[] {
  const on = new Set(pins);
  return [...apps.filter((a) => on.has(a.id)), ...apps.filter((a) => !on.has(a.id))];
}

/** The app that is open now before all the others, whatever the order or the pins; the rest keep their places. */
export function openFirst(apps: readonly ProjectInfo[], openId: string | undefined): ProjectInfo[] {
  return [...apps.filter((a) => a.id === openId), ...apps.filter((a) => a.id !== openId)];
}

/**
 * Arrow keys move between the apps the way the cards stand on screen (Down goes to the card below, not to the next one along), so
 * a keyboard user can walk them without tabbing past every More button. Up from the top row goes to the search.
 */
function moveAmongApps(e: KeyboardEvent) {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !(e.target instanceof HTMLElement)) return;
  const list = e.currentTarget as HTMLElement;
  const all = [...list.querySelectorAll<HTMLElement>(".bd-app-open")];
  const at = all.indexOf(e.target.closest(".bd-app")?.querySelector<HTMLElement>(".bd-app-open") as HTMLElement);
  if (at < 0) return;
  const to = gridStep(e.key, at, all.length, { rects: all.map((b) => (b.closest(".bd-app") ?? b).getBoundingClientRect()), rtl: getComputedStyle(list).direction === "rtl" });
  if (to === null) return;
  const search = to === at && (e.key === "ArrowUp" || (e.key === "ArrowLeft" && at === 0)) ? list.closest(".bd-apps")?.querySelector<HTMLElement>(".bd-apps-search-in") : null;
  e.preventDefault();
  (search ?? all[to])?.focus();
}

/**
 * The apps are one Tab stop: Tab reaches the card the keyboard was last on (else the first), then that card's own buttons, then
 * what comes after the apps. Set on the buttons themselves, since the kit's icon button has no `tabIndex` of its own.
 */
function useOneCardStop(grid: RefObject<HTMLElement>) {
  const last = useRef<Element | null>(null);
  const mark = () => {
    const cards = [...grid.current?.querySelectorAll(".bd-app") ?? []];
    if (!last.current || !cards.includes(last.current)) last.current = cards[0] ?? null;
    for (const card of cards) for (const b of card.querySelectorAll("button")) b.tabIndex = card === last.current ? 0 : -1;
  };
  useLayoutEffect(mark);
  return (e: Event) => {
    const card = (e.target as Element).closest(".bd-app");
    if (card && card !== last.current) { last.current = card; mark(); }
  };
}

/** Whether a key press happened in a place that takes typing, where "/" is a character and not a shortcut. */
const typingIn = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** The search over the person's apps: a pill with "/" to jump to it from anywhere on Start, and Escape to clear it. */
function AppsSearch({ value, onInput, onPick, count }: { value: string; onInput: (v: string) => void; onPick?: () => void; count?: number }) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || typingIn(e.target)) return;
      e.preventDefault();
      field.current?.focus();
      field.current?.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <label class="bd-apps-search">
      <Icon name="search" size={14} />
      <input ref={field} type="search" class="bd-apps-search-in" aria-label="Search your apps" placeholder={count ? `Search ${count} apps` : "Search apps"} value={value} title="Enter opens the first match"
        onInput={(e) => onInput((e.currentTarget as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return; // Enter and Escape belong to the input method while it is open
          if (e.key === "Escape" && value) { e.preventDefault(); e.stopPropagation(); onInput(""); }
          // Enter opens the first app that matches; Down moves to the list, where Tab and Enter work as usual.
          else if (e.key === "Enter" && value.trim() && onPick) { e.preventDefault(); onPick(); }
          else if (e.key === "ArrowDown") {
            const first = (e.currentTarget as HTMLElement).closest(".bd-apps")?.querySelector<HTMLElement>(".bd-app-open");
            if (first) { e.preventDefault(); first.focus(); }
          }
        }} />
      {value
        ? <IconButton icon="x" size={12} label="Clear search" onClick={() => { onInput(""); field.current?.focus(); }} />
        : <span class="kbd bd-apps-search-key" aria-hidden="true">/</span>}
    </label>
  );
}

/** "Your apps": each kept app with its name and when it was last changed. Open it by pressing it; Name and icon and Delete are in its menu. */
function YourApps({ onMakeFrom, apps, recent, openId, onContinue, onOpenApp, onNameApp, onDuplicateApp, onCarryApp, onKeepStarter, onDeleteApp, onClearNeverMade, notice, noticeAct, trouble, marks, inMini, onOpenInMini, pictures, ways, prefs, onPrefs }: StartScreenProps & { onMakeFrom?: (words: string) => void }) {
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  // Other ways kept together (Labs): which app's copies are shown under it. One family at a time keeps the grid calm.
  // Until the person picks, the family that holds the open app is the one shown, so its card is in sight.
  const [family, setFamily] = useState<string | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<ProjectInfo | null>(null);
  // What Copy name did: the menu that was pressed is gone by then, so a small message says it.
  const [copied, setCopied] = useState<{ at: number; name: string; ok: boolean } | null>(null);
  const copyName = async (a: ProjectInfo) => { const name = appName(a); const ok = await copyText(name); setCopied({ at: Date.now(), name, ok }); };
  const [query, setQuery] = useState("");
  // The open app goes by the name it has on the working screen, which may be ahead of the kept list by a moment.
  const all = apps?.map((a) => (a.id === openId && recent ? { ...a, name: recent } : a)) ?? null;
  const open = (id: string) => { if (id === openId) onContinue(); else onOpenApp?.(id); };
  const unmade = (a: ProjectInfo) => neverMade(a) && !marks?.[a.id];
  const leftOver = all?.filter(unmade).length ?? 0;
  const searchable = (all?.length ?? 0) >= APPS_SEARCH_FROM;
  // The order and the pins are kept by whoever shows Start (ui/useStartPrefs.ts); on its own, Start holds them itself.
  const [own, setOwn] = useState<StartPrefs>(NO_PREFS);
  const { order, pins } = prefs ?? own;
  const change = onPrefs ?? setOwn;
  const setOrder = (o: AppsOrder) => change((now) => withOrder(now, o));
  const togglePin = (id: string) => { const on = !pins.includes(id); change((now) => withPin(now, id, on)); };
  const sorted = all && searchable ? orderApps(matchApps(all, query), order) : all;
  const list = sorted && openFirst(pinnedFirst(sorted, pins), openId);
  // In a project (labs): its apps first, under its name. A search looks through all of them in one list.
  const project = useProjectHere();
  const { inside, rest } = inProjectFirst(list ?? [], query.trim() ? null : project, (a) => rowOf(a.id));
  const grouped = (part: readonly ProjectInfo[]) => (ways ? groupWays(part) : part.map((app) => ({ app, ways: [] as ProjectInfo[] })));
  const mine = grouped(inside), groups = list && [...mine, ...grouped(rest)];
  const waysShown = (g: { app: ProjectInfo; ways: readonly ProjectInfo[] }) => g.ways.length > 0 && (family === undefined ? g.ways.some((w) => w.id === openId) : family === g.app.id);
  // Duplicate, Delete, Undo, a pin and another order are seen to happen: the card comes, goes or travels, and the others follow.
  const grid = useRef<HTMLUListElement>(null);
  const onCard = useOneCardStop(grid);
  useListMotion(grid, (groups ?? []).flatMap((g) => (waysShown(g) ? [g.app.id, `${g.app.id}-ways`] : [g.app.id])), { view: query.trim() });
  // One app's name (or, for another way of an app, its short label), when it was changed, and its More menu.
  const appBody = (a: ProjectInfo, label?: string) => (
    <>
      <button type="button" class="bd-app-open" onClick={() => open(a.id)} {...(label ? { "aria-label": `Open ${appName(a)}` } : {})}>
        <FaceTile face={faceFrom({ id: a.id, name: appName(a), mark: a.mark ?? marks?.[a.id] })} />
        <span class="bd-app-text">
          <span class="bd-app-title">
            <span class="bd-app-name">{label ?? (query.trim()
              ? highlightParts(appName(a), query).map((p, i) => p.hit ? <mark key={i} class="bd-app-hit">{p.text}</mark> : p.text)
              : appName(a))}</span>
            {pins.includes(a.id) && <span class="bd-app-pin" title="Pinned to top. Unpin it from More" aria-label="Pinned"><Icon name="pin" size={12} /></span>}
          </span>
          <span class="bd-app-meta muted small">
            {a.id === openId ? <><span class="bd-app-now">Last open</span>{" "}</> : unmade(a) ? <><span class="bd-app-unmade">Not made yet</span>{" "}</> : !inMini?.has(a.id) && isNewApp(a) && <><span class="bd-app-new">New</span>{" "}</>}
            {inMini?.has(a.id) && <><span class="bd-app-in" title="Installed. Open it from its menu.">In your Mini</span>{" "}</>}
            <span class="bd-app-when" title={editedOn(a.updatedAt)}>{editedAgo(a.updatedAt)}</span>
          </span>
        </span>
      </button>
      {(onNameApp || onDuplicateApp || onDeleteApp) && (
        <IconButton icon="more" label={`More for ${appName(a)}`} haspopup="menu" expanded={menu?.id === a.id}
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setMenu(menu?.id === a.id ? null : { id: a.id, x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
          }} />
      )}
    </>
  );
  // Nothing kept yet: one quiet line, with no heading over it. A problem (an app that could not be opened) is still said.
  if (all?.length === 0) {
    return (
      <div class="bd-apps-none">
        {notice && !trouble && <Banner tone="warn" role="status" title={notice} action={noticeAct && <Button size="sm" onClick={noticeAct.run}>{noticeAct.label}</Button>} />}
        {recent === undefined && !trouble && <p class="muted small">Apps you make are kept here, so you can come back and change them any time.</p>}
      </div>
    );
  }
  return (
    <section class="bd-apps" aria-labelledby="bd-apps-h">
      <div class="bd-apps-head">
        <h2 id="bd-apps-h" class="bd-apps-h">
          Your apps
          {all && all.length > 0 && (
            <span class="bd-apps-count num" aria-label={query.trim() && list ? `${list.length} of ${all.length} apps` : `${all.length} apps`}>
              {query.trim() && list ? `${list.length} of ${all.length}` : all.length}
            </span>
          )}
        </h2>
        {leftOver > 0 && onClearNeverMade && (
          <Button kind="ghost" size="sm" title="Remove what never became an app. You can undo it." onClick={onClearNeverMade}>Clear {leftOver} not made</Button>
        )}
        {searchable && (
          <>
            <Segmented kind="choice" label="Sort apps" value={order} onChange={setOrder}
              items={[{ value: "recent", label: "Recent" }, { value: "name", label: "A–Z" }]} />
            {/* The list changes under the search field, so the count is said: before, nothing was read out as it got shorter. */}
            <span class="sr-only" role="status">{query.trim() && list ? (list.length ? `${list.length} of ${all?.length} apps` : `No apps match “${query.trim()}”.`) : ""}</span>
            <AppsSearch value={query} onInput={setQuery} count={all?.length} onPick={() => { const first = list?.[0]; if (first) open(first.id); }} />
          </>
        )}
      </div>
      {notice && !trouble && <Banner tone="warn" role="status" title={notice} action={noticeAct && <Button size="sm" onClick={noticeAct.run}>{noticeAct.label}</Button>} />}
      {groups === null ? (
        <div class="bd-apps-grid" role="status" aria-label="Loading your apps">
          <Skeleton height={56} />
          <Skeleton height={56} />
        </div>
      ) : groups.length === 0 ? (
        <p class="bd-apps-empty muted">
          No apps match “{query.trim()}”. <Button kind="ghost" size="sm" onClick={() => setQuery("")}>Clear search</Button>
          {onMakeFrom && <Button kind="ghost" size="sm" icon="plus" onClick={() => onMakeFrom(query.trim())}>Make “{query.trim()}”</Button>}
        </p>
      ) : (
        <ul ref={grid} class={pictures ? "bd-apps-grid has-pics" : "bd-apps-grid"} onKeyDown={moveAmongApps} onFocusIn={onCard} onPointerDown={onCard}>
          {groups.map(({ app: a, ways: copies }, i) => {
            const pic = pictures?.[a.id];
            const shown = waysShown({ app: a, ways: copies });
            const part = !mine.length ? "" : i === 0 && project ? inProjectLabel(project) : i === mine.length ? "Other apps" : "";
            return [
            part && <li key={`part-${i}`} class="bd-apps-part"><h3>{i === 0 && <i class="mini-project-dot" style={{ background: project?.color }} aria-hidden="true" />}{part}</h3></li>,
            <li key={a.id} data-flip-key={a.id} class={pic ? "bd-app has-pic" : "bd-app"} style={pic?.accent ? { "--app-accent": pic.accent } : undefined}>
              {/* The picture is only a look at the app: the Open button below stretches over it, so a press anywhere opens. */}
              {pic && (
                <span class="bd-app-pic" aria-hidden="true">
                  <iframe title={`A look at ${appName(a)}`} tabIndex={-1} sandbox="" srcDoc={pic.doc} onLoad={(e) => drawFrame(e.currentTarget)} loading="lazy" referrerpolicy="no-referrer" />
                </span>
              )}
              {appBody(a)}
              {copies.length > 0 && (
                <button type="button" class="bd-app-ways-btn" aria-expanded={shown} aria-controls={`bd-ways-${a.id}`}
                  onClick={() => setFamily(shown ? null : a.id)}>
                  <Icon name="layers" size={12} />{waysCount(copies.length)}
                </button>
              )}
            </li>,
            shown && (
              <li key={`${a.id}-ways`} data-flip-key={`${a.id}-ways`} class="bd-app-ways" id={`bd-ways-${a.id}`}>
                <ul aria-label={`Other ways of ${appName(a)}`}>
                  {copies.map((w) => <li key={w.id} class="bd-app is-way">{appBody(w, wayLabel(w))}</li>)}
                </ul>
              </li>
            ),
            ];
          })}
        </ul>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="App" onClose={() => setMenu(null)}>
          {onOpenInMini && inMini?.has(menu.id) && <MenuItem icon="popout" onClick={() => { const id = menu.id; setMenu(null); onOpenInMini(id); }}>Open the app</MenuItem>}
          {onNameApp && <MenuItem icon="edit" onClick={() => { const id = menu.id; setMenu(null); onNameApp(id); }}>Name and icon…</MenuItem>}
          <MenuItem icon="doc" onClick={() => { const a = all?.find((x) => x.id === menu.id); setMenu(null); if (a) void copyName(a); }}>Copy name</MenuItem>
          <MenuItem icon="pin" onClick={() => { togglePin(menu.id); setMenu(null); }}>{pins.includes(menu.id) ? "Unpin" : "Pin to top"}</MenuItem>
          {onDuplicateApp && !all?.some((a) => a.id === menu.id && unmade(a)) && <MenuItem icon="copy" onClick={() => { const id = menu.id; setMenu(null); setCopied(null); onDuplicateApp(id); }}>Duplicate</MenuItem>}
          {onKeepStarter && all?.find((a) => a.id === menu.id)?.mark && <MenuItem icon="grid" onClick={() => { const id = menu.id; setMenu(null); setCopied(null); onKeepStarter(id); }}>Keep as a starter…</MenuItem>}
          {onCarryApp && all?.find((a) => a.id === menu.id)?.mark && <MenuItem icon="layers" onClick={() => { const id = menu.id; setMenu(null); setCopied(null); onCarryApp(id); }}>Move or copy to another workspace…</MenuItem>}
          {onDeleteApp && (
            <MenuItem icon="trash" danger onClick={() => { setDeleting(all?.find((a) => a.id === menu.id) ?? null); setMenu(null); }}>Delete…</MenuItem>
          )}
        </Popover>
      )}
      {copied && (
        <ToastStack label="Copied name" center items={[{
          id: `copied-${copied.at}`, duration: 4000,
          ...(copied.ok ? { icon: "check", text: `Copied “${copied.name}”` } : { kind: "warn", icon: "warn", text: "Couldn’t copy the name" }),
        }]} onDismiss={() => setCopied(null)} pauseOnHover />
      )}
      {deleting && (
        <Dialog title={`Delete ${appName(deleting)}?`} width={420} alert onClose={() => setDeleting(null)}
          footer={(
            <>
              <Button onClick={() => setDeleting(null)}>Cancel</Button>
              <Button kind="danger" onClick={() => { const id = deleting.id; setDeleting(null); setCopied(null); onDeleteApp?.(id); }}>Delete app</Button>
            </>
          )}>
          <p>This deletes the app and every version of it from Builder. You can undo it for a few seconds after. If you added it to your Mini, that copy stays.</p>
        </Dialog>
      )}
    </section>
  );
}
