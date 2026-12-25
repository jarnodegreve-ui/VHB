import { Badge, Chip } from '../primitives';
import { Card, CardHeader } from '../Card';
import { InfoTip } from '../InfoTip';
import { SchemaStatusRijen, StatusRij } from './StatusRijen';
import type { SchemaStatus } from './schemaStatus';
import { formatMomentDMJ } from '../../lib/format';

type StatusGegevens = {
  supabase?: string;
  env?: string;
  time?: string;
  smtp?: { status?: string; from?: string; host?: string };
  tables?: Record<string, unknown>;
};

export function SysteemKaarten({ healthData, schemaStatus, children }: {
  healthData: StatusGegevens;
  schemaStatus: SchemaStatus | null;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader title="Supabase" />
          <div className="mt-4 space-y-3">
            <StatusRij label="Configuratie">
              <Badge tone={healthData.supabase === 'configured' ? 'emerald' : 'red'} dot stil={healthData.supabase === 'configured'}>
                {healthData.supabase === 'configured' ? 'geconfigureerd' : 'niet geconfigureerd'}
              </Badge>
            </StatusRij>
            <StatusRij label="Omgeving">
              <span className="text-sm font-semibold text-slate-800">{healthData.env}</span>
            </StatusRij>
            <StatusRij label="Servertijd">
              <span className="text-xs text-slate-500 tabular-nums">{formatMomentDMJ(healthData.time)}</span>
            </StatusRij>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="E-mail"
            aside={(
              <InfoTip label="Uitleg bij e-mail" align="right">
                Zonder SMTP_USER/SMTP_PASS worden mails alleen gelogd, niet verstuurd, verlofbeslissingen en updates komen dan nergens aan. Een testmail is de enige echte bevestiging dat de SMTP-gegevens kloppen.
              </InfoTip>
            )}
          />
          <div className="mt-4 space-y-3">
            <StatusRij label="SMTP">
              <Badge tone={healthData.smtp?.status === 'configured' ? 'emerald' : 'red'} dot stil={healthData.smtp?.status === 'configured'}>
                {healthData.smtp?.status === 'configured' ? 'geconfigureerd' : 'niet geconfigureerd'}
              </Badge>
            </StatusRij>
            {healthData.smtp?.status === 'configured' ? (
              <>
                <StatusRij label="Afzender">
                  <span className="min-w-0 truncate text-xs font-mono text-slate-500">{healthData.smtp.from}</span>
                </StatusRij>
                <StatusRij label="Server">
                  <span className="min-w-0 truncate text-xs font-mono text-slate-500">{healthData.smtp.host}</span>
                </StatusRij>
              </>
            ) : null}
            {children}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Tabellen en migraties"
            aside={(
              <InfoTip label="Hulp bij problemen" align="right">
                Staat een tabel op "Fout", dan bestaat ze waarschijnlijk nog niet in Supabase of staan de rechten niet goed. Het volledige verwachte schema staat in <Chip>supabase/</Chip> in de repo (setup + migraties). Een migratie die hier "nog te draaien" staat, draai je in de SQL Editor van deze omgeving; ze schrijft zichzelf in het register.
              </InfoTip>
            )}
          />
          <div className="mt-4 space-y-3">
            {Object.entries(healthData.tables || {}).map(([name, status]: [string, any]) => (
              <div key={name} className="flex flex-col gap-1">
                <StatusRij label={name}>
                  <Badge tone={status === 'OK' ? 'emerald' : 'red'} dot stil={status === 'OK'}>
                    {status === 'OK' ? 'OK' : 'Fout'}
                  </Badge>
                </StatusRij>
                {status !== 'OK' && <p className="mt-1 break-all rounded-lg bg-red-50 p-2 font-mono text-xs text-red-700">{status}</p>}
              </div>
            ))}
            {schemaStatus && <SchemaStatusRijen status={schemaStatus} />}
          </div>
        </Card>

        <Card>
          <CardHeader title="Ruwe health-data" description="Het volledige antwoord van de health check." />
          <pre className="mt-4 max-h-64 overflow-auto rounded-2xl bg-ink p-4 font-mono text-xs text-white/75">{JSON.stringify(healthData, null, 2)}</pre>
        </Card>
      </div>
    </div>
  );
}
