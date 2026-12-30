import { lazy, Suspense, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EARLY_INPUT_SCRIPT } from '@/lib/earlyInput';
import { KeepEarlyInput } from './KeepEarlyInput';

const changes = vi.fn();
const left = vi.fn();

/** One form, its fields kept together in one object as most of ours are. */
function Form({ children }: { children?: ReactNode }) {
  const [form, setForm] = useState({
    from: '',
    to: '',
    name: 'Commute',
    days: false,
    kind: 'plan',
    note: '',
    flag: 'off',
  });
  const set = (change: Partial<typeof form>) => {
    changes(change);
    setForm({ ...form, ...change });
  };
  return (
    <form>
      <input aria-label="From" value={form.from} onChange={(e) => set({ from: e.target.value })} onBlur={left} />
      <input aria-label="To" value={form.to} onChange={(e) => set({ to: e.target.value })} />
      <input aria-label="Name" value={form.name} onChange={(e) => set({ name: e.target.value })} />
      <textarea aria-label="Note" value={form.note} onChange={(e) => set({ note: e.target.value })} />
      <input type="checkbox" aria-label="Days" checked={form.days} onChange={(e) => set({ days: e.target.checked })} />
      {['plan', 'known', 'tube'].map((kind) => (
        <input
          key={kind}
          type="radio"
          name="kind"
          aria-label={kind}
          checked={form.kind === kind}
          onChange={() => set({ kind })}
        />
      ))}
      <select aria-label="Flag" value={form.flag} onChange={(e) => set({ flag: e.target.value })}>
        <option>off</option>
        <option>rainbow</option>
      </select>
      <output>{JSON.stringify(form)}</output>
      {children}
    </form>
  );
}

const frame = () => act(async () => new Promise((resolve) => setTimeout(resolve, 40)));

describe('KeepEarlyInput', () => {
  let main: HTMLElement;
  let root: Root | undefined;
  const field = (name: string) =>
    main.querySelector<HTMLInputElement>(`[aria-label="${name}"]`) ?? expect.fail(`no ${name}`);
  const form = () => JSON.parse(main.querySelector('output')?.textContent ?? '') as Record<string, unknown>;
  /** Types as a browser does: React isn't told. */
  const type = (name: string, value: string) => {
    const input = field(name);
    input.focus();
    input.dispatchEvent(new Event('beforeinput', { bubbles: true }));
    const prototype = Object.getPrototypeOf(input) as object;
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const serve = (page: ReactNode) => {
    main.innerHTML = renderToString(page);
  };
  const hydrate = async (page: ReactNode) => {
    await act(async () => {
      root = hydrateRoot(main, page);
    });
    await frame();
  };
  const page = (
    <KeepEarlyInput>
      <Form />
    </KeepEarlyInput>
  );

  beforeEach(() => {
    changes.mockClear();
    left.mockClear();
    main = document.body.appendChild(Object.assign(document.createElement('main'), { id: 'main-content' }));
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the layout's inline script
    new Function(EARLY_INPUT_SCRIPT)();
  });
  afterEach(async () => {
    await act(async () => root?.unmount());
    root = undefined;
    main.remove();
    delete window.dsEarlyInput;
  });

  it('keeps every kind of field filled in before the page is live', async () => {
    serve(page);
    type('From', 'Leeds');
    type('To', 'York');
    type('Name', '');
    type('Note', 'By the door');
    field('Days').click();
    field('known').click();
    field('tube').click();
    const flag = main.querySelector('select') ?? expect.fail();
    flag.value = 'rainbow';
    flag.dispatchEvent(new Event('input', { bubbles: true }));
    await hydrate(page);
    const kept = {
      from: 'Leeds',
      to: 'York',
      name: '',
      note: 'By the door',
      days: true,
      kind: 'tube',
      flag: 'rainbow',
    };
    expect(form()).toEqual(kept);
    expect(field('From')).toHaveValue('Leeds');
    expect(field('Days')).toBeChecked();
    expect(field('tube')).toBeChecked();
    // Once each, and nothing left over.
    expect(changes).toHaveBeenCalledTimes(7);
    expect(window.dsEarlyInput?.fields.size).toBe(0);
  });

  it('leaves a field the person has moved on from, and not the one they are in', async () => {
    serve(page);
    type('From', 'Leeds');
    await hydrate(page);
    expect(document.activeElement).toBe(field('From'));
    expect(left).not.toHaveBeenCalled();
    await act(async () => root?.unmount());

    serve(page);
    type('From', 'Leeds');
    field('To').focus();
    await hydrate(page);
    expect(left).toHaveBeenCalledTimes(1);
  });

  it('says nothing of a field put back as it was, or not touched', async () => {
    serve(page);
    type('From', 'Lee');
    type('From', '');
    field('Days').click();
    field('Days').click();
    field('known').click();
    field('plan').click();
    await hydrate(page);
    expect(changes).not.toHaveBeenCalled();
  });

  it('adds nothing once the page is live', async () => {
    serve(page);
    await hydrate(page);
    type('From', 'L');
    type('From', 'Le');
    field('Days').click();
    fireEvent.click(field('known'));
    await frame();
    expect(changes).toHaveBeenCalledTimes(4);
    expect(form()).toMatchObject({ from: 'Le', days: true, kind: 'known' });
    expect(window.dsEarlyInput?.fields.size).toBe(0);
  });

  it('puts back what was typed before the next letter, when React has emptied the field', async () => {
    serve(page);
    type('From', 'Lee');
    const input = field('From');
    // As React leaves it, before the hand-over has had its turn.
    let emptied = false;
    const ready = vi.spyOn(window, 'queueMicrotask').mockImplementation(() => {
      emptied = true;
    });
    await hydrate(page);
    ready.mockRestore();
    expect(emptied).toBe(true);
    input.value = '';
    input.dispatchEvent(new Event('beforeinput', { bubbles: true }));
    expect(input).toHaveValue('Lee');
    await waitFor(() => expect(form().from).toBe('Lee'));
  });

  it('waits for a part of the page that is live later', async () => {
    let arrive = () => {};
    const Late = lazy(
      () =>
        new Promise<{ default: typeof Form }>((resolve) => {
          arrive = () => resolve({ default: Form });
        }),
    );
    serve(page);
    // The server's boundary, round the same form.
    main.innerHTML = renderToString(
      <KeepEarlyInput>
        <Suspense>
          <Form />
        </Suspense>
      </KeepEarlyInput>,
    );
    type('From', 'Leeds');
    await hydrate(
      <KeepEarlyInput>
        <Suspense>
          <Late />
        </Suspense>
      </KeepEarlyInput>,
    );
    expect(changes).not.toHaveBeenCalled();
    type('From', 'Leeds Bradford');
    await act(async () => arrive());
    await frame();
    expect(form().from).toBe('Leeds Bradford');
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it('waits for a field in a later part before it hands over the others', async () => {
    let arrive = () => {};
    // As our date fields are: a part of the form whose code comes on its own.
    function Day({ day, onDay }: { day: string; onDay: (day: string) => void }) {
      return <input aria-label="Day" value={day} onChange={(e) => onDay(e.target.value)} />;
    }
    const LateDay = lazy(
      () =>
        new Promise<{ default: typeof Day }>((resolve) => {
          arrive = () => resolve({ default: Day });
        }),
    );
    function Trip({ DayField }: { DayField: ComponentType<ComponentProps<typeof Day>> }) {
      const [day, setDay] = useState('');
      const [time, setTime] = useState('');
      return (
        <form>
          <input aria-label="Time" value={time} onChange={(e) => setTime(e.target.value)} />
          <Suspense fallback="Loading">
            <DayField day={day} onDay={setDay} />
          </Suspense>
          <output>{JSON.stringify({ day, time })}</output>
        </form>
      );
    }
    const trip = (DayField: ComponentProps<typeof Trip>['DayField']) => (
      <KeepEarlyInput>
        <Trip DayField={DayField} />
      </KeepEarlyInput>
    );
    serve(trip(Day));
    type('Time', '08:10');
    type('Day', '1 Mar 2027');
    await hydrate(trip(LateDay));
    await act(async () => arrive());
    await frame();
    expect(form()).toEqual({ day: '1 Mar 2027', time: '08:10' });
    expect(field('Day')).toHaveValue('1 Mar 2027');
  });

  it('is of no concern to a page without the script', async () => {
    delete window.dsEarlyInput;
    serve(page);
    await hydrate(page);
    type('From', 'Leeds');
    expect(changes).toHaveBeenCalledTimes(1);
  });
});
