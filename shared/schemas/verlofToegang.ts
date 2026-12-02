import { z } from './zod.js';

/**
 * Verlof dicht voor chauffeurs en techniekers (02-12): de body van
 * PUT /api/verlof/toegang (admin). De zod-vrije lezer, de sleutel en de
 * teksten staan in shared/verlofToegang.ts.
 */
export const verlofToegangSchema = z.object({
  dicht: z.boolean({ error: 'Kies open of dicht' }),
});

export type VerlofToegangBody = z.output<typeof verlofToegangSchema>;
