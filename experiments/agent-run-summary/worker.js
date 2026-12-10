// Only these labels can reach the widget, even if Agent adds new statuses.
const statuses = [
  ["waiting", "Waiting", "warn"],
  ["running", "Running", "agent"],
  ["error", "Failed", "danger"],
  ["interrupted", "Interrupted", "warn"],
  ["stopped", "Stopped", "accent"],
  ["done", "Finished", "ok"],
  ["other", "Other", "accent"],
];

function list(items, subtitle) {
  return { kind: "list", title: "Agent run summary", items, ...(subtitle && { subtitle }) };
}

export default {
  async "runsummary.counts.v1"(_input, ctx) {
    let result;
    try {
      result = await ctx.invoke("agent.runs.list.v1", { limit: 20 });
    } catch (error) {
      const message = error?.code === "not_found"
        ? "Install or enable Agent to see recent runs."
        : "Could not read runs. Check Agent and its permissions.";
      return list([{ title: message }]);
    }
    if (!Array.isArray(result?.runs)) return list([{ title: "Agent returned an unreadable summary." }]);
    const runs = result.runs.slice(0, 20);
    if (!runs.length) return list([{ title: "No recent runs" }]);

    const counts = new Map(statuses.map(([status]) => [status, 0]));
    for (const run of runs) {
      const status = counts.has(run?.status) ? run.status : "other";
      counts.set(status, counts.get(status) + 1);
    }
    const items = statuses
      .filter(([status]) => counts.get(status) > 0)
      .map(([status, title, tint]) => ({ title, tint, badge: String(counts.get(status)) }));
    return list(items, runs.length === 1 ? "Last run" : `Last ${runs.length} runs`);
  },
};
