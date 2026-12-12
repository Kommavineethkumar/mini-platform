import type { Kv } from "@mini/sdk";

type Storage = Pick<Kv, "get" | "compareExchange">;
export type TemplateJournalScope = {
  account: string; actor: string; org: string; hostWorkspace: string; target: string;
};

const operationId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

// Only the operation ID is kept. The original template and its private draft are not copied here.
export function templateCreationJournal(kv: Storage, scope: TemplateJournalScope) {
  const { account, actor, org, hostWorkspace, target } = scope;
  const key = "portal.template-creation.v1." + JSON.stringify([account, actor, org, hostWorkspace, target]);
  const unavailable = () => new Error("Mini cannot safely keep a template creation reference on this device.");
  const exchange = async (before: string | undefined, after: string | undefined) => {
    if (!hostWorkspace || typeof kv.compareExchange !== "function") throw unavailable();
    const changed = await kv.compareExchange(key, before, after, hostWorkspace);
    if (typeof changed !== "boolean") throw unavailable();
    return changed;
  };
  return {
    async read(): Promise<string | undefined> {
      if (!hostWorkspace || typeof kv.get !== "function" || typeof kv.compareExchange !== "function") throw unavailable();
      const saved = await kv.get<unknown>(key, hostWorkspace);
      if (saved === undefined) return undefined;
      if (typeof saved === "string" && operationId.test(saved)) return saved;
      throw unavailable();
    },
    async reserve(): Promise<string | undefined> {
      const id = crypto.randomUUID();
      return await exchange(undefined, id) ? id : undefined;
    },
    forget: (operation: string) => exchange(operation, undefined),
  };
}
