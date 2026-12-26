import { visualRuntime } from "./visualRuntime";
import type { Draft } from "./types";
export const BLOCKS = [
  "Hero",
  "Card",
  "Metric",
  "Button",
  "Form",
  "List",
  "Chart",
  "Trigger",
  "Condition",
  "AI Step",
  "Handoff",
] as const;
export type BlockKind = (typeof BLOCKS)[number];
export interface VisualBlock {
  id: string;
  kind: BlockKind;
  text: string;
  color: string;
  padding: number;
  align: "left" | "center" | "right";
  action?: string;
  input?: Record<string, unknown>;
}
export interface VisualProject {
  intent: "app" | "skill" | "bot";
  blocks: VisualBlock[];
  inputs: string;
  instructions: string;
  examples: string;
  persona: string;
  triggers: string;
  tools: string;
  handoffs: string;
}
export interface InstalledAction {
  id: string;
  title: string;
  appName: string;
  sideEffect?: string;
  input?: Record<string, unknown>;
  /** What the action is for, how it is answered (`worker` or `ui`) and what it returns: read by core/app/crossApp.ts. */
  description?: string;
  handler?: string;
  output?: Record<string, unknown>;
}
export const uniqueId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const block = (kind: BlockKind): VisualBlock => ({
  id: uniqueId(),
  kind,
  text: kind === "Hero" ? "Make something useful" : kind,
  color: "#7770d9",
  padding: 20,
  align: "left",
});
export function visualOf(draft: Draft): VisualProject {
  return (
    draft.visual ?? {
      intent: "app",
      blocks: [block("Hero"), block("Card"), block("Button")],
      inputs: "What should the person provide?",
      instructions: draft.description,
      examples: "",
      persona: "Be helpful, clear and ask before taking action.",
      triggers: "When someone sends a message",
      tools: "",
      handoffs: "Ask a person when unsure",
    }
  );
}
export function reviveVisual(value: unknown): VisualProject | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    !("intent" in value) ||
    !("blocks" in value)
  )
    return undefined;
  if (
    value.intent !== "app" &&
    value.intent !== "skill" &&
    value.intent !== "bot"
  )
    return undefined;
  if (!Array.isArray(value.blocks)) return undefined;
  const blocks: VisualBlock[] = [];
  for (const item of value.blocks) {
    if (
      !item ||
      typeof item !== "object" ||
      typeof item.id !== "string" ||
      !BLOCKS.includes(item.kind) ||
      typeof item.text !== "string"
    )
      continue;
    blocks.push({
      id: item.id,
      kind: item.kind,
      text: item.text,
      color: /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : "#7770d9",
      padding:
        typeof item.padding === "number"
          ? Math.max(0, Math.min(100, item.padding))
          : 20,
      align:
        item.align === "center" || item.align === "right" ? item.align : "left",
      ...(typeof item.action === "string" ? { action: item.action } : {}),
      ...(item.input &&
      typeof item.input === "object" &&
      !Array.isArray(item.input)
        ? { input: item.input }
        : {}),
    });
  }
  const text = (key: string) =>
    key in value && typeof Reflect.get(value, key) === "string"
      ? String(Reflect.get(value, key))
      : "";
  return {
    intent: value.intent,
    blocks,
    inputs: text("inputs"),
    instructions: text("instructions"),
    examples: text("examples"),
    persona: text("persona"),
    triggers: text("triggers"),
    tools: text("tools"),
    handoffs: text("handoffs"),
  };
}
/** Visual edits compile into the files used by export and interactive preview. */
export function applyVisual(draft: Draft, visual: VisualProject): Draft {
  // A draft is a visual project or an html app, never both (core/app/history.ts `withApp`).
  if (draft.app) throw new Error("This draft is an html app, so the visual studio cannot change it.");
  const skill = `---\nname: ${
    draft.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "my-skill"
  }\ndescription: ${draft.description.replace(/[\r\n]/g, " ")}\n---\n\n# Inputs\n${visual.inputs}\n\n# Instructions\n${visual.instructions}\n\n# Examples\n${visual.examples}\n`;
  const bot = JSON.stringify(
    {
      schema: "mini.bot-pack/v1",
      bots: [
        {
          id: "my-bot",
          title: draft.name,
          identity: {
            tagline: draft.description.replace(/\s+/g, " ").trim().slice(0, 80),
            greeting: `Hi, I'm ${draft.name}. How can I help?`.slice(0, 600),
            starters: ["What can you help with?"],
            look: { seed: draft.name.trim().slice(0, 64) || "my-bot" },
          },
          persona: { preset: "custom", instructions: visual.persona },
          skills: visual.tools
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          triggers: [
            {
              id: "message",
              kind: "mention",
              label: visual.triggers,
              enabled: true,
            },
          ],
          handoffs: [
            {
              id: "human",
              on: "escalation",
              instruction: visual.handoffs,
              targetBotTitle: "A person",
            },
          ],
        },
      ],
    },
    null,
    2,
  );
  const view = `import {h,render} from "preact";\nimport {useState} from "preact/hooks";\nimport {mini} from "@mini/sdk";\nimport "@mini/kit";\nimport "./styles.css";\n(${visualRuntime.toString()})(${JSON.stringify(visual.blocks)},mini,h,render,useState);\n`;
  const connection = visual.blocks.find(
    (b) => b.action && ["Metric", "List", "Chart"].includes(b.kind),
  );
  // ctx.invoke appears in the worker only when a block is connected to an action: usedCapabilities reads the text, so a call that is
  // never made would demand an "actions.invoke" permission the draft does not (and need not) ask for.
  const fetchData = connection?.action
    ? `await ctx.invoke(${JSON.stringify(connection.action)},${JSON.stringify(connection.input ?? {})})`
    : "null";
  const worker = `export default {"studio.widget.v1":async(input,ctx)=>{const data=${fetchData};return data&&typeof data==="object"&&typeof data.kind==="string"?data:{kind:"markdown",markdown:data===null?${JSON.stringify(draft.name)}:JSON.stringify(data)};}};`;
  return {
    ...draft,
    visual,
    surfaces:
      visual.intent === "skill"
        ? ["skill"]
        : visual.intent === "bot"
          ? ["skill", "bot"]
          : draft.surfaces.includes("widget")
            ? ["main", "widget"]
            : ["main"],
    capabilities: visual.blocks.some((b) => b.action)
      ? [
          ...draft.capabilities.filter((c) => c.id !== "actions.invoke"),
          {
            id: "actions.invoke",
            reason:
              "Run the installed app actions you connect in the visual studio.",
          },
        ]
      : draft.capabilities,
    files: { ...draft.files, view, skill, bot, worker },
  };
}

/** One file the canvas writes, as the Visual studio's code panel shows it. */
export interface GeneratedFile { name: string; text: string }

/**
 * BLD-06: the files the canvas generates for what is being made, exactly as `applyVisual` writes them (an app: its view and worker;
 * a skill: SKILL.md; a bot: the bot pack and the skill it follows). Pure: the panel recomputes it on every canvas change.
 */
export function generatedFiles(draft: Draft, visual: VisualProject = visualOf(draft)): GeneratedFile[] {
  const f = applyVisual(draft, visual).files;
  if (visual.intent === "skill") return [{ name: "skills/SKILL.md", text: f.skill }];
  if (visual.intent === "bot") return [{ name: "bot.json", text: f.bot }, { name: "skills/SKILL.md", text: f.skill }];
  return [{ name: "src/main.tsx", text: f.view }, { name: "src/worker.ts", text: f.worker }];
}
