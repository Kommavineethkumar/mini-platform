import { expect, it, vi } from "vitest";
import { OWNER_TTL, type Owners } from "./ownership";
import { paneBudget } from "./pageBudget";

function panes(counts: number[]) {
  const owners: Owners = {};
  const views = counts.map((n, index) => {
    const instance = String(index);
    const ids = new Set<string>();
    for (let i = 0; i < n; i++) {
      const wvId = `${instance}-${i}`;
      owners[wvId] = { instance, wvId, at: Date.now() };
      ids.add(wvId);
    }
    return { instance, ids };
  });
  const webviews = Object.keys(owners).map((id) => ({ id }));
  const list = vi.fn(async () => ({ webviews }));
  const limits = (max: number) => Promise.all(views.map(async ({ instance, ids }) =>
    Math.min(ids.size, await paneBudget(max, instance, ids, () => owners, list))));
  return { owners, list, limits, webviews };
}

it.each([
  { counts: [8, 1], max: 8, expected: [7, 1] },
  { counts: [8, 8], max: 7, expected: [4, 3] },
  { counts: [2, 1, 8, 8], max: 8, expected: [2, 1, 3, 2] },
  { counts: [4, 4, 4], max: 2, expected: [1, 1, 1] },
])("shares a budget of $max fairly across $counts", async ({ counts, max, expected }) => {
  expect(await panes(counts).limits(max)).toEqual(expected);
  // A sibling may have already finished its pass. Recomputing must not shrink any other share.
  for (let i = 0; i < counts.length; i++) {
    const partial = counts.map((n, j) => j === i ? expected[j] : n);
    expect(await panes(partial).limits(max)).toEqual(expected);
  }
});

it("skips the registry when disabled, under budget or alone", async () => {
  const p = panes([3, 4]);
  await p.limits(0);
  expect(await p.limits(7)).toEqual([3, 4]);
  expect(p.list).not.toHaveBeenCalled();
  const alone = panes([10]);
  expect(await alone.limits(8)).toEqual([8]);
  expect(alone.list).not.toHaveBeenCalled();
});

it("ignores other devices, expired leases, handoffs, duplicates and unclaimed registry rows", async () => {
  const { owners, webviews, limits } = panes([8, 1]);
  const at = Date.now();
  owners.remote = { instance: "elsewhere", wvId: "not-local", at };
  owners.old = { instance: "old", wvId: "old", at: at - OWNER_TTL };
  owners.transfer = { instance: "moving", wvId: "moving", transferring: true, at };
  owners.duplicate = { ...owners["1-0"] };
  webviews.push({ id: "old" }, { id: "moving" }, { id: "unrelated" }, { id: "1-0" });
  expect(await limits(8)).toEqual([7, 1]);
});

it("rechecks ownership when the registry returns and tolerates an incomplete snapshot", async () => {
  const p = panes([8, 1]);
  p.list.mockImplementationOnce(async () => {
    delete p.owners["1-0"];
    return { webviews: p.webviews };
  });
  expect(await p.limits(8)).toEqual([8, 1]);
  const missing = panes([8, 1]);
  missing.webviews.shift();
  expect(await missing.limits(8)).toEqual([8, 1]);
});
