# Long-term memory

Scores Mini's look back at earlier chats (`recallSearch`) on [LongMemEval](https://github.com/xiaowu0162/LongMemEval), without a model.

1. Download `longmemeval_s_cleaned.json` (277 MB) from `huggingface.co/datasets/xiaowu0162/longmemeval-cleaned`.
2. In `apps/agent`: `LONGMEM=<that file> pnpm vitest run test/long-memory`. It takes under a minute.

Change the search with the tuning half only, and read the held-back half once at the end. Watch "nothing found in unrelated
chats" too: the benchmark does not count wrong chats, so loosening the search raises its score and makes Mini worse.

| 30 December 2026, held-back half (234 questions) | Before | After |
| --- | --- | --- |
| A right chat first | 82.5% | 85.5% |
| A right chat among five | 90.2% | 91.9% |
| Every right chat among five | 64.5% | 78.6% |
| Nothing found in unrelated chats | 39% | 39% |
