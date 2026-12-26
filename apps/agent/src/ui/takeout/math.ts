// Maths for a document that leaves the chat: the chat's own drawing (mathText.tsx) written out as HTML text. It makes plain elements
// with a class and words, so that is all that is written; a source it does not know stays as it was typed.
import type { ComponentChildren, VNode } from "preact";
import { escapeHtml } from "../../core/takeout/words";
import { looksLikeMath, mathNodes } from "../mathText";

const TAGS = new Set(["span", "i", "b", "u", "sub", "sup", "em", "strong"]);

function written(node: ComponentChildren): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (Array.isArray(node)) return node.map(written).join("");
  if (typeof node !== "object") return escapeHtml(String(node));
  const { type, props } = node as VNode<{ class?: string; children?: ComponentChildren; style?: unknown }>, inner = written(props?.children);
  if (typeof type !== "string" || !TAGS.has(type)) return inner;
  const columns = /repeat\((\d{1,2}),/.exec(JSON.stringify(props.style ?? ""))?.[1];
  return `<${type}${props.class ? ` class="${escapeHtml(props.class)}"` : ""}${columns ? ` style="grid-template-columns:repeat(${columns},auto)"` : ""}>${inner}</${type}>`;
}

/** `source` with its marks (`$…$`, `$$…$$`, `\(…\)`). Undefined for money, a shell name or what is beyond simple maths. */
export function drawMath(source: string, block: boolean): string | undefined {
  const width = source[0] === "\\" || source.startsWith("$$") ? 2 : 1, body = source.slice(width, -width).trim();
  if (width === 1 && !looksLikeMath(body)) return undefined;
  const nodes = mathNodes(body, block);
  return nodes && written(nodes);
}
