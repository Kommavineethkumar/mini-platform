import { actionsHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import { installedGuard } from "./installedGuard";

export { installedGuard };

const provided = installedGuard(() => actionsHere(mini));
/** `mini.call` for an action another app provides, refused up front (no request made) when none is installed. */
export async function callInstalled<T = unknown>(action: string, input: unknown): Promise<T> {
  await provided(action);
  return (await mini.call(action, input)) as T;
}

/** Whether the Agent is installed here. An answer that does not come in time, or can't be read, counts as yes. */
export async function agentIsHere(): Promise<boolean> {
  try {
    const list = await Promise.race([actionsHere<{ actions?: { id?: string }[] }>(mini), new Promise<null>((r) => { setTimeout(r, 2000, null); })]);
    return !Array.isArray(list?.actions) || list.actions.length === 0 || list.actions.some((a) => a.id?.startsWith("agent."));
  } catch { return true; }
}
