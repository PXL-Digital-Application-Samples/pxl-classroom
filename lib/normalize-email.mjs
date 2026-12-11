// PXL Classroom - one spelling of an email address.
//
// Extracted from `lib/claim.mjs`, which re-exports it so no caller changed.
// It lived there because a claim is where an address is first read, and that
// was fine until `lib/cohort.mjs` needed it: cohort.mjs is on the graph of
// `scripts/scaffold-control-repo.mjs`, which `setup-org.yml` runs with NO
// `npm ci`, and pulling 470 lines of ECDH and AES-GCM onto that path for a trim
// and a lowercase is not what "dependency-free" was protecting.
//
// A second copy in cohort.mjs was the other option and the worse one. An
// address typed `A.Nother@Student.PXL.be` and one dispatched lowercase are one
// person, and two functions deciding that separately is how they come to
// disagree - the same reason `lib/github-login.mjs` exists as its own module
// rather than as a `.toLowerCase()` at each call site.

/**
 * An address, trimmed and lowercased, or "" when it cannot be one.
 *
 * DELIBERATELY LOOSE: one `@`, something either side, a dot in the domain, no
 * whitespace. Real validation is the roster match (under `claim`) or the domain
 * list (under `open`); this only rejects input that is not an address at all.
 * Tightening it here would refuse addresses that exist.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeEmail(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return "";
  return trimmed;
}

// What a record here can hold as an address: ajv-formats' `email` format in its
// default (full) mode, the one every validator of this repository loads and the
// one `schemas/acceptance.schema.json` puts on `claimed_email`. Copied rather
// than imported because this module runs with no `npm ci` (above);
// `tests/email-storable.test.mjs` fails when it differs from the library's.
//
// 2026-12-10, pxl-grpro-wpl1-2627: a student typed `kenan.sönmez@student.pxl.be`.
// `normalizeEmail` took it, as it is meant to, the claim was bound and the
// repository made - and the acceptance record was refused by its schema after
// all of that, so the student had a repository and was on no list. Every nightly
// Retry failed the same way. Plain ASCII is also what the institution's mailboxes
// are: that student's is `Kenan.Sonmez@`.
const STORABLE_EMAIL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;

/** The pattern itself, for the test that compares it with ajv-formats. */
export const STORABLE_EMAIL_SOURCE = STORABLE_EMAIL.source;

/**
 * Can an acceptance record (or a roster row) store this address? An address
 * `normalizeEmail` takes that this refuses - one with a letter such as `ö` - is
 * refused where it is typed, before anything is created for it, and a binding
 * holding one is asked again (`bindingMeetsRules`).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function emailStorable(value) {
  const email = normalizeEmail(value);
  return email !== "" && STORABLE_EMAIL.test(email);
}

/**
 * What a person reads about an address `emailStorable` refuses - on the student
 * page, in the hub's refusal, in the roster import and in the lecturer's own
 * correction - so none of them says something different.
 *
 * @param {string} [email] the address, when the sentence names it
 */
export function unstorableAddressMessage(email) {
  const subject = email ? `${email} has` : "That address has";
  return `${subject} a letter an email address cannot have here, such as ö or é. Type it the way your mailbox spells it, with plain letters only.`;
}
