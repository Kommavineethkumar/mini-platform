// biome-ignore-all lint/a11y/useSemanticElements: the results are a grid of rows with a control each, which a table's own parts do not lay out
// biome-ignore-all lint/a11y/useFocusableInteractive: the field keeps the keyboard and points at a row (aria-activedescendant)
// The results of Settings search as a page: every setting the words find, in cards by the place it lives in, each saying what it does and
// what it is now, with its own switch or choice so it can be changed right there. The field beside it (index.tsx `SettingsSearch`) keeps
// the keyboard: arrows move through the rows, Return opens one on its page, and Tab goes on into the switches.
// A Settings too narrow for a page beside the list keeps the short list under the field instead.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, Icon, Kbd, Select, Toggle, formatShortcut, localKeys } from "@mini/kit";
import { openPalette } from "../../frame/frames/actions";
import { SETTINGS } from "../../frame/palette/settingRows";
import { LOCKED_LINE, typedSetting, valueLine, type SettingEntry, type TypedSetting } from "../../frame/palette/settingWords";
import { LABS, type Lab } from "../../state/labs";
import { labTold } from "../../state/labsTold";
import { isRuntimeWindow, paletteSeed } from "../../state/store";
import { AppIcon } from "../common/ui";
import type { PageProps } from "../common/shell";
import { optionLabel } from "../library/AppSettings";
import { labMissing, useFoundFacts, type FoundFacts } from "./foundFacts";
import { findAll, markWords, says, type AppToSearch, type Found, type FoundAll, type FoundPlace } from "./findAll";
import { labWords } from "./labWords";
import { stepIndex, type SearchableSection } from "./search";
import "./foundPane.css";

/** A place shows this many of its settings, then a row for the rest. */
const FEW = 5;
/** Wide enough for the results beside the list: the width under which styles.css puts the list over the page. */
const ROOM = 620;
const DIRECT = "set-found-direct";

/** True while `box` has room for the results beside the list. */
export function useRoomForPage(box: { current: HTMLElement | null }): boolean {
  const [room, setRoom] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => setRoom(el.clientWidth > ROOM);
    look();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(look) : undefined;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  return room;
}

const entryOf = (section: string, row: string | undefined): SettingEntry | undefined => (row ? SETTINGS.find((e) => e.at.section === section && e.at.row === row) : undefined);
/** Can be changed from this window, now. */
const usable = (e: SettingEntry): boolean => e.here?.() !== false && !(e.mainOnly && isRuntimeWindow) && e.value() !== null;
/** Rows whose switch only works once another row is set, so they are changed on their page. */
const ON_ITS_PAGE: ReadonlySet<string> = new Set(["tab-tidy-auto"]);
/** Turning it off throws something away, so it is chosen from a list whose words say so. */
const flips = (e: SettingEntry): boolean => !!e.toggle && !(e.loses && e.toggle.on());

export interface FindState {
  /** The results take the page: something is typed, and there is room beside the list. */
  on: boolean;
  all: FoundAll;
  direct: TypedSetting | null;
  /** The one place shown, when the person picked one. */
  only: string | null;
  setOnly: (id: string | null) => void;
  places: FoundPlace[];
  opened: ReadonlySet<string>;
  openAll: (id: string) => void;
  /** The row the arrow keys are on: an element's id. */
  cur?: string;
  facts: FoundFacts;
  /** A key pressed in the field. True: it was for the results. */
  key: (e: KeyboardEvent) => boolean;
  apply: () => void;
  pick: (f: Found, place: FoundPlace) => void;
}

const shownOf = (p: FoundPlace, only: string | null, opened: ReadonlySet<string>): Found[] => (only === p.id || opened.has(p.id) || p.found.length <= FEW + 1 ? p.found : p.found.slice(0, FEW));

/** Everything the results need, for the words typed. `on` says whether the results have the page. */
export function useFind({ q, on, sections, apps, toast, onPick }: { q: string; on: boolean; sections: readonly SearchableSection[]; apps: readonly AppToSearch[]; toast: PageProps["toast"]; onPick: (f: Found, place: FoundPlace) => void }): FindState {
  // The words are looked for once for each change of them, not on every draw.
  const key = `${q}\n${sections.map((s) => s.value).join()}\n${apps.map((a) => `${a.id}:${a.defs.length}`).join()}`;
  const direct = useMemo(() => { const t = on ? typedSetting(q, SETTINGS, Date.now()) : null; return t?.option && usable(t.entry) && !t.entry.locked?.() ? t : null; }, [key, on]);
  const all = useMemo<FoundAll>(() => (on ? findAll({ sections, apps, labs: LABS, direct }, q) : { places: [], total: 0, near: false }), [key, on]);
  const [only, setOnly] = useState<string | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [sel, setSel] = useState(0);
  useEffect(() => { setSel(0); setOpened(new Set()); setOnly((o) => (o && all.places.some((p) => p.id === o) ? o : null)); }, [q]);
  const places = only ? all.places.filter((p) => p.id === only) : all.places;
  const rows = [...(direct && !only ? [DIRECT] : []), ...places.flatMap((p) => shownOf(p, only, opened).map((f) => f.id))];
  const at = rows.length ? Math.min(sel, rows.length - 1) : -1;
  const cur = rows[at];
  const wanted = places.flatMap((p) => shownOf(p, only, opened).flatMap((f) => ("appId" in f.at ? [f.at.appId] : f.lab?.switch.kind === "app" && !labMissing(f.lab) ? [f.lab.switch.app] : [])));
  const facts = useFoundFacts(on, wanted);

  const apply = async () => {
    if (!direct?.option) return;
    const { entry, option } = direct, was = entry.value(), words = valueLine(entry);
    if ((await entry.set(option.value)) === false) return;
    const says = `${entry.title}: ${option.said ?? option.label}.`;
    if (was !== null && was !== entry.value()) toast(says, { label: "Undo", run: () => { void entry.set(was); toast(`${entry.title} is back to ${words}.`); } });
    else toast(says);
  };
  const onKey = (e: KeyboardEvent): boolean => {
    if (!on || !rows.length) return false;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.altKey) { setSel(stepIndex(at, rows.length, e.key === "ArrowDown" ? 1 : -1)); return true; }
    if (e.key !== "Enter") return false;
    if (cur === DIRECT) { void apply(); return true; }
    // ⌘Return changes the setting where it stands, by the row's own switch or choice; plain Return opens it on its page.
    const row = cur ? document.getElementById(cur) : null;
    if (e.metaKey || e.ctrlKey) {
      const control = row?.querySelector<HTMLElement>(".found-ctl :is([role='switch'], select, button):not(:disabled)");
      if (control?.getAttribute("role") === "switch") control.click(); else control?.focus();
      return !!control;
    }
    for (const p of places) { const f = p.found.find((x) => x.id === cur); if (f) { onPick(f, p); return true; } }
    return false;
  };
  return { on, all, direct, only, setOnly: (id) => { setOnly(id); setSel(0); }, places, opened, openAll: (id) => setOpened((o) => new Set(o).add(id)), cur, facts, key: onKey, apply: () => void apply(), pick: onPick };
}

const settings = (n: number) => (n === 1 ? "1 setting" : `${n} settings`);
/** What a screen reader hears as the results change, and the line under the title. */
export function foundWords({ all, direct }: Pick<FindState, "all" | "direct">): string {
  if (all.say) return all.say;
  if (!all.total) return "No settings match.";
  if (all.near) return `Nothing matches exactly. ${all.total === 1 ? "1 setting comes" : `${all.total} settings come`} close.`;
  return `${settings(all.total)} in ${all.places.length === 1 ? all.places[0]?.label : `${all.places.length} places`}${direct ? ", and one you can set now" : ""}.`;
}

function PlaceIcon({ place, size }: { place: FoundPlace; size: number }) {
  return <span class="found-ic" aria-hidden="true">{place.appId ? <AppIcon appId={place.appId} name={place.label} size={size} /> : <Icon name={place.icon} size={size - 2} />}</span>;
}

/** Beside the results, in the place of the section list: where they are, with how many, to look at one place alone. */
export function FoundPlaces({ find }: { find: FindState }) {
  const { all, only, setOnly } = find;
  if (!all.places.length) return null;
  const row = (id: string | null, label: string, n: number, icon: ComponentChildren) => (
    <button type="button" key={id ?? "all"} class="row found-place" aria-pressed={only === id} onClick={() => setOnly(only === id ? null : id)}>
      {icon}<span class="t">{label}</span><span class="found-n num"><span class="sr-only">, </span>{n}</span>
    </button>
  );
  return (
    <div class="found-places" role="group" aria-label="Show results from">
      {all.places.length > 1 && row(null, "All results", all.total, <span class="found-ic" aria-hidden="true"><Icon name="search" size={14} /></span>)}
      {all.places.map((p) => row(p.id, p.label, p.found.length, <PlaceIcon place={p} size={16} />))}
    </div>
  );
}

function Marked({ text, q }: { text: string; q: string }) {
  return <>{markWords(text, q).map((x, i) => (x.hit ? <mark key={i}>{x.text}</mark> : x.text))}</>;
}

/** Words to try when nothing was found: each is known to find something. */
const TRY = ["Dark mode", "Text size", "Notifications", "Backup", "Passwords", "What the agent can do"];

export function FoundPane({ find, q, setQ, toast }: { find: FindState; q: string; setQ: (q: string) => void; toast: PageProps["toast"] }) {
  const { all, direct, only, places, opened, cur } = find;
  const box = useRef<HTMLDivElement>(null);
  const words = q.trim();
  useLayoutEffect(() => {
    if (!cur) return;
    const row = document.getElementById(cur);
    // The first row brings its card's name and the page's head with it.
    if (row?.dataset.first === "") box.current?.closest("[data-page-scroll]")?.scrollTo?.({ top: 0 });
    else row?.scrollIntoView?.({ block: "nearest" });
  }, [cur]);
  if (!all.total && !direct) {
    return (
      <div class="found" data-none="">
        <h1 class="t-head">Results</h1>
        <EmptyPanel icon="search" title={all.say ?? <>No settings match “{words}”.</>} body={all.say ? "Look for something else, or search all of Mini." : "Try another word, or say what bothers you, like “too bright”."}
          action={{ label: "Search all of Mini", onClick: () => { paletteSeed.value = words; openPalette(); } }}>
          <div class="found-try" role="group" aria-label="Words to try">
            {TRY.map((t) => <button type="button" key={t} class="chip" onClick={() => setQ(t)}>{t}</button>)}
          </div>
        </EmptyPanel>
      </div>
    );
  }
  const first = direct ? undefined : places[0]?.found[0]?.id;
  return (
    <div ref={box} class="found">
      <div class="found-head">
        <div class="found-head-tx">
          <h1 class="t-head">{all.near ? "Close to" : "Results for"} “{words}”</h1>
          <p class="found-sum">{all.near ? `No setting is called that. ${all.total === 1 ? "This one comes" : "These come"} closest.` : foundWords({ all, direct: null })}</p>
        </div>
        <div class="found-keys" aria-hidden="true"><span><Kbd silent>↑</Kbd><Kbd silent>↓</Kbd> choose</span><span><Kbd silent>↵</Kbd> open</span><span><Kbd silent>{formatShortcut("Mod+Enter")}</Kbd> change here</span></div>
      </div>
      <div id="set-found" class="found-list" role="grid" aria-label={all.near ? "Closest settings" : "Matching settings"} aria-multiselectable={false}>
        {direct?.option && !only && <div role="rowgroup"><DirectCard direct={direct} on={cur === DIRECT} apply={find.apply} /></div>}
        {places.map((p) => {
          const shown = shownOf(p, only, opened), rest = p.found.length - shown.length;
          return (
            <div key={p.id} class="found-card" role="rowgroup" aria-label={p.label}>
              <div class="found-card-h" role="row"><div role="columnheader"><h2 class="found-card-t"><PlaceIcon place={p} size={18} />{p.label}</h2></div></div>
              {shown.map((f) => <FoundRow key={f.id} f={f} place={p} q={all.near ? "" : words} on={cur === f.id} first={f.id === first} facts={find.facts} toast={toast} open={() => find.pick(f, p)} />)}
              {rest > 0 && <div class="found-more" role="row"><span role="gridcell"><Button size="sm" kind="ghost" onClick={() => find.openAll(p.id)}>Show {rest} more in {p.label}</Button></span></div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** "text size large" typed out: the setting and the value in one press. */
function DirectCard({ direct: { entry, option }, on, apply }: { direct: TypedSetting; on: boolean; apply: () => void }) {
  if (!option) return null;
  const already = entry.value() === option.value;
  return (
    <div id={DIRECT} class="found-direct" role="row" aria-selected={on} data-on={on ? "" : undefined}>
      <span class="found-direct-i" aria-hidden="true"><Icon name={entry.icon} size={18} /></span>
      <div class="found-direct-tx" role="gridcell">
        <div class="found-direct-t">{entry.title}: {option.label}</div>
        <div class="found-direct-s">{already ? "It is set to this now." : `Now: ${valueLine(entry)}. ${entry.about}`}</div>
      </div>
      <div role="gridcell">{already ? <span class="found-direct-ok"><Icon name="check" size={14} />Set</span> : <Button kind="primary" onClick={apply}>Set it</Button>}</div>
    </div>
  );
}

function FoundRow({ f, place, q, on, first, facts, toast, open }: { f: Found; place: FoundPlace; q: string; on: boolean; first: boolean; facts: FoundFacts; toast: PageProps["toast"]; open: () => void }) {
  const own = "section" in f.at ? entryOf(f.at.section, f.at.row) : undefined;
  const known = "section" in f.at && f.at.row ? facts.own.get(`${f.at.section} ${f.at.row}`) : undefined;
  const missing = f.lab ? labMissing(f.lab) : null;
  const about = own?.about ?? f.about;
  const line = f.lab ? labWords(about ?? "") : about && localKeys(about);
  // The words that found it are said only when nothing on the row shows them.
  const why = f.why && f.why.toLowerCase() !== q.toLowerCase() && !says(`${f.name} ${line ?? ""}`, q) ? f.why : undefined;
  const changed = known?.changed ? known : undefined;
  return (
    <div id={f.id} class="found-row" role="row" aria-selected={on} data-on={on ? "" : undefined} data-first={first ? "" : undefined}>
      <div class="found-tx" role="gridcell">
        <div class="found-t">
          <button type="button" class="found-open" onClick={open}><Marked text={f.name} q={q} /></button>
          {changed && <span class="set-changed" title={`Changed from default. It was ${changed.dflt}.`}><span class="sr-only">Changed from default</span></span>}
        </div>
        {line && <div class="found-s"><Marked text={line} q={q} /></div>}
        {(f.page || why || missing) && (
          <div class="found-m">
            {f.page && <span>{place.label} › {f.page}</span>}
            {why && <span>For “{why.toLowerCase()}”</span>}
            {missing && <span>Needs {missing}, which is not here</span>}
          </div>
        )}
      </div>
      <div class="found-ctl" role="gridcell">{f.lab ? <LabControl lab={f.lab} facts={facts} toast={toast} missing={!!missing} /> : f.def && "appId" in f.at ? <AppControl appId={f.at.appId} def={f.def} facts={facts} /> : own ? <OwnControl entry={own} /> : known && <KnownControl known={known} facts={facts} />}</div>
      <span class="found-go" aria-hidden="true"><Icon name="right" size={14} /></span>
    </div>
  );
}

const Value = ({ children }: { children: ComponentChildren }) => <span class="found-v"><span class="sr-only">Now </span>{children}</span>;

function OwnControl({ entry }: { entry: SettingEntry }) {
  if (entry.here?.() === false) return null;
  if (entry.locked?.()) return <span class="set-lock"><Icon name="lock" size={12} />{LOCKED_LINE}</span>;
  if (!usable(entry)) return null;
  const t = entry.toggle;
  if (t && flips(entry)) return <Toggle label={entry.title} on={t.on()} onChange={(on) => void t.turn(on)} />;
  return <Select ariaLabel={entry.title} width={220} value={entry.value() ?? ""} onChange={(v) => void entry.set(v)} options={entry.options().map((o) => ({ value: o.value, label: o.label }))} />;
}

function KnownControl({ known, facts }: { known: { id: string; title: string; now: string; dflt: string; value: string | number | boolean; changed: boolean }; facts: FoundFacts }) {
  if (typeof known.value === "boolean" && !ON_ITS_PAGE.has(known.id) && /^(?:On|Off)$/.test(known.now)) return <Toggle label={known.title} on={known.value} onChange={(on) => void facts.putOwn(known, on)} />;
  return <Value>{known.now}</Value>;
}

function AppControl({ appId, def, facts }: { appId: string; def: NonNullable<Found["def"]>; facts: FoundFacts }) {
  const v = facts.appValue(appId, def);
  if (v === undefined) return null;
  if (def.type === "boolean") return <Toggle label={def.title} on={v === true} onChange={(on) => void facts.putApp(appId, def.key, on)} />;
  if (def.type === "enum" && def.options?.includes(String(v))) return <Select ariaLabel={def.title} width={220} value={String(v)} onChange={(to) => void facts.putApp(appId, def.key, to)} options={def.options.map((o) => ({ value: o, label: optionLabel(o) }))} />;
  return def.type === "number" && typeof v === "number" ? <Value>{v}</Value> : null;
}

function LabControl({ lab, facts, toast, missing }: { lab: Lab; facts: FoundFacts; toast: PageProps["toast"]; missing: boolean }) {
  const on = facts.labValue(lab);
  if (on === undefined) return null;
  return <Toggle label={lab.name} on={on} disabled={missing} onChange={(to) => void facts.putLab(lab, to).then((kept) => { if (kept) toast(to ? `${lab.name} is on. Look in ${labWords(labTold(lab).where)}.` : `${lab.name} is off.`); })} />;
}
