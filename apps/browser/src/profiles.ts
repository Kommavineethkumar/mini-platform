// Project profile actions (Prompt 33, docs/design/browser-project-identities.md): load and save the list, make a profile for a
// Portal project, choose the profile new tabs use, open a link where it belongs, and clear one project profile alone.
import { clearPlan, labelOf, newProfile, planLink, profileField, readProfiles, sameIdentity, storeOf, switchDefault, PERSONAL, type Identity, type LinkPlan, type LinkRequest, type ProjectProfile } from "./core/identity";
import { KV } from "./core/types";
import type { OpenedBy } from "./core/kinOpened";
import { mini } from "./mini";
import { snapshots } from "./lookAgain";
import { closePage, ensurePage } from "./pages";
import { clearHistory, dispatch, hostHistory, tabs, uid } from "./state";
import { batchCloseActions } from "./tabActions";
import { wv } from "./webview";
import { forgetTyped } from "./typedGate";
import { heldTabs, newTabIdentity, profiles, projectsSupported } from "./profileState";

let latestProfileRead = 0;
let loadedProfileScope: string | undefined;
let inventoryPublication: { scope: string } | undefined;
let latestDefaultChoice: { scope: string; saving: boolean } | undefined;

function publishInventory(scope: string, list: ProjectProfile[]) {
  inventoryPublication = { scope };
  profiles.value = list;
}

export async function loadProfiles() {
  const read = ++latestProfileRead;
  const { account, workspace, project } = mini.context ?? {};
  const scope = JSON.stringify([account, workspace, project]);
  const inventoryAtRead = inventoryPublication;
  const choiceAtRead = latestDefaultChoice;
  const duringChoice = choiceAtRead?.scope === scope && choiceAtRead.saving;
  const [listRead, defaultRead] = await Promise.allSettled([
    mini.kv.get(KV.profiles, workspace),
    mini.kv.get<string>(KV.newTabProfile, workspace),
  ]);
  const live = mini.context;
  if (read !== latestProfileRead || live?.account !== account || live?.workspace !== workspace || live?.project !== project) return false;
  // A read begun before a local choice, or while it was saving, can contain the old default.
  const keepLocalChoice = latestDefaultChoice?.scope === scope && (latestDefaultChoice !== choiceAtRead || duringChoice);
  // A confirmed Add/Remove that settled after this read started owns the visible inventory.
  const keepLocalInventory = inventoryPublication?.scope === scope && inventoryPublication !== inventoryAtRead;
  if (listRead.status === "rejected" || defaultRead.status === "rejected") {
    // A transient failure is not an empty list; keep the last verified choice only in its original context.
    if (loadedProfileScope !== scope) {
      if (inventoryPublication?.scope !== scope) {
        inventoryPublication = undefined;
        profiles.value = [];
      }
      if (!keepLocalChoice) newTabIdentity.value = PERSONAL;
      loadedProfileScope = undefined;
    }
    return false;
  }
  loadedProfileScope = scope;
  if (!keepLocalInventory) {
    try { publishInventory(scope, readProfiles(listRead.value)); } catch { publishInventory(scope, []); }
  }
  if (!keepLocalChoice) {
    const stored = defaultRead.value;
    const key = typeof stored === "string" && stored.startsWith("project-") ? stored.slice(8) : null;
    newTabIdentity.value = key && profiles.value.some((p) => p.key === key) ? { kind: "project", key } : PERSONAL;
  }
  return true;
}

/** Another Browser view changed the list: read it again, and open the tabs that were waiting for a profile that is now here. */
export async function refreshProfiles() {
  if (!(await loadProfiles())) return;
  for (const id of Object.keys(heldTabs.value)) {
    const t = tabs.value.tabs.find((x) => x.id === id);
    if (t) void ensurePage(t).catch(() => {});
  }
}

let profileWrites: Promise<unknown> = Promise.resolve();

/** A profile is not usable until storage confirms it; serialise saves made by this view. */
function updateProfiles<T>(update: (list: ProjectProfile[]) => { list: ProjectProfile[]; value: T }): Promise<T> {
  const { account, workspace, project } = mini.context ?? {};
  const assertCurrent = () => {
    const live = mini.context;
    if (live?.account !== account || live?.workspace !== workspace || live?.project !== project)
      throw new Error("The workspace changed. Open the project profile again.");
  };
  const next = profileWrites.then(async () => {
    assertCurrent();
    const latest = readProfiles(await mini.kv.get(KV.profiles, workspace));
    assertCurrent();
    const result = update(latest);
    if (result.list !== latest) await mini.kv.set(KV.profiles, result.list, workspace);
    assertCurrent();
    publishInventory(JSON.stringify([account, workspace, project]), result.list);
    return result.value;
  });
  profileWrites = next.catch(() => {});
  return next;
}

/** Make the profile of a Portal project (or find the one that has already been saved). */
export function ensureProfile(project: { id: string; name: string; orgName?: string }): Promise<ProjectProfile> {
  return updateProfiles(list => {
    const have = list.find(p => p.projectId === project.id);
    if (have) return { list, value: have };
    const p = newProfile(project, list, Date.now());
    if (!p) throw new Error("This project's id cannot name a profile.");
    return { list: [...list, p], value: p };
  });
}

let defaultProfileWrites: Promise<unknown> = Promise.resolve();

/** Choose the profile new tabs open in. Open tabs keep theirs; a save may be unconfirmed. */
export async function chooseNewTabIdentity(to: Identity): Promise<{ others: number; label: string; outcome: "saved" | "unconfirmed" | "superseded" }> {
  const r = switchDefault(tabs.value.tabs, to);
  const { account, workspace, project } = mini.context ?? {};
  const scopeMatches = () => {
    const live = mini.context;
    return live?.account === account && live?.workspace === workspace && live?.project === project;
  };
  const choice = { scope: JSON.stringify([account, workspace, project]), saving: true };
  latestDefaultChoice = choice;
  newTabIdentity.value = r.default;
  // The picker closes immediately; persist rapid choices in order without carrying queued writes into another scope.
  const write = defaultProfileWrites.then(async () => {
    if (!scopeMatches()) return false;
    await mini.kv.set(KV.newTabProfile, storeOf(r.default), workspace);
    return true;
  }).catch(() => false);
  defaultProfileWrites = write;
  const saved = await write;
  choice.saving = false;
  const outcome = choice !== latestDefaultChoice || !scopeMatches() || !sameIdentity(newTabIdentity.peek(), r.default)
    ? "superseded" : saved ? "saved" : "unconfirmed";
  return { others: r.others.length, label: labelOf(r.default, profiles.value).label, outcome };
}

/** Open a tab in an identity. `openedBy` (Kin): the row in another app whose link this is; the reducer drops it on a private tab. */
export async function openIn(url: string, id: Identity, opts: { after?: string; activate?: boolean; parentId?: string | null; openedBy?: OpenedBy } = {}) {
  const tabId = uid("t");
  const profile = profileField(id);
  await dispatch({ type: "open", id: tabId, url, private: id.kind === "private", agent: false, after: opts.after, activate: opts.activate ?? true, now: Date.now(), parentId: opts.parentId, ...(profile ? { profile } : {}), ...(opts.openedBy ? { openedBy: opts.openedBy } : {}) });
  return tabId;
}

/** Where a link would open, with this computer's profiles. */
export const planFor = (req: LinkRequest): LinkPlan => planLink(req, profiles.value, projectsSupported.value);

/**
 * Clear one project profile: its tabs close, the engines delete its cookies, site storage, cache and remembered permissions,
 * and its history goes (here and on the host), with the page text Look again kept in it. With `remove`, the profile itself is forgotten too. Personal is never touched.
 */
export async function clearProfile(key: string, opts: { remove?: boolean } = {}): Promise<{ closed: number; engines: string[] }> {
  const plan = clearPlan(key, tabs.value.tabs);
  if (!plan) throw new Error("That is not a project profile.");
  await mini.cap("host.webview", "clearStore.check", { store: plan.store });
  const closeTabs = clearPlan(key, tabs.value.tabs)?.closeTabs ?? [];
  for (const id of closeTabs) await closePage(id).catch(() => {});
  // In one step: what comes in front then is never a page that another window shows, and never one of this profile's own.
  const going = new Set(closeTabs), leaving = tabs.peek().tabs.filter((t) => going.has(t.id));
  if (leaving.length) await dispatch(...batchCloseActions(leaving).map((a) => (a.type === "open" ? { ...a, profile: undefined } : a)));
  const r = await wv.clearStore(plan.store);
  await clearHistory((h) => h.profile === plan.store);
  // Look again: the text kept of this profile's pages goes with its history.
  await snapshots().forgetProfile(plan.store).catch(() => 0);
  // So do the words typed on them (Labs, Keep what you type).
  await forgetTyped({ profile: plan.store }).catch(() => {});
  try { await mini.request("DELETE", `/api/v1/history?profile=${encodeURIComponent(plan.store)}`); } catch { /* an older host */ }
  hostHistory.value = hostHistory.value.filter((h) => h.profile !== plan.store);
  if (opts.remove) {
    await updateProfiles(list => ({ list: list.filter(p => p.key !== key), value: undefined }));
    if (newTabIdentity.value.kind === "project" && newTabIdentity.value.key === key) await chooseNewTabIdentity(PERSONAL);
  }
  return { closed: closeTabs.length, engines: r?.cleared ?? [] };
}
