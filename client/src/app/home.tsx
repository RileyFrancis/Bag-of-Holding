// ─── home.tsx ───
// The roster: every character and campaign bookmark.
import { PlaceholderScreen } from '@/components/placeholder-screen';
import { DEFAULT_GAME_DATA, DEFAULT_ITEM_CATALOGUE } from '@/data/shared-data';

// The home route. Shows the shared data counts to prove data/ loads on every platform.
export default function HomeScreen() {
  const itemCount = DEFAULT_ITEM_CATALOGUE.items.length;
  const { classes, species, feats, spells } = DEFAULT_GAME_DATA;
  const counts = `${itemCount} items, ${spells.length} spells, ${classes.length} classes, ${species.length} species and ${feats.length} feats`;
  return <PlaceholderScreen title="Bag of Holding" detail={`Roster not ported yet. Loaded ${counts} from data/.`} />;
}
