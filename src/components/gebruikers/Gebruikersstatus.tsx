import { CalendarOff } from 'lucide-react';
import { ACCOUNT_STATUS } from '../../../shared/status';
import { hoofdletter } from '../../lib/format';
import { cn } from '../../lib/ui';
import { Badge, TOON_NAAR_BADGE } from '../primitives';
import { Skeleton } from '../Skeleton';

type Laadstaat = 'laden' | 'geladen' | 'mislukt';

/** Accountstatus uit ACCOUNT_STATUS: kaal in de tabelcel, stil op de kaart. */
export function AccountBadge({ actief, kaal = false }: { actief: boolean; kaal?: boolean }) {
  const s = ACCOUNT_STATUS[actief ? 'actief' : 'gepauzeerd'];
  return <Badge tone={TOON_NAAR_BADGE[s.toon]} kaal={kaal} stil={!kaal}>{s.label}</Badge>;
}

/** Meldingen aan/uit per rij: tabel kaal ("Aan"), kaart stil ("Meldingen aan"). */
export function MeldingenBadge({ pushStaat, aan, kaart }: { pushStaat: Laadstaat; aan: boolean; kaart: boolean }) {
  const tekst = (t: string) => (kaart ? `Meldingen ${t}` : hoofdletter(t));
  if (pushStaat === 'laden') return <Skeleton className={cn('h-4', kaart ? 'w-24' : 'w-8')} rounded="full" />;
  if (pushStaat === 'mislukt') return <Badge tone="slate" kaal={!kaart} stil={kaart}>{tekst('onbekend')}</Badge>;
  return <Badge tone={aan ? 'emerald' : 'slate'} kaal={!kaart} stil={kaart}>{tekst(aan ? 'aan' : 'uit')}</Badge>;
}

/** Aantal toestellen van een gebruiker, of een plaatshouder zolang de lijst er niet is. */
export function ToestellenTelling({ toestellenStaat, aantal }: { toestellenStaat: Laadstaat; aantal: number }) {
  return toestellenStaat === 'geladen'
    ? aantal
    : toestellenStaat === 'laden' ? <Skeleton className="inline-block h-4 w-6 align-middle" /> : 'onbekend';
}

export function Gebruikerstellers({
  pushStaat, pushMetAan, pushTotaal, nooitIngelogd, chauffeursOoitIn, aantalChauffeurs, aantalNietInPlanning,
}: {
  pushStaat: Laadstaat;
  pushMetAan: number;
  pushTotaal: number;
  nooitIngelogd: number;
  chauffeursOoitIn: number;
  aantalChauffeurs: number;
  aantalNietInPlanning: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* Uitrol-teller: hoeveel actieve medewerkers kunnen de
          meldingen die de app verstuurt écht ontvangen? */}
      {pushStaat === 'geladen' ? (
        <Badge tone={pushMetAan > 0 ? 'emerald' : 'slate'} stil className="tabular-nums">
          {pushMetAan} van {pushTotaal} met meldingen
        </Badge>
      ) : pushStaat === 'laden' ? (
        <Skeleton className="h-6 w-44" rounded="full" />
      ) : (
        <Badge tone="slate" stil>Meldingen niet geladen</Badge>
      )}
      {/* Adoptie: hoeveel chauffeurs logden ooit in? Rood zolang er
          nog een groep is die je persoonlijk moet meekrijgen;
          daarna een stille chip. */}
      <Badge tone={nooitIngelogd > 0 ? 'red' : 'emerald'} stil={nooitIngelogd === 0} className="tabular-nums">
        {chauffeursOoitIn} van {aantalChauffeurs} chauffeurs ooit ingelogd
      </Badge>
      {/* Accounts zonder één cel in de geïmporteerde planning:
          nieuwe collega, vertrokken, of weggevallen Excel-kolom. */}
      {aantalNietInPlanning > 0 && (
        <Badge tone="amber" icon={<CalendarOff size={12} />}>
          {aantalNietInPlanning} niet in de planning
        </Badge>
      )}
    </div>
  );
}
