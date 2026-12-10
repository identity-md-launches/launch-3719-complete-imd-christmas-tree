import { goalHexToUuid } from '../protocol/index.mjs';

export const API_ORIGIN = 'https://api.imd.fun';

export function requireEvidence(condition, message) {
  if (!condition) throw new TypeError(message);
}

export function goalRoutes(goal) {
  const root = `${API_ORIGIN}/goals/${goalHexToUuid(goal)}`;
  return {
    status: root,
    items(after) {
      const query = new URLSearchParams({ limit: '50' });
      if (after !== null) query.set('after', after);
      return `${root}/items?${query}`;
    },
  };
}

export function validateStatus(status, goal) {
  requireEvidence(status?.jobId === goal && status.orchestrated === false &&
    status.items?.total === 50 && status.items.accepted === 50,
  'Expected the bound fixed Goal with exactly 50 accepted items');
}

function validatePage(response, goal, rows, cursors) {
  requireEvidence(response?.jobId === goal && Array.isArray(response.items) &&
    response.items.length > 0 && rows.length + response.items.length <= 50,
  'Invalid Goal item page or excess items');
  const { next } = response;
  requireEvidence(next === null || (typeof next === 'string' &&
    next.length > 0 && !cursors.has(next)), 'Missing or repeated Goal page cursor');
  rows.push(...response.items);
  if (next !== null) {
    requireEvidence(rows.length < 50, 'Additional page after 50 Goal items');
    cursors.add(next);
  }
}

export function reconcilePages({ status, pages }, goal) {
  validateStatus(status, goal);
  requireEvidence(Array.isArray(pages) && pages.length > 0 && pages.length <= 50, 'Missing Goal item pages');
  const rows = [];
  const cursors = new Set();
  let after = null;
  for (const [index, page] of pages.entries()) {
    requireEvidence(page?.after === after, 'Goal page cursor chain mismatch');
    validatePage(page.response, goal, rows, cursors);
    after = page.response.next;
    requireEvidence((after === null) === (index === pages.length - 1), 'Incomplete or extra Goal pages');
  }
  requireEvidence(rows.length === 50, 'Expected exactly 50 Goal item records');
  return rows;
}

async function publicJson(url, fetchPublic) {
  const response = await fetchPublic(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: { accept: 'application/json' },
  });
  requireEvidence(response.ok, `Public IMD GET failed (${response.status}) for ${url}`);
  return response.json();
}

// fetchPublic is injectable for transport tests. These reads discover evidence.
// They do not attest to admission, accepted submission bytes or independence.
export async function fetchPublicGoal(goal, fetchPublic = globalThis.fetch) {
  const routes = goalRoutes(goal);
  const uuid = goalHexToUuid(goal);
  const status = await publicJson(routes.status, fetchPublic);
  validateStatus(status, uuid);
  const rows = [];
  const cursors = new Set();
  const pages = [];
  let after = null;
  do {
    const response = await publicJson(routes.items(after), fetchPublic);
    validatePage(response, uuid, rows, cursors);
    pages.push({ after, response });
    after = response.next;
  } while (after !== null);
  reconcilePages({ status, pages }, uuid);
  return { status, pages };
}
