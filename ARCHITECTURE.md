# Architecture

How the code is arranged and why: each functional part, how the parts connect,
and the reasoning behind ambiguous design decisions. [CLAUDE.md](CLAUDE.md) lists
the invariants that would cause a silent bug if broken, and [STYLE.md](STYLE.md)
the code style rules.

## The shape of it

No framework, no bundler, no dependencies, no build step. Static files served
as-is. Everything below follows from that.

```
index.html              Static shell — every DOM element referenced by JS, with stable IDs
about.html              The static /about page — plain HTML for search engines, no app scripts
VERSION                 The app version, one line — bumped by hand
_redirects              Cloudflare Pages: /home, /character, /campaign all serve index.html
.env                    Firebase credentials for local dev (gitignored, optional)
.env.example            Template for .env
icons.html              Attribution for the icon set
src/css/                All styles, one file per concern
src/js/                 Application logic, one file per concern
data/
  items.csv             Default item database, loaded at startup
  _item_dtypes.csv      Reference: the allowed values for each items.csv column
  magic-items.json      DMG magic items — overlays on items.csv bases, materialized at load
  classes.json          The classes the app knows, and the features each grants
  species.json          The species the app knows, and the traits each grants
  feats.json            Every PHB feat: category, prerequisites, its +1, the text
  spell-slots.json      Spell slots each class grants, indexed by that class's level
  spells.json           Every spell the app knows, each tagged with its classes
  statuses.json         The statuses (conditions) a character can be under
img/                    Image assets — the icon set, the paper texture and its torn-edge masks
functions/
  firebase-env.js       Cloudflare Pages Function: serves the Firebase keys on a
                        deploy, from the host's environment variables
tools/
  serve.py              Local dev server: http.server plus the app's routes
  make-og-image.py      Draws img/og-preview.jpg, the link-preview picture (needs Pillow)
  make-paper-tear.html  Draws img/paper-tear*.png, the torn edge of every paper sheet
  shape-editor.html     Standalone helper for drawing item shapes
  spell-editor.html     Standalone helper for authoring data/spells.json entries
  test-tags.js          node tools/test-tags.js: round trips, hostile input and type rules for tags.js
  test-effects.js       node tools/test-effects.js: choices, nesting, stale picks and stat sums in effects.js
  test-markdown.html    Browser checks for markdown.js's sanitizer and the tag chips (open via serve.py)
  validate-items.py     Checks items.csv + magic-items.json (ids, bases, shapes, name clashes)
```

Formatting and linting run only as git hooks, so the app still has no build step
and no root `package.json`. Their tooling lives in `.githooks/` (its own
`package.json`, the ESLint config, the hooks) beside the root dot-files
`.prettierrc.json`, `.prettierignore`, `.ruff.toml` and `.lintstagedrc.cjs`. The
dot-paths keep it off the deploy: Cloudflare Pages serves the repo root and
skips dot-paths, and a root `package.json` could make it install `node_modules`
into the served folder. The ESLint config reads every top-level name in
`src/js/` as a global, since the classic scripts share one scope; that keeps
`no-undef` able to catch a misspelled name.

## Load order is behavior

The JS files are **classic scripts sharing globals — not ES modules**. There are
no `import`/`export` statements: a `function` or `const` at the top level of one
file is visible to every file after it, and each carries its own `'use strict'`,
since strict mode is per-script. Top-level code (element lookups,
`addEventListener` calls) runs at load time in file order.

So the `<script>` block at the bottom of `index.html` is the dependency order,
and changing it changes behavior. Adding a file means adding a tag there, in the
right position.

The same goes for `src/css/`: the `<link>` tags in `<head>` are in cascade
order, and reordering them is a cascade change. `tokens.css` must stay first —
it defines every colour and geometry custom property the other files read.

## `src/js/`

In load order.

| File | Contents |
|------|----------|
| `items.js` | CSV parsing into `DEFAULT_ITEMS` |
| `constants.js` | Constants read by more than one file: grid geometry, rarities, sheet abilities/skills, folder and homebrew kinds, battle-map defaults, the default equip layout |
| `state.js` | The `state` object and convenience accessors |
| `escape.js` | The Escape key: each panel registers a layer and tier, and one press closes the topmost open one. With nothing open it does nothing; it never leaves the character for home |
| `pending-choices.js` | The reminder glow on unmade choices, the route to them, and the edge indicators |
| `folders.js` | Browse-list folders: model, persistence, folder modals |
| `item-sort.js` | The Browse list's sort order: the modes, their persistence, the menu |
| `shapes.js` | Rotation, shape cell and bounding-box math |
| `shape-painter.js` | The item shape painter dialog (both item forms), and the in-form preview |
| `grid.js` | Fit tests, place/remove, `rebuildGrid`, id generation |
| `render-grid.js` | `renderGrid`, `renderAllItems` |
| `inventory-list.js` | The inventory's list layout and the grid/list switch; in the list layout a new item drops into the first free spot instead of PLACING mode |
| `render-sidebar.js` | `renderItemList`, the centred item details card |
| `render-stats.js` | Inventory weight / encumbrance readout and its hover card |
| `drag-ghost.js` | The ghost element that follows the cursor |
| `drag-scroll.js` | Edge auto-scroll: a held drag near a panel's edge pulls it along |
| `interaction-placing.js` | PLACING mode |
| `interaction-drag.js` | DRAGGING mode, plus R-key rotation |
| `interaction-context.js` | Item clicks, context menu |
| `modals.js` | Tabs, filters, character / item-editor / stack modals, and the modal helpers (Escape presses a modal's `data-escape` back/close button, else its Cancel) |
| `helpers.js` | Shared formatting and lookup helpers |
| `persistence.js` | `autoSave`, `autoLoad`, save payload build/apply |
| `theme.js` | Light/dark palette switching and the settings modal |
| `panels.js` | Side-panel resize handles, collapse, and reopen buttons |
| `appearance.js` | The accent colour, its per-theme resolution, and the hue wheel |
| `paper-edge.js` | Paints the torn paper edge's border-image from the live palette, for browsers without mask-border |
| `firebase-config.js` | Parses `.env` into `FIREBASE_CONFIG` (`null` when absent) |
| `party.js` | Firebase party sync and party UI |
| `auth.js` | Firebase sign-in, the login modal, the Settings account row, account deletion |
| `cloud-save.js` | Mirrors the save file to `users/<uid>/save` while signed in |
| `character-tabs.js` | Per-character tabs, and the sheet/inventory switch |
| `characters.js` | The account's roster of characters, and the home screen |
| `campaigns.js` | Campaigns: the bookmark model, entering and leaving, the home section |
| `campaign-settings.js` | The GM's campaign rules (rests, homebrew, creation, progression): the node, the reader, the modal |
| `homebrew.js` | The account's homebrew: its store, the home screen's file tree, drag-to-refile |
| `homebrew-editor.js` | The New Homebrew panel: the kind picker, and each kind's form |
| `homebrew-preview.js` | The panel's live preview: the entry as the app shows it, Try it on a sample character, the problems list |
| `homebrew-share.js` | Enabling homebrew for characters/campaigns, what is usable now, the party node |
| `router.js` | The address bar: `home` / `character#<id>` / `campaign#<code>`, Back/Forward |
| `character-sheet.js` | Page one of the 2024 sheet: abilities, skills, combat stats |
| `class-features.js` | The class registry, and the sheet's Class Features section |
| `species-traits.js` | The species registry, and the sheet's Species Traits section |
| `feature-choices.js` | Picks a feature, trait or feat asks for (options, Ability Score Improvement, a granted feat, a feat's +1), and their picker on the card |
| `feats.js` | The feat registry, prerequisite checks, the sheet's Feats section, and the feat picker modal |
| `effects.js` | What homebrew tags do to a character: the effects walk, stat totals, granted proficiencies, spells, feats and features, and item grants (see Homebrew tags) |
| `tag-choices.js` | The picker a `/choice` tag becomes on an owned card, and making or undoing a pick |
| `tags.js` | The homebrew tag language: parser, serializer, tag and ref registries, type checks, `@` and `/` search (see Homebrew tags) |
| `tag-chips.js` | Tags and refs drawn as read-only chips for `markdown.js`, and the hover card a ref chip opens |
| `tag-menu.js` | The `/` and `@` typeahead the tag editor inserts from: one shared popup, filtered to what fits |
| `tag-editor-chips.js` | A tag drawn as an editable chip in the tag editor: its fields, slots and lists |
| `tag-editor.js` | The tag editor every homebrew description uses: prose plus chips, its caret, keys, undo, paste, Show source (see Homebrew tags) |
| `markdown.js` | Markdown to HTML for the written sections, and the sanitizer |
| `sheet-prose.js` | Backstory & Appearance: the editor/preview swap |
| `statuses.js` | The status registry, and the sheet's Statuses section and its picker |
| `sheet-layout.js` | The sheet's sections as widgets: the split tree, drag-to-tile |
| `character-setup.js` | The Character Setup modal: name, species, background, class rows, and the parchment option picker beside it |
| `equipment.js` | Equip slots, layout editor, equip/unequip |
| `shop.js` | The left panel's tabs, GM shop editor, player shopfront, paying |
| `chat.js` | The campaign's chat log, and the sidebar's Chat pane |
| `dice.js` | Rolling: the tumbling number, the corner stack, the advantage wheel, the dice dock |
| `rest-effects.js` | What a short or long rest restores, spending Hit Dice, and the food a camp is stocked from |
| `rest.js` | The rest buttons, the short rest tray, and the long rest's vote, GM decision and camp supplies |
| `battlemap.js` | Battle maps: the model, the Firebase seam, and line of sight |
| `battlemap-library.js` | The GM's Maps pane, and the import / creature dialogs |
| `battlemap-view.js` | The map itself: the camera, the canvas, the fog, the pointer |
| `battlemap-initiative.js` | The turn order: the model, the panel, the GM's group roll |
| `tooltip.js` | Hover tooltip |
| `main.js` | `_initApp()` and the single call to it |

## `src/css/`

In cascade order. A rule's file is its subject; where two could claim it, the one
that owns the element wins.

| File | Contents |
|------|----------|
| `tokens.css` | Both palettes, `--cell` / `--cols`, and the map of this set |
| `base.css` | Reset, body, type, form controls, buttons |
| `icons.css` | The icon PNGs as `.ico` glyphs, masked over `currentColor` |
| `layout.css` | The app shell: header, weight readout, main split, panel resizing |
| `inventory.css` | The torn sheet, grid cells, placed items, the drag ghost |
| `sidebar.css` | The right panel: item list, folders, menus |
| `modals.css` | Modal chrome, the item form's shape preview, and the shape painter |
| `character.css` | The character tabs, and page one of the 2024 sheet |
| `character-setup.css` | The sheet's gear button, and the class rows and option picker in the setup modal |
| `sheet-layout.css` | The sheet's split containers, resize seams, drop feedback |
| `class-features.css` | The feature cards and badges — Class Features, Species Traits and Feats — and a card's picker |
| `feats.css` | The feat picker modal, and the Remove button on a hand-added feat |
| `sheet-prose.css` | The written sections: the bar, the editor, and the rendered prose |
| `statuses.css` | The Statuses section's chips, and the picker that adds them |
| `party.css` | Party header badge, sidebar Party tab, party modal, kick |
| `campaigns.css` | The home screen's Campaigns section, its cards, and the campaign modal |
| `homebrew.css` | The home screen's Homebrew section, its file tree, and the New Homebrew panel and its preview |
| `chat.css` | The sidebar's Chat pane, its messages and composer, and a roll said in it |
| `dice.css` | The flying number, the corner stack, the wheel, the hover card, the dice dock |
| `rest.css` | The rest buttons under the dice button, the short rest tray, the rest prompt card |
| `pending.css` | The pulsing reminder glow and the scroller edge indicators |
| `battlemap.css` | The map button, the map view, and the GM's library pane |
| `initiative.css` | The turn order panel over the board, and its group-roll dialog |
| `equipment.css` | The equip rack, the left-panel tabs, the layout editor |
| `shop.css` | The GM shop editor, the player shopfront, and their modals |
| `tags.css` | Homebrew tag and ref chips in rendered text, the ref hover card's subtitle, and a card's choice picker |
| `tag-editor.css` | The homebrew tag editor: its surface, its editable chips, and the `/` and `@` menu |
| `tooltip.css` | The hover tooltip |
| `item-details.css` | The item details card, a larger hover card with no backdrop |
| `stash.css` | The stash (items needing placement) and the container tabs |
| `coins.css` | The multi-denomination cost input and the coin purse |
| `settings.css` | The settings modal, the theme picker, and the info pages |
| `appearance.css` | The Appearance page's colour rows and the hue wheel |
| `auth.css` | The sign-in modal, the Settings account row, cloud conflict |
| `home.css` | The home button, the roster page, and the character cards |
| `about.css` | about.html only — not linked from index.html |

## The grid

- 15 columns fixed (`GRID_COLS`), rows = Strength × 3 (`getCarryingStrength()`, tags included) — three equal zones:
  normal carry, encumbered, heavily encumbered.
- Cell size is 44px (`CELL`).
- `state.grid` is the authoritative occupancy map. The placed-item `<div>`s are
  purely visual and are rebuilt from it by `renderAllItems()`.
- **The grid can shrink under the items on it.** Strength going down takes rows
  away, and so does editing a container's interior size. `rebuildGrid()`
  fit-tests every instance before re-placing it and unplaces whatever no longer
  fits, which drops it into that grid's Needs Placement list.

Shapes are 2D arrays of `0`/`1`, and weight is the count of `1`s — 1 lb per
cell. Stackable items always use `[[1]]` and carry a `stackSize`: how many units
fit in that one cell, so each unit weighs `1 / stackSize`.

## Interaction modes

```
IDLE
  click sidebar card  → PLACING (ghost follows cursor, snaps to grid)
  pointerdown on item → DRAGGING (item removed from grid, ghost appears)

PLACING
  mousemove  → moveGhost + highlightCells
  R key      → increment rotation, rebuild ghost in place
  click grid → finalizePlacement (stays in PLACING for rapid multi-drop)
  right-click / Escape → cancelPlacing → IDLE

DRAGGING
  pointermove → moveGhost + highlightCells
  pointerup   → place at new position / equip slot, or restore → IDLE
  Escape      → restore original position/rotation → IDLE
```

## The character sheet

Each sheet section is a widget, placed in a tree of row/col splits
(`sheet-layout.js`) the reader drags to rearrange. A split's `size` lives on its
node so it travels with a moved section. The identity block sits outside
`#sheet-layout` in `index.html`, because whose sheet this is should never be
draggable away.

**Pending choices.** `pending-choices.js` recomputes, one frame after any input
event or view change, what the player's own character still has to choose: a
subclass, a feature's pick, or spells the class tables still owe. Each glows
where it is made; on another page, the clicks that lead there glow instead (the
header name for a subclass, the own tab and its menu entry for the sheet or
spell sheet). It is deliberately polled from events rather than called by each
editor, so no edit path can forget it. A GM, having no character, is never
reminded.

## Resting

`parties/<code>/rest` holds the party's remaining short rests and the current
long rest request, which runs `voting` → `supplies` → `accepted` (or
`declined`). Players vote; the GM accepts once every online player has
answered; members then pledge food toward the campaign's camp supplies per
resting character (skipped when the GM needs none). A short rest is one player's, spending one of the
party's shared count. Food is pledged, not taken, until the rest is accepted:
a GM calling it off costs nobody anything. Each member's own client applies
the outcome to its own character, and only for a step it watched happen, so a
reload into an old accepted request rests and eats nothing. Solo play keeps
both rests local.

## Campaign settings

`parties/<code>/settings` is one JSON string of the GM's rules: long rest camp
supplies and HP restored, short rests per long rest and how they heal, which
homebrew kinds are allowed and whether players may bring their own, the ability
score method (stored, not yet enforced) and XP or milestone levelling. Every
reader goes through `normalizeCampaignSettings()`, so a campaign with no node
plays by the defaults. The GM edits it from the campaign card's menu.

`getActiveCampaignSettings()` is what the live character plays by: the table
you sit at, else the most recently played campaign the active character is
seated in (from a copy cached on the bookmark), else the defaults. Rests,
usable homebrew (`_getUsableHomebrew()`) and the XP bar all read it. The cached
`sharedHomebrew` is filtered by the rules when cached, since it no longer
records who shared what.

## Persistence

Four kinds of state, kept deliberately apart:

| What | Where | Synced? |
|------|-------|---------|
| The character roster — inventories, sheets, custom items | `localStorage`, `dnd_inventory_v1` | Yes, to `users/<uid>/save` |
| Browser furniture — theme, accent, panel widths, folders, sort order, sheet layout | One `localStorage` key each | Never |
| Party state — the roster, and everyone's shared view | Firebase, live | It *is* the sync |
| Shops, battle maps, and the table's chat log — a roll included | Firebase only | Not in the save file at all |

That split is the rule to preserve: anything describing *how this browser shows
the app* stays out of the save file, because a GM paging through the party must
keep their own arrangement rather than adopting each player's.

The save file's shape is version 4 —
`{ version, activeCharacterId, characters, campaigns, homebrew }`, under the same
`dnd_inventory_v1` key. `normalizeSavePayload()` folds a single-character save
into a one-character roster; a missing `campaigns` or `homebrew` is filled in by
`normalizeCampaigns()`/`normalizeHomebrew()`, so neither needs a migration. Only custom items are saved, since
the defaults are re-hydrated from `data/items.csv` on every boot.

A character's `icon` (`{ emoji, color }`, both `''` by default) is the crest on its
roster card, set in Character Setup. It lives on the character, not in browser
storage, because it is part of who the character is. `normalizeCharacterIcon()`
keeps one grapheme of emoji and a `#rrggbb` colour; an empty field falls back to
the name's initial and the theme accent, so an older save needs no migration.

Cloud save stores the whole save as **one JSON string**, not a tree: RTDB drops
nulls and empty objects, and the save file is full of both, so a tree write would
silently fail to replicate a deletion.

## Data files

`data/items.csv` is the default item database — one row per mundane item. **An
item's `id` is the slug of its name** (`_getItemSlug()`: `War Pick` → `war-pick`), so
rows can be inserted or reordered freely, but renaming one changes its id — add
the old id to `LEGACY_ITEM_IDS` in `items.js` when you do. That table also maps
the numeric row ids found in old saves, and is applied wherever saved instances
arrive. Never write an id into the code.

| Column | Notes |
|--------|-------|
| `name` | Required — rows with a blank name are skipped |
| `rarity` | `common` \| `uncommon` \| `rare` \| `very_rare` \| `legendary` \| `artifact` \| `special` |
| `description` | Free text |
| `cost` | `15 gp`, `2 gp 5 sp`, … (a bare number is read as gp) |
| `tags` | Pipe-separated — `weapon\|melee\|finesse`; drives the sidebar tag filter |
| `damage`, `damageType`, `mastery` | Optional weapon fields |
| `attunement`, `container` | `true`, or blank for false |
| `stackSize` | How many units fit in one cell; blank or `1` means it does not stack |
| `shape` | Rows pipe-separated, each row 0/1 digits — `11\|01\|10` |
| `containerRows`, `containerCols` | Interior grid size for containers (blank = 5) |
| `properties` | Semicolon-separated — `Finesse; Light; Thrown` |
| `image` | Path to artwork, relative to the project root |
| `source` | Source material — `PHB`, `DMG`, `TCoE`, … ; `HB` (homebrew) for items the player adds in-app |

`data/_item_dtypes.csv` lists the allowed values for every column and is the
reference to check against. `tools/shape-editor.html` draws a shape visually and
prints the `shape` string to paste in.

`data/magic-items.json` is `{ license, items: [...] }`, one record per DMG entry
(not per item). A record with `appliesTo` is an **overlay**: crossed with every
items.csv base it matches, each result inheriting the base's shape/damage/
stacking. Records may carry `variants` (tiers, colours, giant kinds).

| Field | Notes |
|-------|-------|
| `id` | Slug of `name`; generated ids are `<id>`, `<id>~<variant>`, `<id>@<base>`, `<id>~<variant>@<base>` |
| `type`, `typeNote` | The DMG type line — `Weapon` / `Any Melee Weapon` |
| `rarity`, `attunement`, `attunementNote` | As items.csv, plus who may attune (`by a Wizard`) |
| `srd` | `true` = SRD 5.2 text, verbatim (CC-BY-4.0, see `license`); `false` = an original summary — never paste DMG-only text |
| `consumable` | Halves the default price |
| `appliesTo` | `{ any: [[words]], bases: [ids], except: [ids] }` — a clause's words must all be whole words of a base's tags |
| `nameFormat` | `{base}` / `{variant}` tokens — `Flame Tongue {base}`, `{base} {variant}` |
| `variants` | `[{ id, label, rarity?, attunement?, note?, cost? }]` — `note` is appended to the description |
| `shape`, `stackSize`, `damage`, … `container*` | Standalone items only — an overlay inherits them |
| `cost` | Optional; otherwise the DMG price for the rarity (+ the base's cost) |

`python3 tools/validate-items.py` mirrors the loader and fails on an unknown
base, an overlay matching nothing, a bad shape, or two items with one name —
run it after editing either file.

`data/classes.json` and `data/species.json` are the class and species
registries — `{ id, name, source?, hitDie, savingThrows, spellcasting, features: [...],
subclasses?: [...] }` and `{ id, name, size, speed, traits: [...] }` — read at load the
same blocking way. `spellcasting` (`full|half|pact|none`, or `third` on a subclass)
drives the multiclass slot total, and a caster class with no row in
`spell-slots.json` borrows the standard table for its type (Wizard, Paladin,
Warlock), so a homebrew caster gets slots, a spell list and picks. Character
Setup copies the first class's hit die and saves, and the species' size and
speed, onto the sheet only when that class or species changes. Both are
**content, not code**: adding a class or a species should never mean a code
change, and both files are already the shape a user-authored one will take. A
class nests its subclasses (`{ id, name, source?, features: [...] }`); the
character's one free-text `subclass` field is matched against them and a match
folds that subclass's features into the Class Features list. `source` is a
short book label shown as a caption above the cards.

A feature or trait that asks the player to pick something is recognised three
ways (`getFeatureChoice()`): an explicit `options: [...]` list (the species
traits whose prose names their picks inline), a description that says "gain /
choose one of the following" followed by **bold-named** paragraphs, or the name
"Ability Score Improvement". A "one of the following" sentence that also says
"each time", "whenever" or "when you" is a choice made at the table, not one to
save. Picks live in `character.featureChoices`, keyed by card key
(`class:<id>` / `species:<id>`). An Ability Score Improvement writes its +1s
straight into `abilities` and records them, so Undo can take them back off.

`data/feats.json` is `{ id, name, category, prerequisite?, requires?, repeatable?,
abilityIncrease?, description }` per feat, generated from the PHB chapter. A
feature grants a feat when its description says it does ("You gain an Origin
feat", "a Fighting Style feat"; "another feat of your choice" opens every
category), and the Ability Score Improvement offers one in place of its +1s. A
granted feat is saved as `{ feat: id }` under the granting card's key; a feat
added by hand (the background's Origin feat, since backgrounds carry no data
yet) is a `{ key, id }` entry in `character.feats`. Either way the feat's own
card is keyed `feat:<grant key or hand key>`, and its +1 is picked there like
an ASI. The picker checks `requires` (level, a score, armor training,
spellcasting, the Fighting Style feature) and refuses a second copy of a
non-repeatable feat; "Ignore prerequisites" lifts the first check for a DM's grant.
Homebrew feats are saved in this same shape (the editor writes `prerequisite`
from `requires`) and merged in by `getFeatsWithHomebrew()`.

`data/spells.json` is `{ id, name, level, school, castingTime, range, components,
duration, classes: [...], description }` per spell — `description` is Markdown
too, same rules as `classes.json`/`species.json`, but always a single string
here rather than an array. `classes` names entries in `data/spell-slots.json`'s
own class list, matched by name the same case-insensitive way `class-features.js`
matches a character's `classLevels`. Each class there also carries
`cantripsByLevel` / `preparedByLevel` (the class table's columns, indexed by its
own level − 1); `getSpellChoiceShortfall()` sums them across classes against
`knownSpells` to say how many picks are still owed. `tools/spell-editor.html` is a form for
adding or editing entries in this file without hand-writing JSON, with a live
preview rendered through the real `markdown.js`; it writes the file directly via
the File System Access API when the browser supports picking a file to save in
place, and falls back to a download otherwise.

`data/statuses.json` is `{ id, name, description, derived?, maxLevel? }` per
status (`maxLevel` > 1 stacks: each level is the id repeated in the saved list) —
`description` Markdown, same rules again. A status with `derived` (`encumbered` /
`heavilyEncumbered`) is worked out from the inventory by
`getEncumbranceLevel()` and never offered in the picker or saved; every other one
is picked by the player into `character.statuses`, an id list.

The character sheet's written sections (Backstory, Appearance) are Markdown, and
**raw HTML in them is allowed on purpose**. `src/js/markdown.js` is the only
place in the app that turns a string into markup, so its sanitizer is what keeps
one party member's backstory from running code in another's browser. Formatting
survives; anything that can execute, fetch or navigate does not.

## Homebrew tags

Homebrew descriptions can carry **tags** (`/stat{op: add, stat: str, value: 1}`),
which do something when taken, and **refs** (`@spell:mending`), which link to a
thing in the app. `tags.js` parses a string into a tree and serializes it back.
They are stored as text inside the existing Markdown strings, not as a separate
JSON tree: one field means a description and its mechanics can't drift apart, the
string syncs the way RTDB wants, copy/paste just works, and an older client
still shows readable text.

- A tag is only `/` + a known tag name + `{`, a ref only `@` + a known kind + `:`,
  so ordinary prose is never mistaken for one; `tools/test-tags.js` checks every
  shipped description stays plain. A backslash escapes one.
- Refs store a kind-prefixed **id**, never a name: "Shield" is both a spell and
  an item, and renaming a default item changes its slug id.
- The serializer writes fields in schema order (`TAG_REGISTRY`), so re-saving an
  unchanged entry gives an identical string.
- Parsing is total and bounded (6 nested tags, 200 per string, 10,000 chars per
  tag): anything malformed becomes an `invalid` node that keeps its raw text.
  Field types are checked separately (`getTagProblems()`), so the editor can hold
  a half-built tag.

Rendering goes through `markdown.js` like any other description. It lifts each
tag out before parsing (an `@@TAG<n>@@` sentinel, the same trick as its code
spans), so Markdown never mangles tag syntax, and after the sanitizer swaps each
sentinel for a chip that `tag-chips.js` builds with `createElement` and
`textContent`. Inside code a tag shows as its own syntax. A ref chip carries its
kind and id as data attributes and one delegated listener opens its hover card,
so chips cloned out of the feature and spell description caches still work;
those caches add `getHomebrewUsableKey()` to the key of any text with tags,
since a chip shows its ref's current name.

### Effects

`effects.js` turns tags into what they do. `getCharacterEffects()` walks every
source the character owns (species traits and class features at level, picked
and hand-added feats, a homebrew background its free-text background names),
resolves each `/choice` against the saved picks, and returns a flat list of
`stat`, `prof` and `grant` effects, memoised on `getEffectsSignature()`. A
granted feat or feature is walked as a source of its own, and a feat granting
itself stops at once. A tag with any problem does nothing.

**Effects are derived, never written into the save.** Losing a level, changing
a pick, swapping species or disabling homebrew then undoes itself with no
bookkeeping, and nothing drifts in `abilities`. The cost is that base and total
are both visible: the score box edits the base, the total sits under it, and its
hover lists every source. The built-in ASI and feat +1s predate this and still
write into `abilities`.

- **Keys.** A top-level tag is its card key plus its child index in the
  description (`species:hb_x:0`), and option j of a choice adds `.j`. A choice
  saves `{ picks, fp }` under its own key in `featureChoices`; `fp` hashes its
  count and options, so editing the homebrew turns an old pick stale ("choose
  again") rather than pointing it at another option. A tag-granted feat's card
  key is `feat:<grant key>`, a feature's `grant:<grant key>`.
- **Consumers.** Ability totals (Strength's sizes the pack, via
  `getCarryingStrength()`), AC/Speed/HP max totals, initiative and passive
  Perception; skill and save dots, armor training and weapon/tool/language
  notes; a Granted group in the spell list (always prepared, not counted against
  the class tables); granted feats in Feats, granted features in Class Features.
- **Items** are real state, so they are the exception: `syncTagItemGrants()`
  (owner's client only) drops each reached item grant into the stash once,
  records its key in `character.grantLedger`, and stamps each instance with
  `grantedBy`. Undoing the pick (`undoTagGrantsUnder()`) removes the instances
  still carrying that key and clears the ledger; selling or dropping one is not
  an undo, and the ledger stops it coming back. Losing the level does not take
  an item back.

`tag-choices.js` swaps an owned card's choice chips (marked with their path by
`markdown.js`) for pickers; a picked option that is a choice opens its own
picker beneath. Unmade, partial and stale choices join
`getPendingFeatureChoiceKeys()`, so the reminder glow finds them.

### The editor

Every homebrew description field (and each feature or trait card's) is a tag
editor (`tag-editor.js`), not a textarea: a `contenteditable` surface of prose
text nodes and atomic chips (`contenteditable="false"`).

- **The value is read back from the surface after every change** and serialized
  with `serializeTagTree()`, so the editor cannot save a string the parser won't
  read. Each chip maps to its tree node; a chip's controls write into that node
  and redraw only that chip. Newlines are "
" in text nodes under
  `white-space: pre-wrap`, so Enter is intercepted rather than left to make
  `<div>`s, and anything else the browser slips in is redrawn away.
- **Fields inside a chip are real controls**, and a ref or tag field is a slot
  that opens the menu with its own search box, filtered by the field's type
  (`getTagNamesAcceptedBy()` / `getRefKindsAcceptedBy()`). Nested
  `contenteditable`s were the alternative; slots keep the caret problems to one
  surface. Tab walks the controls in DOM order, and Enter in a number goes back
  to the prose after the chip.
- **`/` and `@` open the menu only at a word start**, so "and/or" stays prose.
- **Undo is the editor's own** stack of `{ value, caret }` snapshots (typing
  coalesced): native undo breaks once code edits the DOM. The caret is a linear
  offset, one per character and one per chip.
- Paste is plain text, parsed (copied syntax comes back as chips); copy writes
  the syntax. Show source swaps in a textarea of the raw string.
- A homebrew field is a `.field`, whose label rule styles every span in it, so
  `tag-editor.css` resets spans inside the editor; and the field is a `<div>`,
  not a `<label>`, which would pass every click to its first button.

### The preview

The New Homebrew panel is two columns: the form, and a parchment slip
(`homebrew-preview.js`, the same paper as Character Setup's option picker)
showing the entry the way the app will. It redraws a beat after each edit from
`getHomebrewDraft()` with the sheet's own builders: `buildFeatureCard()` for a
class, subclass, species, feat or background, `buildSpellCard()` for a spell, a
small details card for an item. Under ~1000px it stacks behind a Form/Preview
switch.

- **Try it never touches `state.character`.** It walks the draft's cards with
  `collectTagEffects()` against a sample character (scores of 10, the slider's
  level) whose picks live in the preview. Its cards use the card scope
  `preview`, and `buildFeatureCard(row, { preview: { getChoice } })` points
  their pickers at that walk instead of the sheet; the click handler is the
  preview's own, sharing `getNextTagChoicePicks()` with the sheet's.
- **Problems** are every broken tag, `getTagProblems()` message and ref that
  doesn't resolve, in every tag field. Each remembers which chip it is (its
  ordinal among the field's chips), so clicking it scrolls the form there,
  flashes the chip and focuses its first unfilled field.

`homebrew-tags-plan.md` has the stage still to come (backgrounds).

## Theming

Two palettes, both defined as CSS custom properties in `tokens.css`: `:root`
holds the light (aged parchment) tokens, `:root[data-theme="dark"]` the dark
(candlelit) ones.

**Every colour is a token — never write a literal colour in a rule**, or it will
be wrong in one of the two themes. The single exception is the hue wheel in
`appearance.css`, which is not a themed surface but the spectrum itself.

- `<html data-theme>` is always `light` or `dark`, never unset. An inline script
  in `<head>` sets it before first paint, so there is no flash of the wrong theme.
- The accent colour is separately customisable per browser. What the user picks
  is a **hue and a saturation, never a lightness** — each theme supplies its own
  lightness, which is what keeps a custom colour readable on either ground.
- `--crit`, `--fumble` and `--pending` (the reminder glow) are aliases that
  appearance.js re-points at their `-alt` colour when a custom colour crowds the
  main one: the dice against the accent, the glow against the accent, secondary
  and panel colours.
- The torn paper edge is baked into alpha-only 9-slice masks
  (`img/paper-tear*.png`, `mask-border` in `inventory.css`), coloured in CSS by
  `--paper-edge`, so it follows the theme without a second image. A live SVG
  filter would match it, but re-runs for every tile scrolled into view and made long
  sheets lag; it remains only until the replacement below is ready, and on the
  static about page.
- Firefox has no mask-border, and repaints any CSS mask (or clip-path, or
  drop-shadow) on every scroll, so there paper-edge.js paints one opaque
  border-image instead: the desk outside the tear, the burn and the cast shadow,
  laid over a plain rectangle of paper (`html.paper-cover`). It is coloured from
  `--desk` and `--paper-edge`, so `applyAccentVars()` repaints it on every
  palette change. Because it paints the desk, it assumes a flat `--desk` behind
  every sheet, and no two sheets' 62px overhangs may overlap (hence the 124px
  gaps on the spell sheet).
- Rarity and coin colours differ per theme and are read out of CSS by JS. Any
  render path that bakes a palette colour into an inline style must be re-run
  from `_rerenderThemedContent()` on a theme switch.

## Configuration

`firebase-config.js` reads `KEY=value` text from `.env` locally, or
`/firebase-env` on a deploy — first hit wins, and both are always tried, so
neither environment is locked out. When neither answers, `FIREBASE_CONFIG` is
`null` and the app runs fully offline with party play simply unavailable.
**Preserve that guard when touching party code.**

A missing file does not reliably 404: Cloudflare Pages answers unknown paths with
its index page, so a body starting with `<` is rejected as "not a config".

## Versioning

`VERSION` is one line at the project root, deliberately not in the source, so a
release bump never means editing code. `_loadAppVersion()` in `main.js` fetches it
**asynchronously**, unlike `items.csv` and `.env` — nothing waits on it, so it
must not hold up the boot. A missing file leaves the Settings footer blank and
changes nothing else.
