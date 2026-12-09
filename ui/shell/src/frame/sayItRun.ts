// Say it, see it (labs.sayit): the real side effects behind state/sayItStore.ts. The catalog is Mini's own command list (the palette's
// commands that can work now, the installed apps, the panes on screen, the apps' actions); a step runs through the paths the bar
// already uses (`runCommand`, `openView`, the palette's action dispatch, which asks the host and so its approval), and a review or a
// draft opens the bar's own form or the Agent's message box. Wired once by Frame.tsx. The command list (frame/commands.ts) is not on
// the first frame, so it is fetched when the bar opens (commandsLoader.ts), never imported here.
import type { ActionInfo } from "@mini/types";
import { api } from "../api/client";
import { announce } from "../state/announce";
import { columns } from "../state/layout";
import { agentApp, catalogVersion, focusView, itemTitle, launchable, layout, openView, paletteOpen, paletteSeed, toast } from "../state/store";
import { actionNeedsInput, actionRisky, commandRisky, FOCUS_START, type SayAction, type SayCatalog, type SayStep } from "../state/sayIt";
import { setSayDeps } from "../state/sayItStore";
import { SESSION_ITEM_ID } from "./voice/hostState";
import { VOICE_ID } from "../state/island";
import { frameById, post, waitReady } from "./bridge";
import { loadCommands, withCommands } from "./commandsLoader";
import { SAYIT_OPEN } from "./sayItCommands";

/** Commands the bar never offers for speech: its own, Voice, and the ones only the palette itself answers. */
const NOT_SPOKEN = new Set([SAYIT_OPEN, "voice", "openApps", "workspaceSearch"]);

let actions: SayAction[] = [];
let actionsAt = -1;
let commandList: Awaited<ReturnType<typeof loadCommands>> | null = null;

/** The apps' actions, read again when the catalog changed since the last read. */
async function loadActions(): Promise<void> {
  if (actionsAt === catalogVersion.peek()) return;
  const list: ActionInfo[] = await api.actions();
  actionsAt = catalogVersion.peek();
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

export function runStep(step: SayStep): void {
  switch (step.kind) {
    case "command":
      withCommands((m) => { if (!m.runCommand(step.name)) toast("That command is not available now.", { icon: "warn" }); });
      return;
    case "open":
      if (step.beside) { focusView(step.beside); openView({ appId: step.appId, placement: "beside" }); }
      else openView({ appId: step.appId });
      return;
    case "invoke":
      // The palette's own path: the host runs it, or asks first (a toast offers the review).
      withCommands((m) => { m.handlePaletteDispatch({ kind: "action", actionId: step.action, input: step.input, title: step.title }); });
      return;
    case "review":
      // The bar's review: its form for what the action needs, its second press for what sends or deletes, then the host's approval.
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
    announce: (t) => announce(t),
  });
}
