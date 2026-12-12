// What a new member gets from an org or workspace template (PTL-49): required apps are installed for them, suggested ones
// are only offered. The editor shows this beside the required/suggested choice, before the template is saved.
import type { TemplateItem } from "./types";

export interface TemplatePreviewRow { packageId: string; name: string; required: boolean; pill: "Required" | "Offered"; line: string }

export function templatePreview(items: Pick<TemplateItem, "packageId" | "required">[], nameOf: (id: string) => string): TemplatePreviewRow[] {
  return items.map((i) => ({
    packageId: i.packageId, name: nameOf(i.packageId), required: i.required,
    pill: i.required ? "Required" : "Offered",
    line: i.required ? "Installed for them" : "Offered, not installed",
  }));
}

const joinNames = (names: string[]) => names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** One line on what a saved template gives a new member (PTL-36, PTL-49): "New members get Team board, and are offered Focus." */
export function templateSummary(items: Pick<TemplateItem, "packageId" | "required">[], nameOf: (id: string) => string): string {
  const get = items.filter((i) => i.required).map((i) => nameOf(i.packageId));
  const offered = items.filter((i) => !i.required).map((i) => nameOf(i.packageId));
  if (!get.length && !offered.length) return "New members get no default apps.";
  if (!offered.length) return `New members get ${joinNames(get)}.`;
  if (!get.length) return `New members are offered ${joinNames(offered)}.`;
  return `New members get ${joinNames(get)}, and are offered ${joinNames(offered)}.`;
}
