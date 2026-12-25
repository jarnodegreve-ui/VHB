import { useState } from 'react';
import type { User } from '../../types';
import { useSort, useTabelVoorkeur } from '../Table';
import { useQueryParam } from '../../app/router';
import { ToestellenTelling } from './Gebruikersstatus';
import { type Gebruikersstatus } from './useGebruikersstatus';

/** Uitschakelbare kolommen van de gebruikerstabel (Medewerker en Acties blijven altijd). */
const KOLOMMEN = [
  { key: 'status', label: 'Status' },
  { key: 'meldingen', label: 'Meldingen' },
  { key: 'laatst', label: 'Laatst actief' },
  { key: 'sessies', label: 'Toestellen' },
] as const;

export function useGebruikerslijst(
  currentUser: User, isProtectedAdmin: (user: User) => boolean,
  { toestellenStaat, toestellenPerUser }: Gebruikersstatus,
) {
  const [roleFilter, setRoleFilter] = useState<'all' | 'chauffeur' | 'planner' | 'admin'>('all');
  // Uitrol-filter: toon alleen wie nog nooit inlogde (idee 47).
  const [alleenNooitIn, setAlleenNooitIn] = useState(false);
  // Planning-filter: toon alleen chauffeurs die nergens in de matrix staan.
  const [alleenNietInPlanning, setAlleenNietInPlanning] = useState(false);
  // Naam-zoekveld: met 42 accounts is scrollen traag; zoeken is de kortste weg.
  // De zoekterm staat in de URL (?zoek=…): een refresh of gedeelde link
  // behoudt de zoekopdracht.
  const [userSearch, setUserSearch] = useQueryParam('zoek');
  // Rijdichtheid + kolomkeuze, onthouden per toestel.
  const voorkeur = useTabelVoorkeur('gebruikers', KOLOMMEN);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const sort = useSort<'naam' | 'status' | 'meldingen' | 'laatst' | 'sessies'>('naam');

  const toestellenTelling = (u: User) => (
    <ToestellenTelling toestellenStaat={toestellenStaat} aantal={toestellenPerUser.get(String(u.id)) ?? 0} />
  );

  // --- Bulk-acties: pauzeren/activeren/verwijderen. Beschermd tegen het
  //     raken van jezelf, het 'beheerder'-account of de laatste actieve admin.
  const isBulkProtected = (u: User) => isProtectedAdmin(u) || u.id === currentUser.id || u.name.toLowerCase() === 'beheerder';
  const clearSelection = () => setSelectedIds(new Set());

  return {
    userSearch, setUserSearch, voorkeur, roleFilter, setRoleFilter, alleenNooitIn, setAlleenNooitIn,
    alleenNietInPlanning, setAlleenNietInPlanning, selectedIds, setSelectedIds, clearSelection, sort,
    isBulkProtected, toestellenTelling,
  };
}
