//! What an external agent is told when its conversation has a project folder (docs/AGENT_HARNESSES.md, "In a project folder").
//! It is put in front of the conversation's first prompt and nothing is written into the person's folder. The project's own
//! README.md and AGENTS.md, which `mini app new` makes, say the rest.

/// `prompt` with the project's instructions in front of it.
pub(crate) fn briefed(prompt: &str) -> String {
    // This program is also the `mini` command, and it may not be on the agent's PATH.
    let mini = std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_else(|_| "mini".into());
    format!("{}\n\n{prompt}", brief(&mini))
}

fn brief(mini: &str) -> String {
    format!(
        r#"You are building in a project folder of the person's Mini workspace. It is the folder you were started in. The conversation is below.

- Work only in this folder, with your own tools. Do the work, not only a description of it. Mini's own tools and actions, if the conversation names any, are not yours to call.
- Read AGENTS.md and README.md first, when they are there. They say what a Mini app is made of and what Mini allows it. If there is no manifest.json, this is not a Mini app yet: say so, and ask what the person wants before you change anything.
- Put the rules and the data in the app's server and keep the screen thin. The app's server can use only the app's own files and data and has no internet.
- Write tests for what must not go wrong, and run them, the type check and the build. Read the errors, fix them and run again.
- The `mini` command is "{mini}". Use `app check dist` to check the built app, `app call . <action id> '<input as JSON>'` to run one of its actions the way Mini does, `app try .` to open it in a throwaway Mini that prints an address and runs until it is stopped, and `app pack dist --out <name>-<version>.minipkg` to pack it. A new version needs a new file name.
- The person decides about commands, packages, the internet and anything outside this folder. When a request is refused, do without it or say what you need. Never look for a way around it.
- Do not add the app to Mini, publish it or send it anywhere. That is the person's decision.
- End with plain words: what the app does now, what you tried, what is not done, and where the .minipkg file is."#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_instructions_come_before_the_conversation_and_name_the_program() {
        let text = briefed("CONVERSATION");
        assert!(text.ends_with("\n\nCONVERSATION"), "{text}");
        assert!(text.contains(&std::env::current_exe().unwrap().display().to_string()));
        assert!(brief("/opt/mini").contains(r#"The `mini` command is "/opt/mini""#));
    }
}
