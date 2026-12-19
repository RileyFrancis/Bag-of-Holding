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
  Core imports use relative paths with the `.ts` extension (Node runs them directly).
- **A port is checked against the root code it replaces**: `src/core/test-support/root-app.ts`
  runs root scripts in a `vm` sandbox on the real data files. Compare large results item by
  item and report only the first difference; a full diff of the catalogue exhausts memory.
  The sandbox stubs the DOM and any global from a file it didn't load, so only load-time wiring
  is faked: never compare a value that came from a stub.
- **App state lives in the Zustand store** (`src/state/app-store.ts`); write it only through the
  functions in `src/state/`, which apply the pure moves in `core/app-state.ts`.
- **Firebase starts lazily, in an effect** (`getFirebase()`), never at import: the web build
  renders every route statically in Node. Platform differences go in `.native.ts` files.
- `npm test` runs `src/**/*.test.ts`; also run `npm run typecheck` and `npx expo lint`.
- Every colour comes from `src/theme/palette.ts`; never write a colour literal in a component.
- Anything that changes whose sheet is on screen or which homebrew is usable must pass the new
  state through `withUsableHomebrewItems()` (`app-store.ts`), or homebrew items vanish from `db`.
- Party writes go through `state/party-session.ts` and friends; saved edits reach the party via
  `addSavedChangeListener()`, so `account-sync.ts` never imports the party. Online dots read
  `presenceClock` from the store, never `Date.now()` in a render.
- On the web the tag editor's chips are a styled copy under a see-through textarea
  (`chip-text-box.tsx`): a chip style may change colour and decoration, never font, weight, size,
  spacing or padding, or the caret drifts off the glyphs.
- A scroll view around a `HoldWheel` or an `InventoryBoard` must be gesture handler's
  `ScrollView`, or a held drag both aims the wheel (or moves the item) and scrolls. The ring
  draws in `SelectionWheelHost` at the root, so it sits under native modal routes.

## Style

[../STYLE.md](../STYLE.md) applies, with these TypeScript adjustments:

- Files are ES modules: no `'use strict'`, and no `_` prefix on helpers. Anything not exported
  is already file-private, so the export list marks the public surface.
- Every exported function gets a `//` doc comment; React components count.
- File and folder names are kebab-case, except Expo Router's `_layout.tsx` and `[param].tsx`.
