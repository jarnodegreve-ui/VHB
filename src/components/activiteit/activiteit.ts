import type { ComponentProps } from 'react';
import type { ActivityLogEntry } from '../../types';
import type { Badge } from '../primitives';

export type Categorie = ActivityLogEntry['category'];

export const CATEGORY_TONES: Record<Categorie, ComponentProps<typeof Badge>['tone']> = {
  // Een categorie is informatie, geen status of "nu": geen goud (tranche 3B, 23-09).
  users: 'slate',
  planning: 'blue',
  planning_codes: 'blue',
  services: 'emerald',
  diversions: 'amber',
  updates: 'slate',
  auth: 'slate',
  leave: 'amber',
  swaps: 'blue',
  system: 'red',
};

export const CATEGORY_LABELS: Record<Categorie, string> = {
  users: 'Gebruikers',
  planning: 'Planning',
  planning_codes: 'Planningscodes',
  services: 'Diensten',
  diversions: 'Omleidingen',
  updates: 'Updates',
  auth: 'Aanmelden',
  leave: 'Verlof',
  swaps: 'Dienstruil',
  system: 'Systeem',
};

export type Bundel = {
  key: string;
  eerste: ActivityLogEntry;
  items: ActivityLogEntry[];
  dag: string;
};
