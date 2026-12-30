/** Keeping what someone fills in before the page is live.
 *
 * On a slow phone a page shows its forms seconds before React takes them
 * over. React then never hears of what was typed meanwhile, and puts back the
 * form's own empty value. So an inline script notes each field as it is
 * filled in, and `KeepEarlyInput` hands the value to React, as if just typed,
 * once React has the field. A plain module, so that the root layout, a Server
 * Component, can read {@link EARLY_INPUT_SCRIPT}. */

export type EarlyField = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

export interface EarlyInput {
  /** What each field was left at, until React has heard of it. */
  fields: Map<EarlyField, string | boolean>;
  /** Fields React answers for by now. */
  live: WeakSet<EventTarget>;
  /** A value is being handed over: its events are not someone typing. */
  replaying: boolean;
}

declare global {
  interface Window {
    dsEarlyInput?: EarlyInput;
  }
}

/** Inline script the root layout runs at the top of `<body>`: notes fields of
 * the page's content as they are filled in. A tick box or radio button is
 * noted on `click`, the event React goes by. Not one that is back at what the
 * server sent, which is what React will take it to be. */
export const EARLY_INPUT_SCRIPT = `(function(){try{var n=window.dsEarlyInput={fields:new Map(),live:new WeakSet(),replaying:false};function note(e){var f=e.target,t=f&&f.tagName;if(n.replaying||!/^(INPUT|TEXTAREA|SELECT)$/.test(t)||f.type==="file"||n.live.has(f)||!f.closest("#main-content"))return;var c=f.type==="checkbox"||f.type==="radio";if(c!==(e.type==="click"))return;if(f.type==="radio")n.fields.forEach(function(v,o){if(o.type==="radio"&&o.name===f.name&&o.form===f.form)n.fields.delete(o)});n.fields.delete(f);if(t==="SELECT"||(c?f.checked!==f.defaultChecked:f.value!==f.defaultValue))n.fields.set(f,c?f.checked:f.value)}addEventListener("input",note,true);addEventListener("click",note,true)}catch(e){}})()`;

const isTickable = (field: EarlyField) => field.type === 'checkbox' || field.type === 'radio';

const valueOf = (field: EarlyField) => ('checked' in field && isTickable(field) ? field.checked : field.value);

/** React has heard of a change to `field`: nothing is left to hand over, if
 * it is the value the field was left at. */
export function heardOf(field: EventTarget) {
  const early = window.dsEarlyInput;
  if (!early) return;
  const left = early.fields.get(field as EarlyField);
  if (left !== undefined && valueOf(field as EarlyField) !== left) return;
  early.fields.delete(field as EarlyField);
  early.live.add(field);
}

/** Whether React has got to `field`: it puts a property of its own on an
 * input, to tell a change by. It has none for a `<select>`, which can be
 * offered to it at any time. */
const canOffer = (field: EarlyField) =>
  field instanceof HTMLSelectElement || Object.hasOwn(field, isTickable(field) ? 'checked' : 'value');

/** Sets `field` to `left` in a way React sees as a change, and says so. React
 * remembers what is set through its own property, so that is set to something
 * else first. An event on a part of the page that React hasn't taken over yet
 * makes it do so there and then. */
function offer(field: EarlyField, left: string | boolean) {
  if ('checked' in field && isTickable(field)) {
    field.checked = !left;
    field.click();
    return;
  }
  if (field instanceof HTMLSelectElement) {
    field.value = String(left);
    field.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  const { selectionStart, selectionEnd } = field;
  const untouched = field.value === left;
  field.value = left === '' ? 'x' : '';
  const prototype = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, left);
  // One that was put back to empty has lost its place: at the end, then.
  if (untouched && selectionStart !== null) field.setSelectionRange(selectionStart, selectionEnd);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Times a field is offered before giving up on it. */
const MOST_TRIES = 20;

/** How long the fields React has wait for the ones it hasn't, in ms. */
const LONGEST_WAIT = 5_000;

/** Hands each noted field to React, now and as it gets to the rest of the
 * page. `flush` has React finish what an event set off: two fields of one
 * form handed over in one go would each miss the other's value. Returns how
 * to stop. */
export function handOverEarlyInput(early: EarlyInput, flush: () => void): () => void {
  const tries = new WeakMap<EarlyField, number>();
  let frame: number | null = null;
  let stopped = false;
  const started = performance.now();

  /** Whether a noted field is in a part of the page React hasn't got to, such
   * as a date field, whose code comes on its own. What is handed over
   * re-renders the form, and React then makes such a part anew: the field in
   * it, and what was typed there, would be gone. So they go in together. */
  function mustWait(): boolean {
    if (performance.now() - started > LONGEST_WAIT) return false;
    return [...early.fields.keys()].some((field) => field.isConnected && !canOffer(field));
  }

  function handOver(field: EarlyField) {
    const left = early.fields.get(field);
    if (left === undefined || !canOffer(field)) return;
    const tried = (tries.get(field) ?? 0) + 1;
    tries.set(field, tried);
    early.replaying = true;
    try {
      offer(field, left);
    } finally {
      early.replaying = false;
    }
    if (tried >= MOST_TRIES) early.fields.delete(field);
  }

  function handOverAll() {
    if (stopped) return;
    if (mustWait()) {
      watch();
      return;
    }
    for (const field of [...early.fields.keys()]) {
      if (!field.isConnected) {
        early.fields.delete(field);
        continue;
      }
      handOver(field);
      flush();
      // Someone who has moved on has left the field: its list closes, and a
      // typed code is taken.
      if (!early.fields.has(field) && !isTickable(field) && document.activeElement !== field) {
        field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        flush();
      }
    }
    watch();
  }

  function watch() {
    if (stopped || frame !== null || early.fields.size === 0) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      handOverAll();
    });
  }

  /** Someone is still typing in a field that React has just emptied: what
   * they had goes back in before the next letter does. */
  function beforeTyping(event: Event) {
    const field = event.target as EarlyField;
    const left = early.fields.get(field);
    if (left !== undefined && valueOf(field) !== left) handOver(field);
  }

  window.addEventListener('beforeinput', beforeTyping, true);
  window.addEventListener('input', watch);
  window.addEventListener('click', watch);
  // Before the page is next painted, but after the render this is called from.
  queueMicrotask(handOverAll);
  return () => {
    stopped = true;
    if (frame !== null) cancelAnimationFrame(frame);
    window.removeEventListener('beforeinput', beforeTyping, true);
    window.removeEventListener('input', watch);
    window.removeEventListener('click', watch);
  };
}
