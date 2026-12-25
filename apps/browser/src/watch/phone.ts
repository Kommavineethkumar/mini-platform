// Page updates on the person's paired phone (docs/design/page-updates-phone.md): the Browser's part, what leaves for it. Mini's shell
// asks for this list and publishes it for the phone; what a phone may do with it is the shell's (state/phoneUpdates.ts).
//
// It goes further from the computer than the sidebar does, maybe through a team's portal, so it is less than the Page updates page has:
// one line of what is new, never what the page said before, and the address only of a page anybody may open by it.
import { quietUntil, readPrefs } from "../core/updateSummary";
import { newUpdates, updateOfNews, updateTitle, updateWhat } from "../core/pageUpdates";
import { passageLink } from "../core/copySource";
import { isSignInPage } from "../core/noteText";
import { hostOf } from "../core/url";
import { looksSecret } from "../pagecheck/core/redact";
import { readUpdates, type UpdatesCtx } from "./updates";
import { sourceUrl } from "@mini/sdk";
import { carriesSignIn } from "@mini/types/pageAddress";

/** The person's choice, in the Browser's settings and on Page updates. On unless they turned it off. */
export const PHONE_KEY = "updatesOnPhone";
export const onPhone = (settings: Record<string, unknown> | undefined): boolean => settings?.[PHONE_KEY] !== false;
/** Pages that go to the phone; the rest are a number. */
export const PHONE_UPDATES_MAX = 20;

export interface PhoneUpdate { id: string; title: string; what: string; site: string; at: number; rightAway?: true; /** Left out where the address could let somebody in. */ link?: string }

/**
 * The page's address for a phone, at the words that are new where they are known. Null for a sign-in page and for an address that holds
 * a key or a code: that one opens on the computer only.
 */
export function phoneLink(url: string, quote?: string): string | null {
  const plain = sourceUrl(url);
  if (!plain || isSignInPage(url) || carriesSignIn(url) || looksSecret(plain)) return null;
  return (quote && passageLink(url, quote)) || plain;
}

const APP = "dev.mini.browser";
type Caller = UpdatesCtx & { actor?: { kind?: string; appId?: string }; task?: string };
export const phoneUpdates = {
  /** Only for the person: Mini's own shell asks. Nothing of any page is answered while they have this off. */
  async "browser.watch.phone.v1"(_input: unknown, ctx: Caller): Promise<{ on: boolean; updates: PhoneUpdate[]; more: number; quietUntil: number | null }> {
    const a = ctx.actor;
    if (ctx.task || !(a?.kind === "user" || (a?.kind === "app" && a.appId === APP))) throw Object.assign(new Error("Only Mini itself asks for this, for the person's own phone. Use browser.watch.updates.v1."), { code: "forbidden" });
    const quiet = quietUntil(Date.now(), readPrefs(ctx.settings).quiet);
    if (!onPhone(ctx.settings)) return { on: false, updates: [], more: 0, quietUntil: quiet };
    const news = await readUpdates(ctx), right = new Set(news.filter((n) => n.rightAway).map((n) => n.id)), all = newUpdates(news.map(updateOfNews));
    return {
      on: true, quietUntil: quiet, more: Math.max(0, all.length - PHONE_UPDATES_MAX),
      updates: all.slice(0, PHONE_UPDATES_MAX).map((u) => {
        const link = phoneLink(u.url, u.quote);
        return { id: u.id, title: updateTitle(u), what: updateWhat(u), site: hostOf(u.url).slice(0, 80), at: u.at, ...(right.has(u.id) ? { rightAway: true as const } : {}), ...(link ? { link } : {}) };
      }),
    };
  },
};
