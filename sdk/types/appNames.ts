// What to call an app when all there is of it is its id: a task that says "via dev.mini.checkin", a request from an app that was
// taken away. The shell reads an installed app's own name from its manifest first (ui/shell/src/state/askWords.ts); this is for
// the rest, and for apps, which hear what else is installed only when they ask (`noteAppNames`). Ids under `dev.mini.` are Mini's own (the host keeps them
// for apps that came with Mini, CONTRACT "Catalogue and install"), so only those read as a plain name: an app from someone else
// may end its id in ".notes", and must not pass for Notes. No imports: every end loads it.

import * as MINI from "./appIds.ts";

/** Mini's own apps whose id does not spell their name ("dev.mini.notes" does). sdk/js/test/appNames.test.ts reads every manifest and says which one is missing. */
export const MINI_APP_NAMES: Readonly<Record<string, string>> = {
  [MINI.checkin]: "Check-ins",
  [MINI.keepintouch]: "Keep in touch",
  [MINI.platform]: "Platform tools",
  [MINI.qrcodes]: "QR codes",
  [MINI.texttools]: "Text tools",
  [MINI.vehicles]: "Car and bike",
  [MINI.sharedcosts]: "Shared costs",
  [MINI.sysmon]: "System Monitor",
  [MINI.teamboard]: "Board",
  [MINI.testing]: "Tests",
  [MINI.watchread]: "Watch and read",
};

/** Said after the name of an app Mini did not make, wherever its name alone could pass for one of Mini's. */
export const NOT_FROM_MINI = "(not from Mini)";

/** An id in the namespace the host keeps for Mini's own apps. */
export const isMiniAppId = (id: string): boolean => /^dev\.mini\.[a-z0-9]/i.test(id);

/** The last part of an id as words: "com.acme.time-sheet" is "Time sheet". */
export function tidyAppId(id: string): string {
  const last = (id.split(".").filter(Boolean).pop() ?? "").replace(/[-_]+/g, " ").trim();
  return last ? last.charAt(0).toUpperCase() + last.slice(1) : "An app";
}

/** What the apps that Mini did not make are called now, once `noteAppNames` was told: an app's id keeps the first name it had. */
let called: ReadonlyMap<string, string> = new Map();
/** What the icon address of such an app ends in, for as long as it has that icon: the address without it is the same for every version. */
let icons: ReadonlyMap<string, string> = new Map();

/**
 * The rows of `GET /api/v1/apps`, wherever they are read: from then on an app here goes by its own name, also after it got a new
 * one. One that calls itself as one of Mini's apps does is still told apart. True when a name or an icon is another one than before.
 */
export function noteAppNames(rows: unknown): boolean {
  if (!Array.isArray(rows)) return false;
  const all = rows.flatMap((r: { id?: unknown; name?: unknown; icon?: unknown } | null) => {
    const name = typeof r?.name === "string" ? r.name.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 80) : "";
    return typeof r?.id === "string" && name ? [{ id: r.id, name, icon: typeof r.icon === "string" ? /\?v=[0-9a-f]{12}$/.exec(r.icon)?.[0] ?? "" : "" }] : [];
  });
  const ours = new Set([...Object.values(MINI_APP_NAMES), ...all.flatMap((a) => (isMiniAppId(a.id) ? [a.name, tidyAppId(a.id)] : []))].map((n) => n.toLowerCase()));
  const made = all.filter((a) => !isMiniAppId(a.id)), pictures = new Map(made.map((a) => [a.id, a.icon]));
  const next = new Map(made.map((a) => [a.id, ours.has(a.name.toLowerCase()) ? `${a.name} ${NOT_FROM_MINI}` : a.name]));
  const moved = next.size !== called.size || [...next].some(([id, name]) => called.get(id) !== name || icons.get(id) !== pictures.get(id));
  called = next;
  icons = pictures;
  return moved;
}

/** What to end the address of an app's icon with ("" when nothing is known), so that a new icon shows in a page that is open. */
export const appIconMark = (id: string): string => icons.get(id) ?? "";

/** The name for an app known only by its id. */
export function appNameFromId(id: string): string {
  if (Object.hasOwn(MINI_APP_NAMES, id)) return MINI_APP_NAMES[id] ?? tidyAppId(id);
  const now = called.get(id);
  if (now) return now;
  return isMiniAppId(id) ? tidyAppId(id) : `${tidyAppId(id)} ${NOT_FROM_MINI}`;
}

/**
 * Who a "via …" note names. The note holds an app's id, or the name an agent or a bot goes by: an id becomes the app's name, any
 * other words stay as they are. Three parts or more, so an agent called "node.js" keeps its name.
 */
export const viaName = (via: string): string => (/^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*){2,}$/.test(via) ? appNameFromId(via) : via);
