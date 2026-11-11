// Commands the shell can run by name: the native window's menu bar and shortcuts (`window.__MINI_SHELL__.command(name)`,
// evaluated by mini-desktop) and the palette. One list, so a command added here reaches both. Also the requests an app's
// own thread asks of the shell: review a request over the pane, answer a question it asked.
import { toggleSidebar } from "./TopBand";
import { startVoice, voiceAvailable } from "./voice/start";
import { navigate, paletteOpen, pendingRequests, refreshRequests, reviewRequestId, toast, toggleAgentPanel } from "../state/store";
import { launcherApps, openLauncher } from "../state/launcher";
import { apps } from "../state/store";
import { layoutMode, setLayoutMode } from "../state/layoutMode";
import { LAYOUT_MODES, surfaceAppFor, type LayoutMode } from "../state/layoutModeModel";
import { questionDecision, requestFromApp, type QuestionAnswerMsg } from "../state/bridgeMsg";
import { api, explain } from "../api/client";
import { handleCentrally, post, type FrameCtx } from "./bridge";

const modeCommand = (m: LayoutMode) => `layout.${m}`;

export const COMMANDS: Record<string, () => void> = {
  toggleSidebar,
  toggleAgent: toggleAgentPanel,
  openPalette: () => { paletteOpen.value = true; },
  /** The "All apps" launcher (⇧⌘A). */
  openLauncher,
  /** Start a voice session (or open Voice; a toast says so when it is not installed). */
  voice: () => startVoice("native"),
  // Single-surface layout modes (X8): `layout.shell`, `layout.browser`, `layout.harness`, `layout.ide`, `layout.terminal`.
  ...Object.fromEntries(LAYOUT_MODES.map((m) => [modeCommand(m.id), () => setLayoutMode(m.id)])),
};

/** Commands the palette lists (title, keywords), when they can work now. */
export const PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  // Handled by the palette itself (it switches to the Apps scope and stays open), not a window command.
  { name: "openApps", title: "Open app…", sub: "Every installed app, with search", keywords: ["apps", "app", "launch", "open", "launcher", "all apps", "application", "switch"], icon: "grid", available: () => launcherApps.value.length > 0 },
  { name: "voice", title: "Start voice", sub: "Talk to Mini", keywords: ["voice", "talk", "speak", "dictate", "microphone", "listen"], icon: "mic", available: voiceAvailable },
  ...LAYOUT_MODES.map((m) => ({
    name: modeCommand(m.id),
    title: m.id === "shell" ? "Show the full workspace" : `Switch to ${m.label} mode`,
    sub: m.hint,
    keywords: ["layout", "mode", "focus", "single surface", "distraction free", m.id, m.label.toLowerCase(), ...(m.id === "shell" ? ["workspace", "exit", "sidebar", "panes"] : [])],
    icon: m.icon,
    available: () => layoutMode.value !== m.id && (m.id === "shell" || !!surfaceAppFor(m.id, apps.value)),
  })),
];

/** Run a command by name. Returns false for a name that is not one. */
export function runCommand(name: string): boolean {
  const run = Object.prototype.hasOwnProperty.call(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (run) run();
  return Boolean(run);
}

// ---------------------------------------------------------------- an app's own thread: review and answer in place
// The host lets only the shell decide requests. These keep that: an app may open the review of its own request (the person
// still decides in the shell's dialog) and answer a question it asked itself; nothing else is ever decided for it.

/** The pending request `id`, from the shell's list (fetched again once when it is not there yet). */
async function pendingRequest(id: string) {
  let r = pendingRequests.value.find((x) => x.id === id);
  if (!r) {
    try { await refreshRequests(); } catch { /* offline: what we have is all there is */ }
    r = pendingRequests.value.find((x) => x.id === id);
  }
  return r;
}

/** "Review" in an app's thread: the review dialog opens over the current pane for that app's own request; otherwise the Requests page. */
export async function reviewFromApp(ctx: Pick<FrameCtx, "appId">, msg: { requestId: string }): Promise<void> {
  const r = await pendingRequest(msg.requestId);
  if (r && requestFromApp(r, ctx.appId)) reviewRequestId.value = r.id;
  else navigate(`requests/${msg.requestId}`);
}

/** An app answers (or cancels) a question it asked, right in its thread. Checked by `questionDecision`; refusals say why. */
export async function answerFromApp(ctx: FrameCtx, msg: QuestionAnswerMsg): Promise<void> {
  const reply = (ok: boolean, error?: string) => {
    if (msg.id) post(ctx, { type: "question.answer.result", re: msg.id, ok, ...(error ? { error: error.slice(0, 300) } : {}) });
    else if (!ok && error) toast(error, { icon: "warn" }); // nobody to tell in the frame: tell the person
  };
  const r = await pendingRequest(msg.requestId);
  const d = questionDecision(r, msg, ctx.appId);
  if (!d.ok) return reply(false, d.reason);
  try {
    await api.decide(r!.id, d.decision, undefined, undefined, d.answer);
    reply(true);
  } catch (e) {
    reply(false, explain(e));
  }
  try { await refreshRequests(); } catch { /* the event stream refreshes it too */ }
}

handleCentrally("request.review", (ctx, msg) => { void reviewFromApp(ctx, msg); });
handleCentrally("question.answer", (ctx, msg) => { void answerFromApp(ctx, msg); });
