// Made-up people and answers for the tests of Together.
import type { Contact } from "../src/types";

export const NOW = new Date(2026, 5, 10, 9, 0).getTime();
export const person = (name: string, more: Partial<Contact> & { email?: string } = {}): Contact => {
  const { email, ...rest } = more;
  return { id: "c_0000000000000001", name, emails: email ? [{ value: email }] : [], phones: [], links: [], addresses: [], tags: [], dates: [], createdAt: 1, updatedAt: 1, ...rest };
};
export const ASHA = person("Asha Rao", { email: "asha@example.com" });
export const event = (id: string, start: string, more: Record<string, unknown> = {}) =>
  ({ id, title: `Event ${id}`, start, end: start.replace(/:\d\d$/, ":45"), day: start.slice(0, 10), kind: "meeting", ...more });
export const note = (id: string, text: string, updatedAt = NOW - 86_400_000, more: Record<string, unknown> = {}) =>
  ({ id, title: text.split("\n")[0]?.replace(/^#+\s*/, ""), text, kind: "note", pinned: false, createdAt: 1, updatedAt, ...more });
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
export const task = (id: string, title: string, more: Record<string, unknown> = {}) =>
  ({ id, title, column: "To do", columnId: "todo", assignee: null, due: null, labels: [], updatedAt: NOW - 3 * 86_400_000, ...more });
export const board = (...tasks: unknown[]) => ({ board: { workspace: "Team", project: null, columns: COLUMNS }, tasks });
export const schedule = (...events: unknown[]) => ({ events, now: "", truncated: false });
