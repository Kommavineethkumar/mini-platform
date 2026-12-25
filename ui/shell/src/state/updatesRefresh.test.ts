// @vitest-environment happy-dom
// What is on offer is asked of the host one question at a time, and a change that comes while one is under way is not missed.
import { expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ answers: [] as ((v: unknown) => void)[] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, updates: () => new Promise((done) => { host.answers.push(done); }) } };
});

it("asks once more after the question under way, for everybody who asked meanwhile", async () => {
  const { refreshUpdates } = await import("./updates");
  const first = refreshUpdates();
  const done: string[] = [];
  const later = [refreshUpdates().then(() => done.push("a")), refreshUpdates().then(() => done.push("b"))];
  expect(host.answers).toHaveLength(1);
  host.answers[0]?.({});
  await first;
  await vi.waitFor(() => expect(host.answers).toHaveLength(2));
  expect(done).toEqual([]); // their answer is the new one, not the one that began before they asked
  host.answers[1]?.({});
  await Promise.all(later);
  expect(done).toEqual(["a", "b"]);
  expect(host.answers).toHaveLength(2);
  void refreshUpdates();
  expect(host.answers).toHaveLength(3);
});
