// The light on a form field that was gone to from "Blanks in this form" (Labs, `labsFormBlanks`), laid over its page.
import type { Rotation } from "../core";
import type { PageBox } from "../view/layout";
import { turned, type LitField } from "./useBlanks";

export function FieldLight({ at, box, rotation }: { at: LitField; box: PageBox; rotation: Rotation }) {
  const b = turned(at.box, rotation);
  return <div class="field-lit" aria-hidden="true" style={{ left: `${box.x + b.x * box.w}px`, top: `${box.y + b.y * box.h}px`, width: `${b.w * box.w}px`, height: `${b.h * box.h}px` }} />;
}
