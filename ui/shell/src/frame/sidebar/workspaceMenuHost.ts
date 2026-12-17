// "Go to workspace…" in the palette opens the workspace menu where the sidebar draws it. The sidebar says it can while it is on screen.
import { signal } from "@preact/signals";

export const workspaceMenuHost = signal<(() => void) | null>(null);
