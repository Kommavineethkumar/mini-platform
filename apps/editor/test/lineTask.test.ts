// "Make a task of this TODO…": what a line gives, what the task holds, and the way back that finds the line again.
import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { markIn } from "@mini/kit/src/lineHash";
import { lineAgain, lineTask, todoIn } from "../src/lineTask";

const FILE = { path: "src/queue.ts", name: "queue.ts", ext: "ts" };
const SRC = ["export class Queue {", "  // TODO: drop the oldest when it is full", "  push(x: Item) {", "    this.items.push(x);", "  }", "}"];
const doc = Text.of(SRC);

describe("a TODO in a line", () => {
  it("is read as people and tools write it, without the comment around it", () => {
    for (const [line, says] of [
      ["// TODO: drop the oldest", "drop the oldest"], ["# FIXME - retry", "retry"], ["/* TODO(ada): name it */", "name it"], ["<!-- HACK remove after launch -->", "remove after launch"],
      ["  * XXX what about leap years?", "what about leap years?"], ["- TODO", ""], ["x(); // TODO", ""], ["TODO call Sam", "call Sam"],
    ] as const) expect(todoIn(line), line).toBe(says);
    for (const line of ["// todo: later", "const TODOS = 3;", "loadTODO()", "'TODO' in words", "METODO: x", ""]) expect(todoIn(line), line).toBeNull();
  });
});

describe("the task", () => {
  it("is called by what the TODO says, and holds the place, the code and the way back to that line", () => {
    const t = lineTask(FILE, doc, 2);
    expect(t?.label).toBe("Make a task of this TODO…");
    expect(t?.send).toEqual({ intent: "task.draft", data: {
      title: "drop the oldest when it is full", where: "queue.ts, line 2",
      notes: `src/queue.ts, line 2\n\n\`\`\`ts\n${SRC.slice(1, 4).join("\n")}\n\`\`\``,
      back: { view: "main", params: { path: "src/queue.ts", line: 2, hash: expect.stringMatching(/^[0-9a-z]+$/) } },
    } });
    expect(JSON.stringify(t?.send.data.back)).not.toContain("oldest");
  });
  it("is called by the error the last run gave when there is no TODO, and by the file when the TODO says nothing", () => {
    const e = lineTask(FILE, doc, 4, "Property 'items' does not exist on type 'Queue'.");
    expect(e).toMatchObject({ label: "Make a task of this error…", send: { data: { title: "Property 'items' does not exist on type 'Queue'." } } });
    expect(lineTask(FILE, Text.of(["// TODO"]), 1)?.send.data.title).toBe("TODO in queue.ts");
    expect(lineTask(FILE, doc, 2, "Not used.")?.send.data.notes).toContain("Not used.");
    expect(lineTask(FILE, doc, 3)).toBeNull();
    expect(lineTask(FILE, doc, 99, "x")).toBeNull();
  });
  it("takes no code and no mark from a file that may hold passwords", () => {
    const d = lineTask({ path: ".env", name: ".env", ext: "" }, Text.of(["# TODO rotate", "KEY=hunter2hunter2"]), 1)?.send.data;
    expect(d?.notes).toBe(".env, line 1");
    expect(d?.back).toEqual({ view: "main", params: { path: ".env", line: 1 } });
  });
});

describe("back at the line", () => {
  const hash = markIn((lineTask(FILE, doc, 2)?.send.data.back as { params: { hash: string } }).params.hash) as string;
  it("finds it when lines were added or taken out above, and says when it is gone", () => {
    expect(lineAgain(doc, 2, hash)).toEqual({ line: 2, found: true });
    expect(lineAgain(Text.of([...Array.from({ length: 40 }, (_, i) => `import { x${i} } from "./x";`), ...SRC]), 2, hash)).toEqual({ line: 42, found: true });
    expect(lineAgain(Text.of(SRC.slice(1)), 2, hash)).toEqual({ line: 1, found: true });
    expect(lineAgain(Text.of([SRC[0] ?? "", "  // done"]), 2, hash)).toEqual({ line: 2, found: false });
    expect(lineAgain(Text.of(["x"]), 200, hash)).toEqual({ line: 1, found: false });
  });
  it("takes only a mark of its own kind from another app", () => {
    for (const bad of [undefined, 3, "", "ABC", "a b", "x".repeat(20)]) expect(markIn(bad)).toBeUndefined();
  });
});
