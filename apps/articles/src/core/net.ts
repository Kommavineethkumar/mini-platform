// Asking a site for something, through the host (net.fetch): it makes the request, without cookies, to public addresses only. This
// turns what comes back into text, and what goes wrong into words for a person.
import { decodeText, fromBase64 } from "./bytes";
import { withoutHash } from "./url";

/** The part of a worker's `ctx` these modules use. */
export interface Ctx {
  cap<T = unknown>(capability: string, op: string, args?: unknown): Promise<T>;
  deadlineAt?: number;
  log?(...args: unknown[]): void;
}

export interface Answer { status: number; headers: Record<string, string>; url: string; body?: string; bodyBase64?: string }

/** An error with one of the contract's codes and a sentence for a person. */
export const fail = (code: string, message: string): Error => Object.assign(new Error(message), { code });

/** Why a site gave nothing. `words` is what a person reads. */
export class SiteProblem extends Error {
  readonly words: string;
  readonly unreachable: boolean;
  constructor(words: string, unreachable = false) {
    super(words);
    this.words = words;
    this.unreachable = unreachable;
  }
}

export const DID_NOT_ANSWER = "Didn't answer";
export const NO_POSTS = "The address no longer has posts";
/** Said after a few checks of a page that found no list of posts on it. */
export const PAGE_CHANGED = "Mini no longer finds the posts on this page";

/** One request that ends after `ms`, whatever the site does. The host itself waits up to 30 seconds. */
export async function ask(ctx: Ctx, url: string, headers: Record<string, string>, ms: number): Promise<Answer> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const slow = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new SiteProblem(DID_NOT_ANSWER, true)), ms); });
    const r = await Promise.race([ctx.cap<Answer>("net.fetch", "request", { method: "GET", url: withoutHash(url), headers }), slow]);
    return { ...r, headers: r.headers ?? {}, url: typeof r.url === "string" && r.url ? r.url : url };
  } catch (e) {
    if (e instanceof SiteProblem) throw e;
    const { code, message } = e as { code?: string; message?: string };
    if (code === "forbidden") throw new SiteProblem("This address is not on the public web");
    if (code === "invalid_input") throw new SiteProblem("This is not an address Mini can open");
    if (/larger than/.test(message ?? "")) throw new SiteProblem("What it sent is too large");
    if (code === "timeout" || code === "upstream_error") throw new SiteProblem(DID_NOT_ANSWER, true);
    throw e; // a permission taken away, or a bug: not something about the site
  } finally {
    clearTimeout(timer);
  }
}

/** Why an answer that is not a page is not one, in words, or undefined when it is. */
export function refusal(status: number): string | undefined {
  if (status >= 200 && status < 300) return undefined;
  if (status === 404) return NO_POSTS;
  if (status === 410) return "The site has closed this address";
  if (status === 401 || status === 402 || status === 403 || status === 451) return "The site refused to answer";
  if (status === 429) return "The site asked to be checked less often";
  if (status >= 500) return "The site is not working right now";
  return "The address did not lead anywhere";
}

/** Bytes read of text that is not UTF-8. */
const BYTES_MAX = 6_000_000;

/** The text of an answer. Undefined when its letters are in an alphabet we cannot read. */
export function textOfAnswer(a: Answer): string | undefined {
  if (typeof a.body === "string") return a.body.replace(/^\ufeff/, "");
  if (typeof a.bodyBase64 !== "string") return "";
  return decodeText(fromBase64(a.bodyBase64, BYTES_MAX), a.headers["content-type"]);
}

export const CANNOT_READ_LETTERS = "Articles cannot read the letters this site uses";
