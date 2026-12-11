import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { Toast, ToastOpties } from '../components/ToastStack';
import type { User, View } from '../types';
import { deviceHeaders } from '../lib/device';
import { laatSchrijffout } from '../lib/foutenLui';
import { fetchPushPublicKey, hersyncPushSubscription, isPushSupported, leesAbonnement, neemPushAan, onthoudPushAan, subscribeToPush, unsubscribeFromPush } from '../lib/push';
import { routeUitUrl } from './router';

type ShowToast = (message: string, tone: Toast['tone'], action?: Toast['action'], opties?: ToastOpties) => void;

/**
 * Push-notificaties: de VAPID-sleutel van de server, de schakelaar en het
 * abonnement van dit toestel. Tot 07-10 stond dit in App.tsx (stap 3 van de
 * splitsing); de code is verplaatst, niet herschreven. `resetPush` is wat
 * App bij het wissen van de accountstaat deed (`setPushEnabled(false)`).
 */
export function usePush({ currentUser, session, showToast }: {
  currentUser: User | null;
  session: Session | null;
  showToast: ShowToast;
}) {
  // Push-notificaties: key=null betekent dat de server geen VAPID-keys heeft
  // (feature uit) — de knop verschijnt dan niet.
  const [pushPublicKey, setPushPublicKey] = useState<string | null>(null);
  const [pushEnabled, setPushEnabled] = useState(false);
  // De knop van de melding over een weggevallen abonnement (zie onder).
  const aanzetten = useRef(() => {});
  // Een tweede tik terwijl de eerste nog loopt, start geen tweede abonnement.
  const bezig = useRef(false);

  useEffect(() => {
    if (!currentUser || !session?.access_token || !isPushSupported()) return;
    let cancelled = false;
    const gebruiker = currentUser.id;
    const headers = { Authorization: `Bearer ${session.access_token}`, ...deviceHeaders() };
    // De sleutel van de server, zodra ze binnen is: zonder sleutel staat push
    // serverzijde uit en is er geen weg terug om aan te bieden.
    let sleutel: string | null = null;
    // Het abonnement is zeker weg terwijl push hier voor deze gebruiker
    // aanstond (controle 09-12, nr. 3). Eén melding met de weg terug; de
    // markering gaat pas mee als de melding er echt komt. Wie zelf uitzette
    // of afmeldde, heeft geen markering meer en krijgt niets.
    const meldWeggevallen = () => {
      if (!sleutel || !neemPushAan(gebruiker)) return;
      showToast('Meldingen staan niet meer aan op dit toestel.', 'info', { label: 'Opnieuw aanzetten', run: () => aanzetten.current() }, { duurMs: 10000 });
    };
    (async () => {
      const key = await fetchPushPublicKey(headers);
      if (cancelled) return;
      sleutel = key;
      setPushPublicKey(key);
      if (key) {
        const existing = await leesAbonnement();
        if (cancelled) return;
        // Geen abonnement meer terwijl de schakelaar aan stond → de schakelaar
        // toont eerlijk "uit", met de melding erbij. Kon de browser het niet
        // lezen (`undefined`), dan geen melding: dat is geen bewijs.
        setPushEnabled(Boolean(existing));
        if (existing === null) meldWeggevallen();
        // Wél een abonnement: de markering (ook voor wie push aanzette vóór
        // ze bestond) en hooguit 1× per 24 u opnieuw registreren, zodat een
        // rij die de server na een 410 wiste terugkomt (nr. 8).
        if (existing) {
          onthoudPushAan(gebruiker);
          void hersyncPushSubscription(existing, headers);
        }
      }
    })();
    // De service worker meldt een vervangen abonnement (pushsubscriptionchange
    // in sw.js); hij heeft zelf geen token, dus de app registreert het.
    const onBericht = (event: MessageEvent) => {
      if (event.data?.type !== 'PUSH_SUBSCRIPTION_CHANGED') return;
      const sub = event.data.subscription as PushSubscriptionJSON | null;
      if (!sub?.endpoint) {
        setPushEnabled(false);
        meldWeggevallen();
        return;
      }
      void hersyncPushSubscription(sub, headers, { force: true }).then((ok) => {
        if (!ok) return;
        setPushEnabled(true);
        onthoudPushAan(gebruiker);
      });
    };
    const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
    sw?.addEventListener('message', onBericht);
    return () => {
      cancelled = true;
      sw?.removeEventListener('message', onBericht);
    };
  }, [currentUser?.id, session?.access_token]);

  const togglePush = async () => {
    if (!pushPublicKey || !session?.access_token || bezig.current) return;
    bezig.current = true;
    try {
      const headers = { Authorization: `Bearer ${session.access_token}`, ...deviceHeaders() };
      if (pushEnabled) {
        await unsubscribeFromPush(headers);
        setPushEnabled(false);
        showToast('Meldingen uitgeschakeld.', 'info');
        return;
      }
      const result = await subscribeToPush(pushPublicKey, headers);
      if (result === 'subscribed') {
        setPushEnabled(true);
        if (currentUser) onthoudPushAan(currentUser.id);
        showToast('Meldingen ingeschakeld, je krijgt voortaan een seintje bij planning, verlof en dienstruil.', 'success');
      } else if (result === 'denied') {
        showToast('Meldingen geweigerd, sta notificaties toe in je browserinstellingen en probeer opnieuw.', 'info');
      } else {
        laatSchrijffout('Meldingen inschakelen', undefined, (tekst) => showToast(tekst, 'error', { label: 'Opnieuw proberen', run: () => void togglePush() }));
      }
    } finally {
      bezig.current = false;
    }
  };

  // De knop werkt met de stand van het moment van de tik: toen de melding
  // verscheen, stond de sleutel nog niet in de state. Hij zet alleen aan,
  // nooit uit (stond het intussen weer aan, dan doet hij niets).
  aanzetten.current = () => { if (!pushEnabled) void togglePush(); };

  const resetPush = () => setPushEnabled(false);

  return { pushPublicKey, pushEnabled, togglePush, resetPush };
}

/**
 * Tik op een melding terwijl het portaal al open staat: de service worker
 * stuurt een NAVIGATE-bericht (sw.js notificationclick) in plaats van het
 * venster te herladen, zodat een open formulier blijft staan.
 */
export function useMeldingNavigatie(navigeer: (view: View, opts?: { params?: readonly string[] }) => void) {
  // Deeplink terwijl het portaal al open staat: de service worker stuurt bij
  // een tik op een melding een NAVIGATE-bericht i.p.v. het venster te
  // herladen (zie sw.js notificationclick) — een open formulier blijft zo
  // staan. Onbekende views negeren; de rol-guard doet de rest.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== 'NAVIGATE') return;
      const route = routeUitUrl(String(event.data.url ?? ''));
      if (route) navigeer(route.view, { params: route.params });
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigeer]);
}
