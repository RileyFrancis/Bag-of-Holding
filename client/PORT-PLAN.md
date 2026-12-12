# Expo Port: Plan

Goal: one Expo codebase that serves iOS, Android and web, replacing the root app once it
matches it. The root app keeps shipping until then; this folder is built alongside it.

Each stage leaves the client runnable (`npx expo start`, then `w` for web or Expo Go for a
phone).

---

## 0. Scaffold (done)

- Expo SDK 58, TypeScript, Expo Router under `src/app/`.
- Routes `/home`, `/character/[id]`, `/campaign/[code]`; `/` redirects to `/home`.
- `../data/` imported directly through Metro's `watchFolders`.
- Light and dark palettes ported from `tokens.css` into `src/theme/palette.ts`.

## 1. Core: rules and data, no UI

Port the pure logic into `src/core/` as typed modules, with Node tests:

- [x] constants, item templates, stack helpers, costs, shapes
- [x] `items.csv` + `magic-items.json` loading and the variant/abstract family build
      (parity-tested against the root `items.js`)
- [x] legacy template id migration
- [x] save normalization: character meta and classLevels, abilities, campaign bookmarks and
      settings, homebrew store, the cloud record (fuzz-tested against the root code)
- [x] grid occupancy, `rebuildGrid` unplacing, carried weight and encumbrance (fuzz-tested
      against the root code; Strength is passed in until effects are ported)
- [x] the rules registries (classes, species, feats, spells, slot tables, statuses) as one
      `GameData` value, with usable homebrew merged in by `addHomebrewToGameData()`
- [x] abilities, proficiency, skills and saves, multiclass spell slots, Pact Magic, casting
      options and slot spending
- [x] tags parser, effects (item grants and undo as pure slot edits), feature rows and choices,
      pending picks, feat prerequisites, ref lookups
- [x] the markdown parser, producing a sanitized node tree, not an HTML string (parse5 parses
      raw HTML the way a browser `<template>` does)

The root `tools/test-tags.js` and `tools/test-effects.js` cases are ported as the spec. Random
characters with random tagged homebrew are checked against the root rules on every derived
value, and the root `markdown.js` renders into a parse5 mini DOM so its sanitizer and tree are
compared directly.

Left for later stages: which homebrew is usable (access targets, party sharing and campaign
settings; stage 2 and 6) feeds `addHomebrewToGameData()`, and the pickers themselves are UI.

## 2. Accounts and sync

- Firebase JS SDK (modular), auth persisted with AsyncStorage on native.
- Email/password sign-in; Google sign-in needs a development build (not Expo Go).
- Cloud save read/write with the conflict modal; never resolved on the user's behalf.
- App state store (Zustand or a reducer) shaped like the root `state`.

## 3. Roster and character sheet

Home roster, character setup, character sheet, statuses, rest. These are mostly forms, so they're
the quickest stage to get usable on a phone.

## 4. Spells

Spellbook, slots, casting, class/school filters.

## 5. Inventory

The grid with drag, rotate and stack (gesture-handler + Reanimated), browse list, folders,
equipment, coins. Needs a phone layout designed for it, not a shrunk desktop one.

## 6. Party

Campaign join and leave, roster and presence, chat, dice and rolls, shops with the stock
transaction, party homebrew.

## 7. Homebrew editor

Tag editor with `/` and `@` completion, preview.

## 8. Battle maps

Map view (Skia), tokens, fog ray-fans, elevation, initiative.

## 9. Cutover

- Web: `npx expo export --platform web` (static output) deployed to Cloudflare Pages.
- Old links: `/character#<id>` and `/campaign#<code>` redirect to the new path routes.
- Native: EAS Build and store submission.
- Retire the root app.

---

## Open decisions

- State library (Zustand vs. a reducer with context).
- Phone layout for the inventory and the three-panel desktop views.
- Whether the web build keeps desktop features (hotkeys, hover cards) through platform files.
