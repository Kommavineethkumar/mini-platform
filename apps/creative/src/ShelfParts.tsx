// The parts of the list that put it in order (shelf.ts): the switch between rows and pictures, a group's heading and its menu, the
// choice of a group for a session, the sheet that makes a group or changes one, and the archive at the foot of the list.
import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, Icon, IconButton, MenuItem, MenuSep, Popover, rovingNext, Segmented, useFieldId } from "@mini/kit";
import { filterSessions, KIND_ICON, KIND_LABEL, SEARCH_FROM, type Listed, type SessionList } from "./model";
import { archivedNote, awayText, GROUP_COLOR_NAME, GROUP_COLOR_TOKEN, GROUP_COLORS, groupName, groupNamed, groupNote, nextColor, sessions as countText, SHELF_LIMITS, sharedWith, type Group, type GroupColor, type ListView } from "./shelf";
import type { GroupDraft } from "./useShelf";
import "./shelf.css";

export const GroupDot = ({ color }: { color: GroupColor }) => <i class="group-dot" style={{ "--g": GROUP_COLOR_TOKEN[color] }} aria-hidden="true" />;

const VIEWS: { value: ListView; label: ComponentChildren }[] = [
  { value: "list", label: <span class="view-word"><Icon name="list" size={14} />List</span> },
  { value: "gallery", label: <span class="view-word"><Icon name="grid" size={14} />Gallery</span> },
];

/** Over the list: rows or pictures, and a new group. */
export function ListTools({ view, onView, onNewGroup }: { view: ListView; onView: (v: ListView) => void; onNewGroup?: () => void }) {
  return (
    <div class="list-tools">
      {onNewGroup && <Button size="sm" kind="ghost" icon="folder" haspopup="dialog" onClick={onNewGroup}>New group</Button>}
      <Segmented kind="choice" label="Show the sessions as" items={VIEWS} value={view} onChange={onView} />
    </div>
  );
}

/** The heading of a group: its name folds it away, and its menu changes it for everyone. */
export function GroupHead({ group, count, away, folded, place, locked, canShare, archivable, onFold, onEdit, onArchive, onRemove }: {
  group: Group; count: number;
  /** How many of its sessions show further up the list. */
  away: number;
  folded: boolean; place: string | null;
  /** A search shows every match, folded or not. */
  locked: boolean; canShare: boolean; archivable: number;
  onFold: (away: boolean) => void; onEdit: () => void; onArchive: () => void; onRemove: () => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const pick = (run: () => void) => () => { setMenu(null); run(); };
  const open = locked || !folded;
  return (
    <div class="group-head">
      <h2>
        <button type="button" class="group-fold" aria-expanded={open} disabled={locked} title={place === null ? undefined : `Shared with ${sharedWith(place)}`} onClick={() => onFold(!folded)}>
          <span class="group-chevron" aria-hidden="true"><Icon name="right" size={12} /></span>
          <GroupDot color={group.color} /><span class="group-name">{group.name}</span>
          <span class="section-count" aria-hidden="true">{count}</span><span class="sr-only">{`, ${countText(count)}`}</span>
        </button>
      </h2>
      {away > 0 && !locked && <span class="section-note">{awayText(away)}</span>}
      {canShare && <span class="group-tools"><IconButton icon="more" size={14} label={`More for the group ${group.name}`} haspopup="menu" expanded={menu !== null}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: r.right - 250, y: r.bottom + 4 }); }} /></span>}
      {menu && canShare && (
        <Popover x={menu.x} y={menu.y} width={250} label="Group options" onClose={() => setMenu(null)}>
          <MenuItem icon="edit" onClick={pick(onEdit)}>Name, colour and sessions…</MenuItem>
          {archivable > 0 && <MenuItem icon="box" onClick={pick(onArchive)}>{archivable === 1 ? "Archive its session" : `Archive its ${archivable} sessions`}</MenuItem>}
          <MenuSep />
          <MenuItem icon="x" sub="Its sessions stay on the list" onClick={pick(onRemove)}>Remove the group</MenuItem>
        </Popover>
      )}
    </div>
  );
}

/** Which group a session goes in, in place of the row's menu. */
export function GroupRows({ groups, now, onPick, onNew }: { groups: readonly Group[]; now: Group | undefined; onPick: (group: string | null) => void; onNew: () => void }) {
  return (
    <>
      {groups.map((g) => (
        <MenuItem key={g.id} check={g.id === now?.id} onClick={() => onPick(g.id === now?.id ? null : g.id)}><span class="group-pick"><GroupDot color={g.color} /><span class="ell">{g.name}</span></span></MenuItem>
      ))}
      {groups.length > 0 && <MenuSep />}
      {now && <MenuItem icon="minus" onClick={() => onPick(null)}>In no group</MenuItem>}
      {groups.length < SHELF_LIMITS.groups && <MenuItem icon="plus" onClick={onNew}>New group…</MenuItem>}
    </>
  );
}

/** A group's colour, by name: one Tab stop, and the arrow keys move the choice. */
function ColorChoice({ value, onChange }: { value: GroupColor; onChange: (c: GroupColor) => void }) {
  const id = useFieldId("group-color");
  return (
    <div class="group-colors">
      <span id={id} class="offer-label">Colour<span class="muted">{GROUP_COLOR_NAME[value]}</span></span>
      <div role="radiogroup" aria-labelledby={id} class="group-swatches" onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const next = rovingNext(GROUP_COLORS.map((c) => ({ value: c })), value, e.key === "ArrowDown" ? "ArrowRight" : e.key === "ArrowUp" ? "ArrowLeft" : e.key);
        if (!next) return;
        e.preventDefault();
        onChange(next.value);
        e.currentTarget.querySelector<HTMLElement>(`[data-color="${next.value}"]`)?.focus();
      }}>
        {GROUP_COLORS.map((c) => (
          // biome-ignore lint/a11y/useSemanticElements: a round colour with a tick is one radio; a native radio cannot be drawn that way without a hidden input.
          <button key={c} type="button" role="radio" data-color={c} aria-checked={c === value} aria-label={GROUP_COLOR_NAME[c]} title={GROUP_COLOR_NAME[c]} tabIndex={c === value ? 0 : -1}
            class="group-swatch" style={{ "--g": GROUP_COLOR_TOKEN[c] }} onClick={() => onChange(c)}>{c === value && <Icon name="check" size={12} />}</button>
        ))}
      </div>
    </div>
  );
}

/** At most this many sessions are drawn at once; the search finds the rest. */
const PICK_MOST = 60;

/** Makes a group, or changes one: its name, its colour and the sessions in it, in one step. */
export function GroupSheet({ group, groups, list, groupOf, first, place, onSave, onClose }: {
  /** The group to change; null for a new one. */
  group: Group | null;
  groups: readonly Group[];
  /** Every session on the list, for a person to choose from. */
  list: SessionList;
  groupOf: ReadonlyMap<string, Group>;
  /** The session a new group was asked for. */
  first?: string;
  place: string | null;
  onSave: (g: GroupDraft) => Promise<string | null>;
  onClose: () => void;
}) {
  const [name, setName] = useState(group?.name ?? ""), [color, setColor] = useState<GroupColor>(group?.color ?? nextColor(groups));
  const [was] = useState<ReadonlySet<string>>(() => new Set([...(group ? [...groupOf].filter(([, g]) => g.id === group.id).map(([s]) => s) : []), ...(first ? [first] : [])]));
  const [picked, setPicked] = useState(was);
  const [query, setQuery] = useState(""), [busy, setBusy] = useState(false), [failed, setFailed] = useState<string | null>(null);
  const countId = useFieldId("group-count");
  const every = useMemo(() => [...list.now, ...list.next, ...list.earlier], [list]);
  // The ones in it when the sheet opened come first, and stay where they are as they are ticked.
  const rows = useMemo(() => {
    const found = filterSessions(list, query), all: Listed[] = [...found.now, ...found.next, ...found.earlier];
    return [...all.filter((r) => was.has(r.session)), ...all.filter((r) => !was.has(r.session))];
  }, [list, query, was]);
  const named = groupName(name), twin = named ? groupNamed(groups, named, group?.id) : undefined;
  const inIt = every.filter((r) => picked.has(r.session)).length;
  const save = async () => {
    if (!named || twin || busy) return;
    setBusy(true); setFailed(null);
    const why = await onSave({ ...(group ? { id: group.id } : {}), name: named, color, sessions: picked });
    if (why === null) return; // the sheet is closed by then
    setBusy(false); setFailed(why);
  };
  return (
    <Dialog title={group ? "Change the group" : "New group"} sub={groupNote(place)} class="creative-offer creative-group" width={460} onClose={onClose} typed={[name, color, [...picked].sort()]}
      footer={<>
        <span class="grow" />
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" busy={busy} disabled={!named || !!twin || busy} onClick={() => { void save(); }}>{group ? "Save" : "Make the group"}</Button>
      </>}>
      <div class="offer">
        <Field label="Name" value={name} placeholder="Spring launch" autoFocus onInput={(v) => { setName(v.slice(0, SHELF_LIMITS.name)); setFailed(null); }} onEnter={() => { void save(); }}
          error={twin ? `There is a group called ${twin.name} already.` : undefined} />
        <ColorChoice value={color} onChange={setColor} />
        <fieldset class="offer-cards" aria-describedby={countId} disabled={busy}>
          <legend class="offer-label">Sessions</legend>
          <p id={countId} class="muted offer-count" aria-live="polite">{inIt === 0 ? "None yet. You can add them later too." : `${countText(inIt)} in this group`}</p>
          {every.length > SEARCH_FROM && <Field ariaLabel="Search the sessions" placeholder="Search the sessions" icon="search" value={query} onInput={setQuery} />}
          <span class="sr-only" role="status">{!query.trim() ? "" : rows.length ? `${countText(rows.length)} found` : "No session has those words."}</span>
          <ul class="offer-list group-list">
            {rows.slice(0, PICK_MOST).map((r) => {
              const other = groupOf.get(r.session);
              return (
                <li key={r.session}>
                  <Checkbox checked={picked.has(r.session)} disabled={busy} label={<span class="group-session"><Icon name={KIND_ICON[r.kind]} size={12} /><span class="ell">{r.title}</span></span>}
                    sub={other && other.id !== group?.id ? (picked.has(r.session) ? `Moves here from ${other.name}` : `In ${other.name}`) : KIND_LABEL[r.kind]}
                    onChange={(on) => setPicked((p) => { const n = new Set(p); if (on) n.add(r.session); else n.delete(r.session); return n; })} />
                </li>
              );
            })}
          </ul>
          {rows.length === 0 && <p class="muted">No session has those words.</p>}
          {rows.length > PICK_MOST && <p class="muted">{`${rows.length - PICK_MOST} more. Search to find them.`}</p>}
        </fieldset>
        {failed && <p class="offer-why" role="alert">{failed}</p>}
      </div>
    </Dialog>
  );
}

/** The archive, closed at the foot of the list until someone opens it or a search finds something in it. */
export function ArchiveFold({ count, open, locked, place, drop, onOpen, children }: { count: number; open: boolean; locked: boolean; place: string | null; /** Takes a row that is dropped on it. */ drop?: object; onOpen: (v: boolean) => void; children: ComponentChildren }) {
  return (
    <section class={`sessions archive${open ? " open" : ""}`} aria-label="Archived" {...drop}>
      <h2>
        <button type="button" class="group-fold" aria-expanded={open} disabled={locked} onClick={() => onOpen(!open)}>
          <span class="group-chevron" aria-hidden="true"><Icon name="right" size={12} /></span><Icon name="box" size={14} />Archived<span class="section-count" aria-hidden="true">{count}</span><span class="sr-only">{`, ${countText(count)}`}</span>
        </button>
      </h2>
      {open && <><p class="section-note">{archivedNote(place)}</p>{children}</>}
    </section>
  );
}
