// ─── home.tsx ───
// The roster: every character and campaign bookmark.
import { PlaceholderScreen } from '@/components/placeholder-screen';
import { DEFAULT_ITEM_CATALOGUE, DEFAULT_SPELLS } from '@/data/shared-data';

// The home route. Shows the shared data counts to prove data/ loads on every platform.
export default function HomeScreen() {
  const itemCount = DEFAULT_ITEM_CATALOGUE.items.length;
  return (
    <PlaceholderScreen
      title="Bag of Holding"
      detail={`Roster not ported yet. Loaded ${itemCount} items and ${DEFAULT_SPELLS.length} spells from data/.`}
    />
  );
}
