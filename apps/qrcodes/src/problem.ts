/** What is wrong, as a sentence for the person, with the code the Agent goes by. */
export interface Problem { code: string; message: string }
export const problem = (message: string, code = "invalid_input"): Problem => ({ code, message });
