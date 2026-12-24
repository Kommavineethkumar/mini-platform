// Code help (Labs, `labsCode`): "Explain" and "Fix with Agent" on a problem (pure). The same `ask.agent` hand-off as a selection
// (../ask.ts): a prompt that waits to be sent, with the code around the place and the program's exact words as attachments.
import { fenced, locationOf } from "../ask";

export interface ProblemAt { path: string; /** The lines given, counted from 1. */ startLine: number; endLine: number; code: string; lang?: string; line: number; message: string; name?: string }
/** This many lines before and after the place go along. */
export const AROUND = 15;

const prompt = (kind: "explain" | "fix", p: ProblemAt): string => {
  const where = `line ${p.line} of \`${p.path}\``;
  return kind === "explain"
    ? `Explain the problem at ${where}: what the message means, why it is said here, and how to put it right. Do not change the file.`
    : `Fix the problem at ${where}. Say what was wrong, then make the smallest change to \`${p.path}\` that puts it right and leave the rest of the file as it is.`;
};

export function askProblemIntent(kind: "explain" | "fix", p: ProblemAt) {
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: prompt(kind, p),
      attachments: [
        { kind: "file", title: locationOf(p), text: fenced(p.code, p.lang) },
        { kind: "file", title: `Message at ${p.path}:${p.line}`, text: `${p.name ? `${p.name}\n` : ""}${fenced(p.message)}` },
      ],
    },
  };
}
/** The same as one message, where no app takes the hand-off. */
export const askProblemPrompt = (kind: "explain" | "fix", p: ProblemAt): string => `${prompt(kind, p)}\n\n${fenced(p.message)}\n\n${fenced(p.code, p.lang)}`;
