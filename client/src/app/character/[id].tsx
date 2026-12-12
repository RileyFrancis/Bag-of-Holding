// ─── character/[id].tsx ───
// One character: inventory, sheet, spells.
import { useLocalSearchParams } from 'expo-router';

import { PlaceholderScreen } from '@/components/placeholder-screen';

// The character route, keyed by the roster's charId.
export default function CharacterScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PlaceholderScreen title="Character" detail={`Not ported yet (${id}).`} />;
}
