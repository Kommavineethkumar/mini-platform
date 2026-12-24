// Say it, see it (labs.sayit): the real side effects behind state/sayItStore.ts. The catalog is Mini's own command list (the palette's
// commands that can work now, the installed apps, the panes on screen, the apps' actions); a step runs through the paths the bar
// already uses (`runCommand`, `openView`, the palette's action dispatch, which asks the host and so its approval), and a review or a
// draft opens the bar's own form or the Agent's message box. Wired once by Frame.tsx. The command list (frame/commands.ts) is not on
// the first frame, so it is fetched when the bar opens (commandsLoader.ts), never imported here.
//
// Undo for 10 minutes (state/sayItUndo.ts): a step that ran says what it left behind (the pane it opened, the action's own undo)
// so the store can offer to take it back; a reverse runs here, an action's through the host's ordinary path, so approvals apply.
import type { ActionInfo } from "@mini/types";
import { api } from "../api/client";
import { personSaid } from "../state/agentHandoff";
import { announce } from "../state/announce";
import { columns } from "../state/layout";
import { isPrivateView } from "../state/layoutRecall";
import { noteRecdoAction } from "../state/recdoStore";
import { agentApp, appById, catalogVersion, closeView, focusView, itemTitle, launchable, layout, openView, paletteOpen, paletteSeed, reviewRequestId, toast } from "../state/store";
import { actionNeedsInput, actionRisky, commandRisky, FOCUS_START, type SayAction, type SayCatalog, type SayStep } from "../state/sayIt";
import { commandWhy, reverseNow, reverseOfInvoke, reverseOfOpen, type SayRan, type SayReverse } from "../state/sayItUndo";
import { setSayDeps } from "../state/sayItStore";
import { SESSION_ITEM_ID } from "./voice/hostState";
import { VOICE_ID } from "../state/island";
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
  actions = list.map((a) => ({ id: a.id, title: a.title, appName: a.appName ?? "", risky: actionRisky(a), needsInput: actionNeedsInput(a.input) }));
}

/** What the catalog reads later: the command list and the apps' actions. */
async function prepare(): Promise<void> {
  commandList ??= await loadCommands().catch(() => null);
  await loadActions().catch(() => {});
}

export function realCatalog(): SayCatalog {
  const seen = new Set<string>();
  const commands = (commandList?.paletteCommands() ?? []).filter((c) => !NOT_SPOKEN.has(c.name) && c.available() && !seen.has(c.name) && seen.add(c.name)).map((c) => ({ name: c.name, title: c.title, keywords: c.keywords, risky: commandRisky(c) }));
  return {
    apps: launchable.peek().map((a) => ({ id: a.id, name: a.manifest.name })),
    panes: columns(layout.peek()).map((it) => ({ id: it.id, appId: it.appId, name: itemTitle(it).app })),
    commands,
    actions,
    focus: actions.some((a) => a.id === FOCUS_START),
    agent: !!agentApp.peek(),
  };
}

/** The view ids on the desk now. */
const deskIds = (): string[] => layout.peek().items.map((i) => i.id);

/**
 * Run one step. For a step that ran, what it left behind for Undo (a promise, since an action's answer comes later); nothing for a
 * review or a draft, where nothing ran from Say it.
 */
export function runStep(step: SayStep): Promise<readonly SayRan[] | null> | undefined {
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
    case "invoke":
      // The palette's own path: the host runs it, or asks first (a toast offers the review). Its answer may carry its own undo.
      return loadCommands().then(async (m) => {
        const r = await m.runDispatchedAction(step.action, step.input, step.title);
        if (!r || r.status === "denied") return null;
        if (r.status === "pending") return [{ title: step.title, reverse: "it waits for your approval, so nothing has changed yet" }];
        await loadActions().catch(() => {});
        const info = infos.find((a) => a.id === step.action);
        return [{ title: step.title, reverse: reverseOfInvoke(step.title, info ? { ...info, appName: info.appName ?? info.appId } : undefined, step.input, r.output, infos) }];
      }, () => null);
    case "review":
      // The bar's review: its form for what the action needs, its second press for what sends or deletes, then the host's approval.
      paletteSeed.value = step.title;
      paletteOpen.value = true;
      return;
    case "draft": {
      const ag = agentApp.peek();
      if (!ag) { toast("Install an agent app to ask it things.", { icon: "agent" }); return; }
      // No `send` and not the palette's source: the Agent puts the words in its message box and sends nothing.
      openView({ appId: ag.id, params: personSaid({ prefill: step.text, source: "sayit" }), placement: "beside" });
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
    if (!item) return `The ${r.appName} pane Say it opened is no longer on the desk.`;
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
    announce: (t) => announce(t),
  });
}
