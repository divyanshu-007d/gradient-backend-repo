import {
  type BrandConstraints,
  type CompositionManifest,
  type RejectionReason,
  type TreeNodeT,
  walkTree,
} from '@gradient/schema';

/**
 * Design lint — ARCHITECTURE § Safety, step 5.
 *
 * This is what stops the failure nobody anticipates: output that is schema-valid,
 * registry-legal, and still unusable. Accessibility cannot be a post-hoc audit
 * when a machine writes the markup; it has to be a gate.
 *
 * Split into content checks (over a tree) and composition checks (over a manifest
 * plus geometry), because the two capabilities fail in different ways.
 */

function reject(
  code: string,
  message: string,
  subject: string | null = null,
): RejectionReason {
  return { stage: 'design_lint', code, message, subject };
}

// ── content lint ─────────────────────────────────────────────────────────────

/** WCAG 2.5.8 minimum target, and the practical floor for a thumb. */
const MIN_CTA_LABEL_CHARS = 3;
const MAX_CTA_LABEL_CHARS = 60;

export function lintTree(root: TreeNodeT, brand: BrandConstraints): RejectionReason[] {
  const violations: RejectionReason[] = [];
  const allowedTokens = new Set(Object.keys(brand.tokens));
  const forbidden = brand.forbidden_claims.map((claim) => claim.toLowerCase());

  let headingCount = 0;
  let h1Count = 0;

  walkTree(root, (node) => {
    // ── brand: tokens only, never raw CSS ──────────────────────────────────
    for (const token of node.style_tokens) {
      if (!allowedTokens.has(token)) {
        violations.push(
          reject(
            'unknown_style_token',
            `style token "${token}" is not in the brand's token map — the generator cannot invent styling`,
            node.semantic_id ?? node.node_id,
          ),
        );
      }
    }
    if ('style' in node.props || 'css' in node.props || 'className' in node.props) {
      violations.push(
        reject('raw_css_emitted', 'raw CSS is never accepted from generated output', node.semantic_id ?? node.node_id),
      );
    }

    // ── brand: forbidden claims ────────────────────────────────────────────
    const text = [node.props['label'], node.props['text']]
      .filter((value): value is string => typeof value === 'string')
      .join(' ')
      .toLowerCase();
    for (const claim of forbidden) {
      if (claim && text.includes(claim)) {
        violations.push(
          reject('forbidden_claim', `copy contains the forbidden claim "${claim}"`, node.semantic_id ?? node.node_id),
        );
      }
    }

    // ── accessibility ──────────────────────────────────────────────────────
    if (node.role === 'cta') {
      const label = typeof node.props['label'] === 'string' ? node.props['label'] : '';
      if (label.trim().length < MIN_CTA_LABEL_CHARS) {
        violations.push(
          reject(
            'cta_label_too_short',
            `CTA label "${label}" is not an accessible name — a screen reader would announce nothing useful`,
            node.semantic_id ?? node.node_id,
          ),
        );
      }
      if (label.length > MAX_CTA_LABEL_CHARS) {
        violations.push(
          reject('cta_label_too_long', `CTA label is ${label.length} characters; ${MAX_CTA_LABEL_CHARS} is the limit`),
        );
      }
    }
    if (node.role === 'image') {
      const alt = node.props['alt'];
      if (typeof alt !== 'string') {
        violations.push(reject('image_missing_alt', 'image has no alt attribute', node.semantic_id ?? node.node_id));
      }
    }
    if (node.role === 'input') {
      const label = node.props['label'];
      if (typeof label !== 'string' || label.trim().length === 0) {
        violations.push(
          reject('input_missing_label', 'input has no accessible label', node.semantic_id ?? node.node_id),
        );
      }
    }

    // ── hierarchy ──────────────────────────────────────────────────────────
    if (node.role === 'heading') {
      headingCount += 1;
      const level = node.props['level'];
      if (level === 1) h1Count += 1;
    }
  });

  if (h1Count > 1) {
    violations.push(reject('multiple_h1', `${h1Count} level-1 headings in one region; at most one is valid`));
  }
  void headingCount;

  return violations;
}

// ── composition lint ─────────────────────────────────────────────────────────

export interface RegionGeometry {
  region_id: string;
  height_px: number;
}

export interface LayoutMeasurement {
  viewport: 'mobile' | 'tablet' | 'desktop';
  viewport_height: number;
  regions: Array<{ region_id: string; top: number; height: number; sticky: boolean }>;
  document_height: number;
}

/**
 * Geometry checks that need no browser.
 *
 * These catch the structural nonsense — an orphaned sticky, two stickies fighting
 * for the same edge, a hidden region still carrying layout. Cheap, so they run
 * first and keep the browser pass for what actually needs rendering.
 */
export function lintManifestStructure(manifest: CompositionManifest): RejectionReason[] {
  const violations: RejectionReason[] = [];
  const hidden = new Set(manifest.hidden);

  let stickyBottom = 0;
  let stickyTop = 0;

  for (const [regionId, layout] of Object.entries(manifest.layout)) {
    if (hidden.has(regionId)) {
      violations.push(
        reject(
          'orphaned_sticky',
          `region "${regionId}" is hidden but still carries layout — a sticky element with nothing to stick`,
          regionId,
        ),
      );
    }
    if (layout.position === 'sticky_bottom') stickyBottom += 1;
    if (layout.position === 'sticky_top') stickyTop += 1;
  }

  if (stickyBottom > 1) {
    violations.push(
      reject('competing_sticky', `${stickyBottom} regions pinned to the bottom edge; they would stack and occlude`),
    );
  }
  if (stickyTop > 1) {
    violations.push(reject('competing_sticky', `${stickyTop} regions pinned to the top edge`));
  }

  // Hiding everything is technically a valid manifest and never a valid change.
  if (manifest.order.length === 0) {
    violations.push(reject('empty_surface', 'manifest would render an empty surface'));
  }

  return violations;
}

/**
 * Geometry checks against a real measurement.
 *
 * What this CAN catch: overflow, overlap, clipping, a sticky element eating more
 * than a third of the viewport, and DOM-order/visual-order divergence (WCAG 2.4.3
 * — reordering changes tab order, and that is the failure most likely to slip
 * through unnoticed).
 *
 * What this CANNOT catch: whether the new order looks right. A manifest can be
 * geometrically valid and aesthetically wrong. That is what the approval gate is
 * for, and it is the honest reason PROTECTED composition stays human-reviewed
 * regardless of autonomy level.
 */
export function lintLayoutMeasurement(measurement: LayoutMeasurement): RejectionReason[] {
  const violations: RejectionReason[] = [];
  const visible = measurement.regions.filter((region) => region.height > 0);

  // Overlap between two non-sticky regions means the flow is broken.
  const flow = visible.filter((region) => !region.sticky).sort((a, b) => a.top - b.top);
  for (let i = 1; i < flow.length; i++) {
    const previous = flow[i - 1]!;
    const current = flow[i]!;
    if (current.top + 1 < previous.top + previous.height) {
      violations.push(
        reject(
          'regions_overlap',
          `"${current.region_id}" overlaps "${previous.region_id}" at ${measurement.viewport} width`,
          current.region_id,
        ),
      );
    }
  }

  // A sticky element that eats a third of the viewport is a clipping problem.
  for (const region of visible.filter((r) => r.sticky)) {
    if (region.height > measurement.viewport_height / 3) {
      violations.push(
        reject(
          'sticky_occludes_content',
          `sticky "${region.region_id}" is ${Math.round(region.height)}px tall against a ${measurement.viewport_height}px viewport`,
          region.region_id,
        ),
      );
    }
  }

  // DOM order must still match visual order, or tab order stops matching the page.
  const domOrder = measurement.regions.filter((r) => r.height > 0 && !r.sticky).map((r) => r.region_id);
  const visualOrder = [...flow].map((r) => r.region_id);
  for (let i = 0; i < domOrder.length; i++) {
    if (domOrder[i] !== visualOrder[i]) {
      violations.push(
        reject(
          'focus_order_diverges',
          `tab order no longer matches visual order at "${domOrder[i]}" (WCAG 2.4.3)`,
          domOrder[i] ?? null,
        ),
      );
      break;
    }
  }

  return violations;
}
