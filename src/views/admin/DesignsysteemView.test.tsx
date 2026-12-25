import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { notify } from '../../lib/ui';
import { DesignsysteemView } from './DesignsysteemView';

vi.mock('../../lib/ui', async origineel => ({ ...await origineel<typeof import('../../lib/ui')>(), notify: vi.fn() }));

beforeEach(() => {
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen gegevens ophalen in de voorbeelden'); }));
  render(<DesignsysteemView />);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const vak = (id: string) => within(document.getElementById(id)!);

it('behoudt alle voorbeelden in volgorde, met hun kop en bestaande inhoudslinks', () => {
  const ids = [...document.querySelectorAll('section[id]')].map(s => s.id);
  expect(ids).toEqual([
    'merk', 'kleur', 'typografie', 'maat', 'knoppen', 'labels', 'kaarten', 'zijvak', 'personen', 'formulier',
    'rapportfilters', 'lijstrij', 'tabel', 'feedback', 'overlays', 'tabs', 'meldingsvlak', 'cijfers', 'lagen', 'illustraties',
  ]);
  for (const id of ids) expect(document.getElementById(id + '-titel')?.textContent).toBeTruthy();
  const links = document.querySelectorAll('nav[aria-label="Inhoud"] a');
  expect(links).toHaveLength(18);
  for (const link of links) expect(ids).toContain(link.getAttribute('href')?.slice(1));
  expect(fetch).not.toHaveBeenCalled();
});

it('deelt de schakelaar met het formulier en het filter met de tabel', () => {
  const knoppen = vak('knoppen');
  const keuze = vak('formulier').getByLabelText<HTMLInputElement>('Ik ga akkoord');
  const schakelaar = knoppen.getByLabelText('Meldingen');
  expect(keuze.checked).toBe(true);
  fireEvent.click(schakelaar);
  expect(keuze.checked).toBe(false);
  fireEvent.click(keuze);
  expect(schakelaar.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(knoppen.getByText('Open'));
  expect(document.querySelectorAll('#tabel tbody tr')).toHaveLength(1);
  fireEvent.click(vak('tabel').getByText('Alle'));
  expect(document.querySelectorAll('#tabel tbody tr')).toHaveLength(3);
  expect(knoppen.getByText('Open').closest('button')?.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(knoppen.getByText('Morgen'));
  expect(knoppen.getByText('Morgen').closest('button')?.getAttribute('aria-pressed')).toBe('true');
});

it('geeft de gecontroleerde velden door aan het voorbeeldformulier en kan die samen wissen', async () => {
  const formulier = vak('formulier');
  const naam = formulier.getByLabelText<HTMLInputElement>(/^Naam/);
  const email = formulier.getByLabelText<HTMLInputElement>(/^E-mailadres/);
  const bewaar = formulier.getByText('Opslaan (of Enter)');
  fireEvent.click(bewaar);
  expect(await formulier.findByText('Vul een naam in.')).toBeTruthy();
  fireEvent.change(naam, { target: { value: 'Voorbeeld' } });
  fireEvent.change(email, { target: { value: 'voorbeeld@example.invalid' } });
  fireEvent.click(bewaar);
  expect(notify).toHaveBeenCalledWith('Opgeslagen: Voorbeeld.', 'success');
  fireEvent.click(formulier.getByText('Leegmaken'));
  expect([naam.value, email.value]).toEqual(['', '']);
});

it('houdt de drie keuzes van het rapport uit elkaar', () => {
  const filters = vak('rapportfilters');
  const velden = ['Jaar', 'Chauffeur', 'Voertuig'].map(label => filters.getByLabelText<HTMLSelectElement>(label));
  const waarden = ['2025', '2', 'v1'];
  velden.forEach((veld, i) => fireEvent.change(veld, { target: { value: waarden[i] } }));
  expect(velden.map(veld => veld.value)).toEqual(waarden);
});

it('bewaart de keuze bij bladeren en scheidt de zoekvelden en tabbladen', () => {
  const tabel = vak('tabel');
  const tabs = vak('tabs');
  const alles = tabel.getByLabelText<HTMLInputElement>('Alles selecteren');
  fireEvent.click(alles);
  expect(document.querySelectorAll('#tabel tbody input:checked')).toHaveLength(3);
  fireEvent.click(tabel.getByLabelText('Volgende pagina'));
  expect(tabel.getByText('2 / 3')).toBeTruthy();
  expect(alles.checked).toBe(true);
  fireEvent.click(tabs.getByText('Looncodes'));
  expect(tabs.getByText('Vier looncodes.').closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(false);
  fireEvent.click(tabs.getByText('Uitklapbare rij (Pressable)'));
  expect(tabs.getByText('Uitklapbare rij (Pressable)').closest('button')?.getAttribute('aria-expanded')).toBe('true');
  const zoek = tabs.getByPlaceholderText<HTMLInputElement>('Zoek chauffeur…');
  fireEvent.change(zoek, { target: { value: 'onbekend' } });
  expect(zoek.value).toBe('onbekend');
  expect(tabel.getByPlaceholderText<HTMLInputElement>('Zoek op naam…').value).toBe('');
  expect(document.querySelectorAll('#tabel tbody tr')).toHaveLength(3);
});

it('opent met de modalknop het juiste venster en kan het sluiten', async () => {
  fireEvent.click(vak('overlays').getByText('Modal openen'));
  const dialoog = await screen.findByRole('dialog', { name: 'Voorbeeldmodal' });
  fireEvent.click(within(dialoog).getByText('Sluiten'));
  await waitFor(() => expect(document.body.contains(dialoog)).toBe(false));
});
