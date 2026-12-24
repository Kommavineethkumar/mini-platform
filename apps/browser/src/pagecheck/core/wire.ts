// What the page side (page/agent.js) and the app say to each other. A page can change any answer, so every reply that is kept or
// acted on goes through a cleaner first (locate.ts `cleanTarget`, steps.ts `cleanEvent`).
export type PageOp =
  | "hello" | "record" | "drain" | "stop" | "pick" | "picked" | "unpick" | "look" | "on" | "has" | "near" | "heading" | "masks" | "mark" | "ours" | "done";

export interface PageReply<T> { doc: string; url: string; out: T; error?: string }

export interface Box { x: number; y: number; w: number; h: number }

/** One way to find an element again. `of` is how many it found when it was recorded and `n` which of them it was. */
export type Locator =
  & { value: string; of: number; n: number }
  & ({ by: "testid"; attr: string } | { by: "role"; role: string } | { by: "row"; role: string; row: string } | { by: "label" } | { by: "placeholder" } | { by: "id" } | { by: "text"; tag: string } | { by: "css" });
export type LocatorKind = Locator["by"];

/** An element a step is about: what it was called and every way to find it again, best first. */
export interface Target { role: string; tag: string; type?: string; name: string; locators: Locator[] }

/** What the page says about the one element a locator means now. `key` names it in the page until the document goes. */
export interface Facts { key: number; name: string; role: string; tag: string; box: Box; off?: boolean; readonly?: boolean }
export interface Hit { all: number; seen: number; at: Facts | null }
export interface LookReply { ready: boolean; quiet: number; person: boolean; hits: Hit[] }
export interface NearName { role: string; name: string }
