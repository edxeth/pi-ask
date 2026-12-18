# Anti-slop provenance

- Source: the local `install-anti-slop` agent skill (`~/.agents/skills/install-anti-slop/assets/anti-slop`), copied on 2026-12-18 with its `scripts/install.mjs`.
- Upstream repository and commit: unknown. The skill copy is not a Git checkout and records no revision.
- Snapshot identity: `find . -type f | LC_ALL=C sort | xargs sha256sum | sha256sum` over the copied files, run inside this directory before this file was added, gives `24f771967ed0c6595fcac4adb93086b4996ccb06a570146f059e720bbf807acf`.
- Installed path: `tools/oxlint/anti-slop/`. `oxlint.config.ts` loads `index.ts`. The opt-in Effect plugin in `effect/` is copied but not registered, because the project does not depend on `effect`.
- Local changes: none. `vendor/eslint-stylistic/` keeps its own `LICENSE` and `UPSTREAM.md`.
- Exclusions: oxlint, oxfmt and fallow skip this directory, so its code is not held to the project's rules.
