// Settings › Labs as cards (docs/design/labs-page.md): a picture of where each lab shows, what it gives and its switch; a page for each app
// and part of Mini; and a page for each lab with all there is to know before trying it. The switches, the queue that saves them and the
// words on them are the list's own (Labs.tsx), handed down, so both ways of looking say and do the same.
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, Icon, IconButton, SETTLE_SM, Toggle, settle } from "@mini/kit";
import { openPalette } from "../../frame/frames/actions";
import { apps } from "../../state/store";
import { labById, labPlaceOf, type Lab, type LabId } from "../../state/labs";
import { labShelves } from "../../state/labShelves";
import { labShort } from "../../state/labShort";
import { AppIcon } from "../common/ui";
import type { PageProps } from "../common/shell";
import { AppMissing, appIsOff } from "./AppMissing";
import { LabPicture } from "./LabPicture";
import { labApps, labKnow, labSetNames, labWay } from "./labFacts";
import { labPicture } from "./labScenes";
import { labGroupId, labRowId, type LabGroup } from "./labsGroups";
import { labWords } from "./labWords";
import { MoreOptions, Setting, SettingGroup } from "./SettingsUi";
import "./labsExplore.css";

/** Where a person is among the cards, for as long as this window lives: looking at what a lab did and coming back finds the same page. */
export const labsAt = signal<{ place?: string; lab?: LabId }>({});

const VIEW = "mini.labs.view";
export type LabsView = "cards" | "list";
export const readLabsView = (): LabsView => { try { return localStorage.getItem(VIEW) === "list" ? "list" : "cards"; } catch { return "cards"; } };
export const keepLabsView = (v: LabsView): void => { try { localStorage.setItem(VIEW, v); } catch { /* this visit only */ } };

/** A shelf on the first page shows this many; a page of its own shows them all. */
const FEW = 3;
/** What was typed can match many labs of one app: this many of each, then a button for the rest. */
const MANY = 9;

export interface LabsExploreProps {
  parts: readonly LabGroup[];
  apps: readonly LabGroup[];
  /** The groups with what the find field and the chips keep; undefined while nothing is looked for. */
  found?: readonly LabGroup[];
  isOn(lab: Lab): boolean;
  /** Its switch was read. */
  known(lab: Lab): boolean;
  /** The app it needs and this Mini does not have, by name. */
  needs(lab: Lab): string | null;
  flip(lab: Lab, on: boolean): void;
  /** Why it does nothing yet, or did not move, in a few words. */
  trouble(lab: Lab): string | undefined;
  /** Everything the list says under a lab's name. */
  status(lab: Lab): ComponentChildren;
  /** What some labs add under their row while they are on. */
  extras(lab: Lab): ComponentChildren;
  fresh: ReadonlySet<string>;
  tryFirst: readonly Lab[];
  turnedOn: readonly Lab[];
  /** The ones the person turned on, for Turn all off. */
  mine: number;
  allOff(e: MouseEvent): void;
  busy: boolean;
  sets: ComponentChildren;
  onlyOn(): void;
  onlyNew(): void;
  showAll(): void;
  props: PageProps;
}

const many = (n: number) => (n === 1 ? "1 experiment" : `${n} experiments`);
/** Each app and part has a tint of its own, a turn of the accent colour: near its icon's colour for the apps, any other for the rest. */
const TURNS: Record<string, number> = { agent: 165, articles: 285, browser: 0, builder: 45, canvas: 100, capital: 255, creative: 75, dashboard: 20, editor: 300, files: 0, focus: 285, notes: 200, reader: 125, schedule: 350, terminal: 230, voice: 100 };
const turnOf = (place: string): number => { const known = TURNS[place.slice(place.lastIndexOf(".") + 1)]; if (known !== undefined) return known; let h = 0; for (const c of place) h = (h * 31 + c.charCodeAt(0)) % 360; return Math.round(h / 24) * 24; };

export function LabsExplore(p: LabsExploreProps) {
  const { parts, apps: appGroups, found } = p;
  const all = [...parts, ...appGroups];
  const at = labsAt.value, lab = at.lab ? labById(at.lab) : undefined, group = all.find((g) => g.place === (lab ? labPlaceOf(lab) : at.place));
  const box = useRef<HTMLDivElement>(null);
  const came = useRef<LabId | undefined>(undefined);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  // Another page of Labs settles in and starts at its top, with the keyboard on its name; going back finds the card that was opened.
  const key = lab ? `lab:${lab.id}` : group ? `in:${group.place}` : "", was = useRef(key);
  useLayoutEffect(() => {
    if (was.current === key) return;
    const back = !lab && came.current;
    was.current = key;
    if (lab) came.current = lab.id;
    const el = box.current;
    if (!el) return;
    settle(el, SETTLE_SM);
    const card = back ? el.querySelector<HTMLElement>(`[data-lab="${CSS.escape(back)}"]`) : null;
    if (card) { card.scrollIntoView?.({ block: "center" }); card.querySelector<HTMLElement>(".lab-open")?.focus({ preventScroll: true }); came.current = undefined; return; }
    el.closest("[data-page-scroll]")?.scrollTo?.({ top: 0 });
    el.querySelector<HTMLElement>("[data-lab-name]")?.focus({ preventScroll: true });
  }, [key]);

  const lead = (g: LabGroup, size = 20) => <span class="lab-lead" style={{ width: size, height: size }} aria-hidden="true">{g.app ? <AppIcon appId={g.app} name={g.name} size={size} /> : <Icon name={g.icon ?? "box"} size={Math.round(size * 0.8)} />}</span>;
  const groupOf = (l: Lab) => all.find((g) => g.place === labPlaceOf(l));
  const openLab = (l: Lab) => { labsAt.value = { place: at.place, lab: l.id }; };

  const card = (l: Lab, inPlace?: string) => {
    const g = groupOf(l), needs = p.needs(l), on = p.isOn(l), why = p.trouble(l);
    return (
      <article key={l.id} class="lab-card" data-lab={l.id} data-on={on ? "" : undefined} data-away={needs ? "" : undefined} style={{ "--lab-turn": turnOf(g?.place ?? "") }}>
        <div class="lab-card-pic"><LabPicture {...labPicture(l)} />{p.fresh.has(l.id) && <span class="lab-new">New</span>}</div>
        <div class="lab-card-b">
          <h4 class="lab-card-t"><button type="button" class="lab-open" onClick={() => openLab(l)}>{l.name}</button></h4>
          <p class="lab-card-s">{labWords(labShort(l))}</p>
          {why && <p class="lab-card-w" role="alert">{why}</p>}
        </div>
        <div class="lab-card-f">
          <span class="lab-card-g">{needs ? <>Needs {needs}</> : g && g.place !== inPlace ? <>{lead(g, 16)}<span class="t">{g.name}</span></> : on ? "On" : "Off"}</span>
          <Toggle label={l.name} on={on} disabled={!!needs || !p.known(l)} onChange={(to) => p.flip(l, to)} />
        </div>
      </article>
    );
  };
  const cards = (list: readonly Lab[], inPlace?: string) => <div class="lab-cards">{list.map((l) => card(l, inPlace))}</div>;
  const shelf = (id: string, title: string, list: readonly Lab[], sub: string | undefined, right?: ComponentChildren) => list.length > 0 && (
    <section class="lab-shelf-c" data-setting={id} aria-label={title}>
      <div class="lab-shelf-h"><div class="tx"><h3>{title}</h3>{sub && <p>{sub}</p>}</div>{right}</div>
      {cards(list.slice(0, FEW))}
    </section>
  );
  const isAway = (g: LabGroup) => !!g.app && g.labs.every((l) => p.needs(l));
  // A link to a group opens its page, which carries the id a link looks for; a tile that had it too would end the search on the first page.
  const tile = (g: LabGroup) => {
    const on = g.labs.filter(p.isOn).length, news = g.labs.filter((l) => p.fresh.has(l.id)).length;
    return (
      <button key={g.place} type="button" class="lab-tile" data-group={labGroupId(g.place)} style={{ "--lab-turn": turnOf(g.place) }} onClick={() => { labsAt.value = { place: g.place }; }}>
        {lead(g, 28)}<span class="tx"><span class="t">{g.name}</span><span class="s num">{[many(g.labs.length), on ? `${on} on` : "", news ? `${news} new` : ""].filter(Boolean).join(" · ")}</span></span>
      </button>
    );
  };
  const missing = (g: LabGroup) => g.app && isAway(g) && <SettingGroup><AppMissing id={`${labGroupId(g.place)}-app`} appId={g.app} name={g.name} to={g.labs.length === 1 ? "try this experiment" : "try these experiments"} navigate={p.props.navigate} /></SettingGroup>;

  const page = () => {
    if (lab) return <LabPage key={lab.id} p={p} lab={lab} group={group} lead={lead} card={card} />;
    if (found) {
      if (!found.length) return null;
      return found.map((g) => {
        const list = open.has(g.place) || g.labs.length <= MANY + 1 ? g.labs : g.labs.slice(0, MANY);
        return (
          <section key={g.place} class="lab-shelf-c" aria-label={g.name}>
            <div class="lab-shelf-h"><div class="tx"><h3>{lead(g)}{g.name}</h3></div><span class="lab-count num">{g.labs.length}</span></div>
            {cards(list, g.place)}
            {list.length < g.labs.length && <div><Button size="sm" onClick={() => setOpen((o) => new Set(o).add(g.place))}>Show {g.labs.length - list.length} more in {g.name}</Button></div>}
          </section>
        );
      });
    }
    if (group) {
      const on = group.labs.filter(p.isOn).length, shelves = labShelves(group.place, group.labs);
      return (
        <>
          <div class="lab-place" data-setting={labGroupId(group.place)}>
            {lead(group, 40)}
            <div class="tx"><h2 tabIndex={-1} data-lab-name="">{group.name}</h2><p class="num">{many(group.labs.length)}{on ? `, ${on} on` : ""}</p></div>
            {group.app && apps.value.some((a) => a.id === group.app && a.enabled !== false) && <Button onClick={() => p.props.openApp(group.app ?? "")}>Open {group.name}</Button>}
          </div>
          {missing(group)}
          {shelves.map((s) => (
            <section key={s.name ?? ""} class="lab-shelf-c" aria-label={s.name ?? group.name}>
              {s.name && <div class="lab-shelf-h"><div class="tx"><h3>{s.name}</h3></div></div>}
              {cards(s.labs, group.place)}
            </section>
          ))}
        </>
      );
    }
    const here = appGroups.filter((g) => !isAway(g)), away = appGroups.filter(isAway);
    const news = all.flatMap((g) => g.labs).filter((l) => p.fresh.has(l.id));
    return (
      <>
        {shelf("labs-try", "Good ones to try first", p.tryFirst, "Easy to see at work, and easy to turn off again.")}
        {shelf("labs-new", "New", news, "Came with a newer Mini.", news.length > FEW && <Button size="sm" kind="ghost" onClick={p.onlyNew}>See all {news.length}</Button>)}
        {shelf("labs-on", "Turned on", p.turnedOn, p.mine ? `You turned on ${p.mine === 1 ? "1 of these" : `${p.mine} of these`}.` : "Mini came with these on.",
          <div class="lab-shelf-a">
            {(p.mine > 0 || p.busy) && <Button size="sm" busy={p.busy} onClick={p.allOff}>{p.mine === 1 ? "Turn it off" : "Turn all off"}</Button>}
            {p.turnedOn.length > FEW && <Button size="sm" kind="ghost" onClick={p.onlyOn}>See all {p.turnedOn.length}</Button>}
          </div>)}
        <section class="lab-shelf-c" aria-label="Mini apps">
          <div class="lab-shelf-h"><div class="tx"><h3>Mini apps</h3><p>Pick an app to see what it is trying out.</p></div></div>
          <div class="lab-tiles">{here.map(tile)}</div>
          {away.length > 0 && <MoreOptions name="labs-away" summary={`${away.length} ${away.length === 1 ? "app that is" : "apps that are"} not installed${away.some((g) => !!g.app && appIsOff(g.app)) ? " or turned off" : ""}`}><div class="lab-tiles">{away.map(tile)}</div></MoreOptions>}
        </section>
        <section class="lab-shelf-c" aria-label="Parts of Mini">
          <div class="lab-shelf-h"><div class="tx"><h3>Parts of Mini</h3></div></div>
          <div class="lab-tiles">{parts.map(tile)}</div>
        </section>
        {p.sets}
      </>
    );
  };
  return <div ref={box} class="lab-explore">{page()}</div>;
}

/** The way back from a lab, an app's page, or both: over the page, above the find field's place. */
export function LabsBack({ groups }: { groups: readonly LabGroup[] }) {
  const { place, lab } = labsAt.value;
  if (!place && !lab) return null;
  const from = lab && place ? groups.find((g) => g.place === place) : undefined;
  return <div class="lab-backs"><Button kind="ghost" size="sm" icon="left" onClick={() => { labsAt.value = from ? { place } : {}; }}>{from ? from.name : "All experiments"}</Button></div>;
}

function LabPage({ p, lab, group, lead, card }: { p: LabsExploreProps; lab: Lab; group?: LabGroup; lead: (g: LabGroup, size?: number) => ComponentChildren; card: (l: Lab, inPlace?: string) => ComponentChildren }) {
  const on = p.isOn(lab), needs = p.needs(lab), known = p.known(lab);
  const way = labWay(lab, (id) => apps.value.some((a) => a.id === id && a.enabled !== false));
  const touches = labApps(lab), know = labKnow(lab), sets = labSetNames(lab);
  const all = group ? labShelves(group.place, group.labs) : [], order = all.flatMap((s) => s.labs), i = order.findIndex((l) => l.id === lab.id);
  const near = all.find((s) => s.labs.some((l) => l.id === lab.id)), inNear = near?.labs ?? [], from = inNear.findIndex((l) => l.id === lab.id);
  // The ones after it first, so walking on from lab to lab does not show the same three each time.
  const more = [...inNear.slice(from + 1), ...inNear.slice(0, from)];
  const go = (l: Lab | undefined) => { if (l) labsAt.value = { place: labsAt.peek().place, lab: l.id }; };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || (e.target as Element | null)?.closest?.("input, select, textarea, [role=dialog]") || document.querySelector("[aria-modal='true']")) return;
      e.preventDefault();
      labsAt.value = labsAt.peek().place ? { place: labsAt.peek().place } : {};
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const fact = (name: string, what: ComponentChildren) => <div class="lab-fact"><dt>{name}</dt><dd>{what}</dd></div>;
  return (
    <>
      <div class="lab-hero" data-on={on ? "" : undefined} style={{ "--lab-turn": turnOf(group?.place ?? "") }}>
        <div class="lab-hero-pic"><LabPicture {...labPicture(lab)} />{p.fresh.has(lab.id) && <span class="lab-new">New</span>}</div>
        <div class="lab-hero-tx">
          {group && <div class="lab-hero-g">{lead(group)}<span>{group.name}</span></div>}
          <h2 tabIndex={-1} data-lab-name="">{lab.name}</h2>
          <p>{labWords(lab.sentence)}</p>
          {way && <div class="lab-hero-a">
            <Button onClick={(e) => { if (way.kind === "app") p.props.openApp(way.id); else if (way.kind === "palette") openPalette(e as never); else if (way.kind === "library") p.props.navigate("library"); else p.props.navigate("settings", { section: way.section }); }}>
              {way.kind === "app" ? `Open ${way.name}` : way.kind === "palette" ? "Open the command bar" : way.kind === "library" ? "Open the Library" : `Go to ${way.path}`}
            </Button>
          </div>}
        </div>
      </div>
      <SettingGroup>
        <Setting id={labRowId(lab.id)} title={on ? "Turned on" : "Try it"} sub={p.status(lab)} control={<Toggle label={lab.name} on={on} disabled={!!needs || !known} onChange={(to) => p.flip(lab, to)} />} />
        {p.extras(lab)}
      </SettingGroup>
      {(touches.length > 0 || know.length > 0 || sets.length > 0) && (
        <dl class="lab-facts">
          {know.length > 0 && fact("Know first", know.map((k) => <span key={k} class="lab-know"><Icon name="info" size={14} />{k}</span>))}
          {touches.length > 0 && fact(touches.length === 1 ? "App" : "Apps", <span class="lab-touches">{touches.map((a) => <span key={a.id} class="lab-touch"><AppIcon appId={a.id} name={a.name} size={18} />{a.name}</span>)}</span>)}
          {sets.length > 0 && fact("Part of", sets.join(", "))}
        </dl>
      )}
      {more.length > 0 && (
        <section class="lab-shelf-c" aria-label="More like this">
          <div class="lab-shelf-h">
            <div class="tx"><h3>{near?.name && near.name !== "More" ? near.name : `More in ${group?.name}`}</h3></div>
            <div class="lab-shelf-a num"><span class="lab-count">{i + 1} of {order.length}</span><IconButton icon="left" label="The one before" disabled={i <= 0} onClick={() => go(order[i - 1])} /><IconButton icon="right" label="The next one" disabled={i >= order.length - 1} onClick={() => go(order[i + 1])} /></div>
          </div>
          <div class="lab-cards">{more.slice(0, FEW).map((l) => card(l, group?.place))}</div>
        </section>
      )}
    </>
  );
}

/** Nothing has the words, in the cards' own words. */
export function NoCards({ q, some, showAll }: { q: string; some: boolean; showAll: () => void }) {
  return <EmptyPanel icon="wand" title={q ? <>No experiments match “{q}”.</> : "No experiments to show."} body={q ? (some ? "Only some of the experiments are being looked through." : "Try a shorter word, or the name of the app it is in.") : undefined} action={{ label: "Show all experiments", onClick: showAll }} />;
}
