// Install catalog apps into a running dev host through its API (a fresh profile has none).
// Usage: node install.mjs <runtime.json> <packageId>...
//   <runtime.json> is the host profile's runtime.json (it holds the port and cliToken).
//   Example: node install.mjs "$SCRATCH/p1-profile/runtime.json" dev.mini.notes dev.mini.files dev.mini.dashboard
// Prints the catalog's package ids, then one line per requested id.
import fs from "node:fs";

const [rtPath, ...ids] = process.argv.slice(2);
if (!rtPath || !ids.length) {
  console.error("usage: node install.mjs <runtime.json> <packageId>...");
  process.exit(2);
}
const rt = JSON.parse(fs.readFileSync(rtPath, "utf8"));
const H = { Authorization: `Bearer ${rt.cliToken}`, "content-type": "application/json" };
const b = `http://127.0.0.1:${rt.port}`;
const cat = await (await fetch(`${b}/api/v1/catalog?context=current`, { headers: H })).json();
console.log(cat.map((x) => x.packageId).join(" "));
for (const id of ids) {
  const r = await (
    await fetch(`${b}/api/v1/apps/install`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ source: { kind: "catalog", from: "local", packageId: id }, scope: { kind: "user" } }),
    })
  ).json();
  if (r.status === "review") {
    const g = r.review.capabilities.filter((c) => !c.perUse).map((c) => c.id);
    const c = await (
      await fetch(`${b}/api/v1/apps/install/confirm`, { method: "POST", headers: H, body: JSON.stringify({ reviewId: r.review.id, grants: g }) })
    ).json();
    console.log(id, "confirm", c.status || JSON.stringify(c).slice(0, 150));
  } else console.log(id, r.status || JSON.stringify(r).slice(0, 150));
}
