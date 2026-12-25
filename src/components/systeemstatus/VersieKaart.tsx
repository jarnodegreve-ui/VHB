import { Badge } from '../primitives';
import { Card, CardHeader } from '../Card';
import { StatusRij } from './StatusRijen';
import { BUILD_INFO } from '../../lib/appVersion';
import { formatMomentDMJ } from '../../lib/format';

export function VersieKaart({ swVersion }: { swVersion: string | null }) {
  return (
    <Card>
      <CardHeader title="Versie" />
      <div className="mt-4 space-y-3">
        <StatusRij label="App-versie">
          <span className="text-sm font-semibold text-slate-800 tabular-nums">v{BUILD_INFO.version}</span>
        </StatusRij>
        <StatusRij label="Build (commit)">
          {BUILD_INFO.sha ? (
            <a
              href={`https://github.com/jarnodegreve-ui/VHB/commit/${BUILD_INFO.sha}`}
              target="_blank"
              rel="noreferrer"
              className="text-xs font-mono text-oker-700 tabular-nums"
            >
              {BUILD_INFO.sha}
            </a>
          ) : (
            <span className="text-xs text-slate-500">lokaal</span>
          )}
        </StatusRij>
        <StatusRij label="Gebouwd op">
          <span className="text-xs text-slate-500 tabular-nums">{formatMomentDMJ(BUILD_INFO.builtAt)}</span>
        </StatusRij>
        <StatusRij label="Service worker">
          {swVersion ? (
            <Badge tone="emerald" stil>{swVersion}</Badge>
          ) : (
            <span className="text-xs text-slate-500">niet actief</span>
          )}
        </StatusRij>
      </div>
    </Card>
  );
}
