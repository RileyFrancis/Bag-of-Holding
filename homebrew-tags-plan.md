# Homebrew Tags: Plan

Goal: homebrew content that actually changes the character (stats, spells, feats,
items, proficiencies), written in an editor that is easy to use. Authors type
`/` for functional tags (`/choice`, `/stat`, `/grant`) and `@` for links to things
in the app (`@mending`). Tags nest, each field accepts only certain types, and a
live preview sits to the right of the editor.

This plan is split into stages. Each stage ships on its own and leaves the app
working.

---

## 1. Where homebrew stands today (audited)

What the editor saves versus what the app actually reads:

| Kind | Saved by the editor | Actually used |
|------|---------------------|---------------|
| Class | name, source, description, hitDie, spellcasting, spellcastingAbility, primaryAbility, savingThrows, armor/weapons/tools/skills text, equipment, features | **name, source, features only** (`_buildHomebrewClasses()`) |
| Subclass | name, className, source, description, features | name, source, features |
| Species | name, source, creatureType, size, speed, description, traits | **name and traits only** |
| Background | name, source, description, abilityScores, skills, feat (free text), tools, equipment | **name only**, as a datalist hint in Character Setup. There is no background registry. |
| Item | full item template | Fully used (`syncHomebrewItems()`) |
| Spell | full spell record | Used, but its `classes` only line up with classes in `data/spell-slots.json` |
| Feat | (no such kind) | `getAllFeats()` is the seam, with no homebrew yet |

Specific gaps:

- **Homebrew casters get no spell slots.** Slots come from `data/spell-slots.json` by
  class name, and the multiclass caster level comes from the hardcoded
  `FULL_CASTER_CLASSES` / `HALF_CASTER_CLASSES` / `THIRD_CASTER_SUBCLASSES` lists in
  `spells.js`. The class's `spellcasting` field is never read.
- **A homebrew class has no spell list row** in the Spell Sheet, because those rows
  come from the slot table too. It also has no Cantrips/Prepared progression, so
  `getSpellChoiceShortfall()` never asks for picks.
- **Saving throws, hit die, armor training, species speed and size** are typed
  into the editor and then ignored.
- **Backgrounds do nothing**: no ability score increase, no skills, no Origin feat.
  The feat field is free text, not a link to a feat.
- **Descriptions are inert prose.** "Choose one: +1 Str or +1 Dex" in a homebrew
  feature is just text. The only machine-read choices are the three regex shapes
  in `feature-choices.js` (an `options` list, "one of the following" + bold
  paragraphs, and "You gain a … feat").

The tag system fixes the last gap. Stage 1 fixes the rest using fields the editor
already collects.

---

## 2. Core decisions

### 2.1 Storage: tags live inside the existing Markdown strings

Tags are saved as plain text inside the same `description` strings that exist
today, in a small, strict syntax. The editor shows them as chips, the sheet
renders them as chips, and the effects engine parses them.

Why text and not a separate JSON tree:
- One field, one source of truth. A description and its mechanics can't drift apart.
- It syncs as a string, which is what RTDB wants (the CLAUDE.md "one JSON string" rule).
- Copy/paste between fields and between entries just works.
- Older clients, and anywhere that doesn't know about tags, still show readable text.
- Registries (`sanitizeFeature()`, `sanitizeTrait()`, spells) need no shape change.

### 2.2 The syntax

Authors never have to type this; the editor writes it. It only has to be
unambiguous, nestable, stable, and readable when it shows up raw.

```
tag    := '/' NAME '{' fields? '}'
fields := field (',' field)*
field  := NAME ':' value
value  := NUMBER | WORD | STRING | ref | tag | list
list   := '[' (value (',' value)*)? ']'
ref    := '@' KIND ':' ID
STRING := '"' … '"'            (only when a value holds , : ] } or spaces at the ends)
```

Examples:

```
/stat{op: add, stat: str, value: 1}
/grant{what: @spell:mending}
/choice{count: 1, options: [/stat{op: add, stat: str, value: 1}, /stat{op: add, stat: dex, value: 1}]}
/choice{count: 2, options: [@skill:arcana, @skill:history, @skill:nature, @skill:religion]}
You learn the @spell:mending cantrip.        ← a bare ref in prose: a link, not an action
```

Rules:
- A tag is only recognised as `/` + a **known** tag name + `{`, and a ref only as
  `@` + a **known** kind + `:`. So "and/or" and "@ 5 gp" in prose are untouched.
  `\/` and `\@` escape a literal one.
- **Refs store an id with a kind prefix** (`@spell:mending`), never a name.
  "Shield" is both a spell and an item, and a renamed default item changes its
  slug id (`LEGACY_ITEM_IDS`). The author types `@mend…` and picks from the menu;
  the chip shows the current display name.
- Field order in the text is canonical (the serializer always writes fields in
  schema order), so re-saving an unchanged entry produces an identical string.
- **Parsing is total.** A malformed or unknown tag becomes an "invalid" node that
  renders as its raw text with a warning chip in the editor and does nothing on
  the sheet. It never throws, because these strings arrive from other players.
  Limits: nesting depth 6, 200 tags per string.

### 2.3 Types: what each field accepts

Every tag field declares the types it accepts, and the `/` and `@` menus only
offer values that fit. Types:

| Type | Values |
|------|--------|
| `number` | integer (negatives allowed where the field says so) |
| `enum(a\|b\|c)` | one of a fixed list, shown as a dropdown |
| `stat` | a stat target: `str`…`cha`, `ac`, `speed`, `hp-max`, `initiative`, `passive-perception`, … (dropdown) |
| `ref<k1\|k2…>` | an `@` link of one of the listed kinds |
| `effect` | any tag that does something when taken: `/stat`, `/grant`, `/prof`, `/choice`, … |
| `option` | what a `/choice` can offer: `effect` or a grantable `ref` (a bare `@spell:x` inside a choice means "grant it") |
| `T[]` | a list of T, shown as chips with a **+** button |

Ref kinds: `spell`, `feat`, `item`, `class`, `subclass`, `species`, `background`,
`feature` (a class feature or species trait), `ability`, `skill`, `save`,
`armor`, `weapon`, `tool`, `language`, `condition`, `damage-type`. Each has a
resolver (id → display name + hover card) backed by the existing registries,
homebrew included through `getHomebrewUsableKey()`-gated reads.

### 2.4 The starting tags

| Tag | Fields (in chip order) | Effect when taken |
|-----|------------------------|-------------------|
| `/choice` | `count: number`, `options: option[]` | The player picks `count` of the options; each pick takes effect |
| `/stat` | `op: enum(add\|subtract\|set)`, `stat: stat`, `value: number`, `max?: number` | Changes a stat. `max` covers "to a maximum of 20" |
| `/grant` | `what: ref<spell\|feat\|item\|feature>`, plus kind-specific fields (spell: `prepared: enum(always\|known)`, `uses?`; item: `count`) | Gives the character the thing |
| `/prof` | `what: ref<skill\|save\|armor\|weapon\|tool\|language>`, `level: enum(proficient\|expertise)` | Grants proficiency or expertise |

Candidates for later stages, each one row in the tag registry: `/resist`
(`damage-type`), `/sense` (darkvision 60), `/speed` (walk/fly/swim/climb),
`/uses` (N per short or long rest, ties into rest-effects.js), and `/scale`
(a value read off a level table, like Rage damage).

Nesting is just `effect`/`option` fields holding tags: a `/stat` inside a
`/choice`, a `/choice` inside a `/choice` ("choose a list, then two spells from
it"), a `/grant` with an `@feat`. The type check rules out nonsense like a
`/choice` in a `/stat` value field or an `@spell` in a `/prof`.

### 2.5 Applying effects: derived, not written in (decided)

**Decided: derive effects at render time from what the character owns, and
never write them into the saved character.** Hovering an ability score lists
every source modifying it.

`getCharacterEffects(character)` walks every owned source (class features at
level, subclass features, species traits, feats, background) and parses the tags
in each description, resolving each `/choice` against the saved picks. It returns
a flat list such as `{ source, kind: 'stat', stat: 'str', op: 'add', value: 1 }`.
Consumers read that list:

- **Ability scores**: the box edits the **base** score; the sheet shows base +
  effects. Hovering the score lists the base and **every** source modifying it,
  one line each ("Base 15 · +1 Actor · +2 Ability Score Improvement (Fighter 4)").
  Modifiers, saves and skills follow from the total.
- **Proficiencies** are OR'd into `skillProf`/`saveProf`/`armorTraining` for
  display, drawn as a locked dot with its source on hover.
- **Spells** granted by a tag show up in the spell sheet as "Granted" (always
  prepared, not counted against the class limits).
- **Feats** granted by a tag join `getCharacterFeatRows()` with the tag as their source.
- **Items are the exception.** The inventory is real mutable state, so an item
  grant happens once, when the pick is made or the feature is first reached: the
  item drops into the stash, and `character.grantLedger[effectKey]` records that
  it was given so it's never given twice. Each instance carries `grantedBy`, and
  undoing the pick removes the instances still carrying it.

Why derived: losing a level, changing a pick, swapping a species, or disabling a
homebrew folder all undo themselves with no Undo bookkeeping, and nothing in
`abilities` silently drifts. The cost is that "base vs total" becomes visible on
the sheet.

**Existing write-through picks:** the built-in ASI and the feats' +1s currently
write into `abilities` (`clearFeatureChoice()`). They can stay as they are, or
move to the derived model in Stage 8 with a one-time migration that subtracts the
recorded picks from the base. See open question 1.

### 2.6 Where picks are saved

This extends what's already there: picks stay in `character.featureChoices`,
keyed by the card key plus the tag's path in that card's description:

```
class:hb_x7k2:0         first /choice in the feature's description
class:hb_x7k2:0.2       the /choice nested in option 2 of that choice
feat:class:fighter-asi-4:1
```

The value is the list of picked option indexes plus a fingerprint of the option
list, so an edit to the homebrew that reorders options makes the pick
"stale, choose again" instead of silently pointing at a different option.
`getPendingFeatureChoiceKeys()` gains one collector for tag choices, so the
reminder glow works with no changes to `pending-choices.js`.

### 2.7 Rendering tags outside the editor

`markdown.js` stays the only string→markup path, and its sanitizer still runs.
Tags are lifted out before Markdown parsing using the same `@@MD<n>@@` sentinel
trick it already uses for code spans. They come back as placeholder `<span>`s,
which a DOM pass replaces with chips built from `createElement` and
`textContent`, never by injecting user text as HTML.

- `@ref` in prose: a link chip with a hover card (spell card, feat card, item
  details card).
- `/stat`, `/prof`, `/grant`: a read-only chip ("+1 Strength", "Gain *Mending*").
- `/choice` on an owned card: the interactive picker (Stage 4), nested pickers
  appearing inside a picked option. Locked cards and other people's sheets show
  the read-only form.

---

## 3. The editor

### 3.1 The tag editor component (`src/js/tag-editor.js`)

This replaces the `<textarea>` for every Markdown field in the homebrew editor:
descriptions, feature and trait descriptions, spell descriptions. It's a
`contenteditable` block holding prose text plus **atomic chips**
(`contenteditable="false"`), built with no dependencies, per the project's no-build rule.

**Chip anatomy**, matching your spec, left to right:

```
┌──────────────────────────────────────────────────────────────┐
│ choice │ [ 1 ] │ ( +1 Str ✕ )( +1 Dex ✕ )( Mending ✕ ) │ ＋ │
└──────────────────────────────────────────────────────────────┘
┌────────────────────────────────────────────┐
│ stat │ [add ▾] │ [Strength ▾] │ [ 1 ] │
└────────────────────────────────────────────┘
┌──────────────────────────────┐
│ grant │ ( ✦ Mending ✕ ) │
└──────────────────────────────┘
```

- The label (the tag name) is a drag handle and a focus target. Backspace right
  after a chip selects it, and a second Backspace deletes it, the way Google Docs
  treats smart chips.
- `number` and `enum` fields are real `<input>`/`<select>`s inside the chip.
- `ref` and `effect` fields are **slots**: a small inline editor that accepts only
  the field's types. Typing `/` or `@` in a slot opens the menu filtered to what
  fits. That's how nesting happens. **＋** on a list field adds an empty slot
  and opens the menu in it.
- An empty required field shows a dashed outline. An invalid node shows red with
  its raw text and a "fix" hint.

**The model:** the parsed tree (from Stage 2's parser) is the truth. Typing prose
edits text nodes in place. Any structural change (insert or remove a chip, edit a
field) updates the tree and re-renders just that chip. The field's saved value is
always `serialize(tree)`, so the editor can't produce a string the parser won't
read back.

**Undo/redo**: `contenteditable`'s native undo breaks as soon as code touches the
DOM, so the editor keeps its own stack of serialized snapshots (coalescing
typing, one step per chip edit) on Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z.

**Paste**: plain text only. Pasted text is parsed, so tag syntax copied from
another field comes back as chips. Rich text is flattened.

**Escape** closes an open menu via `registerEscapeLayer(ESCAPE_TIER.POPUP, …)`.
Only with no menu open does the modal's own Escape apply.

A **"Show source"** toggle swaps the field to a plain textarea of the raw syntax,
for power users and as an escape hatch while the component matures.

### 3.2 The `/` and `@` menus (typeahead)

- Opens at the caret on `/` or `@`. Each keystroke filters what's listed:
  prefix matches first, then word-start matches, then substring matches. Matched
  letters are highlighted.
- `/` lists tags: name, one-line description, and an icon. Only tags whose type
  fits the slot are listed (in prose, every tag).
- `@` lists things, grouped by kind (Spells, Feats, Items, …) with a few per
  group and "more" on scroll. Homebrew entries are included and badged HB. In a
  typed slot, only the allowed kinds appear. `@spell:` narrows to one kind.
- Keyboard: ↑/↓ moves, Enter/Tab inserts, Escape closes and leaves the typed
  text as prose. Mouse works too. The menu flips above the caret near the
  bottom of the panel.
- Search covers registries of several hundred entries (339 spells, 75 feats, a
  few hundred items), so a lowercase name index built once per
  `getHomebrewUsableKey()` is plenty fast.

### 3.3 The preview pane

The homebrew modal becomes two columns (the box grows from 880px to about
1200px): the form on the left and **Preview** on the right, scrolling on its own.
Below about 1000px wide it stacks under the form with a Form/Preview toggle.

- It shows the entry the way the app will: feature cards through
  `buildFeatureCard()` for a class, subclass, species or feat; the spell card for
  a spell; the item details card for an item.
- **Try it**: the preview runs against a throwaway sample character (level slider
  for classes, base scores of 10), so the author can click the `/choice`
  buttons and see the result, such as "Strength 10 → 11" or "Granted: Mending".
  Nothing touches `state.character`. It reuses the real effects engine, which
  also tests it.
- It updates as you type, debounced about 150ms, with a parse cache per string.
- Problems are listed under the preview: an empty choice, a ref to something
  that doesn't exist or isn't enabled, a `count` larger than its options.
  Clicking one jumps to that chip.

---

## 4. Stages

Each stage lists what ships and how to know it's done.

### Stage 1: Make what homebrew already saves count (no tags yet)

Independent of everything else, and it fixes the "stats and spells correctly" half.

- **Caster type from the registry, not name lists.** Give the class registry a
  `spellcasting` field (`full|half|third|pact|none`; built-in classes get it in
  `data/classes.json`). `_getMulticlassCasterLevel()` and `_getPactMagicSlots()`
  read it via `findClassByName()`, which deletes the hardcoded caster constants.
  Third-casters stay a subclass property.
- **Slots and spell rows for homebrew casters.** A homebrew class with
  spellcasting borrows the standard progression for its type (full = the
  Wizard/Cleric table, half = Paladin, pact = Warlock), plus editable Cantrips /
  Prepared columns in the editor's level bands, defaulting from that same table.
  The Spell Sheet's class rows and `getSpellChoiceShortfall()` read the class
  registry, so the homebrew class appears and asks for picks.
- **Spell lists.** A homebrew spell's `classes` checkboxes already list homebrew
  classes; with the above, those spells show for that class.
- **Class basics.** `savingThrows` and `hitDie` apply through Character Setup when
  the class is the **first** class (multiclassing doesn't grant saves). Built-in
  classes don't do this today either, so add the same two fields to
  `data/classes.json` and apply both kinds through one path.
- **Species basics.** Speed and size fill the sheet's Speed and Size when the
  species is picked in Setup, if those still hold the defaults.
- **Homebrew feat kind.** A new kind in `HOMEBREW_KINDS` with a form matching
  `data/feats.json` (category, prerequisite fields, repeatable, the +1, and a
  description), merged in through `getFeatsWithHomebrew()` beside the others.
- Done when: a homebrew full-caster class at level 3 shows slots
  4/2 and its own spell list, with picks owed; a homebrew feat is offered by
  the feat picker; a homebrew species sets speed 35 in Setup.

### Stage 2: The tag language core (`src/js/tags.js`), pure functions, no DOM

- Tokenizer, parser (string → tree, total, with invalid nodes), serializer
  (tree → canonical string), the tag registry (name, fields, field types, icon,
  description, chip label), the ref-kind registry (resolve, list, search), and
  type checking (`canFieldAccept(field, node)`).
- `tools/test-tags.js`: a node script that loads `tags.js` via `vm`, the same way
  the app shares globals, and checks parse(serialize(x)) = x round-trips, the
  hostile-input cases (unclosed braces, depth 50, megabyte strings, `javascript:`
  in a STRING), and type rejections. The project's first automated test, and it
  needs no dependencies.
- Done when: the test script passes, and every existing data file's descriptions
  parse with zero tags and zero invalid nodes (nothing in today's prose is
  mistaken for a tag).

### Stage 3: Showing tags on the sheet (read-only)

- The `markdown.js` sentinel pass and the chip renderer (§2.7), plus hover cards
  for refs using the tooltip and item details code.
- CSS: a new `src/css/tags.css` with chip styles built from tokens only, so both
  themes work. Any inlined palette colour re-runs from `_rerenderThemedContent()`.
- Done when: a homebrew feature containing `@spell:mending` and
  `/stat{op: add, stat: str, value: 1}` shows a Mending link with a hover card and a
  "+1 Strength" chip; prose with "and/or" or an email address is unchanged; the
  sanitizer tests still pass.

### Stage 4: The effects engine and interactive choices (`src/js/effects.js`)

- `getCharacterEffects(character)` as in §2.5, memoised on a signature
  (classes, levels, species, background, feats, picks, homebrew key).
- Consumers: ability totals (base + effects, with source hover),
  proficiencies, granted spells in the spell sheet, granted feats in the Feats
  section, item grants with the ledger.
- Interactive `/choice` on cards, with nested pickers, stale-pick detection,
  and pending glow (§2.6). Signatures of the class, species and feat sections
  include the effects signature.
- Party: a viewer renders the other player's effects from that player's
  published character plus the homebrew they published (already the rule in
  `homebrew-share.js`). Only the owner's client writes picks or grants items.
- Done when: a homebrew trait
  `/choice{count: 1, options: [/stat{op: add, stat: str, value: 1}, @spell:mending]}`
  glows until picked; picking +1 Str shows Strength 15 → 16 with the source on
  hover; dropping below the trait's level puts it back to 15 with no Undo; and
  picking Mending puts it in the spell sheet as Granted.

### Stage 5: The tag editor (`src/js/tag-editor.js`)

Build it in this order, since each step is usable on its own:
1. Prose plus read-only chips from existing strings (load and save round-trips).
2. The `/` and `@` menus inserting top-level chips.
3. Editable scalar fields (number, enum, stat).
4. Slots with type-filtered menus (nesting), and **＋** for lists.
5. Keyboard (Backspace selects then deletes, arrow keys step over chips), the
   undo stack, paste, and "Show source".

Swap it into the homebrew form's `textarea` fields and `_buildHomebrewPartEl()`.
`_markHomebrewFormTouched()` still fires on every change.

Done when you can build the nested example in §2.2 entirely from the keyboard
(`/choice` Tab `1` Tab `＋` `/stat`…), save it, reopen it, and get the identical
string; and Escape closes a menu, then the modal, one per press.

Start this stage with a 1-day spike, a throwaway page under `tools/`, to prove
caret behaviour around atomic chips in Chrome and Firefox before committing to
the architecture. That's the riskiest part of the whole plan.

Status: built. The spike ran in Chromium (headless Edge): the caret goes
between adjacent chips, before a leading chip and after a trailing one, and
arrow keys step over one chip at a time; Enter had to be intercepted. The
keyboard round trip above passes there. Firefox is still untested.

### Stage 6: The preview pane

The two-column layout, the live preview per kind, Try it against a sample
character, and the problems list (§3.3).

Done when typing in a feature updates its preview card within a beat, and
clicking choices in the preview changes only the preview.

Status: built, styled as a parchment slip like Character Setup's option picker.
Both checks pass in Chromium.

### Stage 7: Backgrounds, built on tags

- A background registry (`data/backgrounds.json` from PHB Ch. 4 via 5e.tools, plus
  the homebrew kind), matched by name like species.
- The background's rules expressed as tags, the first real consumer:
  ability scores as `/choice` of +2/+1 or +1/+1/+1 among its three abilities,
  skills as `/prof`, the Origin feat as `/grant{what: @feat:alert}`, and
  equipment as `/choice` between item grants and gold.
- The homebrew background form's checkboxes and free-text feat field become
  the tag-based fields, pre-filled from the form's current values.
- The Feats section's "your background grants an Origin feat, add it by hand"
  path then fills itself in.

### Stage 8 (optional): One engine for built-in content too

- Rewrite the built-in patterns in `data/classes.json`, `species.json` and
  `feats.json` as tags: ASI as a `/choice`, Fighting Style and Versatile as
  `/grant` choices restricted to a feat category, feat +1s as `/choice` of
  `/stat`. Then delete the regex detectors in `feature-choices.js`.
- Migrate saved picks to the path keys of §2.6 (a frozen table, the same idea
  as `LEGACY_ITEM_IDS`).
- If you choose derived stats for everything (open question 1), migrate
  existing ASI and feat +1 picks out of `abilities` once.

### Docs (every stage)

ARCHITECTURE.md gets the new files and data shapes; CLAUDE.md gets only the
invariants: parsing is total; refs are kind-prefixed ids, never names; tags
render only through `markdown.js`; derived effects are never written into the
save; item grants go through the ledger; signatures include the effects
signature. Keep it under 200 lines.

---

## 5. Risks

- **contenteditable caret behaviour around atomic chips** is notoriously uneven
  across browsers. Hence the Stage 5 spike and the "Show source" escape hatch.
- **Another player's homebrew runs through our parser.** It must be total and
  bounded (depth and size limits), and chips must be built with `textContent`,
  never HTML. Tags only ever describe data; nothing in a tag is code.
- **Stale picks** when homebrew is edited after a character picked. Handled by
  the option fingerprint plus "choose again".
- **Performance**: effects are recomputed per render. Memoise on the signature,
  the same as the registries.
- **Scope creep in tag types.** Ship the four core tags first; every later tag is
  one registry row, so it's cheap to add when a real homebrew needs it.

---

## 6. Open questions for you

1. **Derived or written-in stats?** Decided: derived (§2.5), with a hover listing
   every source. Built-in ASI and feat +1s move over in Stage 8 (one-time
   migration out of `abilities`); until then they stay write-through.
2. **Item grants**: decided. Each granted instance carries `grantedBy` (its effect
   key). Undoing the pick removes whatever instances still carry it; selling or
   dropping the item is never an undo, and the ledger stops it being given again.
3. **Should built-in content be converted to tags** (Stage 8), or keep
   the current detectors for built-ins and use tags only for homebrew?
4. **Is "Show source" (the raw syntax) wanted**, or should the editor be
   chips-only?
5. **Where can tags be written?** Recommended: homebrew only, since tags in a
   backstory have nothing to apply to. Refs (`@`) could reasonably be allowed in
   sheet prose (backstory, notes) as links later.
6. **Ref display**: you wrote `@mending`; it would be saved as `@spell:mending` and
   shown as a "Mending" chip. Is that okay?
