// Frozen lane settings for the offline Agent rehearsal v1 file format.
// Adapters replay synthetic responses; these names never select a live provider.
export const agentRehearsalProfiles = {
  standard: { backend: "anthropic", strategy: "full-replay" },
  "short-answer": { backend: "anthropic", strategy: "unverified-release-answer" },
  "codex-wire": { backend: "codex", strategy: "full-replay" },
} as const;

export type AgentRehearsalProfile = keyof typeof agentRehearsalProfiles;

export function agentRehearsalConfig(profile: AgentRehearsalProfile) {
  return { maxSteps: 12, tokenBudget: 60_000, maxTokens: 4096, ...agentRehearsalProfiles[profile] };
}
export type AgentRehearsalConfig = ReturnType<typeof agentRehearsalConfig>;
