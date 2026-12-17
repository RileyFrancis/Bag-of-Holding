// ─── sheet-sections.tsx ───
// The character sheet's sections: identity and XP, the combat numbers, hit points
// with death saves, abilities with their saves and skills, proficiencies and the
// written sections. Derived numbers are text; only what the rules leave open is an
// input. Ported from the root character-sheet.js; character-sheet.tsx arranges them.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { CharacterMeta } from '@/core/character.ts';
import { ABILITIES, HIT_DIE_SIZES, SIZES, SKILLS, type AbilityId } from '@/core/constants.ts';
import type { SheetRollKey } from '@/core/dice.ts';
import { getEffectiveHpMax } from '@/core/effects.ts';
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
  getHpBarView,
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
  NumberInput,
  SelectTile,
  SheetNote,
  SheetSection,
  SmallButton,
  StatTile,
  TextBox,
  TileGrid,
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

// The facts under the name and the XP bar.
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
            <Text style={[styles.factValue, { color: palette.text }]} numberOfLines={2}>
              {fact.value || '—'}
            </Text>
          </View>
        ))}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={xp.label}
        accessibilityHint="Opens the experience editor"
        onPress={() => setXpOpen(true)}
        style={({ pressed }) => [styles.xp, pressed && styles.pressed]}
      >
        <Text style={[styles.xpText, { color: palette.text }]}>{`${xp.current} XP`}</Text>
        <View style={[styles.track, { backgroundColor: palette.field, borderColor: palette.border }]}>
          <View style={[styles.barFill, { width: `${xp.fill * 100}%`, backgroundColor: palette.accent }]} />
        </View>
        <Text style={[styles.xpText, { color: xp.isReady ? palette.accent : palette.textDim }]}>
          {xp.isReady ? 'Level up!' : xp.next}
        </Text>
      </Pressable>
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

// ─── COMBAT ───

// The numbers a fight reads at a glance: AC, initiative, speed, proficiency,
// passive Perception and size, with Heroic Inspiration on the title.
export function CombatSection({ character, data, isReadOnly }: SectionProps) {
  const initiative = formatModifier(getInitiativeBonus(character, data));
  return (
    <SheetSection title="Combat" action={<InspirationToggle isOn={!!character.inspiration} isDisabled={isReadOnly} />}>
      <TileGrid columnChoices={[6, 3, 2]} minTileWidth={92}>
        <SheetNumberTile
          label="Armor Class"
          path="ac"
          stat="ac"
          character={character}
          data={data}
          isReadOnly={isReadOnly}
        />
        <RollTarget
          rollKey={{ kind: 'initiative' }}
          character={character}
          data={data}
          label={`Initiative ${initiative}`}
          style={styles.fillTile}
        >
          <StatTile label="Initiative" value={initiative} style={styles.gridTile} />
        </RollTarget>
        <SheetNumberTile
          label="Speed"
          path="speed"
          stat="speed"
          character={character}
          data={data}
          isReadOnly={isReadOnly}
        />
        <StatTile label="Proficiency" value={formatModifier(getProficiencyBonus(character))} style={styles.gridTile} />
        <StatTile label="Passive Perc." value={String(getPassivePerception(character, data))} style={styles.gridTile} />
        <SelectTile
          label="Size"
          options={SIZES}
          value={character.size}
          isDisabled={isReadOnly}
          onSelect={size => setSheetValue('size', size)}
          style={styles.gridTile}
        />
      </TileGrid>
    </SheetSection>
  );
}

// Heroic Inspiration as a chip: filled while the character has it.
function InspirationToggle({ isOn, isDisabled }: { isOn: boolean; isDisabled: boolean }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel="Heroic Inspiration"
      accessibilityState={{ checked: isOn, disabled: isDisabled }}
      disabled={isDisabled}
      hitSlop={6}
      onPress={() => setSheetValue('inspiration', !isOn)}
      style={({ pressed }) => [
        styles.inspiration,
        {
          backgroundColor: isOn ? palette.accent : palette.surface,
          borderColor: isOn ? palette.accent : palette.border2,
        },
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.inspirationText, { color: isOn ? palette.onAccent : palette.textDim }]}>
        {isOn ? '★ Inspired' : '☆ Inspiration'}
      </Text>
    </Pressable>
  );
}

type SheetNumberTileProps = SectionProps & { label: string; path: string; stat?: string };

// A typed sheet number as a grid tile; `stat` names the tag stat that adds to it.
function SheetNumberTile({ label, path, stat, character, data, isReadOnly }: SheetNumberTileProps) {
  const readout = stat ? getStatInputReadout(character, data, stat, path) : null;
  return (
    <NumberBox
      label={label}
      value={Number(readSheetPath(character, path)) || 0}
      isDisabled={isReadOnly}
      detail={readout ? getReadoutDetail(readout) : undefined}
      onChangeValue={text => setSheetNumber(path, text)}
      style={styles.gridTile}
    />
  );
}

// ─── HIT POINTS ───

// Hit points with their bar, Hit Dice, and the death saves under them.
export function HitPointsSection({ character, data, isReadOnly }: SectionProps) {
  const tile = (label: string, path: string, stat?: string) => (
    <SheetNumberTile label={label} path={path} stat={stat} character={character} data={data} isReadOnly={isReadOnly} />
  );
  return (
    <SheetSection title="Hit Points">
      <TileGrid columnChoices={[3]} minTileWidth={0}>
        {tile('Current', 'hp.current')}
        {tile('Max', 'hp.max', 'hp-max')}
        {tile('Temp', 'hp.temp')}
      </TileGrid>
      <HpBar character={character} data={data} />
      <TileGrid columnChoices={[3]} minTileWidth={0}>
        {tile('Hit Dice', 'hitDice.max')}
        {tile('Spent', 'hitDice.spent')}
        <SelectTile
          label="Hit Die"
          options={HIT_DIE_SIZES}
          value={character.hitDice?.die ?? 'd8'}
          isDisabled={isReadOnly}
          onSelect={die => setSheetValue('hitDice.die', die)}
          style={styles.gridTile}
        />
      </TileGrid>
      <DeathSaves character={character} isReadOnly={isReadOnly} />
    </SheetSection>
  );
}

function HpBar({ character, data }: Omit<SectionProps, 'isReadOnly'>) {
  const palette = usePalette();
  const bar = getHpBarView(
    Number(character.hp?.current) || 0,
    getEffectiveHpMax(character, data),
    Number(character.hp?.temp) || 0,
  );
  return (
    <View
      style={[styles.hpTrack, { backgroundColor: palette.field, borderColor: palette.border }]}
      accessible
      accessibilityLabel={bar.label}
    >
      <View style={[styles.barFill, { width: `${bar.fill * 100}%`, backgroundColor: palette.health[bar.band] }]} />
      <View style={[styles.barFill, { width: `${bar.tempFill * 100}%`, backgroundColor: palette.accentSoft }]} />
    </View>
  );
}

// Three successes and three failures; tapping the last filled pip clears it.
function DeathSaves({ character, isReadOnly }: Omit<SectionProps, 'data'>) {
  const palette = usePalette();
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
    <View style={[styles.deathSaves, { borderTopColor: palette.border }]}>
      <Text style={[styles.factLabel, { color: palette.textDim }]} accessibilityRole="header">
        Death Saves
      </Text>
      <View style={styles.pipGroups}>
        {pips('Successes', 'deathSaves.successes', false)}
        {pips('Failures', 'deathSaves.failures', true)}
      </View>
    </View>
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
  const color = isFailure ? palette.danger : palette.health.high;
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

// ─── ABILITIES, SAVES AND SKILLS ───

// One card per ability: its modifier, score and save, then the skills it governs.
export function AbilitiesSection({ character, data, isReadOnly }: SectionProps) {
  return (
    <SheetSection title="Abilities & Skills" collapseKey="sheet:abilities">
      <TileGrid columnChoices={[6, 3, 2]} minTileWidth={150}>
        {ABILITIES.map(a => (
          <AbilityCard key={a.id} id={a.id} label={a.label} character={character} data={data} isReadOnly={isReadOnly} />
        ))}
      </TileGrid>
    </SheetSection>
  );
}

function AbilityCard({ id, label, character, data, isReadOnly }: SectionProps & { id: AbilityId; label: string }) {
  const palette = usePalette();
  const readout = getAbilityReadout(character, data, id);
  const modifier = formatModifier(getAbilityModifier(character, data, id));
  const detail = getReadoutDetail(readout);
  const skills = SKILLS.filter(skill => skill.ability === id);
  return (
    <View style={[styles.abilityCard, { borderColor: palette.border, backgroundColor: palette.surface }]}>
      <View style={styles.abilityHead}>
        <Text style={[styles.abilityName, { color: palette.accent }]} numberOfLines={1}>
          {label}
        </Text>
        <NumberInput
          label={`${label} score`}
          value={character.abilities?.[id] ?? 10}
          isDisabled={isReadOnly}
          onChangeValue={text => setSheetNumber(`abilities.${id}`, text)}
          style={styles.scoreInput}
        />
      </View>
      {detail ? <Text style={[styles.abilityDetail, { color: palette.accent }]}>{detail}</Text> : null}
      <View style={styles.abilityBody}>
        <RollTarget
          rollKey={{ kind: 'ability', id }}
          character={character}
          data={data}
          label={`${label} check ${modifier}`}
        >
          <Text style={[styles.abilityMod, { color: palette.text }]}>{modifier}</Text>
        </RollTarget>
        <View style={styles.abilitySave}>
          <ProfDotRow
            kind="save"
            id={id}
            label="Save"
            rollLabel={`${label} save`}
            value={formatModifier(getSaveModifier(character, data, id))}
            character={character}
            data={data}
            isReadOnly={isReadOnly}
          />
        </View>
      </View>
      {skills.length ? (
        <View style={[styles.abilitySkills, { borderTopColor: palette.border }]}>
          {skills.map(skill => (
            <ProfDotRow
              key={skill.id}
              kind="skill"
              id={skill.id}
              label={skill.label}
              value={formatModifier(getSkillModifier(character, data, skill))}
              character={character}
              data={data}
              isReadOnly={isReadOnly}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

type ProfDotRowProps = SectionProps & {
  kind: ProfDotKind;
  id: string;
  label: string;
  // What screen readers hear when the row's own label is too short to say ("Strength save").
  rollLabel?: string;
  value: string;
};

// A proficiency dot and its label, then the bonus. Tapping the dot cycles the typed
// value (a granted dot shows the higher of the two and names its source); tapping
// the bonus rolls it.
function ProfDotRow({ kind, id, label, rollLabel = label, value, character, data, isReadOnly }: ProfDotRowProps) {
  const palette = usePalette();
  const dot = getProfDotView(character, data, kind, id);
  const path = `${kind === 'save' ? 'saveProf' : 'skillProf'}.${id}`;
  const mark = ['○', '●', '◆'][dot.level] ?? '○';
  const rollKey: SheetRollKey = kind === 'save' ? { kind: 'save', id: id as AbilityId } : { kind: 'skill', id };
  return (
    <View style={styles.dotRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${rollLabel}, ${dot.title}`}
        accessibilityHint={isReadOnly ? undefined : 'Changes proficiency'}
        disabled={isReadOnly}
        onPress={() => setSheetValue(path, getNextProfValue(kind, readSheetPath(character, path)))}
        style={({ pressed }) => [styles.dotPress, pressed && styles.pressed]}
      >
        <Text style={[styles.dot, { color: dot.isGranted ? palette.accent : palette.text }]}>{mark}</Text>
        <Text style={[styles.dotLabel, { color: dot.level ? palette.text : palette.textDim }]} numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
      <RollTarget rollKey={rollKey} character={character} data={data} label={`${rollLabel} ${value}`}>
        <Text style={[styles.dotValue, { color: palette.text, borderColor: palette.border }]}>{value}</Text>
      </RollTarget>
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
    <SheetSection title="Proficiencies" collapseKey="sheet:proficiencies">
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
      <TileGrid columnChoices={[3, 1]} minTileWidth={200}>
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
              style={styles.profText}
            />
          );
        })}
      </TileGrid>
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
      collapseKey={`sheet:${path}`}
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
  facts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 8 },
  fact: { flexGrow: 1, flexBasis: 96, gap: 1 },
  factLabel: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  factValue: { fontSize: 15, fontWeight: '600' },
  xp: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  xpText: { fontSize: 12, fontWeight: '700' },
  track: { flex: 1, height: 8, borderRadius: 4, borderWidth: 1, overflow: 'hidden' },
  hpTrack: { flexDirection: 'row', height: 10, borderRadius: 5, borderWidth: 1, overflow: 'hidden' },
  barFill: { height: '100%' },
  gridTile: { minWidth: 0, flexGrow: 1, justifyContent: 'center' },
  fillTile: { flexGrow: 1 },
  inspiration: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3 },
  inspirationText: { fontSize: 12, fontWeight: '700' },
  deathSaves: { borderTopWidth: 1, paddingTop: 8, gap: 6 },
  pipGroups: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 20, rowGap: 6 },
  pipRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pipLabel: { fontSize: 13, minWidth: 68 },
  pip: { width: 20, height: 20, borderRadius: 10, borderWidth: 2 },
  abilityCard: { flexGrow: 1, borderWidth: 1, borderRadius: 6, padding: 8, gap: 4 },
  abilityHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  abilityName: { flex: 1, fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
  scoreInput: { minWidth: 0, width: 44, fontSize: 15, paddingVertical: 2 },
  abilityDetail: { fontSize: 11, fontWeight: '600', textAlign: 'right' },
  abilityBody: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  abilityMod: { fontSize: 26, fontWeight: '800', minWidth: 40 },
  abilitySave: { flex: 1 },
  abilitySkills: { borderTopWidth: 1, paddingTop: 4 },
  dotRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dotPress: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 3 },
  dot: { fontSize: 14, width: 16, textAlign: 'center' },
  dotLabel: { fontSize: 13, flex: 1 },
  dotValue: {
    fontSize: 13,
    fontWeight: '700',
    minWidth: 36,
    textAlign: 'center',
    borderWidth: 1,
    borderRadius: 4,
    paddingVertical: 2,
  },
  subhead: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  profText: { minHeight: 48 },
  writing: { minHeight: 140 },
  pressed: { opacity: 0.7 },
});
