// A note whose last block of code was never ended: what is added under it is a line of the note, not more code.
import { describe, expect, it } from "vitest";
import { appendPut } from "../src/append";
import { linesHint, takeOut } from "../src/appendUndo";
import { closeCode } from "../src/core";
import { addTodos } from "../src/today/model";
import { todosIn } from "../src/todos/model";
import { withTodo } from "../src/todos/widget";

const OPEN = "Server\n\n```sh\nnpm start";
const found = (text: string) => todosIn([{ id: "n_a", text }], "2026-12-31").map((t) => t.shown);

describe("code that was never ended", () => {
  it("is ended before a to-do is added, so the to-do is one", () => {
    expect(withTodo(OPEN, "Restart it")).toBe("Server\n\n```sh\nnpm start\n```\n\n- [ ] Restart it");
    expect(found(withTodo(OPEN, "Restart it"))).toEqual(["Restart it"]);
    expect(found(addTodos(OPEN, ["- [ ] Restart it"]))).toEqual(["Restart it"]);
    // Code under the last to-do is part of it, also where its lines are not set in.
    expect(withTodo("- [ ] Run\n  ```\nnpm start\n  ```\nAfter", "Next")).toBe("- [ ] Run\n  ```\nnpm start\n  ```\n- [ ] Next\nAfter");
    expect(found(withTodo("- [ ] Run\n  ```\nnpm start", "Next"))).toEqual(["Run", "Next"]);
  });
  it("is ended before an agent's lines, and Undo takes both out again", () => {
    const put = appendPut(OPEN, { text: "- [ ] Restart it", at: "end" }), hint = linesHint(OPEN, put);
    expect(put.text).toBe("Server\n\n```sh\nnpm start\n\n```\n\n- [ ] Restart it");
    expect(found(put.text)).toEqual(["Restart it"]);
    expect(hint && takeOut(put.text, hint, true)).toEqual({ text: OPEN });
  });
  it("in what is added does not take the rest of the note with it", () => {
    expect(appendPut("Log\n- [ ] Old", { text: "```\nerror 1", at: "top" }).text).toBe("Log\n\n```\nerror 1\n```\n\n- [ ] Old");
  });
  it("and a text with none open stays as it is", () => {
    for (const text of ["", "Plain", "```\na\n```", "> ```\n> a\n\nAfter", "~~~~\n~~~\n~~~~\n"]) expect(closeCode(text)).toBe(text);
    expect(closeCode("~~~~\r\n~~~")).toBe("~~~~\r\n~~~\r\n~~~~");
  });
});
