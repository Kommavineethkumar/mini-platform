// One number for an app, and a table of two runs side by side.

/**
 * 0 to 100. An app that does not run is 0. One that runs has 40, and the rest is the share of the everyday things its request calls
 * for (`wants` in prompts.json) that were seen to work. A thing that is missing counts like one that is broken: a person who wants
 * to change an entry is no better off with no way to do it. An app that wants none of them (a timer, a game) has the rest when it runs.
 */
export function score(rec, wants = []) {
  const works = new Set((rec.everyday?.findings ?? []).filter((f) => f.state === "works").map((f) => f.step));
  const missed = wants.filter((w) => !works.has(w));
  const done = wants.length - missed.length;
  const share = wants.length === 0 ? 1 : done / wants.length;
  return { points: rec.gate?.pass ? Math.round(40 + 60 * share) : 0, works: done, of: wants.length, missed, broken: (rec.everyday?.findings ?? []).filter((f) => f.state === "broken").map((f) => f.step) };
}

const mean = (all) => (all.length ? all.reduce((a, b) => a + b, 0) / all.length : 0);
const grouped = (records) => {
  const by = new Map();
  for (const r of records) by.set(r.id, [...(by.get(r.id) ?? []), r]);
  return by;
};

/** Two runs as a table, one row per request both have, and the mean of each. Samples of one request are averaged. */
export function table(before, after, names = ["before", "after"]) {
  const a = grouped(before);
  const b = grouped(after);
  const ids = [...a.keys()].filter((id) => b.has(id));
  const points = (rs) => mean(rs.map((r) => r.score?.points ?? 0));
  const misses = (rs) => [...new Set(rs.flatMap((r) => (r.gate?.pass ? (r.score?.missed ?? []) : ["does not run"])))].join(", ") || "nothing";
  const rows = ids.map((id) => {
    const [x, y] = [a.get(id), b.get(id)];
    return `| ${id} | ${x[0].ask.slice(0, 48)} | ${points(x).toFixed(0)} | ${points(y).toFixed(0)} | ${misses(x)} | ${misses(y)} |`;
  });
  const [p, q] = [mean(ids.map((id) => points(a.get(id)))), mean(ids.map((id) => points(b.get(id))))];
  return [
    `| id | request | ${names[0]} | ${names[1]} | missing ${names[0]} | missing ${names[1]} |`,
    "|---|---|---|---|---|---|",
    ...rows,
    `| | **mean of ${ids.length}** | **${p.toFixed(0)}** | **${q.toFixed(0)}** | | |`,
  ].join("\n");
}
