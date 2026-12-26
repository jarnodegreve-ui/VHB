import { Download } from 'lucide-react';
import type { ActivityLogEntry, User } from '../../types';
import type { WerkVoorkeurenBij } from '../../app/useSessie';
import { isoDate } from '../../lib/datum';
import { vandaagBrussel } from '../../lib/brussel';
import { useLaadfouten } from '../../app/collectieStaat';
import { EmptyState, PageShell, PageHeader } from '../../components/ui';
import { Button } from '../../components/primitives';
import { Card, CardHeader } from '../../components/Card';
import { LegeLijst } from '../../components/illustraties';
import { type AanwezigheidSessie } from '../../lib/aanwezigheid';
import { useAanwezigheid } from '../../components/activiteit/useAanwezigheid';
import { AanwezigheidTegels } from '../../components/activiteit/AanwezigheidTegels';
import { AanwezigheidDagen } from '../../components/activiteit/AanwezigheidDagen';
import { Tijdbalken } from '../../components/activiteit/Tijdbalken';
import { useActiviteitenlogboek } from '../../components/activiteit/useActiviteitenlogboek';
import { Activiteitenlogboek } from '../../components/activiteit/Activiteitenlogboek';

/**
 * Activiteit (herwerking 08-09-2026, vraag Jarno: professioneler en
 * duidelijker). Twee vragen, twee kaarten:
 *
 *  1. Aanwezigheid: wie was wanneer actief. Sinds 18-09 gevoed door
 *     public.user_presence (sessies) in plaats van het auditlogboek, dat per
 *     persoon hoogstens één auth-regel per dag kende en dus alleen "was
 *     aanwezig" kon zeggen. Dagstrip van 14 dagen als keuzeknop, daaronder
 *     per persoon één compacte rij: naam, tijdbalk over de etmaal-as met een
 *     uurraster, en de totale tijd. De exacte periodes en de plaats van
 *     aanmelden klappen pas open na een tik op de rij (Jarno 20-09: de lijst
 *     was te lang op de telefoon). Een sessie van buiten België blijft ook in
 *     de dichte rij zichtbaar als amber stip bij de totale tijd, en met het
 *     filter "Buiten België" aan staan die rijen meteen open. "Recente
 *     aanmeldingen" blijft over de échte logins gaan, een andere vraag met een
 *     andere bron. De vierde tegel is sinds 15-12 "Tijd op portaal" (vraag
 *     Jarno; hij verving de tegel "Buiten België", die hij overbodig vond):
 *     de opgetelde tijd van de gekozen dag, zonder wie de admin niet laat
 *     meetellen.
 *  2. Activiteit: het auditspoor als feed per dag i.p.v. een platte tabel
 *     met volledige tijdstempels. Cron-hartslagen (±1.000 regels per maand)
 *     staan standaard uit, herhaalde acties van dezelfde persoon binnen tien
 *     minuten vouwen samen tot één regel met een teller, en een regel klapt
 *     open voor de volledige details. Filters: periode, categorie, wie.
 */

export function ActivityLogView({ entries, logins = [], aanwezigheid = [], aanwezigheidMigratie = null, locatieMigratie = null, currentUser, werkVoorkeurenBij }: {
  entries: ActivityLogEntry[];
  logins?: ActivityLogEntry[];
  aanwezigheid?: AanwezigheidSessie[];
  aanwezigheidMigratie?: string | null;
  /** Naam van de migratie voor de plaats van aanmelden, zolang die nog moet draaien. */
  locatieMigratie?: string | null;
  /** De admin die kijkt: zijn keuze voor "Tijd op portaal" staat in zijn voorkeuren. */
  currentUser?: User;
  werkVoorkeurenBij?: WerkVoorkeurenBij;
}) {
  const nu = new Date();
  const vandaag = isoDate(nu);
  const logboekVandaag = vandaagBrussel(nu);

  const { tegels, dagen, tijdbalken } = useAanwezigheid(
    vandaag, aanwezigheid, logins, locatieMigratie, currentUser, werkVoorkeurenBij,
  );
  const logboek = useActiviteitenlogboek(entries, vandaag, logboekVandaag);
  const { exportFilteredActivity, filteredEntries } = logboek;
  // Laadfout ≠ leeg (26-12): zonder aanwezigheid geen nullen, zonder aanmeldingen geen "nog geen aanmeldingen".
  const { mist, kaart } = useLaadfouten('aanwezigheid', 'logins');

  return (
    <PageShell breed>
      <PageHeader
        view="activiteit"
        title="Activiteit"
        actions={(
          <Button variant="secondary" icon={<Download size={16} />} onClick={exportFilteredActivity} disabled={filteredEntries.length === 0} title="Gefilterde activiteit als CSV">
            CSV
          </Button>
        )}
      />

      {/* ---- Aanwezigheid ---- */}
      <Card as="section" padding="lg" className="min-w-0 p-4 sm:p-6 md:p-8">
        <CardHeader
          size="lg"
          eyebrow="Aanwezigheid"
          title="Wie was wanneer actief"
          description="Het portaal legt vast wanneer iemand de app op de voorgrond had, in stappen van vijf minuten. Kies een dag om het verloop per persoon te zien."
        />
        {aanwezigheidMigratie ? (
          <div className="mt-5">
            <EmptyState
              illustratie={<LegeLijst />}
              title="Aanwezigheid staat nog uit"
              message={`Draai ${aanwezigheidMigratie} in de SQL Editor. Daarna verschijnt hier per dag wie er wanneer actief was.`}
            />
          </div>
        ) : mist('aanwezigheid') ? <div className="mt-5">{kaart}</div> : (
          <>
            <AanwezigheidTegels {...tegels} />

            {aanwezigheid.length === 0 ? (
              <div className="mt-5">
                <EmptyState
                  illustratie={<LegeLijst />}
                  title="Nog geen aanwezigheid geregistreerd"
                  message="Zodra gebruikers het portaal openen, verschijnt hier per dag wie er wanneer actief was."
                />
              </div>
            ) : (
              <AanwezigheidDagen {...dagen} laadfout={kaart} />
            )}

            {/* ---- Tijdbalken van de gekozen dag ---- */}
            {aanwezigheid.length > 0 && (
              <Tijdbalken {...tijdbalken} />
            )}
          </>
        )}
      </Card>

      {/* ---- Activiteit ---- */}
      <Activiteitenlogboek {...logboek} />

    </PageShell>
  );
}
