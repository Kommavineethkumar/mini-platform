// Labs: generative UI (app setting `labsGenUi`, off by default; Settings › Labs). With `show_ui` the model puts a small
// surface in the chat (a form, a choice, a table the person acts on) and learns what the person did with it. Only a view
// can draw one, so the tool is offered where the platform can wait for an action (`AgentPlatform.surfaceAction`) and
// never to a bot, a sub-agent or a run nobody started by hand. Nothing here touches the DOM: the worker loads it too.
import { basicCatalog, catalogPrompt, createSurfaceStore, isObject, resolve, type ComponentDef, type JsonObject } from "@mini/genui/core";
import type { ToolSpec } from "./types";
import { SHOW_UI_TOOL } from "./virtual-names";

export const MAX_SURFACE_TITLE = 80;
/** The most of a surface's data a "next message" repeats to the model, in characters of JSON. */
export const MAX_ACTION_DATA = 8000;

/** What the person did with a surface. */
export interface SurfaceActed {
  name: string;
  context: JsonObject;
  /** The words on the button they pressed. */
  label?: string;
}

/** A surface as its step keeps it: what was shown and, once the person acted, what they did. */
export interface SurfaceShown {
  surfaceId: string;
  title: string;
  components: ComponentDef[];
  /** As it was shown; once `acted` is set, as it stood when the person acted. */
  dataModel: JsonObject;
  /** The tool call waits for the action. Otherwise the action comes as the person's next message. */
  wait: boolean;
  acted?: SurfaceActed;
  /** A later step of the same run shows this surface again, so this copy was emptied. */
  replaced?: true;
  /** Labs (live drawing): the model is still writing it, or never finished it. There is nothing in it yet but its id. */
  drafting?: true;
}

/** How a wait on a surface ends, as the view reports it. */
export type SurfaceOutcome =
  | { status: "acted"; name: string; context: JsonObject; dataModel: JsonObject; sourceComponentId?: string }
  | { status: "dismissed" };

/** For a surface that is drawn while it is written: the order that lets the person see it grow, and start on it early. */
export const LIVE_ORDER =
  "It is drawn while you write it, so write in this order: title, wait, surfaceId, dataModel, components. Keep dataModel to what the inputs start with; write the rows of a Table and the items of a List in the part itself. In components put \"root\" first, then the parts from top to bottom. In a part put id, component, value, then kind, level, variant or justify, then its words.";

export function surfaceToolSpec(live = false): ToolSpec {
  return {
    name: SHOW_UI_TOOL,
    description: [
      "Show the person a small interactive surface in the chat and learn what they did with it. Use it for a form, a choice among structured options, or a short table or summary they act on. Plain text is better for everything else.",
      'wait true: the call returns {surfaceId, status:"acted", action:{name, context}, dataModel} once they press a Button, so give it one. wait false: it returns at once; end your reply, and their action arrives as their next message.',
      "To change a surface you already showed, pass its surfaceId: components you send replace the ones with the same id, dataModel replaces the data, and anything you leave out stays.",
      ...(live ? [LIVE_ORDER] : []),
      catalogPrompt(),
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: MAX_SURFACE_TITLE, description: "A short heading for the surface." },
        components: { type: "array", items: { type: "object" }, description: "The flat component list." },
        dataModel: { type: "object", description: "The data the components read and the inputs write." },
        wait: { type: "boolean" },
        surfaceId: { type: "string", maxLength: 80, description: "Only to change a surface you already showed." },
      },
      required: ["wait"],
    },
  };
}

/** The line about `show_ui` in the system prompt's list of the loop's own tools. */
export const SURFACE_PROMPT_LINE =
  "- show_ui: show a form, a choice among structured options, or a short table or summary the person acts on, right in the chat. Answer in plain text when a sentence or a list says it as well.";

export interface ShowUiInput {
  surfaceId?: string;
  title?: string;
  components?: unknown[];
  dataModel?: unknown;
  wait: boolean;
}

export function parseShowUi(input: unknown): ShowUiInput | { error: string } {
  if (!isObject(input as never)) return { error: `${SHOW_UI_TOOL} takes an object.` };
  const o = input as Record<string, unknown>;
  if (typeof o.wait !== "boolean") return { error: '"wait" must be true or false.' };
  if (o.title !== undefined && typeof o.title !== "string") return { error: '"title" must be text.' };
  if (o.surfaceId !== undefined && (typeof o.surfaceId !== "string" || !o.surfaceId)) return { error: '"surfaceId" must be the id an earlier call returned.' };
  if (o.components !== undefined && !Array.isArray(o.components)) return { error: '"components" must be a list.' };
  return {
    wait: o.wait,
    ...(o.surfaceId ? { surfaceId: o.surfaceId } : {}),
    ...(o.title?.trim() ? { title: o.title.trim().slice(0, MAX_SURFACE_TITLE) } : {}),
    ...(o.components ? { components: o.components } : {}),
    ...(o.dataModel !== undefined ? { dataModel: o.dataModel } : {}),
  };
}

/** Whether the drawn layout includes a Button. Retained parts outside the root and disabled state are separate concerns. */
export function hasReachableSurfaceButton(components: readonly ComponentDef[]): boolean {
  const byId = new Map(components.map((component) => [component.id, component]));
  const pending = ["root"];
  const visited = new Set<string>();
  while (pending.length) {
    const id = pending.pop();
    if (!id || visited.has(id)) continue;
    visited.add(id);
    const component = byId.get(id);
    if (!component) continue;
    if (component.component === "Button") return true;
    const spec = Object.hasOwn(basicCatalog.components, component.component) ? basicCatalog.components[component.component] : undefined;
    if (!spec) continue;
    for (const [name, { kind }] of Object.entries(spec.props)) {
      const value = component[name];
      if (kind === "child" && typeof value === "string") pending.push(value);
      if (kind === "children" && Array.isArray(value)) {
        for (const child of value) if (typeof child === "string") pending.push(child);
      }
    }
  }
  return false;
}

/**
 * The surface a call leads to, or every reason it cannot be shown. `prior` is the surface the call changes: its
 * components stay unless the call sends the same id again, and its data stays unless the call sends new data.
 */
export function buildSurface(input: ShowUiInput, surfaceId: string, prior?: SurfaceShown): { shown: SurfaceShown } | { errors: string[] } {
  const title = input.title ?? prior?.title;
  const errors: string[] = [];
  if (!title) errors.push('Give the surface a short "title".');
  if (!prior && !input.components?.length) errors.push('"components" is empty. Send the flat component list, with one id "root".');
  if (errors.length || !title) return { errors };
  const store = createSurfaceStore();
  const applied = store.apply({ version: "1.0", createSurface: { surfaceId, components: [...(prior?.components ?? []), ...(input.components ?? [])], dataModel: input.dataModel ?? prior?.dataModel ?? {} } });
  const state = store.get(surfaceId);
  if (!applied.ok || !state) return { errors: applied.ok ? ["The surface could not be read."] : applied.errors };
  const components = [...state.components.values()];
  if (input.wait && !hasReachableSurfaceButton(components)) return { errors: ['With "wait": true the surface needs a Button, or the person has nothing to press.'] };
  return { shown: { surfaceId, title, components, dataModel: state.dataModel, wait: input.wait } };
}

/** What the model reads when a surface was refused: every reason, so one more call can fix them all. */
export function surfaceErrorText(errors: readonly string[]): string {
  return `Nothing was shown. Fix this and call ${SHOW_UI_TOOL} again:\n${errors.map((e) => `- ${e}`).join("\n")}`;
}

/** The words on the component the person pressed, read from the data when the label is bound to it. */
export function pressedLabel(shown: Pick<SurfaceShown, "components">, dataModel: JsonObject, sourceComponentId?: string): string | undefined {
  const label = resolve(shown.components.find((c) => c.id === sourceComponentId)?.label, dataModel);
  return typeof label === "string" && label.trim() ? label.trim().slice(0, 80) : undefined;
}

/** A waited-for action as the tool's result. */
export function actedResult(surfaceId: string, acted: Pick<SurfaceActed, "name" | "context">, dataModel: JsonObject): string {
  return JSON.stringify({ surfaceId, status: "acted", action: { name: acted.name, context: acted.context }, dataModel });
}

/**
 * An action nobody was waiting for, as the person's next message: one plain sentence for the transcript, then the
 * action and the data in the model's terms.
 */
export function actionMessage(shown: Pick<SurfaceShown, "surfaceId" | "title">, acted: SurfaceActed, dataModel: JsonObject): string {
  const data = JSON.stringify(dataModel);
  const detail = [
    `Surface ${shown.surfaceId}, action ${JSON.stringify(acted.name)}`,
    ...(Object.keys(acted.context).length ? [`context ${JSON.stringify(acted.context)}`] : []),
    ...(data === "{}" ? [] : [data.length > MAX_ACTION_DATA ? "data too long to repeat here" : `data ${data}`]),
  ];
  return `I pressed "${acted.label ?? acted.name}" in "${shown.title}".\n(${detail.join(", ")})`;
}

interface SurfaceStepLike { id: string; surface?: SurfaceShown }

/** The newest step of `steps` (oldest first) that still holds surface `surfaceId`. */
export function surfaceStep<S extends SurfaceStepLike>(steps: readonly S[], surfaceId: string): (S & { surface: SurfaceShown }) | undefined {
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s.surface?.surfaceId === surfaceId && !s.surface.replaced) return s as S & { surface: SurfaceShown };
  }
  return undefined;
}

/** For each surface in these runs (oldest first), the id of the step that draws it: the last one that shows it. */
export function drawnSurfaceSteps(runs: readonly { steps: readonly SurfaceStepLike[] }[]): Map<string, string> {
  const drawn = new Map<string, string>();
  for (const run of runs) for (const s of run.steps) if (s.surface && !s.surface.replaced) drawn.set(s.surface.surfaceId, s.id);
  return drawn;
}
