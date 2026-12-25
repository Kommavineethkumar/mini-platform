import test from "node:test";
import assert from "node:assert/strict";
import { cpuSecs, statCpuSecs, summarize } from "./browser-resources.mjs";

test("CPU seconds on macOS and Linux", () => {
  assert.equal(cpuSecs("2:03.25"), 123.25);
  assert.equal(cpuSecs("00:00:08"), 8);
  assert.equal(cpuSecs("1-01:01:01"), 90061);
  assert.throws(() => cpuSecs("unknown"));
});

test("CPU seconds from /proc count children that have ended, whatever the process is called", () => {
  assert.equal(statCpuSecs("42 (chrome (x) 1) S 1 42 42 0 -1 4194560 9 0 0 0 150 50 25 5 20 0 1 0 777 1 1"), 2.3);
});

const rows = " 3 2 2048 00:00:04\n 1 0 1024 00:00:01\n 2 1 4096 00:00:06\n 4 0 99999 00:01:00\n";
test("include grandchildren and exclude unrelated processes", () => {
  assert.deepEqual(summarize(1, rows, () => 1024), {
    hostRssMB: 1, hostCpuS: 1, engineRssMB: 6, engineCpuS: 10, engineProcs: 2, treePssMiB: 3,
  });
  assert.equal(summarize(1, rows, pid => pid === 2 ? null : 1024).treePssMiB, null);
  assert.throws(() => summarize(5, rows));
  assert.equal(summarize(1, rows, () => 1024, pid => pid === 1 ? 1.25 : null).hostCpuS, 1.25);
});
