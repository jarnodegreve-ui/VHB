export type FoutStatus = 'open' | 'opgelost' | 'genegeerd';
type Breadcrumb = { t: string; soort: string; tekst: string };
export type FoutGroep = {
  fingerprint: string;
  /** Korte code die de gebruiker op het foutscherm ziet ("Referentie A7F3C1"). */
  referentie?: string;
  message: string;
  source: string;
  topFrame: string | null;
  aantal: number;
  eerste: string;
  laatste: string;
  releases: string[];
  gebruikers: number;
  status: FoutStatus;
  regressie: boolean;
  laatsteVoorval: { createdAt: string; stack?: string; breadcrumbs?: Breadcrumb[]; url?: string; view?: string; role?: string; release?: string; userAgent?: string; online?: boolean; userId?: string };
};
