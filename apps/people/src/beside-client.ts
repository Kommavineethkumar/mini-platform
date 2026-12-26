// Asks Keep in touch and Schedule about one person for a lookup by Mini's Agent (core/beside.ts shapes it). It runs in People's
// worker, as the Agent that asked: what those apps keep from an agent stays kept from it here (a private event is a busy time
// and no more), and the reader of private events that the person's own page uses is never asked. It only reads.
import type { WorkerCtx } from "@mini/sdk/worker";
import { callAsk, callTimes, hasNamesake, mayBe, meetingsOf, NO_HOUR, notRead, otherNames, type Part, touchOf, touchUnsure } from "./core/beside";
import { hasOwnName, SEARCH_MOST, whoIs } from "./core/keepintouch";
import { type Answer, canBeFound, eventAsks } from "./core/together";
import { whyOf } from "./core/why";
import type { BesideField, Contact } from "./types";

const SEARCH = "keepintouch.people.search.v1", GET = "keepintouch.person.get.v1", EVENTS = "schedule.events.list.v1", OPEN = "schedule.time.open.v1";

export interface Beside { people: readonly Contact[]; now: number; here: string }

const asking = (ctx: WorkerCtx) => async (action: string, input: object): Promise<Answer> => {
  try { return { ok: true, value: await ctx.invoke(action, input) }; } catch (e) { return { ok: false, why: whyOf(e) }; }
};

async function touch(ctx: WorkerCtx, c: Contact, people: readonly Contact[]): Promise<Part> {
  if (!hasOwnName(c)) return {};
  const ask = asking(ctx), all = await ask(SEARCH, { query: c.name, limit: SEARCH_MOST });
  if (!all.ok) return notRead("keepintouch", all.why);
  const meant = whoIs(c, all.value, hasNamesake(c, people));
  if (meant.at === "found") {
    const page = await ask(GET, { id: meant.who.id, talks: 1 });
    return page.ok ? touchOf(meant.who, (page.value as { person?: unknown } | null)?.person) : notRead("keepintouch", page.why);
  }
  if (meant.at !== "none") return meant.at === "unsure" ? touchUnsure(c, meant) : {};
  const others = await Promise.all(otherNames(c).map((query) => ask(SEARCH, { query, limit: SEARCH_MOST })));
  return touchUnsure(c, meant, mayBe(c, others.flatMap((a) => (a.ok ? [a.value] : []))));
}

/** What the other apps have for one asked field. Never throws: an app that is not there or says no is said in words. */
export async function besideOf(ctx: WorkerCtx, c: Contact, field: BesideField, { people, now, here }: Beside): Promise<Part> {
  const ask = asking(ctx);
  switch (field) {
    case "keepintouch": return touch(ctx, c, people);
    case "meetings": {
      if (!canBeFound(c)) return {};
      // Today and the month after it.
      const [next] = eventAsks(now);
      return meetingsOf(c, next ? [await ask(EVENTS, { ...next })] : [], now);
    }
    case "calltimes": {
      const wanted = callAsk(c.zone, here, now);
      return wanted ? callTimes(c.zone, here, await ask(OPEN, wanted)) : { found: { calltimes: [] }, ask: NO_HOUR };
    }
  }
}
