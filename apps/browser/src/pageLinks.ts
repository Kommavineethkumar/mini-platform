// What links to this page (Labs, docs/design/page-links.md): the live half. The Browser asks each app that answers `page.links` for
// ALL the pages its things name, and compares here (core/pageLinks.ts). It never says which page is open: a call carries an action id
// and nothing else, which is why `ask` below takes nothing else. The answers live in this view's memory only: never in kv, never in a
// log, never sent on. A person's own doing decides when to look (coming back, another tab in front); there is no timer.
import { computed, effect, signal, untracked } from "@preact/signals";
import { findPageLinksProviders, parsePageLinks, type PageLinksItem, type PageLinksProvider } from "@mini/sdk/page-links";
import { buildPageLinks, linksOf, type PageLinkGroup, type PageLinksAnswer, type PageLinksIndex } from "./core/pageLinks";
import { isWebUrl } from "./core/url";
import { mini, standalone } from "./mini";
import { visible } from "./pages";
import { activeTab, settings, tabs } from "./state";

/** How long after the Browser is up and on screen the first look waits: its start belongs to the page. */
export const FIRST_LOOK_MS = 1_500;
/** Back on screen: look again when the last look is older than this. */
export const RETURN_MS = 30_000;
/** Another tab in front: look again when the last look is older than this. */
export const TAB_MS = 2 * 60_000;
/** How long one call may take, and how many run at a time. */
export const ASK_MS = 4_000;
export const AT_ONCE = 4;

export interface PageLinksDeps {
  /** This app's id, left out of the apps that are asked. */
  self: string;
  /** The Labs switch. */
  on(): boolean;
  /** The Browser is on screen. */
  shown(): boolean;
  /** At least one open tab is not private. */
  hasOpenTab(): boolean;
  /** Account, workspace and project, as one string. */
  context(): string;
  /** The action catalogue: `actions.invoke` op `list`. */
  catalog(): Promise<unknown>;
  /** One read-only call as this app, never waiting for a person: an `InvokeResponse`. It takes no input on purpose. */
  ask(action: string): Promise<unknown>;
  now(): number;
  after(ms: number, fn: () => void): () => void;
  publish(index: PageLinksIndex | null): void;
}

/** What came of a call. `passing`: ask again another time, the last answer still stands. `gone`: no longer there, or not allowed. */
type Heard = { ok: true; value: unknown } | { ok: false; why: "passing" | "gone" };

/** Refusals that say something about the app or the rule, not about this moment. */
const GONE = new Set(["not_found", "forbidden", "denied_by_rule", "request_denied", "capability_not_granted", "capability_not_declared"]);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const codeOf = (e: unknown): string => (isObj(e) && typeof e.code === "string" ? e.code : "");

export function createPageLinks(d: PageLinksDeps) {
  const answers = new Map<string, PageLinksAnswer>();
  /** Apps whose rule says ask: asked once, then left alone for this view's life, so a person is never asked twice for this. */
  const held = new Set<string>();
  let key = d.context();
  /** The load that counts. An answer to an older one (another workspace, the switch turned off) is dropped. */
  let run = 0;
  let loading = false;
  let release: () => void = () => {};
  let lookedAt: number | null = null;
  /** The first wait is over. */
  let up = false;
  let cancelFirst: (() => void) | null = null;
  /** The person opened a thing from the list: it may have changed when they come back. */
  let opened = false;

  const forget = () => {
    run++;
    loading = false;
    release();
    answers.clear();
    lookedAt = null;
    d.publish(null);
  };

  /** `p` within `ASK_MS`, or at once when the load it belongs to no longer counts. */
  const heard = (call: () => Promise<unknown>, over: Promise<void>): Promise<Heard> => new Promise((resolve) => {
    const stop = d.after(ASK_MS, () => resolve({ ok: false, why: "passing" }));
    const end = (h: Heard) => { stop(); resolve(h); };
    void over.then(() => end({ ok: false, why: "passing" }));
    Promise.resolve().then(call).then((value) => end({ ok: true, value }), (e) => end({ ok: false, why: GONE.has(codeOf(e)) ? "gone" : "passing" }));
  });

  /** One app's things, "passing" to keep what it said before, or "gone" to drop it. */
  const askApp = async (p: PageLinksProvider, over: Promise<void>): Promise<PageLinksAnswer | "passing" | "gone"> => {
    if (held.has(p.appId)) return "gone";
    const h = await heard(() => d.ask(p.action), over);
    if (!h.ok) return h.why;
    const res = h.value;
    if (!isObj(res)) return "gone";
    if (res.status === "pending") held.add(p.appId);
    const links = res.status === "ok" ? parsePageLinks(res.output) : null;
    return links ? { appId: p.appId, appName: p.appName, items: links.items } : "gone";
  };

  const load = async (): Promise<void> => {
    const mine = ++run;
    const counts = () => mine === run && d.on() && d.context() === key;
    const over = new Promise<void>((r) => { release = r; });
    loading = true;
    opened = false;
    try {
      const list = await heard(() => d.catalog(), over);
      if (!counts()) return;
      if (!list.ok) {
        if (list.why === "gone") { answers.clear(); d.publish(null); }
        return;
      }
      const apps = findPageLinksProviders(list.value, { exclude: d.self });
      const next = new Map<string, PageLinksAnswer>();
      let at = 0;
      let cut = false;
      const worker = async () => {
        for (let p = apps[at++]; p; p = apps[at++]) {
          // Off screen no app is asked: what it said last stands until the next look.
          const got = d.shown() ? await askApp(p, over) : "passing";
          if (!counts()) return;
          if (!d.shown()) cut = true;
          const keep = got === "passing" ? answers.get(p.appId) : got === "gone" ? undefined : got;
          if (keep) next.set(p.appId, keep);
        }
      };
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, apps.length) }, worker));
      if (!counts()) return;
      answers.clear();
      for (const [id, a] of next) answers.set(id, a);
      lookedAt = cut ? null : d.now();
      d.publish(buildPageLinks(answers.values()));
    } finally {
      if (mine === run) loading = false;
    }
  };

  /** Look when the last look is older than `age` ms, one at a time. */
  const look = (age: number) => {
    if (!up || loading || !d.on() || !d.shown() || !d.hasOpenTab()) return;
    if (!opened && lookedAt !== null && d.now() - lookedAt < age) return;
    void load();
  };

  return {
    /** The switch or being on screen changed. */
    changed(): void {
      if (!d.on() || !d.shown()) { cancelFirst?.(); cancelFirst = null; }
      if (!d.on()) { up = false; opened = false; forget(); return; }
      if (!d.shown()) return;
      if (up) look(RETURN_MS);
      else cancelFirst ??= d.after(FIRST_LOOK_MS, () => { cancelFirst = null; up = true; look(0); });
    },
    tabInFront(): void { look(TAB_MS); },
    /** The keyboard or pointer is in the Browser again: only worth a look after a thing was opened from the list. */
    back(): void { if (opened) look(0); },
    opened(): void { opened = true; },
    contextChanged(): void {
      const now = d.context();
      if (now === key) return;
      key = now;
      forget();
      look(0);
    },
    stop(): void { cancelFirst?.(); cancelFirst = null; up = false; forget(); },
  };
}

// ---------------------------------------------------------------- this Browser's own

/** The Browser app's own Labs switch (manifest setting `labsPageLinks`, off by default). */
export const pageLinksOn = computed(() => settings.value.labsPageLinks === true);
/** Which pages the person's things name, or null while nothing is known. */
export const pageLinksIndex = signal<PageLinksIndex | null>(null);

type FrontTab = { url: string; private?: boolean; agent?: boolean } | null | undefined;
let last: { index: PageLinksIndex; url: string; groups: PageLinkGroup[] | null } | null = null;

/** What links to the page of `tab`, or null for nothing. A private tab and an agent's tab are passed over before their address is read. */
export function pageLinksFor(tab: FrontTab): PageLinkGroup[] | null {
  const index = pageLinksIndex.value;
  if (!index || !tab || tab.private || tab.agent || !isWebUrl(tab.url)) return null;
  if (last?.index !== index || last.url !== tab.url) {
    const groups = linksOf(index, tab.url);
    last = { index, url: tab.url, groups: groups.length ? groups : null };
  }
  return last.groups;
}

/** What a list or the address field of `tab` may look things up in, or null: a private tab and an agent's tab show nothing of it. */
export const pageLinksBeside = (tab: { private?: boolean; agent?: boolean } | null | undefined): PageLinksIndex | null =>
  tab?.private || tab?.agent ? null : pageLinksIndex.value;

let live: ReturnType<typeof createPageLinks> | null = null;

/** Open a thing in its own app, in the pane Mini gives it. `appId` is the app that was asked, never a name from its answer. */
export function openPageLink(appId: string, item: PageLinksItem): void {
  try {
    mini.ui.openView({ app: appId, view: item.open.view, slot: "pane", ...(item.open.params ? { params: item.open.params } : {}) });
    live?.opened();
  } catch (e) {
    mini.ui.toastError(e instanceof Error && e.message ? e.message : `Couldn't open ${item.title}. Try again.`);
  }
}

/** Start (once per view). Outside Mini there are no apps to ask, so nothing starts. Returns a function that stops. */
export function startPageLinks(): () => void {
  if (standalone || live) return () => {};
  const links = createPageLinks({
    self: mini.app.id,
    on: () => pageLinksOn.peek(),
    shown: () => visible.peek(),
    hasOpenTab: () => tabs.peek().tabs.some((t) => !t.private),
    context: () => JSON.stringify([mini.context.account ?? null, mini.context.workspace ?? null, mini.context.project ?? null]),
    catalog: () => mini.cap("actions.invoke", "list", {}),
    ask: (action) => mini.invoke(action, {}, { waitMs: 0 }),
    now: Date.now,
    after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
    publish: (index) => { pageLinksIndex.value = index; },
  });
  live = links;
  const front = computed(() => activeTab.value?.id);
  const offs = [
    effect(() => { void pageLinksOn.value; void visible.value; untracked(links.changed); }),
    effect(() => { void front.value; untracked(links.tabInFront); }),
    mini.on("context", links.contextChanged),
  ];
  addEventListener("focus", links.back);
  return () => {
    for (const off of offs) off();
    removeEventListener("focus", links.back);
    links.stop();
    live = null;
  };
}
