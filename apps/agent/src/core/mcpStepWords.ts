/**
 * Plain words for a tool (MCP) call that failed because its server is not running. The host's message is
 * "MCP server {name}: the server stopped." (or "was stopped", "is not running"); a person should read what happened
 * and what to do, not the plumbing. Any other failure keeps the host's own words. The stored error is never changed.
 *
 * The host says "stopped" for a call that was already sent when the process died, so the tool may have done part of
 * its work: the words never claim the step did not run.
 */
const STOPPED = /^MCP server ([^:\s]+): the server (?:stopped|was stopped|is not running)\.?$/;

/** The server a stopped-server error names, or undefined when the error is anything else. */
export function stoppedServer(error: string | undefined): string | undefined {
  return error ? STOPPED.exec(error.trim())?.[1] : undefined;
}

/** One calm sentence for the row, or undefined to keep the raw message. */
export function mcpFailureWords(error: string | undefined): string | undefined {
  const server = stoppedServer(error);
  return server ? `The ${server} tool stopped, so this step may not have finished. Start it again in Settings › Tools for the agent before you ask again.` : undefined;
}
