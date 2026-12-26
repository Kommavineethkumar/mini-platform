// Spoken commands: the real side effects behind state/sayItStore.ts. The catalog is Mini's own lists (the installed apps with their
// everyday names, the panes on screen, the pages and settings, the palette's commands that can work now, every app's actions with
// what they take and why they ask); a step runs through the paths the bar already uses (`runCommand`, `openView`, `openCore`, the
// palette's action dispatch, which asks the host and so its approval), and a form or a draft opens the bar's own form or the Agent's
// message box. Wired once by Frame.tsx. The command list (frame/commands.ts) and the settings search are not on the first frame, so
// they are fetched when the bar opens, never imported here.
//
// Undo for 10 minutes (state/sayItUndo.ts): a step that ran says what it left behind (the pane it opened, the action's own undo)
// so the store can offer to take it back; a reverse runs here, an action's through the host's ordinary path, so approvals apply.
import type { ActionInfo } from "@mini/types";
import { actionPreviewOf } from "@mini/types/actionPreview";
import { api } from "../api/client";
import { announce } from "../state/announce";
import { everydayWords } from "../state/appWords";
import { columns } from "../state/layout";
import { isPrivateView } from "../state/layoutRecall";
import { noteRecdoAction } from "../state/recdoStore";
import { agentApp, appById, catalogVersion, closeView, focusView, itemTitle, launchable, layout, openCore, openView, paletteOpen, paletteSeed, reviewRequestId, toast } from "../state/store";
import { actionNeedsInput, FOCUS_START, type SayAction, type SayCatalog, type SayChoice, type SayPage, type SayStep } from "../state/sayIt";
import { sayFields } from "../state/sayItFields";
import { commandRisk, riskOf } from "../state/sayItRisk";
import { commandWhy, reverseNow, reverseOfInvoke, reverseOfOpen, type SayRan, type SayReverse } from "../state/sayItUndo";
import { setSayDeps } from "../state/sayItStore";
import { SESSION_ITEM_ID } from "./voice/hostState";
import { VOICE_ID } from "../state/island";
import { rowHere } from "../state/desktopWords";
import { frameById, post, waitReady } from "./bridge";
import { loadCommands, withCommands } from "./commandsLoader";
import { SAYIT_OPEN, SAYIT_UNDO } from "./sayItCommands";

/** Commands the bar never offers for speech: its own, Voice, and the ones only the palette itself answers. */
const NOT_SPOKEN = new Set([SAYIT_OPEN, SAYIT_UNDO, "voice", "openApps", "workspaceSearch"]);

let actions: SayAction[] = [];
/** The apps' actions as the catalog lists them (app, side effect), for what an action's undo may be. */
let infos: ActionInfo[] = [];
let actionsAt = -1;
let commandList: Awaited<ReturnType<typeof loadCommands>> | null = null;

/** The apps' actions, read again when the catalog changed since the last read. */
async function loadActions(): Promise<void> {
  if (actionsAt === catalogVersion.peek()) return;
  const list: ActionInfo[] = await api.actions();
  actionsAt = catalogVersion.peek();
  infos = list;
  actions = list.map((a) => {
    const risk = riskOf(a);
    // Mini's own tools have no app to name.
    const appName = a.id.startsWith("platform.") ? "" : a.appName ?? "";
    return { id: a.id, title: a.title, appName, risky: !!risk, risk, needsInput: actionNeedsInput(a.input), fields: sayFields(a.input), reads: a.sideEffect === "none", preview: actionPreviewOf(a) };
  });
}

/** Mini's pages and settings, and the launcher's reader of whole sentences; read with the command list. */
let pages: SayPage[] = [];
let quickAdd: typeof import("./palette/quickAdd") | null = null;
async function loadPages(): Promise<void> {
  if (pages.length) return;
  const [nav, search, names, quick] = await Promise.all([import("../pages/settings/nav"), import("../pages/settings/search"), import("../pages/settings/rowNames"), import("./palette/quickAdd")]);
  quickAdd = quick;
  const own: SayPage[] = [{ route: "library", name: "Library", words: ["app library", "app store", "apps"] }, { route: "settings", name: "Settings", words: ["preferences", "options"] }];
  const sections = nav.sectionEntries({ cairn: false }).map((e): SayPage => ({ route: `settings/${e.section}`, name: e.label, words: [...e.names, ...(search.SECTION_KEYWORDS[e.section] ?? [])] }));
  const rows = Object.entries(search.ROW_IDS).flatMap(([section, byName]) => [...new Set(Object.values(byName))].flatMap((row): SayPage[] => {
    const name = names.ROW_NAMES[row] ?? Object.keys(byName).find((n) => byName[n] === row);
    return name && rowHere(section, row) ? [{ route: `settings/${section}`, row, name, words: Object.keys(byName).filter((n) => byName[n] === row) }] : [];
  }));
  pages = [...own, ...sections, ...rows];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** The things in an app's answer that have an id and a name: the first list of them, wherever it stands. */
export function thingsIn(out: unknown, depth = 0): SayChoice[] {
  if (depth > 3) return [];
  if (Array.isArray(out)) {
    return out.filter(isObj).flatMap((x) => {
      const id = x.id ?? x.key, name = [x.title, x.name, x.label, x.text].find((n): n is string => typeof n === "string" && !!n.trim());
      return typeof id === "string" && id && name ? [{ value: id, label: name.trim().slice(0, 80) }] : [];
    }).slice(0, 200);
  }
  if (isObj(out)) for (const v of Object.values(out)) { const got = thingsIn(v, depth + 1); if (got.length) return got; }
  return [];
}
/** The action of the same app that lists what a field's id stands for: it only reads, needs nothing and is not sealed. */
export function listerFor(action: string, field: string, list: readonly ActionInfo[]): string | null {
  const own = list.find((a) => a.id === action);
  if (!own) return null;
  const parts = (id: string) => id.toLowerCase().split(/[._]/).filter((w) => !/^v\d+$/.test(w)).map((w) => w.replace(/s$/, ""));
  const about = new Set([...parts(action), ...field.replace(/([A-Z])/g, " $1").toLowerCase().split(" ")]);
  return list.filter((a) => a.appId === own.appId && a.sideEffect === "none" && a.reads !== "sealed" && a.asks !== "every-time" && !actionNeedsInput(a.input) && /(^|\.)(list|all|search)\.v\d+$/.test(a.id) && !riskOf(a))
    .map((a) => ({ a, score: parts(a.id).filter((w) => about.has(w)).length - parts(a.id).length * 0.1 }))
    .sort((x, y) => y.score - x.score)[0]?.a.id ?? null;
}
async function lookUp(action: string, field: string): Promise<readonly SayChoice[] | null> {
  const lister = listerFor(action, field, infos);
  if (!lister) return null;
  const r = await api.invoke({ action: lister, input: {} });
  return r.status === "ok" ? thingsIn(r.output) : null;
}

/** What the catalog reads later: the command list and the apps' actions. */
async function prepare(): Promise<void> {
  commandList ??= await loadCommands().catch(() => null);
  await Promise.all([loadActions().catch(() => {}), loadPages().catch(() => {})]);
}

export function realCatalog(): SayCatalog {
  const seen = new Set<string>();
  const commands = (commandList?.paletteCommands() ?? []).filter((c) => !NOT_SPOKEN.has(c.name) && c.available() && !seen.has(c.name) && seen.add(c.name)).map((c) => { const risk = commandRisk(c); return { name: c.name, title: c.title, keywords: c.keywords, risky: !!risk, risk }; });
  return {
    apps: launchable.peek().map((a) => ({ id: a.id, name: a.manifest.name, also: everydayWords(a.id, a.manifest.keywords) })),
    panes: columns(layout.peek()).map((it) => ({ id: it.id, appId: it.appId, name: itemTitle(it).app })),
    commands,
    actions,
    focus: actions.some((a) => a.id === FOCUS_START),
    agent: !!agentApp.peek(),
    pages,
    quick: (text) => {
      const q = quickAdd?.quickOf(quickAdd.quickAddItems(text, infos, Date.now())[0]);
      return q && !q.ask ? { action: q.action.id, input: quickAdd?.quickInput(q, Date.now()) ?? q.input } : null;
    },
  };
}

const pageOf = (route: string): [string, string] => { const [page = "", ...sub] = route.split("/"); return [page, sub.join("/")]; };

/** The view ids on the desk now. */
const deskIds = (): string[] => layout.peek().items.map((i) => i.id);

/**
 * Run one step. For a step that ran, what it left behind for Undo (a promise, since an action's answer comes later); nothing for a
 * review or a draft, where nothing ran from Say it.
 */
export function runStep(step: SayStep, asked = false): Promise<readonly SayRan[] | null> | undefined {
  switch (step.kind) {
    case "command": {
      const title = commandList?.paletteCommands().find((c) => c.name === step.name)?.title ?? step.name;
      return new Promise((done) => {
        withCommands((m) => {
          if (!m.runCommand(step.name)) { toast("That command is not available now.", { icon: "warn" }); done(null); return; }
          done([{ title, reverse: commandWhy }]);
        });
      });
    }
    case "open": {
      const name = appById.peek().get(step.appId)?.manifest.name ?? step.appId;
      const before = deskIds();
      let id: string | null;
      if (step.beside) { focusView(step.beside); id = openView({ appId: step.appId, placement: "beside" }); }
      else id = openView({ appId: step.appId });
      return Promise.resolve([{ title: `Open ${name}`, reverse: reverseOfOpen(name, step.appId, id, before, deskIds()) }]);
    }
    case "page": {
      openCore(...pageOf(step.route), step.row ? { row: step.row, rowAt: Date.now() } : {});
      return Promise.resolve([{ title: `Go to ${pages.find((p) => p.route === step.route && p.row === step.row)?.name ?? "a page"}`, reverse: "opening a page changes nothing" }]);
    }
    case "invoke":
      // The palette's own path: the host runs it, or asks first (a toast offers the review). Its answer may carry its own undo.
      return loadCommands().then(async (m) => {
        const r = await m.runDispatchedAction(step.action, step.input, step.title, { asked });
        if (!r || r.status === "denied") return null;
        if (r.status === "pending") return [{ title: step.title, reverse: "it waits for your approval, so nothing has changed yet" }];
        await loadActions().catch(() => {});
        const info = infos.find((a) => a.id === step.action);
        return [{ title: step.title, reverse: reverseOfInvoke(step.title, info ? { ...info, appName: info.appName ?? info.appId } : undefined, step.input, r.output, infos) }];
      }, () => null);
    case "review":
      // The bar's own form, for an action whose input only it can ask for; its second press and the host's approval follow there.
      paletteSeed.value = step.title;
      paletteOpen.value = true;
      return;
    case "draft": {
      const ag = agentApp.peek();
      if (!ag) { toast("Install an agent app to ask it things.", { icon: "agent" }); return; }
      // No `send` and not the palette's source: the Agent puts the words in its message box and sends nothing.
      openView({ appId: ag.id, params: { prefill: step.text, source: "sayit" }, placement: "beside" });
    }
  }
}

/**
 * Run one reverse the person asked for. A pane is closed only while it is still the one Say it opened (on the desk, same app, not
 * made private since). An action is looked up again and must still pass Tab's refusal rule, so an undo that deletes is refused;
 * then it goes through the host's ordinary path, where rules and approvals apply. Null when it was done, else why it stopped.
 */
export async function runReverse(r: SayReverse): Promise<string | null> {
  if (r.kind === "pane") {
    const item = layout.peek().items.find((i) => i.id === r.pane && i.appId === r.appId);
    if (!item) return `The ${r.appName} pane that command opened is no longer on the desk.`;
    if (isPrivateView(item)) return `The ${r.appName} pane is private now, so Mini left it open.`;
    closeView(item.id);
    return null;
  }
  let list: ActionInfo[];
  try { list = await api.actions(); } catch (e) { return (e as { message?: string })?.message ?? "Mini could not read the apps' actions."; }
  const step = reverseNow(r, list);
  if (typeof step === "string") return step;
  let res: Awaited<ReturnType<typeof api.invoke>>;
  try { res = await api.invoke({ action: step.action, input: step.input }); }
  catch (e) { void noteRecdoAction({ appId: step.appId, appName: step.appName, id: step.action, title: step.title, sideEffect: step.sideEffect }, step.input, "error"); return (e as { message?: string })?.message ?? `${step.title} did not run.`; }
  void noteRecdoAction({ appId: step.appId, appName: step.appName, id: step.action, title: step.title, sideEffect: step.sideEffect }, step.input, res.status);
  if (res.status === "ok") return null;
  if (res.status === "pending") {
    const request = res.request;
    toast(`${step.title} is waiting for your approval.`, { icon: "shield", private: true, action: "Review", onAction: () => { reviewRequestId.value = request; } });
    return `${step.title} waits for your approval.`;
  }
  return res.error?.message ?? `${step.title} was denied.`;
}

/** Only the Voice app's own session frame: the retired Voice Island never learned `voice.sayit` and would send the words on. */
function tellVoice(name: string, args: Record<string, unknown>): boolean {
  const ctx = frameById(SESSION_ITEM_ID);
  if (!ctx || ctx.appId !== VOICE_ID) return false;
  if (ctx.ready) post(ctx, { type: "command", name, args });
  else void waitReady(ctx, 4000).then((ok) => { if (ok) post(ctx, { type: "command", name, args }); });
  return true;
}

let wired = false;
/** Hand the store its real side effects. Idempotent. */
export function wireSayItRun(): void {
  if (wired) return;
  wired = true;
  setSayDeps({
    catalog: realCatalog,
    prepare,
    tellVoice,
    run: runStep,
    undo: runReverse,
    lookUp,
    announce: (t) => announce(t),
  });
}
