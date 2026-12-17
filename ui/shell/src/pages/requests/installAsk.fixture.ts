// The `detail` the host builds for its own install request (crates/mini-host/src/apps/additions.rs `raise`), for the first-party
// app "Platform tools" (apps/platform/manifest.json): `capabilities` are the lines of `capability_lines`, one per permission.
/** The placeholder a manifest writes for the workspace folder, as the host passes it on. */
export const WORKSPACE = ["$", "{workspace}"].join("");

export const PLATFORM_TOOLS_DETAIL = {
  reason: "bundled_addition",
  packageId: "dev.mini.platform",
  app: { id: "dev.mini.platform", name: "Platform tools", version: "1.1.0" },
  name: "Platform tools",
  version: "1.1.0",
  publisher: "Mini",
  description: "Lets your agents use what Mini itself can do: fetch a web address, run a program, look at git, keep small values, ask a model, shorten a long text, read the activity log and set reminders. Every use goes through Mini's rules, and you are asked first where it matters.",
  source: "local",
  scope: { kind: "user", id: null },
  sha256: "9f2c1d7a5b3e4f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8",
  capabilities: [
    {"id": "net.fetch", "reason": "Fetch the web addresses an agent asks for. Private network addresses are refused, and you can be asked before each request", "constraints": {"hosts": ["*"]}, "label": "", "autoGranted": false, "perUse": false},
    {"id": "host.process", "reason": "Run a program from this fixed list in your workspace folder when an agent asks, with no shell, bounded output and a timeout", "constraints": {"commands": ["git", "node", "npm", "pnpm", "python3", "cargo", "make", "ls", "cat", "grep", "rg", "wc", "head", "tail", "date", "uname", "which"], "roots": [WORKSPACE]}, "label": "", "autoGranted": false, "perUse": false},
    {"id": "host.git", "reason": "Show what changed in your workspace's git repository and commit when you ask", "constraints": {"roots": [WORKSPACE], "mode": "rw"}, "label": "", "autoGranted": false, "perUse": false},
    {"id": "notify", "reason": "Show a short message when an agent's work finishes or a reminder is due", "constraints": {}, "label": "", "autoGranted": true, "perUse": false},
    {"id": "storage.kv", "reason": "Keep small values an agent saves between steps, and the text of your reminders", "constraints": {}, "label": "", "autoGranted": true, "perUse": false},
    {"id": "model", "reason": "Ask one of your own AI models when an agent needs a separate answer", "constraints": {}, "label": "", "autoGranted": false, "perUse": false},
    {"id": "activity.read", "reason": "Let an agent check what already happened before it repeats work", "constraints": {}, "label": "", "autoGranted": false, "perUse": false},
    {"id": "schedule", "reason": "Show your reminders on time while Mini is open", "constraints": {}, "label": "", "autoGranted": false, "perUse": false},
    {"id": "condense", "reason": "Shorten a long text with your own AI model when an agent asks for a shorter version", "constraints": {}, "label": "", "autoGranted": false, "perUse": false},
  ] as { id: string; reason: string; constraints: Record<string, unknown>; label: string; autoGranted: boolean; perUse: boolean }[],
};
