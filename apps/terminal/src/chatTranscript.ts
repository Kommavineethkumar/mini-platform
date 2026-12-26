// The Chat view's better source for Claude Code: the conversation file the CLI keeps (`~/.claude/projects/<dir>/<id>.jsonl`),
// read from its tail and turned into chat items. Pure (no DOM, no SDK, no files), so it is unit-tested.
// The file belongs to another program and may change shape: every reader here treats odd input as "nothing to show".

import { CHAT_MAX_ITEMS, type ChatItem } from "./chat-view";

/** Longest tool label and tool output kept. */
const LABEL_MAX = 160;
const DETAIL_MAX = 4000;
const MORE = "… (more in the terminal)";

/** Text the CLI writes into user turns for itself: never something the person said. */
const CHATTER = ["<command-name>", "<local-command-stdout>", "<local-command-caveat>", "<system-reminder>", "<bash-input>", "<bash-stdout>", "<task-notification>"];
const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;

/** The input field that says most about a tool call. */
const TELLING: Record<string, string> = {
  Bash: "command",
  Read: "file_path",
  Edit: "file_path",
  Write: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "file_path",
  Grep: "pattern",
  Glob: "pattern",
  WebFetch: "url",
  WebSearch: "query",
  Task: "description",
  Agent: "description",
  Skill: "skill",
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** `Name(summary)` on one line, or just `Name` when the input says nothing. */
function toolLabel(name: unknown, input: unknown): string {
  const n = typeof name === "string" && name.trim() ? name.trim() : "Tool";
  let summary = "";
  if (isRecord(input)) {
    const key = Object.hasOwn(TELLING, n) ? TELLING[n] : undefined;
    const told = key ? input[key] : undefined;
    if (typeof told === "string" && told.trim()) summary = told;
    else summary = Object.values(input).find((v): v is string => typeof v === "string" && v.trim() !== "") ?? "";
  }
  summary = summary.replace(/\s+/g, " ").trim();
  const label = summary ? `${n}(${summary})` : n;
  return label.length > LABEL_MAX ? label.slice(0, LABEL_MAX - 1) + "…" : label;
}

/** What a tool gave back, as text: a string, or text blocks (pictures become `[image]`). */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const b of content) {
    if (!isRecord(b)) continue;
    if (b.type === "text" && typeof b.text === "string") parts.push(b.text);
    else if (b.type === "image") parts.push("[image]");
  }
  return parts.join("\n");
}

function toolDetail(content: unknown, isError: boolean): string {
  let d = resultText(content).replace(REMINDER, "").trim();
  if (isError && !d.startsWith("Error")) d = d ? "Error: " + d : "Error";
  if (d.length > DETAIL_MAX) d = d.slice(0, DETAIL_MAX).trimEnd() + "\n" + MORE;
  return d;
}

/** Tail of a Claude Code conversation file → chat items, oldest first. Never throws; lines it cannot read are skipped. */
export function parseClaudeJsonl(lines: string): ChatItem[] {
  try {
    return parse(typeof lines === "string" ? lines : "");
  } catch {
    return [];
  }
}

function parse(lines: string): ChatItem[] {
  const items: ChatItem[] = [];
  const tools = new Map<string, ChatItem>();

  const said = (raw: string) => {
    const t = raw.replace(REMINDER, "").trim();
    if (!t) return;
    if (t.startsWith("[Request interrupted")) {
      items.push({ kind: "note", text: "Stopped", detail: "" });
      return;
    }
    if (CHATTER.some((c) => t.startsWith(c))) return;
    items.push({ kind: "user", text: t, detail: "" });
  };

  for (const line of lines.split("\n")) {
    if (!line.trim()) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // the first line of a tail is often cut off mid-way
    }
    if (!isRecord(entry) || (entry.type !== "user" && entry.type !== "assistant")) continue;
    if (entry.isSidechain === true || entry.isMeta === true) continue;
    const message = entry.message;
    if (!isRecord(message)) continue;
    const content = message.content;

    if (entry.type === "user") {
      if (typeof content === "string") said(content);
      else if (Array.isArray(content)) {
        for (const b of content) {
          if (!isRecord(b)) continue;
          if (b.type === "text" && typeof b.text === "string") said(b.text);
          else if (b.type === "tool_result" && typeof b.tool_use_id === "string") {
            const tool = tools.get(b.tool_use_id);
            if (tool) tool.detail = toolDetail(b.content, b.is_error === true);
          }
        }
      }
      continue;
    }

    const blocks: unknown[] = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
    let open: ChatItem | null = null; // the text item that the next text block of this entry joins
    for (const b of blocks) {
      if (!isRecord(b)) continue;
      if (b.type === "text" && typeof b.text === "string") {
        const t = b.text.trim();
        if (!t) continue;
        if (open) open.text += "\n\n" + t;
        else {
          open = { kind: "assistant", text: t, detail: "" };
          items.push(open);
        }
      } else if (b.type === "tool_use") {
        open = null;
        const tool: ChatItem = { kind: "tool", text: toolLabel(b.name, b.input), detail: "" };
        items.push(tool);
        if (typeof b.id === "string") tools.set(b.id, tool);
      }
      // thinking and anything newer: not shown
    }
  }

  return items.filter((i) => i.text !== "").slice(-CHAT_MAX_ITEMS);
}
