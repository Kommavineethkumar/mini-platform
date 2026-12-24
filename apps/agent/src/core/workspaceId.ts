// A team's workspace by its two spellings. Mini's context, and every call an app makes in another place, names it with its account
// ("acct_1/ws_1"); the host's list of places (`storage.person/contexts`) gives the bare id and the account beside it. Asked for a place
// by the bare id, the host does not know it and uses the one that is open instead (`known_context` in crates/mini-host), so a chat
// must keep the whole one. Chats moved to a project before that was so hold the bare id: they are read here, and completed
// when the list is known (`Controller.completeMoved`). Pure.

/** The id without its account. */
export const bareId = (id: string | undefined): string => id?.slice(id.lastIndexOf("/") + 1) ?? "";

/** The id as Mini's context has it. A personal workspace has no account and one spelling. */
export const workspaceIn = (id: string, account: string | undefined): string => (account ? `${account}/${bareId(id)}` : id);

/** A team workspace's id that does not say its account. */
export const lacksAccount = (id: string | undefined): id is string => !!id && !id.includes("/") && !id.startsWith("local:");

/** `id` spelled as `here` is when it is that workspace by its bare id; any other as it came. */
export const spelledAs = (id: string | undefined, here: string | undefined): string | undefined => (lacksAccount(id) && bareId(here) === id ? here : id);

/** Whether two ids name one workspace. The same bare id in two accounts is two workspaces. */
export const sameWorkspace = (a: string | undefined, b: string | undefined): boolean => spelledAs(a, b) === b || a === spelledAs(b, a);
