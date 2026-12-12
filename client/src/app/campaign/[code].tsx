// ─── campaign/[code].tsx ───
// One campaign: party, chat, shops, battle map.
import { useLocalSearchParams } from 'expo-router';

import { PlaceholderScreen } from '@/components/placeholder-screen';

// The campaign route, keyed by the party code. Opening it never joins the campaign.
export default function CampaignScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  return <PlaceholderScreen title="Campaign" detail={`Not ported yet (${code}).`} />;
}
