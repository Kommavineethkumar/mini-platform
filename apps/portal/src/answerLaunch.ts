import type { Context } from "@mini/sdk";
import { bare, isLocalContext } from "./util";

export interface AnswerLaunch { id: string; org: string }

/** An open request is a read in the same Portal context, never a reason to switch accounts or projects. */
export function answerLaunch(params: unknown, context: Context | undefined): AnswerLaunch | undefined {
  if (!params || typeof params !== "object" || !context?.org || !context.project || isLocalContext(context)) return;
  const r = params as Record<string, unknown>;
  if (r.section !== "shared" || r.account !== context.account || r.org !== bare(context.org)
    || r.workspace !== context.workspace || r.project !== context.project
    || typeof r.answerSnapshot !== "string" || !/^snap_[0-9a-f]{64}$/.test(r.answerSnapshot)) return;
  return { id: r.answerSnapshot, org: bare(context.org) };
}
