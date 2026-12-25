import { AlertTriangle } from 'lucide-react';
import { beschrijfRuilNietToepasbaar } from '../../../shared/ruilNietToepasbaar';
import { formatDatumDMJ, formatPeriodeDMJ } from '../../lib/format';
import { Card } from '../Card';
import { ImportChauffeursVeranderd } from '../ImportChauffeursVeranderd';
import { GedeeldeCodediensten } from '../ImportDienstconflicten';
import { ImportVerlofBijCodediensten } from '../ImportVerlofBijCodediensten';
import { VerwachtingAfwijkingLijst, ZiekteReeksRij, ziekteReeksSleutel } from '../planningSignalen';
import { MicroLabel } from '../primitives';
import { InklapSectie } from './InklapSectie';
import type { OpenImportVoorbeeld } from './matrixVoorbeeld';

/** Wat er aan dit bestand na te kijken valt, elk in een eigen vak en alleen als er iets is. */
export function ImportWaarschuwingen({ matrixPreview, ziekteRegBusy, ziekteGeregistreerd, registreerZiekte }: OpenImportVoorbeeld) {
  return (
    <>
      {matrixPreview.gedeeldeCodediensten.length > 0 && (
        <InklapSectie title="Dezelfde code bij een ruil" aantal={matrixPreview.gedeeldeCodediensten.length} tone="amber" defaultOpen>
          <GedeeldeCodediensten diensten={matrixPreview.gedeeldeCodediensten} />
        </InklapSectie>
      )}

      {matrixPreview.verlofBijCodediensten.length > 0 && (
        <InklapSectie title="Gepland verlof bij een codedienst" aantal={matrixPreview.verlofBijCodediensten.length} tone="amber" defaultOpen>
          <ImportVerlofBijCodediensten diensten={matrixPreview.verlofBijCodediensten} />
        </InklapSectie>
      )}

      {matrixPreview.verlofConflicts.length > 0 && (
        <Card tone="danger" padding="sm">
          <div className="flex items-start gap-3">
            <div className="rounded-2xl bg-red-100 p-2 text-red-700"><AlertTriangle size={18} /></div>
            <div className="flex-1">
              <MicroLabel className="text-red-700">Conflict met goedgekeurd verlof</MicroLabel>
              <p className="mt-1 text-sm font-medium text-red-900">
                De Excel zet {matrixPreview.verlofConflicts.length} dienst{matrixPreview.verlofConflicts.length === 1 ? '' : 'en'} op een chauffeur die voor die dag al goedgekeurd verlof heeft.
              </p>
              <ul className="mt-3 space-y-1 text-xs text-red-900">
                {matrixPreview.verlofConflicts.slice(0, 8).map((c, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" />
                    <span>
                      <span className="font-semibold">{c.driverName}</span>
                      {', '}
                      {formatDatumDMJ(c.date)}, dienst {c.serviceNumber}
                      <span className="text-red-700"> · verlof {formatPeriodeDMJ(c.leaveStart, c.leaveEnd)}</span>
                    </span>
                  </li>
                ))}
                {matrixPreview.verlofConflicts.length > 8 && (
                  <li className="italic text-red-700">… en nog {matrixPreview.verlofConflicts.length - 8} meer.</li>
                )}
              </ul>
            </div>
          </div>
        </Card>
      )}

      {/* Doorgevoerde ruilen die deze Excel tegenspreekt (06-11): de
          dienst staat bij de gever noch de ontvanger. De import gaat
          door (waarschuwing, geen blokkade), maar zonder dit vak
          verdween zo'n wissel stil in "(n niet toepasbaar)" en bleef
          de ruil "Goedgekeurd" terwijl een derde de dienst reed. */}
      {matrixPreview.ruilenNietToepasbaar.length > 0 && (
        <InklapSectie title="Doorgevoerde ruilen die niet in deze Excel passen" aantal={matrixPreview.ruilenNietToepasbaar.length} tone="amber" defaultOpen>
          <p className="text-xs font-medium text-amber-900/80">
            Goedgekeurd en doorgevoerd in het portaal, maar met dit bestand komt de dienst bij iemand anders te staan. Importeer je toch, dan rijdt die andere chauffeur de dienst en blijft de ruil als goedgekeurd staan. Zet de dienst in de Excel bij wie hem volgens de ruil rijdt, of controleer eerst wie hem moet rijden. Alleen vandaag en later staan hier.
          </p>
          <ul className="mt-3 space-y-1.5 text-xs text-amber-900">
            {matrixPreview.ruilenNietToepasbaar.map((r) => (
              <li key={`${r.id}-${r.been}`} className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                <span>
                  {beschrijfRuilNietToepasbaar(r, formatDatumDMJ)}
                  {r.handmatig && <span className="text-amber-700"> · ingevoerd door de planner</span>}
                </span>
              </li>
            ))}
          </ul>
        </InklapSectie>
      )}

      {/* Kolommen die de import bewust niet leest (ná "aantal"):
          een chauffeur die daar per ongeluk staat, verdween tot nu
          geruisloos uit het portaal. */}
      {matrixPreview.parserWaarschuwingen.length > 0 && (
        <InklapSectie title="Kolommen buiten de import" aantal={matrixPreview.parserWaarschuwingen.length} tone="amber" defaultOpen>
          <ul className="space-y-1.5 text-xs font-medium text-amber-900">
            {matrixPreview.parserWaarschuwingen.map((w, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                <span>{w}</span>
              </li>
            ))}
          </ul>
        </InklapSectie>
      )}

      {/* Chauffeurs vergeleken met de planning vóór deze periode:
          een weggevallen Excel-kolom (of een nieuwe collega) valt zo
          op vóór je vervangt, niet weken later op de dekking. */}
      {(matrixPreview.chauffeursVerdwenen.length > 0 || matrixPreview.chauffeursNieuw.length > 0) && (
        <InklapSectie
          title="Chauffeurs veranderd t.o.v. de vorige planning"
          aantal={matrixPreview.chauffeursVerdwenen.length + matrixPreview.chauffeursNieuw.length}
          tone="amber"
          defaultOpen
        >
          <ImportChauffeursVeranderd verdwenen={matrixPreview.chauffeursVerdwenen} nieuw={matrixPreview.chauffeursNieuw} />
        </InklapSectie>
      )}

      {/* "ziek" in de Excel zonder ziekteperiode in het portaal: het
          Ziekte-blad, de digest en de advisor kennen die afwezigheid
          dan niet. Registreren kan meteen hiervandaan. */}
      {matrixPreview.ziekTeRegistreren.length > 0 && (
        <InklapSectie title="Ziekte nog niet geregistreerd" aantal={matrixPreview.ziekTeRegistreren.length} tone="amber" defaultOpen>
          <p className="text-xs font-medium text-amber-900/80">
            Deze chauffeurs staan in de Excel als "ziek", maar hebben geen ziekteperiode in het portaal, het Ziekte-blad en de meldingen kennen hen dan niet. Registreren kan meteen:
          </p>
          {/* Zelfde rij-component als het Ziekte-blad: één presentatie
              (datumvorm, knoptekst, chips) op beide plekken. */}
          <ul className="mt-3 space-y-2">
            {matrixPreview.ziekTeRegistreren.map((r) => {
              const sleutel = ziekteReeksSleutel(r);
              return (
                <ZiekteReeksRij
                  key={sleutel}
                  reeks={r}
                  bezig={ziekteRegBusy === sleutel}
                  klaar={ziekteGeregistreerd.has(sleutel)}
                  disabled={!!ziekteRegBusy}
                  onRegistreer={registreerZiekte}
                />
              );
            })}
          </ul>
        </InklapSectie>
      )}

      {/* Dag-type-lijsten die niet sporen met wat dit bestand rijdt:
          een dienstregelingswissel valt zo al hier op, niet pas als
          fantoomgaten op de dekking (20-08). */}
      {matrixPreview.verwachtingsCheck.length > 0 && (
        <InklapSectie title="Dekking-verwachtingen wijken af" aantal={matrixPreview.verwachtingsCheck.length} tone="amber" defaultOpen>
          <p className="text-xs font-medium text-amber-900/80">
            Vergelijking van de dag-type-lijsten (Openstaande diensten → Instellen) met wat dit bestand echt rijdt:
          </p>
          <VerwachtingAfwijkingLijst afwijkingen={matrixPreview.verwachtingsCheck} />
        </InklapSectie>
      )}

      {/* Informatief, blokkeert niet: ziekte is onvoorzien — de Excel
          wordt vooraf gemaakt. Na de import staan deze diensten als
          "nog te herverdelen" op dashboard en maandplanning. */}
      {matrixPreview.ziekteDiensten.length > 0 && (
        <InklapSectie title="Ziek gemelde chauffeurs in deze Excel" aantal={matrixPreview.ziekteDiensten.length} tone="amber">
          <p className="text-sm font-medium text-amber-900">
            {matrixPreview.ziekteDiensten.length} dienst{matrixPreview.ziekteDiensten.length === 1 ? ' staat' : 'en staan'} op een chauffeur die ziek gemeld is.
            Ziekte op zich houdt de import niet tegen. Na een geslaagde import staan deze diensten als "nog te herverdelen" op het dashboard en in de maandplanning.
          </p>
          <ul className="mt-3 space-y-1 text-xs text-amber-900">
            {matrixPreview.ziekteDiensten.slice(0, 6).map((c, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                <span>
                  <span className="font-semibold">{c.driverName}</span>
                  {', '}
                  {formatDatumDMJ(c.date)}, dienst {c.serviceNumber}
                  <span className="opacity-75"> · ziek {formatPeriodeDMJ(c.leaveStart, c.leaveEnd)}</span>
                </span>
              </li>
            ))}
            {matrixPreview.ziekteDiensten.length > 6 && (
              <li className="italic opacity-75">… en nog {matrixPreview.ziekteDiensten.length - 6} meer.</li>
            )}
          </ul>
        </InklapSectie>
      )}
    </>
  );
}
