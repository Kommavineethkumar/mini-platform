// Everyday use of a made app (core/app/flows.ts) whose records hold a record of another app, which the run cannot choose.
import { expect, it } from "vitest";
import { applyStyle, DEFAULT_STYLE } from "../src/core/app/look";
import { runApp } from "./smokeRun";
it.each([
  ["may be left out", "record: customer", "add works, edit works, remove works, undo works"],
  ["has to be chosen, which is no fault of the app", "record!: customer", "add unclear"],
])("when it %s", async (_, kind, seen) => {
  const html = applyStyle(`<!doctype html><html><head><title>Jobs</title></head><body><script type="application/json" data-mini-tables>${JSON.stringify({ jobs: { one: "job", title: "name", fields: { name: "text!", customer: kind } } })}</script>
<header><button id="new" class="button primary" type="button">Add job</button></header><div id="find"></div><ul id="list"></ul>
<script>
const jobs = mini.table("jobs");
const found = finder(document.getElementById("find"), "jobs", { onChange: draw });
function draw() { const l = document.getElementById("list"); l.textContent = ""; for (const j of found.apply(jobs.all())) { const li = document.createElement("li"), b = document.createElement("button"); b.textContent = j.name; b.addEventListener("click", () => editor("jobs", j)); li.append(b); l.append(li); } }
document.getElementById("new").addEventListener("click", () => editor("jobs"));
jobs.onChange(draw); draw();
</script></body></html>`, DEFAULT_STYLE);
  const got = await runApp(html, {}, undefined, { kind: "use" });
  expect(got.errors).toEqual([]);
  expect(got.everyday?.findings.map((f) => `${f.step} ${f.state}`).join(", ")).toBe(seen);
});
