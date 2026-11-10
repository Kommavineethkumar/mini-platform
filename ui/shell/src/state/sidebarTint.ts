export type SidebarTint = "clear" | "orange" | "green" | "blue";

export function sidebarTintFromSettings(settings: Record<string, unknown>): SidebarTint {
  const appearance = settings.appearance;
  const legacy = appearance && typeof appearance === "object" && !Array.isArray(appearance)
    ? (appearance as Record<string, unknown>).sidebarTint : undefined;
  const value = settings["appearance.sidebarTint"] ?? legacy;
  return value === "orange" || value === "green" || value === "blue" ? value : "clear";
}
