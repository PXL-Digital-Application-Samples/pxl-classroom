// Whether a document may be saved, asked before it is saved.
//
// 2026-12-10: acceptance/accept.mjs wrote the acceptance record unchecked, and
// the first schema check ran in scripts/record-acceptance.sh after the
// repository existed. A field the schema refused (`claimed_email:
// kenan.sönmez@...`) left a student with a repository and no record. Every
// document accept.mjs saves is judged here first, before anything is pushed or
// provisioned.
//
// A write may not turn a valid document into an invalid one. A file already
// invalid on disk (written before a schema tightened; the hub never checked
// team or claim files before) may be written again, with a warning, because
// refusing it would fail what works today over data this write did not make.
//
// Validated on copies: the validator fills schema defaults in, and that would
// write answers nobody gave (lib/validate.mjs `useDefaults`). The reasons name
// the field and the rule, never the value, because they reach a public log.

import { validateAgainst } from "./validate.mjs";
import { describeSchemaErrors, writeVerdict } from "./write-verdict.mjs";

/** "" when valid, else up to three "path rule" reasons. */
export function schemaProblems(schemaName, doc) {
  const { valid, errors } = validateAgainst(schemaName, structuredClone(doc));
  return valid ? "" : describeSchemaErrors(errors);
}

/**
 * @param {string} schemaName
 * @param {object} doc    what is about to be written
 * @param {object|null|undefined} before  the document on disk: null when there
 *   is none, undefined when there is one that could not be read
 * @returns {{ refuse: string, warn: string }} at most one of them non-empty
 */
export function judgeWrite(schemaName, doc, before) {
  const now = schemaProblems(schemaName, doc);
  if (!now) return { refuse: "", warn: "" };
  const prior = before === null ? null : before === undefined ? undefined : schemaProblems(schemaName, before);
  return writeVerdict(now, prior);
}
