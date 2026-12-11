// Flow SET-39 (Labs, the Browser's own switch `labsFrameRefused`, off by default): when the Browser shows pages in a frame
// (Mini opened in an ordinary web browser by `mini serve`, or the preview mode with no engine), a site that refuses to be
// embedded leaves a blank frame. These rules tell that apart from a page that loaded, from what the frame lets us read.
//
// A page from another site that loaded can't be read at all (reading its address throws), and neither can Chromium's own error
// page for a refused frame, so in Chromium a refusal is not seen here; that is why this is a lab. WebKit and Firefox leave the
// refused frame as an empty same-origin document (about:blank) or their own about: error page, which can be read.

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

/** The site's host, for the note's sentence; the whole address when it has none. */
export function refusedHost(url: string): string {
  try { return new URL(url).host || url; } catch { return url; }
}
