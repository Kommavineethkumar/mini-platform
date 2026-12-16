# Mini shell integration for fish.
# Tells Mini's Terminal which command is running, and for fish older than 4 (which does not do it itself)
# where each prompt and command begins and ends and which folder you are in. It only prints escape
# sequences the terminal reads and does not show.

status is-interactive; or return 0
set -q __mini_si; and return 0
set -g __mini_si 1

# fish 4 and later marks prompts and commands itself (OSC 133) and reports the folder (OSC 7).
set -g __mini_marks 1
if test (string match -r '^\d+' -- $version) -ge 4
    set -g __mini_marks 0
end

# `mini-agent-event` lives next to this file. Keep it reachable if your startup files rebuilt PATH.
if set -q MINI_SHELL_INTEGRATION_DIR; and not contains -- $MINI_SHELL_INTEGRATION_DIR $PATH
    set -gx PATH $PATH $MINI_SHELL_INTEGRATION_DIR
end

# Base64 on one line (macOS and GNU base64 wrap differently).
function __mini_b64
    printf '%s' "$argv[1]" | command base64 | string join ''
end

# Before a command runs: its text, what its first word stands for if that is an alias, then the start mark.
function __mini_preexec --on-event fish_preexec
    set -l line (string sub -l 4096 -- "$argv[1]" | string join ' ')
    if command -q base64
        printf '\e]7771;cmd;%s\a' (__mini_b64 "$line")
        # A line typed with a leading space is never kept in Mini's command history (fish leaves it out of its own).
        if string match -qr -- '^\s' "$line"
            printf '\e]7771;nokeep;\a'
        end
        # A fish alias is a function that wraps another command: `function cc --wraps=claude ...`.
        set -l word (string match -r '^\S+' -- (string trim -- "$line"))
        if test -n "$word"; and functions -q -- $word
            # The wrapped command may be quoted (`--wraps='claude --resume'`) or a bare word.
            set -l def (functions -- $word | string match -r -- '^function .*')[1]
            set -l target (string match -r -g -- '--wraps[= ]\'([^\']*)\'' "$def")[1]
            test -n "$target"; or set target (string match -r -g -- '--wraps[= ]"([^"]*)"' "$def")[1]
            test -n "$target"; or set target (string match -r -g -- '--wraps[= ]([^\s\'"]+)' "$def")[1]
            set target (string sub -l 1024 -- "$target")
            if test -n "$target"; and test "$target" != "$word"
                printf '\e]7771;alias;%s\a' (__mini_b64 "$target")
            end
        end
    end
    if test $__mini_marks = 1
        printf '\e]133;C\a'
    end
end

if test $__mini_marks = 1
    function __mini_postexec --on-event fish_postexec
        printf '\e]133;D;%s\a' $status
    end
    function __mini_prompt --on-event fish_prompt
        printf '\e]133;A\a'
    end
    function __mini_cwd --on-variable PWD
        printf '\e]7;file://%s%s\a' $hostname (string escape --style=url -- $PWD)
    end
    __mini_cwd
end
