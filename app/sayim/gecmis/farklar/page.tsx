import { redirect } from 'next/navigation';
import { canViewDifferences } from '../report-access';
import DifferencesReport from './report';

export default async function DifferencesPage() {
  if (!(await canViewDifferences())) redirect('/sayim/gecmis');
  return <DifferencesReport />;
}
