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
      expect(tabs).toEqual(['Dashboard', 'Vandaag', 'Verlof', 'Dienstruil', 'Vervaldata', 'Meer']);
      expect(getalOp(nav, 'Verlof')).toBe('2');
      expect(getalOp(nav, 'Dienstruil')).toBe('3');
      expect(getalOp(nav, 'Meer')).toBeNull();
      cleanup();
    }
  });

  it('eigen plekken tussen Dashboard en Meer, met de korte namen', () => {
    const { tabs } = balk({ role: 'admin', eigenPlekken: ['bezetting', 'vandaag', 'looncontrole', 'dekking'] });
    expect(tabs).toEqual(['Dashboard', 'Maandplan', 'Vandaag', 'Loon', 'Open diensten', 'Meer']);
  });

  it('het getal volgt het scherm: wat niet in de balk staat, telt mee op Meer', () => {
    const { nav } = balk({ role: 'admin', eigenPlekken: ['bezetting', 'vandaag', 'looncontrole', 'dekking'], pendingLeaveCount: 2, pendingSwapsCount: 3 });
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
    expect(balk({ role: 'planner', eigenPlekken: eigen }).tabs).toEqual(['Dashboard', 'Vandaag', 'Verlof', 'Dienstruil', 'Vervaldata', 'Meer']);
    cleanup();
    expect(balk({ role: 'chauffeur', eigenPlekken: eigen }).tabs).toEqual(['Dashboard', 'Mijn dag', 'Rooster', 'Omleidingen', 'Verlof', 'Meer']);
  });

  it('alleen in een eigen balk krimpen Dashboard en Meer niet; elke andere balk blijft zoals hij was', () => {
    const vast = (nav: HTMLElement) => Array.from(nav.querySelectorAll('li')).map((li) => li.classList.contains('shrink-0'));
    expect(vast(balk({ role: 'admin', eigenPlekken: ['beheer-omleidingen', 'werkprestaties'] }).nav)).toEqual([true, false, false, true]);
    cleanup();
    for (const role of ['planner', 'admin', 'chauffeur', 'technieker'] as const) {
      expect(vast(balk({ role }).nav).some(Boolean), role).toBe(false);
      cleanup();
    }
  });

  it('de chauffeur behoudt zijn tekst bij het getal op Meer', () => {
    const { nav } = balk({ role: 'chauffeur', moreBadge: 2 });
    expect(getalOp(nav, 'Meer')).toBe('2');
    expect(document.getElementById('dock-meer-wacht')?.textContent).toBe('2 ruilen wachten op jouw antwoord');
  });
});
