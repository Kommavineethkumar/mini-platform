// Collections that come with Mini (Library › Collections; docs/design/library-collections.md): apps that are good together, for the things
// people come with. Each line of `together` says something two of the apps really do with each other, and shows only where both are to be
// had. Pure data: the test holds every id to an app in apps/.
import type { HomeTone } from "@mini/kit";
import type { CollectionIcon } from "./collectionsModel";

export interface ReadyCollection {
  id: string; name: string; picture: CollectionIcon; tone: HomeTone;
  /** One sentence: what it helps with. */
  about: string;
  apps: readonly string[];
  together: readonly { apps: readonly string[]; text: string }[];
  /** More words a person may look for it by. */
  words: string;
}

const id = (name: string) => `dev.mini.${name}`;
const line = (apps: string, text: string) => ({ apps: apps.split(" ").map(id), text });
const apps = (names: string) => names.split(" ").map(id);

export const READY_COLLECTIONS: readonly ReadyCollection[] = [
  {
    id: "home", name: "Run your home", picture: "house", tone: "orange", words: "house household family chores cooking",
    about: "What is due, what to cook, what you own and what to pay, kept for you.",
    apps: apps("chores cookbook bills belongings vehicles schedule"),
    together: [
      line("chores schedule", "Set time aside for a chore, and Chores shows when it is in Schedule."),
      line("bills schedule", "Bills shows the time you set aside in Schedule to deal with a bill."),
    ],
  },
  {
    id: "money", name: "Money in order", picture: "wallet", tone: "green", words: "budget spending bills costs save",
    about: "Where the month's money goes, what comes out next and who still owes you.",
    apps: apps("spending bills sharedcosts invoices"),
    together: [
      line("spending bills", "Bills writes a payment into Spending when you ask for it."),
      line("spending sharedcosts", "Shared costs writes your part of a cost into Spending."),
      line("spending bills sharedcosts", "Spending reads your bills and shared costs to say what is left of the month."),
    ],
  },
  {
    id: "study", name: "Study", picture: "graduation", tone: "blue", words: "learn school exam student university course",
    about: "Read, take notes and remember what you learned when the exam comes.",
    apps: apps("notes reader flashcards focus habits"),
    together: [
      line("flashcards notes reader", "Make cards from a note or a PDF. Each card links back to where it came from."),
      line("flashcards focus", "Start a focus block together with a review."),
      line("habits flashcards focus", "A habit can tick itself when you review cards or finish a focus block."),
    ],
  },
  {
    id: "freelance", name: "Freelance work", picture: "briefcase", tone: "violet", words: "business clients self employed invoices contractor job",
    about: "The work you owe, the people you do it for and the invoices that pay for it.",
    apps: apps("teamboard schedule people invoices focus"),
    together: [
      line("teamboard schedule", "Board finds open times for a task in your Schedule."),
      line("people schedule teamboard", "People shows your meetings and tasks with each client."),
      line("focus teamboard", "Focus suggests what to work on from your tasks on the Board."),
    ],
  },
  {
    id: "trip", name: "Plan a trip", picture: "luggage", tone: "teal", words: "travel holiday vacation journey flight",
    about: "The plan, the bookings, the packing list and who paid for what.",
    apps: apps("trips sharedcosts schedule browser countdowns"),
    together: [
      line("trips schedule", "Trips puts the days on your Schedule, and keeps them right when the trip changes."),
      line("trips sharedcosts", "See what the trip costs from Shared costs."),
      line("trips browser", "The Browser can watch the page of a booking you link."),
    ],
  },
  {
    id: "write", name: "Write and think", picture: "pen", tone: "pink", words: "writing notes ideas research essay",
    about: "Collect what you read, sketch the idea and write it down.",
    apps: apps("notes canvas reader articles texttools"),
    together: [
      line("notes canvas", "Put a note on a board in Canvas, or turn a board into a note."),
      line("notes reader", "Quote a PDF in a note, and open the page it came from."),
    ],
  },
  {
    id: "build", name: "Build and code", picture: "laptop", tone: "amber", words: "develop developer programming software coding",
    about: "Write code, run it, check it and make apps of your own.",
    apps: apps("editor terminal files testing builder"),
    together: [
      line("editor terminal", "Pick a command in Editor, and it runs in Terminal."),
      line("editor files", "Rename, compare and go back to earlier files from Editor, through Files."),
    ],
  },
  {
    id: "well", name: "Stay well", picture: "heart", tone: "red", words: "health fitness exercise wellbeing sport friends",
    about: "Small things done regularly: moving, resting your mind and seeing people.",
    apps: apps("habits workouts focus keepintouch schedule"),
    together: [
      line("habits focus", "A habit can tick itself when you finish a focus block."),
      line("habits schedule", "Add a time for a habit to your Schedule."),
      line("keepintouch schedule", "Add a time to talk with someone to your Schedule."),
    ],
  },
];
