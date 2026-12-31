// Actions the apps offer that no agent can use: the app refuses an agent (or answers it nothing), or only the app's own timer,
// the launcher or another app has a use for them. The model never sees them, so they cost no tokens and are not picked by
// mistake (tools.ts `filterActions`). The app's own check stays what protects them; this only saves a wasted call.
//
// An id goes in here ONLY when its handler was read and says no to `actor.kind === "agent"` and to a call with a `task`, or
// only the app itself can run it. When unsure, leave it out. A `.widget.` action can be read, so those stay offered.
// Pure: no SDK, no DOM.
import { AGENT_SETUP_SUFFIX } from "@mini/types/agentSetup";

/** The rows an app gives Mini's launcher. Mini's own `platform.launcher.*` are for asking it to do things, so they stay. */
const LAUNCHER = /^(?!platform\.)[^.]+\.launcher\./;

/**
 * The dates of an app the team made in Builder. Every one of them answers through `mayReadDates` (sdk/js/src/dates.ts), which
 * refuses an agent, and their names are not known here. Mini's own are named below, where a test holds them to the manifests.
 */
const DATES_SUFFIX = ".dates.list.v1";

export const NOT_FOR_AGENTS: ReadonlySet<string> = new Set([
  // The person alone, or People itself (apps/people/src/access.ts). people.lookup.v1 is the one an agent has.
  "people.add.v1", "people.agent.set.v1", "people.agent.v1", "people.changes.v1", "people.connect.card.v1",
  "people.connect.v1", "people.disconnect.v1", "people.import.v1", "people.links.v1", "people.list.v1", "people.me.set.v1",
  "people.me.v1", "people.merge.v1", "people.notsame.list.v1", "people.notsame.v1", "people.photo.set.v1",
  "people.photos.keep.v1", "people.photos.v1", "people.pick.v1", "people.remove.v1", "people.save.v1", "people.star.v1",
  "people.tag.v1", "people.undo.v1",
  // An app's own timer sends these; an agent that calls one is refused, or only wakes the app early.
  "belongings.remind.v1", "bills.remind.v1", "chores.remind.v1", "cookbook.remind.v1", "habits.remind.v1",
  "keepintouch.remind.v1", "trips.remind.v1", "checkin.days.remind.v1", "browser.snooze.wake.v1", "browser.watch.tick.v1",
  "browser.watch.updates.tell.v1", "browser.team.watch.run.v1", "focus.session.alarm.v1", "focus.together.due.v1",
  "platform.reminder.fire.v1", "recipes.routine.arm.v1", "recipes.routine.fire.v1", "schedule.dates.morning.v1",
  "schedule.reminder.tick.v1", "teamboard.personal.work.v1", "teamboard.waiting.send.v1",
  // Dates for the person and Schedule (`mayReadDates` in sdk/js/src/dates.ts).
  "belongings.dates.list.v1", "bills.dates.list.v1", "canvas.dates.list.v1", "chores.dates.list.v1",
  "cookbook.dates.list.v1", "countdowns.dates.list.v1", "keepintouch.dates.list.v1", "portal.dates.list.v1", "reader.dates.list.v1",
  "sharedcosts.dates.list.v1", "trips.dates.list.v1", "vehicles.dates.list.v1", "reader.dates.done.v1", "schedule.dates.day.v1", "schedule.dates.from.v1",
  // Pages an app names, for the Browser (`isPageLinksActor`): anyone else gets an empty list.
  "canvas.page.links.v1", "cookbook.page.links.v1", "notes.page.links.v1", "reader.page.links.v1", "recipes.page.links.v1",
  "schedule.page.links.v1", "teamboard.page.links.v1",
  // What an app keeps, for Notes alone (`isNotesActor`): anyone else gets an empty list. The other apps' kept actions answer everybody.
  "belongings.kept.list.v1", "canvas.kept.about.v1", "canvas.kept.list.v1", "portal.kept.about.v1", "portal.kept.list.v1",
  "reader.cite.details.v1", "reader.kept.about.v1", "reader.kept.item.v1", "reader.kept.list.v1",
  // One thing to another workspace, by the person's hand in Mini's window (sdk/types/moveWork.ts).
  "canvas.move.back.v1", "canvas.move.give.v1", "canvas.move.leave.v1", "canvas.move.take.v1", "canvas.move.untake.v1",
  "notes.move.back.v1", "notes.move.give.v1", "notes.move.leave.v1", "notes.move.take.v1", "notes.move.untake.v1",
  "teamboard.move.back.v1", "teamboard.move.give.v1", "teamboard.move.leave.v1", "teamboard.move.take.v1", "teamboard.move.untake.v1",
  // Mini's own window asks, for what it shows beside an item; anyone else is refused.
  "notes.record.mentions.v1",
  // One app asking another.
  "agent.setups.overview.v1", "agent.work.get.v1", "agent.work.set.v1",
  "bills.price.changed.v1", "browser.icons.v1", "browser.team.watch.look.v1", "browser.watch.choices.v1", "browser.watch.phone.v1",
  "canvas.board.forget.v1", "canvas.boards.cards.v1", "canvas.copies.where.v1", "creative.sessions.cards.v1", "files.arrive.v1", "files.handle.v1", "files.handle.find.v1",
  "files.page.keep.v1", "focus.sites.keep.v1", "focus.sites.now.v1", "focus.task.time.v1", "focus.together.times.v1",
  "notes.todos.about.v1", "portal.page.publish.v1", "portal.page.takeDown.v1", "recipes.events.wanted.v1",
  "schedule.about.free.v1", "schedule.about.list.v1", "schedule.about.restore.v1", "schedule.about.today.v1",
  "schedule.blocks.list.v1", "schedule.day.v1", "schedule.event.when.v1", "schedule.from.list.v1", "schedule.hours.read.v1",
  "schedule.meetings.next.v1", "schedule.task.events.v1", "schedule.with.person.v1", "spending.linked.v1",
  "spending.linked.update.v1", "tables.append.v1", "teamboard.portfolio.schedule.v1",
  // The person's own press: each app refuses anyone else.
  "browser.media.control.v1", "browser.page.agentsRead.v1", "browser.page.answer.v1", "browser.page.copyMarkdownLink.v1", "browser.page.readAloud.v1",
  "browser.page.outOfDate.v1", "browser.page.pointOut.v1", "browser.page.readLater.v1", "browser.page.sendTeammate.v1", "browser.page.snooze.undo.v1",
  "browser.page.takeNotes.v1", "browser.page.teamAdd.v1", "browser.page.teamLink.v1", "browser.page.teamWatch.v1", "browser.page.translate.v1",
  "browser.page.watch.v1", "browser.site.mute.v1", "browser.site.teamNote.v1", "browser.tabs.backToPin.v1", "browser.tabs.bookmarkAll.v1",
  "browser.tabs.bookmarkGroup.v1", "browser.tabs.closeUnpinned.v1", "browser.tabs.compare.v1", "browser.tabs.newInGroup.v1", "browser.tabs.pageSet.v1",
  "browser.tabs.readGroupLater.v1", "browser.tabs.receive.v1", "browser.tabs.receive.undo.v1", "browser.tabs.recent.v1",
  "browser.tabs.reopenAll.v1", "browser.table.keep.v1", "browser.tabs.tidy.v1", "browser.video.notes.v1", "browser.watch.restore.v1",
  "browser.watch.seen.v1", "browser.watched.open.v1", "builder.app.copies.v1", "builder.app.move.v1", "builder.app.parcel.v1",
  "builder.app.take.v1", "checkin.check.approve.v1", "checkin.check.remove.v1", "checkin.check.save.v1",
  "creative.idea.add.v1", "creative.idea.undo.v1", "editor.write.undo.v1", "files.text.read.v1",
  "flashcards.cards.restore.v1", "flashcards.review.answer.v1", "flashcards.review.undo.v1", "flashcards.suggested.keep.v1",
  "flashcards.suggested.undo.v1", "flashcards.team.link.v1", "flashcards.team.looked.v1", "flashcards.team.pace.v1",
  "flashcards.team.sync.v1", "flashcards.team.unlink.v1", "keepintouch.people.export.v1",
  "moldable.notebook.run.v1", "moldable.notebook.runs.v1", "moldable.notebook.stop.v1", "reader.library.list.v1",
  "reader.notes.beside.v1", "recipes.note.run.v1", "recipes.note.runs.v1", "recipes.note.schedule.v1",
  "recipes.note.stop.v1", "recipes.run.stop.v1", "tables.remember.v1", "teamboard.today.pick.v1",
  "teamboard.today.todo.tick.v1", "terminal.last.ask.v1", "terminal.last.repeat.v1", "terminal.last.run.v1",
  "recipes.routine.again.v1", "recipes.run.answer.v1", "recipes.run.retry.v1", "recipes.run.undo.v1", "recipes.run.undo.delete.v1",
  "testing.watch.run.v1", "texttools.kept.get.v1", "texttools.kept.set.v1", "trips.page.seen.v1", "trips.page.set.v1",
  "trips.pages.keep.v1", "trips.pages.list.v1",
  "terminal.scripts.v1", "voice.message.heard.v1", "voice.message.send.v1",
]);

/** Whether an action is one no agent can use. */
export function notForAgents(id: string): boolean {
  return LAUNCHER.test(id) || id.endsWith(AGENT_SETUP_SUFFIX) || id.endsWith(DATES_SUFFIX) || NOT_FOR_AGENTS.has(id);
}
