// Dark websites (Labs, `labsDarkPages`; docs/design/dark-pages.md): while Mini is dark, the person's own web pages that have no
// dark look are shown dark. This keeps each open page in step with the switch, Mini's theme and the site's own rule, and knows
// what each page turned out to be. What happens inside a page is core/darkPage.page.js. The one thing kept is a list of sites
// that always show as they made themselves; nothing is sent anywhere.
import { effect } from "@preact/signals";
import { callScript, type DarkMode, groundOf, installScript, letGoScript, readDark, SLICE_MS } from "./core/darkPage";
import { KV } from "./core/types";
import { hostOf } from "./core/url";
import { darkModes, darkPagesOn, mayDarken, miniIsDark, plainSites } from "./darkPagesLab";
import { quietToast } from "./live";
import { mini } from "./mini";
import { pageColorAgain, pages } from "./pages";
import { siteKey } from "./siteLayout";
import { parseSiteMutes, siteMutedFor, withSiteMute } from "./siteMute";
import { tabs } from "./state";
import { wv, type WebviewEvent } from "./webview";

/** Each page that was given the script: which document of it, by counting its loads. */
const given = new Map<string, number>();
const docs = new Map<string, number>();
const urls = new Map<string, string>();
/** The document of each page that was told it stays as its site made it. */
const letGo = new Map<string, number>();
const asking = new Map<string, number>();
let rulesFor: string | undefined;
let rulesRead = false;

const tabOfView = (wvId: string) => {
  for (const [tabId, p] of Object.entries(pages.peek())) if (p.wvId === wvId) return tabs.peek().tabs.find((t) => t.id === tabId);
  return undefined;
};
const viewOf = (tabId: string) => pages.peek()[tabId]?.wvId;
const docOf = (wvId: string) => docs.get(wvId) ?? 0;

function setMode(tabId: string, mode: DarkMode | undefined) {
  const now = darkModes.peek();
  if (now[tabId] === mode) return;
  const { [tabId]: _old, ...rest } = now;
  darkModes.value = mode ? { ...rest, [tabId]: mode } : rest;
}

/** Mini's own dark ground, as it is drawn here. */
function ground() {
  const el = document.createElement("i");
  el.style.cssText = "position:absolute;visibility:hidden;background-color:var(--raised)";
  document.body.appendChild(el);
  try { return groundOf(getComputedStyle(el).backgroundColor); } finally { el.remove(); }
}

/** Should the page in this tab be dark now? The view's newest address counts: the tab's own catches up a moment later. */
function wants(tabId: string, wvId: string): boolean {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!darkPagesOn.peek() || !miniIsDark.peek() || !rulesRead || !mayDarken(tab)) return false;
  const url = urls.get(wvId) ?? tab.url;
  return !!siteKey(url) && !siteMutedFor(plainSites.peek(), url);
}

/** Bring one page in step: give it the script, or take it out again. */
async function keep(tabId: string): Promise<void> {
  const wvId = viewOf(tabId);
  if (!wvId) return;
  const doc = docOf(wvId);
  if (!wants(tabId, wvId)) {
    setMode(tabId, undefined);
    if (given.get(wvId) !== doc) {
      // This document may be waiting behind Mini's ground for a word that it stays as it is.
      if (doc && letGo.get(wvId) !== doc && miniIsDark.peek() && mayDarken(tabs.peek().tabs.find((t) => t.id === tabId))) { letGo.set(wvId, doc); await wv.eval(wvId, letGoScript()).catch(() => null); }
      return;
    }
    given.delete(wvId);
    await wv.eval(wvId, callScript("stop")).catch(() => null);
    if (docOf(wvId) === doc && viewOf(tabId) === wvId) pageColorAgain(tabId, true);
    return;
  }
  if (given.get(wvId) === doc) return;
  given.set(wvId, doc);
  setMode(tabId, "wait");
  const state = readDark(await wv.eval(wvId, installScript({ ground: ground(), slice: SLICE_MS })).catch(() => null));
  if (docOf(wvId) !== doc || viewOf(tabId) !== wvId || given.get(wvId) !== doc) return;
  // A page that is still arriving may turn a script away: its next event tries again.
  if (!state) { given.delete(wvId); return; }
  follow(tabId, wvId, doc);
}

/** Learn what the page turned out to be: soon after it opens, then once more when it has settled. */
const LOOKS = [60, 120, 250, 500, 1000, 2000, 4000];
function follow(tabId: string, wvId: string, doc: number) {
  const turn = (asking.get(wvId) ?? 0) + 1;
  asking.set(wvId, turn);
  void (async () => {
    for (const wait of LOOKS) {
      await new Promise((r) => setTimeout(r, wait));
      const mine = () => asking.get(wvId) === turn && docOf(wvId) === doc && given.get(wvId) === doc && viewOf(tabId) === wvId;
      if (!mine()) return;
      const state = readDark(await wv.eval(wvId, callScript("state")).catch(() => null));
      if (!mine()) return;
      if (!state) { given.delete(wvId); setMode(tabId, undefined); return; }
      if (state.mode === "wait" || state.mode === "paper" || darkModes.peek()[tabId] === state.mode) continue;
      setMode(tabId, state.mode);
      // Mini's bar takes the page's colour: read it now that it is the one the page shows. Under a filter the page can't say.
      pageColorAgain(tabId, state.mode !== "filter");
    }
  })();
}

function onEvent(e: WebviewEvent) {
  if (e.event === "closed") { for (const m of [given, docs, urls, asking, letGo]) m.delete(e.id); return; }
  const starts = e.event === "loading" && e.loading !== false, moved = e.event === "navigated";
  if (!starts && !moved && e.event !== "loaded") return;
  if (e.url) urls.set(e.id, e.url);
  if (starts) docs.set(e.id, docOf(e.id) + 1);
  const tab = tabOfView(e.id);
  if (!tab) return;
  if (e.event === "loaded" && given.get(e.id) === docOf(e.id)) {
    // An engine that says nothing as a page arrives has a new document here: ask, and give it the script if it is not there.
    const doc = docOf(e.id);
    void wv.eval(e.id, callScript("state")).catch(() => null).then((v) => {
      if (docOf(e.id) !== doc || viewOf(tab.id) !== e.id) return;
      if (readDark(v)) follow(tab.id, e.id, doc);
      else { given.delete(e.id); void keep(tab.id); }
    });
    return;
  }
  void keep(tab.id);
}

// ---------------------------------------------------------------- the site's own rule

const workspace = () => mini.context?.workspace;

export async function loadPlainSites(): Promise<void> {
  const ws = workspace();
  rulesFor = ws;
  rulesRead = false;
  try {
    const rules = parseSiteMutes(await mini.kv.get<unknown>(KV.plainSites));
    if (rulesFor === ws && workspace() === ws) plainSites.value = rules;
  } catch { /* none kept */ }
  if (rulesFor === ws) rulesRead = true;
}

/** Another window changed a site's rule: its pages here follow. What can't be read now changes nothing. */
async function followPlainSites(): Promise<void> {
  const ws = workspace();
  try {
    const rules = parseSiteMutes(await mini.kv.get<unknown>(KV.plainSites));
    if (rulesRead && rulesFor === ws && workspace() === ws && JSON.stringify(rules) !== JSON.stringify(plainSites.peek())) plainSites.value = rules;
  } catch { /* as before */ }
}

/** "Dark page" on or off, for the whole site. Every open page of it follows at once; the rule is kept for next time. */
export async function setSiteDark(tabId: string, dark: boolean): Promise<void> {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!mayDarken(tab)) return;
  const url = tab.url, ws = workspace();
  const next = withSiteMute(plainSites.peek(), url, !dark);
  if (next === plainSites.peek()) return;
  plainSites.value = next;
  quietToast(dark ? `${hostOf(url)} is shown dark again` : `${hostOf(url)} always shows as its site made it`, { label: "Undo", run: () => { void setSiteDark(tabId, !dark); } });
  try {
    for (let i = 0; i < 3 && workspace() === ws; i++) {
      const raw = await mini.kv.get<unknown>(KV.plainSites);
      const merged = withSiteMute(parseSiteMutes(raw), url, !dark);
      if (workspace() !== ws) return;
      const swapped = await mini.kv.compareExchange?.(KV.plainSites, raw, merged);
      if (swapped === false) continue;
      if (swapped === undefined) await mini.kv.set(KV.plainSites, merged);
      return;
    }
  } catch { quietToast("Couldn't keep that for this site"); }
}

/** On paper a page is as its site made it, whichever engine prints it: the script steps aside until the printing has its copy. */
export async function forPrint<T>(tabId: string, print: () => Promise<T>): Promise<T> {
  const wvId = viewOf(tabId);
  if (!wvId || !given.has(wvId)) return print();
  await wv.eval(wvId, callScript("pause")).catch(() => null);
  try { return await print(); } finally { if (viewOf(tabId) === wvId) await wv.eval(wvId, callScript("resume")).catch(() => null); }
}

/** Follow the switch, Mini's theme, the sites' rules and the open tabs until stopped. */
export function startDarkPages(): () => void {
  let live = true;
  const unhear = wv.onEvent(onEvent);
  const all = () => {
    for (const tabId of Object.keys(darkModes.peek())) if (!viewOf(tabId)) setMode(tabId, undefined);
    for (const t of tabs.peek().tabs) void keep(t.id);
  };
  void loadPlainSites().then(() => { if (live) all(); });
  const stopContext = mini.on("context", () => { if (workspace() !== rulesFor) void loadPlainSites().then(() => { if (live) all(); }); });
  const stopStored = mini.on("storage.changed", (e: { appId?: string; workspace?: string; key?: string } | undefined) => { if (e?.appId === mini.app?.id && e?.workspace === workspace() && e?.key === KV.plainSites) void followPlainSites(); });
  const stopEffect = effect(() => {
    void [darkPagesOn.value, miniIsDark.value, plainSites.value, tabs.value.tabs, Object.values(pages.value).map((p) => p.wvId).join()];
    queueMicrotask(() => { if (live) all(); });
  });
  return () => { live = false; unhear(); stopContext(); stopStored(); stopEffect(); };
}

/** Tests: start over. */
export function resetDarkPagesForTests() {
  for (const m of [given, docs, urls, asking, letGo]) m.clear();
  darkModes.value = {}; plainSites.value = {}; rulesFor = undefined; rulesRead = false;
}
