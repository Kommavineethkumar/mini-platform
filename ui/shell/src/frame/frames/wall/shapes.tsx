// The wall's six shapes (ui/mock/designs/shapes.js:14-21), drawn on a 24-unit grid. Every app wears one; a list row wears the
// shape of the app it belongs to, so a tab and its Browser are both circles. Apps take the shapes in the mock's order (Browser
// circle, Agent clover, Notes squircle, Files arch, Terminal pill, Editor diamond) and cycle past six.
// A departure from the mock: there a tab takes the shape of the app its site is most like (shapes.js:24, a hand-made table of
// the mock's eight sites, code as a diamond, reading as a squircle). The shell has no such kind-of-site data, and a list of
// hosts written here would be a guess about every other site, so a tab keeps its Browser's circle.
import type { JSX } from "preact";

export const SHAPES = ["circle", "clover", "squircle", "arch", "pill", "diamond"] as const;
export type ShapeName = (typeof SHAPES)[number];

const DRAW: Record<ShapeName, JSX.Element> = {
  circle: <circle cx="12" cy="12" r="8.5" />,
  clover: <path d="M8 8a4 4 0 0 1 8 0 4 4 0 0 1 0 8 4 4 0 0 1-8 0 4 4 0 0 1 0-8z" />,
  squircle: <rect x="4" y="4" width="16" height="16" rx="5.5" />,
  arch: <path d="M4.5 20v-8.5a7.5 7.5 0 0 1 15 0V20z" />,
  pill: <rect x="2.5" y="6" width="19" height="12" rx="6" />,
  diamond: <path d="M12 2.8l9.2 9.2-9.2 9.2L2.8 12z" />,
};

/** The shape of the app at `index` among the installed apps; past six they cycle. */
export function shapeAt(index: number): ShapeName {
  const i = Number.isInteger(index) && index >= 0 ? index : 0;
  return SHAPES[i % SHAPES.length] ?? "circle";
}

/** Each app id's shape, by its place in `ids`; an id not listed (an app since removed) is a circle. */
export function shapesOf(ids: readonly string[]): (appId: string | undefined) => ShapeName {
  const at = new Map(ids.map((id, i) => [id, shapeAt(i)]));
  return (appId) => (appId === undefined ? "circle" : at.get(appId) ?? "circle");
}

/** A shape as the mock draws it: an outline in currentColor, filled and turned by the wall's CSS. */
export function Shape({ name, class: cls = "wall-sh" }: { name: ShapeName; class?: string }) {
  return <svg class={cls} viewBox="0 0 24 24" aria-hidden="true" data-shape={name}>{DRAW[name]}</svg>;
}
