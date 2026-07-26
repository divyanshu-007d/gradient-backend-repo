/**
 * @gradient/engine — the decision loop.
 *
 * Everything here is server-side and store-backed. It reads the Growth Contract
 * and the event stream, and it writes typed artifacts: cluster definitions,
 * diagnoses, candidates, predictions, experiments, ledger updates.
 */

export * from './features.js';
export * from './kmeans.js';
export * from './clustering.js';
export * from './diagnosis.js';
export * from './lint.js';
export * from './layout-render.js';
export * from './validation.js';
export * from './generation.js';
export * from './gbm.js';
export * from './predictor.js';
export * from './training-corpus.js';
export * from './paths.js';
export * from './crawl.js';
export * from './scan.js';
export * from './redesign.js';
export * from './onboarding.js';
export * from './gate.js';
export * from './experiments.js';
export * from './llm/index.js';
