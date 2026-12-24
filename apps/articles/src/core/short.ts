// The short version, in the worker: one line for one post. The host's `condense` writes it, one post in each call, so nothing in a post can
// reach another post's line; core/lines.ts decides whether it may be shown. A line is kept beside the post until the post changes or goes.
import { countWords } from "./cadence";
import { checkedLine, SENT_MAX, versionOf } from "./lines";
import { fail, type Ctx } from "./net";
import { get, postsOf, set, type StoredPost } from "./store";
import { plainText } from "./text";
import { KEYS, LIMITS, type LineStop, type PostBody, type PostLine } from "./types";

/** What is kept: the line, or that the post's own words serve better, and the version of the post it is for. */
interface KeptLine { of: string; text?: string }

/** How long one line may take. The rest of the page does not wait for it. */
const WAIT = 40_000;
/** At or under this many words the host gives a text back as it is. */
const SHORT_ALREADY = 20;

const shown = (kept: KeptLine | null | undefined, post: StoredPost): Pick<PostLine, "text"> | null =>
  kept && kept.of === versionOf(post) ? (typeof kept.text === "string" ? { text: kept.text } : {}) : null;

/** The lines that are kept for these posts and still fit them. Writes nothing and asks nobody. */
export async function keptLines(ctx: Ctx, items: readonly { siteId: string; id: string }[]): Promise<PostLine[]> {
  const bySite = new Map<string, string[]>();
  for (const { siteId, id } of items) { const ids = bySite.get(siteId); if (ids) ids.push(id); else bySite.set(siteId, [id]); }
  const out: PostLine[] = [];
  for (const [siteId, ids] of bySite) {
    const values = (await ctx.cap<{ values?: Record<string, KeptLine> }>("storage.kv", "getMany", { keys: ids.map((id) => KEYS.line(siteId, id)) }))?.values ?? {};
    if (!Object.keys(values).length) continue;
    const posts = new Map((await postsOf(ctx, siteId)).map((p) => [p.id, p]));
    for (const id of ids) {
      const post = posts.get(id), line = post && shown(values[KEYS.line(siteId, id)], post);
      if (line) out.push({ siteId, id, ...line });
    }
  }
  return out;
}

/** Why no line can be written at the moment, for any post, or undefined when only this one failed. */
export function whyStopped(e: unknown): LineStop | undefined {
  const { code = "", message = "" } = (e ?? {}) as { code?: string; message?: string };
  if (code === "not_found" || /no models? (?:provider|configured)|has no models/i.test(message)) return "none";
  if (["capability_not_granted", "capability_not_declared", "forbidden", "denied_by_rule", "request_denied", "request_expired", "unsupported_role"].includes(code)) return "refused";
  if (code === "rate_limited" || /\b(?:429|402)\b|rate.?limit|quota|too many requests|credit balance/i.test(message)) return "limit";
  if (code === "network_error" || /could not reach|connection/i.test(message)) return "offline";
  return undefined;
}

async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(fail("timeout", "It took too long.")), ms); })]); }
  finally { clearTimeout(timer); }
}

/** One post's line: the kept one, or a new one. No `text` means that the post speaks for itself. */
export async function writeLine(ctx: Ctx, siteId: string, id: string): Promise<{ line: PostLine; stop?: LineStop; failed?: true }> {
  const none = { siteId, id };
  const post = (await postsOf(ctx, siteId)).find((p) => p.id === id);
  if (!post) throw fail("not_found", "This post is no longer kept. You can still find it on its site.");
  // The title of a video says best what it is about, and its description is half advertising.
  if (post.plays) return { line: none };
  const kept = shown(await get<KeptLine>(ctx, KEYS.line(siteId, id)), post);
  if (kept) return { line: { ...none, ...kept } };

  const body = plainText((await get<PostBody>(ctx, KEYS.body(siteId, id)))?.html ?? "") || post.summary;
  if (countWords(body) <= SHORT_ALREADY) return { line: none };
  const source = `${post.title}\n\n${body}`.slice(0, SENT_MAX);
  let answer: { text?: unknown; unchanged?: unknown } | null;
  try { answer = await within(WAIT, ctx.cap<{ text?: unknown; unchanged?: unknown }>("condense", "text", { text: source, level: "line", kind: "article" })); }
  catch (e) {
    ctx.log?.("no line", String((e as Error)?.message ?? e));
    const stop = whyStopped(e);
    return { line: none, ...(stop ? { stop } : { failed: true }) };
  }
  // Unchanged: it did not get shorter, so what came back is the post itself.
  const text = answer?.unchanged === true ? null : checkedLine(answer?.text, source);
  // Kept only while the post's own text is: deletePosts (core/store.ts) lets go of both together. It may have changed or gone meanwhile.
  const now = (await postsOf(ctx, siteId)).slice(0, LIMITS.bodiesPerSite).find((p) => p.id === id);
  if (now && versionOf(now) === versionOf(post)) await set(ctx, KEYS.line(siteId, id), { of: versionOf(post), ...(text ? { text } : {}) } satisfies KeptLine);
  return { line: { ...none, ...(text ? { text } : {}) } };
}
