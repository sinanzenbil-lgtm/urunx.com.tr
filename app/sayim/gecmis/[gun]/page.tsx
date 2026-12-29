import { CountReport } from '../count-report';

export default async function GunSayimlariPage({ params }: { params: Promise<{ gun: string }> }) {
  const { gun } = await params;
  return <CountReport key={gun} day={gun} />;
}
