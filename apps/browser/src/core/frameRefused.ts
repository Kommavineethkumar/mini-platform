// Flow SET-39: when the Browser shows pages in a frame (Mini opened in an ordinary web browser by `mini serve`, or the preview mode
// with no engine), a site that refuses to be shown inside another page leaves a blank frame. These rules tell that apart from a page
// that loaded. The refusal is the site's own choice and stays: nothing here makes such a page show.
//
// Two ways to know, both without the page itself. `frameRefused`: from what the frame lets us read, which is nothing in Mini's own
// panes (their origin is opaque) and in Chromium. `refusesFraming`: from the two headers in which a site says it, read as a browser
// reads them (HTML "The X-Frame-Options header", CSP3 "frame-ancestors navigation response check").

/** True for an address the frame was asked to show from the web. */
const isWebSrc = (src: string) => /^https?:\/\//i.test(src);

/**
 * Whether a frame that just loaded was refused by the site.
 * `src` is the address the frame was asked for; `href` is the address read from inside the frame, or null when the frame can't
 * be read (another site's page that loaded, or a browser that hides its error page).
 */
export function frameRefused(src: string, href: string | null): boolean {
  if (!isWebSrc(src) || href == null) return false;
  const h = href.trim().toLowerCase();
  if (h === "about:blank" || h === "about:srcdoc" || h === "") return true;
  return /^(about:(neterror|blocked|certerror)|chrome-error:)/.test(h);
}

/** The sources of each `frame-ancestors` in a Content-Security-Policy header. Several policies are joined with commas, and each one counts. */
function frameAncestors(csp: string): string[][] {
  const out: string[][] = [];
  for (const policy of csp.split(",")) {
    const words = policy.split(";").map((d) => d.trim().toLowerCase().split(/\s+/)).find(([name]) => name === "frame-ancestors");
    if (words) out.push(words.slice(1));
  }
  return out;
}

/**
 * Whether a site's answer keeps its page out of the Browser's frame. The Browser's own pane is one of the pages around that frame and
 * its origin is opaque: it is never "the same site", and no address a site lists is ever it. So anything short of "everyone" refuses.
 * `frame-ancestors *` is everyone with an address, which that pane does not have either: Chromium refuses there too (tried, see
 * tools/e2e/browser-frame-refused.e2e.mjs), and for other browsers it is not known, so null. `chromium`: Mini is shown in one.
 * `status`: an answer that is not the page (a sign-in, a check for people, too many requests, an error at the site) says nothing
 * about what the person's own browser got: null, and never taken for a refusal.
 */
export function refusesFraming(status: number, headers: Readonly<Record<string, string>>, chromium: boolean): boolean | null {
  if (!(status >= 200 && status < 300) && status !== 404 && status !== 410) return null;
  const ancestors = frameAncestors(headers["content-security-policy"] ?? "");
  // With frame-ancestors a browser does not look at X-Frame-Options any more.
  if (ancestors.length) return chromium || ancestors.some((sources) => !sources.includes("*")) || null;
  const said = new Set((headers["x-frame-options"] ?? "").split(",").map((v) => v.trim().toLowerCase()).filter(Boolean));
  if (said.has("deny") || said.has("sameorigin")) return true;
  // Not a value of its own, so alone it does nothing; beside another one the two disagree, and browsers then refuse.
  return said.has("allowall") && said.size > 1;
}

/** The site's host, for the note's sentence; the whole address when it has none. */
export function refusedHost(url: string): string {
  try { return new URL(url).host || url; } catch { return url; }
}
