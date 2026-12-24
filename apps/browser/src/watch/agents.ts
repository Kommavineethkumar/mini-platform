// The page watcher's actions when an agent calls them. The person, the Browser and other apps get the watcher's own answers; an agent
// gets the same watches under stricter rules (core/agents.ts): it changes one only when the person asked for that in their chat, the
// card shows Mini's own sentence for what will happen, and what pages said comes back marked as untrusted.
import { agentAsk, agentTitle, agentUrl, asData, foundView, GO_ON_NOTE, listForAgent, notAsked, noteOf, PAUSE_NOTE, personAsked, pickWatch, sameNote, tzOf, watchNames, watchView, type Caller, type Found, type ListAsk } from "./core/agents";
import { atOf, everyOf } from "./core/cadence";
import { lasting } from "./core/health";
import { hostName, watchUrl } from "./core/page";
import { goesOn, ruleOf } from "./core/rule";
import { problemWords } from "./core/trouble";
import { DAYS_MAX, DEFAULT_DAYS, type Watch } from "./core/types";
import { readEvents, readWatches } from "./store";
import { ownerOf, watchActions, type Ctx, type WatchInput } from "./worker";

type AgentInput = WatchInput & { id?: unknown; name?: unknown; note?: unknown; paused?: unknown; unattended?: unknown; tzOffsetMinutes?: unknown };
type AgentCtx = Ctx & Caller;

const fail = (code: string, message: string, detail?: Record<string, unknown>) => Object.assign(new Error(message), { code, ...(detail ? { detail } : {}) });
const invalid = (message: string) => fail("invalid_input", message);
/** The watches an agent may know of. A snoozed tab's own (`off`) is in no list. */
const known = async (ctx: Ctx): Promise<Watch[]> => (await readWatches(ctx)).filter((w) => w.tell !== "off");
const byAgent = (ctx: Ctx): boolean => ownerOf(ctx).kind === "agent";

/** The parts of the sentence on the card, from what was asked for or, for a change, from the watch as it is. */
function wanted(input: AgentInput, was?: Watch): { w: Pick<Watch, "rule" | "ask" | "every" | "at" | "once" | "tell" | "part">; days?: number } {
  const ask = input.ask === undefined && was ? was.ask : agentAsk(input.ask), rule = ruleOf(ask);
  const every = input.every === undefined ? was?.every ?? 60 : everyOf(input.every);
  if (every === null) throw invalid('every must be "hour", "day", "week", "month", or a time such as "30m" or "6h", from 15 minutes to 31 days.');
  const at = input.at === undefined || input.at === null ? was?.at : atOf(input.at);
  if (at === null) throw invalid('at must be a time of day such as "08:00".');
  if (input.days !== undefined && (typeof input.days !== "number" || !Number.isInteger(input.days) || input.days < 1 || input.days > DAYS_MAX)) throw invalid(`days must be a whole number from 1 to ${DAYS_MAX}.`);
  if (input.once !== undefined && typeof input.once !== "boolean") throw invalid("once must be true or false.");
  const once = input.once ?? (was && was.rule.kind === rule.kind ? was.once : !goesOn(rule));
  if (input.tell !== undefined && input.tell !== "notice" && input.tell !== "summary") throw invalid('tell must be "notice" (right away) or "summary" (in the person\'s one summary a day).');
  // One moment the person waits for, such as tickets opening, is worth an interruption; a page that changes now and then is not.
  const tell = input.tell ?? was?.tell ?? (once ? "notice" : "summary");
  return { w: { rule, ask, every, once, tell, ...(was?.part ? { part: was.part } : {}), ...(at && every >= 1440 ? { at } : {}) }, days: input.days ?? (was ? undefined : DEFAULT_DAYS) };
}

/** The person hears of it in Mini too, by the site alone. */
const tell = async (ctx: Ctx, text: string) => { try { await ctx.cap("notify", "toast", { text }); } catch { /* it stands; the list shows it */ } };
const asked = (ctx: AgentCtx, input: unknown) => { if (!personAsked(ctx, input)) throw notAsked(); };
/** Refused rather than dropped, so nobody believes it was heeded. */
const notForAgents = (input: AgentInput, keys: readonly (keyof AgentInput)[]) => {
  const key = keys.find((k) => input[k] !== undefined);
  if (key) throw invalid(`An agent cannot set ${key}. Leave it out.`);
};

const agentActions = {
  /** What the person will be asked to say yes to. With the id of a watch: for that change to it. */
  async "browser.watch.plan.v1"(input: AgentInput | undefined, ctx: AgentCtx) {
    const was = input?.id === undefined || !personAsked(ctx, { unattended: false }) ? undefined : (await known(ctx)).find((x) => x.id === input.id);
    if (input?.id !== undefined && !was) throw fail("not_found", "There is no page watch with that id. List them again.");
    const { w, days } = wanted(input ?? {}, was);
    const plan = await watchActions["browser.watch.plan.v1"]({ ask: w.ask }, ctx);
    return { means: plan.means, needsModel: plan.needsModel, modelReady: plan.modelReady, note: noteOf(w, days) };
  },

  async "browser.watch.create.v1"(input: AgentInput | undefined, ctx: AgentCtx) {
    asked(ctx, input);
    const i = input ?? {};
    // A watch that runs something, or goes by a part or a number somebody pointed at is not on the card. A size can stand in `ask`.
    notForAgents(i, ["call", "ref", "check", "shop", "part", "answer"]);
    agentUrl(i.url);
    const title = agentTitle(i.title), { w, days } = wanted(i);
    sameNote(i.note, noteOf(w, days));
    const url = watchUrl(i.url), before = await known(ctx);
    const twin = before.find((x) => x.url === url && !x.part && x.ask.toLowerCase() === w.ask.toLowerCase() && (x.status === "on" || x.status === "paused"));
    if (twin) return { created: false, id: twin.id, name: watchNames(before).get(twin.id), summary: "Already watched", hint: twin.status === "paused" ? "This page is watched for that already, but the watch is paused. Offer to start it again." : "This page is watched for that already. Nothing was added." };
    // Whether the person's AI service reads the page is in the note they said yes to.
    const made = await watchActions["browser.watch.create.v1"]({ url: i.url, private: i.private, tabId: i.tabId, title, ask: w.ask, every: w.every, once: w.once, tell: w.tell, days, ...(w.at ? { at: w.at } : {}), allowModel: w.rule.kind === "meaning" }, ctx)
      // The Agent sends the run's own tab along (guard.ts `scope`), so a page it opened in an Incognito tab is refused here too.
      .catch((e: { code?: string; detail?: { reason?: string } }) => { throw e.detail?.reason === "private" ? fail("forbidden", "Pages in private tabs are never watched. If the page is not private, open it again with browser.navigate.v1 and try once more; the tab it was in is gone.", { reason: "private" }) : e; });
    const site = hostName(made.watch.url), problem = made.watch.problem?.code;
    if (made.created && problem && problem !== "no_model" && (lasting(problem) || problem === "no_price" || problem === "no_stock" || problem === "no_posts")) {
      await watchActions["browser.watch.remove.v1"]({ id: made.watch.id }, ctx);
      return { created: false, site, problem: problemWords(problem), summary: "Not set up", hint: "Mini cannot watch this page, so nothing was set up. Tell the person why, and ask whether another page would do." };
    }
    if (made.created) await tell(ctx, `The agent set up a page watch on ${site}.`);
    const seen: string[] = [], tz = tzOf(i.tzOffsetMinutes), name = watchNames(await known(ctx)).get(made.watch.id) ?? title;
    const first: Found | undefined = made.check && foundView(made.check, tz, seen);
    return asData({
      created: made.created, summary: `Watching ${site}`, watch: watchView(made.watch, name, tz, seen), ...(first ? { first } : {}), alreadyTrue: made.alreadyTrue,
      ...(made.alreadyTrue ? { hint: "It is so already: tell the person now. The watch tells them only when it stops being so and happens again, so ask whether to keep it." } : problem ? { hint: "The first look did not work. Mini will try again; tell the person." } : {}),
    }, seen, ["watch", "first"]);
  },

  async "browser.watch.edit.v1"(input: AgentInput | undefined, ctx: AgentCtx) {
    asked(ctx, input);
    const i = input ?? {};
    notForAgents(i, ["url", "title", "allowModel", "private", "tabId", "shop", "part", "answer"]);
    if (![i.ask, i.every, i.at, i.once, i.days, i.tell].some((v) => v !== undefined)) throw invalid("Say what to change: ask, every, at, once, days or tell. For another page, set up a new watch.");
    const { watch, name } = pickWatch(await known(ctx), i);
    // It brings an answer and waits for nothing: the sentence the person would say yes to is not the agent's to write.
    if (watch.rule.kind === "answer") throw fail("forbidden", "The person set this up on the Answers page. Only they change it there.");
    const { w, days } = wanted(i, watch);
    sameNote(i.note, noteOf(w, days));
    // Only how the person hears of it: the watcher keeps where it stands, so nothing else is sent.
    const same = [i.ask, i.every, i.at, i.once, i.days].every((v) => v === undefined);
    const { watch: now } = await watchActions["browser.watch.edit.v1"](same ? { id: watch.id, tell: w.tell } : { id: watch.id, ask: w.ask, every: w.every, once: w.once, tell: w.tell, ...(w.at ? { at: w.at } : {}), ...(days ? { days } : {}), ...(w.ask !== watch.ask ? { allowModel: w.rule.kind === "meaning" } : {}) }, ctx);
    await tell(ctx, `The agent changed the page watch on ${hostName(watch.url)}.`);
    return { name, summary: "Changed a page watch", when: now.when, means: now.means };
  },

  async "browser.watch.pause.v1"(input: AgentInput | undefined, ctx: AgentCtx) {
    asked(ctx, input);
    const paused = input?.paused ?? true;
    if (typeof paused !== "boolean") throw invalid("paused must be true or false.");
    const { watch, name } = pickWatch(await known(ctx), input);
    sameNote(input?.note, paused ? PAUSE_NOTE : GO_ON_NOTE);
    await watchActions["browser.watch.pause.v1"]({ id: watch.id, paused }, ctx);
    await tell(ctx, `The agent ${paused ? "paused" : "started"} the page watch on ${hostName(watch.url)}.`);
    return { name, paused, summary: paused ? "Paused a page watch" : "Started a page watch again" };
  },

  async "browser.watch.remove.v1"(input: AgentInput | undefined, ctx: AgentCtx) {
    asked(ctx, input);
    const { watch, name } = pickWatch(await known(ctx), input);
    const { removed } = await watchActions["browser.watch.remove.v1"]({ id: watch.id }, ctx);
    if (removed) await tell(ctx, `The agent stopped the page watch on ${hostName(watch.url)}.`);
    return { name, removed, summary: removed ? "Stopped a page watch" : "It was stopped already" };
  },

  async "browser.watch.list.v1"(input: (ListAsk & AgentInput) | undefined, ctx: AgentCtx) {
    const [watches, events] = await Promise.all([known(ctx), readEvents(ctx)]);
    return listForAgent(watches, events, input, Date.now());
  },

  async "browser.watch.check.v1"(input: AgentInput | undefined, ctx: AgentCtx) {
    const { watch, name } = pickWatch(await known(ctx), input), r = await watchActions["browser.watch.check.v1"]({ id: watch.id }, ctx);
    const seen: string[] = [], tz = tzOf(input?.tzOffsetMinutes);
    return asData({ summary: "Looked at a watched page", watch: watchView(r.watch, name, tz, seen), found: foundView(r.check, tz, seen) }, seen, ["watch", "found"]);
  },

  async "browser.watch.results.v1"(input: (AgentInput & { limit?: unknown }) | undefined, ctx: AgentCtx) {
    const r = await watchActions["browser.watch.results.v1"](input, ctx), names = watchNames(await known(ctx));
    const seen: string[] = [], tz = tzOf(input?.tzOffsetMinutes);
    return asData({ watch: watchView(r.watch, names.get(r.watch.id) ?? hostName(r.watch.url), tz, seen), checks: r.checks.map((c) => foundView(c, tz, seen)) }, seen, ["watch", "checks"]);
  },

  async "browser.watch.events.v1"(input: (AgentInput & { after?: unknown; limit?: unknown; kind?: unknown }) | undefined, ctx: AgentCtx) {
    const r = await watchActions["browser.watch.events.v1"](input, ctx), names = watchNames(await known(ctx));
    const seen: string[] = [], tz = tzOf(input?.tzOffsetMinutes);
    return asData({ events: r.events.map((e) => ({ id: e.watch.id, name: names.get(e.watch.id) ?? hostName(e.watch.url), ...foundView(e, tz, seen) })), next: r.next, more: r.more }, seen, ["events"]);
  },

  /** For the person's form. An agent reads the page like any other, where what it says comes marked and its card names the page. */
  async "browser.watch.try.v1"(): Promise<never> {
    throw fail("forbidden", "Only the person's own form tries a page watch. Read the page with browser.read.v1, and use browser.watch.plan.v1 for the sentence.");
  },

  /** What the person has not looked at yet. */
  async "browser.watch.updates.v1"(input: AgentInput | undefined, ctx: AgentCtx) {
    const { updates } = await watchActions["browser.watch.updates.v1"](input, ctx), names = watchNames(await known(ctx));
    const seen: string[] = [], tz = tzOf(input?.tzOffsetMinutes);
    return asData({ updates: updates.map((u) => ({ id: u.id, name: names.get(u.id) ?? hostName(u.url), times: u.times, ...foundView(u, tz, seen) })) }, seen, ["updates"]);
  },
};

type Acts = typeof watchActions;
type Strict = keyof typeof agentActions;
/** The watcher's actions as the worker registers them. */
export const watchActionsForAll: Acts = {
  ...watchActions,
  ...(Object.fromEntries((Object.keys(agentActions) as Strict[]).map((id) => [id, (input: never, ctx: AgentCtx) => (byAgent(ctx) ? agentActions[id](input, ctx) : watchActions[id](input, ctx))])) as unknown as Pick<Acts, Strict>),
};
