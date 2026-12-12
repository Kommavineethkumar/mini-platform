// Look again (Labs, browse.html#look-again): a sign-in on the page's own form keeps the site out too. Round sixty put a site on the
// signed-in list (core/lookAgainSignedIn.ts) when the person signs in through Mini's own controls, and named the gap: "a page's own
// sign-in form". Most sign-ins happen there, so pages behind them (an inbox at an ordinary address, a members-only article) were
// still kept on the strength of the address and password-field guess alone.
//
// Without engine work, Mini can still see the sign-in as it happens. While the page in front is looked at, the Browser asks it one
// thing about its password boxes: none, there but empty, or holding text (PASSWORD_STATE_SCRIPT). Never what is typed, only whether
// a box is empty. Round sixty-four: the boxes are looked for inside open shadow roots and nested same-origin frames too, since many
// sign-in forms are drawn by web components and a box there was never seen. A sign-in is the page moving on while a password box held text: the page itself starts a load (a form sent, a
// script that goes on after sign-in), or a box that held text is gone from the page without a load (a page that signs in with a
// script and redraws itself). The person's own Back, Forward, Reload, address bar or closing the tab is never a sign-in, and a box
// emptied again starts over. Pure: the live half is src/lookAgainPageSignIn.ts.
//
// It errs on the side of keeping less: a sign-in that failed still lists the site, and History offers to keep it again.

/** What a page's password boxes hold: 0 none on the page, 1 at least one and all empty, 2 at least one holds text. */
export type PasswordState = 0 | 1 | 2;

/** Most elements looked over for shadow roots and frames in one ask; past it the boxes found so far answer. */
export const PASSWORD_WALK_BUDGET = 60_000;
/** Deepest nesting of shadow roots and frames looked into. */
export const PASSWORD_WALK_DEPTH = 24;

/**
 * The script for `budget` elements: the state of the page's password boxes in the top document, inside open shadow roots (a sign-in
 * form drawn by a web component), in same-origin frames, and in any of these nested in the others. Only a number comes back; what is
 * typed is never read out, only whether a box is empty. Disabled boxes do not count. A closed shadow root or another site's frame
 * cannot be reached from the page and is left out. Nothing is written to the page. Exported for tests.
 */
export function passwordStateScript(budget: number = PASSWORD_WALK_BUDGET): string {
  return `(() => {
  let s = 0;
  let budget = ${Math.max(0, Math.floor(budget))};
  const look = (root, depth) => {
    const list = root.querySelectorAll('input[type="password"]');
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.disabled) continue;
      if (b.value) return 2;
      s = 1;
    }
    if (depth >= ${PASSWORD_WALK_DEPTH}) return s;
    const all = root.querySelectorAll("*");
    for (let i = 0; i < all.length; i++) {
      if (--budget < 0) return s;
      const el = all[i];
      let inner = null;
      if (el.tagName === "IFRAME" || el.tagName === "FRAME") { try { inner = el.contentDocument; } catch (e) { inner = null; } }
      else { try { inner = el.shadowRoot; } catch (e) { inner = null; } }
      if (inner && look(inner, depth + 1) === 2) return 2;
    }
    return s;
  };
  try { return look(document, 0); } catch (e) { return s; }
})()`;
}

/** Asked of the page: the state of its password boxes (passwordStateScript). */
export const PASSWORD_STATE_SCRIPT = passwordStateScript();

/** What the page answered, as untrusted input: a state, or null for anything else. */
export const readPasswordState = (raw: unknown): PasswordState | null => (raw === 0 || raw === 1 || raw === 2 ? raw : null);

/** What Mini watches of one tab's page: the load it belongs to, the host it was on and whether a password box held text. */
export interface PageSignInWatch { load: number; host: string; filled: boolean }

/** What one answer from the page comes to: the watch as it is now, and the host signed in to when the answer shows a sign-in. */
export interface WatchStep { watch: PageSignInWatch | undefined; signedIn: string | null }

/**
 * One answer from a tab's page. `load` is the tab's load the answer came from (a watch from an earlier load starts over), `host`
 * the page's host now. A box holding text arms the watch; an empty box disarms it; no box at all after one held text is a sign-in
 * by a page that redraws itself, and the watch ends.
 */
export function observe(w: PageSignInWatch | undefined, load: number, host: string, state: PasswordState): WatchStep {
  const cur = w && w.load === load ? w : undefined;
  if (state === 2) return { watch: { load, host, filled: true }, signedIn: null };
  if (state === 1) return { watch: { load, host, filled: false }, signedIn: null };
  return { watch: undefined, signedIn: cur?.filled ? cur.host : null };
}

/** Who sent the page on: the page itself (a form, a script, a link) or the person through the Browser's own controls. */
export type LeftBy = "page" | "browser";

/** The tab's page is moving on: the host signed in to when the page itself went on while a password box held text, else null. */
export function leave(w: PageSignInWatch | undefined, by: LeftBy): string | null {
  return by === "page" && w?.filled ? w.host : null;
}
