// The buttons a person made in Recipes, as Recipes lists them (`recipes.buttons.list.v1`), and the id each has as a row of the
// command bar. Pure: buttons.ts reads and runs them.
import * as MINI from "@mini/types/appIds";

export interface ButtonInput { name: string; label: string; type: string; required?: boolean; default?: string; options?: string[]; placeholder?: string; multiline?: boolean }
export interface ButtonStep { label: string; app?: string; asks?: "first" | "question" }
export interface ButtonRow { id: string; title: string; description?: string; icon: string; tone: string; inputs: ButtonInput[]; steps: ButtonStep[]; agent?: boolean; needs?: string[]; get?: string }

/** The start of a button's row in the bar; its recipe's id follows. A command of an app has no full stop in its id. */
export const BUTTON_ROW = `launch:${MINI.recipes}/button.`;
export const buttonRowId = (id: string): string => BUTTON_ROW + id;

export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** What Recipes answered, read; one that is not a button is left out. */
export function readButtons(out: unknown): ButtonRow[] {
  return list(obj(out).buttons).flatMap((v) => {
    const b = obj(v), id = text(b.id), title = text(b.title).trim();
    if (!id || !title) return [];
    return [{
      id, title, icon: text(b.icon) || "zap", tone: text(b.tone) || "blue", ...(text(b.description) ? { description: text(b.description) } : {}),
      inputs: list(b.inputs).flatMap((i) => (text(obj(i).name) ? [obj(i) as unknown as ButtonInput] : [])), steps: list(b.steps).map((s) => ({ ...obj(s), label: text(obj(s).label) || "A step" }) as ButtonStep),
      ...(b.agent === true ? { agent: true } : {}), ...(list(b.needs).length ? { needs: list(b.needs).map(String) } : {}), ...(text(b.get) ? { get: text(b.get) } : {}),
    }];
  });
}

