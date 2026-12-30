import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DatePicker } from './DatePicker';
import { MaandInput } from './MaandInput';
import { Field, DateInput } from './Field';
import { Formulier } from './Formulier';
import { isoNaarDmj, vandaagIso } from '../lib/kalender';

/**
 * Het typbare datumveld (datumtranche PR 1, 23-09): de gebruiker ziet en typt
 * dd/mm/jjjj, het veld geeft ISO door, pas bij blur, Enter of een keuze in de
 * kalender. De parser zelf staat in src/lib/kalender.test.ts.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Na sluiten blijft de dialoog nog even staan voor de exit-animatie
// (AnimatePresence): wachten tot hij echt weg is.
const wachtTotDicht = () => vi.waitFor(() => expect(dialoog()).toBeNull());
afterEach(() => { document.body.innerHTML = ''; });

const klik = (el: Element | null | undefined) => {
  if (!el) throw new Error('element ontbreekt');
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
};
const toets = (el: Element, key: string, extra: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
  el.dispatchEvent(e);
  return e;
};
/** Typen zoals React het ziet: waarde zetten via de native setter + input-event (ook voor plakken). */
const typ = (el: HTMLInputElement, tekst: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, tekst);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
const dialoog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const cel = (iso: string) => document.querySelector<HTMLButtonElement>(`[data-iso="${iso}"]`);
const veld = (c: HTMLElement, id = 'd') => c.querySelector<HTMLInputElement>(`input#${id}`)!;
const kalenderKnop = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('button[aria-label="Kalender openen"]')!;
const fout = (c: HTMLElement) => c.querySelector('[role="alert"]')?.textContent ?? null;

function Harnas({ onChange, start = '2026-09-08', min, max }: { onChange: (v: string) => void; start?: string; min?: string; max?: string }) {
  const [v, setV] = useState(start);
  return <DatePicker id="d" value={v} min={min} max={max} onChange={(n) => { setV(n); onChange(n); }} aria-label="Datum" />;
}

async function monteer(ui: React.ReactElement): Promise<{ root: Root; container: HTMLElement }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(ui); });
  return { root, container };
}

describe('DatePicker, typen', () => {
  it('toont de waarde als dd/mm/jjjj en geeft een getypte datum als ISO door bij blur', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<Harnas onChange={onChange} />);
    const el = veld(container);
    expect(el.value).toBe('08/09/2026');
    expect(el.getAttribute('placeholder')).toBe('dd/mm/jjjj');
    expect(el.getAttribute('inputmode')).toBe('numeric');
    el.focus();
    await act(async () => { typ(el, '23/09/2026'); });
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => { el.blur(); });
    expect(onChange).toHaveBeenCalledWith('2026-09-23');
    expect(el.value).toBe('23/09/2026');
    expect(el.getAttribute('data-datum')).toBe('2026-09-23');
    await act(async () => { root.unmount(); });
  });

  it('Enter bevestigt; acht cijfers zonder scheiding (iPhone-klavier) worden netjes dd/mm/jjjj', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<Harnas onChange={onChange} />);
    const el = veld(container);
    el.focus();
    await act(async () => { typ(el, '01102026'); });
    let e!: KeyboardEvent;
    await act(async () => { e = toets(el, 'Enter'); });
    expect(e.defaultPrevented).toBe(false);
    expect(onChange).toHaveBeenCalledWith('2026-10-01');
    expect(el.value).toBe('01/10/2026');
    await act(async () => { root.unmount(); });
  });

  it('onvolledige invoer blijft staan zonder fout; pas bij blur verschijnt de fout en gaat er niets door', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<Harnas onChange={onChange} />);
    const el = veld(container);
    el.focus();
    await act(async () => { typ(el, '23/0'); });
    expect(el.value).toBe('23/0');
    expect(fout(container)).toBeNull();
    expect(el.getAttribute('aria-invalid')).toBeNull();
    await act(async () => { el.blur(); });
    expect(onChange).not.toHaveBeenCalled();
    expect(el.value).toBe('23/0');
    expect(fout(container)).toBe('Gebruik dd/mm/jjjj, bijvoorbeeld 23/09/2026.');
    expect(el.getAttribute('aria-invalid')).toBe('true');
    expect(el.getAttribute('aria-describedby')).toBe(container.querySelector('[role="alert"]')!.id);
    // Verder typen haalt de fout weg tot de volgende bevestiging.
    el.focus();
    await act(async () => { typ(el, '23/09/2026'); });
    expect(fout(container)).toBeNull();
    await act(async () => { root.unmount(); });
  });

  it('30/02 en 29/02 buiten een schrikkeljaar worden geweigerd, 29/02/2028 niet', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<Harnas onChange={onChange} />);
    const el = veld(container);
    for (const [tekst, verwacht] of [['30/02/2026', 'Die dag bestaat niet.'], ['29/02/2027', 'Die dag bestaat niet.'], ['12/13/2026', 'Die maand bestaat niet.']] as const) {
      el.focus();
      await act(async () => { typ(el, tekst); });
      await act(async () => { el.blur(); });
      expect(fout(container)).toBe(verwacht);
    }
    expect(onChange).not.toHaveBeenCalled();
    el.focus();
    await act(async () => { typ(el, '29/02/2028'); });
    await act(async () => { el.blur(); });
    expect(onChange).toHaveBeenCalledWith('2028-02-29');
    await act(async () => { root.unmount(); });
  });

  it('Enter op een ongeldige datum dient niet in', async () => {
    const { root, container } = await monteer(<Harnas onChange={() => {}} />);
    const el = veld(container);
    el.focus();
    await act(async () => { typ(el, '31/04/2026'); });
    let e!: KeyboardEvent;
    await act(async () => { e = toets(el, 'Enter'); });
    expect(e.defaultPrevented).toBe(true);
    expect(fout(container)).toBe('Die dag bestaat niet.');
    await act(async () => { root.unmount(); });
  });

  it('min/max gelden ook voor typen', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<Harnas onChange={onChange} min="2026-09-05" max="2026-09-20" />);
    const el = veld(container);
    el.focus();
    await act(async () => { typ(el, '04/09/2026'); });
    await act(async () => { el.blur(); });
    expect(fout(container)).toBe('Vroegst 05/09/2026.');
    el.focus();
    await act(async () => { typ(el, '21/09/2026'); });
    await act(async () => { el.blur(); });
    expect(fout(container)).toBe('Uiterlijk 20/09/2026.');
    expect(onChange).not.toHaveBeenCalled();
    el.focus();
    await act(async () => { typ(el, '20/09/2026'); });
    await act(async () => { el.blur(); });
    expect(onChange).toHaveBeenCalledWith('2026-09-20');
    await act(async () => { root.unmount(); });
  });

  it('leegmaken geeft een lege waarde door', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<Harnas onChange={onChange} />);
    const el = veld(container);
    el.focus();
    await act(async () => { typ(el, ''); });
    await act(async () => { el.blur(); });
    expect(onChange).toHaveBeenCalledWith('');
    await act(async () => { root.unmount(); });
  });

  it('een waarde van buiten (formulier gereset) komt in het veld', async () => {
    function Buiten() {
      const [v, setV] = useState('2026-09-08');
      return <><DatePicker id="d" value={v} onChange={setV} aria-label="Datum" /><button type="button" id="reset" onClick={() => setV('2026-12-24')}>reset</button></>;
    }
    const { root, container } = await monteer(<Buiten />);
    await act(async () => { klik(container.querySelector('#reset')); });
    expect(veld(container).value).toBe('24/12/2026');
    await act(async () => { root.unmount(); });
  });
});

describe('DatePicker, kalender', () => {
  it('de kalenderknop opent de dialoog, een keuze vult het veld en geeft ISO door, focus terug in het veld', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<Harnas onChange={onChange} />);
    const knop = kalenderKnop(container);
    expect(knop.getAttribute('aria-haspopup')).toBe('dialog');
    expect(knop.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { klik(knop); });
    expect(knop.getAttribute('aria-expanded')).toBe('true');
    // Maandkop + geselecteerde dag + raster van 42 cellen dat op maandag begint.
    expect(dialoog()!.textContent).toContain('September 2026');
    expect(cel('2026-09-08')!.getAttribute('aria-selected')).toBe('true');
    expect(document.querySelectorAll('[data-iso]')).toHaveLength(42);
    expect(document.querySelector('[data-iso]')!.getAttribute('data-iso')).toBe('2026-08-31');
    expect(document.activeElement).toBe(cel('2026-09-08'));
    await act(async () => { klik(cel('2026-09-15')); });
    expect(onChange).toHaveBeenCalledWith('2026-09-15');
    expect(veld(container).value).toBe('15/09/2026');
    expect(document.activeElement).toBe(veld(container));
    await wachtTotDicht();
    await act(async () => { root.unmount(); });
  });

  it('opent op de getypte datum, niet op de oude waarde', async () => {
    const { root, container } = await monteer(<Harnas onChange={() => {}} />);
    const el = veld(container);
    el.focus();
    await act(async () => { typ(el, '02/03/2027'); });
    await act(async () => { toets(el, 'ArrowDown'); });
    expect(dialoog()!.textContent).toContain('Maart 2027');
    expect(document.activeElement).toBe(cel('2027-03-02'));
    await act(async () => { toets(dialoog()!, 'Escape'); });
    await wachtTotDicht();
    await act(async () => { root.unmount(); });
  });

  it('toetsenbord: pijlen, PageDown, Enter kiest, Esc sluit met de focus terug in het veld', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<Harnas onChange={onChange} />);
    const el = veld(container);
    el.focus();
    await act(async () => { toets(el, 'ArrowDown'); });
    const d = dialoog()!;
    await act(async () => { toets(d, 'ArrowRight'); });
    expect(document.activeElement).toBe(cel('2026-09-09'));
    await act(async () => { toets(d, 'ArrowDown'); });
    expect(document.activeElement).toBe(cel('2026-09-16'));
    await act(async () => { toets(d, 'PageDown'); });
    expect(d.textContent).toContain('Oktober 2026');
    expect(document.activeElement).toBe(cel('2026-10-16'));
    await act(async () => { toets(d, 'Home'); });
    expect(document.activeElement).toBe(cel('2026-10-12'));
    await act(async () => { toets(d, 'Escape'); });
    expect(document.activeElement).toBe(el);
    await wachtTotDicht();
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => { toets(el, 'ArrowDown'); });
    await act(async () => { toets(dialoog()!, 'ArrowLeft'); });
    await act(async () => { klik(document.activeElement); });
    expect(onChange).toHaveBeenCalledWith('2026-09-07');
    await act(async () => { root.unmount(); });
  });

  it('min/max: dagen buiten het bereik zijn uitgeschakeld, Wissen maakt leeg', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<Harnas onChange={onChange} min="2026-09-05" max="2026-09-20" />);
    await act(async () => { klik(kalenderKnop(container)); });
    expect(cel('2026-09-04')!.disabled).toBe(true);
    expect(cel('2026-09-05')!.disabled).toBe(false);
    expect(cel('2026-09-21')!.disabled).toBe(true);
    await act(async () => { klik(cel('2026-09-04')); });
    expect(onChange).not.toHaveBeenCalled();
    const wissen = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Wissen')!;
    await act(async () => { klik(wissen); });
    expect(onChange).toHaveBeenCalledWith('');
    expect(veld(container).value).toBe('');
    await act(async () => { root.unmount(); });
  });

  it('onder 640 px opent de kalender als sheet met cellen van 44 px', async () => {
    const breedte = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    try {
      const { root, container } = await monteer(<Harnas onChange={() => {}} />);
      await act(async () => { klik(kalenderKnop(container)); });
      const sheet = dialoog()!;
      expect(sheet.className).toContain('inset-x-0');
      expect(sheet.getAttribute('aria-modal')).toBe('true');
      const klassen = cel('2026-09-08')!.className.split(' ');
      expect(klassen).toEqual(expect.arrayContaining(['h-11', 'w-11', 'sm:pointer-fine:h-9', 'sm:pointer-fine:w-9']));
      await act(async () => { root.unmount(); });
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: breedte });
    }
  });
});

describe('DatePicker wisbaar={false} (navigatievelden, PR 3)', () => {
  function Nav({ onChange, start = '2020-01-15', max }: { onChange: (v: string) => void; start?: string; max?: string }) {
    const [v, setV] = useState(start);
    return <DatePicker id="d" value={v} max={max} wisbaar={false} onChange={(n) => { setV(n); onChange(n); }} aria-label="Dag" />;
  }
  const status = (c: HTMLElement) => c.querySelector('[role="status"]')?.textContent ?? null;

  it('leegmaken: de laatst gecommitte (historische) datum komt terug, nooit vandaag; geen Wissen in de kalender', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<Nav onChange={onChange} />);
    const el = veld(container);
    el.focus();
    await act(async () => { typ(el, ''); });
    expect(el.value).toBe('');
    await act(async () => { el.blur(); });
    expect(onChange).not.toHaveBeenCalled();
    expect(el.value).toBe('15/01/2020');
    expect(fout(container)).toBeNull();
    expect(status(container)).toBeNull();
    await act(async () => { klik(kalenderKnop(container)); });
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'Wissen')).toBe(false);
    await act(async () => { root.unmount(); });
  });

  it('een onbestaande of te late datum: de vorige datum komt terug met een korte uitleg, het veld toont wat actief is', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<Nav onChange={onChange} start="2026-09-08" max="2026-09-20" />);
    const el = veld(container);
    el.focus();
    await act(async () => { typ(el, '31/02/2026'); });
    let e!: KeyboardEvent;
    await act(async () => { e = toets(el, 'Enter'); });
    expect(e.defaultPrevented).toBe(true);
    expect(el.value).toBe('08/09/2026');
    expect(el.getAttribute('aria-invalid')).toBeNull();
    expect(status(container)).toBe('Die dag bestaat niet. De vorige datum blijft staan.');
    el.focus();
    await act(async () => { typ(el, '25/09/2026'); });
    expect(status(container)).toBeNull();
    await act(async () => { el.blur(); });
    expect(el.value).toBe('08/09/2026');
    expect(status(container)).toBe('Uiterlijk 20/09/2026. De vorige datum blijft staan.');
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => { root.unmount(); });
  });

  it('maxMelding: een datum na max zegt de regel van het scherm, de vorige datum blijft', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<DatePicker id="d" value="2026-09-22" max="2026-09-23" maxMelding="Enkel tot en met vandaag." wisbaar={false} onChange={onChange} aria-label="Dag" />);
    const el = veld(container);
    el.focus();
    await act(async () => { typ(el, '24/09/2026'); });
    await act(async () => { el.blur(); });
    expect(el.value).toBe('22/09/2026');
    expect(status(container)).toBe('Enkel tot en met vandaag. De vorige datum blijft staan.');
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => { root.unmount(); });
  });

  it('een geldige datum gaat gewoon door', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<Nav onChange={onChange} start="2026-09-08" />);
    const el = veld(container);
    el.focus();
    await act(async () => { typ(el, '10/09/2026'); });
    await act(async () => { el.blur(); });
    expect(onChange).toHaveBeenCalledWith('2026-09-10');
    expect(el.value).toBe('10/09/2026');
    await act(async () => { root.unmount(); });
  });
});

describe('DatePicker in formulieren', () => {
  it('required: een leeg veld blokkeert de native validatie; FormData draagt de ISO-waarde', async () => {
    const leeg = await monteer(<form><DatePicker id="d" name="datum" required value="" onChange={() => {}} aria-label="Datum" /></form>);
    expect(leeg.container.querySelector('form')!.checkValidity()).toBe(false);
    await act(async () => { leeg.root.unmount(); });

    const gevuld = await monteer(<form><DatePicker id="e" name="datum" required value="2026-09-08" onChange={() => {}} aria-label="Datum" /></form>);
    const form = gevuld.container.querySelector('form')!;
    expect(form.checkValidity()).toBe(true);
    expect(new FormData(form).get('datum')).toBe('2026-09-08');
    await act(async () => { gevuld.root.unmount(); });
  });

  it('Formulier dient niet in zolang de getypte datum ongeldig is (geen stille oude waarde)', async () => {
    const onVerstuur = vi.fn();
    function Form() {
      const [v, setV] = useState('2026-09-08');
      return (
        <Formulier noValidate onVerstuur={() => onVerstuur(v)}>
          <DatePicker id="d" value={v} onChange={setV} aria-label="Datum" />
          <button type="submit">Opslaan</button>
        </Formulier>
      );
    }
    const { root, container } = await monteer(<Form />);
    const el = veld(container);
    const form = container.querySelector('form')!;
    el.focus();
    await act(async () => { typ(el, '31/02/2026'); });
    await act(async () => { el.blur(); });
    await act(async () => { form.requestSubmit(); });
    expect(onVerstuur).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(el);
    el.focus();
    await act(async () => { typ(el, '28/02/2026'); });
    await act(async () => { el.blur(); });
    await act(async () => { form.requestSubmit(); });
    expect(onVerstuur).toHaveBeenCalledWith('2026-02-28');
    await act(async () => { root.unmount(); });
  });

  it('DateInput in een Field: label, hint en fout hangen aan het tekstveld', async () => {
    const { root, container } = await monteer(
      <Field label="Van" error="Kies een datum." htmlFor="van">
        {({ id, describedBy, invalid }) => <DateInput id={id} aria-describedby={describedBy} invalid={invalid} value="" onChange={() => {}} />}
      </Field>,
    );
    const el = veld(container, 'van');
    expect(container.querySelector('label')!.getAttribute('for')).toBe('van');
    expect(el.getAttribute('aria-invalid')).toBe('true');
    expect(el.getAttribute('aria-describedby')).toBe('van-fout');
    expect(container.querySelector('#van-fout')!.textContent).toBe('Kies een datum.');
    await act(async () => { root.unmount(); });
  });
});

describe('open dag- en maandkiezers bij vouwen', () => {
  it('houdt de popover binnen een laag venster als hij boven én onder het veld te weinig plaats heeft', async () => {
    const hoogte = window.innerHeight;
    const { root, container } = await monteer(<DatePicker value="2026-09-08" onChange={() => {}} />);
    try {
      const trigger = kalenderKnop(container);
      vi.spyOn(trigger.parentElement!, 'getBoundingClientRect').mockReturnValue(new DOMRect(80, 150, 250, 44));
      await act(async () => { klik(trigger); });
      const d = dialoog()!;
      Object.defineProperty(d, 'offsetHeight', { configurable: true, value: 330 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 368 });
      await act(async () => { window.dispatchEvent(new Event('resize')); });
      expect(d.style.top).toBe('30px');
      expect(d.style.left).toBe('80px');
    } finally {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: hoogte });
      await act(async () => { root.unmount(); });
    }
  });

  it.each(['dag', 'maand'] as const)('%s houdt de cursor, ongewijzigde waarde en één terugstap', async (soort) => {
    const breedte = window.innerWidth;
    function wijzigBreedte(px: number) {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: px });
      window.dispatchEvent(new Event('resize'));
    }
    const kies = vi.fn();
    const dag = soort === 'dag';
    const { root, container } = await monteer(dag
      ? <DatePicker value="2026-09-08" onChange={kies} />
      : <MaandInput value="2026-09" onChange={kies} />);
    try {
      wijzigBreedte(669);
      await act(async () => { klik(container.querySelector('button')); });
      const openKiezer = dialoog()!;
      await act(async () => { toets(openKiezer, 'ArrowRight'); });
      const cursor = openKiezer.querySelector(dag ? '[data-iso="2026-09-09"]' : '[data-maand="2026-10"]');
      expect(cursor).toBeTruthy();
      const terugstap = history.state.vhbOverlay;
      expect(terugstap).toBeTruthy();

      for (const px of [594, 951]) {
        await act(async () => { wijzigBreedte(px); });
        expect(dialoog()).toBe(openKiezer);
        expect(openKiezer.getAttribute('aria-modal')).toBe(px < 640 ? 'true' : null);
        expect(document.activeElement).toBe(cursor);
        expect(history.state.vhbOverlay).toBe(terugstap);
        expect(kies).not.toHaveBeenCalled();
      }
      await act(async () => { klik(cursor); });
      expect(kies).toHaveBeenCalledExactlyOnceWith(dag ? '2026-09-09' : '2026-10');
    } finally {
      await act(async () => { root.unmount(); });
      wijzigBreedte(breedte);
    }
  });
});

/**
 * Punt 150 (30-12): wie een datum typte en daarna langs de kalenderknop of de
 * kalender het veld verliet zonder te kiezen, zag de nieuwe datum staan
 * terwijl het formulier de oude bewaarde. De focus gaat hier uitdrukkelijk mee
 * zoals in een echte browser: een klik in jsdom verplaatst hem niet.
 */
describe('een getypte datum gaat nooit stil verloren', () => {
  const OUD = '2026-09-08';
  const naar = (el: HTMLElement) => act(async () => { el.focus(); });
  const tik = async (el: HTMLElement) => {
    await act(async () => { el.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    await naar(el);
    await act(async () => { klik(el); });
  };
  /** Naast het veld en de kalender: de focus gaat nergens heen, zoals een klik op de pagina. */
  const ernaast = async () => {
    await act(async () => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    await act(async () => { (document.activeElement as HTMLElement | null)?.blur(); });
  };
  const terugknop = async () => {
    await act(async () => { window.history.back(); });
    await wachtTotDicht();
  };
  const knopMet = (tekst: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === tekst)!;

  type Soort = { soort: 'dag' | 'maand'; oud: string; oudTekst: string; tekst: string; waarde: string; half: string; halfFout: string; keuze: string; keuzeTekst: string; knop: string };
  const DAG: Soort = { soort: 'dag', oud: OUD, oudTekst: '08/09/2026', tekst: '23/09/2026', waarde: '2026-09-23', half: '23/0', halfFout: 'Gebruik dd/mm/jjjj, bijvoorbeeld 23/09/2026.', keuze: '[data-iso="2026-09-15"]', keuzeTekst: '15/09/2026', knop: 'Kalender openen' };
  const MAAND: Soort = { soort: 'maand', oud: '2026-09', oudTekst: '09/2026', tekst: '11/2026', waarde: '2026-11', half: '11/20', halfFout: 'Gebruik mm/jjjj, bijvoorbeeld 09/2026.', keuze: '[data-maand="2026-10"]', keuzeTekst: '10/2026', knop: 'Maand kiezen' };

  /** Een formulier met het veld, een tweede veld en Opslaan; `onVerstuur` krijgt wat er bewaard zou worden. */
  async function formulier(s: Soort, extra: { wisbaar?: boolean; start?: string } = {}) {
    const onChange = vi.fn();
    const onVerstuur = vi.fn();
    function Form() {
      const [v, setV] = useState(extra.start ?? s.oud);
      const props = { id: 'd', value: v, wisbaar: extra.wisbaar, onChange: (n: string) => { setV(n); onChange(n); }, 'aria-label': 'Datum' };
      return (
        <Formulier noValidate onVerstuur={() => onVerstuur(v)}>
          {s.soort === 'dag' ? <DatePicker {...props} /> : <MaandInput {...props} />}
          <input id="ander" />
          <button type="submit">Opslaan</button>
        </Formulier>
      );
    }
    const { root, container } = await monteer(<Form />);
    const el = veld(container);
    const knop = container.querySelector<HTMLButtonElement>(`button[aria-label="${s.knop}"]`)!;
    return {
      root, container, el, knop, onChange, onVerstuur,
      ander: container.querySelector<HTMLInputElement>('#ander')!,
      typ: async (tekst: string) => { await naar(el); await act(async () => { typ(el, tekst); }); },
      opslaan: () => tik(knopMet('Opslaan')),
    };
  }
  type F = Awaited<ReturnType<typeof formulier>>;
  const viaPijl = (f: F) => act(async () => { toets(f.el, 'ArrowDown'); });

  const WEGEN: [string, (f: F) => Promise<void>][] = [
    ['kalenderknop, dan Escape', async (f) => { await tik(f.knop); await act(async () => { toets(document.activeElement!, 'Escape'); }); }],
    ['kalenderknop, dan nog eens de knop', async (f) => { await tik(f.knop); await tik(f.knop); }],
    ['kalenderknop, dan een klik ernaast', async (f) => { await tik(f.knop); await ernaast(); }],
    ['kalenderknop, dan de terugknop', async (f) => { await tik(f.knop); await terugknop(); }],
    ['kalenderknop, en meteen Opslaan met de kalender nog open', async (f) => { await tik(f.knop); }],
    ['Tab langs de kalenderknop naar het volgende veld', async (f) => { await naar(f.knop); await naar(f.ander); }],
    ['pijl omlaag, dan een klik ernaast', async (f) => { await viaPijl(f); await ernaast(); }],
    ['pijl omlaag, dan de terugknop', async (f) => { await viaPijl(f); await terugknop(); }],
    ['pijl omlaag, dan Escape (terug in het veld)', async (f) => { await viaPijl(f); await act(async () => { toets(document.activeElement!, 'Escape'); }); }],
  ];

  describe.each([DAG, MAAND])('$soort', (s) => {
    it.each(WEGEN)('%s: het formulier bewaart wat er staat, en het veld geeft één keer door', async (_, weg) => {
      const f = await formulier(s);
      await f.typ(s.tekst);
      await weg(f);
      await f.opslaan();
      expect(f.el.value).toBe(s.tekst);
      expect(f.onVerstuur.mock.calls).toEqual([[s.waarde]]);
      expect(f.onChange.mock.calls).toEqual([[s.waarde]]);
      await act(async () => { f.root.unmount(); });
    });

    // De laatste weg eindigt in het veld zelf: daar is het gewoon verder typen.
    it.each(WEGEN.slice(0, -1))('%s, met een halve datum: de fout staat er en Opslaan gaat niet door', async (_, weg) => {
      const f = await formulier(s);
      await f.typ(s.half);
      await weg(f);
      await f.opslaan();
      expect(f.el.value).toBe(s.half);
      expect(fout(f.container)).toBe(s.halfFout);
      expect(f.onChange).not.toHaveBeenCalled();
      expect(f.onVerstuur).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(f.el);
      await act(async () => { f.root.unmount(); });
    });

    it('zolang iemand in het veld, op de knop of in de kalender is, staat er geen fout en gaat er niets door', async () => {
      const f = await formulier(s);
      await f.typ(s.half);
      await naar(f.knop);
      expect(fout(f.container)).toBeNull();
      await naar(f.el);
      await naar(f.knop);
      await act(async () => { klik(f.knop); });
      expect(dialoog()!.contains(document.activeElement)).toBe(true);
      await act(async () => { toets(document.activeElement!, 'ArrowRight'); });
      await naar(f.el);
      expect(fout(f.container)).toBeNull();
      expect(f.onChange).not.toHaveBeenCalled();
      // Pijl omlaag en Escape: terug in het veld, dus verder typen zonder fout.
      await act(async () => { toets(f.el, 'Escape'); });
      await wachtTotDicht();
      await naar(f.el);
      await viaPijl(f);
      await act(async () => { toets(document.activeElement!, 'Escape'); });
      expect(document.activeElement).toBe(f.el);
      await act(async () => { f.root.unmount(); });
    });

    it('een keuze in de kalender wint van wat er getypt stond, met één keer onChange', async () => {
      const f = await formulier(s);
      await f.typ(s.tekst);
      await tik(f.knop);
      await tik(document.querySelector<HTMLElement>(s.keuze)!);
      await wachtTotDicht();
      expect(document.activeElement).toBe(f.el);
      await f.opslaan();
      expect(f.onChange.mock.calls).toHaveLength(1);
      expect(f.el.value).toBe(s.keuzeTekst);
      expect(f.onVerstuur.mock.calls).toEqual(f.onChange.mock.calls);
      await act(async () => { f.root.unmount(); });
    });

    it('Wissen wint van wat er getypt stond, ook van een halve datum', async () => {
      for (const tekst of [s.tekst, s.half]) {
        const f = await formulier(s);
        await f.typ(tekst);
        await tik(f.knop);
        await tik(knopMet('Wissen'));
        await wachtTotDicht();
        await f.opslaan();
        expect(f.onChange.mock.calls).toEqual([['']]);
        expect(f.onVerstuur.mock.calls).toEqual([['']]);
        expect(f.el.value).toBe('');
        await act(async () => { f.root.unmount(); });
      }
    });

    it('niets getypt: de kalender openen en sluiten, of er met Tab langs lopen, geeft niets door', async () => {
      for (const [, weg] of WEGEN) {
        const f = await formulier(s);
        await naar(f.el);
        await weg(f);
        await f.opslaan();
        expect(f.onChange).not.toHaveBeenCalled();
        expect(f.onVerstuur.mock.calls).toEqual([[s.oud]]);
        await wachtTotDicht();
        await act(async () => { f.root.unmount(); });
      }
    });

    it('een veld dat altijd een datum heeft: geldig gaat één keer door, ongeldig zet de vorige terug met uitleg', async () => {
      for (const [, weg] of WEGEN.slice(0, -1)) {
        const f = await formulier(s, { wisbaar: false });
        await f.typ(s.tekst);
        await weg(f);
        await f.opslaan();
        expect(f.onChange.mock.calls).toEqual([[s.waarde]]);
        await wachtTotDicht();
        await act(async () => { f.root.unmount(); });

        const g = await formulier(s, { wisbaar: false });
        await g.typ(s.half);
        await weg(g);
        await g.opslaan();
        expect(g.el.value).toBe(s.oudTekst);
        expect(g.container.querySelector('[role="status"]')!.textContent).toContain('blijft staan.');
        expect(g.onChange).not.toHaveBeenCalled();
        await wachtTotDicht();
        await act(async () => { g.root.unmount(); });
      }
    });
  });

  it('Vandaag wint van wat er getypt stond; staat vandaag er al, dan gaat er niets door', async () => {
    const vandaag = vandaagIso();
    for (const start of [OUD, vandaag]) {
      const f = await formulier(DAG, { start });
      await f.typ('23/09/2027');
      await tik(f.knop);
      await tik(knopMet('Vandaag'));
      await wachtTotDicht();
      await f.opslaan();
      expect(f.onChange.mock.calls).toEqual(start === vandaag ? [] : [[vandaag]]);
      expect(f.onVerstuur.mock.calls).toEqual([[vandaag]]);
      expect(f.el.value).toBe(isoNaarDmj(vandaag));
      await act(async () => { f.root.unmount(); });
    }
  });

  it('getypt terwijl de kalender al open stond: het laatst getypte telt', async () => {
    const f = await formulier(DAG);
    await f.typ('20/09/2026');
    await tik(f.knop);
    await f.typ('23/09/2026');
    await naar(f.knop);
    await ernaast();
    await f.opslaan();
    expect(f.onVerstuur.mock.calls).toEqual([['2026-09-23']]);
    expect(f.onChange.mock.calls).toEqual([['2026-09-23']]);
    await act(async () => { f.root.unmount(); });
  });

  it('een aanroeper die de datum niet overneemt krijgt hem niet twee keer', async () => {
    const onChange = vi.fn();
    const { root, container } = await monteer(<><DatePicker id="d" value={OUD} onChange={onChange} aria-label="Datum" /><button type="button">Verder</button></>);
    await naar(veld(container));
    await act(async () => { typ(veld(container), '23/09/2026'); });
    await tik(kalenderKnop(container));
    await act(async () => { toets(document.activeElement!, 'Escape'); });
    expect(document.activeElement).toBe(kalenderKnop(container));
    await naar(knopMet('Verder'));
    expect(onChange.mock.calls).toEqual([['2026-09-23']]);
    await act(async () => { root.unmount(); });
  });

  it('een oude waarde buiten de grens geeft geen fout als je er alleen met Tab langs loopt', async () => {
    const { root, container } = await monteer(<><DatePicker id="d" value={OUD} min="2026-12-01" onChange={() => {}} aria-label="Datum" /><button type="button">Verder</button></>);
    await naar(veld(container));
    await naar(kalenderKnop(container));
    await naar(knopMet('Verder'));
    expect(fout(container)).toBeNull();
    await act(async () => { root.unmount(); });
  });

  it('klik op de kalenderknop terwijl je typt: de focus blijft in het veld tot de kalender er staat (Safari)', async () => {
    const { root, container } = await monteer(<Harnas onChange={() => {}} />);
    const druk = () => { const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true }); kalenderKnop(container).dispatchEvent(e); return e.defaultPrevented; };
    expect(druk()).toBe(false);
    await naar(veld(container));
    expect(druk()).toBe(true);
    await act(async () => { root.unmount(); });
  });
});
