import type { RemoteAppDescriptor, RemoteSnapshot } from "../src/protocol";

export const NOTES_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor"><path d="M4 2h8v12H4z"/></svg>';

export function app(over: Partial<RemoteAppDescriptor> & { id: string; name: string }): RemoteAppDescriptor {
  return {
    version: "1.0.0", kind: "app", iconUrl: `/api/v1/apps/${over.id}/icon`, views: [{ id: "main", title: over.name, slots: ["pane"] }],
    topbarActions: [], proactiveAlerts: [], actions: [], widgets: [], settingsSchema: [], settingsValues: {}, ...over,
  };
}

export const NOTES = app({
  id: "dev.mini.notes", name: "Notes", iconSvg: NOTES_SVG,
  topbarActions: [{ id: "new", title: "New note", icon: "plus", action: "notes.create.v1", input: { text: "" } }],
  actions: [
    { id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker", input: { type: "object", properties: { text: { type: "string", minLength: 1 }, pinned: { type: "boolean" } }, required: ["text"] } },
    { id: "notes.sync.v1", title: "Sync notes", sideEffect: "local", handler: "worker", input: { type: "object", properties: {} } },
    { id: "notes.purge.v1", title: "Empty trash", sideEffect: "destructive", handler: "worker", input: { type: "object", properties: {} } },
    { id: "notes.search.v1", title: "Search notes", sideEffect: "none", handler: "worker", input: { type: "object", properties: { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 50 } }, required: ["query"] } },
    { id: "notes.widget.pinned.v1", title: "Pinned widget", sideEffect: "none", handler: "worker", input: { type: "object", properties: {} } },
  ],
  widgets: [{ id: "pinned", title: "Pinned notes", action: "notes.widget.pinned.v1", refreshSec: 60 }],
  settingsSchema: [
    { key: "spellcheck", type: "boolean", title: "Spellcheck", default: true },
    { key: "sort", type: "enum", title: "Sort by", options: ["edited", "title"], default: "edited" },
    { key: "fontSize", type: "number", title: "Font size", default: 14 },
  ],
  settingsValues: { spellcheck: true, sort: "edited", fontSize: 14 },
});

export const AGENT = app({
  id: "dev.mini.agent", name: "Agent",
  topbarActions: [{ id: "chat", title: "New chat", icon: "plus", action: "agent.chat.new.v1" }],
  actions: [
    { id: "agent.chat.new.v1", title: "New chat", sideEffect: "local", handler: "ui", input: { type: "object", properties: {} } },
    { id: "agent.ask.v1", title: "Ask the Agent", sideEffect: "external", handler: "worker", input: { type: "object", properties: { prompt: { type: "string" }, conversationId: { type: "string" } } } },
    { id: "agent.run.pause.v1", title: "Pause a run", sideEffect: "local", handler: "worker", input: { type: "object", properties: { task: { type: "string" }, resume: { type: "boolean" } } } },
    { id: "agent.run.cancel.v1", title: "Cancel a run", sideEffect: "local", handler: "worker", input: { type: "object", properties: { task: { type: "string" } } } },
  ],
});

export const TERMINAL = app({
  id: "dev.mini.terminal", name: "Terminal",
  topbarActions: [{ id: "tab", title: "New tab", icon: "plus", action: "terminal.start.v1" }, { id: "clear", title: "Clear", icon: "x", action: "terminal.clear.v1", hidden: true }],
  actions: [
    { id: "terminal.start.v1", title: "Open a terminal session", sideEffect: "local", handler: "ui", input: { type: "object", properties: { cwd: { type: "string" } } } },
    { id: "terminal.clear.v1", title: "Clear the terminal screen", sideEffect: "local", handler: "ui", input: { type: "object", properties: {} } },
  ],
});

export const REMOTE = app({ id: "dev.mini.remote", name: "Remote", settingsValues: { hapticFeedback: true, showTopbarActivities: true, followActiveByDefault: true } });

export function snapshot(over: Partial<RemoteSnapshot> = {}, shell: Partial<RemoteSnapshot["shell"]> = {}): RemoteSnapshot {
  return {
    version: 1, at: 1, host: { version: "0.9.0", role: "desktop", port: 41733 }, context: { workspace: "local:one", workspaceName: "Personal" },
    shell: {
      activeAppId: "dev.mini.notes", focusedItemId: "v1",
      openViews: [
        { id: "v1", appId: "dev.mini.notes", viewId: "main", slot: "pane", title: "Notes", subtitle: "Groceries", focused: true },
        { id: "v2", appId: "dev.mini.terminal", viewId: "main", slot: "pane", title: "Terminal", focused: false },
        { id: "v3", appId: "dev.mini.remote", viewId: "main", slot: "dock", title: "Remote", focused: false },
      ],
      activities: [], statusItems: [], dnd: { enabled: false }, presenting: false, agentMode: "ask", ...shell,
    },
    apps: [NOTES, AGENT, TERMINAL, REMOTE],
    requests: [], sessions: [], agentRuns: [], routines: [], recentActivity: [],
    ...over,
  };
}
