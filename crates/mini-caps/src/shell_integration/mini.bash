# Mini shell integration for bash.
# Mini started bash with this file as its startup file (--rcfile), so the first thing it does is read the
# files bash would have read on its own. Then it adds Mini's hooks.

# 1. Your own startup files, in bash's order: a login shell reads the profile files, any other reads ~/.bashrc.
if [ -n "${MINI_BASH_LOGIN-}" ]; then
  unset MINI_BASH_LOGIN
  [ -r /etc/profile ] && . /etc/profile
  if [ -r "${HOME-}/.bash_profile" ]; then . "${HOME-}/.bash_profile"
  elif [ -r "${HOME-}/.bash_login" ]; then . "${HOME-}/.bash_login"
  elif [ -r "${HOME-}/.profile" ]; then . "${HOME-}/.profile"
  fi
else
  [ -r "${HOME-}/.bashrc" ] && . "${HOME-}/.bashrc"
fi

# 2. Mini's hooks, once, and only for a shell a person types into. They tell Mini's Terminal where each prompt
# and command begins and ends, which command is running and which folder you are in, by printing escape
# sequences the terminal reads and does not show.
if [ -z "${__mini_si-}" ] && [[ $- == *i* ]]; then
__mini_si=1 __mini_ran= __mini_at_prompt= __mini_marks=1 __mini_status=0 __mini_hist= __mini_num= __mini_line=

# `mini-agent-event` lives next to this file. Keep it reachable if your startup files rebuilt PATH.
case ":${PATH-}:" in
  *":${MINI_SHELL_INTEGRATION_DIR-}:"*) ;;
  *) [ -n "${MINI_SHELL_INTEGRATION_DIR-}" ] && PATH="${PATH-}:$MINI_SHELL_INTEGRATION_DIR" ;;
esac

# A prompt that already marks itself (iTerm2, VS Code) is not marked twice.
case "${PS1-}${PROMPT_COMMAND-}" in *'133;A'*) __mini_marks= ;; esac
[ -n "${ITERM_SHELL_INTEGRATION_INSTALLED-}${VSCODE_SHELL_INTEGRATION-}" ] && __mini_marks=

# Base64 on one line (macOS and GNU base64 wrap differently).
__mini_b64() {
  printf '%s' "$1" | command base64 | command tr -d '\r\n'
}

# OSC 7: the current folder, percent-encoded byte by byte.
__mini_cwd() {
  local LC_ALL=C dir=$PWD out= ch i
  for (( i = 0; i < ${#dir}; i++ )); do
    ch=${dir:i:1}
    case $ch in
      [a-zA-Z0-9/._~-]) out+=$ch ;;
      *) printf -v ch '%02X' "'$ch"; out+=%${ch: -2} ;;
    esac
  done
  printf '\033]7;file://%s%s\007' "${HOSTNAME-}" "$out"
}

# Before a command runs: its text, a note when your history did not keep it, what its first word stands for if
# that is an alias, then the start mark. A line typed with a leading space, or one your history leaves out
# (HISTCONTROL, history turned off), is never kept in Mini's command history either.
__mini_emit() {
  local line=${1:0:4096} word value
  if command -v base64 >/dev/null 2>&1; then
    printf '\033]7771;cmd;%s\007' "$(__mini_b64 "$line")"
    [ -n "${2-}" ] && printf '\033]7771;nokeep;\007'
    word=${line%%[[:space:]]*}
    if [ -n "$word" ] && value=$(alias -- "$word" 2>/dev/null) && [ -n "$value" ]; then
      # `alias cc` prints: alias cc='claude --resume'
      value=${value#*=}; value=${value#\'}; value=${value%\'}
      printf '\033]7771;alias;%s\007' "$(__mini_b64 "${value:0:1024}")"
    fi
  fi
  printf '\033]133;C\007'
  __mini_ran=1
}

# First in PROMPT_COMMAND: remember the exit code before anything else changes it, and hand it on unchanged.
__mini_save_status() {
  __mini_status=$?
  __mini_at_prompt=
  return $__mini_status
}

# Last in PROMPT_COMMAND: the end mark of the command that just ran, the folder, the prompt mark.
__mini_precmd() {
  if [ -n "$__mini_ran" ]; then
    __mini_ran=
    [ -n "$__mini_marks" ] && printf '\033]133;D;%s\007' "$__mini_status"
  fi
  __mini_cwd
  # What your history file ends with is not something you typed here.
  [ -n "$__mini_hist" ] || { __mini_last; __mini_hist=${__mini_num:-0}; }
  [ -n "$__mini_marks" ] && printf '\033]133;A\007'
  __mini_at_prompt=1
  return 0
}

# The newest history entry ("  42  text"): its number in __mini_num, its text in __mini_line. After the number comes one mark (`*` for
# an edited entry, else a space), a space, then the line as typed.
__mini_last() {
  local entry
  entry=$(HISTTIMEFORMAT='' builtin history 1 2>/dev/null)
  entry=${entry#"${entry%%[![:space:]]*}"}
  __mini_num=${entry%%[!0-9]*}
  entry=${entry#"$__mini_num"}
  __mini_line=${entry:2}
}

# The same line run twice in a row is not added again where HISTCONTROL has ignoredups, as most systems set it, so the number does not
# move for that either. Is $1, the newest entry, the line bash is about to run ($2)? Only a yes that is sure: anything else stays out.
__mini_again() {
  case ":${HISTCONTROL-}:" in *:ignoredups:*|*:ignoreboth:*|*:erasedups:*) ;; *) return 1 ;; esac
  case ":${SHELLOPTS-}:" in *:history:*) ;; *) return 1 ;; esac
  local line=$1 word value n
  # A line with a space before it, or one HISTIGNORE names, leaves the number alone too.
  [ -z "${HISTIGNORE-}" ] && case ":${HISTCONTROL-}:" in *:ignorespace:*|*:ignoreboth:*) false ;; esac && return 0
  # bash runs what an alias stands for.
  for n in 1 2 3 4 5; do
    word=${line%%[[:space:]]*}
    [ -n "$word" ] && value=$(alias -- "$word" 2>/dev/null) && [ -n "$value" ] || break
    value=${value#*=}; value=${value#\'}; value=${value%\'}
    line=$value${line#"$word"}
    [ "${value%%[[:space:]]*}" != "$word" ] || break
  done
  [ "${line//[[:space:]]/}" = "${2//[[:space:]]/}" ]
}

# bash has no "before a command" hook, so this runs from the DEBUG trap, which fires before every simple
# command. Only the first one after a prompt is the line you typed.
__mini_debug() {
  [ -n "${__mini_at_prompt-}" ] || return 0
  [ -z "${COMP_LINE-}" ] || return 0
  case ${BASH_COMMAND-} in __mini_save_status*|__mini_precmd*) return 0 ;; esac
  __mini_at_prompt=
  # The typed line is the newest history entry. If history did not take it (a leading space with ignorespace), its number has not
  # moved: fall back to the command bash is about to run.
  local line nokeep=
  __mini_last
  line=$__mini_line
  case $line in [[:space:]]*) nokeep=1 ;; esac
  line=${line#"${line%%[![:space:]]*}"}
  if [ -z "$__mini_num" ] || { [ "$__mini_num" = "$__mini_hist" ] && ! __mini_again "$line" "${BASH_COMMAND-}"; }; then
    line=${BASH_COMMAND-} nokeep=1
  else
    __mini_hist=$__mini_num
  fi
  __mini_emit "$line" "$nokeep"
  return 0
}

# Hook the prompt around what is already there, never instead of it.
if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]]; then
  PROMPT_COMMAND=(__mini_save_status "${PROMPT_COMMAND[@]}" __mini_precmd)
else
  PROMPT_COMMAND="__mini_save_status"$'\n'"${PROMPT_COMMAND-}"$'\n'"__mini_precmd"
fi

# The command start: through bash-preexec when your setup already uses it, else our own DEBUG trap, and
# only if no other DEBUG trap is set (then Mini sees prompts and folders, but not command starts).
if [ -n "${bash_preexec_imported-}${__bp_imported-}" ]; then
  __mini_bp_preexec() { case $1 in [[:space:]]*) __mini_emit "$1" 1 ;; *) __mini_emit "$1" ;; esac; }
  preexec_functions+=(__mini_bp_preexec)
elif [ -z "$(trap -p DEBUG)" ]; then
  trap '__mini_debug' DEBUG
fi

fi
