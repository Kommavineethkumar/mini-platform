// Round one hundred and ninety-nine, the Trust ledger for one app (TRUST-SPEC.md 6.11: "With a split pane open, the ledger
// opens as a sheet filtered to the focused pane's app"). Which ledger lines reach an app: the access the app holds itself (a
// grant the person gave it, `who.kind: "app"`), and every yes or block whose action reaches one of its actions, a guest's
// pane scope (`notes.*`) and a yes for every app (`*`) included, since each of them applies there. A harness's own tools and an
// agent's `cap:` lines name no app, so they stay in the whole ledger. Pure data: it only picks lines to show.
import type { TrustLine } from "../../state/trustModel";
import { reachOf, type AppActionLike } from "../library/appAgentYeses";

/** The app a ledger sheet is narrowed to: its id, its name as people read it, and its exported actions. */
export interface LedgerApp { id: string; name: string; actions: readonly AppActionLike[] }

/** Whether one line reaches the app: its own grant, or an action of its own (exact, `notes.*` or `*`). */
export function reachesApp(l: Pick<TrustLine, "who" | "action">, app: LedgerApp): boolean {
  if (l.who.kind === "app") return l.who.id === app.id;
  return reachOf(l.action, app.id, app.actions) !== undefined;
}

/** The lines that reach the app, in the order given. */
export const appLedgerLines = (lines: readonly TrustLine[], app: LedgerApp): TrustLine[] => lines.filter((l) => reachesApp(l, app));

/** The sheet's title: "What you've allowed in Notes". The lines are what agents may do there as well as what the app may reach, so it does not say "What Notes may do". */
export const paneTrustTitle = (name: string): string => `What you've allowed in ${name}`;

/** The line under the sheet's title. */
export const paneTrustSub = (name: string): string =>
  `What you said may happen in ${name} without asking. Remove one and Mini asks again next time.`;

/** The empty Yeses list in the sheet. */
export const appEmptyTitle = (name: string): string => `Nothing yet for ${name}`;
export const APP_EMPTY_SUB = "When you allow something here for longer than once, it shows in this list.";

/** The pane sheet's button that opens the ledger for the app, and the sheet's button for the whole ledger. */
export const PANE_TRUST_BUTTON = "See what you've allowed";
export const WHOLE_LEDGER_BUTTON = "See everything you've allowed";

/** Where the whole ledger opens: Settings, Agent and access, Trust. */
export const WHOLE_LEDGER_PARAMS = { section: "agent", row: "trust" } as const;

/**
 * Round two hundred and forty-seven: the empty ledger's link to how modes work (TRUST-SPEC.md 6.11, Empty: "A link to how modes
 * work."), in the words a refusal's card already uses for the same place. With no lasting yes, what asks first is the agent's
 * mode, so the empty list (in Settings and in a pane's sheet) offers it: Settings, Agent and access, Default mode.
 */
export const MODE_BUTTON = "Open the agent’s mode";
export const MODE_PARAMS = { section: "agent", row: "agent-mode" } as const;
