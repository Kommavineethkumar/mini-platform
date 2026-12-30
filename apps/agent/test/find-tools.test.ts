import { describe, expect, it } from "vitest";
import { estimateTokens } from "../src/core/compact";
import { activateActions, findAll, findTools, foundWords } from "../src/core/find-tools";
import { actionNamespace, buildTools, initialActiveTools, letGoOfTools } from "../src/core/tools";
import { realActions } from "./harness-eval/cost-eval";

/** What a person or a model would say, and the actions that do it: any one of them is right. */
const ASKED: [string, string[]][] = [
  ["open a web page", ["browser.open.v1", "browser.navigate.v1"]],
  ["read the text of a web page", ["browser.read.v1"]],
  ["search the web", ["browser.search.v1"]],
  ["click a button on a page", ["browser.click.v1"]],
  ["fill in a form on a website", ["browser.fill_form.v1", "browser.fill.v1"]],
  ["take a screenshot", ["browser.screenshot.v1"]],
  ["close tabs", ["browser.tabs.close.v1"]],
  ["find a page I visited last week", ["browser.history.search.v1"]],
  ["bookmark this page", ["browser.bookmark.add.v1"]],
  ["create a note", ["notes.create.v1"]],
  ["find a note about the garden", ["notes.search.v1"]],
  ["add text to the end of a note", ["notes.append.v1"]],
  ["restore an earlier version of a note", ["notes.revisions.restore.v1"]],
  ["add a task to the board", ["teamboard.task.create.v1"]],
  ["comment on a task", ["teamboard.task.comment.v1"]],
  ["what tasks are due", ["teamboard.tasks.list.v1", "teamboard.today.list.v1", "teamboard.personal.work.v1"]],
  ["put an event in the calendar", ["schedule.event.create.v1"]],
  ["plan my day around my meetings", ["schedule.day.plan.v1"]],
  ["save the day plan", ["schedule.day.save.v1"]],
  ["what is on my calendar this week", ["schedule.events.list.v1"]],
  ["list the files in a folder", ["files.list.v1"]],
  ["search for a file by name", ["files.search.v1"]],
  ["read all the documents in a folder", ["files.folder.read.v1"]],
  ["read the PDF and Word files in my Invoices folder", ["files.folder.read.v1"]],
  ["make a table", ["tables.make.v1"]],
  ["put the facts into a new table", ["tables.make.v1"]],
  ["read a file", ["files.read.v1", "editor.read.v1"]],
  ["write a file", ["files.write.v1", "editor.write.v1"]],
  ["move a file to another folder", ["files.move.v1"]],
  ["delete a file", ["files.trash.v1"]],
  ["run a command in the terminal", ["terminal.run.v1", "terminal.task.run.v1", "platform.command.run.v1"]],
  ["see what the terminal printed", ["terminal.output.v1"]],
  ["git status", ["platform.git.status.v1"]],
  ["commit changes with git", ["platform.git.commit.v1"]],
  ["remind me tomorrow", ["platform.reminder.set.v1"]],
  ["send a notification", ["platform.notify.v1"]],
  ["how much did I spend this month", ["spending.month.v1"]],
  ["record an expense", ["spending.add.v1"]],
  ["what is left this month after the bills", ["spending.overview.v1"]],
  ["how much money do I have left", ["spending.overview.v1"]],
  ["who owes what, and what is still to pay", ["spending.overview.v1"]],
  ["total spent across spending, bills and shared costs", ["spending.overview.v1"]],
  ["upcoming bills", ["bills.upcoming.v1"]],
  ["cancel a subscription", ["bills.cancel.v1"]],
  ["who owes whom in a shared group", ["sharedcosts.owed.v1", "sharedcosts.balances.v1"]],
  ["plan meals for the week", ["cookbook.week.fill.v1", "cookbook.week.plan.v1"]],
  ["add milk to the shopping list", ["cookbook.shopping.add.v1"]],
  ["mark a habit as done today", ["habits.tick.v1"]],
  ["start a focus timer", ["focus.session.start.v1"]],
  ["add an item to a packing list", ["trips.packing.add.v1"]],
  ["add a hotel booking to a trip", ["trips.booking.add.v1"]],
  ["find a person's phone number", ["people.list.v1", "keepintouch.people.search.v1", "keepintouch.person.get.v1"]],
  ["add a flashcard", ["flashcards.cards.add.v1"]],
  ["make flashcards from a note", ["flashcards.cards.suggest.v1"]],
  ["turn an article into flashcards", ["flashcards.cards.suggest.v1"]],
  ["find a time to review flashcards", ["flashcards.review.days.v1", "schedule.time.open.v1"]],
  ["run a saved recipe", ["recipes.run.v1"]],
  ["schedule a recipe to run every morning", ["recipes.routine.create.v1", "recipes.note.schedule.v1"]],
  ["search inside a PDF", ["reader.search.v1"]],
  ["read text aloud", ["voice.speak.v1", "voiceisland.say.v1"]],
  ["why is my computer slow", ["sysmon.snapshot.v1", "sysmon.report.v1", "sysmon.check.v1"]],
  ["save a login", ["vault.login.save.v1"]],
  ["when did I last clean the filters", ["chores.last.v1"]],
  ["lend something to a friend", ["belongings.lend.v1"]],
  ["turn on dark mode", ["platform.settings.set.v1"]],
  ["switch Mini to the light theme", ["platform.settings.set.v1"]],
  ["do not disturb for an hour", ["platform.settings.set.v1"]],
  ["make everything more compact", ["platform.settings.set.v1"]],
  ["put off a shared chore", ["chores.team.change.v1"]],
  ["pass my turn on a chore to Ben", ["chores.team.change.v1"]],
  ["add the pizza to our shared group", ["sharedcosts.team.cost.add.v1"]],
  ["Ben paid me back in the shared group", ["sharedcosts.team.payment.add.v1"]],
  ["press ctrl C in the terminal", ["terminal.input.v1"]],
  ["start the dev server and keep it running", ["terminal.task.run.v1"]],
];

/** Written after the ranking was settled, and not used to change it. */
const HELD_OUT: [string, string[]][] = [
  ["scroll down the page", ["browser.scroll.v1"]],
  ["get a video's transcript", ["browser.page.transcript.v1"]],
  ["list open tabs", ["browser.tabs.list.v1"]],
  ["pause the music", ["browser.media.control.v1"]],
  ["tick a to-do in a note", ["notes.todo.set.v1"]],
  ["export my notes", ["notes.export.v1", "notes.export.all.v1"]],
  ["delete a note", ["notes.delete.v1"]],
  ["edit a task's assignee", ["teamboard.task.update.v1"]],
  ["create a folder", ["files.folder.create.v1"]],
  ["which files are taking the most space", ["files.large.v1"]],
  ["rename a file", ["files.rename.v1"]],
  ["show git changes", ["platform.git.diff.v1"]],
  ["next meeting", ["schedule.meetings.next.v1", "schedule.live.upcoming.v1"]],
  ["mark a bill as paid", ["bills.paid.v1"]],
  ["set a monthly spending limit", ["spending.limit.set.v1"]],
  ["set a budget for food", ["spending.limit.set.v1"]],
  ["how are my budgets going", ["spending.budgets.v1"]],
  ["split a restaurant cost with friends", ["sharedcosts.cost.add.v1"]],
  ["what can I cook tonight", ["cookbook.dishes.search.v1", "cookbook.week.get.v1"]],
  ["create a new habit", ["habits.add.v1"]],
  ["pause the focus session", ["focus.session.pause.v1"]],
  ["plan a new trip", ["trips.add.v1", "trips.plan.add.v1"]],
  ["flashcards to review today", ["flashcards.due.v1", "flashcards.review.list.v1"]],
  ["follow a blog", ["articles.site.follow.v1"]],
  ["save an article to read later", ["articles.saved.put.v1", "browser.page.readLater.v1"]],
  ["read the current PDF page", ["reader.text.v1"]],
  ["ask a question about a spreadsheet table", ["tables.ask.v1"]],
  ["free up memory or cache", ["sysmon.cache.clear.v1", "sysmon.cache.open.v1"]],
  ["add a birthday for a contact", ["keepintouch.person.add.v1", "keepintouch.person.update.v1", "people.save.v1"]],
  ["where did I put my drill", ["belongings.search.v1", "belongings.list.v1"]],
  ["post my daily check-in", ["checkin.post.v1"]],
  ["draw a diagram on a board", ["canvas.board.draw.v1"]],
  ["whose birthday is coming up", ["keepintouch.coming.v1"]],
  ["what did I promise Ravi", ["people.lookup.v1", "keepintouch.coming.v1", "keepintouch.person.get.v1"]],
  ["remember that I promised to send the photos", ["keepintouch.promise.add.v1"]],
  ["mark a promise as done", ["keepintouch.promise.update.v1"]],
  ["gift ideas for mum", ["people.lookup.v1", "keepintouch.person.get.v1", "keepintouch.coming.v1", "keepintouch.gift.add.v1"]],
  ["when is a good time to call my sister", ["people.lookup.v1", "schedule.time.open.v1"]],
  ["who have I not talked to in a while", ["keepintouch.coming.v1"]],
];

it("finds the answer that joins Spending, Bills and Shared costs, also when the request takes the last places", () => {
  const found = findAll(realActions(), ["what is left this month after the bills"], undefined, "What do I have left this month?").map((a) => a.id);
  expect(found).toContain("spending.overview.v1");
});

describe("find_tools", () => {
  const all = realActions();
  const offered = [...buildTools(all, { mode: "ask" }).byName.values()];
  const map = buildTools(all, { mode: "ask" });

  it("finds the right tool among every app's, and loads far less than the app's whole list", () => {
    const missed: string[] = [];
    let first = 0;
    let loaded = 0;
    let whole = 0;
    for (const [query, right] of ASKED) {
      const got = findTools(offered, query).map((a) => a.id);
      if (!got.some((id) => right.includes(id))) missed.push(`${query} -> ${got.join(", ")}`);
      if (right.includes(got[0] ?? "")) first++;
      const size = (ids: (id: string) => boolean) => estimateTokens([], "", map.specs.filter((s) => ids(map.byName.get(s.name)?.id ?? "")));
      loaded += size((id) => got.includes(id));
      whole += size((id) => id.split(".")[0] === right[0]?.split(".")[0]);
    }
    const held = HELD_OUT.filter(([q, right]) => !findTools(offered, q).some((a) => right.includes(a.id)));
    if (process.env.EVAL_REPORT) console.log(`held out: ${HELD_OUT.length - held.length}/${HELD_OUT.length}; missed: ${held.map(([q]) => q).join("; ")}`);
    expect(held.length).toBeLessThanOrEqual(6);
    if (process.env.EVAL_REPORT) console.log(`found ${ASKED.length - missed.length}/${ASKED.length}, first ${first}, tokens loaded per search ${Math.round(loaded / ASKED.length)} against ${Math.round(whole / ASKED.length)} for the app\n${missed.join("\n")}`);
    expect(missed.length).toBeLessThanOrEqual(3);
    expect(loaded).toBeLessThan(whole / 3);
  });

  it("puts an app's own action ahead of the ones that feed its widget and the launcher, unless those are asked for", () => {
    expect(findTools(offered, "list the terminal sessions").map((a) => a.id)).toContain("terminal.sessions.v1");
    expect(findTools(offered, "list the terminal sessions")[0]?.id).not.toMatch(/widget|launcher/);
    expect(findTools(offered, "terminal sessions widget").map((a) => a.id)).toContain("terminal.widget.sessions.v1");
  });

  it("offers what answers an agent ahead of what refuses one, also with only a few apps installed", () => {
    const few = offered.filter((a) => /^(?:cookbook|schedule)\./.test(a.id)), ids = (query: string) => findTools(few, query).map((a) => a.id);
    expect(ids("what is on my calendar")).toContain("schedule.events.list.v1");
    expect(ids("what is on my calendar").filter((id) => /with\.person|\.day\.v1|from\.list/.test(id))).toEqual([]);
    expect(ids("read my events for the coming days")).toContain("schedule.events.list.v1");
    expect(ids("plan dinners for the week")).toContain("cookbook.week.fill.v1");
    expect(ids("I am allergic to peanuts, leave them out")).toContain("cookbook.avoid.change.v1");
  });

  it("keeps what takes a change back out of the way until that is asked for, and brings one tool for its name", () => {
    const top = (q: string) => findTools(offered, q).map((a) => a.id);
    expect(top("add a line to a note").filter((id) => /\.(undo|restore)\./.test(id))).toEqual([]);
    expect(top("undo what was added to a note")).toContain("notes.append.undo.v1");
    expect(top("restore a deleted note").some((id) => /^notes\..*restore/.test(id))).toBe(true);
    expect(top("notes.append.v1")).toEqual(["notes.append.v1"]);
    expect(top("notes__append__v1")).toEqual(["notes.append.v1"]);
  });
  it("loads only what it found, and says what the model has already", () => {
    const allTools = buildTools(all, { mode: "ask" });
    const { tools, activeActionIds } = initialActiveTools(offered, allTools, [], true);
    const found = findTools(offered, "create a note", 2);
    const loaded = activateActions(found, allTools, tools, activeActionIds);
    expect(loaded).toContain("notes__create__v1");
    expect(tools.specs.filter((s) => s.name.startsWith("notes__")).length).toBe(found.filter((a) => actionNamespace(a) === "notes").length);
    expect(activateActions(found, allTools, tools, activeActionIds)).toEqual([]);
    expect(foundWords(found, [], allTools)).toContain("You already have notes__create__v1");
  });

  it("lets go of what only a summarized part of the chat had loaded, as the next message would", () => {
    const every = buildTools(all, { mode: "ask" }), name = (id: string) => every.nameOf.get(id) ?? "", ACTS = ["bills.add.v1", "spending.add.v1"], [bills, spending] = ACTS;
    const history = ACTS.map((id) => ({ role: "user" as const, content: [{ type: "tool_result" as const, toolUseId: id, content: "ok", tools: [name(id)] }] }));
    const { tools, activeActionIds } = initialActiveTools(offered, every, history, true), before = tools.specs.length, spaces = new Set(["bills"]);
    expect(letGoOfTools(offered, every, tools, activeActionIds, spaces, history)).toBe(false);
    expect(letGoOfTools(offered, every, tools, activeActionIds, spaces, history.slice(1))).toBe(true);
    expect([tools.specs.length, tools.byName.has(name(bills ?? "")), tools.byName.has(name(spending ?? "")), activeActionIds.has(bills ?? ""), spaces.size]).toEqual([before - 1, false, true, false, 0]);
    expect(tools).toEqual(initialActiveTools(offered, every, history.slice(1), true).tools);
  });
  it("finds nothing for words that match nothing, and says what to try", () => {
    expect(findTools(offered, "the of and")).toEqual([]);
    expect(foundWords([], [], map)).toMatch(/other words.*activate_tools/);
  });

  it("finds Builder actions for add-ons, custom Agent setups, colour themes, inspection, and renaming", () => {
    const ids = (q: string) => findTools(offered, q).map((a) => a.id);
    expect(ids("create an add-on plugin for the command bar")).toContain("builder.addon.create.v1");
    expect(ids("create a custom Agent setup workflow with Canvas stages")).toContain("builder.setup.create.v1");
    expect(ids("create a custom colour theme pack for Mini")).toContain("builder.theme.create.v1");
    expect(ids("inspect a Builder project")).toContain("builder.app.get.v1");
    expect(ids("rename a Builder project")).toContain("builder.app.rename.v1");
    expect(ids("list what Builder can make")).toContain("builder.capabilities.list.v1");
    expect(ids("Builder capabilities and presets")).toContain("builder.capabilities.list.v1");
  });

  it("gives its last places to what the person's own words find, and loads no more tools for it", () => {
    const ids = (queries: string[], request?: string) => findAll(offered, queries, undefined, request).map((a) => a.id);
    const queries = ["list notes", "search files"], before = ids(queries), after = ids(queries, "Take a screenshot of the web page for me");
    expect(before).not.toContain("browser.screenshot.v1");
    expect(after).toContain("browser.screenshot.v1");
    expect(after).toHaveLength(before.length);
    // The first choice of every search stays.
    expect(after.slice(0, queries.length)).toEqual(before.slice(0, queries.length));
  });

  it("leaves a search alone when it names one tool, or the person said nothing to look for", () => {
    const ids = (queries: string[], request?: string) => findAll(offered, queries, undefined, request).map((a) => a.id);
    expect(ids(["notes.create.v1"], "Take a screenshot of the web page for me")).toEqual(["notes.create.v1"]);
    expect(ids(["list notes"], "Yes, go on")).toEqual(ids(["list notes"]));
    expect(ids(["zzqx"], "Take a screenshot of the web page for me")).toEqual([]);
  });
});
