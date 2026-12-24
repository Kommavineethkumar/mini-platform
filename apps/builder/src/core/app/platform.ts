// What Mini gives a generated html app, in one table. Each row is one capability: the id the manifest carries (an id of
// the contract's CAPABILITIES, crates/mini-contract/src/lib.rs), the script use that needs it, and the line the planner
// and the builder read about it. permissions.ts derives an app's capabilities from `use`; prompt.ts writes its "what Mini
// gives the app" section from `prompt`; the runtime (runtime.ts) is what makes each call work. Adding a capability to
// generated apps starts with a row here, so what the model is told can never drift from what the engine allows.
// Pure: no DOM, no Preact.
import { PRINT_PLAN_TEXT } from "./print";
import type { AppPermission } from "./format";
import { CROSS_APP_PLATFORM_ROW } from "./crossApp";
import { JOB_LIMITS, JOB_TYPE } from "./jobs";
import { TOOLS_PLAN_TEXT } from "./tools";
import { RECORDS_PLAN_TEXT, TABLE_USE } from "./records";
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
    // `mini.inbox` reads the lines waiting for the app from its own storage (surfaces.ts); `mini.table` keeps records there.
    use: new RegExp(`(?<![\\w$])(?:localStorage|sessionStorage)(?![\\w$])|${INBOX_USE.source}|${TABLE_USE.source}`),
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
      text: 'mini.notify("short text") shows a Mini notification (permission "notify"). Call it as: if (typeof mini !== "undefined" && mini.notify) mini.notify(text). It works only while the app is open, so a timer uses setTimeout/setInterval; for something due at a set time use Reminders or Scheduled jobs below.',
    },
  },
  // The internet and the AI model (reach.ts). Neither is auto-granted: the person is asked before the app is kept.
  {
    id: "net.fetch",
    use: /(?<![\w$.])mini\s*\.\s*fetch(?![\w$])/,
    autoGranted: false,
    prompt: {
      label: "Internet",
      text: 'await mini.fetch("https://api.example.com/path", { method, headers, body }) gets or sends data on the internet (permission "net.fetch"). It is asynchronous and resolves to { ok, status, text(), json() }; await text() and json() too. Write the address inside the call, starting with "https://" and the site in plain text, and add values with + encodeURIComponent(value). The person is asked to allow each site by name, so use one or two well-known public APIs that need no key, never a made-up address. It is the only way out: fetch, XMLHttpRequest and WebSocket stay blocked. It can fail (not allowed, offline). Builder\'s preview has no internet: it answers with a sample answer the app brings for the address, so plan one, short and in the site\'s own shape, and let the worked example\'s numbers follow from it. Call it with care: call it in try/catch, show "Loading…" while waiting, and on failure show a plain message with a Try again button and keep the last saved result on screen.',
    },
  },
  {
    id: "model",
    use: /(?<![\w$.])mini\s*\.\s*ask(?![\w$])/,
    autoGranted: false,
    prompt: {
      label: "AI",
      text: 'await mini.ask("the question", { system: "how to answer" }) asks the person\'s own AI model and resolves to its answer as plain text (permission "model"). It is asynchronous, takes a few seconds, and the person is asked to allow it. Put everything the model needs in the question, ask for a short answer in a stated shape (for a list: one item per line), and show it with textContent. It can fail (not allowed, no model set up): call it in try/catch from a button press, never in a loop or on every keystroke; disable the button and show "Thinking…" while waiting, and on failure show a plain message with a Try again button.',
    },
  },
];

/**
 * What a generated app gets with no capability id of its own: conventions the runtime and the package turn into a widget,
 * an action, background work and file handling (surfaces.ts, docs/design/builder-app-surfaces.md). Each one switches on
 * only when the script uses it. The planner reads these lines after the capabilities.
 */
export const BUILT_IN: readonly PlatformCapability["prompt"][] = [
  { label: "Records", text: RECORDS_PLAN_TEXT },
  { label: "Tools", text: TOOLS_PLAN_TEXT },
  {
    label: "Reminders",
    text: `for anything due at a set time, keep the list in localStorage "${REMINDERS_KEY}" as JSON [{"at": <time in ms, date.getTime()>, "text": "short text"}] and save it again after every change. Mini shows each one once as a notification when it is due, also while the app is closed (then up to ${SURFACE_LIMITS.remindersEverySec / 60} minutes late; the person switches that on once in Settings, Running). Do not call mini.notify for these as well. Leave a due reminder in the list until the person marks it done or deletes it. Permissions "storage.kv" and "notify".`,
  },
  {
    label: "Scheduled jobs",
    text: `for work the app does by itself at set times, also while it is closed (a daily summary, a price check, a weekly tidy-up). Each job is its own block before the main script: <script type="${JOB_TYPE}" id="daily-summary" data-title="Write the daily summary" data-daily="08:30">code</script>. Times, on this computer's own clock: data-daily="08:30" (add data-days="mon", "mon wed", "weekdays" or "weekend", or data-date="1" for once a month: "1" to "28", or "last" for the last day), or data-every="2h" (at least ${JOB_LIMITS.everyMin}m, ${JOB_LIMITS.everyMinAi}m with mini.ask; add data-between="9-18" and data-days="weekdays" to keep to some hours and days); at most ${JOB_LIMITS.max} jobs. The code is plain JavaScript with await and no page: it reads and saves with localStorage and mini.table (all, get, add, update, remove), may call mini.fetch, mini.ask, mini.use and mini.notify("short text") (shown once the job has saved its work), ends with return "one short sentence about what it did", and lets an error through so the person sees that it did not work (an app that notifies also says so by itself, so a job never notifies about its own failure). A time the computer was off for is made up once, for the latest one missed, when Mini starts again: mini.due is the Date the run is for (now, when the person runs it), so a report takes the day, week or month it is about from mini.due and never from new Date(). A job that calls mini.use runs only while the app is open, or the next time it is opened. It shares no variable or function with the page. It never sees the examples. For something that comes round again ("3 days before each renewal"), use one daily job that works out what is near and keeps which it already told about, not the reminders list. Save what it makes in a table, or under a localStorage key only the job writes, a report replacing the one for the same mini.due day or month instead of adding a second; keep all of them when the person asked to keep them, else remove the oldest past a generous limit. A job may save "app:widget" too. In the page's script: mini.runJob("daily-summary") runs it now, also in the preview, and resolves to { ok, text } where text says what it did or, with ok false, what went wrong (a button for it is welcome), and mini.onJobRun(function (run) { load the saved data again; redraw; }) hears after each run with { id, ok, text } (a table tells its own onChange too). Mini adds a "Runs by itself" panel at the foot of the page with the times (the person can move a daily one there), the last run, Run now and a switch, so do not draw those or a setting for the time, and do not name the time in the page's own text ("The next summary is written by itself", never "at 6 PM"): it can change. The person turns background work on once, right after adding the app.`,
  },
  { label: "Printing", text: PRINT_PLAN_TEXT },
  {
    label: "Home widget",
    text: `when one question is worth a glance, save its answer after every change under localStorage "${WIDGET_KEY}". Name in MINI the question, the form that answers it and what its caption says: a ring for how far along (a budget, a goal), a chart for up or down over days, an agenda for what is next, a short list for which ones need attention (at most ${SURFACE_LIMITS.widgetItems}), and a plain number only when nothing else fits. Mini shows it on the Dashboard and in the sidebar, also while the app is closed. Work it out from the person's own records, never from the examples, so nothing is saved before their first one.`,
  },
  {
    label: "Added from Mini",
    text: `mini.inbox(function (text) { ... }) lets the Agent, search and shortcuts hand the app one line of text ("Add to" the app). Mini calls the function once for each waiting line when the app starts and each time it is opened again. Only for free text the app has to make sense of itself, since the Agent already adds records with their fields. Handle the text exactly like something the person typed: make a new item from it, save, redraw, and put it on the page with textContent. Call it once, after the app has loaded its data: if (typeof mini !== "undefined" && mini.inbox) mini.inbox(addFromMini).`,
  },
  // Reading from other apps (crossApp.ts): the ids in the code become the manifest's `actions.invoke` list, and the person is asked.
  { label: "Other apps", text: CROSS_APP_PLATFORM_ROW.prompt.replace(/^Other apps' data: /, "") },
  {
    label: "Websites",
    text: 'mini.open("https://example.com/page") opens a web address in the person\'s browser, with no permission. Mini shows them the address first and they press Open. Call it only from a button press, one address at a time, and use a button styled as a link, never <a href> or window.open. It never fails: it resolves to "" or to one sentence to show next to the button (always in Builder\'s preview, where nothing opens): const note = await mini.open(url). Open an address as it was saved or written; never add other records to it.',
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
