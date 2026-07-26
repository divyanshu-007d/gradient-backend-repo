import { configFromScriptTag } from './config.js';
import { type GradientInstance, init } from './index.js';

/**
 * Script-tag entry. This is Tier 0: one tag, zero migration, no build step.
 *
 * ```html
 * <script src="http://localhost:3000/sdk/g.js" data-key="pk_lumen_demo" async></script>
 * ```
 *
 * If the page also declares surfaces and regions, the same tag serves Tier 1.
 */

declare global {
  interface Window {
    __gradient?: GradientInstance;
    __gradientReady?: Promise<GradientInstance>;
  }
}

function boot(): Promise<GradientInstance> | undefined {
  if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;
  if (window.__gradientReady) return window.__gradientReady;

  const config = configFromScriptTag();
  if (!config) {
    console.error('[gradient] no data-key on the script tag; nothing to do');
    return undefined;
  }

  const ready = init(config)
    .then((instance) => {
      window.__gradient = instance;
      return instance;
    })
    .catch((err) => {
      // A failure here must never take the host page with it.
      console.error('[gradient] init failed; page is unaffected', err);
      throw err;
    });

  window.__gradientReady = ready;
  return ready;
}

// Wait for a parseable DOM so region discovery sees the whole surface.
if (typeof document !== 'undefined' && document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void boot(), { once: true });
} else {
  void boot();
}

export { boot };
export * from './index.js';
