import type { GedeeldeCodedienst } from '../../../shared/importDienstconflict';
import { type RuilNietToepasbaar, beschrijfRuilNietToepasbaar } from '../../../shared/ruilNietToepasbaar';
import { formatDatumDMJ } from '../../lib/format';
import { notify } from '../../lib/ui';

/** De meldingen na een gelukte import, in vaste volgorde: wat erin zit, en dan wat de planning nog moet nakijken. */
export function meldImport(data: any) {
  const syncNotes: string[] = [];
  if (Array.isArray(data.unknownCodes) && data.unknownCodes.length > 0) {
    syncNotes.push(`${data.unknownCodes.length} onbekende code${data.unknownCodes.length === 1 ? '' : 's'}`);
  }
  if (Array.isArray(data.unmatchedDrivers) && data.unmatchedDrivers.length > 0) {
    syncNotes.push(`${data.unmatchedDrivers.length} niet-gematchte chauffeur${data.unmatchedDrivers.length === 1 ? '' : 's'}`);
  }

  const periode = data.startDate && data.endDate
    ? ` (${formatDatumDMJ(data.startDate)} t/m ${formatDatumDMJ(data.endDate)} vervangen)`
    : '';
  notify(
    `Matrixplanning geïmporteerd: ${data.importedDays || 0} dagen${periode}, ${data.generatedShifts || 0} roosterregels opgebouwd${syncNotes.length ? `, ${syncNotes.join(', ')}` : ''}.`,
    data.controleMelding || data.ruilenNietToepasbaar?.length || data.verlofBijCodediensten?.length || data.gedeeldeCodediensten?.length ? 'info' : 'success'
  );
  if (data.controleMelding) notify(data.controleMelding, 'info');
  if (data.gedeeldeCodediensten?.length) {
    const [eerste, ...rest]: GedeeldeCodedienst[] = data.gedeeldeCodediensten;
    notify(`Controleer na de ruil wie ${eerste.dienst} uitvoert op ${formatDatumDMJ(eerste.date)}. In Excel bij ${eerste.kolommen.join(', ')}.${rest.length ? ` Nog ${rest.length} te controleren.` : ''}`, 'info');
  }
  if (data.verlofBijCodediensten?.length) {
    const eerste = data.verlofBijCodediensten[0];
    const meer = data.verlofBijCodediensten.length - 1;
    notify(`Gepland verlof bij ${eerste.driverName} op ${formatDatumDMJ(eerste.date)} voor ${eerste.serviceNumber}.${meer ? ` Nog ${meer} te controleren.` : ''} Controleer de verdeling.`, 'info');
  }
  // De gemiste ruilen nog eens bij naam na het importeren: het voorbeeld
  // toonde ze al, het log draagt ze ook, maar wie doorklikte ziet zo
  // meteen wie vandaag een dienst van de verkeerde persoon heeft (06-11).
  const gemist: RuilNietToepasbaar[] = Array.isArray(data.ruilenNietToepasbaar) ? data.ruilenNietToepasbaar : [];
  if (gemist.length > 0) {
    notify(
      `Let op: ${gemist.length === 1 ? 'een doorgevoerde ruil past' : `${gemist.length} doorgevoerde ruilen passen`} niet in deze Excel. ${gemist.slice(0, 3).map((r) => beschrijfRuilNietToepasbaar(r, formatDatumDMJ)).join('; ')}${gemist.length > 3 ? `; en nog ${gemist.length - 3}` : ''}.`,
      'info',
      { opties: { duurMs: 20_000 } },
    );
  }
}
