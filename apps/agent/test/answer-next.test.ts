// What an answer is plainly for (core/answerNext.ts): thirty answers as they come, most of which must get nothing.
import { describe, expect, it } from "vitest";
import { answerNext } from "../src/core/answerNext";

const NOW = new Date(2026, 11, 24, 15, 0).getTime();
const next = (md: string) => answerNext(md, NOW);
const tasks = (md: string) => { const n = next(md); return n?.kind === "tasks" ? n.count : n === null ? 0 : -1; };

describe("a list of things to do", () => {
  it("is the open boxes of a checklist, under several headings, without the ones that are done", () => {
    const n = next("# Before the offsite\n\n## This week\n- [ ] Book the **room**\n- [x] Ask the caterer\n  - no nuts\n\n## On the day\n1. [ ] Send the [agenda](https://example.com/a)");
    expect(n).toEqual({ kind: "tasks", count: 2, text: "- [ ] Book the room\n- [ ] Send the agenda" });
  });
  it("is a list the answer calls next steps, action items or what is left, of errands", () => {
    expect(tasks("The contract looks fine. **Next steps:**\n\n1. Ask Priya to confirm the dates\n2. Send the signed copy to the landlord\n3. Pay the deposit by Friday")).toBe(3);
    expect(tasks("## Action items\n\n- **Marco:** update the pricing page\n- **Ana:** call the printer\n- **You:** review the draft")).toBe(3);
    expect(tasks("You're nearly there. What's left:\n- Renew the passport, it runs out in March\n- Buy travel insurance")).toBe(2);
    expect(tasks("### To-do before the launch\n1. **Fix** the export bug\n   It only happens over 200 MB.\n2. Write the release notes\n3. By Thursday, test on a phone\n4. Tell support what changed\n\nWant me to draft the notes?")).toBe(4);
    expect(tasks("Here's a plan. You'll need to:\n\n* Register for the exam\n\n* Pay the fee\n\n* Book a hotel near the venue")).toBe(3);
  });
});

describe("one moment", () => {
  it("is a day and a time ahead that the answer is about", () => {
    expect(next("Your dentist appointment is on Tuesday, 29 December at 15:00.")).toEqual({ kind: "event", title: "Dentist appointment", start: "2026-12-29T15:00" });
    expect(next("The kickoff call with Northwind is January 12 from 3 to 4:30 PM. Priya sent the link this morning.")).toMatchObject({ title: "Kickoff call with Northwind", start: "2027-01-12T15:00", end: "2027-01-12T16:30" });
    expect(next("**Flight LX 1612** departs on 2027-01-08 at 07:25 from gate B32.")).toMatchObject({ title: "Flight LX 1612", start: "2027-01-08T07:25" });
    expect(next("It closes on 31 December at 6 pm, so there is time.")).toMatchObject({ title: "", start: "2026-12-31T18:00" });
  });
});

describe("nothing, for everything else", () => {
  const no: Record<string, string> = {
    "a plain sentence": "Yes, you can export it as a PDF from the File menu.",
    "a list of facts": "The three largest moons are:\n\n1. Ganymede\n2. Titan\n3. Callisto",
    "a how-to for a screen": "Follow these steps:\n\n1. Open Settings\n2. Click Network\n3. Turn on Wi-Fi\n4. Restart the computer",
    "a recipe": "Steps to take:\n1. Boil the water\n2. Add the pasta\n3. Stir for a minute\n4. Drain it",
    "how something works": "Photosynthesis happens in steps:\n\n1. Light is absorbed by chlorophyll\n2. Water is split\n3. Sugar is made",
    "options to choose from": "You could plan the trip three ways:\n\n- **Train:** slow and cheap\n- **Car:** you decide when to stop\n- **Plane:** fast, if you book early",
    "tips under a heading that is not about work": "## Tips for a good interview\n\n- Prepare two questions\n- Listen first\n- Send a note afterwards",
    "a checklist inside a code block": "Write it like this:\n\n```md\n- [ ] First\n- [ ] Second\n```",
    "a quoted checklist": "The note says:\n\n> - [ ] Book the room\n> - [ ] Pay",
    "a checklist that is done": "All done:\n- [x] Book the room\n- [x] Pay the deposit",
    "one box": "- [ ] Book the room",
    "two lists that both ask for work": "**Next steps for you:**\n- Send the form\n- Pay the fee\n\n**Next steps for Marco:**\n- Review the draft\n- Call the printer",
    "changes it made itself": "I made these changes:\n\n1. Update the header\n2. Fix the footer\n3. Remove the banner",
    "how to do one thing": "To do this in a script:\n1. Create a file\n2. Write the header\n3. Send it to the printer",
    "what a program does": "The scheduler runs these tasks:\n- Send the digest\n- Clean the logs\n- Check the disk",
    "tasks named, not to be done": "These tasks run every night:\n- backup-db\n- rotate-logs\n- send-digest",
    "a weekday with no date": "Your next call with Sam is Tuesday at 15:00.",
    "a day that is past": "The first Moon landing was on 20 July 1969 at 20:17.",
    "a past day with no year": "The outage started on 5 March at 10:00 and lasted an hour.",
    "two times": "The train leaves on 29 December at 9:15 and gets in at 12:40.",
    "two days": "Rooms are free on 29 December at 10:00 or on 30 December at 10:00.",
    "a time in another zone": "The webinar is on January 14 at 10:00 PST.",
    "a day with no time": "The deadline is 15 January 2027.",
    "a number that is no time": "On 29 December there are 12 seats left in room 4.",
    "a question back": "Should I book the room on 29 December at 10:00?",
    "a time in the middle of a long answer": `${"The plan covers the venue, the food and the travel in detail. ".repeat(9)}Doors open on 29 December at 10:00.`,
    "a repeating time": "The stand-up is every Monday, next on 28 December at 9:30.",
    "nothing at all": "",
  };
  for (const [what, md] of Object.entries(no)) it(what, () => { expect(next(md)).toBeNull(); });
});
