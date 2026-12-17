// ─── homebrew-preview.ts ───
// What the homebrew editor's preview shows: the entry as cards and facts, what its
// tags do to a sample character, and the problems in its tags. Ported from the root
// homebrew-preview.js. Try it runs the real effects walk over the draft against a
// sample character (every score 10, the level on the slider) whose picks live in the
// preview, so nothing here touches a sheet.
import { ABILITIES, ABILITY_SCORE_MAX, PROF_EXPERTISE, type HomebrewKind } from './constants.ts';
import {
  applyStatEffects,
  getParsedTagDoc,
  isEffectKeyUnder,
  type EffectsReport,
  type EffectSource,
  type StatEffect,
} from './effects.ts';
import { buildFeatRow, getFeatureCardKey, type FeatureRow } from './features.ts';
import { getFeatCategoryLabel, normalizeDescription, type FeatDef } from './game-data.ts';
import { buildHomebrewData, type HomebrewPart, type HomebrewValues } from './homebrew-forms.ts';
import { getHomebrewKindLabel } from './homebrew-tree.ts';
import type { RefIndex } from './refs.ts';
import { getNextTagChoicePicks, REF_KIND_SINGULAR } from './tag-chips.ts';
import { getTagProblems, getTagTreeNodes, TAG_STAT_TARGETS } from './tags.ts';
import { asRecord, type UnknownRecord } from './untyped.ts';

export const PREVIEW_SAMPLE_SCORE = 10;
export const PREVIEW_START_LEVEL = 20; // a class opens with every feature reachable
const TRY_IT_KINDS: readonly HomebrewKind[] = ['class', 'subclass', 'species', 'feat', 'background'];
const CASTING_LABELS: Record<string, string> = {
  full: 'Full caster',
  half: 'Half caster',
  pact: 'Pact Magic',
  third: 'Third caster',
};

// Whether a kind has tags that do something to a character, so Try it applies.
export function canTryHomebrew(kind: HomebrewKind): boolean {
  return TRY_IT_KINDS.includes(kind);
}

// ─── THE ENTRY AS CARDS ───

export type HomebrewPreview = {
  kind: HomebrewKind;
  // The entry's data as it would be saved, unnamed parts and all.
  entry: UnknownRecord;
  name: string;
  facts: string[];
  // Shown above the cards; '' when a card already carries it.
  description: string;
  // One card per feature or trait; those above the sample level are locked.
  rows: FeatureRow[];
  // Whether levels matter, so the slider and the cards' level badges show.
  hasLevels: boolean;
  sources: EffectSource[];
};

// The preview of a form as it stands, at a sample level.
export function getHomebrewPreview(kind: HomebrewKind, values: HomebrewValues, level: number): HomebrewPreview {
  const entry = buildHomebrewData(kind, values);
  const name = String(entry.name || '') || `Unnamed ${getHomebrewKindLabel(kind).toLowerCase()}`;
  const base = { kind, entry, name, facts: getPreviewFacts(entry, kind), description: '', hasLevels: false };
  switch (kind) {
    case 'class':
    case 'subclass':
    case 'species':
      return { ...base, ...getPartsPreview(entry, name, kind, level) };
    case 'feat': {
      const row = getFeatRow(entry, name);
      return { ...base, rows: [row], sources: [getPreviewSource(row)] };
    }
    case 'background': {
      const row = getPreviewRow({ id: 'background', name, description: entry.description }, true);
      return { ...base, rows: [row], sources: [getPreviewSource(row)] };
    }
    default:
      return { ...base, rows: [], sources: [] };
  }
}

function getPartsPreview(entry: UnknownRecord, name: string, kind: 'class' | 'subclass' | 'species', level: number) {
  const parts = getParts(kind === 'species' ? entry.traits : entry.features);
  const rows = parts
    .map((part, order) => ({ ...part, order }))
    .sort((a, b) => (a.level ?? 1) - (b.level ?? 1) || a.order - b.order)
    .map(part =>
      getPreviewRow(
        {
          ...part,
          name: String(part.name ?? '').trim() || 'Unnamed',
          className: kind === 'species' ? '' : kind === 'subclass' ? String(entry.className ?? '') : name,
          subclassName: kind === 'subclass' ? name : undefined,
        },
        (part.level ?? 1) <= level,
      ),
    );
  return {
    description: String(entry.description ?? ''),
    rows,
    hasLevels: kind !== 'species' || parts.some(part => (part.level ?? 1) > 1),
    sources: rows.filter(row => row.owned).map(getPreviewSource),
  };
}

function getParts(value: unknown): HomebrewPart[] {
  return Array.isArray(value) ? value : [];
}

function getFeatRow(entry: UnknownRecord, name: string): FeatureRow {
  const feat = {
    id: 'preview',
    name,
    category: entry.category ?? 'general',
    prerequisite: entry.prerequisite ?? '',
    description: normalizeDescription(entry.description),
    abilityIncrease: null,
  } as FeatDef;
  return buildFeatRow(feat, 'feat', '');
}

function getPreviewRow(part: UnknownRecord, isOwned: boolean): FeatureRow {
  return {
    unlocks: [],
    options: [],
    level: 1,
    ...part,
    description: String(part.description ?? ''),
    owned: isOwned,
  } as unknown as FeatureRow;
}

// A walk source for a card, keyed exactly as the card is, so its pickers find their state.
function getPreviewSource(row: FeatureRow): EffectSource {
  return { cardKey: getFeatureCardKey(row, 'preview'), label: row.name, description: row.description };
}

// The one-line facts under the name: "d10 hit die", "Saves: Strength, Constitution".
function getPreviewFacts(entry: UnknownRecord, kind: HomebrewKind): string[] {
  const getAbilityNames = (ids: unknown) =>
    (Array.isArray(ids) ? ids : []).map(id => ABILITIES.find(a => a.id === id)?.label ?? id).join(', ');
  const casting = CASTING_LABELS[String(entry.spellcasting)] ?? '';
  let facts: string[] = [];
  switch (kind) {
    case 'class': {
      const saves = getAbilityNames(entry.savingThrows);
      facts = [entry.hitDie ? `${entry.hitDie} hit die` : '', saves ? `Saves: ${saves}` : '', casting];
      break;
    }
    case 'subclass':
      facts = [entry.className ? `${entry.className} subclass` : 'Subclass', casting];
      break;
    case 'species': {
      const hasSpeed = entry.speed !== '' && entry.speed !== null && entry.speed !== undefined;
      facts = [String(entry.creatureType ?? ''), String(entry.size ?? ''), hasSpeed ? `${entry.speed} ft.` : ''];
      break;
    }
    case 'feat': {
      const increase = entry.abilityIncrease ? asRecord(entry.abilityIncrease) : null;
      const names = getAbilityNames(increase?.abilities).replace(/, ([^,]*)$/, ' or $1');
      facts = [
        `${getFeatCategoryLabel(String(entry.category))} feat`,
        entry.repeatable ? 'Repeatable' : '',
        increase ? `+1 ${names || 'to any score'} (max ${increase.max})` : '',
      ];
      break;
    }
  }
  return facts.filter(Boolean);
}

// ─── TRY IT ───

export type TryItLine = { text: string; isQuiet: boolean };

// What the tags do to the sample character, line by line: each stat before and after,
// then proficiencies, grants, and how many choices are still to make.
export function getTryItLines(preview: HomebrewPreview, report: EffectsReport, refs: RefIndex): TryItLine[] {
  const lines: string[] = [];
  TAG_STAT_TARGETS.forEach(target => {
    const effects = report.effects.filter((e): e is StatEffect => e.kind === 'stat' && e.stat === target.id);
    if (!effects.length) return;
    const base = getSampleStat(target.id, preview);
    const isAbility = ABILITIES.some(a => a.id === target.id);
    const { total } = applyStatEffects(base, effects, isAbility ? { min: 0, max: ABILITY_SCORE_MAX } : { min: 0 });
    const gain = total - base;
    lines.push(
      target.id === 'hp-max'
        ? `${target.label} ${gain >= 0 ? '+' : '−'}${Math.abs(gain)}`
        : `${target.label} ${base} → ${total}`,
    );
  });
  report.effects.forEach(e => {
    if (e.kind !== 'prof') return;
    const name = refs.getRefDisplayName(e.refKind, e.id);
    lines.push(`${e.level === PROF_EXPERTISE ? 'Expertise' : 'Proficiency'} in ${name}`);
  });
  report.effects.forEach(e => {
    if (e.kind !== 'grant') return;
    const what = REF_KIND_SINGULAR[e.refKind]?.toLowerCase() ?? e.refKind;
    const count = e.refKind === 'item' && e.count > 1 ? `${e.count} × ` : '';
    lines.push(`Gains ${count}${refs.getRefDisplayName(e.refKind, e.id)} (${what})`);
  });

  const shown = lines.map(text => ({ text, isQuiet: false }));
  const pending = Object.values(report.choices).filter(choice => choice.status !== 'made').length;
  if (pending) shown.push({ text: `${pending} choice${pending === 1 ? '' : 's'} still to make`, isQuiet: true });
  return shown;
}

// Where a stat starts on the sample character.
function getSampleStat(statId: string, preview: HomebrewPreview): number {
  if (ABILITIES.some(a => a.id === statId)) return PREVIEW_SAMPLE_SCORE;
  switch (statId) {
    case 'ac':
    case 'passive-perception':
      return 10;
    case 'speed':
      return preview.kind === 'species' && preview.entry.speed !== '' ? Number(preview.entry.speed) || 0 : 30;
    default:
      return 0;
  }
}

// The preview's picks after tapping an option of a choice, or null when the tap does
// nothing. An option leaving the set takes the picks nested under it along.
export function applyPreviewPick(
  picks: UnknownRecord,
  report: EffectsReport,
  key: string,
  index: number,
): UnknownRecord | null {
  const choice = report.choices[key];
  if (!choice) return null;
  const next = getNextTagChoicePicks(choice, asRecord(picks[key]).picks, index);
  if (!next) return null;
  const kept = Object.fromEntries(
    Object.entries(picks).filter(([k]) => k !== key && !next.undone.some(j => isEffectKeyUnder(k, `${key}.${j}`))),
  );
  return next.picks.length ? { ...kept, [key]: { picks: next.picks, fp: choice.fp } } : kept;
}

// ─── PROBLEMS ───

// Where a tag field is in the form: the entry's own description, or the feature or
// trait at a place in its list.
export type TagFieldPlace = { field: 'description' } | { field: 'features' | 'traits'; index: number };

// `ordinal` counts the chips before it in its field, which is how the form finds it.
export type TagFieldProblem = { where: string; message: string; place: TagFieldPlace; ordinal: number };

function getTagFields(kind: HomebrewKind, values: HomebrewValues) {
  const fields: { where: string; text: unknown; place: TagFieldPlace }[] = [
    { where: 'Description', text: values.description, place: { field: 'description' } },
  ];
  const word = kind === 'species' ? 'Trait' : 'Feature';
  (['features', 'traits'] as const).forEach(field =>
    getParts(values[field]).forEach((part, index) => {
      const name = String(part.name ?? '').trim();
      const where = name ? `${word} “${name}”` : `Unnamed ${word.toLowerCase()}`;
      fields.push({ where, text: part.description, place: { field, index } });
    }),
  );
  return fields;
}

// Every broken tag, unfilled or mistyped field, and link to something missing or not
// enabled, in form order.
export function getHomebrewTagProblems(kind: HomebrewKind, values: HomebrewValues, refs: RefIndex): TagFieldProblem[] {
  const problems: TagFieldProblem[] = [];
  getTagFields(kind, values).forEach(({ where, text, place }) => {
    const chips = getParsedTagDoc(text).children.filter(node => node.type !== 'text');
    chips.forEach((node, ordinal) => {
      const add = (message: string) => problems.push({ where, message, place, ordinal });
      if (node.type === 'invalid') {
        add(`A broken tag: ${node.error}`);
        return;
      }
      if (node.type === 'tag') getTagProblems(node).forEach(problem => add(problem.message));
      getTagTreeNodes({ type: 'doc', children: [node] }).forEach(({ node: nested }) => {
        if (nested.type !== 'ref' || refs.resolveRef(nested.kind, nested.id)) return;
        const what = (REF_KIND_SINGULAR[nested.kind] ?? nested.kind).toLowerCase();
        add(`Links to a ${what} that doesn't exist or isn't enabled (“${nested.id}”)`);
      });
    });
  });
  return problems;
}
