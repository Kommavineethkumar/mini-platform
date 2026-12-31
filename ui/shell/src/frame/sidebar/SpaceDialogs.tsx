// The two dialogs of spaces (docs/design/spaces.md): a space (name, icon, colour and, for a new one, its first apps) and a folder (name, colour
// and apps). Opened by `spaceAsk` (state/spaces.ts) from the sidebar's menus, an app's menu and the command bar. The picture on top is
// what the sidebar will show.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Chip, ChipGroup, Dialog, ErrorNote, Field, Icon, SearchField, useRovingGrid } from "@mini/kit";
import * as MINI from "@mini/types/appIds";
import { api, type ShellApp } from "../../api/client";
import { categoryIcon, launcherApps } from "../../state/launcher";
import { appItems } from "../../state/launcherModel";
import { rankItems } from "../../state/rank";
import { changeFolder, changeSpace, makeFolder, makeSpace, spaceAsk, spaceHere, spacesNow, suggestFolder } from "../../state/spaces";
import { foldersOf, freeColor, MAX_SPACE_NAME, SPACE_COLORS, SPACE_ICONS, spaceNameProblem, type Folder, type Space } from "../../state/spacesModel";
import { colorOf } from "../../state/sidebarModel";
import { FolderFace } from "./Spaces";
import "./spaces.css";

const close = () => { spaceAsk.value = null; };
const cap = (c: string) => c.charAt(0).toUpperCase() + c.slice(1);
const ink = (color: string) => ({ "--sp": colorOf("", color) });

/** One of several, as a row or a grid of small pictures: the arrows move and choose, as in any radio group. */
function Pick<T extends string>({ label, value, options, onPick, cols, cls, children }: { label: string; value: T; options: readonly { id: T; label: string }[]; onPick: (v: T) => void; cols: number; cls: string; children: (id: T) => ComponentChildren }) {
  const grid = useRef<HTMLDivElement>(null);
  const step = (e: KeyboardEvent, i: number) => {
    const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    const to = e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : d === undefined ? null : i + d;
    if (to === null) return;
    e.preventDefault();
    if (!options[to]) return;
    onPick(options[to].id);
    grid.current?.querySelectorAll<HTMLElement>("[role=radio]")[to]?.focus();
  };
  return (
    <div class="sp-pick">
      <span class="sp-label">{label}</span>
      <div ref={grid} class={cls} role="radiogroup" aria-label={label}>
        {options.map((o, i) => (
          <button key={o.id} type="button" role="radio" aria-checked={value === o.id} aria-label={o.label} title={o.label} tabIndex={value === o.id ? 0 : -1} onClick={() => onPick(o.id)} onKeyDown={(e) => step(e, i)} style={ink(o.id)}>{children(o.id)}</button>
        ))}
      </div>
    </div>
  );
}
const COLORS = SPACE_COLORS.map((id) => ({ id: id as string, label: cap(id) }));
const ColorPick = (p: { value: string; onPick: (c: string) => void }) => <Pick label="Colour" cls="sp-colors" cols={COLORS.length} options={COLORS} {...p}>{() => null}</Pick>;

/** The installed apps as tiles to press on and off, the chosen ones first when it opens. */
function AppPick({ picked, onChange, label }: { picked: readonly string[]; onChange: (ids: string[]) => void; label: string }) {
  const [q, setQ] = useState("");
  const all = launcherApps.value;
  const first = useRef(new Set(picked));
  const list = useMemo<ShellApp[]>(() => {
    if (q.trim()) { const by = new Map(all.map((a) => [a.id, a])); return rankItems(appItems(all), q, "apps", Infinity).flatMap((i) => by.get((i.data as { appId: string }).appId) ?? []); }
    return [...all].sort((a, b) => Number(first.current.has(b.id)) - Number(first.current.has(a.id)) || a.manifest.name.localeCompare(b.manifest.name));
  }, [all, q]);
  const grid = useRovingGrid(list.length);
  const flip = (id: string) => onChange(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  return (
    <div class="sp-pick">
      <div class="sp-pick-head"><span class="sp-label">{label}</span><span class="sp-count num" aria-live="polite">{picked.length ? `${picked.length} chosen` : "None chosen"}</span></div>
      {all.length > 12 && <SearchField label="Find an app" value={q} onInput={setQ} onEnter={() => { if (q.trim() && list[0]) { flip(list[0].id); setQ(""); } }} width="100%" />}
      <div {...grid.props} class="sp-apps" role="group" aria-label={label}>
        {list.map((a, i) => (
          <button key={a.id} type="button" class="sp-app" aria-pressed={picked.includes(a.id)} tabIndex={grid.tabIndex(i)} data-grid-cell="" data-grid-focus="" onClick={() => flip(a.id)}>
            <span class="sp-app-ic"><AppIcon src={api.iconUrl(a.id)} size={28} fallback={categoryIcon(a)} />{picked.includes(a.id) && <i><Icon name="check" size={10} /></i>}</span>
            <span class="t">{a.manifest.name}</span>
          </button>
        ))}
        {!list.length && <p class="sp-none">No app is called that.</p>}
      </div>
    </div>
  );
}

/** Ways to begin, each with the apps of it that are installed. */
const STARTS: readonly { name: string; icon: string; color: string; apps: readonly string[] }[] = [
  { name: "Work", icon: "org", color: "indigo", apps: [MINI.browser, MINI.agent, MINI.teamboard, MINI.schedule, MINI.notes, MINI.files] }, // style-ok: a name from SPACE_COLORS
  { name: "Home", icon: "sun", color: "orange", apps: [MINI.browser, MINI.notes, MINI.cookbook, MINI.bills, MINI.chores] }, // style-ok: a name from SPACE_COLORS
  { name: "Study", icon: "book", color: "green", apps: [MINI.reader, MINI.notes, MINI.flashcards, MINI.browser, MINI.focus] }, // style-ok: a name from SPACE_COLORS
  { name: "Coding", icon: "code", color: "purple", apps: [MINI.editor, MINI.terminal, MINI.agent, MINI.browser, MINI.files] }, // style-ok: a name from SPACE_COLORS
];

function SpaceDialog({ space }: { space?: Space }) {
  const s = spacesNow(), here = new Set(launcherApps.value.map((a) => a.id));
  const [name, setName] = useState(space?.name ?? "");
  const [icon, setIcon] = useState(space?.icon ?? SPACE_ICONS.find((x) => !s.spaces.some((y) => y.icon === x.id))?.id ?? "star");
  const [color, setColor] = useState(space?.color ?? freeColor(s.spaces.map((x) => x.color)));
  const [apps, setApps] = useState<string[]>([]);
  const [start, setStart] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (space) box.current?.querySelector<HTMLInputElement>("input")?.select(); }, []);
  const begin = (x: (typeof STARTS)[number]) => {
    if (start === x.name) { setStart(null); setName(""); setApps([]); return; }
    setStart(x.name); setName(x.name); setIcon(x.icon); setColor(x.color); setErr("");
    setApps(x.apps.filter((a) => here.has(a)));
  };
  const save = () => {
    const why = spaceNameProblem(s, name, space?.id);
    if (why) { setErr(why); box.current?.querySelector<HTMLInputElement>("input")?.focus(); return; }
    close();
    if (space) changeSpace(space.id, { name, icon, color }); else makeSpace({ name, icon, color, apps });
  };
  const starts = STARTS.filter((x) => !s.spaces.some((y) => y.name.toLowerCase() === x.name.toLowerCase()));
  return (
    <Dialog title={space ? "Edit space" : "New space"} sub={space ? undefined : "A set of apps for one part of your day. Switch between spaces at the top of the sidebar."} width={space ? 420 : 500} onClose={close} typed={[name, icon, color, apps]}
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" onClick={save}>{space ? "Save" : "Make space"}</Button></>}>
      <div class="sp-form" ref={box}>
        {!space && starts.length > 0 && <ChipGroup label="Start with">{starts.map((x) => <Chip key={x.name} pressed={start === x.name} label={`Start with ${x.name}`} onClick={() => begin(x)}>{x.name}</Chip>)}</ChipGroup>}
        <div class="sp-top">
          <span class="sp-badge big" style={ink(color)} aria-hidden="true"><Icon name={icon} size={24} /></span>
          <Field label="Name" value={name} placeholder="Work, Home, a hobby" maxLength={MAX_SPACE_NAME} onInput={(v) => { setName(v.slice(0, MAX_SPACE_NAME)); setErr(""); }} autoFocus onEnter={save} />
        </div>
        <ErrorNote error={err} />
        <ColorPick value={color} onPick={setColor} />
        <Pick label="Icon" cls="sp-icons" cols={9} value={icon} options={SPACE_ICONS} onPick={setIcon}>{(id) => <Icon name={id} size={16} />}</Pick>
        {!space && <AppPick label="Apps in it" picked={apps} onChange={setApps} />}
      </div>
    </Dialog>
  );
}

function FolderDialog({ folder, start }: { folder?: Folder; start?: string[] }) {
  const [apps, setApps] = useState<string[]>(folder?.apps ?? start ?? []);
  const [first] = useState(() => suggestFolder(start ?? []));
  const [name, setName] = useState(folder?.name ?? "");
  const [color, setColor] = useState(folder?.color ?? first.color);
  const [err, setErr] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (folder) box.current?.querySelector<HTMLInputElement>("input")?.select(); }, []);
  const save = () => {
    if (!apps.length) { setErr("Choose at least one app for it."); return; }
    close();
    if (folder) changeFolder(folder.id, { name, color, apps }); else makeFolder({ name: name.trim() || suggestFolder(apps).name, color, apps });
  };
  return (
    <Dialog title={folder ? "Edit folder" : "New folder"} sub={folder ? undefined : "Keeps a few apps together in one tile of the sidebar."} width={500} onClose={close} typed={[name, color, apps]}
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" onClick={save}>{folder ? "Save" : "Make folder"}</Button></>}>
      <div class="sp-form" ref={box}>
        <div class="sp-top">
          <FolderFace apps={apps} color={color} size={48} />
          <Field label="Name" value={name} placeholder={suggestFolder(apps).name} maxLength={MAX_SPACE_NAME} onInput={(v) => { setName(v.slice(0, MAX_SPACE_NAME)); setErr(""); }} autoFocus onEnter={save} />
        </div>
        <ErrorNote error={err} />
        <ColorPick value={color} onPick={setColor} />
        <AppPick label="Apps in it" picked={apps} onChange={(a) => { setApps(a); setErr(""); }} />
      </div>
    </Dialog>
  );
}

export function SpaceDialogs() {
  const ask = spaceAsk.value;
  if (!ask) return null;
  if (ask.kind === "space") {
    const space = ask.id ? spacesNow().spaces.find((x) => x.id === ask.id) : undefined;
    return ask.id && !space ? null : <SpaceDialog key={ask.id ?? "new"} space={space} />;
  }
  const folder = ask.id ? foldersOf(spaceHere().items).find((f) => f.id === ask.id) : undefined;
  return ask.id && !folder ? null : <FolderDialog key={ask.id ?? "new"} folder={folder} start={ask.apps} />;
}
