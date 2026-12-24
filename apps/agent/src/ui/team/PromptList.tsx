// Reads the prompts a team shares while "/" is typed, and hands them to the message box. It draws nothing. Loaded with the first
// "/" in a team workspace, so a person who only chats opens no room. docs/design/agent-shared-chats.md
import type { CollabScope } from "@mini/sdk";
import { useEffect } from "preact/hooks";
import type { TeamPrompt } from "../../core/team/prompts";
import type { Controller } from "../controller";
import { useTeamPrompts } from "./prompts";

export function PromptList({ c, scope, onPrompts }: { c: Controller; scope: CollabScope; onPrompts: (prompts: { of: string; all: TeamPrompt[] }) => void }) {
  const { prompts, state } = useTeamPrompts(c, scope);
  const known = state === "live" || state === "offline";
  useEffect(() => {
    if (known) onPrompts({ of: scope.key, all: prompts });
    else if (state === "removed") onPrompts({ of: scope.key, all: [] });
  }, [known, state, prompts, scope.key]);
  return null;
}
