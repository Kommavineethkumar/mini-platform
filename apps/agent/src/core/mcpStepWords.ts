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

const HTTP_ANSWER = /^MCP server ([^:\s]+): answered HTTP (\d{3})\.?$/;
const TIMEOUT = /^MCP server (\S+) did not answer \S+ within \d+ s\.?$/;
const UNREACHABLE =/^MCP server ([^:\s]+): could not be reached\b/;

/** One calm sentence for the row, or undefined to keep the raw message. */
export function mcpFailureWords(error: string | undefined): string | undefined {
  const server = stoppedServer(error);
  if (server) return `The ${server} tool stopped, so this step may not have finished. Start it again in Settings › Tools for the agent before you ask again.`;
  const text = error?.trim() ?? "";
  const http = HTTP_ANSWER.exec(text);
  if (http) {
    const [, name, status] = http;
    // 404: the server forgot the connection. The host has already opened a new one, so asking again works; a call that
    // changes something is never repeated for the person, so the words never claim the step did not run.
    if (status === "404") return `The ${name} tool dropped its connection, so this step may not have finished. Mini reconnected; ask again.`;
    if (status === "401" || status === "403") return `The ${name} tool would not let Mini in. Sign in to it again in Settings › Tools for the agent, then ask again.`;
  }
  const unreachable = UNREACHABLE.exec(text);
  if (unreachable) return `Mini could not reach the ${unreachable[1]} tool. Check your connection and that the tool is still running, then ask again.`;
  const slow = TIMEOUT.exec(text);
  if (slow) return `The ${slow[1]} tool took too long to answer, so this step may not have finished. Check that it is still running in Settings › Tools for the agent, then ask again.`;
  return undefined;
}
