/**
 * Instellingen: alles wat vroeger verspreid stond over het avatar-menu, het
 * rooster (agenda-koppeling) en de beheerschermen, op één adres
 * (/instellingen). Het avatar-menu houdt de snelle schakelaars; dit scherm
 * legt uit wat ze doen.
 */
export function Rij({ icoon, titel, uitleg, rechts }: { icoon: React.ReactNode; titel: React.ReactNode; uitleg: string; rechts: React.ReactNode }) {
  return (
    // flex-wrap + min-w op de tekst: op een smal scherm (lang e-mailadres
    // naast "Wachtwoord wijzigen") zakt de knop onder de tekst i.p.v. dat de
    // tekst eronder doorloopt (Jarno 04-09). break-words als extra vangnet.
    // min(…, 100%): met de tekst op 200 procent is 11rem breder dan een telefoon.
    <div className="flex flex-wrap items-start gap-3 py-3.5 first:pt-0 last:pb-0 border-b last:border-b-0 border-hairline-subtle">
      <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-500/12 text-slate-600">{icoon}</span>
      <div className="min-w-[min(11rem,100%)] flex-1 basis-0">
        <p className="break-words text-md font-semibold text-slate-900">{titel}</p>
        <p className="mt-0.5 break-words text-body-sm text-slate-500">{uitleg}</p>
      </div>
      <div className="ml-auto shrink-0 pt-0.5">{rechts}</div>
    </div>
  );
}
