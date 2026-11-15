/** Privileged engine operations mediated by the shell. */
export interface EngineActionRequest {
  action: "download" | "cancel" | "switch" | "warm" | "repair" | "remove" | "check";
  engineId: string;
  copyCookies?: boolean;
}
export interface EngineActionResult { ok: boolean; error?: string; result?: unknown }
export interface BrowserTabDrag { appId: string; tabId: string; url: string; title: string; sourceInstance: string }
export interface TabDragState { active: boolean; tab?: BrowserTabDrag }
