// The request "Ask the agent to build this widget" sends: the person's description, the actions the widget may read, and
// the exact format of the spec to hand back (`dashboard.widget.add.v1`).
import { cut } from "./cut";
import type { ActionDef } from "./types";

const MAX_ACTIONS = 60;

function inputHint(a: ActionDef): string {
  const props = a.input?.properties && typeof a.input.properties === "object" ? Object.keys(a.input.properties) : [];
  const req = new Set(a.input?.required ?? []);
  return props.length ? props.slice(0, 8).map((p) => (req.has(p) ? `${p}*` : p)).join(", ") : "no input";
}
function outputHint(a: ActionDef): string {
  const props = a.output?.properties && typeof a.output.properties === "object" ? Object.keys(a.output.properties) : [];
  return props.length ? props.slice(0, 8).join(", ") : "unspecified";
}

/** The actions a widget may read (side effect none), one line each. */
export function actionList(actions: ActionDef[]): string {
  const readable = actions.filter((a) => a.sideEffect === "none").slice(0, MAX_ACTIONS);
  return readable.map((a) => `- ${a.id}: ${a.title}${a.description ? ` (${cut(a.description.replace(/\s+/g, " "), 120)})` : ""} | input: ${inputHint(a)} | output: ${outputHint(a)}`).join("\n");
}

export const SPEC_FORMAT = `{
  "title": "Short widget title",
  "action": "<one action id from the list>",
  "input": { },
  "template": "metric | list | chart | table | markdown | progress | timeline",
  "map": { },
  "refreshSec": 300,
  "size": "s | m | l | xl"
}
map (JSONPath-like strings, "$" is the action's output; item fields are relative to one element):
- metric:   {"value": "$.count", "unit": "notes", "caption": "pinned"}
- progress: {"value": "$.done", "max": "$.total", "label": "{{$.done}} of {{$.total}}"}
- list/timeline: {"items": "$.notes", "item": {"title": "$.title", "subtitle": "$.text", "time": "$.updatedAt"}}
- table:    {"rows": "$.notes", "columns": [{"title": "Title", "path": "$.title"}]}
- chart:    {"chart": "line | bar | area", "series": {"path": "$.days", "x": "$.date", "y": "$.count"}}
- markdown: {"markdown": "$.text"}`;

export function buildWidgetRequest(description: string, actions: ActionDef[]): { prompt: string; actionsText: string } {
  const actionsText = actionList(actions);
  const prompt = [
    "Build a Dashboard widget for me.",
    "",
    `What I want: ${description.trim() || "(choose something useful from my apps)"}`,
    "",
    "How: pick one action from the attached list (only read-only actions can feed a widget). If you need to see what it returns, call it once. Then call dashboard.widget.add.v1 with a spec like this, so the widget appears on my Dashboard:",
    SPEC_FORMAT,
  ].join("\n");
  return { prompt, actionsText };
}
