/**
 * @gradient/schema — the single source of truth.
 *
 * Shared by the SDK, the ingestion validator, the LLM output validator, and the
 * dashboard types. Drift between those four is the class of bug that eats a
 * hackathon; sharing the schema makes it a compile error instead.
 */

export * from './primitives.js';
export * from './tree.js';
export * from './composition.js';
export * from './events.js';
export * from './contract.js';
export * from './registry.js';
export * from './cluster.js';
export * from './diagnosis.js';
export * from './scan.js';
export * from './redesign.js';
export * from './candidate.js';
export * from './gate.js';
export * from './experiment.js';
export * from './ledger.js';
