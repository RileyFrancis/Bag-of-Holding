// ─── campaign-forms.tsx ───
// The campaign dialogs: create one, join by code with a chosen character, rename,
// and the GM's campaign settings. Ported from the root campaigns.js and
// campaign-settings.js.
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { CAMPAIGN_NAME_MAX, normalizeCampaignSettings, type CampaignSettings } from '@/core/campaigns.ts';
import { HOMEBREW_KINDS } from '@/core/constants.ts';
import { getRosterCardSlots } from '@/core/roster.ts';
import { DEFAULT_ITEM_CATALOGUE } from '@/data/shared-data';
import { useAppStore } from '@/state/app-store';
import {
  createCampaign,
  joinCampaign,
  loadCampaignSettings,
  renameCampaign,
  saveCampaignSettings,
} from '@/state/party-session';
import { usePalette } from '@/theme/palette';

import { FormField, FormMessage } from './form-controls';
import { CheckRow, ChoiceChip, ModalCard, SheetNote, SmallButton, Stepper } from './sheet-controls';

// Opens the campaign screen for a code.
function openCampaign(code: string): void {
  router.push({ pathname: '/campaign/[code]', params: { code } });
}

// ─── CREATE AND JOIN ───

// Names a new campaign and takes the GM's chair.
export function CreateCampaignCard({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const create = async () => {
    setIsBusy(true);
    const result = await createCampaign(name);
    setIsBusy(false);
    if (result.error) return setError(result.error);
    onClose();
    if (result.code) openCampaign(result.code);
  };
  return (
    <ModalCard
      isVisible
      title="New campaign"
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Cancel" onPress={onClose} />
          <SmallButton
            label={isBusy ? 'Creating…' : 'Create'}
            isPrimary
            isDisabled={isBusy}
            onPress={() => void create()}
          />
        </>
      }
    >
      <SheetNote text="You run it as Game Master. Your players join with the code it gets." />
      <FormField label="Campaign name" value={name} onChangeText={setName} maxLength={CAMPAIGN_NAME_MAX} autoFocus />
      <FormMessage text={error} kind="error" />
    </ModalCard>
  );
}

type JoinCampaignCardProps = { onClose: () => void; initialCode?: string; onJoined?: (code: string) => void };

// Joins a campaign by code, playing one of your characters, then opens it (or calls `onJoined`).
export function JoinCampaignCard({ onClose, initialCode = '', onJoined = openCampaign }: JoinCampaignCardProps) {
  const state = useAppStore();
  const slots = getRosterCardSlots(state, DEFAULT_ITEM_CATALOGUE.ids);
  const [code, setCode] = useState(initialCode);
  const [characterId, setCharacterId] = useState(() => state.activeCharacterId);
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const join = async () => {
    setIsBusy(true);
    const result = await joinCampaign(code, characterId ?? '');
    setIsBusy(false);
    if (result.error) return setError(result.error);
    onClose();
    onJoined(code.trim().toUpperCase());
  };
  return (
    <ModalCard
      isVisible
      title="Join a campaign"
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Cancel" onPress={onClose} />
          <SmallButton label={isBusy ? 'Joining…' : 'Join'} isPrimary isDisabled={isBusy} onPress={() => void join()} />
        </>
      }
    >
      <FormField
        label="Campaign code"
        value={code}
        onChangeText={text => setCode(text.toUpperCase())}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={6}
        autoFocus
      />
      <SheetNote text={slots.length ? 'Who plays?' : 'Create a character first; you join playing one of them.'} />
      <View style={styles.chips}>
        {slots.map(slot => (
          <ChoiceChip
            key={slot.character.id}
            label={slot.character.name}
            isSelected={slot.character.id === characterId}
            onPress={() => setCharacterId(slot.character.id)}
          />
        ))}
      </View>
      <FormMessage text={error} kind="error" />
    </ModalCard>
  );
}

// Renames a campaign this account runs.
export function RenameCampaignCard({ code, onClose }: { code: string; onClose: () => void }) {
  const current = useAppStore(state => state.campaigns[code]?.name ?? '');
  const [name, setName] = useState(current);
  const [error, setError] = useState('');
  const save = async () => {
    const result = await renameCampaign(code, name);
    if (result.error) return setError(result.error);
    onClose();
  };
  return (
    <ModalCard
      isVisible
      title="Rename campaign"
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Cancel" onPress={onClose} />
          <SmallButton label="Save" isPrimary isDisabled={!name.trim()} onPress={() => void save()} />
        </>
      }
    >
      <FormField label="Campaign name" value={name} onChangeText={setName} maxLength={CAMPAIGN_NAME_MAX} autoFocus />
      <FormMessage text={error} kind="error" />
    </ModalCard>
  );
}

// ─── SETTINGS ───

type Segment<T extends string> = { value: T; label: string };

function SettingRow({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  const palette = usePalette();
  return (
    <View style={styles.settingRow}>
      <Text style={[styles.settingTitle, { color: palette.text }]}>{title}</Text>
      {hint ? <Text style={{ color: palette.textDim, fontSize: 12 }}>{hint}</Text> : null}
      {children}
    </View>
  );
}

function Segments<T extends string>({
  options,
  value,
  onSelect,
}: {
  options: Segment<T>[];
  value: T;
  onSelect: (v: T) => void;
}) {
  return (
    <View style={styles.chips} accessibilityRole="radiogroup">
      {options.map(option => (
        <ChoiceChip
          key={option.value}
          label={option.label}
          isSelected={option.value === value}
          onPress={() => onSelect(option.value)}
        />
      ))}
    </View>
  );
}

function SettingsGroup({ title, children }: { title: string; children: React.ReactNode }) {
  const palette = usePalette();
  return (
    <View style={[styles.group, { borderColor: palette.border }]}>
      <Text style={[styles.groupTitle, { color: palette.accent }]} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

// The GM's rules for a campaign, read fresh from the party and saved as one JSON string.
export function CampaignSettingsCard({ code, onClose }: { code: string; onClose: () => void }) {
  const [settings, setSettings] = useState<CampaignSettings | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let isCurrent = true;
    void loadCampaignSettings(code).then(result => {
      if (!isCurrent) return;
      if (typeof result === 'string') setError(result);
      else setSettings(result);
    });
    return () => {
      isCurrent = false;
    };
  }, [code]);

  const save = async () => {
    if (!settings) return;
    const result = await saveCampaignSettings(code, normalizeCampaignSettings(settings));
    if (result.error) return setError(result.error);
    onClose();
  };

  return (
    <ModalCard
      isVisible
      title="Campaign settings"
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Cancel" onPress={onClose} />
          <SmallButton label="Save" isPrimary isDisabled={!settings} onPress={() => void save()} />
        </>
      }
    >
      <FormMessage text={error} kind="error" />
      {settings ? <SettingsFields settings={settings} onChange={setSettings} /> : <SheetNote text="Loading…" />}
    </ModalCard>
  );
}

function SettingsFields({
  settings,
  onChange,
}: {
  settings: CampaignSettings;
  onChange: (s: CampaignSettings) => void;
}) {
  const { longRest, shortRest, homebrew } = settings;
  const setLong = (patch: Partial<CampaignSettings['longRest']>) =>
    onChange({ ...settings, longRest: { ...longRest, ...patch } });
  const setShort = (patch: Partial<CampaignSettings['shortRest']>) =>
    onChange({ ...settings, shortRest: { ...shortRest, ...patch } });
  const setHomebrew = (patch: Partial<CampaignSettings['homebrew']>) =>
    onChange({ ...settings, homebrew: { ...homebrew, ...patch } });
  return (
    <>
      <SettingsGroup title="Long rests">
        <SettingRow title="Camp supplies" hint="Food the party pools before it can sleep.">
          <Segments
            options={[
              { value: 'on', label: 'Required' },
              { value: 'off', label: 'Off' },
            ]}
            value={longRest.suppliesRequired ? 'on' : 'off'}
            onSelect={v => setLong({ suppliesRequired: v === 'on' })}
          />
        </SettingRow>
        {longRest.suppliesRequired ? (
          <SettingRow title="Supplies per character" hint="For each character who rests.">
            <Stepper
              label="Supplies per character"
              value={longRest.suppliesPerCharacter}
              canDown={longRest.suppliesPerCharacter > 0}
              canUp={longRest.suppliesPerCharacter < 200}
              onStep={d => setLong({ suppliesPerCharacter: clamp(longRest.suppliesPerCharacter + d * 5, 0, 200) })}
            />
          </SettingRow>
        ) : null}
        <SettingRow title="HP restored" hint="Hit Dice, spell slots and the rest always come back.">
          <Segments
            options={[
              { value: 'full', label: 'Full' },
              { value: 'percent', label: 'Percentage' },
            ]}
            value={longRest.hpRestore}
            onSelect={hpRestore => setLong({ hpRestore })}
          />
        </SettingRow>
        {longRest.hpRestore === 'percent' ? (
          <SettingRow title="Share of max HP (%)">
            <Stepper
              label="Percent of max HP"
              value={longRest.hpPercent}
              canDown={longRest.hpPercent > 0}
              canUp={longRest.hpPercent < 100}
              onStep={d => setLong({ hpPercent: clamp(longRest.hpPercent + d * 5, 0, 100) })}
            />
          </SettingRow>
        ) : null}
      </SettingsGroup>

      <SettingsGroup title="Short rests">
        <SettingRow title="Per long rest" hint="Shared by the whole party, refilled by a long rest.">
          <Stepper
            label="Short rests per long rest"
            value={shortRest.perLongRest}
            canDown={shortRest.perLongRest > 0}
            canUp={shortRest.perLongRest < 10}
            onStep={d => setShort({ perLongRest: clamp(shortRest.perLongRest + d, 0, 10) })}
          />
        </SettingRow>
        <SettingRow title="Healing" hint="Pact Magic slots return either way.">
          <Segments
            options={[
              { value: 'hitDice', label: 'Hit Dice' },
              { value: 'percent', label: 'Percentage' },
              { value: 'none', label: 'None' },
            ]}
            value={shortRest.healing}
            onSelect={healing => setShort({ healing })}
          />
        </SettingRow>
        {shortRest.healing === 'percent' ? (
          <SettingRow title="Share of max HP (%)">
            <Stepper
              label="Percent of max HP"
              value={shortRest.healPercent}
              canDown={shortRest.healPercent > 0}
              canUp={shortRest.healPercent < 100}
              onStep={d => setShort({ healPercent: clamp(shortRest.healPercent + d * 5, 0, 100) })}
            />
          </SettingRow>
        ) : null}
      </SettingsGroup>

      <SettingsGroup title="Homebrew">
        <CheckRow
          label="Players’ own homebrew"
          hint={homebrew.allowPlayerHomebrew ? undefined : 'Off: only what you share is usable'}
          isChecked={homebrew.allowPlayerHomebrew}
          onToggle={() => setHomebrew({ allowPlayerHomebrew: !homebrew.allowPlayerHomebrew })}
        />
        <SettingRow title="Allowed at the table" hint="Homebrew of a type left off is ignored, whoever shares it.">
          <View style={styles.chips}>
            {HOMEBREW_KINDS.map(kind => (
              <ChoiceChip
                key={kind.id}
                label={kind.label}
                isSelected={homebrew.kinds[kind.id]}
                onPress={() => setHomebrew({ kinds: { ...homebrew.kinds, [kind.id]: !homebrew.kinds[kind.id] } })}
              />
            ))}
          </View>
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title="Character creation">
        <SettingRow title="Ability scores" hint="Character Setup doesn’t enforce this yet.">
          <Segments
            options={[
              { value: 'pointBuy', label: 'Point buy' },
              { value: 'rolled', label: 'Rolled' },
              { value: 'manual', label: 'Manual' },
            ]}
            value={settings.creation.abilityMethod}
            onSelect={abilityMethod => onChange({ ...settings, creation: { abilityMethod } })}
          />
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title="Progression">
        <SettingRow
          title="Levelling"
          hint={
            settings.progression.mode === 'xp'
              ? 'Players track XP on their sheets.'
              : 'The XP bar is hidden; players level when you say so.'
          }
        >
          <Segments
            options={[
              { value: 'xp', label: 'Experience' },
              { value: 'milestone', label: 'Milestone' },
            ]}
            value={settings.progression.mode}
            onSelect={mode => onChange({ ...settings, progression: { mode } })}
          />
        </SettingRow>
      </SettingsGroup>
    </>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  group: { borderTopWidth: 1, paddingTop: 10, gap: 10 },
  groupTitle: { fontSize: 15, fontWeight: '700' },
  settingRow: { gap: 4 },
  settingTitle: { fontSize: 14, fontWeight: '600' },
});
