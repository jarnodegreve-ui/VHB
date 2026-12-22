import { formatDatumDMJ } from '../lib/format';

export type VerlofBijCodedienst = {
  driverId: string;
  driverName: string;
  date: string;
  serviceNumber: string;
};

export function ImportVerlofBijCodediensten({ diensten }: { diensten: VerlofBijCodedienst[] }) {
  return (
    <>
      <p className="text-sm text-amber-900">Dit verlof houdt de import niet tegen. Controleer wie deze opdrachten uitvoert.</p>
      <ul className="mt-2 space-y-1 text-sm text-amber-900">
        {diensten.map(c => (
          <li key={c.driverId + ':' + c.date + ':' + c.serviceNumber}>{c.driverName} · {formatDatumDMJ(c.date)} · {c.serviceNumber}</li>
        ))}
      </ul>
    </>
  );
}
