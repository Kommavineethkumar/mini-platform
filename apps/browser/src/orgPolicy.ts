// What the person's organization decides for the Browser (CONTRACT § 4 "Org policy"): browser.httpsOnly, browser.blockedDomains,
// browser.downloads, and, for tabs an agent drives, agent.domains. The host cannot see navigations, so this is where they are
// enforced. One verdict function (`blockFor`) answers for every way a page can be reached:
//   * a tab opened or restored with an address (new tab, restored session, pop-up, link opened in a tab)  -> pages.ensurePage
//   * an address typed or navigated to in an existing tab                                                  -> pages.navigate
//   * a redirect or a link followed inside a page (the engine's `navigated` event)                         -> pages.onEvent
//   * the agent's browser.navigate.v1, before any tab is opened                                            -> agent.navigateAction
// A blocked tab keeps its address, has no page, and shows a card saying who decided (`blockedTabs`). Nothing here runs outside
// an org: with no published value the answer is always "allowed".
import { signal } from "@preact/signals";
import { MiniApiError } from "@mini/sdk";
import { NO_POLICY, blockedBy, parsePolicy, type Blocked, type BrowserPolicy, type DownloadRule } from "./core/orgRules";
import { mini } from "./mini";

export { NO_POLICY, listed, parsePolicy, type Blocked, type BrowserPolicy, type DownloadRule, type Why } from "./core/orgRules";

export const orgPolicy = signal<BrowserPolicy>(NO_POLICY);

/** Read the policy for the current context and keep it. A host that cannot answer leaves the last good copy. */
export async function loadOrgPolicy(): Promise<BrowserPolicy> {
  try {
    const info = typeof mini.policy === "function" ? await mini.policy() : null;
    const next = parsePolicy(info);
    if (JSON.stringify(next) !== JSON.stringify(orgPolicy.value)) orgPolicy.value = next;
  } catch { /* offline or no host: keep what we have */ }
  return orgPolicy.value;
}

/** Keep the policy fresh: when the active workspace changes (it may be another org), when the window comes back, and now and then. */
export function startOrgPolicy(): () => void {
  void loadOrgPolicy();
  const offs: (() => void)[] = [];
  try { offs.push(mini.on("context.changed", () => { void loadOrgPolicy(); })); } catch { /* no events outside Mini */ }
  const timer = setInterval(() => { void loadOrgPolicy(); }, 5 * 60_000);
  const onVis = () => { if (typeof document !== "undefined" && document.visibilityState === "visible") void loadOrgPolicy(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
  return () => { clearInterval(timer); offs.forEach((f) => f()); if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis); };
}

/** Would the organization's policy stop this address from opening? `agent`: it is an agent tab (or an agent's navigation). */
export const blockFor = (url: string, who: { agent?: boolean } = {}, p: BrowserPolicy = orgPolicy.value): Blocked | null => blockedBy(url, who, p);

/** The tabs whose address the policy stops, by tab id. The Browser shows a card for these instead of a page. */
export const blockedTabs = signal<Record<string, Blocked>>({});

/** Check a tab's address, record the verdict (set or clear) and return it. `how.before`: the caller stops the tab before any
 *  page asks for this address (a new or restored tab, an address typed), so the card may say nothing was sent. */
export function enforceTab(tab: { id: string; url: string; agent: boolean }, p: BrowserPolicy = orgPolicy.value, how: { before?: boolean } = {}): Blocked | null {
  const v = blockFor(tab.url, { agent: tab.agent }, p);
  const b = v && how.before ? { ...v, before: true } : v;
  const had = blockedTabs.value[tab.id];
  if (b && (!had || had.url !== b.url || had.why !== b.why)) blockedTabs.value = { ...blockedTabs.value, [tab.id]: b };
  else if (!b && had) { const { [tab.id]: _gone, ...rest } = blockedTabs.value; blockedTabs.value = rest; }
  return b;
}

export const forgetBlocked = (tabId: string) => {
  if (!blockedTabs.value[tabId]) return;
  const { [tabId]: _gone, ...rest } = blockedTabs.value;
  blockedTabs.value = rest;
};

/** For an agent's navigation: refuse before any tab is opened, with a sentence that tells it what to do instead. */
export function assertAllowed(url: string, who: { agent?: boolean } = { agent: true }): void {
  const b = blockFor(url, who);
  if (!b) return;
  const next = b.why === "https_only" ? ` Use ${b.upgrade} if the site has one.` : " Do not try another way to open it; tell the person the organisation's policy stopped it.";
  throw new MiniApiError("denied_by_rule", `${b.title}. ${b.text}${next}`, 403, { policy: b.why === "agent_domain" ? "agent.domains" : b.why === "https_only" ? "browser.httpsOnly" : "browser.blockedDomains", host: b.host });
}

// ---------------------------------------------------------------- downloads

/**
 * What the policy says about a download the engine has started (CONTRACT § 3.1 `download` event, § 4).
 * Where the engine waits for the Browser's answer (`awaitsAnswer`, CONTRACT § 3.1.1), `block` answers no and the engine cancels
 * the download and deletes what it wrote, so the person is not asked to delete anything (`heldNote`). Where it does not (the
 * built-in and CEF engines today), the file is saved as soon as the page asks and the Browser only hears about it afterwards,
 * so `block` stops the page, shows the download as blocked and tells the person to delete the file; it cannot unsave it (CR F3-4).
 * `ask` is the same as `allow` for now, except that the notice names the site.
 */
export function downloadVerdict(p: BrowserPolicy = orgPolicy.value, host = ""): { rule: DownloadRule; note?: string; heldNote?: string } {
  if (p.downloads === "block") return { rule: "block", note: "Your organisation doesn't allow downloads in the Browser. If the file was saved, delete it.", heldNote: "Your organisation doesn't allow downloads in the Browser." };
  if (p.downloads === "ask") return { rule: "ask", note: host ? `${host} sent you a file. Your organisation asks you to check where it comes from.` : "Your organisation asks you to check where a download comes from." };
  return { rule: "allow" };
}
