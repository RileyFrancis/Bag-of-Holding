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

- [x] Firebase JS SDK (modular, v13) started lazily on the client from `EXPO_PUBLIC_FIREBASE_*`
      (`client/.env`, see `.env.example`); auth persisted with AsyncStorage on native through
      `create-auth.native.ts`, the browser default on web. No config means offline, as in the root.
- [x] Email/password sign-in, sign-up with a display name, password reset, sign-out, and account
      deletion (re-authenticate, delete the cloud save, leave every campaign, delete the user).
      Google sign-in works on web only; iOS and Android need a development build with a native
      Google module, so the button is hidden there.
- [x] Cloud save (`users/<uid>/save`, one JSON string) with the sign-in reconcile, debounced
      push, echo skipping and the conflict modal, which nothing but the user's choice settles.
- [x] App state store: Zustand, shaped like the root `state`. The roster ⇄ working copy bridge
      (`commitActiveCharacter`, `loadActiveCharacterIntoLive`, `ensureCharacter`, applying and
      building the save) is pure in `core/app-state.ts`.

The bridge is checked against the root `characters.js` and `persistence.js` on 600 random saves
that are applied, edited, committed and switched. The sync runs against a fake database in Node
tests, and account deletion's campaign cleanup against the root `campaigns.js`.
`EXPO_PUBLIC_FIREBASE_EMULATOR_HOST` points a build at the local Firebase emulators.

Two deliberate differences from the root:
- Nothing is pushed before the sign-in reconcile settles or while the conflict is open. The
  root's debounced push can fire in that window and silently overwrite the account.
- A save the root throws on loading (a non-array `equipLayout`, a null instance beside a
  homebrew item) loads here instead.

Open: like the root, a device that was closed while another changed the save asks on its next
launch, even when it has no edits of its own. Remembering the last synced JSON on the device
would let it take the account's save quietly instead.

## 3. Roster and character sheet

- [x] Home roster: crest, name, level, class, species and item count per card, an Active badge,
      Edit and Delete behind each card's menu, and the welcome in place of a placeholder-only
      roster. A GM's roster stays editable but can't be put in play.
- [x] Character Setup as a modal route (`/character-setup?id=`, no id for a new character): name,
      crest, species, background and alignment with suggestions, class rows with subclass when
      reached, the Level box when classless, the spellbook toggle.
- [x] Character sheet (`/character/<id>`): identity and XP, abilities with saves and skills,
      combat and HP, death saves, statuses, rest, class features, species traits, feats with
      their picks (options, ASI, feat grants, ability increases, homebrew tag choices), the feat
      picker, proficiencies, backstory and appearance in Markdown. An id not in the roster shows
      the not-found page; a pulled save that adds it shows the sheet.
- [x] Solo short and long rests: Pact Magic and healing, Hit Dice, camp food and supplies.
- [x] Every sheet edit commits the working copy to its slot (granting due items) and saves after
      300 ms; going to the background writes a pending save at once.

The rules behind the sheet (`statuses.ts`, `rest.ts`, `roster.ts`, `character-setup.ts`,
`sheet-edit.ts`, `tag-chips.ts`) are checked against the root scripts on random characters, and
roster edits on random saves.

Deliberate differences from the root:
- A phone sheet is one column in a fixed order; the desktop drag-to-rearrange layout is not ported.
- The pending-choices glow is an outline on the cards that ask, plus a banner atop the sheet.
- Hit Dice roll locally; ability, skill and save buttons roll nothing until dice come in stage 6.

Left for later stages: the party's shared rest (vote, GM call) and read-only sheets of other
members (stage 6); usable homebrew in the sheet's registries (stages 6 and 7); spells (stage 4).

## 4. Spells

- [x] A Sheet | Spells switch under the character header, shown while the spellbook is on.
- [x] Your Spells: slot tiles for the blended pool and Pact Magic (tap a pip to spend or refill),
      spells granted by homebrew tags, then the picked spells by level, each castable. Holding a
      spell opens the cast wheel (`HoldWheel`, reusable): one option per slot level, spent ones
      greyed; drag to one and let go to cast, let go in the middle to cancel. Screen readers get
      one action per option instead.
- [x] The spell list: everything the character's classes reach (and other classes, for feats),
      grouped by class, by school or as one list, with search; matches outside the filters are
      listed greyed and still pickable. It slides out from a tab on the right edge, leaving a strip
      of Your Spells in view (docked beside them from 960 px). The tab carries a dot while spells
      wait to be picked.
- [x] School glyphs in each school's tint, large in a spell card's corner under the grime patch,
      and small on list rows and the school filter chips.
- [x] Filters: class boxes (own classes opt-out, others opt-in), school, casting time, components,
      range and duration chips, Clear per group and Reset. Kept on the device under the root's
      `dnd_inventory_spellbook` key, never in the save.

The spellbook rules (`core/spellbook.ts`) are checked against the root `spells.js` on random
characters with random homebrew: class rows, the pool, every facet tag and option, filters,
grouping, granted spells, class and chip edits, and reading stored preferences.

Deliberate differences from the root:
- Letting go in the middle of the cast wheel cancels; the root casts the cheapest slot. A tap
  folds the card's description instead of casting, and a cantrip's wheel has one option.
- The hover card is a Details fold.
- The grime patch is not warmed with the root's `sepia()`; on its near-black stain the shift is
  invisible.

Left for stage 6: posting a cast to the party chat (`kind: 'cast'`).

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

- Phone layout for the inventory and the three-panel desktop views.
- Whether the web build keeps desktop features (hotkeys, hover cards) through platform files.
