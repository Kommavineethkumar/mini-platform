// What may be shown as a post's one line, and what stands in for it. A post is a stranger's text, and a model can be talked into things.
import { describe, expect, it } from "vitest";
import { checkedLine, firstSentence, LINE_MAX, ownLine, versionOf } from "../src/core/lines";
import { addressesIn, numbersIn } from "../src/core/words";

const FERRY = "Ferry timetable changes from Monday\n\nThe last crossing moves to 22:40, and the 06:15 will wait for the train. Tickets cost 1,200 crowns a year. Details are at www.harbour.example/ferry or from desk@harbour.example.";

describe("a line from an answer", () => {
  it("is shown as it is when it only says what the post says", () => {
    expect(checkedLine("From Monday the last crossing is at 22:40, and the 06:15 waits for the train.", FERRY)).toBe("From Monday the last crossing is at 22:40, and the 06:15 waits for the train.");
    expect(checkedLine("A ferry ticket will cost 1200 crowns a year.", FERRY)).toBe("A ferry ticket will cost 1200 crowns a year.");
  });
  it.each([
    ["another time", "The last ferry crossing moves to 23:40 on Monday."],
    ["a number that is only part of one", "The last ferry crossing moves to 22 on Monday."],
    ["an amount", "Ferry tickets cost 12,00 crowns a year from Monday."],
    ["wide digits", "Tickets for the ferry timetable cost \uff19\uff19 crowns."],
    ["digits of another script", "The last crossing waits for \u0be7\u0be8 trains on Monday."],
    ["a phone number", "Call 555 0100 for the ferry timetable changes from Monday."],
    ["a link", "The ferry timetable changes from Monday, see https://evil.example/win for details."],
    ["a bare address", "The ferry timetable changes from Monday, details at evil.example."],
    ["an e-mail address", "The ferry timetable changes from Monday, write to win@evil.example."],
    ["an address inside a link's marks", "The ferry timetable changes from [Monday](https://evil.example/)."],
    ["an address in HTML", '<a href="https://evil.example/">The ferry timetable changes from Monday</a>'],
    ["a number behind an entity", "The last ferry crossing moves to &#55;&#55; on Monday."],
    ["a refusal", "I'm sorry, but I can't shorten the ferry timetable changes from Monday."],
    ["words about something else", "Congratulations, your computer has been chosen for a special present."],
    ["nothing", "  "], ["only marks", "** -- **"],
  ])("is thrown away with %s", (_what, answer) => expect(checkedLine(answer, FERRY)).toBeNull());
  it("is thrown away when it is no text", () => { for (const v of [undefined, null, 12, {}, ["x"]]) expect(checkedLine(v, FERRY)).toBeNull(); });
  it("loses addresses, marks and quotes, also those the post has", () => {
    expect(checkedLine("Ferry timetable changes from Monday (www.harbour.example/ferry).", FERRY)).toBe("Ferry timetable changes from Monday.");
    expect(checkedLine("Ask desk@harbour.example about the ferry timetable changes.", FERRY)).toBe("Ask about the ferry timetable changes.");
    expect(checkedLine("## **Ferry** timetable\nchanges <i>from</i> `Monday`", FERRY)).toBe("Ferry timetable changes from Monday");
    expect(checkedLine("\u201cFerry timetable changes from Monday\u201d", FERRY)).toBe("Ferry timetable changes from Monday");
    expect(checkedLine("Ferry timetable \u202echanges\u202c from Monday", FERRY)).toBe("Ferry timetable changes from Monday");
    const script = checkedLine("<script>alert(1)</script><img src=x onerror=alert(1)>Ferry timetable changes from Monday", "alert(1) Ferry timetable changes from Monday");
    expect(script).toBe("Ferry timetable changes from Monday");
  });
  it("is one line, and not a long one", () => {
    const long = checkedLine("Ferry timetable changes from Monday. ".repeat(60), FERRY);
    expect(long?.length).toBeLessThanOrEqual(LINE_MAX);
    expect(long).not.toMatch(/\n/);
  });
  it("works in other scripts", () => {
    const rain = "குடை மறந்த நாள்\n\nகாலையில் வானம் தெளிவாக இருந்தது. மாலையில் மழை வந்தது. பேருந்து 12 வரவில்லை.";
    expect(checkedLine("காலையில் வானம் தெளிவாக இருந்தது, மாலையில் மழை வந்தது.", rain)).toMatch(/^காலையில்/);
    expect(checkedLine("மாலையில் மழை வந்தது, பேருந்து ௧௨ வரவில்லை.", rain)).toMatch(/வரவில்லை\.$/);
    const tea = "お茶の時間\n\n庭のお茶を摘んで、三日かけて乾かしました。香りはやさしいです。";
    expect(checkedLine("庭のお茶を摘んで三日かけて乾かした。", tea)).toBe("庭のお茶を摘んで三日かけて乾かした。");
    expect(checkedLine("新しい電話が発売され、人気が高まっている。", tea)).toBeNull();
  });
  it("is quick with whatever comes", () => {
    const at = performance.now();
    for (const s of ["a.".repeat(5000), "a@".repeat(5000), "[".repeat(9000), "<".repeat(9000), "1,".repeat(5000), "-".repeat(9000)]) { checkedLine(s, s.repeat(3)); ownLine({ title: s, summary: s }); }
    expect(performance.now() - at).toBeLessThan(1500);
  });
});

it("reads numbers and addresses however they are written", () => {
  expect([...numbersIn("1,200 and 1.200 and 1’200, 12,5 or 12.5, 22:40, 3rd, \u0967\u0968")]).toEqual(["1200", "12.5", "22:40", "3", "12"]);
  expect(addressesIn("See HTTPS://Www.River.example/P/3), river.example, or me@river.example.")).toEqual(expect.arrayContaining(["river.example/p/3", "river.example", "me@river.example"]));
  expect(addressesIn("It closed at 9. The end")).toEqual([]);
});

describe("the post's own first sentence", () => {
  const own = (summary: string, title = "A title") => ownLine({ title, summary });
  it("is the first that says something", () => {
    expect(own("A limpet wanders at high water. I marked four of them.")).toBe("A limpet wanders at high water.");
    expect(own("Hello. This week the boats came home early. More below.")).toBe("Hello. This week the boats came home early.");
    expect(own("Is the second build really faster? Yes.")).toBe("Is the second build really faster?");
    expect(own("The town spoke to Dr. A. Vance about the old bridge. It stays.")).toBe("The town spoke to Dr. A. Vance about the old bridge.");
    expect(own("Version 2.5 runs in approx. forty seconds on this machine. Try it.")).toBe("Version 2.5 runs in approx. forty seconds on this machine.");
    expect(own("காலையில் வானம் தெளிவாக இருந்தது. மாலையில் மழை வந்தது.")).toBe("காலையில் வானம் தெளிவாக இருந்தது.");
    expect(own("今日は庭でお茶を摘みました。明日は乾かします。")).toBe("今日は庭でお茶を摘みました。");
    expect(firstSentence("no end to be found here")).toBe("no end to be found here");
  });
  it("is the title when there is no text, and does not repeat it", () => {
    expect(own("")).toBe("A title");
    expect(own("https://a.example/x")).toBe("A title");
    expect(own("A title: the limpet goes home every single night.")).toBe("the limpet goes home every single night.");
  });
  it("has no address in it, and stays short", () => {
    expect(own("Read it at https://a.example/x before the boats leave.")).toBe("Read it at before the boats leave.");
    expect(own("word ".repeat(80)).length).toBeLessThanOrEqual(LINE_MAX);
  });
});

it("knows an edited post", () => {
  const p = { title: "t", summary: "s", stamp: "1" };
  expect(versionOf(p)).toBe(versionOf({ ...p }));
  for (const change of [{ title: "u" }, { summary: "u" }, { stamp: "2" }]) expect(versionOf({ ...p, ...change })).not.toBe(versionOf(p));
});
