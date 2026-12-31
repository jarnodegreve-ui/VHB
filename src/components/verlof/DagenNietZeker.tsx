import { useLaadfouten } from '../../app/collectieStaat';
import { cn } from '../../lib/ui';

/** Eén zin bij een aantal verlofdagen of een saldo, alleen als de extra vrije dagen
 *  van de beheerder niet konden laden: die dagen tellen dan mee terwijl dat niet hoort. */
export function DagenNietZeker({ className }: { className?: string }) {
  return useLaadfouten('feestdagen').mist('feestdagen')
    ? <p className={cn('text-xs font-medium text-amber-800', className)}>De extra vrije dagen konden niet laden, het aantal dagen is niet zeker.</p>
    : null;
}
