// ─── home.tsx ───
// The roster: every character and campaign bookmark.
import { PlaceholderScreen } from '@/components/placeholder-screen';
import { DEFAULT_SPELLS } from '@/data/shared-data';

// The home route. Shows the shared spell count to prove data/ loads on every platform.
export default function HomeScreen() {
  return (
    <PlaceholderScreen
      title="Bag of Holding"
      detail={`Roster not ported yet. ${DEFAULT_SPELLS.length} spells loaded from data/spells.json.`}
    />
  );
}
