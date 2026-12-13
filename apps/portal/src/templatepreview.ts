// Describes template settings only. It does not verify recipient eligibility or installation.
import type { Template, TemplateItem } from "./types";

export interface TemplatePreviewRow { packageId: string; name: string; required: boolean; pill: "Required" | "Suggested"; line: string }

export function templateVersionLabel(version: TemplateItem["version"]): string {
  return version ? `Pinned to ${version}` : "Not pinned";
}

export function templatePreview(items: readonly TemplateItem[], nameOf: (id: string) => string): TemplatePreviewRow[] {
  return items.map((i) => ({
    packageId: i.packageId, name: nameOf(i.packageId), required: i.required,
    pill: i.required ? "Required" : "Suggested",
    line: `${i.required ? "Required by this template" : "Optional in this template"} · ${templateVersionLabel(i.version)}`,
  }));
}

const joinNames = (names: string[]) => names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** Describe the saved configuration without promising delivery. */
export function templateSummary(items: Pick<TemplateItem, "packageId" | "required">[], nameOf: (id: string) => string): string {
  const required = items.filter((i) => i.required).map((i) => nameOf(i.packageId));
  const suggested = items.filter((i) => !i.required).map((i) => nameOf(i.packageId));
  const settings = [
    required.length ? `Required: ${joinNames(required)}.` : "",
    suggested.length ? `Suggested: ${joinNames(suggested)}.` : "",
  ].filter(Boolean);
  return settings.join(" ") || "No default apps configured.";
}

export type SavedRequiredTemplate = Pick<Template, "id" | "name" | "scopeId"> & { scopeKind: "org" | "workspace" };

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** Saved references only, not effective requirements or install eligibility. A partial reply is not an empty list. */
export function savedRequiredTemplates(reply: unknown, org: string, packageId: string, version: string): SavedRequiredTemplate[] {
  const rows = record(reply)?.templates;
  const incomplete = () => new Error("Portal did not confirm the saved template list.");
  if (!Array.isArray(rows)) throw incomplete();
  const matches: SavedRequiredTemplate[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const t = record(row);
    if (!t || t.orgId !== org || typeof t.id !== "string" || !t.id.trim() || seen.has(t.id) ||
      typeof t.name !== "string" || !t.name.trim() || (t.scopeKind !== "org" && t.scopeKind !== "workspace") ||
      typeof t.scopeId !== "string" || !t.scopeId.trim() || (t.scopeKind === "org" && t.scopeId !== org) ||
      !Array.isArray(t.items)) throw incomplete();
    seen.add(t.id);
    let required = false;
    for (const item of t.items) {
      const i = record(item);
      if (!i || typeof i.packageId !== "string" || !i.packageId.trim() || typeof i.required !== "boolean" ||
        (i.version !== undefined && (typeof i.version !== "string" || !i.version.trim()))) throw incomplete();
      if (i.required && i.packageId === packageId && i.version === version) required = true;
    }
    if (required) matches.push({ id: t.id, name: t.name, scopeKind: t.scopeKind, scopeId: t.scopeId });
  }
  return matches;
}
