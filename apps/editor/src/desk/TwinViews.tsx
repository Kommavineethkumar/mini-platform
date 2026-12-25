// What a person sees of the same file in another project (./useTwins): the words in the status bar that say it is there, the rows of More
// and their menu, and the bar of the comparison. The comparison itself (./TwinDiff) loads with the first one.
import { Button, type DeskProject, Icon, MenuItem, Popover, ProjectSwatch } from "@mini/kit";
import type { JSX } from "preact";
import { type TwinBase, twinBase, type Twins } from "./useTwins";
import { type Twin, twinName } from "./twins";
import "./twins.css";

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const Named = ({ p }: { p: DeskProject }) => <span class="twin-n"><ProjectSwatch color={p.color || "var(--muted)"} /><span>{capital(twinName(p))}</span></span>;

/** The projects among the Diff view's choices of what to compare with. */
export const twinChoices = (twins: Twins): { value: TwinBase; label: JSX.Element }[] => twins.choices.map((t) => ({ value: twinBase(t.project.id), label: <Named p={t.project} /> }));

/** "Also in Trip" in the status bar: where a person first finds out. A press compares, or asks with which one. */
export function TwinPlace({ twins }: { twins: Twins }) {
  const { list } = twins, one = list.length === 1 ? list[0] : undefined;
  if (!list.length) return null;
  return (
    <button type="button" class="sb ed-twin" aria-haspopup={one ? undefined : "menu"} aria-expanded={one ? undefined : !!twins.menu} title={one && `Compare with ${twinName(one.project)}`}
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); if (one) twins.compare(one); else twins.setMenu({ x: Math.max(8, r.left), y: r.top - 4, up: true, copy: false }); }}>
      <span>{one ? `Also in ${twinName(one.project)}` : `Also in ${list.length} projects`}</span>
    </button>
  );
}

/** One row of More: compare with the project that has the file, or copy it to one when it is only here. `at`: where More is, for the list of several. */
export function TwinRow({ twins, at, onClose }: { twins: Twins; at: { x: number; y: number }; onClose(): void }) {
  const { list, lacking } = twins, copy = !list.length, one = copy ? lacking[0] : list[0], many = (copy ? lacking : list).length > 1;
  if (!one) return null;
  const words = many ? (copy ? "Copy to another project…" : "Compare with the same file in…") : `${copy ? "Copy to" : "Compare with"} ${twinName(one.project)}`;
  return <MenuItem icon={copy ? "copy" : "beside"} onClick={() => { onClose(); if (many) twins.setMenu({ ...at, copy }); else if (copy) void twins.copy(one); else twins.compare(one); }}>{words}</MenuItem>;
}

/** The projects to pick from. */
export function TwinMenuView({ twins }: { twins: Twins }) {
  const { menu } = twins;
  if (!menu) return null;
  const pick = (t: Twin) => { twins.setMenu(null); if (menu.copy) void twins.copy(t); else twins.compare(t); };
  return (
    <Popover x={menu.x} y={menu.y} up={menu.up} width={252} label={menu.copy ? "Copy to another project" : "Compare with the same file in"} onClose={() => twins.setMenu(null)}>
      {(menu.copy ? twins.lacking : twins.list).map((t) => {
        const on = !menu.copy && twins.diff?.twin.path === t.path;
        return (
          <button key={t.project.id} type="button" role="menuitem" class="mi" aria-current={on ? "true" : undefined} title={t.path} onClick={() => pick(t)}>
            <span class="mi-ic"><ProjectSwatch color={t.project.color || "var(--muted)"} /></span>
            <span class="t">{capital(twinName(t.project))}</span>
            {on && <span class="mi-ic"><Icon name="check" size={13} /></span>}
          </button>
        );
      })}
    </Popover>
  );
}

/** Beside the choices: which side is which. The sign is the one its lines have below. */
export function TwinSides({ twins }: { twins: Twins }) {
  const d = twins.diff;
  if (!d) return null;
  const rest = twins.list.length - twins.choices.length;
  return <>
    {rest > 0 && <Button size="sm" kind="ghost" haspopup="menu" expanded={!!twins.menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); twins.setMenu({ x: Math.max(8, r.left), y: r.bottom + 4, copy: false }); }}>{`${rest} more ${rest === 1 ? "project" : "projects"}`}</Button>}
    <span class="what twin-sides" title={`${d.twin.path} is only read. Your edits are to the file in front.`}>
      <span><b class="del" aria-hidden="true">−</b> {capital(twinName(d.twin.project))}{d.unsaved ? ", with your unsaved edits there" : ", only read"}</span>
      <span><b class="add" aria-hidden="true">+</b> {d.of.name || "This project"}, edited here</span>
    </span>
  </>;
}

/** At the end of the bar. */
export function TwinActs({ twins }: { twins: Twins }) {
  const d = twins.diff;
  if (!d) return null;
  return <span class="twin-acts">
    {d.undo && <Button size="sm" kind="ghost" onClick={d.undo}>Undo</Button>}
    {d.parts.length > 1 && <Button size="sm" onClick={d.bringAll}>Bring all over</Button>}
    <Button size="sm" kind="ghost" onClick={() => twins.openThere(d.twin)}>{`Open it in ${twinName(d.twin.project)}`}</Button>
  </span>;
}
