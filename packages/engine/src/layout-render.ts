import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CompositionManifest, Viewport } from '@gradient/schema';
import { VIEWPORT_HEIGHTS, VIEWPORT_WIDTHS } from '@gradient/schema';
import type { LayoutMeasurement, RegionGeometry } from './lint.js';
import { fromWorkspaceRoot } from './paths.js';

/**
 * Server-side rendering for the layout lint — ARCHITECTURE § Safety.
 *
 * The manifest is rendered at all three viewports in a real browser and measured.
 * Two reasons it has to be a browser rather than arithmetic: sticky positioning,
 * margin collapse, and flow order are layout-engine behaviour, and the resulting
 * screenshot is generated from the same artifact that would be served live — so
 * the approval screen cannot diverge from reality.
 *
 * Playwright drives the SYSTEM CHROME (`channel: 'chrome'`). The bundled Chromium
 * download stalls on some networks and an interrupted attempt leaves a lock that
 * makes every retry hang silently; depending on it would put a ~150MB download on
 * the critical path of a demo.
 */

const HARNESS_STYLE = `
*{box-sizing:border-box;margin:0}
body{font:14px system-ui;background:#fbfaf8;color:#1c1a17}
[data-region]{border-bottom:1px solid #e5e0d8;padding:0;overflow:hidden}
[data-region][hidden]{display:none!important}
.g-sticky-bottom{position:sticky;bottom:0;z-index:40;background:#fbfaf8}
.g-sticky-top{position:sticky;top:0;z-index:40;background:#fbfaf8}
.g-span-full{width:100%;display:block}
`;

/**
 * Build a standalone harness page.
 *
 * Region interiors are replaced by a spacer of the OBSERVED height. That is the
 * point: composition control does not change what is inside a region, so the lint
 * only needs each region's real measured height to reason about the resulting
 * layout. It also means the lint never has to execute the customer's JavaScript.
 */
export function buildHarness(input: {
  manifest: CompositionManifest;
  geometry: readonly RegionGeometry[];
  declaredOrder: readonly string[];
}): string {
  const heights = new Map(input.geometry.map((g) => [g.region_id, g.height_px] as const));
  const hidden = new Set(input.manifest.hidden);
  const ordered = input.manifest.order.length > 0 ? input.manifest.order : [...input.declaredOrder];

  const render = (regionId: string): string => {
    const layout = input.manifest.layout[regionId];
    const classes = [
      layout?.position === 'sticky_bottom' ? 'g-sticky-bottom' : '',
      layout?.position === 'sticky_top' ? 'g-sticky-top' : '',
      layout?.span === 'full' ? 'g-span-full' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const height = heights.get(regionId) ?? 80;
    const isHidden = hidden.has(regionId);
    return (
      `<div data-region="${regionId}"${classes ? ` class="${classes}"` : ''}` +
      `${isHidden ? ' hidden' : ''} style="height:${height}px">` +
      `<span style="opacity:.55">${regionId}</span></div>`
    );
  };

  const body = [...ordered, ...input.manifest.hidden].map(render).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>${HARNESS_STYLE}</style></head><body>${body}</body></html>`;
}

type ChromiumLauncher = {
  launch: (options: { headless: boolean; channel?: string }) => Promise<Browserish>;
};
type Browserish = {
  newPage: (options: { viewport: { width: number; height: number } }) => Promise<Pageish>;
  close: () => Promise<void>;
};
type Pageish = {
  setContent: (html: string, options?: { waitUntil?: string }) => Promise<void>;
  evaluate: <T>(fn: () => T) => Promise<T>;
  screenshot: (options: { path: string; fullPage: boolean }) => Promise<unknown>;
  close: () => Promise<void>;
};

async function launchBrowser(): Promise<Browserish | null> {
  try {
    const mod = (await import('playwright')) as unknown as { chromium: ChromiumLauncher };
    // System Chrome first; the bundled build is the fallback.
    try {
      return await mod.chromium.launch({ headless: true, channel: 'chrome' });
    } catch {
      return await mod.chromium.launch({ headless: true });
    }
  } catch {
    return null;
  }
}

export interface LayoutRenderResult {
  measurements: LayoutMeasurement[];
  screenshots: string[];
  /** False when no browser was available; the caller must then say so. */
  rendered: boolean;
}

export async function renderAndMeasure(input: {
  manifest: CompositionManifest;
  geometry: readonly RegionGeometry[];
  declaredOrder: readonly string[];
  screenshotLabel?: string;
}): Promise<LayoutRenderResult> {
  const html = buildHarness(input);
  const browser = await launchBrowser();

  if (!browser) {
    // Honest degradation: report that the browser pass did not run rather than
    // returning an empty violation list, which would read as "passed".
    return { measurements: [], screenshots: [], rendered: false };
  }

  const measurements: LayoutMeasurement[] = [];
  const screenshots: string[] = [];
  const shotDir = fromWorkspaceRoot('.cache/screenshots', process.env.GRADIENT_SCREENSHOT_DIR);

  try {
    for (const viewport of ['mobile', 'tablet', 'desktop'] as Viewport[]) {
      const width = VIEWPORT_WIDTHS[viewport];
      const height = VIEWPORT_HEIGHTS[viewport];
      const page = await browser.newPage({ viewport: { width, height } });
      await page.setContent(html, { waitUntil: 'load' });

      const regions = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-region]')).map((el) => {
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          return {
            region_id: el.getAttribute('data-region') ?? '',
            top: Math.round(rect.top + window.scrollY),
            height: Math.round(rect.height),
            sticky: style.position === 'sticky',
          };
        }),
      );
      const documentHeight = await page.evaluate(() => document.documentElement.scrollHeight);

      measurements.push({ viewport, viewport_height: height, regions, document_height: documentHeight });

      if (input.screenshotLabel) {
        try {
          mkdirSync(shotDir, { recursive: true });
          const path = resolve(shotDir, `${input.screenshotLabel}-${viewport}.png`);
          await page.screenshot({ path, fullPage: true });
          screenshots.push(path);
        } catch {
          /* a screenshot failure must not fail the lint */
        }
      }

      await page.close();
    }
  } finally {
    await browser.close();
  }

  return { measurements, screenshots, rendered: true };
}
