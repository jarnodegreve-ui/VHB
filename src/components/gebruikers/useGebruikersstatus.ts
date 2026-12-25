import { useEffect, useState } from 'react';
import type { User } from '../../types';
import { apiFetch } from '../../lib/api';
import type { AppData } from '../../app/useAppData';

export function useGebruikersstatus(fetchUsers: AppData['fetchUsers'], editingUser: User | null) {
  // Vervaldata (Code 95 / medische schifting): aparte mini-API naast
  // de users-collectie. Eén keer laden; per bewerkte gebruiker een draft die
  // pas bij Opslaan wordt weggeschreven (zelfde moment als de rest van het
  // formulier — geen halve saves bij Annuleren).
  const [userExpiries, setUserExpiries] = useState<Record<string, Record<string, string>>>({});
  const [vervalDraft, setVervalDraft] = useState<Record<string, string>>({});
  // Pas na het antwoord van GET /api/user-expiries mag de draft gezaaid en
  // bewaard worden: opende de planner Bewerken vóór de vervaldata binnen
  // waren, dan bleef de draft leeg en stuurde Opslaan voor elke soort
  // validUntil: null, de vervaldata werden stil gewist (controle 04-11).
  // Tot dan staan de velden uit; mislukt de fetch, dan blijven ze uit.
  const [vervaldataGeladen, setVervaldataGeladen] = useState(false);
  // Wie heeft meldingen aanstaan? Zonder abonnement komt er niets aan — bij de
  // uitrol is dat het verschil tussen "hij reageert niet" en "hij krijgt
  // niets". "Uit" is pas waar als de lijst binnen is: tot dan een
  // plaatshouder, en mislukt de call, dan "onbekend" (controle 04-11; een
  // lege set las als "niemand heeft meldingen aan").
  const [pushUserIds, setPushUserIds] = useState<Set<string>>(new Set());
  const [pushStaat, setPushStaat] = useState<'laden' | 'geladen' | 'mislukt'>('laden');
  // Goedgekeurde toestellen per gebruiker: vervangt de oude sessieteller.
  // Die telde alleen op (start +1, alleen de uitlogknop -1), waardoor een
  // account op "115 sessies" kon staan; het aantal toestellen is wél waar.
  // Zelfde regel als bij de meldingen: 0 pas tonen als de lijst binnen is.
  const [toestellenPerUser, setToestellenPerUser] = useState<Map<string, number>>(new Map());
  const [toestellenStaat, setToestellenStaat] = useState<'laden' | 'geladen' | 'mislukt'>('laden');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/devices');
        if (!res.ok) throw new Error(String(res.status));
        const body = await res.json();
        if (cancelled) return;
        const telling = new Map<string, number>();
        for (const d of Array.isArray(body) ? body : []) {
          if (d?.status !== 'approved') continue;
          const id = String(d.userId);
          telling.set(id, (telling.get(id) ?? 0) + 1);
        }
        setToestellenPerUser(telling);
        setToestellenStaat('geladen');
      } catch { if (!cancelled) setToestellenStaat('mislukt'); /* de kolom toont dan "onbekend", geen 0 */ }
    })();
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/push/subscribers');
        if (!res.ok) throw new Error(String(res.status));
        const body = await res.json();
        if (cancelled) return;
        if (Array.isArray(body?.userIds)) setPushUserIds(new Set(body.userIds.map(String)));
        setPushStaat('geladen');
      } catch { if (!cancelled) setPushStaat('mislukt'); /* de kolom toont dan "onbekend", geen "uit" */ }
    })();
    return () => { cancelled = true; };
  }, []);
  // Wie staat er (niet) in de geïmporteerde planning-matrix, en tot wanneer?
  // Een chauffeur-account zonder cel aan het EINDE van de bekende planning is
  // óf een nieuwe collega, óf een weggevallen Excel-kolom (geval van 20-08),
  // de laatste-datum is essentieel: wie ooit in een oude maand stond maar uit
  // de nieuwste import viel, moet júíst gevlagd worden. Best-effort: zonder
  // data geen badge of filter.
  const [planningPresence, setPlanningPresence] = useState<{ geladen: boolean; tot: string; laatstePerId: Map<string, string> }>({ geladen: false, tot: '', laatstePerId: new Map() });
  // Bij het openen de lijst vers ophalen: lastLogin/activeSessions veranderen
  // server-side zonder realtime-event of revisiebump, dus een tabblad dat
  // dagen openstaat toonde anders de stand van de eigen opstart (15-09).
  useEffect(() => { void fetchUsers(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/planning-presence');
        if (!res.ok) return;
        const body = await res.json();
        if (cancelled || !Array.isArray(body?.perUser)) return;
        // Lege matrix (nog nooit geïmporteerd) → geen zinvol signaal.
        if (!body.van || !body.tot) return;
        setPlanningPresence({
          geladen: true,
          tot: String(body.tot),
          laatstePerId: new Map(body.perUser.map((p: any) => [String(p.userId), String(p.laatste ?? '')])),
        });
      } catch { /* geen badge/filter zonder data */ }
    })();
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/user-expiries');
        if (!res.ok) return;
        const rows: Array<{ userId: string; soort: string; validUntil: string }> = await res.json();
        if (cancelled || !Array.isArray(rows)) return;
        const map: Record<string, Record<string, string>> = {};
        for (const r of rows) {
          if (!map[r.userId]) map[r.userId] = {};
          map[r.userId][r.soort] = r.validUntil;
        }
        setUserExpiries(map);
        setVervaldataGeladen(true);
      } catch { /* zonder vervaldata blijven de velden uitgeschakeld */ }
    })();
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    // Zaaien zodra de gebruiker wisselt of de vervaldata (alsnog) binnen
    // zijn. Typen kan pas nadat ze geladen zijn, dus dit zaait nooit over
    // invoer heen. Bewust niet op userExpiries zelf: de draft mag niet
    // resetten terwijl je typt doordat een save de kaart ververst.
    setVervalDraft(editingUser && vervaldataGeladen ? { ...(userExpiries[editingUser.id] ?? {}) } : {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingUser?.id, vervaldataGeladen]);

  return {
    pushUserIds, pushStaat, toestellenStaat, toestellenPerUser, planningPresence, userExpiries,
    vervaldataGeladen, vervalDraft, setUserExpiries, setPushUserIds, setVervalDraft,
  };
}

export type Gebruikersstatus = ReturnType<typeof useGebruikersstatus>;
