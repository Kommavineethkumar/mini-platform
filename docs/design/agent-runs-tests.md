# The Agent runs your tests

Labs switch in Tests: "Let the Agent run your tests" (`labsAgentRuns`), off by default. The person's words for what is allowed: yes,
ask each time. This page is what that means in the code. The general part is `asks: "every-time"`, `docs/CONTRACT.md` § 4.2.

## For a person

In a chat, "run my Orders tests". Mini shows what will be sent before anything is: the collection, the requests by name, the
servers, and how many requests change data. **Run once** or **Don't run**, every time. The chat then has one line, "9 of 10
passed. “Create user” failed.", with **Open in Tests**. The run is in Tests as any other, marked "started by the Agent".

## Every way an agent could start a run

| From | What happens | Decided in |
| --- | --- | --- |
| Mini's Agent in a chat the person has open | Asks, every run | `ask_every.rs` |
| The same with autopilot, an allow rule, a trust line, a leash or an earlier yes | Asks, every run | `dispatch.rs`: the gate comes after them |
| Mini's Agent from a schedule, a routine, a bot, a work run, a helper, a dry run or its worker | Refused | `loop.ts` does not say `attended`; `api.rs` and `caps.rs` drop it from a call with no open view |
| An agent outside Mini: MCP, `mini call --as-agent`, a connected harness | Refused | `ask_every.rs` |
| Another app, or an agent it runs | Refused | `ask_every.rs` |
| An organization that answers for the person | Refused | `ask_every.rs` |
| A command Mini's Agent runs that has `mini call testing.run.v1` in it | Refused | `process.rs` marks what the Agent runs, `mini call` passes the mark on, `ask_every.rs` refuses |
| `mini call testing.run.v1` typed in a terminal, or in a script of the person's | Runs, as for the person | As before this feature. The host cannot tell who typed it, so a coding tool the person starts in a terminal counts as them there |

## What will run is what was shown

- Tests describes the run from what is saved; the Agent gives a name and nothing else, and its words are not on the card.
- The yes is tied to the whole collection and its values. Tests builds the plan again when the run starts; any change is a new question.
- Mini holds the run to the servers on the card, redirects included. Nothing is sent to another one.
- Refused before anyone is asked: an address that is only known from an earlier answer, a Vault key or a person's own
  certificate, a server on the person's own network other than this computer. Mini never lets an agent use those.
- Never on the card: header values, keys, bodies, query strings.

## Left out on purpose

- **Page checks.** They run in the person's signed-in Browser, which refuses agents, and a page can lead anywhere. The card says
  how many are left out.
- **Picking a collection from the question.** A name that fits none or several gets "There is no saved collection called …"
  and the Agent is told to ask the person. It is not told the names.
