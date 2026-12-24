// Blanks in a form (Labs, `labsFormBlanks`): the field that was gone to, lit on its page while the panel is open. It is a box on
// the page and not words, so it has a light of its own (FieldLight.tsx) and does not use the passage's.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { turnBoxes } from "../study/model";
import type { FieldBox } from "./formFields";
import type { Rotation } from "../core";
import type { LabDeps } from "./useReaderLabs";

export interface LitField { page: number; box: FieldBox }
export interface BlanksApi { lit: LitField | null; go(at: LitField): void; clear(): void }

/** Where the field is with the pages turned by `rotation`. */
export const turned = (box: FieldBox, rotation: Rotation): FieldBox => turnBoxes([box], 0, rotation)[0] ?? box;
/** Room left above and beside a field that is gone to, as a share of the page. */
const ABOVE = 0.14, BESIDE = 0.1;

export function useBlanks(deps: { current: LabDeps }, shown: boolean, generation: number, unlit: () => void): BlanksApi {
  const [lit, setLit] = useState<(LitField & { generation: number }) | null>(null);
  const going = useRef<{ at: LitField; turning: boolean } | null>(null), timer = useRef<ReturnType<typeof setTimeout>>();
  const clear = useCallback(() => { clearTimeout(timer.current); going.current = null; setLit(null); }, []);
  useEffect(() => { if (!shown) clear(); }, [shown, generation]);
  const go = useCallback((at: LitField) => {
    const d = deps.current;
    if (d.session.state.status !== "ready") return;
    d.closeFind();
    unlit(); // one light at a time: a passage gone to from the page goes out
    const turning = d.view() !== "page";
    clearTimeout(timer.current);
    going.current = { at, turning };
    setLit({ ...at, generation: d.session.state.generation });
    // The reading view has words alone: a field is seen on its page.
    if (turning) { d.session.goto(at.page); d.showPages(); }
  }, []);
  useEffect(() => {
    const to = going.current, d = deps.current;
    if (!to || !d.pages.current || d.view() !== "page") return;
    going.current = null;
    const { page, box } = to.at, b = turned(box, d.session.state.rotation);
    const place = () => { d.pages.current?.scrollToPage(page, { x: Math.max(0, b.x - BESIDE), y: Math.max(0, b.y - ABOVE) }); d.observe(page); };
    // Taking over from the reading view, the pages first go to the top of the page once more: this comes after that.
    if (to.turning) timer.current = setTimeout(place, 0); else place();
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  const now = shown && lit?.generation === generation ? lit : null;
  return useMemo(() => ({ lit: now, go, clear }), [now]);
}
