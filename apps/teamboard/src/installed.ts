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
