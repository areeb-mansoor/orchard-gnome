# SPDX-License-Identifier: GPL-3.0-or-later
# A short prompt in the style of a Mac's Terminal: folder, git branch, then % on its own line.
__orchard_prompt() {
    local last=$? branch='' dirty='' dir=${PWD/#"$HOME"/\~} mark='\[\e[1m\]%\[\e[0m\]'
    [ $last = 0 ] || mark='\[\e[1;31m\]%\[\e[0m\]'
    # the last three folders are enough
    local IFS=/; local -a parts=($dir); unset IFS
    [ ${#parts[@]} -le 4 ] || dir="${parts[-3]}/${parts[-2]}/${parts[-1]}"
    __orchard_dir=$dir
    if __orchard_branch=$(git symbolic-ref --short -q HEAD 2>/dev/null || git rev-parse --short HEAD 2>/dev/null); then
        branch=' \[\e[35m\]${__orchard_branch}\[\e[0m\]'
        [ -z "$(git status --porcelain --untracked-files=no 2>/dev/null | head -1)" ] || dirty='\[\e[33m\]*\[\e[0m\]'
    fi
    # the names go in as variables, so nothing in them can run as a command
    PS1='\[\e]0;\w\a\]\[\e[1;34m\]${__orchard_dir}\[\e[0m\]'"$branch$dirty\n$mark "
    return $last
}
PROMPT_COMMAND="__orchard_prompt${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
