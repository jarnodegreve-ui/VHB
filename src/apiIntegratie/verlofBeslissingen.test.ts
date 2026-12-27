// @vitest-environment node
import { api, KLOK_ISO, mem } from './harnas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mail = async () => (await import('../../api/_lib/email.js')).sendLeaveDecisionEmail;
const verlof = 'Betaald verlof (01/07/2026 t/m 03/07/2026)';
const adres = 'aanvrager@example.invalid';

beforeEach(async () => {
  vi.mocked(await mail()).mockClear();
  Object.assign(mem.users.find(u => u.id === '3'), { name: 'Chauffeur Proef', email: adres });
  mem.users.find(u => u.id === '2').name = 'Planner Proef';
  mem.leave = mem.leave.filter(r => r.id === 'l-a1');
});

async function geenBericht() {
  expect(await mail()).not.toHaveBeenCalled();
  expect(mem.pushesSent).toEqual([]);
  expect(mem.meldingen).toEqual([]);
}

async function verwachtBeslissing(status: string, action: string, reden?: string) {
  expect(mem.leave[0]).toMatchObject({
    status, createdAt: '2026-06-01T08:00:00Z', decidedAt: KLOK_ISO,
  });
  expect(mem.leave[0].beslisReden).toBe(reden);
  const slot = reden ? ' Reden: ' + reden : '';
  const tekst = verlof + ', beslist door Planner Proef.' + slot;
  expect(mem.activity).toMatchObject([{
    domain: 'leave', entityId: 'l-a1', action, message: 'Chauffeur Proef, ' + verlof + '.' + slot,
  }]);
  expect(mem.pushesSent).toEqual([{
    userIds: ['3'], payload: { title: action, soort: 'verlof', body: tekst, url: '/verlof/l-a1' },
  }]);
  expect(mem.meldingen).toMatchObject([{ userId: '3', soort: 'verlof', titel: action, tekst }]);
  expect(vi.mocked(await mail()).mock.calls).toEqual([[{
    to: adres, recipientName: 'Chauffeur Proef', decidedByName: 'Planner Proef',
    typeLabel: 'Betaald verlof', startDate: '2026-07-01', endDate: '2026-07-03',
    action: status, reden,
  }]]);
}

// Beide ingangen krijgen dezelfde aanvraag en dezelfde verwachtingen.
describe.each(['PATCH', 'POST'])('Beslissing via %s', ingang => {
  const beslis = (status: string, reden?: string) => {
    const rij = mem.leave[0];
    const token = 'tok-planner';
    return ingang === 'PATCH'
      ? api('PATCH', '/api/leave/l-a1', { token, body: { status, ifStatus: rij.status, reden } })
      // Bij de lijst geeft het beheerscherm het beslismoment mee. Bij PATCH zet de server het.
      : api('POST', '/api/leave', { token, body: [{ ...rij, status, decidedAt: KLOK_ISO, beslisReden: reden }] });
  };

  it.each([
    { naam: 'goedkeuring', status: 'approved', actie: 'Verlof goedgekeurd' },
    { naam: 'goedkeuring negeert een meegestuurde reden', status: 'approved', actie: 'Verlof goedgekeurd', invoer: 'Oude reden' },
    { naam: 'annulering', status: 'cancelled', actie: 'Verlof geannuleerd' },
    { naam: 'weigering zonder reden', status: 'rejected', actie: 'Verlof afgewezen' },
    { naam: 'alleen spaties', status: 'rejected', actie: 'Verlof afgewezen', invoer: '   ' },
    { naam: 'reden op de grens', status: 'rejected', actie: 'Verlof afgewezen',
      invoer: '  ' + 'x'.repeat(500) + '  ', reden: 'x'.repeat(500) },
  ])('$naam in de aanvraag, het logboek, de melding en de mail', async ({ status, actie, invoer, reden }) => {
    if (status === 'cancelled') mem.leave[0].status = 'approved';
    const res = await beslis(status, invoer);
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    await verwachtBeslissing(status, actie, reden);
  });

  it('wie het eigen verlof beslist, krijgt geen bericht', async () => {
    mem.leave[0].userId = '2';
    expect((await beslis('approved')).status).toBe(200);
    expect(mem.leave[0].status).toBe('approved');
    await geenBericht();
  });

  it('zonder mailadres krijgt de chauffeur wel de melding', async () => {
    mem.users.find(u => u.id === '3').email = '';
    expect((await beslis('approved')).status).toBe(200);
    expect(await mail()).not.toHaveBeenCalled();
    expect(mem.pushesSent).toMatchObject([{ userIds: ['3'], payload: { title: 'Verlof goedgekeurd' } }]);
    expect(mem.meldingen).toMatchObject([{ userId: '3', titel: 'Verlof goedgekeurd' }]);
  });

  it.each([['cancelled', 'approved'], ['rejected', 'cancelled']])(
    'van %s naar %s mag niet, ook met de actuele status', async (van, naar) => {
      mem.leave[0].status = van;
      const voor = structuredClone(mem.leave);
      const res = await beslis(naar);
      expect(res.status).toBe(409);
      expect(res.json).toEqual({ error: 'Deze verlofaanvraag is al afgehandeld en kan niet meer van status veranderen.' });
      expect(mem.leave).toEqual(voor);
      expect(mem.activity).toEqual([]);
      await geenBericht();
    },
  );

  it('een ingetrokken ziekmelding komt alleen in het logboek', async () => {
    Object.assign(mem.leave[0], { type: 'ziekte', status: 'approved' });
    expect((await beslis('cancelled')).status).toBe(200);
    expect(mem.activity).toMatchObject([{
      entityId: 'l-a1', action: 'Ziekmelding ingetrokken',
      message: 'Chauffeur Proef, ziek (01/07/2026 t/m 03/07/2026), ingetrokken door Planner Proef.',
    }]);
    await geenBericht();
  });

  if (ingang === 'POST') {
    it('de lijst verwerkt de weigering maar laat een reden van 501 tekens overal weg', async () => {
      expect((await beslis('rejected', 'x'.repeat(501))).status).toBe(200);
      await verwachtBeslissing('rejected', 'Verlof afgewezen');
    });
  } else {
    it('een onbekende beslissing laat de aanvraag ongemoeid', async () => {
      const res = await beslis('onbekend');
      expect(res.status).toBe(400);
      expect(res.json.error).toBe('Ongeldige status.');
      expect(mem.leave[0].status).toBe('pending');
      expect(mem.activity).toEqual([]);
      await geenBericht();
    });
  }
});
