// ─── sheet-sections.tsx ───
// The character sheet's sections, top to bottom on a phone: identity and XP,
// abilities with saves and skills, combat and HP, death saves, proficiencies and
// the written sections. Derived numbers are text; only what the rules leave open
// is an input. Ported from the root character-sheet.js.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { CharacterMeta } from '@/core/character.ts';
import { ABILITIES, HIT_DIE_SIZES, SIZES, SKILLS, type AbilityId } from '@/core/constants.ts';
import type { SheetRollKey } from '@/core/dice.ts';
import type { GameData } from '@/core/game-data.ts';
import {
  ARMOR_TRAININGS,
  clampXp,
  getAbilityReadout,
  getArmorTrainingView,
  getGrantedProfNote,
  getIdentityFacts,
  getNextDeathSaveCount,
  getNextProfValue,
  getProfDotView,
  getStatInputReadout,
  getXpAfterDelta,
  getXpBarView,
  getXpNextLevelNote,
  parseSheetNumber,
  readSheetPath,
  SHEET_PROF_TEXT_FIELDS,
  type ProfDotKind,
  type StatReadout,
} from '@/core/sheet-edit.ts';
import {
  formatModifier,
  getAbilityModifier,
  getInitiativeBonus,
  getPassivePerception,
  getProficiencyBonus,
  getSaveModifier,
  getSkillModifier,
  getXp,
} from '@/core/sheet-rules.ts';
import type { RefNameLookup } from '@/core/tag-chips.ts';
import { setSheetValue } from '@/state/character-edits';
import { usePalette } from '@/theme/palette';

import { RollTarget } from './dice-roller';
import { MarkdownView } from './markdown-view';
import {
  CheckRow,
  ModalCard,
  NumberBox,
  OptionRow,
  SheetNote,
  SheetSection,
  SmallButton,
  StatTile,
  TextBox,
} from './sheet-controls';

type SectionProps = { character: CharacterMeta; data: GameData; isReadOnly: boolean };

// Writes a typed number to a sheet path, read as the rules clamp it.
function setSheetNumber(path: string, text: string): void {
  setSheetValue(path, parseSheetNumber(path, text));
}

// The total with effects under a stat that tags change, or nothing.
function getReadoutDetail(readout: StatReadout): string | undefined {
  return readout.isChanged ? `${readout.total} with effects` : undefined;
}

function Subhead({ text }: { text: string }) {
  const palette = usePalette();
  return <Text style={[styles.subhead, { color: palette.textDim }]}>{text}</Text>;
}

// ─── IDENTITY ───

// The facts under the name, the XP bar, size and Heroic Inspiration.
export function IdentitySection({ character, isReadOnly }: Omit<SectionProps, 'data'>) {
  const palette = usePalette();
  const [isXpOpen, setXpOpen] = useState(false);
  const xp = getXpBarView(character);
  return (
    <SheetSection title="Identity">
      <View style={styles.facts}>
        {getIdentityFacts(character).map(fact => (
          <View key={fact.label} style={styles.fact}>
            <Text style={[styles.factLabel, { color: palette.textDim }]}>{fact.label}</Text>
            <Text style={[styles.factValue, { color: palette.text }]}>{fact.value || '—'}</Text>
          </View>
        ))}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={xp.label}
        accessibilityHint="Opens the experience editor"
        onPress={() => setXpOpen(true)}
        style={styles.xp}
      >
        <View style={styles.xpLabels}>
          <Text style={{ color: palette.text }}>{`${xp.current} XP`}</Text>
          <Text style={{ color: xp.isReady ? palette.accent : palette.textDim }}>
            {xp.isReady ? 'Level up!' : `Next: ${xp.next}`}
          </Text>
        </View>
        <View style={[styles.track, { backgroundColor: palette.field, borderColor: palette.border }]}>
          <View style={[styles.fill, { width: `${xp.fill * 100}%`, backgroundColor: palette.accent }]} />
        </View>
      </Pressable>
      <OptionRow
        label="Size"
        options={SIZES}
        value={character.size}
        isDisabled={isReadOnly}
        onSelect={size => setSheetValue('size', size)}
      />
      <CheckRow
        label="Heroic Inspiration"
        isChecked={!!character.inspiration}
        isDisabled={isReadOnly}
        onToggle={() => setSheetValue('inspiration', !character.inspiration)}
      />
      <XpEditor isVisible={isXpOpen} character={character} isReadOnly={isReadOnly} onClose={() => setXpOpen(false)} />
    </SheetSection>
  );
}

type XpEditorProps = { isVisible: boolean; character: CharacterMeta; isReadOnly: boolean; onClose: () => void };

// Adds or takes away XP, or sets the total outright.
function XpEditor({ isVisible, character, isReadOnly, onClose }: XpEditorProps) {
  const [delta, setDelta] = useState('');
  const applyDelta = (sign: 1 | -1) => {
    const next = getXpAfterDelta(character, delta, sign);
    if (next === null) return;
    setSheetValue('xp', next);
    setDelta('');
  };
  const isDeltaValid = getXpAfterDelta(character, delta, 1) !== null;
  return (
    <ModalCard
      isVisible={isVisible}
      title="Experience"
      onClose={onClose}
      footer={<SmallButton label="Done" isPrimary onPress={onClose} />}
    >
      <NumberBox
        label="Total XP"
        value={getXp(character)}
        isDisabled={isReadOnly}
        onChangeValue={text => setSheetValue('xp', clampXp(parseInt(text, 10)))}
      />
      <TextBox
        label="Award or remove"
        value={delta}
        isDisabled={isReadOnly}
        keyboardType="number-pad"
        inputMode="numeric"
        placeholder="250"
        onChangeText={setDelta}
      />
      <View style={styles.row}>
        <SmallButton label="+ Add" isPrimary isDisabled={isReadOnly || !isDeltaValid} onPress={() => applyDelta(1)} />
        <SmallButton label="− Subtract" isDisabled={isReadOnly || !isDeltaValid} onPress={() => applyDelta(-1)} />
      </View>
      <SheetNote text={getXpNextLevelNote(character)} />
    </ModalCard>
  );
}

// ─── ABILITIES, SAVES AND SKILLS ───

// The six scores with their modifiers and saves, the derived numbers, and the skills.
export function AbilitiesSection({ character, data, isReadOnly }: SectionProps) {
  return (
    <SheetSection title="Abilities">
      <View style={styles.row}>
        <StatTile label="Proficiency" value={formatModifier(getProficiencyBonus(character))} />
        <RollTarget
          rollKey={{ kind: 'initiative' }}
          character={character}
          data={data}
          label={`Initiative ${formatModifier(getInitiativeBonus(character, data))}`}
        >
          <StatTile label="Initiative" value={formatModifier(getInitiativeBonus(character, data))} />
        </RollTarget>
        <StatTile label="Passive Perception" value={String(getPassivePerception(character, data))} />
      </View>
      <View style={styles.row}>
        {ABILITIES.map(a => (
          <AbilityTile key={a.id} id={a.id} label={a.label} character={character} data={data} isReadOnly={isReadOnly} />
        ))}
      </View>
      <SkillList character={character} data={data} isReadOnly={isReadOnly} />
    </SheetSection>
  );
}

function AbilityTile({ id, label, character, data, isReadOnly }: SectionProps & { id: AbilityId; label: string }) {
  const palette = usePalette();
  const readout = getAbilityReadout(character, data, id);
  const modifier = formatModifier(getAbilityModifier(character, data, id));
  return (
    <View style={[styles.ability, { borderColor: palette.border, backgroundColor: palette.surface }]}>
      <NumberBox
        label={label}
        value={character.abilities?.[id] ?? 10}
        isDisabled={isReadOnly}
        detail={getReadoutDetail(readout)}
        onChangeValue={text => setSheetNumber(`abilities.${id}`, text)}
        style={styles.abilityBox}
      />
      <RollTarget
        rollKey={{ kind: 'ability', id }}
        character={character}
        data={data}
        label={`${label} check ${modifier}`}
      >
        <Text style={[styles.abilityMod, { color: palette.text }]}>{modifier}</Text>
      </RollTarget>
      <ProfDotRow
        kind="save"
        id={id}
        label="Save"
        value={formatModifier(getSaveModifier(character, data, id))}
        character={character}
        data={data}
        isReadOnly={isReadOnly}
      />
    </View>
  );
}

function SkillList({ character, data, isReadOnly }: SectionProps) {
  const palette = usePalette();
  return (
    <View style={[styles.skills, { borderTopColor: palette.border }]}>
      <Text style={[styles.factLabel, { color: palette.textDim }]}>Skills</Text>
      {SKILLS.map(skill => (
        <ProfDotRow
          key={skill.id}
          kind="skill"
          id={skill.id}
          label={`${skill.label} (${skill.ability.toUpperCase()})`}
          value={formatModifier(getSkillModifier(character, data, skill))}
          character={character}
          data={data}
          isReadOnly={isReadOnly}
        />
      ))}
    </View>
  );
}

type ProfDotRowProps = SectionProps & { kind: ProfDotKind; id: string; label: string; value: string };

// A proficiency dot and its label, then the bonus. Tapping the dot cycles the typed
// value (a granted dot shows the higher of the two and names its source); tapping
// the bonus rolls it.
function ProfDotRow({ kind, id, label, value, character, data, isReadOnly }: ProfDotRowProps) {
  const palette = usePalette();
  const dot = getProfDotView(character, data, kind, id);
  const path = `${kind === 'save' ? 'saveProf' : 'skillProf'}.${id}`;
  const mark = ['○', '●', '◆'][dot.level] ?? '○';
  const rollKey: SheetRollKey = kind === 'save' ? { kind: 'save', id: id as AbilityId } : { kind: 'skill', id };
  return (
    <View style={styles.dotRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${dot.title}`}
        accessibilityHint={isReadOnly ? undefined : 'Changes proficiency'}
        disabled={isReadOnly}
        onPress={() => setSheetValue(path, getNextProfValue(kind, readSheetPath(character, path)))}
        style={({ pressed }) => [styles.dotPress, pressed && styles.pressed]}
      >
        <Text style={[styles.dot, { color: dot.isGranted ? palette.accent : palette.text }]}>{mark}</Text>
        <Text style={[styles.dotLabel, { color: palette.text }]}>{label}</Text>
      </Pressable>
      <RollTarget rollKey={rollKey} character={character} data={data} label={`${label} ${value}`}>
        <Text style={[styles.dotValue, { color: palette.text, borderColor: palette.border }]}>{value}</Text>
      </RollTarget>
    </View>
  );
}

// ─── COMBAT ───

// Armor Class, speed, hit points and Hit Dice.
export function CombatSection({ character, data, isReadOnly }: SectionProps) {
  const ac = getStatInputReadout(character, data, 'ac', 'ac');
  const speed = getStatInputReadout(character, data, 'speed', 'speed');
  const hpMax = getStatInputReadout(character, data, 'hp-max', 'hp.max');
  const number = (label: string, path: string, readout?: StatReadout) => (
    <NumberBox
      label={label}
      value={Number(readSheetPath(character, path)) || 0}
      isDisabled={isReadOnly}
      detail={readout ? getReadoutDetail(readout) : undefined}
      onChangeValue={text => setSheetNumber(path, text)}
    />
  );
  return (
    <SheetSection title="Combat">
      <View style={styles.row}>
        {number('Armor Class', 'ac', ac)}
        {number('Speed', 'speed', speed)}
      </View>
      <Subhead text="Hit Points" />
      <View style={styles.row}>
        {number('Current', 'hp.current')}
        {number('Max', 'hp.max', hpMax)}
        {number('Temp', 'hp.temp')}
      </View>
      <View style={styles.row}>
        {number('Hit Dice', 'hitDice.max')}
        {number('Spent', 'hitDice.spent')}
      </View>
      <OptionRow
        label="Hit die"
        options={HIT_DIE_SIZES}
        value={character.hitDice?.die ?? 'd8'}
        isDisabled={isReadOnly}
        onSelect={die => setSheetValue('hitDice.die', die)}
      />
    </SheetSection>
  );
}

// Three successes and three failures; tapping the last filled pip clears it.
export function DeathSavesSection({ character, isReadOnly }: Omit<SectionProps, 'data'>) {
  const pips = (label: string, path: 'deathSaves.successes' | 'deathSaves.failures', isFailure: boolean) => {
    const filled = Number(readSheetPath(character, path)) || 0;
    return (
      <PipRow
        label={label}
        filled={filled}
        isFailure={isFailure}
        isDisabled={isReadOnly}
        onTap={index => setSheetValue(path, getNextDeathSaveCount(filled, index))}
      />
    );
  };
  return (
    <SheetSection title="Death Saves">
      {pips('Successes', 'deathSaves.successes', false)}
      {pips('Failures', 'deathSaves.failures', true)}
    </SheetSection>
  );
}

type PipRowProps = {
  label: string;
  filled: number;
  isFailure: boolean;
  isDisabled: boolean;
  onTap: (index: number) => void;
};

function PipRow({ label, filled, isFailure, isDisabled, onTap }: PipRowProps) {
  const palette = usePalette();
  const color = isFailure ? palette.danger : palette.accent;
  return (
    <View style={styles.pipRow}>
      <Text style={[styles.pipLabel, { color: palette.text }]}>{label}</Text>
      {[1, 2, 3].map(index => (
        <Pressable
          key={index}
          accessibilityRole="button"
          accessibilityLabel={`${label} ${index} of 3`}
          accessibilityState={{ checked: index <= filled, disabled: isDisabled }}
          disabled={isDisabled}
          hitSlop={6}
          onPress={() => onTap(index)}
          style={[styles.pip, { borderColor: color, backgroundColor: index <= filled ? color : palette.field }]}
        />
      ))}
    </View>
  );
}

// ─── PROFICIENCIES ───

// Armor training boxes and the free-text weapon, tool and language lists, each
// noting what tags add.
export function ProficienciesSection({
  character,
  data,
  isReadOnly,
  lookUpRefName,
}: SectionProps & { lookUpRefName: RefNameLookup }) {
  const getName = (kind: string, id: string) => lookUpRefName(kind, id) ?? id;
  return (
    <SheetSection title="Proficiencies">
      <Subhead text="Armor Training" />
      <View style={styles.row}>
        {ARMOR_TRAININGS.map(armor => {
          const view = getArmorTrainingView(character, data, armor.id);
          return (
            <CheckRow
              key={armor.id}
              label={armor.label}
              isChecked={view.isChecked}
              isDisabled={isReadOnly || view.isGranted}
              hint={view.title}
              onToggle={() =>
                setSheetValue(`armorTraining.${armor.id}`, !readSheetPath(character, `armorTraining.${armor.id}`))
              }
            />
          );
        })}
      </View>
      {SHEET_PROF_TEXT_FIELDS.map(field => {
        const granted = getGrantedProfNote(character, data, field.refKind, getName);
        return (
          <TextBox
            key={field.path}
            label={field.label}
            multiline
            isDisabled={isReadOnly}
            placeholder={field.placeholder}
            value={String(readSheetPath(character, field.path) ?? '')}
            note={granted.text}
            onChangeText={text => setSheetValue(field.path, text)}
          />
        );
      })}
    </SheetSection>
  );
}

// ─── WRITING ───

type WritingSectionProps = SectionProps & {
  title: string;
  path: 'backstory' | 'appearance';
  lookUpRefName: RefNameLookup;
};

// Backstory or appearance: Markdown, shown formatted with an Edit toggle.
export function WritingSection({ title, path, character, isReadOnly, lookUpRefName }: WritingSectionProps) {
  const [isEditing, setEditing] = useState(false);
  const text = String(character[path] ?? '');
  const isShowingEditor = isEditing && !isReadOnly;
  return (
    <SheetSection
      title={title}
      action={
        isReadOnly ? null : (
          <SmallButton label={isShowingEditor ? 'Preview' : 'Edit'} onPress={() => setEditing(!isEditing)} />
        )
      }
    >
      {isShowingEditor ? (
        <TextBox
          label={title}
          multiline
          value={text}
          placeholder="Markdown works here."
          onChangeText={value => setSheetValue(path, value)}
          style={styles.writing}
        />
      ) : text.trim() ? (
        <MarkdownView source={text} lookUpRefName={lookUpRefName} />
      ) : (
        <SheetNote text={isReadOnly ? 'Nothing written yet.' : 'Nothing written yet. Tap Edit to start.'} />
      )}
    </SheetSection>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  facts: { gap: 4 },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  factLabel: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  factValue: { fontSize: 15, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  xp: { gap: 4 },
  xpLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  track: { height: 10, borderRadius: 5, borderWidth: 1, overflow: 'hidden' },
  fill: { height: '100%' },
  ability: { borderWidth: 1, borderRadius: 6, padding: 6, gap: 4, flexGrow: 1, flexBasis: 140, alignItems: 'stretch' },
  abilityBox: { borderWidth: 0 },
  abilityMod: { fontSize: 22, fontWeight: '700', textAlign: 'center' },
  skills: { borderTopWidth: 1, paddingTop: 8, gap: 2 },
  dotRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dotPress: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  dot: { fontSize: 16, width: 18, textAlign: 'center' },
  dotLabel: { fontSize: 14, flex: 1 },
  dotValue: {
    fontSize: 14,
    fontWeight: '700',
    minWidth: 40,
    textAlign: 'center',
    borderWidth: 1,
    borderRadius: 4,
    paddingVertical: 3,
  },
  subhead: { fontSize: 13, fontWeight: '700' },
  pipRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pipLabel: { fontSize: 14, width: 90 },
  pip: { width: 22, height: 22, borderRadius: 11, borderWidth: 2 },
  writing: { minHeight: 140 },
  pressed: { opacity: 0.7 },
});
