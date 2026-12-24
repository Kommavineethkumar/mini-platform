// "Add to a task…" for the open PDF (src/toTask.ts): its path, page and title, as Board reads them.
import { expect, it } from "vitest";
import { readTaskLink } from "../../teamboard/src/taskLinks";
import { openTarget } from "../src/policy";
import { toTask } from "../src/toTask";

it("opens the PDF again at its page", () => {
  const link = toTask({ title: "Deep-sea vents", path: "papers/vents.pdf", page: 14 });
  expect(link).toEqual({ intent: "task.link", data: { title: "Deep-sea vents", back: { view: "main", params: { path: "papers/vents.pdf", page: 14 } } } });
  expect(readTaskLink({ ...link, from: "dev.mini.reader" })).toMatchObject({ ok: true, work: { app: "dev.mini.reader", back: { params: { path: "papers/vents.pdf", page: 14 } } } });
  expect(openTarget(link?.data.back.params)).toEqual({ path: "papers/vents.pdf", page: 14 });
});

it("is named by its file without a title, and is nothing for a PDF from the computer", () => {
  expect(toTask({ title: "", path: "papers/vents.pdf", page: 1 })?.data.title).toBe("vents.pdf");
  expect(toTask({ title: "Vents", path: "", page: 1 })).toBeNull();
});
