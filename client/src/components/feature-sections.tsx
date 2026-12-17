// ─── feature-sections.tsx ───
// The sheet's Class Features, Species Traits and Feats sections: feature cards,
// with a toggle to also show what higher levels unlock. Ported from the root
// class-features.js, species-traits.js and feats.js.
import { useState } from 'react';

import type { CharacterMeta } from '@/core/character.ts';
import { getClassEntries } from '@/core/character.ts';
import { getCharacterFeatRows, getGrantedFeatureRows } from '@/core/effects.ts';
import { removeHandAddedFeat } from '@/core/feature-choices.ts';
import {
  getClassFeatureRows,
  getSpeciesTraitRows,
  getUnknownClassNames,
  getUnknownSpeciesName,
  type FeatureRow,
} from '@/core/features.ts';
import type { GameData } from '@/core/game-data.ts';
import type { RefNameLookup } from '@/core/tag-chips.ts';
import { applyChoiceEdit } from '@/state/character-edits';

import { FeatureCard, type FeatPickerScope } from './feature-card';
import { SheetNote, SheetSection, SmallButton } from './sheet-controls';

// Show-locked toggles, kept for the session like the root's.
let isShowingLockedFeatures = false;
let isShowingLockedTraits = false;

export type FeatureSectionProps = {
  character: CharacterMeta;
  data: GameData;
  lookUpRefName: RefNameLookup;
  isReadOnly: boolean;
  pendingKeys: ReadonlySet<string>;
  onPickFeat: (scope: FeatPickerScope) => void;
};

type LockToggleProps = { lockedCount: number; isShowing: boolean; onToggle: () => void };

function LockToggle({ lockedCount, isShowing, onToggle }: LockToggleProps) {
  // A toggle that cannot change what you see is noise.
  if (!lockedCount) return null;
  return (
    <SmallButton
      label={isShowing ? 'Hide locked' : `Show all (${lockedCount})`}
      hint={isShowing ? 'Shows only what you have' : 'Also shows what levels you haven’t reached unlock'}
      onPress={onToggle}
    />
  );
}

function hasPendingCard(rows: FeatureRow[], scope: string, pendingKeys: ReadonlySet<string>): boolean {
  return rows.some(row => row.owned && pendingKeys.has(`${scope}:${row.id}`));
}

// Every class's features by level, then those homebrew tags grant.
export function ClassFeaturesSection(props: FeatureSectionProps) {
  const { character, data, pendingKeys } = props;
  const [isShowingLocked, setShowingLocked] = useState(isShowingLockedFeatures);
  const rows = getClassFeatureRows(character, data);
  const granted = getGrantedFeatureRows(character, data);
  const shown = rows.filter(row => row.owned || isShowingLocked);
  const unknown = getUnknownClassNames(character, data);
  const toggle = () => {
    isShowingLockedFeatures = !isShowingLocked;
    setShowingLocked(!isShowingLocked);
  };
  const emptyNote = !rows.length
    ? getClassEntries(character).length
      ? ''
      : 'Add a class in Character Setup to see its features.'
    : shown.length || granted.length
      ? ''
      : 'Nothing unlocked at this level yet.';
  return (
    <SheetSection
      title="Class Features"
      collapseKey="sheet:class-features"
      isPending={hasPendingCard(rows, 'class', pendingKeys)}
      action={
        <LockToggle
          lockedCount={rows.length - rows.filter(r => r.owned).length}
          isShowing={isShowingLocked}
          onToggle={toggle}
        />
      }
    >
      {shown.map(row => (
        <FeatureCard key={`class:${row.id}`} {...props} row={row} scope="class" hasBadge />
      ))}
      {granted.map(row => (
        <FeatureCard key={`grant:${row.id}`} {...props} row={row} scope="grant" hasBadge={false} />
      ))}
      {emptyNote ? <SheetNote text={emptyNote} /> : null}
      {unknown.length ? <SheetNote text={`No features known for ${unknown.map(n => `“${n}”`).join(', ')}.`} /> : null}
    </SheetSection>
  );
}

// The species' traits by level.
export function SpeciesTraitsSection(props: FeatureSectionProps) {
  const { character, data, pendingKeys } = props;
  const [isShowingLocked, setShowingLocked] = useState(isShowingLockedTraits);
  const rows = getSpeciesTraitRows(character, data);
  const shown = rows.filter(row => row.owned || isShowingLocked);
  const unknown = getUnknownSpeciesName(character, data);
  const toggle = () => {
    isShowingLockedTraits = !isShowingLocked;
    setShowingLocked(!isShowingLocked);
  };
  let note = '';
  if (unknown) note = `No traits known for “${unknown}”.`;
  else if (!String(character.race ?? '').trim()) note = 'Choose a species in Character Setup to see its traits.';
  else if (!shown.length) note = 'Nothing unlocked at this level yet.';
  return (
    <SheetSection
      title="Species Traits"
      collapseKey="sheet:species-traits"
      isPending={hasPendingCard(rows, 'species', pendingKeys)}
      action={
        <LockToggle
          lockedCount={rows.length - rows.filter(r => r.owned).length}
          isShowing={isShowingLocked}
          onToggle={toggle}
        />
      }
    >
      {shown.map(row => (
        <FeatureCard key={`species:${row.id}`} {...props} row={row} scope="species" hasBadge />
      ))}
      {note ? <SheetNote text={note} /> : null}
    </SheetSection>
  );
}

// Every feat held: picked on a feature, added by hand, or granted by a tag.
export function FeatsSection(props: FeatureSectionProps) {
  const { character, data, isReadOnly, pendingKeys, onPickFeat } = props;
  const rows = getCharacterFeatRows(character, data);
  const addFeat = () => onPickFeat({ grantKey: null, category: null, isAnyCategory: true, isAsiExcluded: false });
  return (
    <SheetSection
      title="Feats"
      collapseKey="sheet:feats"
      isPending={hasPendingCard(rows, 'feat', pendingKeys)}
      action={isReadOnly ? null : <SmallButton label="+ Add" onPress={addFeat} />}
    >
      {rows.length ? null : (
        <SheetNote text="No feats yet. Your background grants an Origin feat; add it with + Add." />
      )}
      {rows.map(row => (
        <FeatureCard
          key={`feat:${row.id}`}
          {...props}
          row={row}
          scope="feat"
          hasBadge={false}
          // A granted feat is removed from the card that granted it.
          onRemove={row.isHandAdded ? () => applyChoiceEdit(slot => removeHandAddedFeat(slot, row.id)) : undefined}
        />
      ))}
    </SheetSection>
  );
}
