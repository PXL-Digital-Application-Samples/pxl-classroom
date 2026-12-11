// Whether a document may be saved, from what its schema says of it now and of
// the copy it replaces. One rule for the hub (lib/record-write-check.mjs) and
// the Admin Panel (frontend/src/lib/schema-check.js), which validate with
// different Ajv instances and decide alike.
//
// A write may not turn a valid document into an invalid one. A file already
// invalid on disk (written before a schema tightened, or by a path that never
// checked) may be written again, with a warning, because refusing it would
// fail what works today over data this write did not make.
//
// Isomorphic and dependency-free.

/**
 * Ajv errors as up to three "path rule" reasons. Names the field and the rule,
 * never the value, because the hub's reasons reach a public log.
 *
 * @param {Array<{instancePath?: string, message?: string}>|null|undefined} errors
 */
export function describeSchemaErrors(errors) {
  return (errors || []).slice(0, 3).map((e) => `${e.instancePath || "(the document)"} ${e.message}`).join("; ");
}

/**
 * @param {string} now  the reasons the new document fails, "" when valid
 * @param {string|null|undefined} before  "" valid, a reason when invalid, null
 *   when there is no document yet, undefined when one could not be read
 * @returns {{ refuse: string, warn: string }} at most one of them non-empty
 */
export function writeVerdict(now, before) {
  if (!now) return { refuse: "", warn: "" };
  const wasInvalid = before === undefined || (before !== null && before !== "");
  return wasInvalid ? { refuse: "", warn: now } : { refuse: now, warn: "" };
}
