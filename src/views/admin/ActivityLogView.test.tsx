import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ActivityCategory, ActivityLogEntry } from '../../types';
import { ActivityLogView } from './ActivityLogView';

// Test de echte lijst met de zeven dagen die al in het scherm zitten.
// De aanwezigheid en de instellingen van de beheerder blijven ongemoeid.
const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../../lib/api', () => ({ apiFetch }));
vi.mock('../../lib/useOnline', () => ({ useOnline: () => true, isOnlineNu: () => true }));

const naam = 'Ada van de Proefomgeving';
const actie = 'Proefrit aangepast';
const tekst = 'Vertrek aan de proeftuin';
const tijd = (uur: string, dag = '11') => `2026-07-${dag}T${uur}.000Z`;

function regel(id: string, uur: string, extra: Partial<ActivityLogEntry> = {}): ActivityLogEntry {
  return {
    id, createdAt: tijd(uur), actorName: naam, actorRole: 'planner',
    category: 'services', action: actie, details: tekst, ...extra,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-07-11T12:00:00Z'));
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: false,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  }));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen netwerk in deze proef'); }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  const netwerk = globalThis.fetch;
  vi.unstubAllGlobals();
  expect(netwerk).not.toHaveBeenCalled();
  expect(apiFetch).not.toHaveBeenCalled();
});

function dag(naam: 'Vandaag' | 'Gisteren' = 'Vandaag') {
  return screen.getByRole('region', { name: naam });
}

function knoppen(sectie = dag()) {
  return within(sectie).getAllByRole('button');
}

function toon(...entries: ActivityLogEntry[]) {
  render(<ActivityLogView entries={entries} />);
  return knoppen();
}

function klassen(element: Element, ...namen: string[]) {
  expect([...element.classList]).toEqual(expect.arrayContaining(namen));
}

function uren(knop: HTMLElement) {
  return [...knop.querySelectorAll('time')].map(t => [t.dateTime, t.textContent]);
}

function teller(knop: HTMLElement, aantal: number) {
  const badge = within(knop).getByText(aantal + '×');
  klassen(badge, 'bg-surface-soft', 'text-slate-600');
  klassen(badge.firstElementChild!, 'bg-slate-400');
  return badge;
}

function uitklap(knop: HTMLElement, open: boolean) {
  expect(knop.getAttribute('aria-expanded')).toBe(String(open));
  const pijl = knop.lastElementChild!;
  expect(pijl.tagName).toBe('svg');
  expect(pijl.getAttribute('aria-hidden')).toBe('true');
  expect(pijl.getAttribute('width')).toBe('16');
  klassen(pijl, 'lucide-chevron-down', 'justify-self-end', 'transition-transform');
  expect(pijl.classList.contains('rotate-180')).toBe(open);
  expect(knop.nextElementSibling!.getAttribute('aria-hidden')).toBe(open ? null : 'true');
}

describe('Activiteitenlogboek · de regel', () => {
  it('toont één knop met tijd, soort, actie, toelichting, volledige naam en pijl in die volgorde', () => {
    const [knop] = toon(regel('los', '07:03:24'));
    expect(knop.getAttribute('type')).toBe('button');
    expect(knop.children).toHaveLength(5);
    const [wanneer, breed, inhoud, wie] = knop.children;
    expect(uren(knop)).toEqual([[tijd('07:03:24'), '09:03']]);
    expect(wanneer.textContent).toBe('09:03');
    expect(breed.textContent).toBe('Diensten');
    const [kop, samenvatting] = inhoud.children;
    expect([...kop.children].map(c => c.textContent)).toEqual([actie, 'Diensten']);
    expect(samenvatting.textContent).toBe(tekst);
    klassen(samenvatting, 'truncate', 'block');
    expect(within(knop).queryByText(/×/)).toBeNull();
    klassen(wie, 'hidden', 'sm:flex');
    const [avatar, persoon] = wie.children;
    expect(avatar.textContent).toBe('AP');
    expect(avatar.getAttribute('aria-hidden')).toBe('true');
    klassen(avatar, 'h-6', 'w-6');
    expect(persoon.textContent).toBe(naam);
    expect(persoon.getAttribute('title')).toBe(naam);
    klassen(persoon, 'truncate');
    uitklap(knop, false);
    expect(within(dag()).getByText('1 actie')).toBeTruthy();
  });

  // Expliciete verwachtingen, onafhankelijk van de keuzelijst en de code van het scherm.
  const soorten = [
    ['users', 'Gebruikers', 'bg-slate-400'],
    ['planning', 'Planning', 'bg-blue-500'],
    ['planning_codes', 'Planningscodes', 'bg-blue-500'],
    ['services', 'Diensten', 'bg-emerald-500'],
    ['diversions', 'Omleidingen', 'bg-amber-500'],
    ['updates', 'Updates', 'bg-slate-400'],
    ['auth', 'Aanmelden', 'bg-slate-400'],
    ['leave', 'Verlof', 'bg-amber-500'],
    ['swaps', 'Dienstruil', 'bg-blue-500'],
    ['system', 'Systeem', 'bg-red-500'],
  ] as const satisfies readonly [ActivityCategory, string, string][];

  it.each(soorten)('toont %s met dezelfde naam en stip op een breed scherm en een telefoon', (category, label, kleur) => {
    const [knop] = toon(regel('soort', '08:00:00', { category }));
    const badges = within(knop).getAllByText(label);
    expect(badges).toHaveLength(2);
    const [breed, mobiel] = badges;
    expect(knop.children[1]).toBe(breed);
    klassen(breed, 'hidden', 'w-full', 'justify-center', 'sm:inline-flex');
    expect(mobiel.previousElementSibling?.textContent).toBe(actie);
    klassen(mobiel, 'sm:hidden');
    expect(mobiel.classList.contains('hidden')).toBe(false);
    for (const badge of badges) {
      klassen(badge, 'bg-surface-soft', 'text-slate-600');
      klassen(badge.firstElementChild!, kleur);
    }
    const keuze = screen.getByLabelText('Categorie');
    expect(keuze.querySelector(`option[value="${category}"]`)?.textContent).toBe(label + ' (1)');
  });
});

describe('Activiteitenlogboek · bundels', () => {
  it('meet telkens vanaf de vorige actie, ook op precies tien minuten, en toont het oudste uur eerst', () => {
    const rijen = toon(
      regel('midden', '08:10:00', { details: 'B' }),
      regel('oud', '08:00:00', { details: 'C' }),
      regel('nieuw', '08:20:00', { details: 'A' }),
    );
    expect(rijen).toHaveLength(1);
    const [knop] = rijen;
    expect(uren(knop)).toEqual([[tijd('08:00:00'), '10:00'], [tijd('08:20:00'), '10:20']]);
    expect(knop.firstElementChild?.textContent).toBe('10:00–10:20');
    const aantal = teller(knop, 3);
    expect(aantal.previousElementSibling?.textContent).toBe(actie);
    expect(aantal.nextElementSibling?.textContent).toBe('Diensten');
    expect(within(knop).getByText('A en 2 andere')).toBeTruthy();
    expect(within(dag()).getByText('3 acties')).toBeTruthy();
  });

  it.each([
    { teksten: ['Alfa', 'Alfa'], kort: 'Alfa' },
    { teksten: ['Alfa', 'Beta'], kort: 'Alfa en 1 andere' },
    { teksten: ['Alfa', '', 'Beta', 'Alfa', 'Beta'], kort: 'Alfa en 1 andere' },
    { teksten: ['', 'Beta', 'Gamma'], kort: 'Beta en 1 andere' },
    // Bij maar één unieke tekst toont het scherm de tekst van de nieuwste actie,
    // ook wanneer juist die leeg is.
    { teksten: ['', 'Beta'], kort: '' },
  ])('vat $teksten samen zonder dubbele of lege teksten mee te tellen', ({ teksten, kort }) => {
    const [knop] = toon(...teksten.map((details, i) => regel(String(i), '08:0' + (9 - i) + ':00', { details })));
    teller(knop, teksten.length);
    expect(knop.children[2].children[1].textContent).toBe(kort);
  });

  it('begint na tien minuten en één seconde een nieuwe regel en telt ook de acties binnen de bundel', () => {
    const rijen = toon(regel('a', '09:11:01'), regel('b', '09:10:01'), regel('c', '09:00:00'));
    expect(rijen).toHaveLength(2);
    teller(rijen[0], 2);
    expect(uren(rijen[1])).toEqual([[tijd('09:00:00'), '11:00']]);
    expect(within(dag()).getByText('3 acties')).toBeTruthy();
    expect(screen.getByText('3 acties · 2 regels')).toBeTruthy();
  });

  it.each([
    ['persoon', { actorName: 'Bo van de Proefomgeving' }],
    ['soort', { category: 'planning' }],
    ['actie', { action: 'Proefrit toegevoegd' }],
  ] as const)('houdt een andere %s apart, ook als de eerste actie daarna terugkomt', (_, anders) => {
    const rijen = toon(regel('a', '09:02:00'), regel('b', '09:01:00', anders), regel('c', '09:00:00'));
    expect(rijen).toHaveLength(3);
    expect(rijen.map(r => r.querySelector('time')?.textContent)).toEqual(['11:02', '11:01', '11:00']);
  });

  it('scheidt twee acties rond middernacht in Brussel, ook al is het in UTC nog dezelfde dag', () => {
    toon(
      regel('gisteren', '21:59:00', { createdAt: tijd('21:59:00', '10') }),
      regel('vandaag', '22:01:00', { createdAt: tijd('22:01:00', '10') }),
    );
    const gisteren = dag('Gisteren');
    expect(uren(knoppen(gisteren)[0])).toEqual([[tijd('21:59:00', '10'), '23:59']]);
    expect(uren(knoppen()[0])).toEqual([[tijd('22:01:00', '10'), '00:01']]);
    for (const sectie of [dag(), gisteren]) expect(within(sectie).getByText('1 actie')).toBeTruthy();
  });

  it('houdt twee acties rond middernacht UTC op dezelfde Brusselse dag bijeen', () => {
    const rijen = toon(regel('a', '00:01:00'), regel('b', '23:59:00', { createdAt: tijd('23:59:00', '10') }));
    expect(rijen).toHaveLength(1);
    expect(rijen[0].firstElementChild?.textContent).toBe('01:59–02:01');
    teller(rijen[0], 2);
  });
});

describe('Activiteitenlogboek · open en dicht', () => {
  it('laat twee regels open en sluit bij een tweede klik alleen de gekozen regel', () => {
    const [eerste, tweede] = toon(
      regel('a', '08:21:00'), regel('b', '08:20:00', { details: 'Andere plaats' }),
      regel('c', '07:59:00', { details: 'Losse tekst' }),
    );
    const kort = tekst + ' en 1 andere';
    expect(within(eerste).getByText(kort)).toBeTruthy();
    uitklap(eerste, false);
    uitklap(tweede, false);
    fireEvent.click(eerste);
    uitklap(eerste, true);
    uitklap(tweede, false);
    expect(within(eerste).queryByText(kort)).toBeNull();
    expect(eerste.children[2].children).toHaveLength(1);
    teller(eerste, 2);
    fireEvent.click(tweede);
    uitklap(eerste, true);
    uitklap(tweede, true);
    expect(within(tweede).queryByText('Losse tekst')).toBeNull();
    fireEvent.click(eerste);
    uitklap(eerste, false);
    uitklap(tweede, true);
    expect(within(eerste).getByText(kort)).toBeTruthy();
  });

  it('houdt de tekst en de onderste regel bij de juiste actie als twee regels tegelijk openstaan', () => {
    const [dienst, verlof] = toon(
      regel('verlof', '07:41:12', {
        actorName: 'Bo van de Proefomgeving', actorRole: 'admin', category: 'leave',
        action: 'Proefverlof aangepast', details: 'Alleen de namiddag', entityType: 'leave', entityId: 'V-8',
      }),
      regel('dienst', '08:16:54', { entityType: 'service', entityId: 'D-3' }),
    );
    expect(within(dienst).getByText(actie)).toBeTruthy();
    expect(within(verlof).getByText('Proefverlof aangepast')).toBeTruthy();
    fireEvent.click(dienst);
    fireEvent.click(verlof);

    function inhoud(knop: HTMLElement) {
      uitklap(knop, true);
      const detail = knop.nextElementSibling as HTMLElement;
      return within(detail).getAllByRole('paragraph').map(p => p.textContent);
    }

    expect(inhoud(dienst)).toEqual([
      naam + ' · planner', tekst,
      'za 11 jul, 10:16 · ' + naam + ' (planner) · service D-3',
    ]);
    expect(inhoud(verlof)).toEqual([
      'Bo van de Proefomgeving · admin', 'Alleen de namiddag',
      'za 11 jul, 09:41 · Bo van de Proefomgeving (admin) · leave V-8',
    ]);
  });

  it('sluit bij een filter ook de open regel die zichtbaar blijft', () => {
    const rijen = toon(regel('a', '09:01:00'), regel('b', '09:00:00', { category: 'leave' }));
    for (const knop of rijen) {
      fireEvent.click(knop);
      uitklap(knop, true);
    }
    const keuze = screen.getByLabelText('Categorie');
    fireEvent.change(keuze, { target: { value: 'services' } });
    expect(knoppen()).toHaveLength(1);
    uitklap(knoppen()[0], false);
    fireEvent.change(keuze, { target: { value: 'all' } });
    expect(knoppen()).toHaveLength(2);
    for (const knop of knoppen()) uitklap(knop, false);
  });
});

describe('Activiteitenlogboek · uitgeklapte details', () => {
  function openDetail(...entries: ActivityLogEntry[]) {
    const rijen = toon(...entries);
    expect(rijen).toHaveLength(1);
    const [knop] = rijen;
    fireEvent.click(knop);
    uitklap(knop, true);
    return knop.nextElementSibling as HTMLElement;
  }

  function acties(lijst: HTMLElement) {
    return within(lijst).getAllByRole('listitem').map(item => {
      const uur = item.querySelector('time');
      return [uur?.dateTime, uur?.textContent, item.querySelector('span')?.textContent];
    });
  }

  it('toont op een telefoon eerst naam en rol, dan de losse tekst en onderaan de volledige recordgegevens', () => {
    const detail = openDetail(regel('los', '07:03:24', {
      actorName: 'Bo van de Proefomgeving', actorRole: 'chauffeur', entityType: 'service', entityId: 'R-42',
    }));
    const regels = detail.querySelectorAll('p');
    expect([...regels].map(p => p.textContent)).toEqual([
      'Bo van de Proefomgeving · chauffeur',
      tekst,
      'za 11 jul, 09:03 · Bo van de Proefomgeving (chauffeur) · service R-42',
    ]);
    klassen(regels[0], 'sm:hidden');
    expect(regels[0].classList.contains('hidden')).toBe(false);
    expect(uren(regels[2])).toEqual([[tijd('07:03:24'), 'za 11 jul, 09:03']]);
    expect(within(detail).queryByRole('list')).toBeNull();
  });

  it('toont bij één actie zonder tekst "Geen details." en geen lijst of actienaam', () => {
    const detail = openDetail(regel('leeg', '08:10:00', { details: '' }));
    expect(within(detail).getByText('Geen details.')).toBeTruthy();
    expect(within(detail).queryByText(actie)).toBeNull();
    expect(within(detail).queryByRole('list')).toBeNull();
  });

  it('toont vanaf twee acties een lijst met elk eigen uur en bij een lege tekst de actienaam', () => {
    const detail = openDetail(
      regel('oud', '08:01:53', { details: '', actorRole: 'planner', entityType: 'shift', entityId: 'OUD' }),
      regel('nieuw', '08:09:14', { details: 'Nieuwe halte', actorRole: 'admin', entityType: 'service', entityId: 'N-7' }),
    );
    const lijst = within(detail).getByRole('list');
    expect(acties(lijst)).toEqual([
      [tijd('08:09:14'), '10:09', 'Nieuwe halte'],
      [tijd('08:01:53'), '10:01', actie],
    ]);
    expect([...detail.querySelectorAll('p')].map(p => p.textContent)).toEqual([
      naam + ' · admin',
      'za 11 jul, 10:09 · ' + naam + ' (admin) · service N-7',
    ]);
    expect(uren(lijst.nextElementSibling as HTMLElement)).toEqual([[tijd('08:09:14'), 'za 11 jul, 10:09']]);
  });

  it('behoudt herhaalde teksten en de volgorde van de nieuwste naar de oudste actie, ook binnen één minuut', () => {
    const detail = openDetail(
      regel('midden', '08:04:03', { details: 'Andere halte' }),
      regel('oud', '07:55:27'),
      regel('nieuw', '08:04:52'),
    );
    expect(acties(within(detail).getByRole('list'))).toEqual([
      [tijd('08:04:52'), '10:04', tekst],
      [tijd('08:04:03'), '10:04', 'Andere halte'],
      [tijd('07:55:27'), '09:55', tekst],
    ]);
  });

  it.each([
    ['zonder recordgegevens', {}, ''],
    ['met alleen een soort', { entityType: 'shift' }, ' · shift'],
    ['met een leeg nummer', { entityType: 'service', entityId: '' }, ' · service'],
    ['met een nummer zonder soort', { entityType: null, entityId: 'LOS-9' }, ''],
  ] as const)('laat onderaan geen los nummer of scheidingsteken staan %s', (_, record, slot) => {
    const detail = openDetail(regel('actie', '22:05:11', { ...record, createdAt: tijd('22:05:11', '10') }));
    const voet = detail.querySelector<HTMLParagraphElement>('p:last-child')!;
    expect(voet.textContent).toBe('za 11 jul, 00:05 · ' + naam + ' (planner)' + slot);
    expect(uren(voet)).toEqual([[tijd('22:05:11', '10'), 'za 11 jul, 00:05']]);
  });
});
