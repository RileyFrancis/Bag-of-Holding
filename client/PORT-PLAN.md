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

- [x] An Inventory | Sheet | Spells switch under the character header; Inventory opens first.
- [x] The grid: carry zones banded and ruled as in the root, the rows past the lowest item fading
      out, cells sized to the screen (44 px at most). Items draw in their rarity colour with the
      stack count and an equipped mark. Tap an item for its card; hold it (220 ms) to drag, the
      ghost snapping green or red, with the page scrolling when the drag nears its edge. R turns a
      dragged item on the web.
- [x] Placing on a phone: Place (or Move) on an item's card picks it up and a bar names it with
      Rotate and Done; a tap on the grid puts it down where it fits (clamped inside the grid), a
      refused spot flashing red. A new non-stacking item stays held to drop several; a stack asks
      how many. On the web a mouse shows the ghost under it and R and Escape work.
- [x] Container tabs (Inventory, then each placed container), a grid/list switch kept on the
      device (`dnd_inventory_layout`), Needs Placement with Stash All and Delete All, and the
      weight readout, whose tap shows the three carry levels in their statuses' own words.
- [x] The Items list in the right-edge drawer (`components/edge-drawer.tsx`, now shared with the
      spell list): search, rarity, tag, sort and direction, the device's folders (create, rename,
      delete, open or close all, restore defaults, file an item), and variant families folding
      under their card. Folders and sort keep the root's `dnd_inventory_folders` and
      `dnd_inventory_sort` keys, so a browser shares them with the root app.
- [x] An item's card: rarity, weight, cost, stack, granted-by, damage, source, attunement, tags,
      description and abilities; Place, Stash, File, Edit or Copy for a list item; Move, Rotate,
      Equip or Unequip, Another, Stash, Edit and Remove for a carried one.
- [x] Equipment: slot cards by section, a picker per slot (attunement-only slots list only items
      that need it), Equip to Slot from an item's card, and Configure Slots (rename, show, side by
      side, attunement only, reorder, add, remove, reset) saved on the character. The coin purse
      counts every coin carried, with + and − that top up or spend the smallest stacks first.
- [x] The item editor as a modal route (`/item-editor`, `?id=` to edit, `?copy=` to copy), with
      the root's fields and a shape painter that grows as it is painted into.

The moves (`core/inventory.ts`) are checked against the root's placing, drag, context menu,
stash, equipment and inventory-list code on 120 random sequences of 70 steps (place, add from the
list, stash, drag and merge, rotate, stash all, remove, equip, unequip, add and remove coins,
open a container, a Strength change), comparing instances, equip slots and the grid after each
step. The Browse list (`core/item-browse.ts`) is checked against the root's folders, sort and
family filter on random stored preferences, and the painter's growth against `shape-painter.js`.

Deliberate differences from the root:
- No drag onto an equip slot; an item is equipped from its card or the slot's picker.
- An item is dragged after a hold on every platform; a quick swipe scrolls the page.
- Removing an item also clears the equip slots pointing at it and removes a container's
  contents; deleting a custom item removes the copies carried. The root leaves these behind,
  equipped or invisible but still weighed.
- Only the character's own custom items can be edited or deleted; any other item offers Copy,
  which opens the editor on a new item made from it.
- Item images are not drawn (the catalogue has none); the editor keeps the field.
- The equip layout lives only on the character; the root's old per-browser `dnd_slot_config`
  copy is not read.

Left for stage 6: buying from and selling to shops, giving items to party members, and showing
another member's inventory read-only.

## 6. Party

- [x] Home lists the campaign bookmarks, most recently played first, with New Campaign and Join
      (a code and the character who plays), and each card's menu: Rename and Campaign settings
      for a GM, Leave (a player) or Delete (a GM). A card enters the campaign; entering another
      table asks to leave the current one first, and a campaign gone from Firebase offers to drop
      its bookmark. `/campaign/<code>` shows the table this device sits at, or offers to enter it;
      the URL alone never joins.
- [x] The campaign screen: My character (or the member opened) | Party | Chat | Shops, with
      Dice, Settings (GM) and Leave, which ends the session and keeps the seat. A player opening
      a member gets their sheet read-only under a banner; a GM opening a player edits their
      items and sheet, written to that player's roster entry. `/character/<id>` follows a seated
      session: the seated character opens there, another waits for the session to end.
- [x] Presence as in the root: a heartbeat, `onDisconnect` re-armed from `.info/connected` on
      every reconnect, a sweep that redraws only when a claim lapsed, and dots read against the
      server clock. Edits reach the roster entry 400 ms after they pause; a GM's edit to your own
      items is taken in and saved here too. Being dropped from the roster is the kick: the
      session ends, the bookmark goes, and a notice says so.
- [x] Chat: the last 200 lines as plain text, run-on lines without the name, a roll or a cast
      drawn as a card. A new line from someone else pops a bubble over any screen; the backlog
      and your own rolls never do.
- [x] Dice: ability checks, saves, skills and Initiative roll from the sheet on a tap, a hold
      opening the Adv / Dis ring; the dice tray rolls a free handful with a modifier, straight
      or twice, and lists the last three. A roll shows as a card for a few seconds and, at a
      table, is said in the chat (`kind: 'roll'`, `pool` only for mixed sizes). A cast is said
      too (`kind: 'cast'`).
- [x] Shops: the list and a shop's shelf for everyone it is revealed to, buying with a quantity
      (the stock line is claimed by a transaction before any coin moves, then paid from the
      purse with change, and the item granted); for the GM, making, editing, deleting, revealing
      (hidden, everyone, chosen players), a price percentage, adding items and editing a line's
      stock and price.
- [x] The party's rest: short rests shared through a transaction on `rest/shortRestsLeft`; a long
      rest asked of the party, the vote, the GM's call with the tally (or opened early), camp
      supplies pledged by transaction, and the outcome acted on only by a client that watched it.
- [x] Campaign settings for the GM, saved as one JSON string, and usable homebrew: the party's
      shared homebrew and your own, by access targets and the campaign's rules, layered into the
      sheet's registries and item templates (`state/game-data.ts`).

The party rules are checked against the root: `dice.test.ts` (2000 seeded rolls, every formatter,
the chat payload's round trip, the bubble feed over random logs), `shop.test.ts` (visibility,
prices, payment plans and the purse after, the stock claim, granting, adding stock) and
`party.test.ts` (presence and roster lines, kick detection, bookmarks, the rest transactions and
tally, and the homebrew usable for 500 random accounts at random tables).

Deliberate differences from the root:
- The shop's add picker never lists an `abstract` family header.
- A GM's edit to a player's items is saved on the player's device as it arrives; the root
  takes it into the working copy only, so a reload before the next edit lost it.
- A roll's card stays in place instead of flying to a corner chip, and the dice tray lists the
  history; the roll's breakdown is its detail line, without the hover card of parts.
- Bubbles float over every screen rather than over the chat tab.
- A vote, decision or supplies card can't be dismissed, as in the root; the solo rest is
  unchanged.

The root has no selling to shops or giving items to members, so neither is ported. Initiative
order on the battle map waits for stage 8.

## 7. Homebrew editor

- [x] The homebrew tree on the home screen: folders, every kind, characters' own custom items,
      renaming, moving, deleting, and "Enable for" (campaigns and characters, inherited from the
      folders above). Open folders stay on the device, outside the save.
- [x] The editor for all seven kinds (`app/homebrew-editor.tsx`): the form from field specs, a
      class's features level by level, a species' traits, the shape painter, and a guard on
      leaving with edits.
- [x] The tag editor: tags and links drawn as chips in the text, `/` and `@` completion, each
      tag's fields (nested tags included), its own undo, and the source view.
- [x] The preview: the entry as the app draws it, at any level, its choices pickable, what its
      tags do to a sample character ("Try it"), and its problems, each leading to its tag.

Checked against the root: `homebrew-tree.test.ts` (random trees, moves and access),
`homebrew-forms.test.ts` (fields, defaults and the saved entry for random values) and
`tag-editor.test.ts` (menus, labels, and random edits that must read back as they were shown).

Deliberate differences from the root:
- The editor is one text box, so it works on phones: a tag is a `‹label›` in the text, drawn as
  a tinted chip with its brackets hidden, and edited in a panel under the box instead of inside
  it. A phone's box draws the chips itself; on the web a styled copy of the text sits under a
  see-through textarea, which grows to fit rather than scrolling. Copying on the web takes the
  tag syntax; on a phone it takes the labels, and Show source copies the syntax.
- A link with letters typed straight after it is saved with its id quoted
  (`@spell:"mending"s`), which both apps read. The root saves `@spell:mendings`, a broken link.
- Homebrew is refiled from a row's menu (Move to…) rather than by dragging.
- The preview's level is a stepper with stops rather than a slider.

## 8. Battle maps

Map view (Skia), tokens, fog ray-fans, elevation, initiative.

## 9. Cutover

- Web: `npx expo export --platform web` (static output) deployed to Cloudflare Pages.
- Old links: `/character#<id>` and `/campaign#<code>` redirect to the new path routes.
- Native: EAS Build and store submission.
- Retire the root app.

---

## Open decisions

- The three-panel desktop views.
- Whether the web build keeps desktop features (hotkeys, hover cards) through platform files.
