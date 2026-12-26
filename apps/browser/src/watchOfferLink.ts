// Joins the offer to watch a page (watchOffer.ts) to the page watcher (watch/, docs/design/page-watch.md). "Tell me" is the whole setup:
// the line already said what Mini will do. The page's own words for it ("sold out") are waited on until they go, which costs nothing and
// needs no model, and is told right away, since the moment is what was asked for; without such words any change goes in the summary
// (docs/design/page-updates.md). The first look is made at once, so a page that Mini can't check is said there
// and then and not watched for nothing.
import { mini } from "./mini";
import { offerWatches, sayWatch } from "./watchOffer";
import type { WatchAsk } from "./watchOfferNow";

/** The first look opens the page and can take half a minute. */
const FIRST_LOOK_MS = 90_000;
/** What waiting won't help: watching such a page would only end in "Mini can't check it". */
const HOPELESS = new Set(["refused", "sign_in", "not_a_page", "too_large", "empty", "gone", "not_public", "never_kept"]);
const TITLE_MAX = 120;
/** A look that takes longer than this is said, so the press never seems lost. */
const SLOW_MS = 2_000;

interface Shown { id: string; status: string; problem?: { code?: string }; problemSays?: string }
interface Made { watch: Shown; created: boolean; alreadyTrue: boolean }

const remove = (id: string): Promise<boolean> => mini.call("browser.watch.remove.v1", { id }).then(() => true, () => false);
const create = (a: WatchAsk, ask: string): Promise<Made> =>
  mini.call<Made>("browser.watch.create.v1", { url: a.url, tabId: a.tabId, title: Array.from(a.title.trim()).slice(0, TITLE_MAX).join(""), ask, ...(ask ? { tell: "notice" } : {}) }, { timeoutMs: FIRST_LOOK_MS });

export async function watchPage(a: WatchAsk): Promise<void> {
  const slow = setTimeout(() => sayWatch("Mini is taking a first look at this page."), SLOW_MS);
  try {
    let words = a.words, made = await create(a, words ? `when it no longer says "${words}"` : "");
    // Mini opens the page signed in nowhere. When the words aren't there for it, their going says nothing: any change is told then.
    if (words && made.alreadyTrue) {
      await remove(made.watch.id);
      words = undefined;
      made = await create(a, "");
    }
    clearTimeout(slow);
    const { id, problem, problemSays } = made.watch;
    if (problem?.code && HOPELESS.has(problem.code)) {
      await remove(id);
      mini.ui.toastError(`Mini can't watch this page. ${problemSays ?? ""}`.trim());
      return;
    }
    sayWatch(words ? `Mini will tell you when this page no longer says “${words}”.` : "Mini will tell you when something on this page changes.", made.created
      ? { label: "Stop watching", run: () => { void remove(id).then((ok) => { if (ok) sayWatch("Mini stopped watching this page."); else mini.ui.toastError("Mini couldn't stop watching this page. Try again."); }); } } : undefined);
  } catch (e) {
    mini.ui.toastError(e instanceof Error && e.message ? e.message : "Mini couldn't start watching this page. Try again.");
  } finally { clearTimeout(slow); }
}

const hasWatch = async (url: string): Promise<boolean> =>
  (await mini.call<{ watches: Shown[] }>("browser.watch.list.v1", { url })).watches.some((w) => w.status === "on" || w.status === "paused");

export const startWatchOffers = (): (() => void) => offerWatches({ on: () => true, has: hasWatch, start: (a) => { void watchPage(a); } });
