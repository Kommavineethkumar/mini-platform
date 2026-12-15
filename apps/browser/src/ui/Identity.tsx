// Which identity a tab uses, shown before the person navigates (Prompt 33, docs/design/browser-project-identities.md).
// The chip sits at the start of the address bar on every tab, the new tab page included; its panel says where this tab's
// site state is kept, lets the person pick (mouse or keyboard) the profile new tabs open in, add a profile for a Portal
// project, and clear one project profile alone. The deep-link dialog asks when a link names a project with no profile here.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Icon, ListRow, MenuItem, MenuSep } from "@mini/kit";
import { Popup } from "./common";
import { identityOf, labelOf, PERSONAL, pickerChoices, pickerKey, sameIdentity, storeOf, type Identity } from "../core/identity";
import { KV, type Tab } from "../core/types";
import type { OpenedBy } from "../core/kinOpened";
import { mini } from "../mini";
import { projectChoices, type ProjectChoice } from "../portalShare";
import { chooseNewTabIdentity, clearProfile, ensureProfile, openIn } from "../profiles";
import { newTabIdentity, profiles, projectsSupported } from "../profileState";
import { quietToast } from "../live";
import { useOcclusion } from "../tabActions";

export { IdentityChip } from "./IdentityChip";

const ICON: Record<Identity["kind"], string> = { personal: "user", project: "folder", agent: "agent", private: "eyeoff" };

/** The listbox of profiles for new tabs: arrows, Home/End, Enter or Space, Escape, and 1–9 pick without the mouse. */
export function ProfilePicker({ onChose }: { onChose: (id: Identity) => void }) {
  const choices = pickerChoices(profiles.value);
  const [highlighted, setHighlighted] = useState(() => choices.find((c) => sameIdentity(c, newTabIdentity.value)) ?? PERSONAL);
  const cursor = useRef(highlighted);
  const index = choices.findIndex((c) => sameIdentity(c, highlighted));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  // A saved inventory refresh can retire a painted option before its event is handled.
  const stillOffered = (id: Identity) => id.kind !== "project" || profiles.peek().some(profile => profile.key === id.key);
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    const currentIndex = choices.findIndex((c) => sameIdentity(c, cursor.current));
    const start = currentIndex < 0 && e.key === "ArrowUp" ? 0 : currentIndex;
    const r = pickerKey({ index: start, open: true }, e.key, choices.length);
    if (!r.handled || (r.chose !== undefined && (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey))) return;
    e.preventDefault(); e.stopPropagation();
    if ((e.repeat && r.chose !== undefined) || (currentIndex < 0 && (e.key === "Enter" || e.key === " "))) return;
    if (e.key === "Escape") return;
    const next = choices[r.state.index];
    if (!next || (r.chose !== undefined && !stillOffered(next))) return;
    cursor.current = next;
    setHighlighted(next);
    if (r.chose !== undefined) onChose(next);
  };
  return (
    <div ref={ref} class="id-list" role="listbox" tabIndex={0} aria-label="Profile for new tabs" aria-activedescendant={index < 0 ? undefined : `id-opt-${index}`} onKeyDown={onKey}>
      {choices.map((c, i) => {
        const l = labelOf(c, profiles.value);
        return (
          <ListRow id={`id-opt-${i}`} key={storeOf(c)} role="option" size="sm" selected={i === index} onClick={() => { if (stillOffered(c)) onChose(c); }}
            lead={<Icon name={ICON[l.kind]} size={12} />} title={l.label} meta={i < 9 ? <kbd>{i + 1}</kbd> : undefined}
            trail={sameIdentity(c, newTabIdentity.value) ? <Icon name="check" size={12} /> : undefined} />
        );
      })}
    </div>
  );
}

/** The chip's panel. */
export function IdentityPanel({ tab, x, y, onClose, onAdd, onClear }: { tab: Tab | undefined; x: number; y: number; onClose: () => void; onAdd: () => void; onClear: (key: string) => void }) {
  const id = tab ? identityOf(tab) : newTabIdentity.value;
  const l = labelOf(id, profiles.value);
  const live = useRef(true);
  useLayoutEffect(() => () => { live.current = false; }, []);
  const close = () => {
    if (!live.current) return false;
    live.current = false;
    onClose();
    return true;
  };
  const chose = async (to: Identity) => {
    if (!close()) return;
    const r = await chooseNewTabIdentity(to);
    if (r.outcome === "superseded") return;
    if (r.outcome === "unconfirmed") {
      quietToast(`New tabs open in ${r.label} now, but Browser couldn’t confirm this choice will be remembered.`);
      return;
    }
    quietToast(r.others ? `New tabs open in ${r.label}. ${r.others} open ${r.others === 1 ? "tab stays" : "tabs stay"} in ${r.others === 1 ? "its" : "their"} own profile.` : `New tabs open in ${r.label}.`);
  };
  return (
    <Popup label="Profile" x={x} y={y} width={300} onClose={close}>
      <div class="sec-title">{tab ? "This tab" : "New tab"}: {l.label}</div>
      <div class="id-detail muted">{l.detail}</div>
      <MenuSep />
      <div class="sec-title">New tabs open in</div>
      <ProfilePicker onChose={(c) => void chose(c)} />
      {!projectsSupported.value && <div class="id-detail muted">This computer cannot keep project profiles apart, so they are not offered.</div>}
      <MenuSep />
      {tab && id.kind !== "agent" && id.kind !== "private" && <MenuItem icon="plus" onClick={() => { if (close()) void openIn("mini://newtab", id, { after: tab.id }); }}>New tab in {l.label}</MenuItem>}
      {projectsSupported.value && <MenuItem icon="folder" onClick={() => { if (close()) onAdd(); }}>Add a profile for a project…</MenuItem>}
      {id.kind === "project" && !l.missing && <MenuItem icon="trash" danger onClick={() => { if (close()) onClear(id.key); }}>Clear this project profile…</MenuItem>}
    </Popup>
  );
}

/** "Add a profile for a project": the person's Portal projects that have none here yet. */
export function AddProfileDialog({ onClose, onMade }: { onClose: () => void; onMade?: (key: string) => void }) {
  useOcclusion(true, "profile");
  const account = mini.context?.account;
  return <AddProfileReview key={account} account={account} onClose={onClose} onMade={onMade} />;
}

function AddProfileReview({ account, onClose, onMade }: { account?: string; onClose: () => void; onMade?: (key: string) => void }) {
  const [choices, setChoices] = useState<ProjectChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const live = useRef(false);
  const pending = useRef(false);
  const reading = useRef(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const loadingStatus = useRef<HTMLParagraphElement>(null);
  const retryBox = useRef<HTMLDivElement>(null);
  const projectList = useRef<HTMLDivElement>(null);
  const retryFocus = useRef<{ from: HTMLElement; waiting?: HTMLElement }>();
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const current = () => live.current && mini.context?.account === account;
  useLayoutEffect(() => {
    const focus = retryFocus.current;
    if (!focus || !current()) return;
    const active = document.activeElement;
    if (active !== (focus.waiting ?? focus.from) && active !== document.body) {
      retryFocus.current = undefined;
      return;
    }
    if (choices === null) {
      focus.waiting = loadingStatus.current ?? undefined;
      focus.waiting?.focus({ preventScroll: true });
      return;
    }
    retryFocus.current = undefined;
    (loadFailed ? retryBox.current?.querySelector("button") : projectList.current)?.focus({ preventScroll: true });
  }, [choices, loadFailed]);
  const load = async (from?: EventTarget | null) => {
    if (!account || !current() || reading.current) return;
    reading.current = true;
    retryFocus.current = from instanceof HTMLElement && document.activeElement === from ? { from } : undefined;
    setLoadFailed(false);
    setError(null);
    setChoices(null);
    try {
      const result = await projectChoices(mini.portal, account);
      if (current()) setChoices(result);
    } catch (e) {
      if (current()) {
        setChoices([]);
        setLoadFailed(true);
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally { reading.current = false; }
  };
  useEffect(() => { void load(); }, [account]);
  const open = (choices ?? []).filter((c) => !profiles.value.some((p) => p.projectId === c.projectId));
  const close = () => {
    if (pending.current || !current()) return;
    live.current = false;
    onClose();
  };
  const make = async (c: ProjectChoice) => {
    if (!current() || pending.current || profiles.value.some(p => p.projectId === c.projectId)) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const p = await ensureProfile({ id: c.projectId, name: c.projectName, orgName: c.orgName });
      if (!current()) return;
      onMade?.(p.key);
      onClose();
      quietToast(`${p.name} has its own profile now.`);
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : String(e));
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  };
  return (
    <Dialog title="Add a project profile" sub="A project profile keeps its own sign-ins, site data and history, apart from your personal profile." width={460} onClose={close}
      footer={<Button disabled={busy} onClick={close}>Close</Button>}>
      {!account && <p class="muted">Sign in to a Portal to make profiles for its projects.</p>}
      {account && choices === null && <p ref={loadingStatus} role="status" tabIndex={-1} class="muted" onBlur={e => {
        if (e.relatedTarget instanceof Element && e.relatedTarget !== document.body) retryFocus.current = undefined;
      }}>Loading your projects…</p>}
      {choices && account && !open.length && !loadFailed && !error && !busy && <p class="muted">
        {choices.length ? "Every project you belong to already has a profile here." : "No projects are listed for this account."}
      </p>}
      {error && <p class="err" role="alert">{error}</p>}
      {loadFailed && <div ref={retryBox}><Button size="sm" onClick={e => void load(e.currentTarget)}>Retry loading projects</Button></div>}
      <div ref={projectList} role="list" aria-label="Available projects" tabIndex={-1}>{open.map((c) => <div role="listitem" class="id-row" key={c.projectId}><span>{c.projectName} <span class="muted">· {c.orgName}</span></span><Button disabled={busy} size="sm" onClick={() => void make(c)}>Add</Button></div>)}</div>
    </Dialog>
  );
}

/** A deep link for a project that has no profile here (or a computer that cannot keep one apart): ask, never guess. */
export function LinkAskDialog({ ask, url, openedBy, onClose }: { ask: { projectId: string; projectName?: string; reason: "no_profile" | "unsupported" }; url: string; openedBy?: OpenedBy; onClose: () => void }) {
  useOcclusion(true, "profile-ask");
  const name = ask.projectName || "this project";
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [retired, setRetired] = useState(false);
  const active = useRef<{ scope: string; retired: boolean }>();
  const opening = useRef<object>();
  const contextKey = () => JSON.stringify([mini.context?.account, mini.context?.org, mini.context?.workspace, mini.context?.project]);
  const retireIfChanged = () => {
    const view = active.current;
    if (!view || view.retired || contextKey() === view.scope) return;
    view.retired = true;
    setRetired(true);
    setBusy(false);
    setError(null);
  };
  useLayoutEffect(() => {
    active.current = { scope: contextKey(), retired: false };
    setRetired(false);
    setBusy(false);
    setError(null);
    const off = mini.on?.("context", retireIfChanged);
    return () => { active.current = undefined; off?.(); };
  }, [url, ask.projectId, ask.reason]);
  const close = () => {
    const view = active.current;
    if (!view || (!view.retired && opening.current === view)) return;
    active.current = undefined;
    onClose();
  };
  const choose = async (project: boolean) => {
    retireIfChanged();
    const view = active.current;
    if (!view || view.retired || opening.current === view) return;
    const current = () => active.current === view && !view.retired && contextKey() === view.scope;
    opening.current = view;
    setBusy(true);
    setError(null);
    try {
      const profile = project ? await ensureProfile({ id: ask.projectId, name: ask.projectName || ask.projectId }) : undefined;
      if (!current()) return;
      const where: Identity = profile ? { kind: "project", key: profile.key } : { kind: "personal" };
      await (openedBy ? openIn(url, where, { openedBy }) : openIn(url, where));
      if (current()) onClose();
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (opening.current === view) opening.current = undefined;
      if (active.current === view) setBusy(false);
    }
  };
  return (
    <Dialog title={`Open a link for ${name}?`} width={460} onClose={close}
      sub={ask.reason === "unsupported"
        ? `This link is for ${name}, but this computer cannot keep a project's sign-ins apart. It can open in your personal profile, with your own accounts.`
        : `This link is for ${name}, which has no profile on this computer. Mini will not open it with another profile's accounts.`}
      footer={retired ? <Button onClick={close}>Close</Button> : <>
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button disabled={busy} onClick={() => void choose(false)}>Open in Personal</Button>
        {ask.reason === "no_profile" && <Button kind="primary" disabled={busy} onClick={() => void choose(true)}>Make a profile for {name}</Button>}
      </>}>
      {retired ? <p class="err" role="alert">The workspace changed. Reopen the link to review where it should open.</p> : <>
        <p class="muted id-url">{url}</p>
        {error && <p class="err" role="alert">{error}</p>}
      </>}
    </Dialog>
  );
}

/** "Clear this project profile": says exactly what goes and what stays before anything is deleted. */
export function ClearProfileDialog({ profileKey, onClose }: { profileKey: string; onClose: () => void }) {
  return <ClearProfileReview key={profileKey} profileKey={profileKey} onClose={onClose} />;
}

function ClearProfileReview({ profileKey, onClose }: { profileKey: string; onClose: () => void }) {
  useOcclusion(true, "profile-clear");
  const scopeKey = () => JSON.stringify([mini.context?.account, mini.context?.org, mini.context?.workspace, mini.context?.project]);
  const [review] = useState(() => {
    const profile = profiles.peek().find((item) => item.key === profileKey);
    return {
      profile: profile && { ...profile }, scope: scopeKey(),
      app: mini.app?.id, workspace: mini.context?.workspace,
    };
  });
  const l = labelOf({ kind: "project", key: profileKey }, review.profile ? [review.profile] : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  const removeBox = useRef<HTMLInputElement | null>(null);
  const live = useRef(false);
  const pending = useRef(false);
  const retired = useRef(false);
  const [reviewChanged, setReviewChanged] = useState(false);
  const matches = (list: ReturnType<typeof profiles.peek>) => {
    const old = review.profile;
    const current = list.find((item) => item.key === profileKey);
    return !!old && !!current && old.projectId === current.projectId && old.createdAt === current.createdAt &&
      old.name === current.name && old.orgName === current.orgName;
  };
  const retireReview = () => {
    if (!live.current || retired.current) return;
    retired.current = true;
    setReviewChanged(true);
  };
  useLayoutEffect(() => {
    live.current = true;
    const offProfiles = profiles.subscribe((list) => {
      if (review.profile && !matches(list)) retireReview();
    });
    const offContext = mini.on("context", () => { if (scopeKey() !== review.scope) retireReview(); });
    const offStorage = mini.on("storage.changed", (event) => {
      // This event names only the list. Even an equal refreshed row could have been removed and recreated.
      if (review.app && review.workspace && event.appId === review.app &&
          event.workspace === review.workspace && event.key === KV.profiles) retireReview();
    });
    return () => {
      live.current = false;
      offProfiles();
      offContext();
      offStorage();
    };
  }, []);
  const close = () => {
    if (pending.current || !live.current) return;
    live.current = false;
    onClose();
  };
  const go = async () => {
    if (!live.current || pending.current || retired.current || l.missing) return;
    if (scopeKey() !== review.scope || !matches(profiles.peek())) { retireReview(); return; }
    pending.current = true;
    setBusy(true); setError(null);
    try {
      const r = await clearProfile(profileKey, { remove: removeBox.current?.checked === true });
      if (!live.current) return;
      quietToast(`${l.label} was cleared${r.closed ? `; ${r.closed} ${r.closed === 1 ? "tab" : "tabs"} closed` : ""}.`);
      onClose();
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  };
  return (
    <Dialog title={`Clear ${l.label}?`} width={460} onClose={close}
      sub="Its tabs close, and its sign-ins, cookies, site data, remembered permissions and history are deleted. Your personal profile, the agent's and other projects are not touched."
      footer={<><Button disabled={busy} onClick={close}>Cancel</Button><Button kind="danger" disabled={busy || l.missing || reviewChanged} onClick={() => void go()}>Clear profile</Button></>}>
      <div class="id-row"><Checkbox checked={remove} onChange={setRemove} inputRef={(el) => { removeBox.current = el; }} disabled={busy || reviewChanged} label="Also remove the profile from this computer" /></div>
      {reviewChanged && !busy
        ? <p class="err" role="alert">The project profile list changed. Close and reopen this review before clearing a profile.</p>
        : error && <p class="err" role="alert">{error}</p>}
    </Dialog>
  );
}
