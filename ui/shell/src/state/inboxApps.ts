// What this person chose that each made app may send to their inbox, kept in the core settings (inboxKept.ts; inboxAppsLogic.ts has the
// rules). One place for the choice: the inbox reads it, and whatever else tells a person something of a made app's records asks
// `appReaches` first (a reminder that a record is due, say). It imports nothing of the inbox.
import { signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { APPS_KEY, APPS_READ_KEY, choiceKey, followedOf, isMadeApp, levelOf, parseChoices, parseRead, withLevel, withRead, type AppChoice, type Followed, type Level } from "./inboxAppsLogic";
import { keptSetting } from "./inboxKept";
import type { InboxItem } from "./inboxLogic";
import { sharedTables } from "./madeRecords";

const kept = keptSetting(APPS_KEY, parseChoices, "Could not change what the app sends you. ");
const read = keptSetting(APPS_READ_KEY, parseRead, "Could not keep what you have read. ");
export const appChoices = kept.now;
export const madeRead = read.now;
export function wireInboxApps(): void { kept.wire(); read.wire(); }

/** An app, and whose inbox: the account and organisation it sends things for. */
export type AppAt = Pick<AppChoice, "account" | "org" | "app">;
export const levelAt = (at: AppAt): Level => levelOf(appChoices.value, at);
/** May this app send the person anything in this team? Asked by what reminds or tells them by itself; no for "Nothing". */
export const appReaches = (scope: Pick<CollabScope, "account" | "orgId">, app: string): boolean =>
  !isMadeApp(app) || !scope.account || !scope.orgId || levelAt({ account: scope.account, org: scope.orgId, app }) !== "none";

/** Where the app keeps what it shares; undefined for one that shares nothing or is not here. */
export const followed = async (app: string): Promise<Followed | undefined> => followedOf(await sharedTables(), app);
export async function setLevel(at: AppAt & { name: string }, level: Level): Promise<boolean> {
  const from = level === "all" ? await followed(at.app).catch(() => undefined) ?? appChoices.peek().find((c) => choiceKey(c) === choiceKey(at))?.from : undefined;
  return kept.save(withLevel(appChoices.peek(), { account: at.account, org: at.org, app: at.app, name: at.name, at: Date.now(), ...(from ? { from } : {}) }, level));
}
/** The app is here, and may share other tables than when it was chosen. Said quietly: the choice stays as it is. */
export async function keepFollowed(c: AppChoice, from: Followed): Promise<void> {
  if (JSON.stringify(c.from) !== JSON.stringify(from)) await kept.save(appChoices.peek().map((x) => (choiceKey(x) === choiceKey(c) ? { ...x, from } : x)));
}
/** Rows made here are read here: the Portal has none of them. */
export const keepMadeRead = async (rows: readonly InboxItem[]): Promise<void> => { if (rows.length) await read.save(withRead(madeRead.peek(), rows)); };

/** The apps here that were made with Mini and share something with their team. */
export const sharingApps = async (): Promise<string[]> => [...new Set((await sharedTables()).map((t) => t.appId))].filter(isMadeApp);

/** The app whose choice is open in a window (frame/InboxAppDialog.tsx). */
export const choosingApp = signal<(AppAt & { name: string }) | null>(null);
export const chooseApp = (at: AppAt & { name: string }): void => { choosingApp.value = at; };
