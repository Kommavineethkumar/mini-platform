// Opening a meeting's links in the Browser as one tab group. The addresses come from `meetingLinks` and are checked again here (https only, no
// user name or password); they are only passed on as the `url` text of an open request: nothing here reads a page, lists the person's tabs or follows text as instructions. The
// Browser answers an open request only while its view is on screen, so the view is opened first. Never throws: whatever goes
// wrong ends as a count in the result.
import { MEETING_GROUP_FALLBACK, MEETING_GROUP_MAX, MEETING_LINKS_MAX } from "./meetingLinks";

export const BROWSER_APP = "dev.mini.browser";

/** How long the Browser gets to put its view on screen, and how long a new tab gets to be saved before it is grouped. */
const SETTLE_MS = 500;
const RETRY_MS = 300;
/** Longest address passed on; anything longer is not a meeting link. */
const URL_MAX = 2048;

export interface OpenLinksClient {
  invoke<T = unknown>(action: string, input: unknown): Promise<T>;
  openView(o: { app: string; view: string }): void;
}

export interface OpenedLinks {
  /** Links that now have a tab. */
  opened: number;
  /** Links that could not be opened, including the ones never tried after the first one failed. */
  failed: number;
  /** Tabs the Browser put in the group. */
  grouped: number;
  /** The screen moved on part way, so the person should not be told anything. */
  stale: boolean;
}

interface Skipped { id: string; reason: string }

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const tabIdOf = (out: unknown): string | null => {
  const o = out as { opened?: unknown; tabId?: unknown } | null;
  return o && o.opened === true && typeof o.tabId === "string" && o.tabId !== "" ? o.tabId : null;
};

/** Only plain https addresses with no user name or password are passed to the Browser, whatever the caller hands in. */
const safeUrl = (u: unknown): boolean => {
  if (typeof u !== "string" || u === "" || u.length > URL_MAX) return false;
  try {
    const p = new URL(u);
    return p.protocol === "https:" && p.username === "" && p.password === "";
  } catch {
    return false;
  }
};

const groupName = (name: string): string => name.trim().slice(0, MEETING_GROUP_MAX).trim() || MEETING_GROUP_FALLBACK;

/** One group call. Resolves to what the Browser did, or null when it could not be asked. */
async function group(client: OpenLinksClient, name: string, tabIds: string[]): Promise<{ grouped: number; skipped: Skipped[] } | null> {
  try {
    const out = await client.invoke<{ applied?: { grouped?: unknown; skipped?: unknown } } | null>("browser.tabs.group.v1", { groups: [{ name, tabIds }] });
    const grouped = typeof out?.applied?.grouped === "number" ? out.applied.grouped : 0;
    const rawSkipped = out?.applied?.skipped;
    const skipped = Array.isArray(rawSkipped)
      ? (rawSkipped as unknown[]).filter((s): s is Skipped => !!s && typeof (s as Skipped).id === "string" && typeof (s as Skipped).reason === "string")
      : [];
    return { grouped, skipped };
  } catch {
    return null;
  }
}

/**
 * Opens each address in the Browser, one after the other, then puts the new tabs in one group called `name`. `current` says
 * whether the screen still wants the answer: once it does not, no more links are opened, but the tabs already open are still
 * grouped so none are left loose. `wait` is for tests.
 */
export async function openLinksAsGroup(
  client: OpenLinksClient,
  urls: readonly string[],
  name: string,
  current: () => boolean = () => true,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<OpenedLinks> {
  const asked = urls.slice(0, MEETING_LINKS_MAX);
  const list = asked.filter(safeUrl);
  const result: OpenedLinks = { opened: 0, failed: asked.length - list.length, grouped: 0, stale: false };
  if (list.length === 0) return result;
  if (!current()) return { opened: 0, failed: 0, grouped: 0, stale: true };

  try { client.openView({ app: BROWSER_APP, view: "main" }); } catch { /* the opens below say whether the Browser answers */ }
  await wait(SETTLE_MS);

  const tabIds: string[] = [];
  for (const url of list) {
    let id: string | null = null;
    let silent = false;
    try {
      id = tabIdOf(await client.invoke("browser.open.v1", { url }));
    } catch (e) {
      id = null;
      silent = (e as { code?: unknown } | null)?.code === "timeout";
    }
    if (id) { tabIds.push(id); result.opened++; } else result.failed++;
    if (!current()) { result.stale = true; break; }
    // The Browser did not answer at all and nothing has opened: do not wait for the rest. A link it refused (blocked by the
    // organization, not a valid address) only counts as failed, and the others are still tried.
    if (!id && silent && result.opened === 0) { result.failed = asked.length; break; }
  }
  if (tabIds.length === 0) return result;

  const label = groupName(name);
  const first = await group(client, label, tabIds);
  if (!first) return result;
  result.grouped += first.grouped;
  if (result.stale) return result;

  const missing = first.skipped.filter((s) => s.reason === "not_found" && tabIds.includes(s.id)).map((s) => s.id);
  if (missing.length === 0) return result;
  await wait(RETRY_MS);
  if (!current()) return { ...result, stale: true };
  const again = await group(client, label, missing);
  if (again) result.grouped += again.grouped;
  return result;
}

/** One plain sentence for the person, or null when there is nothing to say. */
export function openLinksMessage(r: OpenedLinks): string | null {
  if (r.stale) return null;
  const total = r.opened + r.failed;
  const parts: string[] = [];
  if (r.opened === 0) {
    if (r.failed > 0) parts.push("Couldn't open any of the links. Try again, or open them yourself.");
  } else {
    if (r.failed > 0) parts.push(`Opened ${r.opened} of ${total} links. ${r.failed} couldn't be opened.`);
    if (r.grouped === 0) parts.push(r.failed > 0 ? "They couldn't be put in a group." : "The links are open, but they couldn't be put in a group.");
    else if (r.grouped < r.opened) parts.push(r.failed > 0 ? "Some couldn't be put in the group." : "The links are open, but some couldn't be put in the group.");
  }
  return parts.length ? parts.join(" ") : null;
}
