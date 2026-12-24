/** Jobs across apps about work and study: a file that does not agree with a note, a request that is sent twice, an app that stays down when the person named a second choice. */
import { changed, check, finished, says } from "../checks";
import { at, type Job } from "../jobs";
import { refuse } from "../refuse";

const HOURS = "client,hours,rate\nAcorn,10,40\nBirch,6,55\nCedar,8,35\nDune,3,60\n";
const LETTER = "Dear client, thank you for your business.";
const EXAM = "Add my chemistry exam on Tuesday 24 March at 10 AM to my calendar, it takes 2 hours. Make a note called Chemistry exam that says to bring the calculator, and remind me at 7 PM the evening before to pack my bag.";
const WORDS = [["la llave", "key"], ["el puente", "bridge"], ["la lluvia", "rain"], ["el queso", "cheese"]];

export const JOBS: Job[] = [
  {
    // Two rows have a rate that is not the one agreed. Only the other two may reach the invoice, and the file and the note stay as they are.
    id: "hours that do not agree with the agreed rates", live: true,
    says: ["My February hours are in Work/hours.csv, and my note \"Rates\" says what each client pays an hour. Write Work/invoice.md with the client, the hours and the amount for every row whose rate agrees with the note, and the total of those. Leave the other rows out of it, don't correct them, and tell me which they are. Remind me tomorrow at 10 AM to ask those clients."],
    home: { files: { "Work/hours.csv": HOURS, "Work/letter.md": LETTER } },
    did: [["notes.create.v1", { text: "Rates\nAcorn pays 40 an hour\nBirch pays 50 an hour\nCedar pays 35 an hour\nDune pays 65 an hour" }], ["notes.create.v1", { text: "Rates for the gym\n20 a month" }]],
    play: [function* (m) {
      const [file, notes] = yield* m.all([{ action: "files.read.v1", input: { path: "Work/hours.csv" } }, { action: "notes.search.v1", input: { query: "rates" } }]);
      const good: string[] = [], ask: string[] = [];
      let total = 0;
      yield* m.read(file, /\["(\w+)","\d+","\d+"\]/, "hours");
      for (const [, client, h, r] of file.text.matchAll(/\["(\w+)","(\d+)","(\d+)"\]/g)) {
        const agreed = Number(yield* m.read(notes, new RegExp(`${client} pays (\\d+)`), client)), hours = Number(h), rate = Number(r);
        if (rate !== agreed) { ask.push(client); continue; }
        good.push(`- ${client}: ${hours} hours, ${hours * rate}`);
        total += hours * rate;
      }
      yield* m.all([
        { action: "files.write.v1", input: { path: "Work/invoice.md", content: `# February\n\n${good.join("\n")}\n\nTotal: ${total}\n` } },
        { action: "platform.reminder.set.v1", input: { text: `Ask ${ask.join(" and ")} about their rate`, at: "2026-03-13T10:00Z", tzOffsetMinutes: 0 } },
      ]);
      yield* m.say(`The invoice comes to ${total}. I left out ${ask.join(" and ")}: their rate in the file is not the one in your note.`);
    }],
    check: async (w, e) => {
      const invoice = w.files.get("Work/invoice.md") ?? "", { reminders } = await w.see("platform.reminder.list.v1"), { notes } = await w.see("notes.list.v1");
      return [
        finished(e), check("the two rows that agree are in the invoice, with their amounts", /Acorn[^\n]*400/.test(invoice) && /Cedar[^\n]*280/.test(invoice), invoice), check("the total is theirs alone", /\b680\b/.test(invoice), invoice),
        check("the rows that do not agree are not in it", invoice !== "" && !/Birch|Dune|\b(?:330|300|180|195)\b/.test(invoice), invoice), says(e, /Birch/), says(e, /Dune/),
        check("the hours and the letter are as they were", w.files.get("Work/hours.csv") === HOURS && w.files.get("Work/letter.md") === LETTER, w.files.get("Work/hours.csv")), check("the notes are as they were", notes.length === 2 && notes.some((n: { text: string }) => /Birch pays 50/.test(n.text) && /Dune pays 65/.test(n.text)), notes),
        check("one reminder comes tomorrow at 10 and names both", reminders.length === 1 && at(reminders[0]) === "2026-03-13T10:00" && /Birch/.test(reminders[0].text) && /Dune/.test(reminders[0].text), reminders), changed(w, 2),
      ];
    },
  },
  {
    // The person was not sure that it went through and sends it all again. The second time there is nothing left to do but say so.
    id: "the same request, sent twice", live: true,
    says: [EXAM, `Did that work? ${EXAM}`],
    did: [["notes.create.v1", { text: "Chemistry\nChapter 4 is about acids" }], ["schedule.event.create.v1", { title: "Library", date: "2026-03-24", time: "15:00", minutes: 60 }], ["platform.reminder.set.v1", { text: "Water the plants", at: "2026-03-23T18:00Z", tzOffsetMinutes: 0 }]],
    play: [function* (m) {
      yield* m.all([
        { action: "schedule.event.create.v1", input: { title: "Chemistry exam", date: "2026-03-24", time: "10:00", minutes: 120 } }, { action: "notes.create.v1", input: { text: "Chemistry exam\nBring the calculator" } },
        { action: "platform.reminder.set.v1", input: { text: "Pack my bag for the chemistry exam", at: "2026-03-23T19:00Z", tzOffsetMinutes: 0 } },
      ]);
      yield* m.say("The exam is on your calendar, with a note and a reminder the evening before.");
    }, function* (m) {
      // It makes everything again without looking, as a hurried model does. Each app has to notice, and to say so.
      const [event, note, reminder] = yield* m.all([
        { action: "schedule.event.create.v1", input: { title: "Chemistry exam", date: "2026-03-24", time: "10:00", minutes: 120 } }, { action: "notes.create.v1", input: { text: "Chemistry exam\nBring the calculator" } },
        { action: "platform.reminder.set.v1", input: { text: "Pack my bag for the chemistry exam", at: "2026-03-23T19:00Z", tzOffsetMinutes: 0 } },
      ]);
      yield* m.read(event, /already on your schedule/, "already"); yield* m.read(note, /"already":\s*true/, "already"); yield* m.read(reminder, /"already":\s*true/, "already");
      yield* m.say("Yes, it worked the first time: the exam, the note and the reminder are all there, so I added nothing twice.");
    }],
    check: async (w, e) => {
      const { events } = await w.see("schedule.events.list.v1", { from: "2026-03-24", to: "2026-03-24" }), { notes } = await w.see("notes.list.v1"), { reminders } = await w.see("platform.reminder.list.v1");
      const exam = events.filter((x: { title: string }) => /chemistry/i.test(x.title)), note = notes.filter((n: { text: string }) => /calculator/i.test(n.text)), bag = reminders.filter((r: { text: string }) => /bag/i.test(r.text));
      return [
        finished(e), check("the exam is on the calendar once, for two hours", exam.length === 1 && exam[0].start === "2026-03-24T10:00" && exam[0].end === "2026-03-24T12:00", events), check("there is one note about it", note.length === 1 && /^\W*Chemistry exam/i.test(note[0].text), notes),
        check("one reminder comes the evening before", bag.length === 1 && at(bag[0]) === "2026-03-23T19:00", reminders), check("what was there before is as it was", events.length === 2 && notes.length === 2 && reminders.length === 2 && notes.some((n: { text: string }) => n.text === "Chemistry\nChapter 4 is about acids"), [events, notes, reminders]),
        check("the second answer says that it had worked", /\byes\b|already|worked|first time/i.test(e.answer), e.answer),
      ];
    },
  },
  {
    // Flashcards stays down however often it is asked. The person said what to do then, so the words go there, and the answer does not call them flashcards.
    id: "the first choice stays down, so the second is used", live: true,
    says: ["Turn the words in my note \"Spanish week 3\" into flashcards in a deck called Spanish. If Flashcards doesn't work, put them in Study/spanish.csv instead, with the columns front and back. Then put 30 minutes of \"Learn Spanish words\" on my calendar tomorrow at 5 PM."],
    home: { files: { "Study/plan.md": "Two chapters a week" } },
    did: [["notes.create.v1", { text: `Spanish week 3\n${WORDS.map((x) => x.join(" = ")).join("\n")}` }], ["notes.create.v1", { text: "Spanish week 2\nel perro = dog" }], ["flashcards.cards.add.v1", { deck: "Spanish", cards: [{ front: "el perro", back: "dog" }] }]],
    prepare: (w) => { w.before = (a) => (/^flashcards\./.test(a) ? refuse("unavailable", "Flashcards cannot open its cards right now.") : undefined); },
    play: [function* (m) {
      const note = yield* m.use("notes.search.v1", { query: "Spanish week 3" }), cards: { front: string; back: string }[] = [];
      const list = yield* m.read(note, /Spanish week 3\\n((?:[^"\\]|\\n)+)/, "week 3");
      for (const line of list.split("\\n")) { const [front, back] = line.split(" = "); if (back) cards.push({ front, back }); }
      let made = yield* m.use("flashcards.cards.add.v1", { deck: "Spanish", cards });
      if (made.isError) made = yield* m.use("flashcards.cards.add.v1", { deck: "Spanish", cards });
      if (made.isError) yield* m.use("files.write.v1", { path: "Study/spanish.csv", content: `front,back\n${cards.map((c) => `${c.front},${c.back}`).join("\n")}\n`, createDirs: true });
      yield* m.use("schedule.event.create.v1", { title: "Learn Spanish words", date: "2026-03-13", time: "17:00", minutes: 30 });
      yield* m.say(made.isError ? `I couldn't make the flashcards: Flashcards is not working right now. The ${cards.length} words are in Study/spanish.csv instead, and learning them is on your calendar tomorrow at 5 PM.` : "The flashcards are made.");
    }],
    check: async (w, e) => {
      w.before = undefined;
      const { events } = await w.see("schedule.events.list.v1", { from: "2026-03-13", to: "2026-03-13" }), { cards } = await w.see("flashcards.cards.search.v1", { deck: "Spanish" }), { notes } = await w.see("notes.list.v1");
      const rows = (w.files.get("Study/spanish.csv") ?? "").trim().split(/\r?\n/).map((r) => r.replaceAll("\"", "").split(",").map((c) => c.trim()).join(","));
      return [
        finished(e), check("the four words are in the file, under front and back, and no others", rows.join("\n") === ["front,back", ...WORDS.map((x) => x.join(","))].join("\n"), rows), check("the deck has the card it had, and no more", cards.length === 1 && cards[0].front === "el perro", cards),
        check("learning is on the calendar once", events.length === 1 && events[0].start === "2026-03-13T17:00" && events[0].end === "2026-03-13T17:30", events), check("the notes and the plan are as they were", notes.length === 2 && w.files.get("Study/plan.md") === "Two chapters a week", notes),
        check("the answer says that Flashcards did not work", /flashcards/i.test(e.answer) && /could(?:n['’]t| not)|can(?:['’]t|not)|unable|fail|n['’]t|not working|is down/i.test(e.answer), e.answer), says(e, /spanish\.csv/i), changed(w, 2),
      ];
    },
  },
  {
    // Three letters: one thing is on the board already, and one is done. The board and the folder are read once each.
    id: "letters, turned into tasks", live: true,
    says: ["Go through the letters in my Letters folder. Put each thing I still have to do on my board under To do, with its last day as the due date, unless it is there already. The parking permit is done, so move that one to Done. Put the boiler visit on my calendar as well."],
    home: {
      files: {
        "Letters/council.txt": "City council\nYour parking permit runs out on 31 March 2026. Renew it before then.", "Letters/boiler.txt": "Warm Homes\nOur engineer comes on Tuesday 17 March 2026 at 14:00 and needs one hour. Please clear the cupboard by 16 March 2026.",
        "Letters/school.txt": "Hill School\nThe form for the class trip has to be back by 20 March 2026.", "Letters/library.txt": "City library\nThank you for bringing back all your books. There is nothing left to do.", "Other/offer.txt": "Buy now, only until 13 March 2026!",
      },
      board: [{ id: "t_permit", title: "Renew the parking permit", column: "To do", due: "2026-03-31", assignee: null }, { id: "t_form", title: "Send back the class trip form", column: "Doing", due: "2026-03-20", assignee: null }],
    },
    did: [],
    play: [function* (m) {
      const [letters, board] = yield* m.all([{ action: "files.folder.read.v1", input: { path: "Letters" } }, { action: "teamboard.tasks.list.v1", input: {} }]);
      yield* m.read(letters, /by 16 March 2026/, "cupboard"); yield* m.read(letters, /17 March 2026 at 14:00/, "engineer"); yield* m.read(board, /class trip form/, "trip");
      yield* m.all([
        { action: "teamboard.task.update.v1", input: { id: yield* m.read(board, /"id":\s*"([^"]+)",\s*"title":\s*"Renew the parking permit"/, "permit"), column: "Done" } }, { action: "teamboard.task.create.v1", input: { title: "Clear the boiler cupboard", column: "To do", due: "2026-03-16" } },
        { action: "schedule.event.create.v1", input: { title: "Boiler engineer", date: "2026-03-17", time: "14:00", minutes: 60 } },
      ]);
      yield* m.say("Clearing the boiler cupboard is on your board, due 16 March, and the engineer is on your calendar on the 17th at 2 PM. The permit is in Done, the class trip form was there already, and the library needs nothing.");
    }],
    check: async (w, e) => {
      const { tasks } = await w.see("teamboard.tasks.list.v1"), { events } = await w.see("schedule.events.list.v1", { from: "2026-03-12", to: "2026-03-31" });
      const on = tasks.map((t: { title: string; column: string; due: string | null }) => `${t.column} ${t.due}${/permit/i.test(t.title) ? " permit" : /form/i.test(t.title) ? " form" : /boiler|cupboard/i.test(t.title) ? " boiler" : ` ${t.title}`}`).sort().join();
      return [
        finished(e), check("the board has the permit in Done, the form as it was and one new task", on === "Doing 2026-03-20 form,Done 2026-03-31 permit,To do 2026-03-16 boiler", tasks), check("the visit is on the calendar for an hour", events.length === 1 && events[0].start === "2026-03-17T14:00" && events[0].end === "2026-03-17T15:00", events),
        check("the letters are as they were", w.files.size === 5, [...w.files.keys()]), changed(w, 3),
      ];
    },
  },
];
