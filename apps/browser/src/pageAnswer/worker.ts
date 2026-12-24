// "Get one thing from a page", once and now: the Browser's worker reads the page, out of sight or as the open tab shows it, and answers
// with what the person asked for. The loading, its limits and what may be read are the page watcher's (watch/); an answer on a schedule
// is a watch with the rule `answer`. Nothing of the page is kept but the answer. docs/design/page-answers.md.
import { problemWords } from "../watch/core/trouble";
import { clean, readAnswer } from "../watch/core/page";
import { ASK_MAX, type ProblemCode, type Reading } from "../watch/core/types";
import { loadPage } from "../watch/load";
import { blockedFor, ownerOf, pageToWatch, readerOf, withinLimits, type Ctx } from "../watch/worker";
import { ROUNDS } from "./core/ask";
import { enoughFor, readFor, whole } from "./read";

const fail = (code: string, message: string, detail?: Record<string, unknown>) => Object.assign(new Error(message), { code, ...(detail ? { detail } : {}) });
/** How long an ask waits for another background page to close: longer than one may take. */
const TURN_MS = 45_000, LOOK_MS = 1_000;
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export interface AnswerInput { url?: unknown; ask?: unknown; allowModel?: unknown; private?: unknown; tabId?: unknown; page?: unknown }

async function outOfSight(ctx: Ctx, url: string, ask: string): Promise<Reading> {
  const blocked = blockedFor(ctx, ownerOf(ctx)), refused = () => fail("upstream_error", problemWords("blocked"), { problem: "blocked" satisfies ProblemCode });
  if (blocked(url)) throw refused();
  const until = Date.now() + TURN_MS;
  for (;;) {
    const got = await withinLimits(ctx, "answer", { byPerson: true }, async (allowed) => { const page = await loadPage(ctx, url, { allowed, waiting: true, drawn: (r) => blocked(r.url) || enoughFor(ask)(r) }); return { out: page, bytes: page.bytes }; });
    if (!("held" in got)) {
      if (!got.out.ok) throw fail("upstream_error", problemWords(got.out.problem), { problem: got.out.problem });
      // Asked again of the address it ended up at, as the watcher does.
      if (blocked(got.out.reading.url)) throw refused();
      return got.out.reading;
    }
    if (Date.now() > until || got.held - Date.now() > TURN_MS) throw fail("conflict", "Mini is busy with other pages. Try again in a moment.", { reason: "held", retryAt: got.held });
    await wait(LOOK_MS);
  }
}

export const answerActions = {
  async "browser.page.answer.v1"(input: AnswerInput | undefined, ctx: Ctx) {
    // The person's own ask, from the Browser. An agent has its own ways to read a page, and asks first.
    if (ownerOf(ctx).kind !== "person") throw fail("forbidden", "Only you can ask this, from the Browser.");
    const ask = typeof input?.ask === "string" ? clean(input.ask) : "";
    if (!ask || ask.length > ASK_MAX) throw fail("invalid_input", `ask must say what you want from the page, in at most ${ASK_MAX} characters.`);
    const url = await pageToWatch(ctx, input ?? {});
    // What the open tab shows, read by the Browser's view on the person's press: signed in or not, it is what they see.
    const shown = input?.page === undefined ? null : readAnswer(input.page);
    if (input?.page !== undefined && !shown?.lines.length && !shown?.extra.length) throw fail("upstream_error", problemWords("empty"), { problem: "empty" satisfies ProblemCode });
    const page = whole(shown ?? await outOfSight(ctx, url, ask));
    const got = await readFor(ask, page, readerOf(ctx, input?.allowModel === true, ROUNDS));
    // Not an error: the page was read, and the person has something to say yes to.
    if ("problem" in got && got.problem === "no_model") return { needs: "model" as const };
    if ("problem" in got) throw fail("upstream_error", problemWords("model_failed"), { problem: "model_failed" });
    return { answer: got.answer, page: { url, title: page.title }, visitor: !shown };
  },
};
