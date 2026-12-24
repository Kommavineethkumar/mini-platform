// The only thing this app asks of another one (manifest: `actions.invoke`, this action alone): a question to the Agent, which the
// person may first be asked about in Requests. "Ask this folder" and "Make a table from these files" both go through here.
import { mini } from "@mini/sdk";
import { AGENT_ASK, type AskInput } from "./request";

export async function askAgent(input: AskInput, how: Parameters<typeof mini.invokeOrWait>[2]): Promise<unknown> {
  const reply = await mini.invokeOrWait(AGENT_ASK, input, how);
  if (reply.status === "ok") return reply.output;
  throw Object.assign(new Error(reply.status === "denied" ? reply.error.message : "Nobody decided in time."), { code: reply.status === "denied" ? reply.error.code : "request_expired" });
}
