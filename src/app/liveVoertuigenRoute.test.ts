import { describe, expect, it } from 'vitest';
import { LIVE_BUSSEN_ROLLEN } from '../../shared/toegang';
import { ONDERBALK_VRIJ, eigenOnderbalk, kiesbaarInOnderbalk } from './onderbalk';
import { magView, routeVan, sidebarRoutes } from './routes';
import { WAT_IS_NIEUW } from './watIsNieuw';

// Live voertuigen is voorlopig alleen voor admin en planner (Jarno 28-12). De
// namen staan hier voluit: gaat het scherm open voor iedereen, dan verandert
// deze proef bewust mee.
const WEL = [{ role: 'planner' }, { role: 'admin' }];
const NIET = [{ role: 'chauffeur' }, { role: 'technieker' }, { role: 'chauffeur', ookTechnieker: true }];
const inMenu = (wie: { role: string }) => sidebarRoutes(wie, 'algemeen').some((r) => r.view === 'live-bussen');

describe('Live voertuigen, wie ziet het scherm', () => {
  it('planner en admin: in het menu, te openen en te kiezen in de onderbalk', () => {
    for (const wie of WEL) expect([inMenu(wie), magView(wie, 'live-bussen'), kiesbaarInOnderbalk('live-bussen', wie)], wie.role).toEqual([true, true, true]);
  });
  it('chauffeur en technieker: nergens, ook niet met "Ook technieker" of een oude keuze in de onderbalk', () => {
    for (const wie of NIET) {
      expect([inMenu(wie), magView(wie, 'live-bussen'), kiesbaarInOnderbalk('live-bussen', wie)], JSON.stringify(wie)).toEqual([false, false, false]);
      expect(eigenOnderbalk(['live-bussen', 'verlof'], wie)).toEqual(['verlof']);
    }
    expect(ONDERBALK_VRIJ).toBeGreaterThan(1);
  });
  it('de rollen staan op één plek', () => {
    expect(routeVan('live-bussen').rollen).toBe(LIVE_BUSSEN_ROLLEN);
  });
  it('het nieuwsbericht spreekt chauffeurs er niet over aan', () => {
    const { regels, bekijk } = WAT_IS_NIEUW.find((i) => i.titel === 'Live voertuigen')!;
    expect([regels.chauffeur, bekijk]).toEqual([undefined, { staf: 'live-bussen' }]);
  });
});
