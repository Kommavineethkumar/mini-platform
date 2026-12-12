// A real Copy for Passing paper (CONTRACT § 5, "Duplicating what a pane shows"), as Notes answers it (apps/notes/src/duplicate.ts).
// When the person presses Copy to pass this pane to another Room or window, the shell asks for a duplicate (`view.duplicate`): the
// Browser opens the page in front of this view again, in a new tab of its own beside it, and answers `{params: {tabId}, title}`,
// so the Copy pane opens that tab, not the same one. The new tab gets the address and nothing else: no form data, no scroll, no
// back and forward list. It opens in the same profile, so what reaches the site is what opening the address there would send.
//
// Pages a copy would open signed in are not copied: the never-store list of Look again (mail, sign-in, bank, payment and health
// sites, plus the person's own "Never keep this site" list) and addresses that name an account area (/login, /checkout, ...).
// Neither are private tabs or the Agent's tabs. For those the answer is null, which the contract reads as "nothing to duplicate
// here" (the shell's Copy then opens the same item and says so), and the Browser says why in a plain note of its own.
//
// Undo of that Copy takes the pane away; only the person's second press then asks to close the copy (`view.duplicate.discard`).
// The Browser closes a tab only if it opened it here by `view.duplicate` and only while it is still on the page it was opened on
// (the person has not gone anywhere else in it). It closes like the close button, so the tab can be reopened from recently closed.
// Nothing here sends anything, and a duplicate never closes anything.
//
// Kin: the copy keeps the tab it was opened from (`Tab.forkedFrom`, the id of the tab in front, which the Browser reads itself and
// never takes from the request) and its row publishes a `forked` link to that tab while it is open: "Copied from <its title>".
import { looksSignedIn, normalisePageUrl, onNeverList } from "./lookAgain";
import { isWebUrl } from "./url";
import type { DiscardAnswer, DuplicateAnswer, DuplicateRequest } from "@mini/sdk";

/** At most this many copies are remembered for a later close; older ones can still be closed by hand. */
export const MAX_MADE = 20;
const TITLE_MAX = 120;

/** The plain notes the Browser shows when it makes no copy. */
export const NOT_COPIED = {
  signedIn: "This page was not copied: a copy would open signed in. Mail, sign-in, bank, payment and health pages are never copied.",
  private: "Private tabs are not copied.",
  agent: "The agent's tabs are not copied.",
} as const;

/** The tab in front of the view, as far as a duplicate needs it. */
export interface CopySource {
  id: string;
  url: string;
  title: string;
  private?: boolean;
  agent?: boolean;
  profile?: string;
  group?: string | null;
}

/** "Copy of <page title>" (else the site), inside the contract's title length. */
export function copyTitle(title: string, url: string): string {
  let name = (title ?? "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim();
  if (!name) { try { name = new URL(url).hostname.replace(/^www\./, ""); } catch { name = ""; } }
  const t = name ? `Copy of ${name}` : "Copy of the page";
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).trimEnd()}…` : t;
}

/**
 * Why this page is not copied, or null when it may be. `own`: the person's own never-store hosts.
 * A page on the never-store list, or at an address that names an account area, would open signed in.
 */
export function whyNotCopied(tab: CopySource, own: readonly string[] = []): string | null {
  if (tab.private) return NOT_COPIED.private;
  if (tab.agent) return NOT_COPIED.agent;
  const url = normalisePageUrl(tab.url);
  if (url && (onNeverList(url, own) || looksSignedIn(url))) return NOT_COPIED.signedIn;
  return null;
}

/**
 * The page an address shows, for "has the person gone anywhere else": no fragment or tracking parameters, http and https alike,
 * "www." and a trailing slash dropped. A redirect that lands on another path reads as moved, so such a copy is kept, never closed.
 */
export function samePage(a: string, b: string): boolean {
  const key = (raw: string) => {
    const n = normalisePageUrl(raw);
    if (!n) return raw;
    const u = new URL(n);
    const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : "";
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.port ? `:${u.port}` : ""}${path}${u.search}`;
  };
  return key(a) === key(b);
}

export interface DuplicateDeps {
  /** Why the Browser can't make a copy now (still starting), or null. */
  refusal(): string | null;
  /** The tab in front of this view, or null when none is. */
  open(): CopySource | null;
  /** The person's own never-store hosts ("Never keep this site"). */
  never(): Promise<readonly string[]>;
  /** Open `url` in a new tab beside `from`, not brought to the front here, with no page loaded yet; answers its id. */
  openCopy(url: string, from: CopySource): Promise<string>;
  /** A tab as the shared tab list has it now (read again first), or null when it is closed. */
  read(id: string): Promise<{ url: string; pinned?: boolean } | null>;
  /** Close a tab, as its close button does. */
  close(id: string): Promise<void>;
  /** Show the person a plain note in this view. */
  note(text: string): void;
}

/** `deps` is read on each request, so a view can hand its latest state. */
export function makeBrowserDuplicate(depsNow: () => DuplicateDeps) {
  /** Copies this view opened by `view.duplicate`: tab id -> the address it was opened on. */
  const made = new Map<string, string>();
  const discarding = new Set<string>();
  return {
    made: made as ReadonlyMap<string, string>,
    /** `view.duplicate`: a new tab on the same page, or null (nothing to copy, or a page a copy would open signed in). */
    async duplicate(_req: DuplicateRequest): Promise<DuplicateAnswer | null> {
      const deps = depsNow();
      if (deps.refusal()) return null;
      const tab = deps.open();
      if (!tab || !isWebUrl(tab.url)) return null;
      const no = whyNotCopied(tab, await deps.never().catch(() => []));
      if (no) { deps.note(no); return null; }
      const id = await deps.openCopy(tab.url, tab);
      made.delete(id);
      made.set(id, tab.url);
      while (made.size > MAX_MADE) made.delete(made.keys().next().value as string);
      return { params: { tabId: id }, title: copyTitle(tab.title, tab.url) };
    },
    /** `view.duplicate.discard`, on the person's second press: close the copy, only if this view opened it and it is still on its page. */
    async discard(req: DuplicateRequest): Promise<DiscardAnswer> {
      const deps = depsNow();
      const id = typeof req.params?.tabId === "string" ? req.params.tabId : null;
      const url = id ? made.get(id) : undefined;
      if (!id || url === undefined) return { deleted: false, reason: "The Browser did not open that copy here, so it stays." };
      if (discarding.has(id)) return { deleted: false, reason: "This copy is already being closed." };
      discarding.add(id);
      try {
        const now = await deps.read(id);
        if (!now) { made.delete(id); return { deleted: false, reason: "It is no longer open." }; }
        if (!samePage(now.url, url)) return { deleted: false, reason: "It went to another page after it was opened, so it stays." };
        if (now.pinned) return { deleted: false, reason: "It was pinned, so it stays." };
        const no = deps.refusal();
        if (no) return { deleted: false, reason: no };
        await deps.close(id);
        made.delete(id);
        return { deleted: true };
      } finally {
        discarding.delete(id);
      }
    },
  };
}
