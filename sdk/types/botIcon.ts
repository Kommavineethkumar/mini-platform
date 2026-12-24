// Which of the icons Mini draws for bots (`botIcons.ts` of `@mini/kit`) goes with a bot nobody chose one for: a template's own, else the
// one that shows what the bot works with, read from its name, its role and its tagline. The Agent sends it with a bot's look, so every
// app draws the same one; the Portal and the Builder, which show bots the Agent has not met, ask here too. Pure.

/** A built-in template or a night-shift colleague, by what its look's seed is made from. */
const BUILT_IN: Readonly<Record<string, string>> = {
  "tpl:morning": "morning", "tpl:triage": "triage", "tpl:watcher": "watcher", "tpl:research": "research", "tpl:reviewer": "reviewer", "tpl:watchdog": "watchdog", "tpl:docs": "docs",
  "tpl:archetype:morning-briefing": "morning", "tpl:archetype:board-inbox-triage": "triage", "tpl:archetype:research-scout": "research", "tpl:archetype:pr-diff-reviewer": "reviewer",
  "tpl:archetype:ci-build-watchdog": "watchdog", "tpl:archetype:release-notes-drafter": "release", "tpl:archetype:incident-responder": "incident", "tpl:archetype:standup-checkin-prep": "standup",
  "nightcrew:wren": "wren", "nightcrew:tally": "tally", "nightcrew:ode": "ode",
};

/** Words that name a job, the telling ones first: a "flight watcher" is about flights before it is about watching. */
const JOBS: readonly (readonly [icon: string, words: RegExp])[] = [
  ["incident", /\b(incidents?|outages?|on-?call|emergenc(y|ies)|pager)\b/],
  ["triage", /\btriages?\b/],
  ["release", /\b(release notes?|releases?|change-?logs?|announcements?|newsletters?|marketing|social media|launch(es)?)\b/],
  ["standup", /\b(stand-?ups?|check-?ins?|meetings?|retros?|agendas?)\b/],
  ["reviewer", /\b(code reviews?|reviewers?|pull requests?|prs?|diffs?)\b/],
  ["travel", /\b(travel|trips?|flights?|hotels?|itinerar(y|ies)|holidays?|vacations?|packing)\b/],
  ["weather", /\b(weather|forecasts?|rain|storms?)\b/],
  ["music", /\b(music|songs?|playlists?|podcasts?|audio|concerts?)\b/],
  ["kitchen", /\b(cook(s|ing)?|recipes?|meals?|dinners?|kitchen|food|restaurants?)\b/],
  ["garden", /\b(garden(s|ing|er)?|plants?|flowers?|trees?)\b/],
  ["health", /\b(health(?! checks?\b)|fitness|workouts?|sleep|habits?|medicines?|wellbeing|running coach)\b/],
  ["learn", /\b(tutors?|teach(es|er)?|lessons?|study|studies|homework|languages?|courses?|school|books?|reading)\b/],
  ["camera", /\b(photos?|pictures?|images?|videos?|designs?|designer|screenshots?)\b/],
  ["shop", /\b(shop(s|ping)?|orders?|stores?|prices?|deals?|groceries|inventory|stock)\b/],
  ["tally", /\b(invoices?|bills?|billing|budgets?|expenses?|money|finances?|accounting|payments?|receipts?|tax(es)?)\b/],
  ["home", /\b(home|house|household|rent|repairs?|chores?|family)\b/],
  ["mail", /\b(e-?mails?|mails?|inbox(es)?|letters?)\b/],
  ["calendar", /\b(calendars?|schedul(e|es|er|ing)|appointments?|bookings?|events?)\b/],
  ["lock", /\b(security|passwords?|privacy|compliance|secrets?|audits?|permissions?)\b/],
  ["watchdog", /\b(ci|builds?|tests?|tester|watchdog|guards?)\b/],
  ["chart", /\b(metrics?|analytics?|analyst|numbers|spreadsheets?|sales|kpis?|reports?|reporting|data|dashboards?|surveys?)\b/],
  ["watcher", /\b(monitor(s|ing)?|watch(es|er|ing)?|uptime|status|health checks?)\b/],
  ["morning", /\b(mornings?|briefings?|briefs?|digests?|daily|news)\b/],
  ["triage", /\b(backlogs?|sort(s|er|ing)?|labels?|tickets?)\b/],
  ["code", /\b(cod(e|er|ing)|developers?|engineers?|programmers?|refactor(s|ing)?|bugs?|repos?|repository|scripts?|terminal)\b/],
  ["web", /\b(websites?|web|pages?|links?|seo|browsers?|browsing)\b/],
  ["chat", /\b(support|customers?|repl(y|ies)|chats?|messages?|community|comments?|feedback|concierge)\b/],
  ["ode", /\b(stor(y|ies)|poems?|poet|blogs?|copy-?writ(er|ing)|essays?|speeches)\b/],
  ["research", /\b(research(es|er)?|scouts?|find(s|er)?|search(es)?|investigat(e|es|or)|compar(e|es|ison))\b/],
  ["docs", /\b(docs?|documents?|documentation|writ(er|es|ing)|editor|edits?|notes?|wiki|summar(y|ies|ise|ize|ises|izes))\b/],
  ["tasks", /\b(to-?dos?|tasks?|errands?|reminders?|reminds?|plans?|planner|planning|projects?|goals?|assistant for)\b/],
];

/** The icon that goes with a bot, by name; undefined when nothing about it names a job (its face is then picked by its seed). */
export function botIconFor(bot: { seed?: string | undefined; title?: string | undefined; role?: string | undefined; tagline?: string | undefined }): string | undefined {
  const built = BUILT_IN[(bot.seed ?? "").replace(/~\d+$/, "")];
  if (built) return built;
  for (const words of [bot.title, bot.role, bot.tagline]) {
    const text = (words ?? "").toLowerCase();
    const job = text && JOBS.find(([, names]) => names.test(text));
    if (job) return job[0];
  }
  return undefined;
}

/** Every name this can answer, for a test that each is an icon the kit draws. */
export const BOT_JOB_ICONS: readonly string[] = [...new Set([...Object.values(BUILT_IN), ...JOBS.map(([icon]) => icon)])];
