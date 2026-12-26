// The inside of the app frame in shellKeyRouting.browser.mjs: the SDK's own key runtimes (sdk/js/src/shellKeys.ts) on a transport
// that speaks the bridge's envelope, so the shell hears what a real app frame would send. It records what reached the frame.
import { isRunChord, isRunKey, type RunChord, type RunKey } from "@mini/types/shellKeys";
import { installRecentsListener, installRunKeys, installShellKeys } from "../../../../sdk/js/src/shellKeys";

const post = (type: string, payload: Record<string, unknown> = {}) => parent.postMessage({ mini: 1, type, ...payload }, "*");
const transport = { post };
const told: { keys: RunKey[]; chords: RunChord[] }[] = [];
const keysSeen: string[] = [];
let stop = () => {};

installShellKeys(transport, document);
const recents = installRecentsListener(document);
addEventListener("keydown", (e) => { keysSeen.push(`down:${e.key}${e.ctrlKey ? "+ctrl" : ""}`); });
addEventListener("keyup", (e) => { keysSeen.push(`up:${e.key}`); });

// The same reading of `shell.runkeys` the runtime does (sdk/js/src/mini.ts applyShellRunKeys).
addEventListener("message", (ev) => {
  const m = ev.data as { mini?: number; type?: string; keys?: unknown; chords?: unknown; act?: unknown } | null;
  if (ev.source !== parent || !m || m.mini !== 1) return;
  if (m.type === "shell.recents") recents.run(m.act);
  if (m.type !== "shell.runkeys") return;
  const keys = Array.isArray(m.keys) ? m.keys.filter(isRunKey) : [];
  const chords = Array.isArray(m.chords) && m.chords.length <= 32 ? m.chords.filter(isRunChord) : [];
  told.push({ keys, chords });
  stop();
  stop = installRunKeys(transport, document, keys, { chords });
});

Object.assign(window, { frameFixture: { told: () => told, keysSeen: () => keysSeen } });
post("hello");
