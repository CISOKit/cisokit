/**
 * Slice entry point registered in ../assurance/registry.mjs.
 * mount adds API routes. workerJobs run in the worker loop with
 * (db, {now, ring}) and must be bounded and idempotent. apiJobs run on an
 * interval inside the API process, which holds the AI provider settings.
 */
export function mount() {}
export const workerJobs = [];
export const apiJobs = [];
