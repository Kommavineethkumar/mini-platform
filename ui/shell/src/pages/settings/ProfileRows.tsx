// Settings › General › Profiles: named sets of settings, such as Work and Evening, and one press to switch. Says which one is on and what
// has changed since. What a switch does is in profilesRun.ts; the look at what would change is the one of a settings file.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon, Pill } from "@mini/kit";
import { copyName, editProfiles, followProfiles, nameTaken, PROFILE_NAME_MOST, PROFILES_MOST, settingsProfiles, type Profile } from "../../state/settingsProfiles";
import { eventTaps, toast } from "../../state/store";
import { agoSaid } from "../../frame/palette/undoTyped";
import { useRowMotion } from "../common/hooks";
import { Loading } from "../common/ui";
import { canHold, gatherFor, holds, lookAt, makeProfile, switchedWords, switchTo, undoneWords, undoSwitch, updateProfile, type Look } from "./profilesRun";
import { Changes, Part } from "./SettingsFileRows";
import { broughtRev, lastBrought, type Gathered } from "./settingsMove";
import { RowMenu, Setting, SettingGroup } from "./SettingsUi";
import "./profiles.css";

const settings = (n: number) => (n === 1 ? "1 setting" : `${n} settings`);
const NOT_SAVED = "Mini could not save your profiles. Try again in a moment.";
const say = (text: string, undo?: () => unknown) => toast(text, undo ? { action: "Undo", onAction: () => void undo(), icon: "check" } : { icon: "check" });
/** Changes the list, and says so with an Undo that changes it back. */
const edit = async (change: Parameters<typeof editProfiles>[0], text: string, back: Parameters<typeof editProfiles>[0]) => {
  try { await editProfiles(change); } catch { toast(NOT_SAVED); return; }
  say(text, () => editProfiles(back).catch(() => toast(NOT_SAVED)));
};
/** The parts in a line: two by name, the rest as a number. */
const partsSaid = (sets: readonly string[]) => (sets.length > 3 ? `${sets.slice(0, 2).join(", ")} and ${sets.length - 2} more parts` : sets.join(", "));

/** The settings as they are, read again a moment after one changes here, in another window or by the agent. */
function useNow(list: readonly Profile[]) {
  const [now, setNow] = useState<Gathered>();
  const at = useRef(0), all = useRef(list);
  all.current = list;
  const read = useCallback(async () => { const mine = ++at.current; const g = await gatherFor(all.current).catch(() => undefined); if (g && mine === at.current) setNow(g); }, []);
  useEffect(() => { void read(); }, [list]);
  useEffect(() => {
    let wait: ReturnType<typeof setTimeout> | undefined;
    const tap = (ev: { type?: string }) => { if (ev.type === "settings.changed" || ev.type === "app.settings") { clearTimeout(wait); wait = setTimeout(() => void read(), 350); } };
    eventTaps.add(tap);
    return () => { clearTimeout(wait); eventTaps.delete(tap); at.current = -1; };
  }, []);
  return { now, read };
}

export function ProfileRows({ onChanged }: { /** Settings were set, so what is shown should be read again. */ onChanged: () => void }) {
  useEffect(followProfiles, []);
  const { list, on } = settingsProfiles.value;
  const { now, read } = useNow(list);
  const [asked, setAsked] = useState<{ kind: "new" } | { kind: "name" | "look"; p: Profile }>();
  const [busy, setBusy] = useState<string>();
  const rev = broughtRev.value, last = useMemo(lastBrought, [rev]);
  const box = useRef<HTMLDivElement>(null);
  useRowMotion(box, list.map((p) => p.id));
  const looks = useMemo(() => new Map(now ? list.map((p) => [p.id, lookAt(p, now)] as const) : []), [now, list]);
  const after = () => { onChanged(); void read(); };

  const undo = async () => {
    setBusy("undo");
    const r = await undoSwitch().catch(() => undefined);
    setBusy(undefined); after();
    say(r ? undoneWords(r) : "Mini could not read your settings. Nothing was undone.");
  };
  const go = async (p: Profile, chosen?: ReadonlySet<string>) => {
    setBusy(p.id);
    const r = await switchTo(p, chosen).catch(() => undefined);
    setBusy(undefined); setAsked(undefined); after();
    if (r) say(switchedWords(r), r.canUndo ? undo : undefined); else toast("Mini could not read your settings. Nothing was changed.");
  };
  const update = async (p: Profile) => {
    try { await updateProfile(p); } catch { toast(NOT_SAVED); return; }
    setAsked(undefined);
    say(`${p.name} now holds your settings as they are.`, () => editProfiles((all) => ({ ...all, list: all.list.map((x) => (x.id === p.id ? { ...x, settings: p.settings } : x)) })).catch(() => toast(NOT_SAVED)));
  };
  const copy = (p: Profile) => {
    const c: Profile = { ...p, id: `${p.id}-${Date.now().toString(36)}`, name: copyName(p.name, settingsProfiles.peek().list) };
    void edit((all) => ({ ...all, list: all.list.flatMap((x) => (x.id === p.id ? [x, c] : [x])) }), `${c.name} is added.`, (all) => ({ ...all, list: all.list.filter((x) => x.id !== c.id) }));
  };
  const remove = (p: Profile) => {
    const i = list.indexOf(p), was = on === p.id;
    void edit((all) => ({ ...all, list: all.list.filter((x) => x.id !== p.id) }), `${p.name} is removed. Your settings stay as they are.`,
      (all) => ({ list: [...all.list.slice(0, i), p, ...all.list.slice(i)], ...(was && !all.on ? { on: p.id } : all.on ? { on: all.on } : {}) }));
  };
  const rename = (p: Profile, name: string) => {
    const to = (name: string) => (all: Parameters<Parameters<typeof editProfiles>[0]>[0]) => ({ ...all, list: all.list.map((x) => (x.id === p.id ? { ...x, name } : x)) });
    setAsked(undefined);
    if (name !== p.name) void edit(to(name), `${p.name} is now called ${name}.`, to(p.name));
  };
  const full = list.length >= PROFILES_MOST;

  return (
    <SettingGroup id="settings-profiles" title="Profiles" sub="Named sets of settings, such as Work and Evening, to switch between in one press.">
      <div ref={box} class="sprof" hidden={!list.length}>
        {list.map((p) => {
          const look = looks.get(p.id), isOn = on === p.id, off = look?.total ?? 0;
          return (
              <Setting key={p.id} flipKey={p.id} id={`profile-${p.id}`}
                title={<span class="sprof-name"><span>{p.name}</span>{isOn && <Pill kind={off ? "warn" : "ok"} dot>{off ? "On, with changes" : "On"}</Pill>}</span>}
                sub={!look ? "Looking at your settings." : isOn ? (off ? `${settings(off)} changed since you switched.` : `${partsSaid(look.sets)}. ${settings(p.settings.length)}.`) : `${partsSaid(look.sets) || "Nothing that is on this computer"}. ${off ? `${settings(off)} would change.` : "Everything is like this already."}`}
                control={<span class="sprof-act">
                  {isOn ? off > 0 && <Button label={`See what changed since ${p.name}`} disabled={!!busy} onClick={() => setAsked({ kind: "look", p })}>See changes</Button>
                    : <Button label={`Switch to ${p.name}`} busy={busy === p.id} disabled={!!busy || !look} onClick={() => void go(p)}>Switch</Button>}
                  <RowMenu label={`More for ${p.name}`} disabled={!!busy} items={[
                    ...(!isOn && off > 0 ? [{ text: "See what would change", icon: "eye", run: () => setAsked({ kind: "look", p }) }] : []),
                    ...(off > 0 ? [{ text: "Update to my settings now", icon: "refresh", run: () => void update(p) }] : []),
                    { text: "Rename", icon: "edit", run: () => setAsked({ kind: "name", p }) },
                    ...(full ? [] : [{ text: "Copy", icon: "copy", run: () => copy(p) }]),
                    { text: "Remove", icon: "trash", danger: true, run: () => remove(p) },
                  ]} />
                </span>} />
          );
        })}
      </div>
      {last?.profile && <Setting id="profile-undo" title={`Switched to ${last.profile.name}`} sub={`${settings(last.changes.length)}, ${agoSaid(last.at, Date.now()).toLowerCase()}. What you changed since then stays.`}
        control={<Button busy={busy === "undo"} disabled={!!busy} onClick={() => void undo()}>Undo</Button>} />}
      <Setting id="profile-new" title={list.length ? "Make another profile" : "Make a profile"} sub={full ? `You have ${PROFILES_MOST}, which is the most Mini keeps.` : "Set Mini up the way you want it, then keep it under a name."}
        control={<Button icon="plus" disabled={full || !now} onClick={() => setAsked({ kind: "new" })}>New profile</Button>} />
      {asked?.kind === "new" && now && <NewDialog now={now} onClose={() => setAsked(undefined)} onMade={(p) => { setAsked(undefined); say(`${p.name} is kept, and on.`); }} />}
      {asked?.kind === "name" && <NameDialog p={asked.p} onClose={() => setAsked(undefined)} onName={(n) => rename(asked.p, n)} />}
      {asked?.kind === "look" && <LookDialog p={asked.p} isOn={on === asked.p.id} look={looks.get(asked.p.id)} busy={!!busy} onClose={() => setAsked(undefined)} onGo={(ids) => void go(asked.p, ids)} onUpdate={() => void update(asked.p)} />}
    </SettingGroup>
  );
}

const IDEAS = ["Work", "Evening", "Presenting"];
/** What people switch between: how Mini looks and how much it interrupts. The rest is there to tick. */
const FIRST = /^(Appearance|Notifications)/;

function NewDialog({ now, onClose, onMade }: { now: Gathered; onClose: () => void; onMade: (p: Profile) => void }) {
  const { list } = settingsProfiles.value;
  const parts = useMemo(() => { const m = new Map<string, number>(); for (const s of now.here.values()) if (canHold(s)) m.set(s.part, (m.get(s.part) ?? 0) + 1); return [...m]; }, [now]);
  const [name, setName] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(parts.flatMap(([p]) => (FIRST.test(p) ? [p] : []))));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const taken = nameTaken(name, list), n = parts.reduce((k, [p, c]) => k + (ticked.has(p) ? c : 0), 0);
  const ideas = IDEAS.filter((i) => !nameTaken(i, list));
  const ready = !!name.trim() && !taken && n > 0 && !busy;
  const make = async () => {
    if (!ready) return;
    setBusy(true); setError(undefined);
    try { onMade(await makeProfile(name, holds(now.here, (s) => ticked.has(s.part)))); } catch { setBusy(false); setError(NOT_SAVED); }
  };
  const every = ticked.size === parts.length;
  return (
    <Dialog title="New profile" sub="It holds your settings as they are now. Only the parts you tick change when you switch." width={520} onClose={onClose}
      footer={<><Button kind="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!ready} onClick={() => void make()}>{n ? `Keep ${settings(n)}` : "Keep"}</Button></>}>
      <div class="sfile">
        <div class="sprof-new">
          <Field label="Name" value={name} onInput={(v) => setName(v.slice(0, PROFILE_NAME_MOST))} placeholder="Work" autoFocus error={taken} onEnter={() => void make()} />
          {ideas.length > 0 && !name && <fieldset class="sprof-ideas" aria-label="Names to start with">{ideas.map((i) => <Button key={i} size="sm" onClick={() => setName(i)}>{i}</Button>)}</fieldset>}
        </div>
        <div class="sprof-h"><h3>What it holds</h3><Button size="sm" kind="ghost" onClick={() => setTicked(new Set(every ? [] : parts.map(([p]) => p)))}>{every ? "Tick none" : "Tick all"}</Button></div>
        <ul class="sfile-parts" aria-label="What it holds">
          {parts.map(([p, c]) => <Part key={p} name={p} note={settings(c)} checked={ticked.has(p)} onChange={(on) => { const next = new Set(ticked); if (on) next.add(p); else next.delete(p); setTicked(next); }} />)}
        </ul>
        <p class="sfile-warn sprof-out"><Icon name="shield" size={15} /><span>Passwords, keys, and what the agent and apps are allowed to do are never in a profile. Neither is anything a switch could delete, such as clipboard history.</span></p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

function NameDialog({ p, onClose, onName }: { p: Profile; onClose: () => void; onName: (name: string) => void }) {
  const [name, setName] = useState(p.name);
  const taken = nameTaken(name, settingsProfiles.value.list, p.id), ready = !!name.trim() && !taken;
  const go = () => { if (ready) onName(name.trim()); };
  return (
    <Dialog title={`Rename ${p.name}`} width={420} onClose={onClose} footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={go}>Rename</Button></>}>
      <Field ariaLabel="Name" value={name} onInput={(v) => setName(v.slice(0, PROFILE_NAME_MOST))} autoFocus error={taken} onEnter={go} />
    </Dialog>
  );
}

function LookDialog({ p, isOn, look, busy, onClose, onGo, onUpdate }: { p: Profile; isOn: boolean; look?: Look; busy: boolean; onClose: () => void; onGo: (ids: ReadonlySet<string>) => void; onUpdate: () => void }) {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const ids = look?.parts.flatMap((x) => x.changes.map((c) => c.id)) ?? [], ticked = new Set(ids.filter((i) => !off.has(i)));
  const tick = (list: readonly string[], on: boolean) => { const next = new Set(off); for (const i of list) if (on) next.delete(i); else next.add(i); setOff(next); };
  // Few enough to read are open at once.
  const isOpen = (name: string) => shut.has(name) !== ids.length <= 8;
  return (
    <Dialog title={isOn ? `Changed since ${p.name}` : `Switch to ${p.name}`} sub={isOn ? "Each line says how it is now, and how the profile has it." : "Each line says how it is now, and how it would be."} width={560} onClose={onClose}
      footer={<>{isOn ? <Button disabled={busy || !ids.length} onClick={onUpdate}>Keep these in {p.name}</Button> : <Button kind="ghost" disabled={busy} onClick={onClose}>Cancel</Button>}
        <Button kind="primary" busy={busy} disabled={busy || !ticked.size} onClick={() => onGo(ticked)}>{isOn ? `Put back ${settings(ticked.size)}` : `Switch, change ${settings(ticked.size)}`}</Button></>}>
      <div class="sfile">
        {!look ? <Loading rows={3} /> : !ids.length ? <p class="sfile-from">Everything is as {p.name} has it.</p>
          : <ul class="sfile-parts" aria-label={isOn ? "What changed" : "What would change"}>{look.parts.map((x) => <Changes key={x.name} part={x} ticked={ticked} tick={tick} open={isOpen(x.name)} onOpen={() => { const next = new Set(shut); if (!next.delete(x.name)) next.add(x.name); setShut(next); }} />)}</ul>}
        {!!look?.out.length && <details class="sfile-out"><summary>{settings(look.out.length)} {look.out.length === 1 ? "stays" : "stay"} as {look.out.length === 1 ? "it is" : "they are"}</summary><ul>{look.out.map((o, i) => <li key={i}><b>{o.title}</b><span class="why">{o.why}</span></li>)}</ul></details>}
      </div>
    </Dialog>
  );
}
