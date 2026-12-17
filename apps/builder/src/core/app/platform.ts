// What Mini gives a generated html app, in one table. Each row is one capability: the id the manifest carries (an id of
// the contract's CAPABILITIES, crates/mini-contract/src/lib.rs), the script use that needs it, and the line the planner
// and the builder read about it. permissions.ts derives an app's capabilities from `use`; prompt.ts writes its "what Mini
// gives the app" section from `prompt`; the runtime (runtime.ts) is what makes each call work. Adding a capability to
// generated apps starts with a row here, so what the model is told can never drift from what the engine allows.
// Pure: no DOM, no Preact.
import type { AppPermission } from "./format";

export interface PlatformCapability {
  /** The capability id, as the app's header and manifest name it. */
  id: AppPermission;
  /** A script use that needs it. Tested against the page's runnable inline scripts only. */
  use: RegExp;
  /** True when Mini grants it without asking (the contract's AUTO_GRANTED). Others are put to the person first. */
  autoGranted: boolean;
  /** One heading word and one paragraph for the model: what it gives and exactly how to call it. */
  prompt: { label: string; text: string };
}

/** Every capability a generated app may use. Order here is the order of an app's derived capabilities. */
export const PLATFORM: readonly PlatformCapability[] = [
  {
    id: "storage.kv",
    use: /(?<![\w$])(?:localStorage|sessionStorage)(?![\w$])/,
    autoGranted: true,
    prompt: {
      label: "Saving",
      text: 'localStorage, with keys that start with "app:" and JSON values. Mini keeps it in the app\'s own private storage, so data is still there next time (permission "storage.kv"). Nothing else saves: no cookies, no indexedDB.',
    },
  },
  {
    id: "notify",
    use: /(?<![\w$])Notification(?![\w$])|(?<![\w$.])mini\s*\.\s*notify(?![\w$])/,
    autoGranted: true,
    prompt: {
      label: "Notifications",
      text: 'mini.notify("short text") shows a Mini notification (permission "notify"). Call it as: if (typeof mini !== "undefined" && mini.notify) mini.notify(text). It works only while the app is open, so timers and reminders use setTimeout/setInterval and check for anything due when the app starts.',
    },
  },
];

/** The ids a header may list. */
export const PLATFORM_IDS: readonly AppPermission[] = PLATFORM.map((c) => c.id);

/** The "what Mini gives the app" lines for a prompt, one per capability. */
export function platformPromptLines(): string[] {
  return PLATFORM.map((c) => `- ${c.prompt.label}: ${c.prompt.text}`);
}
