// One line as a task (Labs): what is taken off the end of a line, and above all what is not.
import { describe, expect, it } from "vitest";
import type { Person } from "../src/core";
import { dueSaid, readTaskLine, timeSaid, type Left, type LineContext } from "../src/lineRead";

// A Tuesday, ten in the morning.
const NOW = new Date(2026, 11, 29, 10).getTime(), TODAY = "2026-12-29";
const person = (id: string, name: string): Person => ({ id, name, email: `${id}@x.test`, role: "member" });
const PEOPLE = [person("asha", "Asha Rao"), person("ben", "Ben Ode"), person("ben2", "Ben Tran"), person("zoe", "Zoë"), person("me", "Priya Nair")];
const ctx = (o: Partial<LineContext> = {}): LineContext => ({ now: NOW, people: PEOPLE, meId: "me", minutes: 60, times: true, left: [], ...o });
const read = (text: string, o: Partial<LineContext> = {}) => {
  const l = readTaskLine(text, ctx(o));
  return [l.title, l.time ? timeSaid(l.time, TODAY) : "", l.due ? dueSaid(l.due.day, TODAY) : "", l.who?.name ?? ""];
};

describe("what the end of a line plainly says", () => {
  it.each([
    ["Write the launch post, 2 hours tomorrow at 3, due Friday", "Write the launch post", "2 hr tomorrow at 3:00 PM", "Due Fri, Jan 1, 2027", ""],
    ["Write the launch post, 2 hours tomorrow at 3, due Friday @Asha", "Write the launch post", "2 hr tomorrow at 3:00 PM", "Due Fri, Jan 1, 2027", "Asha Rao"],
    ["Write the launch post @asha due fri 2h tomorrow 3pm", "Write the launch post", "2 hr tomorrow at 3:00 PM", "Due Fri, Jan 1, 2027", "Asha Rao"],
    ["Write the launch post @asha due fri, 2h tomorrow 3pm", "Write the launch post", "2 hr tomorrow at 3:00 PM", "Due Fri, Jan 1, 2027", "Asha Rao"],
    ["Write the launch post tomorrow 3pm", "Write the launch post", "1 hr tomorrow at 3:00 PM", "", ""],
    ["Write the launch post tomorrow at 3 for 2 hours", "Write the launch post", "2 hr tomorrow at 3:00 PM", "", ""],
    ["Write the launch post for 2 hours tomorrow at 3", "Write the launch post", "2 hr tomorrow at 3:00 PM", "", ""],
    ["Tidy the backlog tomorrow 3-5pm", "Tidy the backlog", "2 hr tomorrow at 3:00 PM", "", ""],
    ["Tidy the backlog from 3 to 4:30pm tomorrow", "Tidy the backlog", "1 hr 30 min tomorrow at 3:00 PM", "", ""],
    ["Tidy the backlog on Thursday at 9am", "Tidy the backlog", "1 hr Thu at 9:00 AM", "", ""],
    ["Tidy the backlog today at 14:00", "Tidy the backlog", "1 hr today at 2:00 PM", "", ""],
    ["Tidy the backlog next Tuesday at noon", "Tidy the backlog", "1 hr Tue, Jan 5, at 12:00 PM", "", ""],
    ["Tidy the backlog Jan 8 at 9:30, 45 min", "Tidy the backlog", "45 min Fri, Jan 8, at 9:30 AM", "", ""],
    ["Tidy the backlog, 30 min at 4pm", "Tidy the backlog", "30 min today at 4:00 PM", "", ""],
    ["Tidy the backlog, 3pm", "Tidy the backlog", "1 hr today at 3:00 PM", "", ""],
    ["Tidy the backlog tomorrow morning at 9", "Tidy the backlog", "1 hr tomorrow at 9:00 AM", "", ""],
    ["Book the venue, tomorrow at 3", "Book the venue", "1 hr tomorrow at 3:00 PM", "", ""],
    ["Book the venue 30 min tomorrow at 3", "Book the venue", "30 min tomorrow at 3:00 PM", "", ""],
    ["Prepare 2 hour workshop tomorrow at 3", "Prepare 2 hour workshop", "1 hr tomorrow at 3:00 PM", "", ""],
    ["Read chapter 4 tomorrow at 3pm", "Read chapter 4", "1 hr tomorrow at 3:00 PM", "", ""],
    ["Cut the video to 2 minutes tomorrow at 3", "Cut the video to 2 minutes", "1 hr tomorrow at 3:00 PM", "", ""],
    ["Send the invoice due Fri", "Send the invoice", "", "Due Fri, Jan 1, 2027", ""],
    ["Send the invoice by tomorrow", "Send the invoice", "", "Due Wed, Dec 30", ""],
    ["Send the invoice due today", "Send the invoice", "", "Due Tue, Dec 29", ""],
    ["Send the invoice, 15 Jan", "Send the invoice", "", "Due Fri, Jan 15, 2027", ""],
    ["Send the invoice, Friday", "Send the invoice", "", "Due Fri, Jan 1, 2027", ""],
    ["Send the invoice due 13/1", "Send the invoice", "", "Due Wed, Jan 13, 2027", ""],
    ["Send the invoice due 2027-02-01", "Send the invoice", "", "Due Mon, Feb 1, 2027", ""],
    ["Send the invoice @Asha Rao", "Send the invoice", "", "", "Asha Rao"],
    ["Send the invoice @me", "Send the invoice", "", "", "Priya Nair"],
    ["Send the invoice @zoe, by Friday", "Send the invoice", "", "Due Fri, Jan 1, 2027", "Zoë"],
    ["Lunch with Asha tomorrow at 1pm", "Lunch with Asha", "1 hr tomorrow at 1:00 PM", "", ""],
    ["Slides for the call, Thursday at 3pm", "Slides for the call", "1 hr Thu at 3:00 PM", "", ""],
    ["Thank everyone, @Asha", "Thank everyone", "", "", "Asha Rao"],
  ])("%s", (text, title, time, due, who) => { expect(read(text)).toEqual([title, time, due, who]); });

  it("starts where the clock says, on this device", () => {
    const { time } = readTaskLine("Write the launch post, 90 min tomorrow at 9:15", ctx());
    expect(time).toMatchObject({ day: "2026-12-30", stamp: "2026-12-30T09:15", minutes: 90 });
    expect(time && [time.start, time.end]).toEqual([new Date(2026, 11, 30, 9, 15).getTime(), new Date(2026, 11, 30, 10, 45).getTime()]);
  });

  it("gives a time without a length the one Plan time was last set to", () => {
    expect(read("Write the launch post tomorrow at 3", { minutes: 120 })[1]).toBe("2 hr tomorrow at 3:00 PM");
  });
});

describe("what stays in the title, all of it", () => {
  it.each([
    // nothing said
    "Write the launch post", "a", "due Friday", "@Asha", "tomorrow at 3", "2 hours tomorrow at 3",
    // dates that are two dates, or none
    "Send the invoice due 5/3", "Send the invoice by 5/3", "Send the invoice, 5/3", "Send the invoice due 31 Feb", "Send the invoice due soon", "Call Ana tomorrow about 5/3", "Send the invoice due 5/3 at 3pm", "Send the invoice, 5/3, at 3pm",
    "Send the invoice due Friday at 5pm", "Send the invoice by Friday 3pm",
    // days that are part of the title
    "Move the review to Friday", "Notes from Monday", "Weekly update - Friday", "Send Friday's report", "Prices since 24/7", "Ask Zoe about tomorrow", "Take the bins out every Friday",
    // names nobody has, or two have, or that the title is about
    "Send the invoice @Sam", "Send the invoice @Ben", "Thank @Asha", "Review the plan with @Asha", "Tell @Asha about the launch", "Write to asha@x.test", "Send the invoice Asha",
    // numbers and lengths that belong to it
    "Prepare 2 hour workshop", "Prepare the 2 hours", "Write the launch post 2h", "Write the launch post, 2 hours", "Read pages 10-11", "Read John 3:16", "Read John 3:16 tomorrow", "Ship version 3", "Raise prices by 3", "Release version 10.2",
    // times that belong to it
    "Move the review to Tuesday at 3pm", "Book a table Saturday at 8pm", "Slides for the call on 5/3 at 3pm", "Slides for Thursday at 3pm", "Send slides before Friday 3pm", "Find out why it restarts at 3am", "Change the opening time to 9am", "Compare 9am and 3pm", "Standup every Monday at 9:00", "Standup Mondays at 9am", "Report daily at 9am", "Order pizza in 2 hours", "Plan the Black Friday at 9am", "Run the numbers for tomorrow at 3", "Slides for the call Tuesday at 3pm", "Check when the flight lands Saturday at 8pm",
    // no hour, and an hour that has passed
    "Write the launch post today at 9am", "Renew the lease, 30 min on 3 March 2028 at 10am",
    // more words after it
    "Tomorrow at 3 is too late", "Write the post tomorrow at 3 with the team in the big room",
  ])("%s", (text) => { expect(read(text)).toEqual([text, "", "", ""]); });

  it.each([
    ["Call the dentist tomorrow", "Call the dentist", "Due Wed, Dec 30"], ["Tomorrow call Ana", "call Ana", "Due Wed, Dec 30"], ["Read pages 10-11 tomorrow", "Read pages 10-11", "Due Wed, Dec 30"],
    ["Write the launch post, 2 hours tomorrow", "Write the launch post, 2 hours", "Due Wed, Dec 30"], ["Write the launch post tomorrow morning", "Write the launch post in the morning", "Due Wed, Dec 30"],
    ["Write the launch post Friday, 2 hours tomorrow at 3 @Asha", "Write the launch post", "Due Fri, Jan 1, 2027"],
  ])("except a day the box reads without this switch too: %s", (text, title, due) => { const [t, , d] = read(text); expect([t, d]).toEqual([title, due]); });

  it("a time, while there is no Schedule, but not what stands after it", () => {
    expect(read("Write the launch post tomorrow at 3", { times: false })).toEqual(["Write the launch post tomorrow at 3", "", "", ""]);
    expect(read("Write the launch post tomorrow at 3, due Friday", { times: false })).toEqual(["Write the launch post tomorrow at 3", "", "Due Fri, Jan 1, 2027", ""]);
  });
});

describe("a piece that was taken off", () => {
  const TEXT = "Write the launch post, 2 hours tomorrow at 3, due Fri";
  const left = (...l: [Left["part"], string][]) => ({ left: l.map(([part, words]) => ({ part, words })) });
  it("stays in the title where it stood, and the rest is still read", () => {
    expect(read(TEXT, left(["due", ", due Fri"]))).toEqual(["Write the launch post, due Fri", "2 hr tomorrow at 3:00 PM", "", ""]);
    expect(read(TEXT, left(["time", ", 2 hours tomorrow at 3"]))).toEqual(["Write the launch post, 2 hours tomorrow at 3", "", "Due Fri, Jan 1, 2027", ""]);
    expect(read(TEXT, left(["due", ", due Fri"], ["time", ", 2 hours tomorrow at 3"]))).toEqual([TEXT, "", "", ""]);
  });
  it("keeps a day that did not stand at the end, until the box is empty", () => {
    expect(read("Tomorrow call Ana", left(["due", ""]))).toEqual(["Tomorrow call Ana", "", "", ""]);
    expect(read("Tomorrow call Ana, 2h tomorrow at 3", left(["due", ""]))[1]).toBe("2 hr tomorrow at 3:00 PM");
  });
  it("stays off while the same words go on, and other words are read again", () => {
    expect(read("Send it due Friday", left(["due", " due Fri"]))[2]).toBe("");
    expect(read("Send it due Mon", left(["due", " due Fri"]))[2]).toBe("Due Mon, Jan 4, 2027");
  });
});

it("reads the longest line well within a frame", () => {
  const text = `${"Write the launch post and the notes ".repeat(4)}, 1 hour 30 min on Friday, 8 January at 3:00 pm, due Friday @Asha`.slice(0, 200);
  readTaskLine(text, ctx());
  const from = performance.now();
  for (let i = 0; i < 20; i++) readTaskLine(text, ctx());
  expect((performance.now() - from) / 20).toBeLessThan(16);
});

describe("labels and the priority at the end of a line", () => {
  const PRIORITY = { id: "prio", name: "Priority", options: [{ id: "lo", label: "Low" }, { id: "hi", label: "High" }] };
  const tags = (text: string, o: Partial<LineContext> = {}) => {
    const l = readTaskLine(text, ctx({ labels: ["launch", "Getting started"], priority: PRIORITY, ...o }));
    return [l.title, (l.labels ?? []).map((x) => `${x.label}${x.fresh ? "+" : ""}`).join(","), l.priority?.option ?? "", l.due?.day ?? "", l.who?.id ?? ""];
  };
  it.each([
    ["Send the slides @Asha #launch !high", "Send the slides", "launch", "hi", "", "asha"],
    ["Send the slides #launch #getting-started", "Send the slides", "launch,Getting started", "", "", ""],
    ["Send the slides #Launch #launch", "Send the slides", "launch", "", "", ""],
    ["Send the slides #press", "Send the slides", "press+", "", "", ""],
    ["Fix the login #launch !low tomorrow", "Fix the login", "launch", "lo", "2026-12-30", ""],
    ["Fix the login !high, due Friday", "Fix the login", "", "hi", "2027-01-01", ""],
    // A place, a number, a word that is no option, and a sign with nothing before it stay in the title.
    ["Post in #general", "Post in #general", "", "", "", ""],
    ["Close issue #12", "Close issue #12", "", "", "", ""],
    ["Ship it !now", "Ship it !now", "", "", "", ""],
    ["#launch", "#launch", "", "", "", ""],
  ])("%s", (text, ...want) => expect(tags(text)).toEqual(want));
  it("reads neither on a board that was not asked for them, nor a priority without the field", () => {
    expect(readTaskLine("Send the slides #launch !high", ctx()).title).toBe("Send the slides #launch !high");
    expect(tags("Send the slides !high", { priority: null })).toEqual(["Send the slides !high", "", "", "", ""]);
  });
  it("leaves in the title what was taken off again", () => {
    expect(tags("Send the slides #launch !high", { left: [{ part: "label", words: " #launch" }] })).toEqual(["Send the slides #launch", "", "hi", "", ""]);
  });
});
