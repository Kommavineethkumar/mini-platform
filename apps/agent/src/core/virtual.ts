// The loop's own tools: a checklist the model keeps (H19), questions to the person (H32), and sub-agents (H19).
// They are not Mini actions: the loop handles them. Everything a sub-agent or an answer leads to still goes through the
// dispatcher, so mode, rules and approvals are the host's.
import type { AskQuestion, TodoItem, ToolSpec, WaitFor } from "./types";

export const TODO_TOOL = "todo";
export const ASK_TOOL = "ask_user";
export const DELEGATE_TOOL = "delegate";
export const ACTIVATE_TOOLS = "activate_tools";
export const ESCALATE_MODEL = "escalate_model";
export const BOT_STATE_SET = "bot_state_set";
export const FINISH_QUIET_CHECK = "finish_quiet_check";
export const VIRTUAL_TOOLS = new Set([TODO_TOOL, ASK_TOOL, DELEGATE_TOOL, ACTIVATE_TOOLS, ESCALATE_MODEL, BOT_STATE_SET, FINISH_QUIET_CHECK]);

export const MAX_TODO = 20;
const MAX_TODO_TEXT = 200;
export const MAX_CHOICES = 6;
const WAIT_KINDS: WaitFor["kind"][] = ["sign-in", "mfa", "captcha", "other"];

export interface VirtualSpecOptions {
  ask: boolean;
  delegate: boolean;
  activate?: boolean;
  escalate?: boolean;
  bot?: boolean;
}

export function virtualSpecs(o: VirtualSpecOptions): ToolSpec[] {
  const specs: ToolSpec[] = [
    {
      name: TODO_TOOL,
      description:
        "Keep a short checklist for a task with several steps. Send the whole list every time you change it; mark one item in_progress while you work on it and done when it is finished. The person sees it above the message box. Skip it for simple requests.",
      inputSchema: {
        type: "object",
        properties: {
          items: {
            type: "array",
            maxItems: MAX_TODO,
            items: {
              type: "object",
              properties: { text: { type: "string", maxLength: MAX_TODO_TEXT }, status: { type: "string", enum: ["pending", "in_progress", "done"] } },
              required: ["text", "status"],
            },
          },
        },
        required: ["items"],
      },
    },
  ];
  if (o.ask) {
    specs.push({
      name: ASK_TOOL,
      description:
        "Ask the person a question and wait for the answer, without ending the task. Use it when you need a choice or a fact only they have. Never ask for a password or a code: if they must sign in, pass a code, or solve a captcha in a tab, set waitFor and they do it themselves, then press Done. Their answer is their own words.",
      inputSchema: {
        type: "object",
        properties: {
          question: { type: "string", maxLength: 600 },
          choices: { type: "array", maxItems: MAX_CHOICES, items: { type: "string", maxLength: 80 }, description: "Short answers to pick from." },
          allowText: { type: "boolean", description: "Let them type an answer too (default true when there are no choices)." },
          waitFor: {
            type: "object",
            description: "Wait while the person finishes something in a tab.",
            properties: { kind: { type: "string", enum: WAIT_KINDS }, tabId: { type: "string" } },
            required: ["kind"],
          },
        },
        required: ["question"],
      },
    });
  }
  if (o.delegate) {
    specs.push({
      name: DELEGATE_TOOL,
      description:
        "Hand a self-contained sub-task to a sub-agent that starts with a clean context (it sees only this text) and returns a short report. Use it to keep long reading or searching out of your own context. It has the same tools and the same limits as you. Write the task so it can be done without the conversation.",
      inputSchema: {
        type: "object",
        properties: {
          task: { type: "string", minLength: 1, maxLength: 8000, description: "What to do and what the report should contain." },
          model: { type: "string", description: "Another model id to use for the sub-task (optional)." },
          mode: { type: "string", enum: ["read", "ask", "full"], description: "Permission mode for the sub-agent; it cannot be looser than yours." },
          maxSteps: { type: "integer", minimum: 1, maximum: 50 },
          skill: { type: "string", description: "Optional /skill name whose instructions should be included for the sub-agent." },
        },
        required: ["task"],
      },
    });
  }
  if (o.activate) {
    specs.push({ name: ACTIVATE_TOOLS, description: "Load full schemas for additional tool namespaces. Use names from the catalog note.", inputSchema: { type: "object", properties: { namespaces: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 32 } }, required: ["namespaces"] } });
  }
  if (o.escalate) {
    specs.push({ name: ESCALATE_MODEL, description: "Switch subsequent model steps from the triage model to the primary model when the task needs more capability.", inputSchema: { type: "object", properties: { reason: { type: "string", minLength: 1, maxLength: 500 } }, required: ["reason"] } });
  }
  if (o.bot) {
    specs.push({ name: BOT_STATE_SET, description: "Persist a small JSON state patch for this bot's next run.", inputSchema: { type: "object", properties: { patch: { type: "object" } }, required: ["patch"] } });
    specs.push({ name: FINISH_QUIET_CHECK, description: "Finish a routine bot check without adding its prompt or no-op turns to chat history. Use when there is nothing that needs the person's attention.", inputSchema: { type: "object", properties: { summary: { type: "string", minLength: 1, maxLength: 1000 }, statePatch: { type: "object" } }, required: ["summary"] } });
  }
  return specs;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The list from a `todo` call, or the problem in plain words. */
export function parseTodo(input: unknown): { items: TodoItem[] } | { error: string } {
  const raw = isRecord(input) ? input.items : undefined;
  if (!Array.isArray(raw)) return { error: "items must be a list of {text, status}." };
  const items: TodoItem[] = [];
  for (const r of raw.slice(0, MAX_TODO)) {
    if (!isRecord(r) || typeof r.text !== "string" || !r.text.trim()) return { error: "Each item needs text." };
    const status = r.status === "done" || r.status === "in_progress" ? r.status : "pending";
    items.push({ text: r.text.replace(/\s+/g, " ").trim().slice(0, MAX_TODO_TEXT), status });
  }
  return { items };
}

export function todoLine(items: TodoItem[]): string {
  const done = items.filter((i) => i.status === "done").length;
  const cur = items.find((i) => i.status === "in_progress");
  return items.length ? `${done} of ${items.length} done${cur ? `; now: ${cur.text}` : ""}` : "Empty checklist.";
}

/** Text for the system prompt when a chat already has an unfinished checklist. */
export function todoBlock(items: TodoItem[] | undefined): string {
  if (!items?.length || items.every((i) => i.status === "done")) return "";
  return ["Your checklist from earlier in this chat (update it with the todo tool):", ...items.map((i) => `- [${i.status === "done" ? "x" : i.status === "in_progress" ? "~" : " "}] ${i.text}`)].join("\n");
}

/** Never let a question carry a request for a secret: the wait path is for sign-ins (CONTRACT § 4). */
const SECRET_ASK = /\b(your\s+)?(password|passcode|pin\b|one[-\s]time\s+(code|password)|2fa\s+code|verification\s+code|security\s+code|cvv|api\s*key|secret)\b/i;

export interface ParsedAsk {
  q: AskQuestion;
  /** choice id → label, to turn the answer back into words for the model. */
  labels: Map<string, string>;
}

export function parseAsk(input: unknown): ParsedAsk | { error: string } {
  if (!isRecord(input) || typeof input.question !== "string" || !input.question.trim()) return { error: "question is required." };
  const prompt = input.question.replace(/\s+/g, " ").trim().slice(0, 600);
  if (SECRET_ASK.test(prompt)) {
    return { error: "Do not ask the person to type a password, code or key into the chat. If they have to sign in or pass a check, use waitFor so they do it in the tab themselves, then continue." };
  }
  const labels = new Map<string, string>();
  const choices: { id: string; label: string }[] = [];
  if (Array.isArray(input.choices)) {
    for (const c of input.choices.slice(0, MAX_CHOICES)) {
      if (typeof c !== "string" || !c.trim()) continue;
      const id = `c${choices.length + 1}`;
      const label = c.replace(/\s+/g, " ").trim().slice(0, 80);
      choices.push({ id, label });
      labels.set(id, label);
    }
  }
  let waitFor: WaitFor | undefined;
  if (isRecord(input.waitFor)) {
    const kind = WAIT_KINDS.includes(input.waitFor.kind as WaitFor["kind"]) ? (input.waitFor.kind as WaitFor["kind"]) : "other";
    waitFor = { kind, ...(typeof input.waitFor.tabId === "string" && input.waitFor.tabId ? { tabId: input.waitFor.tabId.slice(0, 80) } : {}), ...(typeof input.waitFor.appId === "string" ? { appId: input.waitFor.appId.slice(0, 100) } : {}) };
  }
  const allowText = typeof input.allowText === "boolean" ? input.allowText : choices.length === 0 && !waitFor;
  return { q: { prompt, ...(choices.length ? { choices } : {}), allowText, ...(waitFor ? { waitFor } : {}) }, labels };
}

/** The tool result for an answer: the person's words, not wrapped as untrusted (CONTRACT § 4). */
export function answerText(p: ParsedAsk, a: { choiceId?: string; text?: string }): string {
  const label = a.choiceId ? p.labels.get(a.choiceId) : undefined;
  const text = a.text?.trim();
  if (p.q.waitFor && !label && !text) return "The person says they are done. Read the page again to check, then continue.";
  if (label && text) return `The person chose "${label}" and added: ${text}`;
  if (label) return `The person chose "${label}".`;
  if (text) return `The person answered: ${text}`;
  return "The person answered without any text.";
}

export const WAIT_LABEL: Record<WaitFor["kind"], string> = {
  "sign-in": "sign in",
  mfa: "finish the verification step",
  captcha: "solve the check",
  other: "finish something",
};
