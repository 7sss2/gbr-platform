import { Redirect, useLocalSearchParams } from 'expo-router';

/** Certificate QR codes encode {LINK_BASE}/r/{record_id}; open the record card. */
export default function RecordLink() {
  const { recordId } = useLocalSearchParams<{ recordId: string }>();
  return <Redirect href={{ pathname: '/record/[recordId]', params: { recordId } }} />;
}
