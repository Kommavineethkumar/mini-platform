// The ids of the document actions, on their own: tools.ts needs them, and the rest of ./document needs tools.ts.
export const DOCUMENT_WRITE = "agent.report.write.v1";
export const DOCUMENT_REFRESH = "agent.report.refresh.v1";
export const DOCUMENT_FACTS = "agent.report.facts.v1";
/** The Agent's own actions a model finds when a job needs them, and that the loop carries out itself. */
export const DOCUMENT_TOOLS: ReadonlySet<string> = new Set([DOCUMENT_WRITE, DOCUMENT_REFRESH]);
