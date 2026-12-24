// Which changes Mini can put back by itself, known before they are made: the person reads "can't be put back" on the list they say
// yes to (core/together.ts), so it can't wait for the answer that names the undo. Two ways exist: the copy Mini keeps of a file or a
// note (core/snapshots.ts), and the app's own action, which its answer names (`undo`, core/undo-hint.ts). An app whose action gains
// an undo is added here; test/way-back.test.ts holds each entry against that app's code.
import { keepsCopy } from "./files";
import { isCommand } from "./going-back";
import type { ActionInfo } from "./types";

/** By app: the actions whose answer always carries `undo`. All are version 1. */
const NAMES_ITS_UNDO: Readonly<Record<string, string>> = {
  articles: "highlight.remove saved.remove site.unfollow words.add words.remove",
  belongings: "add currency.set delete gone import lend photo.add photo.first photo.remove returned update",
  bills: "add cancel delete import keep paid price.choose price.stays price.use resume spending.set update",
  capital: "backlog.add backlog.complete backlog.delete backlog.restore backlog.update hour.close hour.delete hour.done hour.plan hour.restore",
  chores: "add addmany delete done entry.remove entry.update import putoff restore update",
  cookbook: "avoid.change basics.set dish.add dish.delete dish.update import shopping.add shopping.change shopping.remove shopping.tick week.change week.fill week.plan week.remove",
  creative: "idea.add",
  files: "bookmark.add bookmark.remove checkpoint.restore copy create folder.checkpoint.restore folder.create move page.keep rename tidy.apply trash write.many.undo write.many write",
  flashcards: "cards.add deck.delete import",
  focus: "session.cancel session.extend session.pause session.rename session.restore session.resume session.start together.start",
  habits: "add delete import skip tick update",
  keepintouch: "entry.remove gift.add gift.update note.add note.update notnow people.import person.add person.delete person.restore person.update promise.add promise.update talk.update talked",
  notes: "append copy create delete import.add line.add restore revisions.restore todo.add todo.reword todo.set",
  people: "add",
  platform: "items.link items.unlink reminder.remove reminder.set",
  reader: "dates.done",
  recipes: "delete routine.create routine.delete routine.pause routine.restore routine.resume routine.skip routines.pause routines.resume save",
  schedule: "day.save event.change event.create event.remove",
  sharedcosts: "cost.add cost.again cost.answer cost.question cost.update entry.delete entry.restore group.add group.delete group.restore group.update import payment.add payment.confirm payment.update person.remove person.save spending.set",
  spending: "add delete import limit.set update",
  tables: "forget",
  teamboard: "import",
  trips: "add booking.add booking.update delete duplicate import packing.add packing.forget packing.save packing.start packing.tick packing.update plan.add plan.update remove todo.add todo.update update",
};
const KNOWN: ReadonlySet<string> = new Set(Object.entries(NAMES_ITS_UNDO).flatMap(([app, names]) => names.split(" ").map((n) => `${app}.${n}.v1`)));

export const waysBackByName = (): readonly string[] => [...KNOWN];

/** Whether Mini can put this change back. What goes out of Mini, and what a command did, never can be. */
export function hasWayBack(action: Pick<ActionInfo, "id" | "sideEffect"> & { card?: { undo?: { state?: string } } }): boolean {
  if (action.sideEffect === "external" || isCommand(action.id)) return false;
  return keepsCopy(action.id) || KNOWN.has(action.id) || action.card?.undo?.state === "undoable";
}
