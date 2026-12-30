// The agent action code itself: browser.navigate / read / click / type / screenshot / check_url here, the ref-based ones in automation.ts,
// each wrapped in withPrompts. agent.ts registers the names at boot and loads this module on the first agent call, so a
// person who never uses the Agent does not download it.
import { clickScript, readScript, typeScript } from "./core/scripts";
import { scanAll, untrustedEnvelope } from "./core/injection";
import { hostOf, normalizeWebUrl } from "./core/url";
import { changeWords, pageChanges } from "./core/pageDiff";
import { pageFailure } from "./core/pageFailure";
import { pageName, watchIdOf } from "./core/watchPage";
import type { Tab } from "./core/types";
import { MiniApiError } from "@mini/sdk";
import { mini } from "./mini";
import { surfaceOf } from "./engines/offscreen";
import { wv } from "./webview";
import { fitScreenshot, type Shot } from "./screenshotFit";
import { readWhole } from "./hidePartsLab";
import { evalIn, navigate, settled, webviewIdOf, ensurePage, waitLoaded, pages } from "./pages";
import { dispatch, tabs, uid } from "./state";
import { AUTOMATION_ACTIONS, clickByRef, consoleAction, networkAction } from "./automation";
import { assertMayChange } from "./agentReadPages";
import { agentTabs, assertNotBlocked, assertNotStopped, ensureLive, mustBeDriving, noteTab, pickTab, tabOfRun } from "./agentGuard";
import { PROMPT_ACTIONS, withPrompts } from "./agentPrompts";
import { takeNotes } from "./agentNotes";
import { STORAGE_ACTIONS } from "./agentStorage";
import { CLOSE_ACTIONS } from "./agentCloseAction";
import { suggestCardAction } from "./agentCardAction";
import { assertAllowed } from "./orgPolicy";
import { assertLinkSafe } from "./linkWarn";
import { runOf } from "./agent";
import { isJobRun } from "./jobs";
import { foundByOn, runWithChat, sameRun } from "./core/kinFound";
import { searchAction } from "./agentSearch";
import { transcriptAction } from "./agentTranscript";

export async function navigateAction(input: { url?: string; newTab?: boolean; tabId?: string; runId?: string; runName?: string; incognito?: boolean }) {
  // Kin: the chat whose run this is, checked against the caller in agent.ts; it rides on the tab's run (never a private tab's).
  const found = foundByOn(input);
  await assertNotStopped(input);
  const url = typeof input?.url === "string" ? normalizeWebUrl(input.url) : null;
  if (!url) throw new MiniApiError("invalid_input", "url must be a web address such as https://example.com.");
  await assertAllowed(url, { agent: true });
  assertLinkSafe(url);
  let tab: Tab | undefined;
  if (!input.newTab) {
    // Several tasks can work at once: one that names no tab goes on in its own and never takes another's, so its first page is a new tab.
    const firstPage = !input.tabId && !!runOf(input) && !tabOfRun(input.runId);
    if (!firstPage) try { tab = await pickTab(input); } catch (e) { if (input.tabId) throw e; }
    if (tab) { mustBeDriving(tab, { navigating: true }); assertNotBlocked(tab); }
    // A per-task Incognito run needs a private agent tab: a normal one is left alone and a new private one is opened.
    if (tab && input.incognito === true && !tab.private) tab = undefined;
  }
  if (!tab) {
    const id = uid("t");
    // The new agent tab opens in the background: the person's current tab stays in front (the agent works out of view).
    // A follow-up agent tab nests under the agent tab it grew from.
    const parent = [...agentTabs()].sort((a, b) => b.lastActive - a.lastActive)[0]?.id;
    const incognito = input.incognito === true;
    await dispatch({ type: "open", id, url, agent: true, private: incognito, activate: false, now: Date.now(), parentId: parent ?? null, ...(runOf(input) ? { run: runWithChat(runOf(input), found, incognito) } : {}) });
    // A job from the address field has its own card, which says what it is doing (ui/Jobs.tsx).
    void isJobRun(input.runId).then((job) => (job ? undefined : mini.cap("notify", "toast", { text: `The agent opened ${hostOf(url)} in its own ${incognito ? "private " : ""}tab` }))).catch(() => {});
    tab = tabs.value.tabs.find((t) => t.id === id);
    if (!tab) throw new MiniApiError("internal", "The new tab did not open.");
    // A tab that isn't on screen has no page yet: create it (hidden) and wait for it.
    noteTab(input, id);
    await ensurePage(tab);
    await waitLoaded(id, 20000);
  } else {
    noteTab(input, tab.id);
    // The visits that follow belong to this run (a tab can be reused by a later run).
    const run = runWithChat(runOf(input), found, tab.private || input.incognito === true);
    if (tab.agent && run && !sameRun(tab.run, run)) await dispatch({ type: "update", id: tab.id, patch: { run } });
    await dispatch({ type: "touch", id: tab.id, now: Date.now() }, { type: "unsnooze", id: tab.id, now: Date.now() });
    await navigate(tab.id, url);
    await waitLoaded(tab.id, 20000);
  }
  const tabId = tab.id;
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t) throw new MiniApiError("internal", "The tab closed while the page loaded.");
  assertOpened(t);
  return { ok: true, tabId: t.id, url: t.url, title: t.title };
}

/** The person sees a card in place of a page that did not open, and the page before it may still stand behind that: neither is the page that was asked for. */
function assertOpened(t: Tab) {
  const failed = pages.value[t.id]?.failed;
  if (!failed) return;
  const why = pageFailure({ failed, url: t.url, online: typeof navigator === "undefined" ? undefined : navigator.onLine });
  const said = why.kind === "youStopped" ? "The person stopped this page before it opened." : `${why.title}. ${why.happened}`;
  throw new MiniApiError(why.kind === "app" ? "unsupported_role" : why.kind === "grant" ? "forbidden" : "upstream_error", said, 0, { reason: "not_opened", tabId: t.id });
}

async function readAction(input: { tabId?: string; runId?: string }) {
  await assertNotStopped(input);
  const t = await pickTab(input);
  mustBeDriving(t);
  assertNotBlocked(t);
  await ensureLive(t);
  const r = await readWhole(t.id, () => evalIn<{ url: string; title: string; text: string; links: { text: string; href: string }[] }>(t.id, readScript()));
  const links = (r.links ?? []).slice(0, 100);
  // The page's words reach the Agent as data: scanned for text aimed at an AI, and marked untrusted (core/injection.ts).
  const injection = scanAll([r.title, r.text, ...links.map((l) => l.text)]);
  const source = hostOf(r.url) || hostOf(t.url) || "the page";
  const notes = takeNotes(t.id);
  return { tabId: t.id, url: r.url, title: r.title, text: r.text, links, injection, untrusted: untrustedEnvelope(source, ["title", "text", "links"], injection), ...(notes.length ? { notes } : {}) };
}

type PageActionResult = { ok: boolean; reason?: string; detail?: string };

async function comparePageAction(input: { watchId?: string; url?: string; tabId?: string; runId?: string; reset?: boolean }) {
  const watchId = typeof input?.watchId === "string" ? input.watchId : "";
  if (watchId && !/^[a-zA-Z0-9_-]{1,80}$/.test(watchId)) throw new MiniApiError("invalid_input", "watchId must be 1 to 80 letters, digits, underscores or hyphens.");
  const tab = await pickTab(input);
  if (tab.private) throw new MiniApiError("forbidden", "Private tabs cannot be saved for page comparisons.");
  const key = `page-watch:${watchId || watchIdOf(typeof input.url === "string" && input.url.trim() ? input.url : tab.url)}`;
  const previous = await mini.kv.get<{ url: string; title: string; text: string; revision?: string }>(key);
  const page = await readAction({ ...input, tabId: tab.id });
  const current = tabs.value.tabs.find((t) => t.id === tab.id);
  if (!current || current.private) throw new MiniApiError("forbidden", "The tab is no longer available for page comparisons.");
  // Found by its address, a page that now leads somewhere else has changed. A name of the caller's own belongs to one page.
  const moved = !!previous && previous.url !== page.url;
  if (moved && watchId && !input.reset) throw new MiniApiError("conflict", "This watch belongs to a different page. Reset it explicitly to compare this page.");
  const baseline = !previous || input.reset === true;
  const changed = !baseline && (moved || previous.title !== page.title || previous.text !== page.text);
  const result = await mini.cap<{ swapped: boolean }>("storage.kv", "compareExchange", {
    key,
    expected: previous == null ? { present: false } : { present: true, value: previous },
    replacement: { present: true, value: { url: page.url, title: page.title, text: page.text, revision: uid("watch") } },
  });
  if (!result.swapped) throw new MiniApiError("conflict", "Another check updated this watch; try again.");
  const name = pageName(page.url);
  if (!changed || !previous) return { ...page, baseline, changed, said: `${name} ${baseline ? "was saved, to compare with next time" : "has not changed"}.` };
  // What changed is the page's own words too: marked as untrusted, and the lines that are gone are looked through like the rest.
  const changes = pageChanges(previous, page);
  return {
    ...page, baseline, changed, changes,
    said: moved ? `${pageName(previous.url)} now opens ${name}.` : `${name} changed since the last check${changeWords(changes)}.`,
    injection: page.injection.flagged ? page.injection : scanAll([previous.title, ...changes.gone]),
    untrusted: { ...page.untrusted, fields: [...page.untrusted.fields, "changes", "said"] },
  };
}

function pageResult(r: PageActionResult & Record<string, unknown>, what: string) {
  if (r?.ok) return r;
  switch (r?.reason) {
    case "not_found": throw new MiniApiError("not_found", `${what}: nothing on the page matches.`);
    case "guard": throw new MiniApiError("denied_by_rule", `Guard is on: the agent doesn't touch ${r.detail ?? "password or payment fields"}. The person can fill it in, or use a saved login through the vault.`);
    case "not_editable": throw new MiniApiError("invalid_input", `${what}: that element is not a text field.`);
    default: throw new MiniApiError("internal", `${what} failed.`);
  }
}

async function clickAction(input: { selector?: string; text?: string; tabId?: string; runId?: string; ref?: string; label?: string; role?: string; doubleClick?: boolean; button?: string; modifiers?: string[] }) {
  // A ref from browser.snapshot.v1 is the precise way: trusted input where the engine has it.
  if (input?.ref || input?.label) return clickByRef(input);
  await assertNotStopped(input);
  if (!input?.selector && !input?.text) throw new MiniApiError("invalid_input", "Give a ref from browser.snapshot.v1, a selector, or the text of the thing to click.");
  const t = await pickTab(input);
  mustBeDriving(t);
  assertNotBlocked(t);
  await ensureLive(t);
  await assertMayChange(tabs.value.tabs.find((x) => x.id === t.id) ?? t);
  const r = await evalIn<PageActionResult & { tag?: string; text?: string }>(t.id, clickScript({ selector: input.selector, text: input.text }));
  pageResult(r, "Click");
  await settled(t.id); // a click that navigates is waited for; one that doesn't returns right away
  return { ok: true, tabId: t.id, clicked: { tag: r.tag, text: r.text } };
}

async function typeAction(input: { selector?: string; text?: string; submit?: boolean; tabId?: string; runId?: string }) {
  await assertNotStopped(input);
  if (!input?.selector || typeof input.text !== "string") throw new MiniApiError("invalid_input", "selector and text are required.");
  const t = await pickTab(input);
  mustBeDriving(t);
  assertNotBlocked(t);
  await ensureLive(t);
  await assertMayChange(tabs.value.tabs.find((x) => x.id === t.id) ?? t);
  const r = await evalIn<PageActionResult & { submitted?: boolean }>(t.id, typeScript({ selector: input.selector, text: input.text, submit: !!input.submit }));
  pageResult(r, "Type");
  if (input.submit) await settled(t.id);
  return { ok: true, tabId: t.id, submitted: !!r.submitted };
}

/** A screenshot is for the agent to read, so it asks the host for a JPEG at this quality rather than a lossless PNG. */
const SCREENSHOT_QUALITY = 80;

function shotResult(s: Shot) {
  return { ok: true, mime: s.mime, data: s.data };
}

async function screenshotAction(input: { tabId?: string; runId?: string }) {
  await assertNotStopped(input);
  const t = await pickTab(input);
  mustBeDriving(t);
  assertNotBlocked(t);
  await ensureLive(t);
  const wvId = webviewIdOf(t.id);
  if (wvId) {
    try {
      const r = await wv.capture(wvId, { format: "jpeg", quality: SCREENSHOT_QUALITY });
      const png = r.png ?? r.dataUrl?.replace(/^data:image\/png;base64,/, "");
      if (r.data) return shotResult(await fitScreenshot({ mime: r.mime ?? "image/jpeg", data: r.data, width: r.width, height: r.height }, SCREENSHOT_QUALITY));
      if (png) return shotResult(await fitScreenshot({ mime: "image/png", data: png, width: r.width, height: r.height }, SCREENSHOT_QUALITY));
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== "unsupported" && code !== "unsupported_role" && code !== "not_found") throw e;
      const dataUrl = surfaceOf(wvId)?.canvas?.toDataURL("image/png");
      if (dataUrl?.startsWith("data:image/png;base64,")) return shotResult(await fitScreenshot({ mime: "image/png", data: dataUrl.slice("data:image/png;base64,".length) }, SCREENSHOT_QUALITY));
    }
  }
  throw new MiniApiError("unsupported_role", "Screenshots aren't available for this page: the browser engine can't capture it. Use browser.read.v1 to get the page text.");
}

/** An address on this computer: where an app being built is served, and the only place `browser.check_url.v1` goes. */
function isLocalAddress(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return /^https?:$/.test(new URL(url).protocol) && (h === "localhost" || h.endsWith(".localhost") || h === "[::1]" || /^127(\.\d{1,3}){3}$/.test(h));
  } catch { return false; }
}

/** Run `part`; an engine that cannot offer it (no console, no network log, no capture) gives `null` and is named in `missing`. */
async function orMissing<T>(name: string, missing: string[], part: () => Promise<T>): Promise<T | null> {
  try { return await part(); } catch (e) {
    if ((e as { code?: string }).code !== "unsupported_role") throw e;
    missing.push(name);
    return null;
  }
}

type Logged = { entries: { text?: string; url?: string }[]; next: number; notes?: string[] };

/** Where a tab's log ends now, so a later read with `since` returns only what the page wrote after this point.
 *  `undefined` when the log cannot be read: the later read then reports that itself. */
async function logEnd(read: (since: number) => Promise<Logged>): Promise<number | undefined> {
  try {
    let next = 0;
    // A page can hold more than one read returns, so keep going until a read comes back empty.
    for (let i = 0; i < 10; i++) {
      const r = await read(next);
      next = Math.max(next, r.next ?? 0);
      if (!r.entries?.length) break;
    }
    return next;
  } catch { return undefined; }
}

async function checkUrlAction(input: { url?: string; newTab?: boolean; tabId?: string; runId?: string; runName?: string; incognito?: boolean; timeoutSec?: number }) {
  const url = typeof input?.url === "string" ? normalizeWebUrl(input.url) : null;
  if (!url || !isLocalAddress(url)) throw new MiniApiError("invalid_input", "url must be a web address on this computer, such as http://localhost:3000. Use browser.navigate.v1 for other sites.");
  // A tab that is reused still holds the console and network entries of its earlier pages. Note where its logs end
  // before the visit, so only what this load wrote is reported.
  let before: { tabId: string; console?: number; network?: number } | null = null;
  if (!input.newTab) {
    const reused = await pickTab(input).catch(() => undefined);
    if (reused) {
      const at = { tabId: reused.id, ...(input.runId ? { runId: input.runId } : {}) };
      const [consoleEnd, networkEnd] = await Promise.all([
        logEnd((since) => consoleAction({ ...at, since, limit: 200 }) as Promise<Logged>),
        logEnd((since) => networkAction({ ...at, since, limit: 200 }) as Promise<Logged>),
      ]);
      before = { tabId: reused.id, console: consoleEnd, network: networkEnd };
    }
  }
  const nav = await navigateAction({ ...input, url });
  const on = { tabId: nav.tabId, ...(input.runId ? { runId: input.runId } : {}) };
  // The cursors belong to the tab they were read from; a visit that opened another tab starts from its own empty log.
  const since = before?.tabId === nav.tabId ? before : null;
  let settled = true;
  const waitFor = AUTOMATION_ACTIONS["browser.wait_for.v1"];
  if (!waitFor) throw new Error("This build cannot wait for the page to go quiet.");
  try {
    await waitFor({ ...on, networkIdle: true, timeoutSec: input.timeoutSec ?? 10 });
  } catch (e) {
    if ((e as { code?: string }).code !== "timeout") throw e;
    settled = false;
  }
  const missing: string[] = [];
  const [log, failed, shot] = await Promise.all([
    orMissing("console", missing, () => consoleAction({ ...on, ...(since?.console !== undefined ? { since: since.console } : {}), levels: ["error"], limit: 50 }) as Promise<Logged>),
    orMissing("network", missing, () => networkAction({ ...on, ...(since?.network !== undefined ? { since: since.network } : {}), failedOnly: true, limit: 50 }) as Promise<Logged>),
    orMissing("screenshot", missing, () => screenshotAction(on)),
  ]);
  const errors = log?.entries ?? [];
  const failedRequests = failed?.entries ?? [];
  const injection = scanAll([...errors.map((e) => e.text), ...failedRequests.map((e) => e.url)]);
  const notes = [...new Set([...(log?.notes ?? []), ...(failed?.notes ?? [])])];
  const t = tabs.value.tabs.find((x) => x.id === nav.tabId);
  return {
    ok: true, tabId: nav.tabId, url: t?.url ?? nav.url, title: t?.title ?? nav.title, settled,
    consoleErrors: log ? errors : null, failedRequests: failed ? failedRequests : null, screenshot: shot,
    ...(missing.length ? { missing: missing.sort() } : {}),
    injection, untrusted: untrustedEnvelope(hostOf(nav.url) || "the page", ["title", "consoleErrors", "failedRequests"], injection),
    ...(notes.length ? { notes } : {}),
  };
}

// Method syntax keeps the parameter bivariant, so each action can declare its own input shape.
type ActionHandler = { handle(input: unknown): Promise<unknown> }["handle"];

const ACTIONS: Record<string, ActionHandler> = {
  "browser.navigate.v1": navigateAction,
  "browser.read.v1": readAction,
  "browser.page.transcript.v1": (input) => transcriptAction(input as Parameters<typeof transcriptAction>[0]),
  "browser.search.v1": (input) => searchAction(input as Parameters<typeof searchAction>[0], navigateAction),
  "browser.page.compare.v1": comparePageAction,
  "browser.click.v1": clickAction,
  "browser.type.v1": typeAction,
  "browser.screenshot.v1": screenshotAction,
  "browser.check_url.v1": checkUrlAction,
  "browser.card.suggest.v1": (input) => suggestCardAction((input ?? {}) as Parameters<typeof suggestCardAction>[0]),
  ...AUTOMATION_ACTIONS,
  ...STORAGE_ACTIONS,
  ...CLOSE_ACTIONS,
};

/** Every agent action runs inside `withPrompts`: it answers `blocked_by_dialog` at once, returns `dialogOpened` when the action opened a dialog, and lists the tab's pending prompts. */
export const WRAPPED: Record<string, ActionHandler> = {
  ...Object.fromEntries(Object.entries(ACTIONS).map(([name, fn]) => [name, withPrompts(name, fn)])),
  ...PROMPT_ACTIONS,
};
