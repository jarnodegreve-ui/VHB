/**
 * Verzonnen antwoord van GET /api/werkprestaties/rapport voor de browserproeven
 * en de schermafbeeldingen: achttien bussen, twee techniekers, twee jaren. Vast
 * per jaar (geen toeval), en op 1 januari staat er altijd al één werk. De vorm
 * is die van shared/werkTelling.ts; de tellingen hier zijn los geschreven.
 */
const BUSSEN = [{ id: 'v26', label: 'Bus 26' }, ...Array.from({ length: 17 }, (_, i) => ({ id: `v9900${10 + i}`, label: `9900${10 + i}` }))];
const TECHNIEKERS = [{ id: '55', label: 'Technieker A' }, { id: '56', label: 'Technieker B' }];
const SOORTEN = ['H', 'H', 'H', 'O', 'H', 'O', 'L', 'H', 'Kb', 'O', 'H', 'A'];
const twee = (n) => String(n).padStart(2, '0');

function werkenVan(jaar, tot) {
  const werken = [{ datum: `${jaar}-01-01`, bus: 0, wie: 0, soort: 'H', uren: 2 }];
  let zaad = jaar * 7919;
  const kies = (n) => { zaad = (zaad * 1103515245 + 12345) % 2147483648; return Math.floor((zaad / 2147483648) * n); };
  for (let maand = 0; maand < 12; maand++) {
    for (let i = 0; i < 70 + kies(45); i++) {
      // Lage nummers komen vaker terug: zo is er een duidelijke koploper.
      const bus = kies(9) === 0 ? -1 : Math.floor((kies(100) * kies(100)) / 10000 * BUSSEN.length);
      werken.push({ datum: `${jaar}-${twee(maand + 1)}-${twee(1 + kies(28))}`, bus, wie: kies(5) < 3 ? 0 : 1, soort: bus < 0 ? ['A', 'L'][kies(2)] : SOORTEN[kies(SOORTEN.length)], uren: (1 + kies(16)) / 4 });
    }
  }
  return tot ? werken.filter((w) => w.datum <= tot) : werken;
}

/** @param {number} jaar @param {string} vandaag ISO-dag */
export function werkStatistiek(jaar, vandaag) {
  const lopend = vandaag.startsWith(`${jaar}-`);
  const totMet = lopend ? vandaag.slice(5) : null;
  const dit = jaar > Number(vandaag.slice(0, 4)) ? [] : werkenVan(jaar, lopend ? vandaag : undefined);
  const tel = (werken) => {
    const rijen = new Map();
    for (const w of werken) {
      const maand = Number(w.datum.slice(5, 7)) - 1;
      const binnen = totMet === null || w.datum.slice(5) <= totMet ? 1 : 0;
      const sleutel = [maand, w.bus, w.wie, w.soort, binnen].join();
      const rij = rijen.get(sleutel) ?? [maand, w.bus, w.wie, w.soort, 0, 0, 0, binnen];
      rij[4] = Math.max(rij[4], Number(w.datum.slice(8)));
      rij[5] += w.uren;
      rij[6] += 1;
      rijen.set(sleutel, rij);
    }
    return [...rijen.values()];
  };
  const kruis = (naamVan) => {
    const uit = new Map();
    for (const w of dit) {
      const label = naamVan(w);
      const rij = uit.get(label) ?? { label, uren: 0, aantal: 0, perKwartaal: [0, 0, 0, 0] };
      rij.uren += w.uren;
      rij.aantal += 1;
      rij.perKwartaal[Math.floor((Number(w.datum.slice(5, 7)) - 1) / 3)] += w.uren;
      uit.set(label, rij);
    }
    return [...uit.values()].sort((a, b) => b.uren - a.uren);
  };
  return {
    jaar,
    totaalUren: dit.reduce((s, w) => s + w.uren, 0),
    aantal: dit.length,
    perBus: kruis((w) => BUSSEN[w.bus]?.label ?? 'Garage / algemeen'),
    perMecanicien: kruis((w) => TECHNIEKERS[w.wie].label),
    perWerkcode: kruis((w) => w.soort).map(({ label, uren, aantal }) => ({ werkcode: label, uren, aantal })),
    telling: { vandaag, totMet, bussen: BUSSEN, techniekers: TECHNIEKERS, dit: tel(dit), vorig: tel(werkenVan(jaar - 1)) },
  };
}
