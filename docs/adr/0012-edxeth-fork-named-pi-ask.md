# pi-ask is edxeth's fork, named pi-ask

pi-ask is now `edxeth/pi-ask`, a fork of `FasalZein/pi-ask` (git remote `upstream`), and its package name is `pi-ask`, like the owner's other extensions (`pi-subagents`, `pi-langfuse`). The owner runs it as a local extension from Pi's global extensions folder instead of a `git:` package, so local branches load without a push. Pull requests, releases and issues go to `edxeth/pi-ask`. Keeping the name `@fasalzein/pi-ask` and repointing only the links was rejected, because the settings title and the model instruction would still name another owner's package.

This supersedes the package name of ADR 0004 and the repository of ADR 0009. Their other points stand: the config file `pi-ask.json` with its legacy fallback, the bridge channels, the `ask_user` and command names, no npm publication, and manual GitHub releases.
