import { linkOfIntent, type Identity, type LinkPlan, type LinkRequest } from "./core/identity";
import { openedByOf, type OpenedBy } from "./core/kinOpened";
import { openUrlOf } from "./core/share";

/** What the profile question needs, as the view's dialog state holds it. */
export interface AskDialog { kind: "ask"; url: string; ask: Extract<LinkPlan, { ask: unknown }>["ask"]; openedBy?: OpenedBy }

export interface OpenUrlDeps {
  /** This app's own id: a link from the Browser itself carries no Kin. */
  appId: string;
  planFor: (req: LinkRequest) => LinkPlan;
  openIn: (url: string, id: Identity, opts?: { openedBy?: OpenedBy }) => Promise<unknown>;
  peekFromIntent: (url: string, openedBy?: OpenedBy) => Promise<boolean>;
  /** Bring a page of this computer forward that is open already (refreshOnSave.ts). False: there is none. */
  showLocal?: (url: string) => Promise<boolean>;
  ask: (dialog: AskDialog) => void;
  /** Go to the person's own tab that shows this page already, at `quote`; false when none does. */
  again?: (url: string, quote?: string) => Promise<boolean>;
  /** Labs, A link goes to the page you already have open (given only while it is on): shows that tab, or false when there is none. */
  goToOpen?: (url: string, id: Identity, openedBy?: OpenedBy) => Promise<boolean>;
}

/**
 * `open.url` (CONTRACT § 3.8): a link another app sends. It opens a tab in front in the profile the link names (or asks which,
 * for a project this computer has no profile for). With `again: true` and a personal profile it goes to the tab that shows the page
 * already, at the words in `quote` when they are given, and opens a tab only when there is none. With `peek: true` (strictly `true`, the Agent's Shift-click) and a personal
 * profile, it first tries a temporary preview over the page in front; when that cannot be shown it opens the tab as usual.
 * With `goToOpen`, a plain link from another app goes to the tab that already shows its page in that profile, if there is one.
 */
export async function handleOpenUrlIntent(i: { intent: string; data: unknown }, deps: OpenUrlDeps): Promise<void> {
  const url = openUrlOf(i); if (!url) return;
  const data = i.data;
  const plan = deps.planFor(linkOfIntent(data, url));
  // Kin: the row in the sending app the link was followed from (host-stamped sender), kept on the new tab.
  const openedBy = openedByOf(i, deps.appId);
  if ("open" in plan) {
    const { again, quote } = (data ?? {}) as { again?: unknown; quote?: unknown };
    if (again === true && plan.open.kind === "personal" && await deps.again?.(url, typeof quote === "string" ? quote : undefined).catch(() => false)) return;
    const peek = (data as { peek?: unknown } | null)?.peek === true;
    // A preview that fails for any reason is not a reason to lose the link: fall through to a normal tab.
    if (peek && plan.open.kind === "personal" && await deps.peekFromIntent(url, openedBy).catch(() => false)) return;
    // Not for the Browser's own links. Failing to show the open tab is not a reason to lose the link either.
    if (!peek && deps.goToOpen && (i as { from?: unknown }).from !== deps.appId && await deps.goToOpen(url, plan.open, openedBy).catch(() => false)) return;
    if (plan.open.kind === "personal" && await deps.showLocal?.(url).catch(() => false)) return;
    await (openedBy ? deps.openIn(url, plan.open, { openedBy }) : deps.openIn(url, plan.open));
  } else deps.ask({ kind: "ask", url, ask: plan.ask, ...(openedBy ? { openedBy } : {}) });
}
