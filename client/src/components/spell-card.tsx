// ─── spell-card.tsx ───
// A spell drawn as a card (name, school, casting details, description) and the
// compact row the spell picker lists. Ported from the root spells.js
// buildSpellCard() and its picker card. A school with a glyph shows as the glyph.
import { useState, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type AccessibilityActionEvent,
  type AccessibilityActionInfo,
} from 'react-native';

import type { SpellDef } from '@/core/game-data.ts';
import { getSpellLevelLabel } from '@/core/spell-slots.ts';
import { getSchoolGlyphName } from '@/core/spellbook.ts';
import type { RefNameLookup } from '@/core/tag-chips.ts';
import { usePalette } from '@/theme/palette';

import { MarkdownView } from './markdown-view';
import { hasSpellCardArt, SchoolGlyph, SPELL_CARD_ART_INSET, SpellCardArt } from './school-glyph';

type SpellCardProps = {
  spell: SpellDef;
  lookUpRefName: RefNameLookup;
  note?: string;
  actions?: ReactNode;
  isDimmed?: boolean;
  // Extra screen-reader actions on the card's name, such as each way to cast it.
  accessibilityActions?: AccessibilityActionInfo[];
  onAccessibilityAction?: (event: AccessibilityActionEvent) => void;
};

// A full spell card: tap the name to fold its description; `actions` sit under the details.
export function SpellCard({
  spell,
  lookUpRefName,
  note,
  actions,
  isDimmed = false,
  accessibilityActions,
  onAccessibilityAction,
}: SpellCardProps) {
  const palette = usePalette();
  const [isExpanded, setExpanded] = useState(false);
  const details = [spell.castingTime, spell.range, spell.components, spell.duration].filter(Boolean);
  const hasArt = hasSpellCardArt(spell.school);
  const school = [hasArt ? '' : spell.school, spell.source].filter(Boolean).join(' · ');
  const besideArt = hasArt ? styles.besideArt : null;
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: palette.surface, borderColor: palette.border, opacity: isDimmed ? 0.6 : 1 },
      ]}
    >
      <SpellCardArt school={spell.school} />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: isExpanded }}
        accessibilityLabel={[spell.name, spell.school, spell.source, note].filter(Boolean).join(', ')}
        accessibilityHint={isExpanded ? 'Hides the description' : 'Shows the description'}
        accessibilityActions={accessibilityActions}
        onAccessibilityAction={onAccessibilityAction}
        onPress={() => setExpanded(!isExpanded)}
        style={[styles.head, besideArt]}
      >
        <Text style={[styles.name, { color: palette.text }]}>{spell.name}</Text>
        {school ? <Text style={[styles.school, { color: palette.textDim }]}>{school}</Text> : null}
        {note ? <Text style={[styles.note, { color: palette.accent }]}>{note}</Text> : null}
      </Pressable>
      {details.length ? (
        <View style={[styles.details, besideArt]}>
          {details.map((text, i) => (
            <Text key={i} style={[styles.detail, { color: palette.text, borderColor: palette.border }]}>
              {text}
            </Text>
          ))}
        </View>
      ) : null}
      {actions ? <View style={styles.actions}>{actions}</View> : null}
      {isExpanded ? <MarkdownView source={spell.description} lookUpRefName={lookUpRefName} /> : null}
    </View>
  );
}

type SpellPickRowProps = {
  spell: SpellDef;
  meta: string;
  isKnown: boolean;
  isOutside?: boolean;
  isReadOnly: boolean;
  lookUpRefName: RefNameLookup;
  onToggle: () => void;
};

// A picker row: the dot and name pick or drop the spell; Details unfolds its card.
export function SpellPickRow({
  spell,
  meta,
  isKnown,
  isOutside = false,
  isReadOnly,
  lookUpRefName,
  onToggle,
}: SpellPickRowProps) {
  const palette = usePalette();
  const [isExpanded, setExpanded] = useState(false);
  return (
    <View
      style={[
        styles.pickRow,
        {
          borderColor: isKnown ? palette.accent : palette.border,
          backgroundColor: isKnown ? palette.surface : palette.panel,
          opacity: isOutside ? 0.6 : 1,
        },
      ]}
    >
      <View style={styles.pickHead}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: isKnown, disabled: isReadOnly }}
          accessibilityLabel={[spell.name, getSchoolGlyphName(spell.school) ? spell.school : '', meta]
            .filter(Boolean)
            .join(', ')}
          disabled={isReadOnly}
          onPress={onToggle}
          style={({ pressed }) => [styles.pickMain, pressed && styles.pressed]}
        >
          <Text style={[styles.dot, { color: palette.accent }]}>{isKnown ? '●' : '○'}</Text>
          <View style={styles.pickText}>
            <Text style={[styles.pickName, { color: palette.text }]}>{spell.name}</Text>
            {meta ? <Text style={[styles.school, { color: palette.textDim }]}>{meta}</Text> : null}
          </View>
          <SchoolGlyph school={spell.school} size={18} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: isExpanded }}
          accessibilityLabel={`Details of ${spell.name}`}
          hitSlop={8}
          onPress={() => setExpanded(!isExpanded)}
        >
          <Text style={[styles.more, { color: palette.textDim }]}>{isExpanded ? 'Less' : 'Details'}</Text>
        </Pressable>
      </View>
      {isExpanded ? (
        <View style={styles.pickDetails}>
          <Text style={[styles.school, { color: palette.textDim }]}>
            {[spell.level === 0 ? 'Cantrip' : getSpellLevelLabel(spell.level), spell.school, spell.classes.join(', ')]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          <Text style={[styles.school, { color: palette.text }]}>
            {[spell.castingTime, spell.range, spell.components, spell.duration].filter(Boolean).join(' · ')}
          </Text>
          <MarkdownView source={spell.description} lookUpRefName={lookUpRefName} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Clips the corner art's grime to the card.
  card: { borderWidth: 1, borderRadius: 6, padding: 10, gap: 8, overflow: 'hidden' },
  head: { gap: 2 },
  besideArt: { paddingRight: SPELL_CARD_ART_INSET },
  name: { fontSize: 16, fontWeight: '700' },
  school: { fontSize: 12 },
  note: { fontSize: 12, fontWeight: '600' },
  details: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  detail: { fontSize: 12, borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  pickRow: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, gap: 6 },
  pickHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pickMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { fontSize: 16, width: 18, textAlign: 'center' },
  pickText: { flex: 1, gap: 1 },
  pickName: { fontSize: 15, fontWeight: '600' },
  more: { fontSize: 13, textDecorationLine: 'underline' },
  pickDetails: { gap: 6 },
  pressed: { opacity: 0.7 },
});
