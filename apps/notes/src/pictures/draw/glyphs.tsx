// The signs of the drawing tools that the kit has none for, drawn as its icons are (24 by 24, one line).
import type { ComponentChildren } from "preact";
import { Icon } from "@mini/kit";

const LINES: Record<string, ComponentChildren> = {
  pen: <path d="M4 20l1.2-4.6L16.4 4.2a1.7 1.7 0 0 1 2.4 0l1 1a1.7 1.7 0 0 1 0 2.4L8.6 18.8 4 20zM14.5 6.1l3.4 3.4" />,
  mark: <><path d="M9 12.5l7.6-8.2a1.6 1.6 0 0 1 2.3 0l1 1a1.6 1.6 0 0 1 0 2.3L11.7 15M9 12.5L11.7 15M9 12.5l-2.3 3 2 2 3-2.5" /><path d="M3.5 20.5h17" stroke-width="2.6" /></>,
  eraser: <><path d="M8.2 19.5l-4-4a1.7 1.7 0 0 1 0-2.4l8.3-8.3a1.7 1.7 0 0 1 2.4 0l4.6 4.6a1.7 1.7 0 0 1 0 2.4l-7.7 7.7H8.2z" /><path d="M8.4 8.9l7 7M11 19.5h9" /></>,
  line: <path d="M5 19L19 5" />,
  arrow: <path d="M5 19L19 5M10.5 5H19v8.5" />,
  rect: <rect x="4" y="6" width="16" height="12" rx="1.5" />,
  ellipse: <ellipse cx="12" cy="12" rx="8.5" ry="6.5" />,
  fill: <><rect x="4" y="6" width="16" height="12" rx="1.5" fill="currentColor" fill-opacity=".28" /></>,
};
const KIT = { select: "cursor", text: "text", hand: "hand" } as const;

export function Glyph({ name, size = 17 }: { name: string; size?: number }) {
  if (name in KIT) return <Icon name={KIT[name as keyof typeof KIT]} size={size} />;
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{LINES[name]}</svg>;
}
