// Code help (Labs, `labsCode`): the person's yes or no to a language program working in their folder. One key per workspace and
// program in the Editor's own storage, so two Editor panes never write over each other's answer. A yes is for the folder it was
// given in: when the workspace is given another folder, it is asked again.

export interface ConsentKv {
  get(key: string, expectedWorkspace?: string): Promise<unknown>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>;
  delete(key: string, expectedWorkspace?: string): Promise<void>;
}
export interface Consent { yes: boolean; /** The folder's absolute path, known once the program has first run there. */ folder?: string }

export const CONSENT_PREFIX = "editor.code-help.v1:";
export const consentKey = (workspace: string, server: string): string => `${CONSENT_PREFIX}${encodeURIComponent(workspace)}:${server}`;

/** A stored answer read back with care: anything but a clear one is no answer, and the question is asked. */
export function readConsent(raw: unknown): Consent | null {
  if (typeof raw !== "object" || raw === null || typeof (raw as Consent).yes !== "boolean") return null;
  const { yes, folder } = raw as Consent;
  return { yes, ...(typeof folder === "string" && folder ? { folder } : {}) };
}

export class ConsentStore {
  /** What was said in this session, for when the storage is taken away. */
  private readonly said = new Map<string, Consent | null>();
  constructor(private readonly kv: ConsentKv | undefined) {}

  async get(workspace: string, server: string): Promise<Consent | null> {
    const key = consentKey(workspace, server), had = this.said.get(key);
    if (had !== undefined) return had;
    const got = readConsent(await Promise.resolve(this.kv?.get(key, workspace)).catch(() => null));
    if (got) this.said.set(key, got);
    return got;
  }
  async set(workspace: string, server: string, answer: Consent | null): Promise<void> {
    const key = consentKey(workspace, server);
    this.said.set(key, answer);
    try { await (answer ? this.kv?.set(key, answer, workspace) : this.kv?.delete(key, workspace)); } catch { /* it holds for this session, and is asked again in the next */ }
  }
}
