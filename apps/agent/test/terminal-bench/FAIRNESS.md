# Rules for a fair score

Written before the first baseline was read. A change to the harness counts only if it keeps to these.

1. **The task stays closed.** Tasks, tests, time limits and VM sizes are the official ones. The agent never sees a
   test, a reference solution or a verifier's output. Nobody reads the solution of a task to decide on a change.
2. **No benchmark words in the product.** No prompt, tool or rule names a benchmark, a task or its answer, or detects
   that it is being measured. Each change must help a person using Mini, and says how.
3. **The product is what is measured.** A tool offered here does what the same tool does in Mini. A new or changed tool
   is built in the app first; the VM version follows it, with the same limits.
4. **Tuning tasks and held-back tasks are separate.** Tuning: fix-git, openssl-selfsigned-cert, nginx-request-logging,
   regex-log, log-summary-date-ranges, overfull-hbox. Everything else is held back: its traces are not read while tuning,
   and it is run on the old and the new harness only to confirm a change.
5. **Same conditions on both sides.** Same model, effort, limits and machine load. One change at a time.
6. **Every run is reported.** Failures, timeouts and broken runs included. A run is thrown out only for a fault of the
   sandbox, with the reason, and then on both sides. No picking the best of several.
7. **Small differences are noise.** One task flipping once proves nothing. Repeat, and give passes out of attempts.
8. **Nothing else may get worse.** `pnpm eval:agent` and the agent's tests still pass, approvals and safety included.

## When an attempt is void

Only when the model could not be reached or paid for. A garbled reply the model's server refuses is part of the attempt: Mini
has to recover from it, and it counts whichever way it ends. A void attempt is run again on every version of that task.

## Results

31 December 2026, Muse Glimmer 1.5, 22 held-back tasks, the agent before these changes (`09d8633d00`) against `d3859638cc`:

- One attempt each: 17 passed before, 16 after. They disagreed on three tasks.
- Those three, five attempts each with the first counted: 8 of 15 before, 6 of 15 after. No measurable difference.
- `kv-store-grpc` looked worse (5 of 5 against 2 of 5): the model named a field `val` where the task says `value`. Eight more
  attempts each gave 7 of 8 before and 8 of 8 after, with the same slip on the old version, so it was chance.
- Tried and left out: a prompt rule to keep the request's exact names and values. It passed 8 of 8, no better than without it.

`kv-store-grpc` has been read, so it no longer counts as held back.
