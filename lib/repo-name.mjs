// The name a student's or a team's repository gets, from the assignment's
// `repository_name_pattern`.
//
// ONE SPELLING (review 2026-10-14): acceptance named the repository with its
// own function, while the team card, the Teams tab's rename preview and the
// student page each wrote the substitution again - with a different fallback
// for a missing pattern (`<id>-{team_slug}` where acceptance used the bare
// slug). The pattern is required, so the fallback is acceptance's, kept for a
// document that has none. Isomorphic: no imports.

/**
 * @param {string|null|undefined} pattern  `repository_name_pattern`
 * @param {{ teamSlug?: string|null, login?: string|null }} who
 *   the team's slug for a team repository, and the login of the student
 *   accepting or viewing (a team pattern may name `{github_login}` too, and
 *   every caller gives that student's). On a team assignment whose pattern
 *   names `{github_login}`, the repository is named after the member who
 *   accepts first, and a teammate's page works out a name from their own login
 *   that does not exist. The form allows it and it is rare, so it is accepted
 *   rather than refused.
 */
export function repositoryNameFor(pattern, { teamSlug = null, login = null } = {}) {
  const subject = teamSlug || login || "";
  if (!pattern) return subject;
  return String(pattern)
    .replace("{team_slug}", subject)
    .replace("{github_login}", login || subject);
}

/**
 * The slug a typed team name becomes. One spelling for the student page and
 * the hub, which had one each.
 *
 * @param {unknown} name
 */
export function slugifyTeamName(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// GitHub's own limits on a repository name: at most 100 characters (its
// refusal reads "name is too long (maximum is 100 characters)", quoted in
// frontend/src/lib/blank-starter.js), of letters, digits, `.`, `_` and `-`.
// The longest a placeholder can make: a GitHub login is at most 39 characters,
// a team slug at most 64 (acceptance/accept.mjs refuses a longer one).
export const REPO_NAME_MAX = 100;
const MAX_LOGIN = 39;
const MAX_TEAM_SLUG = 64;
// Room a team pattern must leave for its slug, or the form refuses it: under
// this, ordinary team names would not fit.
const MIN_TEAM_SLUG_ROOM = 20;

/**
 * Why GitHub would refuse this repository name, or "" when it would not.
 * Asked before anything is created for it: by the editor of the pattern, by
 * the student page of the team name, and by the hub (acceptance/accept.mjs).
 *
 * @param {string} name
 */
export function repositoryNameProblem(name) {
  const text = String(name ?? "");
  if (!text) return "is empty";
  if (text.length > REPO_NAME_MAX) return `would be ${text.length} characters long, and GitHub allows ${REPO_NAME_MAX}`;
  const bad = [...new Set(text.match(/[^A-Za-z0-9._-]/g) || [])];
  if (bad.length) return `would contain ${bad.map((c) => (c === " " ? "a space" : `"${c}"`)).join(", ")}, and GitHub allows only letters, digits, ".", "_" and "-"`;
  return "";
}

/**
 * Why a `repository_name_pattern` can make a name GitHub refuses, or "". The
 * part the lecturer typed must be allowed characters, and the longest name it
 * can make must fit: a login can always be 39 characters, so an individual
 * pattern is judged at that; a team pattern must leave the slug at least
 * MIN_TEAM_SLUG_ROOM characters, and a team name longer than what is left is
 * refused where it is typed (the student page, the hub).
 *
 * @param {string} pattern
 */
export function patternNameProblem(pattern) {
  const text = String(pattern ?? "");
  const literal = text.replace(/\{github_login\}|\{team_slug\}/g, "");
  if (literal) {
    const charProblem = repositoryNameProblem(literal.slice(0, REPO_NAME_MAX));
    if (charProblem.startsWith("would contain")) return `The repository names it makes ${charProblem}.`;
  }
  const hasLogin = text.includes("{github_login}");
  const hasTeam = text.includes("{team_slug}");
  const withLogin = literal.length + (hasLogin ? MAX_LOGIN : 0);
  if (hasTeam) {
    const room = Math.min(MAX_TEAM_SLUG, REPO_NAME_MAX - withLogin);
    if (room < MIN_TEAM_SLUG_ROOM) {
      return `This pattern leaves ${Math.max(room, 0)} characters for the team's name in a repository name, and GitHub allows ${REPO_NAME_MAX} in all. Shorten the part around {team_slug}.`;
    }
    return "";
  }
  if (withLogin > REPO_NAME_MAX) {
    return `With a GitHub username of the longest length (${MAX_LOGIN} characters), the repository name would be ${withLogin} characters long, and GitHub allows ${REPO_NAME_MAX}. Shorten the part around {github_login}.`;
  }
  return "";
}

/**
 * Repositories a student can reach that the pattern made for some OTHER login,
 * each with that login. For an individual assignment these are either a
 * classmate's they were added to or their own from before they renamed their
 * account; `renamedOwnRepo` tells which, once somebody has asked GitHub who those
 * logins are.
 *
 * Only `prefix{github_login}suffix`, in this organization. Not a name ending in
 * their own login: `lab-2-ann` is another assignment's repository of Ann's, not
 * `lab-{github_login}` for an account called `2-ann`.
 *
 * @param {Array<{name?: string, owner?: {login?: string}}>} repos
 * @param {{ org: string, pattern: string|null|undefined, login: string }} who
 * @returns {Array<{repo: object, login: string}>}
 */
export function renamedRepoCandidates(repos, { org, pattern, login }) {
  const parts = String(pattern ?? "").split("{github_login}");
  if (parts.length !== 2 || /[{}]/.test(parts[0] + parts[1])) return [];
  const [prefix, suffix] = parts.map((p) => p.toLowerCase());
  const today = repositoryNameFor(pattern, { login }).toLowerCase();
  const own = `-${String(login ?? "").toLowerCase()}`;
  const found = [];
  for (const repo of repos || []) {
    const original = String(repo?.name ?? "");
    const name = original.toLowerCase();
    if (String(repo?.owner?.login ?? "").toLowerCase() !== String(org ?? "").toLowerCase()) continue;
    if (name === today || name.length <= prefix.length + suffix.length) continue;
    if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue;
    const carried = original.slice(prefix.length, original.length - suffix.length);
    if (carried.toLowerCase().endsWith(own)) continue;
    found.push({ repo, login: carried });
  }
  return found;
}

/**
 * The repository a student had before renaming their account. It keeps the name
 * it was given (lib/login-rename.mjs), so the name the pattern makes from today's
 * login does not exist, and a page that stopped there offered Accept over their
 * work.
 *
 * WHAT MAKES IT THEIRS IS THAT NOBODY HOLDS THE NAME IT WAS MADE FOR. A classmate's
 * repository they were added to fits the pattern just as well, and its login is a
 * living account. `goneLogins` is the lowercased logins GitHub answered 404 for.
 * Exactly one, or null: null is "not known", the caller offers Accept as usual, and
 * the hub decides from the record by account id. A name somebody has since
 * registered lands there too, which is the safe side.
 *
 * @param {Array<{name?: string, owner?: {login?: string}}>} repos
 * @param {{ org: string, pattern: string|null|undefined, login: string }} who
 * @param {Set<string>} [goneLogins]
 * @returns {object|null}
 */
export function renamedOwnRepo(repos, who, goneLogins = new Set()) {
  const fits = renamedRepoCandidates(repos, who).filter((c) => goneLogins.has(c.login.toLowerCase()));
  return fits.length === 1 ? fits[0].repo : null;
}
