// Fetching one page or one picture for the view, which turns the page into blocks and redraws the picture.
import { base64Size, fromBase64, pictureType } from "./bytes";
import { ask, CANNOT_READ_LETTERS, DID_NOT_ANSWER, fail, refusal, SiteProblem, textOfAnswer, type Answer, type Ctx } from "./net";
import { absolute, typedAddress } from "./url";

export const PAGE_MAX = 1_500_000;
export const PICTURE_BYTES_MAX = 5 * 1024 * 1024;

async function askOnce(ctx: Ctx, url: string, accept: string): Promise<Answer> {
  try {
    return await ask(ctx, url, { accept }, 25_000);
  } catch (e) {
    if (e instanceof SiteProblem) throw fail("upstream_error", e.words === DID_NOT_ANSWER ? "The site did not answer. Try again later." : `${e.words}.`);
    throw e;
  }
}

const kindOf = (a: Answer): string => (a.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";

export async function fetchPage(ctx: Ctx, typed: string): Promise<{ url: string; html: string; cut?: true }> {
  const address = typedAddress(typed);
  if (!address) throw fail("invalid_input", "This does not look like a web address. Try one like example.com.");
  const a = await askOnce(ctx, address.url, "text/html, application/xhtml+xml;q=0.9, text/plain;q=0.5");
  if (a.status === 404 || a.status === 410) throw fail("not_found", "There is no page at this address.");
  if (refusal(a.status)) throw fail("upstream_error", a.status >= 500 ? "The site is not working right now. Try again later." : "The site did not let Mini read this page. You can still open it in the Browser.");
  const kind = kindOf(a), text = kind && !/^(?:text\/(?:html|plain)|application\/(?:xhtml\+xml|xml)|text\/xml)$/.test(kind) ? undefined : textOfAnswer(a);
  if (text === undefined && kind && !kind.startsWith("text/") && !kind.includes("html")) throw fail("invalid_input", "This address is a file, not a page to read.");
  if (text === undefined) throw fail("upstream_error", `${CANNOT_READ_LETTERS}.`);
  if (!text.trim()) throw fail("upstream_error", "The page is empty.");
  // Plain text becomes a page of it, so the view reads one kind of thing.
  const html = kind === "text/plain" ? `<pre>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>` : text;
  return { url: a.url, html: html.slice(0, PAGE_MAX), ...(html.length > PAGE_MAX ? { cut: true } : {}) };
}

export async function fetchPicture(ctx: Ctx, url: string): Promise<{ src: string }> {
  const address = absolute(url);
  if (!address) throw fail("invalid_input", "This is not the address of a picture.");
  const a = await askOnce(ctx, address, "image/avif, image/webp, image/png, image/jpeg, image/gif");
  if (refusal(a.status)) throw fail("not_found", "The picture could not be fetched.");
  // Its first bytes say what it is. A name or a type may be wrong, and an SVG is refused: it is a document that can hold a script.
  const type = a.bodyBase64 ? pictureType(fromBase64(a.bodyBase64.slice(0, 32))) : undefined;
  if (!type || !a.bodyBase64) throw fail("invalid_input", "This address is not a picture that can be shown here.");
  if (base64Size(a.bodyBase64) > PICTURE_BYTES_MAX) throw fail("invalid_input", "The picture is too large to keep.");
  return { src: `data:${type};base64,${a.bodyBase64}` };
}
