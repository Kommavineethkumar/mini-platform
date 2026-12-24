# Setups: saved choices for one kind of work

Date: 2026-12-23. Status: built. Idea 29 of the Mini agent list ("Custom harness for specific workload").

## What a person gets

Set the model, effort and mode for some work, then **Setups…** in the Mode menu, **Save this chat's choices…**, and a name.
From then on one press (there, or ⌘K, "Use setup: Support") brings all of it back. A setup can also hold the most steps, the
most to spend, and the only apps the Agent may change things in.

The Mode button names the setup, because its limits are not visible anywhere else. A setup stays with the chat it was used in.

## Choices

| Question | Choice | Why |
| --- | --- | --- |
| A new engine for each workload? | No. A setup only fills in choices Mini already has. An outside agent (Claude Code, Codex, Pi) is a model in the picker, so it can be part of one. | One loop, one gate, one set of rules to trust. |
| How is one made? | From what the message box has now, plus a name. | No form to learn. Limits and apps are behind a disclosure. |
| One per chat, or for the whole Agent? | One per chat. Leaving the chat brings back the choices from before. | A looser mode or a costly model picked for one kind of work must not follow the person into the next chat. |
| Can it loosen anything? | Its apps are an allowlist on top of every other one. How much a chat asks stays the person's pick for that chat (D94): using a setup sets it, like picking a mode, and opening the chat again never changes it, unless the setup itself was made stricter. | A setup is a convenience, never a permission. |
| Where are the limits kept? | On the chat, and applied by the run loop. | They hold for a schedule or Remote message in that chat too, and after the setup is deleted. |
| A run in a chat that is not on screen | It starts from the person's own choices, never from a setup another chat has on, and asks at least as often as its own chat's setup does. A message keeps the setup it was sent with. | Moving between chats while something waits must not change what it may do. |
| Bots and playbooks | Not used on a bot, which has these settings in Bot Studio; one that answers in the chat keeps its own step limit. A playbook's mode and pinned tools still win. | Two places to set one thing would disagree. |
| Chat, Work and Vibe | Not replaced. A mode says how you work together; a setup says what the work needs, and can include a mode, because both set the same two settings (D94). | Asked for as separate ideas. |

Changing a setup reaches a chat that uses it when that chat is next opened.

## Left out

- Sharing a setup with a team. A project playbook is the shared, versioned way to do that.
- A setup for scheduled runs outside a chat.
