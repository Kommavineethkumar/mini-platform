// `h(Component, props)` goes straight to the form that fits it. Preact lists its forms for HTML and SVG tags first, and
// TypeScript works each of those out against every attribute a tag can have (about 580 per call) before it turns it down.
// The window's tests make components this way thousands of times, which took `pnpm typecheck` past the memory it is given.
// Nothing is checked less: this is Preact's own last form for a function component, and a call that does not fit it still
// goes on to Preact's list, which has the last word.
import type { Attributes, ComponentChildren, VNode } from "preact";

declare module "preact" {
  export function h<P>(type: (props: P, context?: unknown) => ComponentChildren, props: (Attributes & NoInfer<P>) | null, ...children: ComponentChildren[]): VNode<Attributes & P>;
}
