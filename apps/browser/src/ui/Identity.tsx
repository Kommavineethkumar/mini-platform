// Which identity a tab uses, shown before the person navigates (Prompt 33, docs/design/browser-project-identities.md).
// The chip sits at the start of the address bar on every tab, the new tab page included; its panel says where this tab's
// site state is kept, lets the person pick (mouse or keyboard) the profile new tabs open in, add a profile for a Portal
// project, and clear one project profile alone. The deep-link dialog asks when a link names a project with no profile here.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, MenuItem, MenuSep } from "@mini/kit";
import { Popup } from "./common";
import { identityOf, labelOf, pickerChoices, pickerKey, sameIdentity, storeOf, type Identity, type PickerState } from "../core/identity";
import type { Tab } from "../core/types";
import { mini } from "../mini";
import { projectChoices, type ProjectChoice } from "../portalShare";
import { chooseNewTabIdentity, clearProfile, ensureProfile, openIn } from "../profiles";
import { newTabIdentity, profiles, projectsSupported } from "../profileState";
import { quietToast } from "../live";
import { useOcclusion } from "../tabActions";

const ICON: Record<Identity["kind"], string> = { personal: "user", project: "folder", agent: "agent", private: "eyeoff" };

/** The chip: this tab's identity. A new tab with nothing typed yet already shows where it will sign in. */
export function IdentityChip({ tab, onOpen, active }: { tab: Tab | undefined; onOpen: (el: Element) => void; active?: boolean }) {
  const id = tab ? identityOf(tab) : newTabIdentity.value;
  const l = labelOf(id, profiles.value);
  return (
    <button type="button" class={`chip id-chip id-${l.kind}${l.missing ? " id-missing" : ""}`} data-identity={storeOf(id)} aria-haspopup="dialog" aria-expanded={!!active}
      aria-label={`Profile: ${l.label}. ${l.detail} Profile options`} title={l.detail} onClick={(e) => onOpen(e.currentTarget as Element)}>
      <Icon name={ICON[l.kind]} size={12} /><span class="id-name">{l.label}</span>
    </button>
  );
}

/** The listbox of profiles for new tabs: arrows, Home/End, Enter or Space, Escape, and 1–9 pick without the mouse. */
export function ProfilePicker({ onChose }: { onChose: (id: Identity) => void }) {
  const choices = pickerChoices(profiles.value);
  const current = Math.max(0, choices.findIndex((c) => sameIdentity(c, newTabIdentity.value)));
  const [s, setS] = useState<PickerState>({ index: current, open: true });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const onKey = (e: KeyboardEvent) => {
    const r = pickerKey(s, e.key, choices.length);
    if (!r.handled) return;
    e.preventDefault(); e.stopPropagation();
    setS({ ...r.state, open: true });
    if (r.chose !== undefined) onChose(choices[r.chose]!);
  };
  return (
    <div ref={ref} class="id-list" role="listbox" tabIndex={0} aria-label="Profile for new tabs" aria-activedescendant={`id-opt-${s.index}`} onKeyDown={onKey}>
      {choices.map((c, i) => {
        const l = labelOf(c, profiles.value);
        return (
          <div id={`id-opt-${i}`} key={storeOf(c)} role="option" aria-selected={i === s.index} class={`id-opt${i === s.index ? " on" : ""}`} onClick={() => onChose(c)}>
            <Icon name={ICON[l.kind]} size={12} /><span>{l.label}</span>{i < 9 && <kbd>{i + 1}</kbd>}
            {sameIdentity(c, newTabIdentity.value) && <Icon name="check" size={12} />}
          </div>
        );
      })}
    </div>
  );
}

/** The chip's panel. */
export function IdentityPanel({ tab, x, y, onClose, onAdd, onClear }: { tab: Tab | undefined; x: number; y: number; onClose: () => void; onAdd: () => void; onClear: (key: string) => void }) {
  const id = tab ? identityOf(tab) : newTabIdentity.value;
  const l = labelOf(id, profiles.value);
  const chose = async (to: Identity) => {
    onClose();
    const r = await chooseNewTabIdentity(to);
    quietToast(r.others ? `New tabs open in ${r.label}. ${r.others} open ${r.others === 1 ? "tab stays" : "tabs stay"} in ${r.others === 1 ? "its" : "their"} own profile.` : `New tabs open in ${r.label}.`);
  };
  return (
    <Popup label="Profile" x={x} y={y} width={300} onClose={onClose}>
      <div class="sec-title">{tab ? "This tab" : "New tab"}: {l.label}</div>
      <div class="id-detail muted">{l.detail}</div>
      <MenuSep />
      <div class="sec-title">New tabs open in</div>
      <ProfilePicker onChose={(c) => void chose(c)} />
      {!projectsSupported.value && <div class="id-detail muted">This computer cannot keep project profiles apart, so they are not offered.</div>}
      <MenuSep />
      {tab && id.kind !== "agent" && id.kind !== "private" && <MenuItem icon="plus" onClick={() => { onClose(); void openIn("mini://newtab", id, { after: tab.id }); }}>New tab in {l.label}</MenuItem>}
      {projectsSupported.value && <MenuItem icon="folder" onClick={() => { onClose(); onAdd(); }}>Add a profile for a project…</MenuItem>}
      {id.kind === "project" && !l.missing && <MenuItem icon="trash" danger onClick={() => { onClose(); onClear(id.key); }}>Clear this project profile…</MenuItem>}
    </Popup>
  );
}

/** "Add a profile for a project": the person's Portal projects that have none here yet. */
export function AddProfileDialog({ onClose, onMade }: { onClose: () => void; onMade?: (key: string) => void }) {
  useOcclusion(true, "profile");
  const account = mini.context?.account;
  const [choices, setChoices] = useState<ProjectChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!account) { setChoices([]); return; }
    let live = true;
    projectChoices(mini.portal, account).then((c) => { if (live) setChoices(c); }, (e) => { if (live) { setChoices([]); setError((e as Error).message); } });
    return () => { live = false; };
  }, [account]);
  const open = (choices ?? []).filter((c) => !profiles.value.some((p) => p.projectId === c.projectId));
  const make = async (c: ProjectChoice) => {
    try { const p = await ensureProfile({ id: c.projectId, name: c.projectName, orgName: c.orgName }); onMade?.(p.key); onClose(); quietToast(`${p.name} has its own profile now.`); }
    catch (e) { setError((e as Error).message); }
  };
  return (
    <Dialog title="Add a project profile" sub="A project profile keeps its own sign-ins, site data and history, apart from your personal profile." width={460} onClose={onClose}
      footer={<Button onClick={onClose}>Close</Button>}>
      {!account && <p class="muted">Sign in to a Portal to make profiles for its projects.</p>}
      {account && choices === null && <p class="muted">Loading your projects…</p>}
      {choices && account && !open.length && !error && <p class="muted">Every project you belong to already has a profile here.</p>}
      {error && <p class="err" role="alert">{error}</p>}
      <div role="list">{open.map((c) => <div role="listitem" class="id-row" key={c.projectId}><span>{c.projectName} <span class="muted">· {c.orgName}</span></span><Button size="sm" onClick={() => void make(c)}>Add</Button></div>)}</div>
    </Dialog>
  );
}

/** A deep link for a project that has no profile here (or a computer that cannot keep one apart): ask, never guess. */
export function LinkAskDialog({ ask, url, onClose }: { ask: { projectId: string; projectName?: string; reason: "no_profile" | "unsupported" }; url: string; onClose: () => void }) {
  useOcclusion(true, "profile-ask");
  const name = ask.projectName || "this project";
  const [error, setError] = useState<string | null>(null);
  const make = async () => {
    try { const p = await ensureProfile({ id: ask.projectId, name: ask.projectName || ask.projectId }); await openIn(url, { kind: "project", key: p.key }); onClose(); }
    catch (e) { setError((e as Error).message); }
  };
  const personal = async () => { await openIn(url, { kind: "personal" }); onClose(); };
  return (
    <Dialog title={`Open a link for ${name}?`} width={460} onClose={onClose}
      sub={ask.reason === "unsupported"
        ? `This link is for ${name}, but this computer cannot keep a project's sign-ins apart. It can open in your personal profile, with your own accounts.`
        : `This link is for ${name}, which has no profile on this computer. Mini will not open it with another profile's accounts.`}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button onClick={() => void personal()}>Open in Personal</Button>
        {ask.reason === "no_profile" && <Button kind="primary" onClick={() => void make()}>Make a profile for {name}</Button>}
      </>}>
      <p class="muted id-url">{url}</p>
      {error && <p class="err" role="alert">{error}</p>}
    </Dialog>
  );
}

/** "Clear this project profile": says exactly what goes and what stays before anything is deleted. */
export function ClearProfileDialog({ profileKey, onClose }: { profileKey: string; onClose: () => void }) {
  useOcclusion(true, "profile-clear");
  const l = labelOf({ kind: "project", key: profileKey }, profiles.value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  const go = async () => {
    setBusy(true); setError(null);
    try {
      const r = await clearProfile(profileKey, { remove });
      quietToast(`${l.label} was cleared${r.closed ? `; ${r.closed} ${r.closed === 1 ? "tab" : "tabs"} closed` : ""}.`);
      onClose();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <Dialog title={`Clear ${l.label}?`} width={460} onClose={onClose}
      sub="Its tabs close, and its sign-ins, cookies, site data, remembered permissions and history are deleted. Your personal profile, the agent's and other projects are not touched."
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="danger" disabled={busy} onClick={() => void go()}>Clear profile</Button></>}>
      <label class="id-row"><input type="checkbox" checked={remove} onChange={(e) => setRemove((e.currentTarget as HTMLInputElement).checked)} /> Also remove the profile from this computer</label>
      {error && <p class="err" role="alert">{error}</p>}
    </Dialog>
  );
}
