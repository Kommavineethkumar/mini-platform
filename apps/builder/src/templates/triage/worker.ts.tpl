// Scoring is pure; saving uses storage.kv and writes a Markdown file into the workspace folder (host.fs).
import { defineWorker } from "@mini/sdk/worker";

const clamp = (n) => Math.max(1, Math.min(5, Math.round(Number(n) || 1)));
const score = (t) => Math.round((clamp(t.impact) / clamp(t.effort)) * 100) / 100;
const rank = (items) =>
  items.map((t) => ({ title: String(t.title ?? "").slice(0, 120), impact: clamp(t.impact), effort: clamp(t.effort), score: score(t) }))
    .filter((t) => t.title)
    .sort((a, b) => b.score - a.score || a.effort - b.effort || a.title.localeCompare(b.title));

export default defineWorker({
  async "triage.score.v1"(input) {
    return { ranked: rank(Array.isArray(input?.items) ? input.items.slice(0, 200) : []) };
  },
  async "triage.save.v1"(input, ctx) {
    const ranked = rank(Array.isArray(input?.items) ? input.items.slice(0, 200) : []);
    if (!ranked.length) throw new Error("Nothing to save");
    await ctx.cap("storage.kv", "set", { key: "last", value: { ranked, at: Date.now() } });
    const lines = ranked.map((t, i) => (i + 1) + ". " + t.title + " (impact " + t.impact + ", effort " + t.effort + ")");
    await ctx.cap("host.fs", "write", { path: "triage.md", content: "# Sprint triage\n\n" + lines.join("\n") + "\n", createDirs: true });
    return { path: "triage.md", count: ranked.length };
  },
});
