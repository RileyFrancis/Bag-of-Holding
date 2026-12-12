# CLAUDE.md (client)

The Expo port of Bag of Holding: one codebase for iOS, Android and web. The app at the repo root
is the reference and stays live until this one catches up; [PORT-PLAN.md](PORT-PLAN.md) has the
stages. The root CLAUDE.md invariants still describe the behavior to reproduce.

@AGENTS.md

## Rules for the port

- **Never edit the root app** (`../index.html`, `../src/`) while porting. Read it as the spec.
- **`../data/` is shared, never copied.** Import it through `src/data/`; Metro watches that folder
  (`metro.config.js`). A data file change must keep working in both apps.
- **The Firebase data shape is the contract with the root app**: RTDB paths, the cloud save as one
  JSON string, party, chat and roll message shapes. Both apps run against the same project until
  cutover, so a shape change breaks the other app's users.
- Saves from the root app must load here: port `normalizeSavePayload()`,
  `migrateInstanceTemplateIds()` and `LEGACY_ITEM_IDS` as they are, with their tests.
- Rules logic (no React, no platform APIs) goes in `src/core/` so it can be tested with plain Node.
- Every colour comes from `src/theme/palette.ts`; never write a colour literal in a component.

## Style

[../STYLE.md](../STYLE.md) applies, with these TypeScript adjustments:

- Files are ES modules: no `'use strict'`, and no `_` prefix on helpers. Anything not exported
  is already file-private, so the export list marks the public surface.
- Every exported function gets a `//` doc comment; React components count.
- File and folder names are kebab-case, except Expo Router's `_layout.tsx` and `[param].tsx`.
