import { getStore } from '@gradient/db';
import { generateCandidates, providerName } from '@gradient/engine';
import { z } from 'zod';
import { forbidden, isAdmin } from '@/lib/admin';
import { DEMO_TENANT_ID, bootstrap } from '@/lib/bootstrap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The layout lint renders three viewports in a real browser per candidate.
export const maxDuration = 300;

const Body = z
  .object({
    /** Defaults to the highest-priority diagnosis. */
    diagnosis_id: z.string().uuid().optional(),
    count: z.number().int().min(1).max(24).optional(),
    /** Skip the browser layout pass. The response says whether it ran. */
    skip_layout_render: z.boolean().optional(),
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  if (!isAdmin(request)) return forbidden();
  await bootstrap();

  let body: z.infer<typeof Body> = {};
  try {
    const raw: unknown = await request.json();
    const parsed = Body.safeParse(raw ?? {});
    if (parsed.success) body = parsed.data;
  } catch {
    /* empty body is fine */
  }

  const store = getStore();
  const diagnoses = await store.diagnosesFor(DEMO_TENANT_ID);
  if (diagnoses.length === 0) {
    return Response.json({ error: 'no_diagnoses', hint: 'run /api/admin/diagnose first' }, { status: 409 });
  }

  const diagnosis = body.diagnosis_id
    ? diagnoses.find((d) => d.diagnosis_id === body.diagnosis_id)
    : diagnoses[0];
  if (!diagnosis) return Response.json({ error: 'diagnosis_not_found' }, { status: 404 });

  /**
   * A provider failure is an upstream problem, not a server crash.
   *
   * Generation calls out to a model, so timeouts, gateway errors and unusable
   * responses are all normal. Letting them surface as an unhandled 500 with a
   * stack trace is the wrong answer on stage — 502 with the reason named lets the
   * operator decide whether to retry or flip `GRADIENT_FIXTURES=1`.
   */
  let result: Awaited<ReturnType<typeof generateCandidates>>;
  try {
    result = await generateCandidates({
      tenantId: DEMO_TENANT_ID,
      diagnosis,
      ...(body.count !== undefined ? { count: body.count } : {}),
      ...(body.skip_layout_render ? { skipLayoutRender: true } : {}),
    });
  } catch (error) {
    const err = error as Error & { issues?: unknown };
    return Response.json(
      {
        error: 'generation_failed',
        provider: providerName(),
        reason: err.message,
        ...(err.name === 'SchemaViolation' ? { schema_issues: err.issues } : {}),
        hint: 'retry, or set GRADIENT_FIXTURES=1 to generate from disk fixtures',
      },
      { status: 502 },
    );
  }

  const valid = result.candidates.filter((c) => c.status === 'valid');
  const rejected = result.candidates.filter((c) => c.status === 'rejected');

  return Response.json({
    ms: result.ms,
    provider: result.provider,
    cached: result.cached,
    prompt_hash: result.promptHash,
    // Stated rather than assumed: a lint that did not run must not read as a pass.
    layout_rendered: result.layoutRendered,
    screenshots: result.screenshots.length,
    diagnosis: {
      archetype: diagnosis.archetype ?? 'pooled',
      surface: diagnosis.surface_id,
      capability: diagnosis.capability,
      mechanism: diagnosis.mechanism,
      evidence: diagnosis.evidence,
    },
    generated: result.candidates.length,
    valid: valid.length,
    rejected: rejected.length,
    candidates: result.candidates.map((candidate) => ({
      kind: candidate.kind,
      axis: candidate.variation_axis,
      pattern: candidate.pattern,
      status: candidate.status,
      rationale: candidate.rationale,
      touched: candidate.touched,
      order: candidate.manifest?.order ?? null,
      hidden: candidate.manifest?.hidden ?? null,
      layout: candidate.manifest?.layout ?? null,
      label: candidate.tree
        ? ((candidate.tree.root.props as { label?: string }).label ?? null)
        : null,
      rejections: candidate.rejections.map((r) => ({ stage: r.stage, code: r.code, subject: r.subject, message: r.message })),
    })),
  });
}
