// A question first (core/app/questions.ts): how much a request says, reading what the planner asks, and the answers as they go back.
import { describe, expect, it } from "vitest";
import requests from "../../../tools/builder-eval/prompts.json";
import { answerText, askedText, howMuchItSays, readQuestions } from "../src/core/app/questions";

const of = (says: string, list: readonly string[]) => list.map((ask) => [ask, howMuchItSays(ask)]).filter(([, s]) => s !== says);

describe("how much a request says", () => {
  it("is clear when it names what the app keeps or does, or a tool everybody pictures the same way", () => {
    expect(of("clear", [
      "a pomodoro timer", "Tic tac toe against the computer", "unit converter for cooking", "to-do list", "flashcards for my spanish class", "habit tracker",
      "personal finance dashboard with budgets, categories and monthly charts", "CRM for a small shop: customers, orders and follow-ups",
      "workout log with progress chart", "a drawing app with layers and undo",
      "A place to write down what each client said in our calls and what I promised to do next",
    ])).toEqual([]);
  });

  it("is thin with hardly more than a subject, and bare with none", () => {
    expect(of("thin", ["inventory", "Bookings", "An app for my shop", "something for the team", "I want an app to manage students", "a game"])).toEqual([]);
    expect(of("bare", ["Make me an app", "app", "Can you build something useful?", "I need a simple tracker", "?"])).toEqual([]);
  });

  it("leaves the rest to the planner, in any language", () => {
    expect(of("open", ["meal planner for the week", "track who borrowed my tools", "gastos de la casa por mes", "做一个库存管理应用", "โปรแกรมบัญชีร้าน"])).toEqual([]);
  });

  it("counts what comes along with the words", () => {
    expect(howMuchItSays("inventory", { material: true })).toBe("clear");
    expect(howMuchItSays("inventory", { background: true })).toBe("open");
    expect(howMuchItSays("make an app", { background: true })).toBe("open");
  });

  it("asks nothing of the detailed test requests, and calls thin only what names one thing", () => {
    const all = Object.values(requests).flat().map((r) => r.ask);
    expect(all.length).toBeGreaterThan(30);
    for (const r of requests.advanced) expect(howMuchItSays(r.ask), r.ask).toBe("clear");
    expect(all.filter((p) => howMuchItSays(p) === "bare")).toEqual([]);
    expect(all.filter((p) => howMuchItSays(p) === "thin")).toEqual(["invoice maker", "inventory", "bug tracker for a small team"]);
  });
});

describe("reading the questions", () => {
  it("reads one or two, each with its answers, and never a third", () => {
    expect(readQuestions("@@ASK What do you track? | Stock I sell | Things at home\n@@ASK Who will use it? | Just me | My team\n@@ASK What colour? | Red | Blue")).toEqual([
      { question: "What do you track?", choices: ["Stock I sell", "Things at home"] },
      { question: "Who will use it?", choices: ["Just me", "My team"] },
    ]);
    expect(readQuestions("APP: Stock - Keep stock.\n@@ASK Who? | Me | Team")).toEqual([]);
  });

  it("tidies the answers: no marks, numbers, repeats, essays or Other, four at most, and one alone is no choice", () => {
    expect(readQuestions('@@ASK 1. **Who will use it?** | 1. "Just me" | just me | - My team. | Other | Something else | A class | A family | A club')).toEqual([
      { question: "Who will use it?", choices: ["Just me", "My team", "A class", "A family"] },
    ]);
    expect(readQuestions(`@@ASK Who will use it? | Just me | ${"very ".repeat(20)}long`)).toEqual([{ question: "Who will use it?", choices: [] }]);
    expect(readQuestions("@@ASK 谁会用它？ | 只有我 | 我的团队")).toEqual([{ question: "谁会用它？", choices: ["只有我", "我的团队"] }]);
    expect(readQuestions("@@ASK ?")).toEqual([]);
  });
});

describe("the answers", () => {
  const one = [{ question: "Who will use it?", choices: ["Just me", "My team"] }];
  const two = [{ question: "What do you track?", choices: ["Stock", "Tools"] }, ...one];

  it("go back as lines, with their question when there are two", () => {
    expect(answerText(one, ["My team"])).toBe("My team");
    expect(answerText(one, [], " my football club ")).toBe("my football club");
    expect(answerText(two, ["Stock", "My team"])).toBe("What do you track? Stock\nWho will use it? My team");
    expect(answerText(two, [undefined, "My team"])).toBe("Who will use it? My team");
    expect(answerText(two, ["Stock"], "my football club")).toBe("What do you track? Stock\nWho will use it? my football club");
    expect(answerText(two, [], "Tools, just for me")).toBe("Tools, just for me");
    expect(answerText(two, [])).toBe("");
    expect(askedText(two)).toBe("What do you track? Who will use it?");
  });
});
