import type { ReactNode } from 'react';
import { Badge, Chip } from '../primitives';
import type { SchemaStatus } from './schemaStatus';

/** Eén sleutel/waarde-regel in een statuskaart. */
export function StatusRij({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm font-medium text-slate-600">{label}</span>
      {children}
    </div>
  );
}

// Twee rijen onder de tabellen: de schema-controle (kolommen en RPC's) en de
// migraties die deze omgeving nog niet draaide. Stille pil als alles klopt;
// een ontbrekende migratie is amber (de app werkt meestal nog, maar er is
// werk), een kapotte controle of een onleesbaar register is rood.
export function SchemaStatusRijen({ status }: { status: SchemaStatus }) {
  if ('fout' in status) {
    return (
      <div className="flex flex-col gap-1 border-t border-hairline pt-3">
        <StatusRij label="Schema-controle">
          <Badge tone="red" dot>Mislukt</Badge>
        </StatusRij>
        <p className="mt-1 break-all rounded-lg bg-red-50 p-2 font-mono text-xs text-red-700">/api/health/schema: {status.fout}</p>
      </div>
    );
  }
  const { probes, migraties } = status;
  const nogTeDraaien = migraties.ontbrekend;
  return (
    <>
      <div className="flex flex-col gap-1 border-t border-hairline pt-3">
        <StatusRij label="Schema-controle">
          <Badge tone={probes.length === 0 ? 'emerald' : 'red'} dot stil={probes.length === 0}>
            {probes.length === 0 ? 'In orde' : `${probes.length} ${probes.length === 1 ? 'afwijking' : 'afwijkingen'}`}
          </Badge>
        </StatusRij>
        {probes.map((regel) => (
          <p key={regel} className="mt-1 break-all rounded-lg bg-red-50 p-2 font-mono text-xs text-red-700">{regel}</p>
        ))}
      </div>
      <div className="flex flex-col gap-1">
        <StatusRij label="Migraties">
          {migraties.registerFout ? (
            <Badge tone="red" dot>Register onleesbaar</Badge>
          ) : (
            <Badge tone={nogTeDraaien.length === 0 ? 'emerald' : 'amber'} dot stil={nogTeDraaien.length === 0}>
              {nogTeDraaien.length === 0 ? 'Alles gedraaid' : `${nogTeDraaien.length} nog te draaien`}
            </Badge>
          )}
        </StatusRij>
        {migraties.registerFout && (
          <p className="mt-1 break-all rounded-lg bg-red-50 p-2 font-mono text-xs text-red-700">schema_migraties: {migraties.registerFout}</p>
        )}
        {nogTeDraaien.length > 0 && (
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {nogTeDraaien.map((bestand) => (
              <li key={bestand}><Chip tone="amber">supabase/{bestand}</Chip></li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
