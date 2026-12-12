import test from "node:test";
import assert from "node:assert/strict";
import { measurePortalLoad, portalLoadPlan } from "./collab-load.mjs";

test("load is strictly opt-in and invalid matrices fail before creating profiles", () => {
  const only = new Set(["portal-load"]);
  assert.equal(portalLoadPlan([], new Set()), null);
  assert.equal(portalLoadPlan([], only).length, 12);
  assert.deepEqual(portalLoadPlan(["--load-rows", "0,2000", "--load-writers", "4", "--load-writes", "3"], only), [
    { rows: 0, writers: 4, writesPerWriter: 3 }, { rows: 2000, writers: 4, writesPerWriter: 3 },
  ]);
  for (const args of [["--load-rows", "2001"], ["--load-writers", "0"], ["--load-writes", "x"],
    ["--load-writes"], ["--load-rows", "2,2"], ["--load-writes", "1000"]]) {
    assert.throws(() => portalLoadPlan(args, only));
  }
  assert.throws(() => portalLoadPlan(["--load-writers", "2"], new Set()));
});

function fixture({ rejected, lost, wrong, duplicate } = {}) {
  let head = 0, active = 0, peak = 0;
  const entries = {}, events = new Map(), batches = [];
  const clock = () => performance.now();
  return {
    batches, peak: () => peak,
    async post(writer, ops) {
      const seed = ops[0].ifSeq === 0;
      if (seed) batches.push(ops.length);
      if (!seed && rejected && writer === 1) return { status: 429 };
      const applied = ops.map((op, i) => {
        const seq = ++head;
        entries[op.id] = { seq, value: op.value };
        if (!seed && !(lost && writer === 0)) events.set(seq, { at: clock(), op });
        return { i, seq: duplicate && !seed ? 1 : seq };
      });
      // Commit writer 0 first, then acknowledge it after the other writer has overwritten its row.
      if (!seed) {
        peak = Math.max(++active, peak);
        if (writer === 0) await new Promise((resolve) => setImmediate(resolve));
        active--;
      }
      return { status: 200, json: { applied, rejected: [] } };
    },
    async receive() { return events; },
    async snapshots() {
      const doc = { entries, head }, second = structuredClone(doc);
      if (wrong) second.entries["row-0"].value = "wrong";
      return [doc, second];
    },
  };
}

test("prefill respects 50 ops, verifies the full board and uses portal sequence for contended rows", async () => {
  for (const rows of [0, 1, 101, 2000]) {
    const transport = fixture();
    const result = await measurePortalLoad({ rows, writers: 2, writesPerWriter: 2 }, transport);
    assert.equal(result.ok, true);
    assert.equal(result.writerRoundTripMs.n, 4);
    assert.equal(result.postToPeerEventMs.n, 4);
    assert.equal(transport.peak(), 2);
    assert.equal(result.state[0].rows, rows || 2);
    assert.equal(result.state[0].head, rows + 4);
    assert.equal(transport.batches.length, Math.ceil(rows / 50));
    assert.ok(transport.batches.every((n) => n <= 50));
  }
});

test("a rejected write, missed event, wrong snapshot or duplicate sequence independently fails the cell", async () => {
  const run = (options) => measurePortalLoad({ rows: 1, writers: 2, writesPerWriter: 1 }, fixture(options));
  const limited = await run({ rejected: true });
  assert.equal(limited.statuses[429], 1);
  assert.equal(limited.rejected, 1);
  assert.equal(limited.ok, false);
  for (const problem of ["lost", "wrong", "duplicate"]) assert.equal((await run({ [problem]: true })).ok, false);
});
