import { ChevronRight } from 'lucide-react';
import { cnCard } from './keuzekaart';

type Props = {
  naam: string;
  context: string | null;
  gekozen: boolean;
  onKies: () => void;
};

/** Een collega in stap 2 van een ruilaanvraag: naam + één korte contextregel +
 *  chevron. Het scherm bepaalt wie er staat, in welke lijst, wat die regel zegt
 *  en wat een tik beslist. */
export function CollegaKaart({ naam, context, gekozen, onKies }: Props) {
  return (
    /* rauw: wizard-keuzekaart (naam + korte contextcode + chevron), eigen layout via cnCard */
    <button
      type="button"
      onClick={onKies}
      className={cnCard(gekozen)}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-md font-semibold text-slate-900">{naam}</span>
        {context && <span className="mt-0.5 block text-xs font-medium text-slate-500">{context}</span>}
      </span>
      <ChevronRight size={16} className="shrink-0 text-slate-300" aria-hidden="true" />
    </button>
  );
}
