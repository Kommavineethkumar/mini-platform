// Commands for the resume strip and focus mode, kept together and spread into frame/commands.ts at the end of each list.
import { announce } from "../state/announce";
import { resumeStripEnabled, sidebarHidden, sidebarSheet } from "../state/store";
import { FOCUS_MODE_SHORTCUT, PEEK_SIDEBAR_SHORTCUT, focusModeAvailable, peekSidebar, toggleFocusMode } from "./focusMode";
import { resumeDismissed } from "./ResumeStrip";

export const RESUME_FOCUS_COMMANDS: Record<string, () => void> = {
  focusMode: toggleFocusMode,
  peekSidebar,
  toggleResumeStrip: () => {
    resumeStripEnabled.value = !resumeStripEnabled.value;
    if (resumeStripEnabled.value) resumeDismissed.value = false;
    announce(resumeStripEnabled.value ? "Restored session strip on." : "Restored session strip off.");
  },
};

export const RESUME_FOCUS_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: "focusMode", title: "Focus mode: on", sub: "Hide the sidebar to give panes the room", keywords: ["focus", "focus mode", "hide sidebar", "zen", "distraction"], icon: "sidebar", available: () => focusModeAvailable() && !sidebarHidden.value, shortcut: FOCUS_MODE_SHORTCUT },
  { name: "focusMode", title: "Focus mode: off", sub: "Bring the sidebar back", keywords: ["focus", "focus mode", "show sidebar", "exit"], icon: "sidebar", available: () => focusModeAvailable() && sidebarHidden.value },
  { name: "peekSidebar", title: "Show the hidden sidebar", sub: "For a moment; Esc hides it again", keywords: ["peek", "reveal", "sidebar", "focus mode", "show"], icon: "sidebar", available: () => focusModeAvailable() && sidebarHidden.value && !sidebarSheet.value, shortcut: PEEK_SIDEBAR_SHORTCUT },
  { name: "toggleResumeStrip", title: "Summary after a restart: on or off", sub: "What Mini brought back, shown under the top bar", keywords: ["resume", "restored", "strip", "session", "banner", "launch"], icon: "info", available: () => true },
];
