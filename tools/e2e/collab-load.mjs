// One cell of the optional local Portal experiment. Durations are measured at the HTTP client.
// Keep the transport injectable so the sequence and snapshot checks run without a Mini binary.
import { isDeepStrictEqual } from "node:util";

export function portalLoadPlan(argv, only) {
  const enabled = only.has("portal-load");
  const flags = ["--load-rows", "--load-writers", "--load-writes"];
  if (!enabled) {
    if (argv.some((s) => flags.includes(s))) throw new Error("Select --only portal-load to use --load-* options.");
    return null;
  }
  const numbers = (flag, fallback, min, max) => {
    const i = argv.indexOf(flag);
    if (i === -1) return fallback;
    const value = argv[i + 1] ?? "";
    if (argv.lastIndexOf(flag) !== i || !/^\d+(,\d+)*$/.test(value)) throw new Error(`Invalid ${flag}`);
    const list = value.split(",").map(Number);
    if (new Set(list).size !== list.length || list.some((n) => n < min || n > max)) {
      throw new Error(`${flag} needs distinct integers in ${min}..${max}`);
    }
    return list;
  };
  const rows = numbers("--load-rows", [20, 500, 2000], 0, 2000);
  const writers = numbers("--load-writers", [2, 10, 25, 50], 1, 50);
  const counts = numbers("--load-writes", [10], 1, 1000);
  if (counts.length !== 1) throw new Error("--load-writes takes one count per writer.");
  // Both host recorders keep every event in memory until the artifact check.
  const requests = rows.reduce((n, size) => n + writers.reduce((m, w) => m + Math.ceil(size / 50) + w * counts[0], 0), 0);
  if (requests > 25000) throw new Error("Split the matrix into separate runs of at most 25000 POSTs.");
  return rows.flatMap((size) => writers.map((w) => ({ rows: size, writers: w, writesPerWriter: counts[0] })));
}

const ms = (n) => Math.round(n * 100) / 100;
function latency(samples) {
  const sorted = samples.slice().sort((a, b) => a - b);
  const at = (p) => sorted.length ? ms(sorted[Math.ceil(p * sorted.length) - 1]) : null;
  return { n: sorted.length, p50: at(.5), p95: at(.95), max: at(1) };
}

export async function measurePortalLoad({ rows, writers, writesPerWriter }, { post, snapshots, receive, clock = () => performance.now() }) {
  const expected = new Map();
  const seedAt = clock();
  for (let offset = 0; offset < rows; offset += 50) {
    const ops = Array.from({ length: Math.min(50, rows - offset) }, (_, i) =>
      ({ op: "set", id: `row-${offset + i}`, value: { seed: offset + i }, ifSeq: 0 }));
    const { status, json } = await post(0, ops);
    if (status !== 200 || json?.applied?.length !== ops.length || json.rejected?.length !== 0 ||
        ops.some((_, i) => json.applied[i]?.i !== i || json.applied[i]?.seq !== offset + i + 1)) {
      throw new Error(`Prefill failed at row ${offset} (HTTP ${status}).`);
    }
    for (const [i, op] of ops.entries()) expected.set(op.id, { value: op.value, seq: offset + i + 1 });
  }
  const prefillMs = ms(clock() - seedAt);
  const receipts = [], statuses = {};
  let rejected = 0;
  const started = clock();
  await Promise.all(Array.from({ length: writers }, async (_, writer) => {
    for (let index = 0; index < writesPerWriter; index++) {
      // With a full 2,000-row board only update existing rows. Small boards can have contended keys.
      const id = `row-${rows ? (index * writers + writer) % rows : writer}`;
      const value = { writer, index };
      const sent = clock();
      const { status, json } = await post(writer, [{ op: "set", id, value }]).catch(() => ({ status: "network" }));
      const ack = clock();
      statuses[status] = (statuses[status] ?? 0) + 1;
      const a = json?.applied?.[0];
      if (status !== 200 || json?.applied?.length !== 1 || json.rejected?.length !== 0 ||
          a?.i !== 0 || !Number.isSafeInteger(a.seq)) { rejected++; continue; }
      receipts.push({ id, value, seq: a.seq, sent, ack });
    }
  }));
  const elapsed = clock() - started;
  // Acknowledgements can arrive out of order. The last portal sequence on each key wins.
  receipts.sort((a, b) => a.seq - b.seq);
  for (const { id, value, seq } of receipts) expected.set(id, { value, seq });
  const head = rows + receipts.length;
  const sequenceErrors = receipts.filter((r, i) => r.seq !== rows + i + 1).length;
  const seen = await receive(receipts);
  const delivery = [], roundTrips = [];
  for (const r of receipts) {
    roundTrips.push(r.ack - r.sent);
    const frame = seen.get(r.seq);
    if (frame?.op.id === r.id && isDeepStrictEqual(frame.op.value, r.value) && frame.at >= r.sent) delivery.push(frame.at - r.sent);
  }
  const verifyAt = clock();
  const docs = await snapshots();
  const state = docs.map((doc) => ({
    head: doc.head, rows: Object.keys(doc.entries ?? {}).length,
    wrong: [...expected].filter(([id, e]) => doc.entries?.[id]?.seq !== e.seq ||
      !isDeepStrictEqual(doc.entries[id].value, e.value)).length,
  }));
  const verified = state.length === 2 && state.every((s) => s.head === head && s.rows === expected.size && s.wrong === 0);
  return {
    rows, writers, writesPerWriter, prefillMs, writeMs: ms(elapsed), verifyMs: ms(clock() - verifyAt),
    acknowledged: receipts.length, rejected, statuses, writesPerSecond: elapsed ? ms(receipts.length * 1000 / elapsed) : null,
    writerRoundTripMs: latency(roundTrips), postToPeerEventMs: latency(delivery),
    missingOrMismatchedEvents: receipts.length - delivery.length, sequenceErrors, state,
    ok: verified && rejected === 0 && !sequenceErrors && delivery.length === receipts.length,
  };
}
