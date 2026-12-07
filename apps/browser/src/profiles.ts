// Project profile actions (Prompt 33, docs/design/browser-project-identities.md): load and save the list, make a profile for a
// Portal project, choose the profile new tabs use, open a link where it belongs, and clear one project profile alone.
import { clearPlan, labelOf, newProfile, planLink, profileField, readProfiles, storeOf, switchDefault, PERSONAL, type Identity, type LinkPlan, type LinkRequest, type ProjectProfile } from "./core/identity";
import { KV } from "./core/types";
import { mini } from "./mini";
import { closePage, ensurePage } from "./pages";
import { clearHistory, dispatch, hostHistory, tabs, uid } from "./state";
import { wv } from "./webview";
import { heldTabs, newTabIdentity, profiles, projectsSupported } from "./profileState";

export async function loadProfiles() {
  const [rawProfiles, stored] = await Promise.all([
    mini.kv.get(KV.profiles).catch(() => undefined),
    mini.kv.get<string>(KV.newTabProfile).catch(() => undefined),
  ]);
  try { profiles.value = readProfiles(rawProfiles); } catch { profiles.value = []; }
  const key = typeof stored === "string" && stored.startsWith("project-") ? stored.slice(8) : null;
  newTabIdentity.value = key && profiles.value.some((p) => p.key === key) ? { kind: "project", key } : PERSONAL;
}

/** Another Browser view changed the list: read it again, and open the tabs that were waiting for a profile that is now here. */
export async function refreshProfiles() {
  await loadProfiles();
  for (const id of Object.keys(heldTabs.value)) {
    const t = tabs.value.tabs.find((x) => x.id === id);
    if (t) void ensurePage(t).catch(() => {});
  }
}

async function saveProfiles(list: ProjectProfile[]) {
  profiles.value = list;
  await mini.kv.set(KV.profiles, list);
}

/** Make the profile of a Portal project (or find the one there is). */
export async function ensureProfile(project: { id: string; name: string; orgName?: string }): Promise<ProjectProfile> {
  const have = profiles.value.find((p) => p.projectId === project.id);
  if (have) return have;
  const p = newProfile(project, profiles.value, Date.now());
  if (!p) throw new Error("This project's id cannot name a profile.");
  await saveProfiles([...profiles.value, p]);
  return p;
}

/** Choose the profile new tabs open in. Open tabs keep theirs; the answer says how many stay elsewhere. */
export async function chooseNewTabIdentity(to: Identity): Promise<{ others: number; label: string }> {
  const r = switchDefault(tabs.value.tabs, to);
  newTabIdentity.value = r.default;
  try { await mini.kv.set(KV.newTabProfile, storeOf(r.default)); } catch { /* kept for this session */ }
  return { others: r.others.length, label: labelOf(r.default, profiles.value).label };
}

/** Open a tab in an identity. */
export async function openIn(url: string, id: Identity, opts: { after?: string; activate?: boolean; parentId?: string | null } = {}) {
  const tabId = uid("t");
  const profile = profileField(id);
  await dispatch({ type: "open", id: tabId, url, private: id.kind === "private", agent: false, after: opts.after, activate: opts.activate ?? true, now: Date.now(), parentId: opts.parentId, ...(profile ? { profile } : {}) });
  return tabId;
}

/** Where a link would open, with this computer's profiles. */
export const planFor = (req: LinkRequest): LinkPlan => planLink(req, profiles.value, projectsSupported.value);

/**
 * Clear one project profile: its tabs close, the engines delete its cookies, site storage, cache and remembered permissions,
 * and its history goes (here and on the host). With `remove`, the profile itself is forgotten too. Personal is never touched.
 */
export async function clearProfile(key: string, opts: { remove?: boolean } = {}): Promise<{ closed: number; engines: string[] }> {
  const plan = clearPlan(key, tabs.value.tabs);
  if (!plan) throw new Error("That is not a project profile.");
  await mini.cap("host.webview", "clearStore.check", { store: plan.store });
  const closeTabs = clearPlan(key, tabs.value.tabs)?.closeTabs ?? [];
  for (const id of closeTabs) {
    await closePage(id).catch(() => {});
    await dispatch({ type: "close", id });
  }
  const r = await wv.clearStore(plan.store);
  await clearHistory((h) => h.profile === plan.store);
  try { await mini.request("DELETE", `/api/v1/history?profile=${encodeURIComponent(plan.store)}`); } catch { /* an older host */ }
  hostHistory.value = hostHistory.value.filter((h) => h.profile !== plan.store);
  if (opts.remove) {
    await saveProfiles(profiles.value.filter((p) => p.key !== key));
    if (newTabIdentity.value.kind === "project" && newTabIdentity.value.key === key) await chooseNewTabIdentity(PERSONAL);
  }
  return { closed: closeTabs.length, engines: r?.cleared ?? [] };
}
