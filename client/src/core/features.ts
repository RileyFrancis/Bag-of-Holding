// ─── features.ts ───
// What a character's classes, species and feats offer, as feature-card rows, and
// the sheet unlocks they carry. Ported from the root class-features.js,
// species-traits.js and feats.js. Every class is read at its OWN level; the
// species at the total level.
import { getClassEntries } from './character.ts';
import {
  findClassByName,
  findFeatById,
  findSpeciesByName,
  findSubclassByName,
  getFeatCategoryLabel,
  type ClassDef,
  type FeatDef,
  type FeatureDef,
  type GameData,
} from './game-data.ts';
import { asRecord } from './untyped.ts';

// A card scope: what kind of thing a card is, and the first part of its key. 'preview'
// is the homebrew editor's, so its folds and picks never touch a sheet's.
export type CardScope = 'class' | 'species' | 'feat' | 'grant' | 'preview';

// One feature card. `owned` is the level gate; the list is always complete and
// the section chooses what to draw. Class rows carry their class, species rows
// their species, feat rows `isFeat` and the feat's own id in `featId`.
export type FeatureRow = FeatureDef & {
  owned: boolean;
  order?: number;
  className?: string;
  subclassName?: string;
  showClass?: boolean;
  sub?: number;
  speciesName?: string;
  isFeat?: boolean;
  featId?: string;
  isHandAdded?: boolean;
  isTagGranted?: boolean;
  tag?: string;
} & Partial<Omit<FeatDef, 'id' | 'name' | 'description'>>;

// The key a card is folded and its choice saved under: 'class:<id>',
// 'species:<id>', 'feat:<key>', or 'grant:<grant key>' for a tag-granted feature.
export function getFeatureCardKey(row: { id: string }, scope: CardScope): string {
  return `${scope}:${row.id}`;
}

// ─── CLASS FEATURES ───

// Everything the character's classes offer, by level, then class, then as written.
export function getClassFeatureRows(character: unknown, data: GameData): FeatureRow[] {
  const entries = getClassEntries(character);
  const isMulticlass = entries.length > 1;
  const rows: FeatureRow[] = [];

  entries.forEach(entry => {
    const def = findClassByName(data, entry.name);
    if (!def) return;
    const level = entry.level; // each class is read at its own level

    def.features.forEach((f, i) =>
      rows.push({
        ...f,
        className: def.name,
        showClass: isMulticlass, // one class needs no label on every card
        sub: 0, // base features sort before the subclass's
        order: i,
        owned: f.level <= level,
      }),
    );

    // The chosen subclass's features: after base features at a shared level.
    const subclass = findSubclassByName(def, entry.subclass);
    subclass?.features.forEach((f, i) =>
      rows.push({
        ...f,
        className: def.name,
        subclassName: subclass.name,
        showClass: isMulticlass,
        sub: 1,
        order: i,
        owned: f.level <= level,
      }),
    );
  });

  rows.sort(
    (a, b) => a.level - b.level || a.className!.localeCompare(b.className!) || a.sub! - b.sub! || a.order! - b.order!,
  );
  return rows;
}

// The class and subclass features the character has reached, in section order.
export function getOwnedClassFeatureRows(character: unknown, data: GameData): FeatureRow[] {
  return getClassFeatureRows(character, data).filter(r => r.owned);
}

// Class names typed that the registry doesn't know. Not an error; the section says so.
export function getUnknownClassNames(character: unknown, data: GameData): string[] {
  return getClassEntries(character)
    .map(e => e.name)
    .filter(n => !findClassByName(data, n));
}

// ─── UNLOCKS ───
// A feature may name sheet parts it brings (`"unlocks": ["subclass"]`), hidden
// until an owned feature names them. Classes and species share one key space.

// The unlock keys one class hands out at a level and subclass; null for an
// unknown class, and the caller must then show the field.
export function getClassUnlockKeys(
  classDef: ClassDef | null,
  subclassName: unknown,
  level: number,
): Set<string> | null {
  if (!classDef) return null;
  const keys = new Set<string>();
  const collect = (f: FeatureDef) => {
    if (f.level <= level) f.unlocks.forEach(k => keys.add(k));
  };
  classDef.features.forEach(collect);
  findSubclassByName(classDef, subclassName)?.features.forEach(collect);
  return keys;
}

// Whether one class entry has reached its subclass feature with no subclass typed.
// An unknown class is never pending: nothing says it has one.
export function isSubclassChoicePending(entry: unknown, data: GameData): boolean {
  const e = asRecord(entry);
  if (String(e.subclass ?? '').trim()) return false;
  const keys = getClassUnlockKeys(findClassByName(data, e.name), '', (e.level as number) ?? 1);
  return !!keys && keys.has('subclass');
}

// The sheet parts the character's owned class features and species traits unlock,
// or null when an unknown class or species makes the set untrustworthy (show everything).
export function getUnlockedSheetKeys(character: unknown, data: GameData): Set<string> | null {
  const entries = getClassEntries(character);
  const areClassesKnown = entries.length > 0 && entries.every(e => !!findClassByName(data, e.name));
  if (!areClassesKnown || getUnknownSpeciesName(character, data)) return null;
  const keys = new Set<string>();
  getClassFeatureRows(character, data).forEach(row => {
    if (row.owned) row.unlocks.forEach(k => keys.add(k));
  });
  getSpeciesTraitRows(character, data).forEach(row => {
    if (row.owned) row.unlocks.forEach(k => keys.add(k));
  });
  return keys;
}

// ─── SPECIES TRAITS ───

// The species' level: the character's total level, 1 to 20.
function getCharacterSpeciesLevel(character: unknown): number {
  return Math.max(1, Math.min(20, parseInt(asRecord(character).level as string, 10) || 1));
}

// Everything the species offers, by level then written order.
export function getSpeciesTraitRows(character: unknown, data: GameData): FeatureRow[] {
  const def = findSpeciesByName(data, asRecord(character).race);
  if (!def) return [];
  const level = getCharacterSpeciesLevel(character);
  return def.traits
    .map((t, i) => ({ ...t, speciesName: def.name, order: i, owned: t.level <= level }))
    .sort((a, b) => a.level - b.level || a.order - b.order);
}

// The species traits the character has reached.
export function getOwnedSpeciesTraitRows(character: unknown, data: GameData): FeatureRow[] {
  return getSpeciesTraitRows(character, data).filter(r => r.owned);
}

// The species name typed that the registry doesn't know, or '' when blank or known.
export function getUnknownSpeciesName(character: unknown, data: GameData): string {
  const typed = String(asRecord(character).race ?? '').trim();
  return typed && !findSpeciesByName(data, typed) ? typed : '';
}

// ─── FEATS ───

// "Fighter 4 · Ability Score Improvement", "Human · Versatile".
function getGrantLabel(row: FeatureRow): string {
  if (row.speciesName) return `${row.speciesName} · ${row.name}`;
  return `${row.className} ${row.level} · ${row.name}`;
}

// One feat as a feature-card row under `key`; `grantLabel` says what gave it.
export function buildFeatRow(feat: FeatDef, key: string, grantLabel: string, isHandAdded = false): FeatureRow {
  const prereq = feat.prerequisite ? `*Prerequisite: ${feat.prerequisite}*\n\n` : '';
  const category = getFeatCategoryLabel(feat.category);
  // "Fighter 1 · Fighting Style" already says the category; don't say it twice.
  const tag = !grantLabel ? category : grantLabel.endsWith(category) ? grantLabel : `${category} · ${grantLabel}`;
  return {
    ...feat,
    id: key,
    featId: feat.id,
    isFeat: true,
    isHandAdded,
    owned: true,
    level: 1,
    unlocks: [],
    options: [],
    tag,
    description: prereq + feat.description,
  };
}

// The feats picked on an owned trait or feature, in sheet order, then those
// added by hand. A row's `id` is its key, so its card key is `feat:<key>`.
// Feats a homebrew tag grants come from effects.ts (getCharacterFeatRows()).
export function getPickedFeatRows(character: unknown, data: GameData): FeatureRow[] {
  const c = asRecord(character);
  const choices = asRecord(c.featureChoices);
  const rows: FeatureRow[] = [];
  const addGranted = (featureRows: FeatureRow[], scope: CardScope) =>
    featureRows.forEach(row => {
      const key = getFeatureCardKey(row, scope);
      const feat = findFeatById(data, asRecord(choices[key]).feat);
      if (feat) rows.push(buildFeatRow(feat, key, getGrantLabel(row)));
    });
  addGranted(getOwnedSpeciesTraitRows(character, data), 'species');
  addGranted(getOwnedClassFeatureRows(character, data), 'class');

  (Array.isArray(c.feats) ? c.feats : []).forEach(raw => {
    const entry = asRecord(raw);
    const feat = findFeatById(data, entry.id);
    if (feat && entry.key) rows.push(buildFeatRow(feat, entry.key as string, '', true));
  });
  return rows;
}
