// Package icons are untrusted. We never inject their markup; we use them as CSS masks so scripts and
// external loads cannot run, and the glyph takes the current text colour in light and dark.

export function svgDataUrl(svg: string): string | undefined {
  let s = svg.trim();
  if (!/^<svg[\s>]/i.test(s) || s.length > 64_000) return undefined;
  // An SVG used as an image must declare its namespace; package icons written for inline use often do not.
  if (!/^<svg[^>]*\sxmlns\s*=/i.test(s)) s = s.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `data:image/svg+xml;utf8,${encodeURIComponent(s)}`;
}

/** True for an icon drawn in `currentColor` and nothing else. As an <img> it has no text colour to take and comes out black, which
    is lost on a dark card, so it is drawn as a mask instead. Any colour of its own, and it stays a picture. */
export function isLineIcon(dataUrl: string): boolean {
  if (!dataUrl.startsWith("data:image/svg+xml;utf8,")) return false;
  const svg = decodeURIComponent(dataUrl.slice("data:image/svg+xml;utf8,".length));
  return /currentColor/i.test(svg) && !/#|<(style|image)\b|\b(fill|stroke|color)\s*[=:]\s*["']?(?!["']?(none|currentColor)\b)/i.test(svg);
}

/** A catalog `icon` is either inline SVG, or a URL/path to one. */
export function iconSource(icon: string | undefined): { kind: "data" | "url"; url: string } | undefined {
  if (!icon) return undefined;
  const d = svgDataUrl(icon);
  if (d) return { kind: "data", url: d };
  if (/^(\/|https?:\/\/)/.test(icon.trim())) return { kind: "url", url: icon.trim() };
  return undefined;
}

const CATEGORY_ICON: Record<string, string> = {
  browser: "globe", agent: "agent", developer: "code", productivity: "note", communication: "mail", data: "db", admin: "org", other: "box",
};
const NAME_ICON: [RegExp, string][] = [
  [/browser/i, "globe"], [/agent/i, "agent"], [/terminal/i, "term"], [/editor/i, "code"], [/note/i, "note"],
  [/portal/i, "org"], [/voice/i, "mic"], [/calendar/i, "cal"], [/board|kanban/i, "kanban"],
];

/** Built-in glyph used when a package has no usable icon. */
export function fallbackIcon(name: string | undefined, category: string | undefined): string {
  for (const [re, ic] of NAME_ICON) if (name && re.test(name)) return ic;
  return CATEGORY_ICON[category ?? "other"] ?? "box";
}
