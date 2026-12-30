/** What is wrong, as a sentence for the person, with the code the Agent goes by. An Error, for Mini reads the code and the words of nothing else. */
export type Problem = Error & { code: string };
export const problem = (message: string, code = "invalid_input"): Problem => Object.assign(new Error(message), { code });
