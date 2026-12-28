// The way to what people ask of an app that a teammate made with the Builder: which apps have such a list, and what opens it. Reading and
// writing it is appAsksStore.ts, which comes along with the dialog (frame/AppAsksDialog.tsx).
import { signal } from "@preact/signals";
import type { ShellApp } from "../api/client";
import { hasLocalHome, sharedFromBuilder } from "./builderHook";
import { appById, contexts } from "./store";

/** Can somebody be asked about this app? One made with the Builder, by a person with a team account connected. */
export const canAskAbout = (a: Pick<ShellApp, "id" | "source" | "manifest"> | undefined): boolean => !!a && sharedFromBuilder(a) && (contexts.value?.accounts.length ?? 0) > 0;
/** The one name for the list, on every way to it. Made on this computer: it is what others ask for. */
export const asksLabel = (appId: string): string => (hasLocalHome(appId) ? "What people ask for…" : "Report a problem or ask for a change…");

/** The dialog, for one app. `list`: what was asked, without the box to ask in front. */
export const appAsksSheet = signal<{ appId: string; name: string; list?: true } | null>(null);
/** Open it for an app, here or not here any more. */
export function openAppAsks(appId: string, how: { list?: true } = {}): void { appAsksSheet.value = { appId, name: appById.peek().get(appId)?.manifest.name || "this app", ...how }; }
export const closeAppAsks = (): void => { appAsksSheet.value = null; };

/** What the messages about it carry, with the app after it. A direct message shows no subject. */
export const ASK_SUBJECT = "mini.app-ask: ";
/** The app that a subject names, or null for any other message. */
export function appAskedAbout(subject: string | undefined): string | null {
  const id = subject?.startsWith(ASK_SUBJECT) ? subject.slice(ASK_SUBJECT.length) : "";
  return /^[a-z0-9.-]{3,100}$/.test(id) ? id : null;
}
