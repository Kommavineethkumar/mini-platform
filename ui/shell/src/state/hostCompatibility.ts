import type { ShellApp } from "../api/client";

/** A previously enabled install blocked on this Mini keeps its workspace position, but must not mount. */
export function blockedHostNotice(app: ShellApp | undefined): string | undefined {
  if (app?.enabled) return undefined;
  const notices = (app as (ShellApp & { notices?: { kind?: string; keepSlot?: boolean; message?: string }[] }) | undefined)?.notices;
  return notices?.find((n) => n.kind === "host_range" && n.keepSlot === true && typeof n.message === "string")?.message;
}
