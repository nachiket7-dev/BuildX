import { originOf, type Place } from './origins';

/** Lets a person choose an element of the app, to see its code. */

let isOn = false;
/** Marks the element under the pointer. It lies on top, so that the app itself stays as it is. */
let box: HTMLElement | undefined;
const hide = () => { if (box) box.style.display = 'none'; };

const targetOf = (event: Event) => {
  const target = event.target as HTMLElement;
  return isOn && target instanceof Element && target !== document.body && target !== document.documentElement ? target : undefined;
};

export function setInspecting(active: boolean): void {
  isOn = active;
  hide();
  document.documentElement.style.cursor = active ? 'crosshair' : '';
}

/** What was chosen: what it says, and where that is written. */
export interface Choice extends Partial<Place> { text: string }

export function listenForChoice(filesNow: () => Record<string, string>, choose: (choice: Choice) => void): void {
  box = document.createElement('div');
  box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #38bdf8;border-radius:4px;background:rgba(56,189,248,.12);display:none';
  document.addEventListener('mouseover', (event) => {
    const area = targetOf(event)?.getBoundingClientRect();
    if (!area || !box) return;
    document.body.append(box);
    Object.assign(box.style, { display: 'block', left: `${area.left - 2}px`, top: `${area.top - 2}px`, width: `${area.width}px`, height: `${area.height}px` });
  }, true);
  document.addEventListener('scroll', hide, true);
  document.addEventListener('click', (event) => {
    if (!isOn) return;
    event.preventDefault();
    event.stopPropagation();
    const target = targetOf(event);
    if (!target) return;
    const text = (target.textContent || target.getAttribute('aria-label') || target.getAttribute('placeholder') || target.tagName.toLowerCase()).trim();
    choose({ text: text.slice(0, 80), ...originOf(target, filesNow()) });
  }, true);
}
