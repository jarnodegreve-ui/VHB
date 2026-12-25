import type { LeaveRequest, User } from '../../../types';
import { leaveSolid } from '../../../lib/statusColors';

// Kleuren uit de gedeelde statuskleurtaal (src/lib/statusColors.ts) — deze
// view bepaalt alleen nog de vorm (vol kleurvlak).
export const cellColor = leaveSolid;

export type KalenderRijen = {
  visibleUsers: User[];
  leaveByUserDay: Map<string, Map<number, LeaveRequest>>;
  year: number;
  openCel: (iso: string, leave: LeaveRequest | undefined) => void;
  openJaaroverzicht: (userId: string) => void;
};
