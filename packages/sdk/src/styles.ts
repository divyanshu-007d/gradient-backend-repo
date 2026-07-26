/**
 * Gradient-owned classes. Composition rendering never writes inline styles and
 * the generator never authors CSS: `position: sticky_bottom` resolves to one of
 * these classes, which we control and can lint.
 */
const STYLE_ID = 'gradient-owned-styles';

const CSS = `
[data-gradient-owned="surface"]{display:flow-root}
[data-gradient-owned="region"][hidden]{display:none!important}
.g-sticky-bottom{position:sticky;bottom:0;z-index:40;background:inherit}
.g-sticky-top{position:sticky;top:0;z-index:40;background:inherit}
.g-span-full{width:100%;display:block}
`;

let injected = false;

export function injectStyles(): void {
  if (injected || typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) {
    injected = true;
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.setAttribute('data-gradient-owned', 'style');
  style.textContent = CSS;
  document.head.appendChild(style);
  injected = true;
}

export const LAYOUT_CLASSES = {
  sticky_bottom: 'g-sticky-bottom',
  sticky_top: 'g-sticky-top',
  inline: '',
  full: 'g-span-full',
} as const;

export const ALL_LAYOUT_CLASSES = ['g-sticky-bottom', 'g-sticky-top', 'g-span-full'];
