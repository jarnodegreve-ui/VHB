import { Badge, Chip, StatusBadge } from '../primitives';
import { ACCOUNT_STATUS } from '../../../shared/status';
import { LijnTegel } from '../LijnTegel';
import { Sectie, Rij, BADGE_TONES, CHIP_TONES, STATUSSEN, ACCOUNT_STATUSSEN } from './Bouwstenen';

export function BadgesEnChipsSectie() {
  return (
    <Sectie id="labels" titel="Badges en chips" uitleg="Badge voor status en tellingen (zes tinten, optionele dot); Chip voor codes en nummers (mono); StatusBadge vertaalt een status naar tint en tekst.">
      <Rij label="Badge">{BADGE_TONES.map((t) => <Badge key={t} tone={t}>{t}</Badge>)}</Rij>
      <Rij label="Badge · dot">{BADGE_TONES.map((t) => <Badge key={t} tone={t} dot>{t}</Badge>)}</Rij>
      <Rij label="Chip">{CHIP_TONES.map((t) => <Chip key={t} tone={t}>2601</Chip>)}</Rij>
      <Rij label="StatusBadge">{STATUSSEN.map((s) => <StatusBadge key={s} status={s} />)}</Rij>
      <Rij label="StatusBadge map">{ACCOUNT_STATUSSEN.map((s) => <StatusBadge key={s} status={s} map={ACCOUNT_STATUS} />)}</Rij>
      <Rij label="De Lijn · klein"><LijnTegel line="50, 801, 858, 871, 872, 883, 884" size="sm" layout="rij" /></Rij>
      <Rij label="De Lijn · groot"><LijnTegel line="50, 801, 858, 871, 872, 883, 884" layout="rij" /></Rij>
      <Rij label="Overige lijnen"><LijnTegel line="58, X20" size="sm" layout="rij" tone="muted" /><LijnTegel line="Alle" size="sm" /></Rij>
    </Sectie>
  );
}
