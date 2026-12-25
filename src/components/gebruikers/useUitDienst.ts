import { useEffect, useRef, useState } from 'react';
import type { User } from '../../types';
import { notify } from '../../lib/ui';
import { apiFetch } from '../../lib/api';
import { meldSchrijffout } from '../../lib/fouten';
import type { AppData } from '../../app/useAppData';
import { type Gebruikersstatus } from './useGebruikersstatus';

export function useUitDienst(
  toekomstWaarschuwing: (u: User) => string | null,
  setPushUserIds: Gebruikersstatus['setPushUserIds'],
  fetchUsers: AppData['fetchUsers'],
) {
  // Uit dienst in één handeling (verbeterronde 07-09, nr. 1): deactiveren,
  // toestellen intrekken en push stoppen via één endpoint. Het aantal
  // toestellen wordt vooraf geteld zodat de bevestiging concreet is;
  // null = nog aan het tellen.
  const [uitDienstUser, setUitDienstUser] = useState<User | null>(null);
  const [uitDienstToestellen, setUitDienstToestellen] = useState<number | null>(null);
  const [uitDienstReden, setUitDienstReden] = useState('');
  const [isUitDienstBezig, setIsUitDienstBezig] = useState(false);

  const openUitDienst = (u: User) => {
    setUitDienstUser(u);
    setUitDienstToestellen(null);
    setUitDienstReden('');
    void (async () => {
      try {
        const res = await apiFetch('/api/devices');
        const rows: Array<{ userId: string; status: string }> = res.ok ? await res.json() : [];
        setUitDienstToestellen(Array.isArray(rows) ? rows.filter((d) => String(d.userId) === String(u.id) && d.status !== 'revoked').length : 0);
      } catch {
        // Zonder telling toch door: de server trekt alles in wat er is.
        setUitDienstToestellen(0);
      }
    })();
  };
  const sluitUitDienst = () => { setUitDienstUser(null); setUitDienstReden(''); };
  const uitDienstVuil = !!uitDienstUser && uitDienstReden.trim() !== '';
  const uitDienstToekomst = uitDienstUser ? toekomstWaarschuwing(uitDienstUser) : null;
  // Uit dienst is idempotent op de server (POST /api/users/:id/uitdienst):
  // nogmaals op een al gedeactiveerde gebruiker geeft 200 met nullen, zonder
  // meldingen, alleen een extra auditregel "was al gedeactiveerd"
  // (src/apiIntegratie/). Daarom mag de fouttoast "Opnieuw proberen"
  // tonen; de poging onthoudt gebruiker en reden, ook als de modal intussen dicht is.
  const uitDienstBezig = useRef(false);
  const openUitDienstId = useRef<string | null>(null);
  useEffect(() => { openUitDienstId.current = uitDienstUser ? String(uitDienstUser.id) : null; }, [uitDienstUser]);
  const voerUitDienstUit = async (doel: User, reden: string) => {
    if (uitDienstBezig.current) return;
    uitDienstBezig.current = true;
    const opnieuw = () => { void voerUitDienstUit(doel, reden); };
    try {
      setIsUitDienstBezig(true);
      const response = await apiFetch(`/api/users/${encodeURIComponent(doel.id)}/uitdienst`, {
        method: 'POST',
        body: JSON.stringify(reden ? { reden } : {}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return meldSchrijffout('Uit dienst zetten', { status: response.status, message: data.details || data.error }, opnieuw);
      const { toestellen = 0, push = 0 } = data.samenvatting ?? {};
      const mislukt = Array.isArray(data.stappen) ? data.stappen.filter((s: { ok: boolean }) => !s.ok) : [];
      notify(
        `${doel.name} is uit dienst: account gedeactiveerd, ${toestellen} toestel${toestellen === 1 ? '' : 'len'} ingetrokken, ${push} push-abonnement${push === 1 ? '' : 'en'} gewist.`,
        mislukt.length > 0 ? 'info' : 'success',
      );
      if (mislukt.length > 0) notify(`Niet gelukt: ${mislukt.map((s: { detail: string }) => s.detail).join(' ')}`, 'error');
      setPushUserIds((prev) => { const n = new Set(prev); n.delete(String(doel.id)); return n; });
      // Alleen de modal van déze gebruiker sluiten (een nieuwe poging kan
      // slagen terwijl beheer intussen iemand anders open heeft).
      if (String(openUitDienstId.current) === String(doel.id)) sluitUitDienst();
      await fetchUsers();
    } catch (error: any) {
      meldSchrijffout('Uit dienst zetten', error, opnieuw);
    } finally {
      uitDienstBezig.current = false;
      setIsUitDienstBezig(false);
    }
  };
  const handleUitDienst = async () => {
    if (!uitDienstUser || isUitDienstBezig) return;
    await voerUitDienstUit(uitDienstUser, uitDienstReden.trim());
  };

  return {
    openUitDienst, uitDienstUser, sluitUitDienst, uitDienstVuil, handleUitDienst, uitDienstToestellen,
    uitDienstToekomst, uitDienstReden, setUitDienstReden, isUitDienstBezig,
  };
}
