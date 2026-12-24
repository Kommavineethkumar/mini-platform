// What to call an app when all there is of it is its id: a task that says "via dev.mini.checkin", a request from an app that was
// taken away. The shell reads an installed app's own name from its manifest first (ui/shell/src/state/askWords.ts); this is for
// the rest, and for apps, which are not told what else is installed. Ids under `dev.mini.` are Mini's own (the host keeps them
// for apps that came with Mini, CONTRACT "Catalogue and install"), so only those read as a plain name: an app from someone else
// may end its id in ".notes", and must not pass for Notes. No imports: every end loads it.

/** Mini's own apps whose id does not spell their name ("dev.mini.notes" does). sdk/js/test/appNames.test.ts reads every manifest and says which one is missing. */
export const MINI_APP_NAMES: Readonly<Record<string, string>> = {
  "dev.mini.checkin": "Check-ins",
  "dev.mini.keepintouch": "Keep in touch",
  "dev.mini.platform": "Platform tools",
  "dev.mini.qrcodes": "QR codes",
  "dev.mini.sharedcosts": "Shared costs",
  "dev.mini.sysmon": "System Monitor",
  "dev.mini.teamboard": "Board",
  "dev.mini.testing": "Tests",
  "dev.mini.texttools": "Text tools",
  "dev.mini.vehicles": "Car and bike",
  "dev.mini.watchread": "Watch and read",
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

/** The name for an app known only by its id. */
export function appNameFromId(id: string): string {
  if (Object.hasOwn(MINI_APP_NAMES, id)) return MINI_APP_NAMES[id] ?? tidyAppId(id);
  return isMiniAppId(id) ? tidyAppId(id) : `${tidyAppId(id)} ${NOT_FROM_MINI}`;
}

/**
 * Who a "via …" note names. The note holds an app's id, or the name an agent or a bot goes by: an id becomes the app's name, any
 * other words stay as they are. Three parts or more, so an agent called "node.js" keeps its name.
 */
export const viaName = (via: string): string => (/^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*){2,}$/.test(via) ? appNameFromId(via) : via);
