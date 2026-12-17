// What Mini gives a generated html app, in one table. Each row is one capability: the id the manifest carries (an id of
// the contract's CAPABILITIES, crates/mini-contract/src/lib.rs), the script use that needs it, and the line the planner
// and the builder read about it. permissions.ts derives an app's capabilities from `use`; prompt.ts writes its "what Mini
// gives the app" section from `prompt`; the runtime (runtime.ts) is what makes each call work. Adding a capability to
// generated apps starts with a row here, so what the model is told can never drift from what the engine allows.
// Pure: no DOM, no Preact.
import type { AppPermission } from "./format";
import { INBOX_USE, REMINDERS_KEY, REMINDERS_KEY_USE, SURFACE_LIMITS, WIDGET_KEY } from "./surfaces";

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
    // `mini.inbox` reads the lines waiting for the app from its own storage (surfaces.ts).
    use: new RegExp(`(?<![\\w$])(?:localStorage|sessionStorage)(?![\\w$])|${INBOX_USE.source}`),
    autoGranted: true,
    prompt: {
      label: "Saving",
      text: 'localStorage, with keys that start with "app:" and JSON values. Mini keeps it in the app\'s own private storage, so data is still there next time (permission "storage.kv"). Nothing else saves: no cookies, no indexedDB.',
    },
  },
  {
    id: "notify",
    // A reminder list is shown as notifications by Mini itself (surfaces.ts), so naming its key needs the permission too.
    use: new RegExp(`(?<![\\w$])Notification(?![\\w$])|(?<![\\w$.])mini\\s*\\.\\s*notify(?![\\w$])|${REMINDERS_KEY_USE.source}`),
    autoGranted: true,
    prompt: {
      label: "Notifications",
      text: 'mini.notify("short text") shows a Mini notification (permission "notify"). Call it as: if (typeof mini !== "undefined" && mini.notify) mini.notify(text). It works only while the app is open, so a timer uses setTimeout/setInterval; for something due at a set time use Reminders below.',
    },
  },
];

/**
 * What a generated app gets with no capability id of its own: conventions the runtime and the package turn into a widget,
 * an action, background work and file handling (surfaces.ts, docs/design/builder-app-surfaces.md). Each one switches on
 * only when the script uses it. The planner reads these lines after the capabilities.
 */
export const BUILT_IN: readonly PlatformCapability["prompt"][] = [
  {
    label: "Reminders",
    text: `for anything due at a set time, keep the list in localStorage "${REMINDERS_KEY}" as JSON [{"at": <time in ms, date.getTime()>, "text": "short text"}] and save it again after every change. Mini shows each one once as a notification when it is due, also while the app is closed (then up to ${SURFACE_LIMITS.remindersEverySec / 60} minutes late; the person switches that on once in Settings, Running). Do not call mini.notify for these as well. Leave a due reminder in the list until the person marks it done or deletes it. Permissions "storage.kv" and "notify".`,
  },
  {
    label: "Home widget",
    text: `when one number or a short list is worth a glance, save it after every change: localStorage.setItem("${WIDGET_KEY}", JSON.stringify({ value: "3 left", label: "Tasks", caption: "2 due today" })), or { label, items: [{ title, subtitle }] } with at most ${SURFACE_LIMITS.widgetItems} items. Mini shows it on the Dashboard and in the sidebar, also while the app is closed.`,
  },
  {
    label: "Added from Mini",
    text: `mini.inbox(function (text) { ... }) lets the Agent, search and shortcuts hand the app one line of text ("Add to" the app). Mini calls the function once for each waiting line when the app starts and each time it is opened again. Handle the text exactly like something the person typed: make a new item from it, save, redraw, and put it on the page with textContent. Call it once, after the app has loaded its data: if (typeof mini !== "undefined" && mini.inbox) mini.inbox(addFromMini).`,
  },
  {
    label: "Files",
    text: 'the person can bring a file in and save one out, with no permission. Import: <input type="file"> and FileReader (readAsText). Export: const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = "name.csv"; a.click(). Only a file the person picks or saves; the app cannot open a file or folder by its path.',
  },
];

/** The ids a header may list. */
export const PLATFORM_IDS: readonly AppPermission[] = PLATFORM.map((c) => c.id);

/** The "what Mini gives the app" lines for a prompt: one per capability, then one per built-in convention. */
export function platformPromptLines(): string[] {
  return [...PLATFORM.map((c) => c.prompt), ...BUILT_IN].map((p) => `- ${p.label}: ${p.text}`);
}
