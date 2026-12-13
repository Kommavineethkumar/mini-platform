// Describes template settings only. It does not verify recipient eligibility or installation.
import type { TemplateItem } from "./types";

export interface TemplatePreviewRow { packageId: string; name: string; required: boolean; pill: "Required" | "Suggested"; line: string }

export function templatePreview(items: Pick<TemplateItem, "packageId" | "required">[], nameOf: (id: string) => string): TemplatePreviewRow[] {
  return items.map((i) => ({
    packageId: i.packageId, name: nameOf(i.packageId), required: i.required,
    pill: i.required ? "Required" : "Suggested",
    line: i.required ? "Required by this template" : "Optional in this template",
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
