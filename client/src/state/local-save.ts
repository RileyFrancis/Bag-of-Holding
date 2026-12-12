// ─── local-save.ts ───
// The account save on this device, under the root app's localStorage key. On web
// AsyncStorage is localStorage itself; on iOS and Android it is the native store.
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { SavePayload } from '@/core/save-payload.ts';

const SAVE_KEY = 'dnd_inventory_v1'; // the root persistence.js key

// Whether this device holds a save, and its payload (null when there is none or it won't parse).
export async function readLocalSave(): Promise<{ exists: boolean; payload: unknown }> {
  const raw = await AsyncStorage.getItem(SAVE_KEY);
  if (raw === null) return { exists: false, payload: null };
  try {
    return { exists: true, payload: JSON.parse(raw) };
  } catch {
    // A corrupt save is ignored and the app starts fresh, as in the root app.
    return { exists: true, payload: null };
  }
}

// Writes the account save to this device.
export async function writeLocalSave(payload: SavePayload): Promise<void> {
  await AsyncStorage.setItem(SAVE_KEY, JSON.stringify(payload));
}
