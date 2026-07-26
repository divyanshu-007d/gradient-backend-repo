import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fromWorkspaceRoot } from '../paths.js';
import type { ZodType } from 'zod';

/**
 * The provider adapter — DECISIONS D-12, D-32.
 *
 * "The base model is a commodity" is a slogan unless swapping it is a one-file
 * change. This is that file.
 *
 * Responses are disk-cached by prompt hash FROM THE VERY FIRST CALL. Retrofitting
 * a cache means reverse-engineering the key onto call sites that have already
 * diverged, and by then development has spent real money re-answering identical
 * prompts. Caching from call one also makes generation DETERMINISTIC, which the
 * demo depends on: two specific rejections have to happen every run.
 */

export type ProviderName = 'anthropic' | 'openai' | 'gateway' | 'fixture';

export interface Message {
  role: 'system' | 'user';
  content: string;
}

export interface CompletionRequest {
  /** Stable identifier for what is being asked. Part of the cache key. */
  task: string;
  messages: Message[];
  /** Validated against this before the caller ever sees it. */
  schema?: ZodType<unknown>;
  maxTokens?: number;
  temperature?: number;
  /**
   * Retry once, quoting the schema errors back, when validation fails.
   *
   * The chain's first step is "schema conformance → retry or reject", and until a
   * real model was wired up that step had never run: fixtures are always
   * well-formed, so the only path exercised was the happy one. The first real
   * response wrapped the payload in extra top-level keys and threw, which turned a
   * malformed response into an HTTP 500 rather than a rejection.
   *
   * One retry, not a loop. If a model cannot produce the shape when handed its own
   * errors, more attempts spend time and money to reach the same place.
   */
  repairOnSchemaFailure?: boolean;
}

/** Raised when output could not be coerced into the schema, retry included. */
export class SchemaViolation extends Error {
  constructor(
    message: string,
    readonly raw: unknown,
    readonly issues: unknown,
  ) {
    super(message);
    this.name = 'SchemaViolation';
  }
}

export interface CompletionResult<T = unknown> {
  value: T;
  provider: ProviderName;
  cached: boolean;
  /** The cache key, surfaced so a run can be traced to a cached response. */
  promptHash: string;
  ms: number;
}

export interface LLMProvider {
  readonly name: ProviderName;
  complete<T>(request: CompletionRequest): Promise<CompletionResult<T>>;
}

// ── cache ────────────────────────────────────────────────────────────────────

function cacheDir(): string {
  return fromWorkspaceRoot('.cache/llm', process.env.GRADIENT_LLM_CACHE);
}

/**
 * The cache key includes WHICH MODEL ANSWERED, not just what was asked.
 *
 * Without the fingerprint, a fixture run and a live-model run of the same prompt
 * share a cache entry — so the second one silently returns the first one's answer.
 * Measured: a scan run against a real gateway returned byte-identical output to the
 * preceding fixture run, while still reporting `provider: 'gateway'`. That makes the
 * central claim of the provider adapter — that the model is swappable — impossible
 * to verify, and it can present fixture output as model output.
 */
export function promptHash(request: CompletionRequest, fingerprint = 'unknown'): string {
  const material = JSON.stringify({
    fingerprint,
    task: request.task,
    messages: request.messages,
    temperature: request.temperature ?? 0,
  });
  return createHash('sha256').update(material).digest('hex').slice(0, 32);
}

function cachePath(hash: string): string {
  return resolve(cacheDir(), `${hash}.json`);
}

function readCache(hash: string): unknown | null {
  try {
    const path = cachePath(hash);
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

function writeCache(hash: string, value: unknown): void {
  try {
    const path = cachePath(hash);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(value, null, 2), 'utf8');
  } catch (err) {
    // A cache write failure must never fail a generation.
    console.warn('[gradient/llm] cache write failed:', err);
  }
}

/**
 * Extract JSON from a model response.
 *
 * Models wrap JSON in prose and fences however they like. This is not the place
 * to be strict — the schema check immediately after is, and it is the one that
 * decides whether the output is usable.
 */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidate = fenced?.[1] ?? text;
  const start = candidate.search(/[[{]/);
  if (start === -1) throw new Error('no JSON found in model response');

  const trimmed = candidate.slice(start);
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    // Trailing prose after the JSON body. Walk back to the last balanced close.
    for (let end = trimmed.length; end > 0; end--) {
      const slice = trimmed.slice(0, end);
      if (!/[\]}]$/.test(slice)) continue;
      try {
        return JSON.parse(slice) as unknown;
      } catch {
        /* keep walking */
      }
    }
    throw new Error('model response was not parseable JSON');
  }
}

// ── the caching wrapper, shared by every backend ─────────────────────────────

export interface Backend {
  name: ProviderName;
  /**
   * Identifies the exact model behind this backend, e.g. `gateway:kr/claude-sonnet-5`.
   * Part of the cache key, so two models never share a cached answer.
   */
  fingerprint?: string;
  send(request: CompletionRequest): Promise<string>;
}

export function withCache(backend: Backend): LLMProvider {
  return {
    name: backend.name,
    async complete<T>(request: CompletionRequest): Promise<CompletionResult<T>> {
      const started = Date.now();
      const hash = promptHash(request, backend.fingerprint ?? backend.name);

      const cached = readCache(hash);
      if (cached !== null) {
        const parsed = request.schema ? request.schema.parse(cached) : cached;
        return {
          value: parsed as T,
          provider: backend.name,
          cached: true,
          promptHash: hash,
          ms: Date.now() - started,
        };
      }

      const raw = await backend.send(request);

      /**
       * A response with no JSON in it takes the same repair path as one with the
       * wrong shape.
       *
       * Observed against a real gateway: an occasional reply came back as prose
       * only, with no object anywhere in it, and `extractJson` threw straight out
       * through the HTTP handler. Treating "unparseable" and "wrong shape" as the
       * same failure — ask again, quoting the problem — is both simpler and what a
       * caller actually wants.
       */
      let json: unknown;
      let parseError: string | null = null;
      try {
        json = extractJson(raw);
      } catch (err) {
        parseError = (err as Error).message;
        json = null;
      }

      // Validate BEFORE caching. Caching malformed output would make a transient
      // bad response permanent, and every later run would inherit it.
      let check =
        parseError !== null
          ? ({ success: false as const, error: { issues: [{ code: 'not_json', message: parseError }] } } as const)
          : request.schema
            ? request.schema.safeParse(json)
            : { success: true as const, data: json };

      if (!check.success && request.repairOnSchemaFailure) {
        // Hand the model its own errors. Cheaper and far more reliable than
        // guessing at a coercion on our side, and it keeps the schema as the only
        // definition of what "correct" means.
        const issues = JSON.stringify(check.error.issues.slice(0, 12), null, 2);
        const retryRaw = await backend.send({
          ...request,
          messages: [
            ...request.messages,
            {
              role: 'user',
              content: [
                parseError !== null
                  ? `Your previous response contained no JSON (${parseError}).`
                  : 'Your previous response did not match the schema. Validation errors:',
                issues,
                '',
                'Return the corrected JSON only. No prose, no code fences, no extra top-level keys.',
              ].join('\n'),
            },
          ],
        });
        try {
          json = extractJson(retryRaw);
          parseError = null;
        } catch (err) {
          parseError = (err as Error).message;
        }
        check =
          parseError !== null
            ? ({ success: false as const, error: { issues: [{ code: 'not_json', message: parseError }] } } as const)
            : request.schema!.safeParse(json);
      }

      if (!check.success) {
        throw new SchemaViolation(
          parseError !== null
            ? `model returned no usable JSON: ${parseError}`
            : `model output failed schema validation${request.repairOnSchemaFailure ? ' after one repair attempt' : ''}`,
          json,
          check.error.issues,
        );
      }

      writeCache(hash, json);

      return {
        value: check.data as T,
        provider: backend.name,
        cached: false,
        promptHash: hash,
        ms: Date.now() - started,
      };
    },
  };
}

export function fixturesForced(): boolean {
  return process.env.GRADIENT_FIXTURES === '1' || process.env.GRADIENT_FIXTURES === 'true';
}
