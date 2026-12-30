import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { BottomNav } from './BottomNav';
import type { Role, View } from '../types';

afterEach(cleanup);

const balk = (props: Partial<Parameters<typeof BottomNav>[0]> & { role: Role }) => {
  render(<BottomNav currentView="dashboard" onSelect={vi.fn()} onMore={vi.fn()} {...props} />);
  const nav = screen.getByRole('navigation', { name: 'Hoofdnavigatie' });
  const tabs = within(nav).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
  return { nav, tabs };
};

/** Het getal op de knop van een tab. CountUp zet het cijfer als CSS-inhoud
 *  (`data-teller`), niet als tekstknoop. */
const getalOp = (nav: HTMLElement, naam: string) =>
  within(nav).getByRole('button', { name: naam }).querySelector('[data-teller]')?.getAttribute('data-teller') ?? null;

describe('BottomNav: eigen onderbalk van een admin (14-12)', () => {
  it('zonder eigen keuze: de standaardbalk van staf, met de getallen op Verlof en Dienstruil', () => {
    for (const role of ['planner', 'admin'] as const) {
      const { nav, tabs } = balk({ role, pendingLeaveCount: 2, pendingSwapsCount: 3 });
      expect(tabs).toEqual(['Dashboard', 'Live', 'Verlof', 'Dienstruil', 'Vervaldata', 'Meer']);
      expect(getalOp(nav, 'Verlof')).toBe('2');
      expect(getalOp(nav, 'Dienstruil')).toBe('3');
      expect(getalOp(nav, 'Meer')).toBeNull();
      cleanup();
    }
  });

  it('eigen plekken tussen Dashboard en Meer, met de korte namen', () => {
    const { tabs } = balk({ role: 'admin', eigenPlekken: ['bezetting', 'live-bussen', 'looncontrole', 'dekking'] });
    expect(tabs).toEqual(['Dashboard', 'Maandplan', 'Live', 'Loon', 'Open diensten', 'Meer']);
  });

  it('het getal volgt het scherm: wat niet in de balk staat, telt mee op Meer', () => {
    const { nav } = balk({ role: 'admin', eigenPlekken: ['bezetting', 'live-bussen', 'looncontrole', 'dekking'], pendingLeaveCount: 2, pendingSwapsCount: 3 });
    expect(getalOp(nav, 'Meer')).toBe('5');
    const meer = within(nav).getByRole('button', { name: 'Meer' });
    expect(meer.getAttribute('aria-describedby')).toBe('dock-meer-wacht');
    expect(document.getElementById('dock-meer-wacht')?.textContent).toBe('5 aanvragen wachten op een beslissing');
  });

  it('Verlof in de balk houdt zijn getal; alleen Dienstruil schuift naar Meer', () => {
    const { nav } = balk({ role: 'admin', eigenPlekken: ['verlof', 'bezetting'], pendingLeaveCount: 2, pendingSwapsCount: 1 });
    expect(getalOp(nav, 'Verlof')).toBe('2');
    expect(getalOp(nav, 'Meer')).toBe('1');
    expect(document.getElementById('dock-meer-wacht')?.textContent).toBe('1 aanvraag wacht op een beslissing');
  });

  it('niets wacht: geen getal op Meer', () => {
    const { nav } = balk({ role: 'admin', eigenPlekken: ['bezetting'] });
    expect(getalOp(nav, 'Meer')).toBeNull();
    expect(within(nav).getByRole('button', { name: 'Meer' }).getAttribute('aria-describedby')).toBeNull();
  });

  it('alleen de admin: een planner of chauffeur houdt zijn balk, ook als er plekken meekomen', () => {
    const eigen: View[] = ['bezetting', 'looncontrole'];
    expect(balk({ role: 'planner', eigenPlekken: eigen }).tabs).toEqual(['Dashboard', 'Live', 'Verlof', 'Dienstruil', 'Vervaldata', 'Meer']);
    cleanup();
    expect(balk({ role: 'chauffeur', eigenPlekken: eigen }).tabs).toEqual(['Dashboard', 'Mijn dag', 'Rooster', 'Omleidingen', 'Verlof', 'Meer']);
  });

  it('Live voertuigen staat nooit in de balk van een chauffeur of technieker, ook niet via "Bekijk als chauffeur" met een eigen balk (30-12)', () => {
    // "Bekijk als chauffeur" geeft de balk de rol chauffeur, met de plekken van de admin erbij.
    for (const role of ['chauffeur', 'technieker'] as const) for (const eigenPlekken of [null, ['live-bussen', 'verlof'] as View[]]) {
      expect(balk({ role, eigenPlekken }).tabs, role).not.toContain('Live');
      cleanup();
    }
  });

  it('alleen in een eigen balk: elke tab minstens 44 px, Dashboard en Meer krimpen niet; elke andere balk blijft zoals hij was', () => {
    const lis = (nav: HTMLElement) => Array.from(nav.querySelectorAll('li'));
    const vast = (nav: HTMLElement) => lis(nav).map((li) => li.classList.contains('shrink-0'));
    const tikmaat = (nav: HTMLElement) => lis(nav).map((li) => li.classList.contains('min-w-11'));
    const eigen = balk({ role: 'admin', eigenPlekken: ['beheer-omleidingen', 'looncontrole'] }).nav;
    expect(vast(eigen)).toEqual([true, false, false, true]);
    expect(tikmaat(eigen)).toEqual([true, true, true, true]);
    cleanup();
    for (const role of ['planner', 'admin', 'chauffeur', 'technieker'] as const) {
      const nav = balk({ role }).nav;
      expect(vast(nav).some(Boolean), role).toBe(false);
      expect(tikmaat(nav).some(Boolean), role).toBe(false);
      expect(lis(nav).every((li) => li.classList.contains('min-w-0')), role).toBe(true);
      cleanup();
    }
  });

  it('de chauffeur behoudt zijn tekst bij het getal op Meer', () => {
    const { nav } = balk({ role: 'chauffeur', moreBadge: 2 });
    expect(getalOp(nav, 'Meer')).toBe('2');
    expect(document.getElementById('dock-meer-wacht')?.textContent).toBe('2 ruilen wachten op jouw antwoord');
  });
});
