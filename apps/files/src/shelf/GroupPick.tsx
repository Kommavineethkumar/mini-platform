// Which group a shared file goes into: one that is there, a new one, or none. In the share dialogs and in "Move to a group".
import { Banner, Button, Dialog, Field, Icon, Select } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { useFocusBack } from "../focus";
import { cleanGroup, type Group, GROUP_MAX, named, type Place } from "./groups";
import { plural } from "./shelf";
import { groupWords } from "./useGroups";

const NEW = "new";
/** `to`: "" for none, "new" for the name that is typed, otherwise a group's id. */
export interface Choice { to: string; name: string }
export const NO_GROUP: Choice = { to: "", name: "" };
/** A new group needs its name first. */
export const unnamed = ({ to, name }: Choice): boolean => to === NEW && !cleanGroup(name);
/** The group that was picked. Two of one name are shown as one, under either id. */
const picked = ({ to }: Choice, groups: readonly Group[]): Group | undefined => groups.find((g) => g.ids.includes(to));
/** What is on screen: a group that somebody took apart meanwhile is not offered any more, and "No group" stands there. */
const seen = (choice: Choice, groups: readonly Group[]): string => choice.to === NEW ? NEW : picked(choice, groups)?.id ?? "";
export const placeOf = (choice: Choice, groups: readonly Group[]): Place => { const to = seen(choice, groups); return to === NEW ? { name: choice.name } : to ? { group: to } : { none: true }; };

function NameField({ label, name, groups, but, disabled, onName, onEnter }: { label: string; name: string; groups: readonly Group[]; /** The one that is renamed. */ but?: Group; disabled?: boolean; onName: (name: string) => void; onEnter: () => void }) {
  const same = named(groups, name), left = GROUP_MAX - name.length;
  return <Field label={label} value={name} placeholder="Press kit" disabled={disabled} onInput={(text) => onName(text.slice(0, GROUP_MAX))} onEnter={onEnter}
    hint={same && same.id !== but?.id ? but ? `“${same.name}” is there already. The two become one.` : `Goes to the ${plural(same.files.length, "file")} in “${same.name}”.` : left <= 10 ? `${plural(left, "character")} left` : undefined} />;
}

export function GroupPick({ label, groups, value, disabled, onChange, onEnter }: { label: string; groups: readonly Group[]; value: Choice; disabled?: boolean; onChange: (next: Choice) => void; onEnter: () => void }) {
  const to = seen(value, groups), group = picked(value, groups), last = useRef(group?.name);
  if (group) last.current = group.name;
  return <>
    <Select label={label} value={to} disabled={disabled} onChange={(next) => onChange({ ...value, to: next })} options={[{ value: "", label: "No group" }, ...groups.map((g) => ({ value: g.id, label: g.name })), { value: NEW, label: "New group…" }]} />
    {value.to !== "" && to === "" && <p class="shelf-note" role="status"><Icon name="info" size={13} /><span>{last.current ? `“${last.current}”` : "That group"} is no longer there. Pick another group, or leave it at “No group”.</span></p>}
    {to === NEW && <NameField label="Name of the group" name={value.name} groups={groups} disabled={disabled} onName={(next) => onChange({ ...value, name: next })} onEnter={onEnter} />}
  </>;
}

/** One small change that is said in full before it is made: the button waits while it runs, and what went wrong stays with it. */
function Small({ title, sub, action, doing, ready, online, run, onClose, children }: { title: string; sub: string; action: string; doing: string; ready: boolean; online: boolean; run: () => Promise<void>; onClose: () => void; children: (busy: boolean, go: () => void) => ComponentChildren }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useFocusBack(busy);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const go = async () => {
    if (!ready || !online || busy) return;
    setBusy(true);
    setError("");
    try { await run(); if (alive.current) onClose(); }
    // Closed meanwhile, what went wrong still has to reach the person.
    catch (e) { if (alive.current) { setError(groupWords(e)); setBusy(false); } else mini.ui.toastError(`${sub}: ${groupWords(e)}`); }
  };
  return <Dialog title={title} sub={sub} width={400} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready || !online || busy} onClick={() => void go()}>{busy ? doing : action}</Button></>}>
    <div class="shelf-share">
      {children(busy, () => void go())}
      {!online && !busy && <p class="shelf-note" role="status">You are offline. You can do this when you are back online.</p>}
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
    </div>
  </Dialog>;
}

export function MoveDialog({ file, team, groups, now, online, move, onClose }: { file: string; team: string; groups: readonly Group[]; /** The one it is in. */ now?: Group; online: boolean; move: (place: Place) => Promise<void>; onClose: () => void }) {
  // With no group yet there is only a new one to make.
  const [choice, setChoice] = useState<Choice>({ to: now?.id ?? (groups.length ? "" : NEW), name: "" });
  const first = useRef(!groups.length).current, to = seen(choice, groups), stays = to === (now?.id ?? "") || (to === NEW && !!now && named(groups, choice.name)?.id === now.id);
  return <Small title="Move to a group" sub={file} action="Move" doing="Moving…" ready={!stays && !unnamed(choice)} online={online} run={() => move(placeOf(choice, groups))} onClose={onClose}>{(busy, go) => <>
    {first ? <NameField label="Name of the group" name={choice.name} groups={groups} disabled={busy} onName={(name) => setChoice({ to: NEW, name })} onEnter={go} />
      : <GroupPick label="Group" groups={groups} value={choice} disabled={busy} onChange={setChoice} onEnter={go} />}
    <p class="shelf-says" data-tells>Everyone in {team} sees the file there.</p>
  </>}</Small>;
}

export function RenameDialog({ group, groups, team, online, rename, onClose }: { group: Group; groups: readonly Group[]; team: string; online: boolean; rename: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(group.name), clean = cleanGroup(name);
  return <Small title="Rename group" sub={group.name} action="Rename" doing="Renaming…" ready={!!clean && clean !== group.name} online={online} run={() => rename(clean)} onClose={onClose}>{(busy, go) => <>
    <NameField label="Name of the group" name={name} groups={groups} but={group} disabled={busy} onName={setName} onEnter={go} />
    <p class="shelf-says" data-tells>Everyone in {team} sees the new name.</p>
  </>}</Small>;
}
