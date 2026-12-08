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
