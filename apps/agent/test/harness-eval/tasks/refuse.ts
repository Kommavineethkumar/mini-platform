/** What the host or an app says no with: a code of the contract, words for the model and the person, and what else it knows. */
export const refuse = (code: string, message: string, detail?: unknown): never => { throw Object.assign(new Error(message), { code, ...(detail === undefined ? {} : { detail }) }); };
