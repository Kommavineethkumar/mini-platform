# Mini shell integration for zsh.
# Tells Mini's Terminal where each prompt and command begins and ends, which command is running and which
# folder you are in. It only prints escape sequences the terminal reads and does not show.

[[ -n ${_mini_si-} ]] && return 0
typeset -g _mini_si=1 _mini_ready= _mini_ran= _mini_marks=1

# `mini-agent-event` lives next to this file. Keep it reachable if your startup files rebuilt PATH.
if [[ -n ${MINI_SHELL_INTEGRATION_DIR-} && :$PATH: != *:$MINI_SHELL_INTEGRATION_DIR:* ]]; then
  PATH=$PATH:$MINI_SHELL_INTEGRATION_DIR
fi

# Base64 on one line (macOS and GNU base64 wrap differently).
_mini_b64() {
  print -rn -- "$1" | command base64 | command tr -d '\r\n'
}

# OSC 7: the current folder, percent-encoded byte by byte.
_mini_cwd() {
  emulate -L zsh
  setopt no_multibyte
  local dir=$PWD out= ch i
  for (( i = 1; i <= ${#dir}; i++ )); do
    ch=$dir[i]
    case $ch in
      [a-zA-Z0-9/._~-]) out+=$ch ;;
      *) out+=%${(l:2::0:)$(( [##16] #ch ))} ;;
    esac
  done
  printf '\e]7;file://%s%s\a' "${HOST-}" "$out"
}

# Before a command runs: its text, a note when it is not to be kept, what its first word stands for if that is an
# alias, then the start mark.
_mini_preexec() {
  emulate -L zsh
  local line=${1[1,4096]} word value first n=0
  local -a words
  if (( $+commands[base64] )); then
    printf '\e]7771;cmd;%s\a' "$(_mini_b64 "$line")"
    # A line typed with a leading space is never kept in Mini's command history (zsh's HIST_IGNORE_SPACE habit).
    if [[ $line == [[:space:]]* ]]; then
      printf '\e]7771;nokeep;\a'
    fi
    # Split into an array first: a one-word line is a plain string, and [1] of that is its first letter.
    words=(${(z)line})
    word=${words[1]-}
    if [[ -n $word && -n ${aliases[$word]-} ]]; then
      value=${aliases[$word]}
      # An alias of an alias: follow it a few steps, stopping when it names itself (alias ls='ls -G').
      while (( n++ < 5 )); do
        words=(${(z)value})
        first=${words[1]-}
        [[ -n $first && $first != $word && -n ${aliases[$first]-} ]] || break
        value="${aliases[$first]} ${value#$first}"
        word=$first
      done
      printf '\e]7771;alias;%s\a' "$(_mini_b64 "${value[1,1024]}")"
    fi
  fi
  printf '\e]133;C\a'
  _mini_ran=1
}

# Before each prompt: the end mark of the command that just ran (with its exit code), the folder, the prompt mark.
_mini_precmd() {
  local code=$?
  emulate -L zsh
  if [[ -z $_mini_ready ]]; then
    # First prompt: your startup files are done, so hook the command start now, after whatever they hooked.
    _mini_ready=1
    preexec_functions+=(_mini_preexec)
    # A prompt that already marks itself (iTerm2, VS Code, powerlevel10k's option) is not marked twice.
    if [[ ${PS1-} == *'133;A'* || -n ${ITERM_SHELL_INTEGRATION_INSTALLED-} || -n ${VSCODE_SHELL_INTEGRATION-} || ${POWERLEVEL9K_TERM_SHELL_INTEGRATION-} == true ]]; then
      _mini_marks=
    fi
  fi
  if [[ -n $_mini_ran ]]; then
    _mini_ran=
    [[ -n $_mini_marks ]] && printf '\e]133;D;%s\a' $code
  fi
  _mini_cwd
  [[ -n $_mini_marks ]] && printf '\e]133;A\a'
  return 0
}

precmd_functions+=(_mini_precmd)
