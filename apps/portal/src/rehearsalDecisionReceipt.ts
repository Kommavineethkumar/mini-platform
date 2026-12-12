import { mini } from "./host";

export type PendingRehearsalDecision = { v: 1; nonce: string };

/** Private uncertainty marker. The key binds the reviewer and exact published evidence without storing its contents. */
export function rehearsalDecisionReceipt(
  account: string, person: string, workspace: string, publication: string, binding: string, hostWorkspace?: string,
) {
  const key = async () => {
    if (!hostWorkspace || !/^[a-f0-9]{64}$/.test(binding)) throw new Error("Mini could not verify where to store the private decision check.");
    const bytes = await crypto.subtle.digest("SHA-256",
      new TextEncoder().encode(JSON.stringify([account, person, workspace, publication, binding])));
    return `agent-rehearsal-decision:${Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("")}`;
  };
  async function change(expected: PendingRehearsalDecision | undefined, next: PendingRehearsalDecision | undefined) {
    const changed = await mini.kv.compareExchange?.(await key(), expected, next, hostWorkspace);
    if (typeof changed !== "boolean") throw new Error("Update Mini to save a private check before deciding.");
    return changed;
  }
  return {
    async read(): Promise<PendingRehearsalDecision | undefined> {
      const saved = await mini.kv.get<PendingRehearsalDecision>(await key(), hostWorkspace);
      if (saved === undefined) return undefined;
      if (saved?.v !== 1 || typeof saved.nonce !== "string" || !/^[a-f0-9-]{36}$/.test(saved.nonce) ||
          Object.keys(saved).length !== 2) throw new Error("Mini could not read the private decision check.");
      return saved;
    },
    async reserve(): Promise<PendingRehearsalDecision | undefined> {
      const next: PendingRehearsalDecision = { v: 1, nonce: crypto.randomUUID() };
      return await change(undefined, next) ? next : undefined;
    },
    clear: (saved: PendingRehearsalDecision) => change(saved, undefined),
  };
}
