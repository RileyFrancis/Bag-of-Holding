// =============================================================================
// CAMPAIGN SETTINGS — the GM's table rules (rests, homebrew, character creation,
// progression), their Firebase node, and the modal that edits them
// =============================================================================
'use strict';

// `parties/<code>/settings = { json }`: one JSON string, because RTDB drops the
// empty objects and `false`-only maps a rule set can contain. Every reader goes
// through `normalizeCampaignSettings()`, so a missing field is its default and a
// campaign made before settings existed plays by those defaults.

const CAMPAIGN_SETTINGS_DEFAULTS = {
  longRest: {
    suppliesRequired: true,
    suppliesPerCharacter: 20, // camp supplies per resting character
    hpRestore: 'full',        // 'full' | 'percent'
    hpPercent: 100,           // % of max HP, when 'percent'
  },
  shortRest: {
    perLongRest: 2,           // short rests the party gets between long rests
    healing: 'hitDice',       // 'hitDice' | 'none' | 'percent'
    healPercent: 25,          // % of max HP, when 'percent'
  },
  homebrew: {
    allowPlayerHomebrew: true,
    kinds: Object.fromEntries(HOMEBREW_KINDS.map(k => [k.id, true])),
  },
  creation: {
    abilityMethod: 'pointBuy', // 'pointBuy' | 'rolled' | 'manual'; not enforced yet
  },
  progression: {
    mode: 'xp',                // 'xp' | 'milestone'
  },
};

const CAMPAIGN_SUPPLIES_MAX = 999; // per character
const SHORT_RESTS_MAX       = 10;  // per long rest

const campaignSettingsModalEl = document.getElementById('campaign-settings-modal');

let campaignSettingsRef = null;
let campaignSettingsDraft = null;   // the modal's working copy
let campaignSettingsCode = null;    // which campaign the modal is editing

// ─── THE MODEL ───

function _pickSetting(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function _clampSetting(value, min, max, fallback) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

// A full, valid settings object from anything (a parsed node, a draft, null).
function normalizeCampaignSettings(raw) {
  const d = CAMPAIGN_SETTINGS_DEFAULTS;
  const r = raw && typeof raw === 'object' ? raw : {};
  const lr = r.longRest ?? {}, sr = r.shortRest ?? {}, hb = r.homebrew ?? {};
  return {
    longRest: {
      suppliesRequired: typeof lr.suppliesRequired === 'boolean' ? lr.suppliesRequired : d.longRest.suppliesRequired,
      suppliesPerCharacter: _clampSetting(lr.suppliesPerCharacter, 0, CAMPAIGN_SUPPLIES_MAX, d.longRest.suppliesPerCharacter),
      hpRestore: _pickSetting(lr.hpRestore, ['full', 'percent'], d.longRest.hpRestore),
      hpPercent: _clampSetting(lr.hpPercent, 0, 100, d.longRest.hpPercent),
    },
    shortRest: {
      perLongRest: _clampSetting(sr.perLongRest, 0, SHORT_RESTS_MAX, d.shortRest.perLongRest),
      healing: _pickSetting(sr.healing, ['hitDice', 'none', 'percent'], d.shortRest.healing),
      healPercent: _clampSetting(sr.healPercent, 0, 100, d.shortRest.healPercent),
    },
    homebrew: {
      allowPlayerHomebrew: typeof hb.allowPlayerHomebrew === 'boolean'
        ? hb.allowPlayerHomebrew : d.homebrew.allowPlayerHomebrew,
      // A kind missing from the map is allowed, so a kind added later starts on.
      kinds: Object.fromEntries(HOMEBREW_KINDS.map(k => [k.id, hb.kinds?.[k.id] !== false])),
    },
    creation: {
      abilityMethod: _pickSetting(r.creation?.abilityMethod, ['pointBuy', 'rolled', 'manual'], d.creation.abilityMethod),
    },
    progression: {
      mode: _pickSetting(r.progression?.mode, ['xp', 'milestone'], d.progression.mode),
    },
  };
}

function _parseCampaignSettingsNode(node) {
  try { return normalizeCampaignSettings(JSON.parse(node?.json ?? '{}')); }
  catch { return normalizeCampaignSettings(null); }
}

// The settings of one campaign as last seen: live when seated there, else the
// copy cached on the bookmark.
function getCampaignSettings(code) {
  if (state.party.active && state.party.code === code && state.party.settings) return state.party.settings;
  return normalizeCampaignSettings(state.campaigns[code]?.settings);
}

// The rules the live character plays by: the table we sit at, else the most
// recently played campaign the active character is seated in, else the defaults.
function getActiveCampaignSettings() {
  if (state.party.active) return state.party.settings ?? normalizeCampaignSettings(null);
  const bookmark = getCampaignList().find(c => c.role === 'player' && c.characterId === state.activeCharacterId);
  return bookmark ? getCampaignSettings(bookmark.code) : normalizeCampaignSettings(null);
}

// Whether a homebrew entry of `kind` may be used under `settings`.
function isHomebrewKindAllowed(settings, kind) {
  return settings.homebrew.kinds[kind] !== false;
}

// ─── THE SUBSCRIPTION ───

// Listens to a campaign's settings, replacing any earlier subscription.
function subscribeToCampaignSettings(code) {
  unsubscribeFromCampaignSettings();
  if (!firebaseDb) return;
  campaignSettingsRef = firebaseDb.ref(`parties/${code}/settings`);
  campaignSettingsRef.on('value', snap => {
    state.party.settings = _parseCampaignSettingsNode(snap.val());
    _onCampaignSettingsChanged(code);
  });
}

// Stops listening; the table's rules leave with the table.
function unsubscribeFromCampaignSettings() {
  if (campaignSettingsRef) { campaignSettingsRef.off(); campaignSettingsRef = null; }
  state.party.settings = null;
}

// Caches the rules on the bookmark (riding the next save, like noteCampaignMeta)
// and redraws everything that reads them.
function _onCampaignSettingsChanged(code) {
  const bookmark = state.campaigns[code];
  if (bookmark && state.party.settings) bookmark.settings = state.party.settings;
  cacheCampaignHomebrew(code);
  invalidateUsableHomebrew();
  refreshHomebrewConsumers();
  renderRestUI();
}

// ─── THE MODAL ───

function _readDraftSetting(path) {
  return path.split('.').reduce((o, k) => o?.[k], campaignSettingsDraft);
}

function _writeDraftSetting(path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const parent = keys.reduce((o, k) => (o[k] ??= {}), campaignSettingsDraft);
  parent[last] = value;
}

// Opens the settings for a campaign this account runs, read fresh from Firebase.
async function openCampaignSettings(code) {
  if (state.campaigns[code]?.role !== 'gm') return;
  if (!firebaseDb) { alert(getPartyUnavailableMessage()); return; }
  let settings;
  try {
    const snap = await firebaseDb.ref(`parties/${code}/settings`).get();
    settings = _parseCampaignSettingsNode(snap.val());
  } catch (e) {
    alert('Could not load the campaign settings: ' + e.message);
    return;
  }
  campaignSettingsCode = code;
  campaignSettingsDraft = structuredClone(settings);
  document.getElementById('campaign-settings-title').textContent =
    'Settings · ' + getCampaignDisplayName(code);
  _renderCampaignSettingsForm();
  showModal('campaign-settings-modal');
}

// Writes the draft into every control, and shows only the fields its choices use.
function _renderCampaignSettingsForm() {
  campaignSettingsModalEl.querySelectorAll('.segmented[data-setting]').forEach(group => {
    const value = _readDraftSetting(group.dataset.setting);
    group.querySelectorAll('.seg-btn').forEach(btn => {
      const isActive = btn.dataset.value === String(value);
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    });
  });
  campaignSettingsModalEl.querySelectorAll('input[data-setting]').forEach(input => {
    const value = _readDraftSetting(input.dataset.setting);
    if (input.type === 'checkbox') input.checked = !!value;
    else if (input !== document.activeElement) input.value = value;
  });
  // `data-shown-when="path=value"`: a field that only matters for one choice.
  campaignSettingsModalEl.querySelectorAll('[data-shown-when]').forEach(el => {
    const [path, value] = el.dataset.shownWhen.split('=');
    el.classList.toggle('hidden', String(_readDraftSetting(path)) !== value);
  });
}

// One checkbox per homebrew kind, built once at load.
function _buildHomebrewKindChecks() {
  const box = document.getElementById('campaign-settings-hb-kinds');
  box.replaceChildren(...HOMEBREW_KINDS.map(k => {
    const label = document.createElement('label');
    label.className = 'checkbox-label';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.setting = 'homebrew.kinds.' + k.id;
    const text = document.createElement('span');
    text.textContent = k.label;
    label.append(input, text);
    return label;
  }));
}

async function _saveCampaignSettings() {
  const code = campaignSettingsCode;
  if (!code || !campaignSettingsDraft || !firebaseDb) return;
  const settings = normalizeCampaignSettings(campaignSettingsDraft);
  const btn = document.getElementById('campaign-settings-save-btn');
  btn.disabled = true;
  try {
    await firebaseDb.ref(`parties/${code}/settings`).set({ json: JSON.stringify(settings) });
  } catch (e) {
    alert('Could not save the campaign settings: ' + e.message);
    return;
  } finally {
    btn.disabled = false;
  }
  if (state.campaigns[code]) {
    state.campaigns[code].settings = settings;
    scheduleSaveAndSync();
  }
  hideModal('campaign-settings-modal');
}

// ─── WIRING ───

_buildHomebrewKindChecks();

campaignSettingsModalEl.addEventListener('click', e => {
  const btn = e.target.closest('.segmented[data-setting] .seg-btn');
  if (!btn || !campaignSettingsDraft) return;
  const value = btn.dataset.value;
  _writeDraftSetting(btn.closest('.segmented').dataset.setting,
    value === 'true' ? true : value === 'false' ? false : value);
  _renderCampaignSettingsForm();
});

campaignSettingsModalEl.addEventListener('input', e => {
  const input = e.target.closest('input[data-setting]');
  if (!input || !campaignSettingsDraft) return;
  _writeDraftSetting(input.dataset.setting, input.type === 'checkbox' ? input.checked : input.value);
  _renderCampaignSettingsForm();
});

// A number box left empty or out of range snaps to what will be saved.
campaignSettingsModalEl.addEventListener('change', e => {
  const input = e.target.closest('input[type=number][data-setting]');
  if (!input || !campaignSettingsDraft) return;
  campaignSettingsDraft = normalizeCampaignSettings(campaignSettingsDraft);
  input.value = _readDraftSetting(input.dataset.setting);
});

document.getElementById('campaign-settings-save-btn').addEventListener('click', _saveCampaignSettings);
