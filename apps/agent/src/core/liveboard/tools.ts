// Live board: the two tools the model gets while a board is being drawn. Offered only then, so with the feature off the
// tool list is what it always was.
import { FILM_MAX, MAX, sceneSchema } from "@mini/boardkit";
import type { ToolSpec } from "../types";
import { BOARD_DRAW_TOOL, BOARD_EXPLAIN_TOOL, BOARD_OPEN_TOOL, BOARD_RESPOND_TOOL } from "../virtual-names";
import { DRAWABLE } from "./doc";
import { MAX_DETAIL_LINES, MAX_SIDE_ITEMS, MAX_STEPS, MAX_TEXT } from "./types";

const ID = { type: "string", maxLength: 200 };
const TEXT = { type: "string", maxLength: MAX_TEXT };

/** The one tool a chat on Chat has: the person's own words are the switch. */
export const openSpec = (): ToolSpec => ({
  name: BOARD_OPEN_TOOL,
  description: `Moves this chat to Canvas, Mini's whiteboard beside the chat, so that you can draw there with ${BOARD_DRAW_TOOL}, which you have right after. Call it only when the person asks for a drawing, sketch, diagram or picture, or to use the canvas, board or whiteboard. Never because you think a picture would help.`,
  inputSchema: { type: "object", properties: {} },
});

/**
 * Said with the Canvas app's own tools, once the model has asked for them: they only read, and a model that finds nothing else
 * there tells the person that Canvas cannot be drawn on. `none`: a run with the lab on that cannot start a board.
 */
export function drawHint(state: "draw" | "open" | "none" | "helper" | "off"): string {
  const how = {
    draw: `To draw on Canvas, use ${BOARD_DRAW_TOOL}, which you already have.`,
    open: `To draw on Canvas because the person asked for it, call ${BOARD_OPEN_TOOL}, which you already have.`,
    none: "This run cannot draw: the person has to move this chat's Chat | Canvas switch, above the message box, to Canvas.",
    helper: "A helper cannot draw on Canvas: say in your answer what to draw, and the agent that started you can draw it.",
    off: "To let you draw, the person turns on Live board in Settings › Advanced › Labs and asks again.",
  }[state];
  return `The Canvas app's tools here only read. ${how}`;
}

export function boardSpecs(o: { respond: boolean }): ToolSpec[] {
  const specs: ToolSpec[] = [
    {
      name: BOARD_DRAW_TOOL,
      description:
        "Draw on Canvas: how something works, a flow, an architecture, a lesson, or your thinking on the task, as cards and links on the board beside the chat, where the person (and on a shared board their teammates) watch and can edit it. After the first drawing, send only what changes. board: the whole picture of the work as cards (goal, parts, links, checks, thinking), or only what changed in it. Steps of your plan or checklist are drawn for you and follow those tools; use this to add steps of your own, expand a step with what you did or found (detail), reorder, mark why a step changed (changed), put the cursor on the step you are on (focus), post an idea beside the flow (ideas), record something outside the task (noticed), or link a step to another task's board (links). Never put secrets on the board.",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: 120 },
          board: {
            type: "object",
            description: "The picture, as the board guide describes it. Cards are matched by id. A mistake comes back in words and changes nothing.",
            properties: {
              goal: { type: "string", maxLength: MAX.goal },
              decision: { type: "object" },
              picture: { type: "object", properties: { title: { type: "string" }, parts: { type: "array", items: { type: "object" } }, links: { type: "array", items: { type: "array", items: { type: "string" } } } } },
              checks: { type: "object", properties: { title: { type: "string" }, items: { type: "array", items: { type: "object" } } } },
              thinking: { type: "array", items: { type: "object" } },
              order: { type: "array", items: { type: "string" } },
            },
          },
          steps: {
            type: "array",
            maxItems: MAX_STEPS,
            items: {
              type: "object",
              properties: {
                id: { ...ID, description: "An existing step's id to change it, or a new id to add one." },
                text: TEXT,
                status: { type: "string", enum: [...DRAWABLE] },
                after: { type: "array", items: ID, description: "Ids of the steps this one follows. Omit to follow the previous step." },
                detail: { type: "array", maxItems: MAX_DETAIL_LINES, items: TEXT, description: "Lines shown when the step is expanded: files touched, commands run, what was found." },
                expanded: { type: "boolean" },
                changed: { ...TEXT, description: "Why this step changed, shown as a 'Changed because' mark." },
                remove: { type: "boolean", description: "Remove a step you added (a plan or checklist step is marked skipped instead)." },
              },
              required: ["id"],
            },
          },
          order: { type: "array", maxItems: MAX_STEPS, items: ID, description: "Step ids in the order to draw them." },
          ideas: { type: "array", maxItems: MAX_SIDE_ITEMS, items: { type: "object", properties: { id: ID, text: TEXT, from: { type: "string", maxLength: 80 } }, required: ["text"] } },
          noticed: { type: "array", maxItems: MAX_SIDE_ITEMS, items: { type: "object", properties: { id: ID, text: TEXT }, required: ["text"] } },
          links: {
            type: "array",
            maxItems: MAX_SIDE_ITEMS,
            items: { type: "object", properties: { from: ID, toTask: ID, toStep: ID, label: { type: "string", maxLength: 80 } }, required: ["from", "toTask"] },
          },
          focus: { ...ID, description: "The step you are working on now." },
        },
      },
    },
  ];
  if (o.respond) {
    specs.push({
      name: BOARD_EXPLAIN_TOOL,
      description:
        "Explain the board to the person, scene by scene, so they can follow the work and how it is done underneath. They watch it like a short film or read it as an article. scenes: a list, each with one or two plain sentences in say. Mini moves the view and draws. answer: your reply to something the person said to the board. Call it with nothing to read the guide.",
      inputSchema: {
        type: "object",
        properties: {
          scenes: { type: "array", maxItems: FILM_MAX.scenes, items: sceneSchema() },
          answer: { type: "string", maxLength: FILM_MAX.answer, description: "One to three sentences, shown on the board." },
          show: { type: "array", items: { type: "string" }, description: "With answer: ids of the cards it is about." },
          replace: { type: "boolean", description: "true: these scenes take the place of all earlier ones." },
        },
      },
    }, {
      name: BOARD_RESPOND_TOOL,
      description:
        "Answer one edit a person made on the board. Who made it does not decide the answer: judge whether it is the right thing to do for the task. follow: sound and inside the task (then redraw the flow). decline: unsound; give the reason, which is pinned to their edit. owner: sound but outside the task, or hard to undo; the task's owner decides. later: you will answer it at a natural pause (it must be answered before the task finishes and before any step that cannot be undone).",
      inputSchema: {
        type: "object",
        properties: {
          edit: { ...ID, description: "The edit's id from the board changes block." },
          verdict: { type: "string", enum: ["follow", "decline", "owner", "later"] },
          reason: { type: "string", maxLength: 500, description: "Required with decline and owner." },
          step: { ...ID, description: "With follow, for a shape they added: the step that takes it over. Omit to add it as a new step." },
        },
        required: ["edit", "verdict"],
      },
    });
  }
  return specs;
}
