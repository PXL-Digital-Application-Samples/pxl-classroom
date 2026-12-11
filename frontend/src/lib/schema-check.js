// Whether the Admin Panel may write a document, asked before it writes it: the
// hub's own rule (lib/write-verdict.mjs), with the page's validator. A write
// may not turn a valid document into an invalid one; one already invalid is
// written again, because refusing would block what works today over data this
// write did not make.
//
// Audit 2026-12-11: a state change, a dashboard repair and the retired copy of
// a deleted assignment were committed with no schema check at all.

import { validateAgainst } from './validate.js'
import { describeSchemaErrors, writeVerdict } from '../../../lib/write-verdict.mjs'

async function problems(schemaName, doc) {
  const { valid, errors } = await validateAgainst(schemaName, structuredClone(doc))
  return valid ? '' : describeSchemaErrors(errors)
}

/**
 * Why this write is refused, or ''.
 *
 * @param {string} schemaName
 * @param {object} doc  what is about to be written
 * @param {object|null|undefined} [before]  the stored document: null when there
 *   is none, undefined when it could not be read. Left out, the document is
 *   judged alone, as a new one is.
 */
export async function schemaRefusal(schemaName, doc, before = null) {
  const now = await problems(schemaName, doc)
  if (!now) return ''
  const prior = before === null ? null : before === undefined ? undefined : await problems(schemaName, before)
  return writeVerdict(now, prior).refuse
}
