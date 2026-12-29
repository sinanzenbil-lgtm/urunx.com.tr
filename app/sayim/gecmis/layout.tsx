import { HistoryNavigation } from './history-navigation';
import { canViewDifferences } from './report-access';

export const dynamic = 'force-dynamic';

export default async function HistoryLayout({ children }: { children: React.ReactNode }) {
  return <HistoryNavigation canViewDifferences={await canViewDifferences()}>{children}</HistoryNavigation>;
}
