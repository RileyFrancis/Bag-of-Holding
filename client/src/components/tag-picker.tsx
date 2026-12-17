// ─── tag-picker.tsx ───
// The tags and links the homebrew editor offers: the rows listed under the text box
// while a `/` or `@` is being typed, and a dialog with its own search for a tag's
// empty field. Ported from the root tag-menu.js.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { RefIndex } from '@/core/refs.ts';
import { getTagMenuItems, type MenuAccepts, type MenuItem } from '@/core/tag-editor.ts';
import { usePalette } from '@/theme/palette';

import { ModalCard, SmallButton, TextBox } from './sheet-controls';

type TagMenuRowsProps = {
  items: MenuItem[];
  emptyText: string;
  // The row Enter would pick, for a menu driven from the keyboard.
  activeIndex?: number;
  onPick: (item: MenuItem) => void;
};

// A menu's entries, under a heading per group.
export function TagMenuRows({ items, emptyText, activeIndex = -1, onPick }: TagMenuRowsProps) {
  const palette = usePalette();
  if (!items.length) return <Text style={[styles.empty, { color: palette.textDim }]}>{emptyText}</Text>;
  return (
    <View>
      {items.map((item, index) => (
        <View key={`${item.group}-${item.label}-${index}`}>
          {item.group === items[index - 1]?.group ? null : (
            <Text style={[styles.group, { color: palette.accent }]}>{item.group}</Text>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[item.label, item.isHomebrew ? 'homebrew' : '', item.detail].filter(Boolean).join(', ')}
            accessibilityState={{ selected: index === activeIndex }}
            onPress={() => onPick(item)}
            style={({ pressed }) => [
              styles.row,
              (pressed || index === activeIndex) && { backgroundColor: palette.field },
            ]}
          >
            <MenuLabel item={item} />
            {item.isHomebrew ? (
              <Text style={[styles.badge, { color: palette.onAccent, backgroundColor: palette.accentSoft }]}>HB</Text>
            ) : null}
            {item.detail ? (
              <Text style={[styles.detail, { color: palette.textDim }]} numberOfLines={2}>
                {item.detail}
              </Text>
            ) : null}
          </Pressable>
        </View>
      ))}
    </View>
  );
}

// An entry's name with the part the query matched marked.
function MenuLabel({ item }: { item: MenuItem }) {
  const palette = usePalette();
  const { label, matchIndex: from, matchLength } = item;
  const color = { color: palette.text };
  if (from < 0 || !matchLength) return <Text style={[styles.name, color]}>{label}</Text>;
  const to = from + matchLength;
  return (
    <Text style={[styles.name, color]}>
      {label.slice(0, from)}
      <Text style={{ color: palette.accent, textDecorationLine: 'underline' }}>{label.slice(from, to)}</Text>
      {label.slice(to)}
    </Text>
  );
}

export type TagPickerRequest = { title: string; accepts: MenuAccepts; onPick: (item: MenuItem) => void };

type TagPickerProps = { request: TagPickerRequest; refs: RefIndex; onClose: () => void };

// Asks for a tag or link that fits a place. Mounted per request, so its search starts empty.
export function TagPicker({ request, refs, onClose }: TagPickerProps) {
  const [query, setQuery] = useState('');
  const items = getTagMenuItems(query, request.accepts, refs.searchRefs);
  const pick = (item: MenuItem) => {
    onClose();
    request.onPick(item);
  };
  return (
    <ModalCard
      isVisible
      title={request.title}
      onClose={onClose}
      footer={<SmallButton label="Cancel" onPress={onClose} />}
    >
      <TextBox
        label="Search"
        value={query}
        onChangeText={setQuery}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        onSubmitEditing={() => items.length && pick(items[0])}
      />
      <TagMenuRows items={items} emptyText={query.trim() ? 'Nothing matches' : 'Nothing fits here'} onPick={pick} />
    </ModalCard>
  );
}

const styles = StyleSheet.create({
  group: { fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingTop: 6 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 8,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 4,
  },
  name: { fontSize: 15, fontWeight: '600' },
  badge: { fontSize: 10, fontWeight: '700', borderRadius: 6, paddingHorizontal: 5, overflow: 'hidden' },
  detail: { fontSize: 12, flexShrink: 1 },
  empty: { fontSize: 13, padding: 8 },
});
