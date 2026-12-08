import { validateStudyCatalog } from './catalog.mjs';
import { bindStudyProjector, validateStudyMeshes, validateStudyRoutes } from './neuro-schematic.mjs';
import { prepareStudyPractical } from './quiz-engine.mjs';
import { isStudyId, isStudyText, studyFields, studyList, studyRefs } from './study-content-fields.mjs';

const MAX_ENTRIES = 4;
const MAX_BYTES = 128 * 1024;
const INVENTORIES = new WeakMap();
const EMPTY = Object.freeze({ kind: 'empty' });
const UNAVAILABLE = Object.freeze({ kind: 'unavailable' });
const PACK_KEYS = ['schema', 'id', 'version', 'classification', 'title', 'review', 'licenses', 'sources',
  'structures', 'geometry', 'routes', 'questions'];
const PIN_KEYS = ['id', 'version', 'classification', 'byteLength', 'sha256', 'educatorReviewId', 'rightsReviewId', 'bytes'];
const RELEASE_LICENSES = new Map([
  ['CC0-1.0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  ['CC-BY-4.0', 'https://creativecommons.org/licenses/by/4.0/'],
  ['CC-BY-SA-4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'],
  ['LicenseRef-WrittenPermission', null],
]);
const byteLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), 'byteLength').get;

/**
 * A build-owned allowlist, not an importer. Supply only statically bundled
 * Uint8Array bytes with independently recorded release pins; never populate
 * this from URLs, DOM state, a selected file, or a pack's own declarations.
 * Pins cover the exact payload (including whitespace and the review records).
 */
export function createStudyReleaseInventory(input) {
  try {
    const manifest = studyFields(input, ['activeId', 'entries']);
    const entries = manifest && studyList(manifest.entries, 0, MAX_ENTRIES);
    if (!entries || (entries.length ? !isStudyId(manifest.activeId) : manifest.activeId !== null)) return null;
    const ids = new Set();
    let selected = null;
    for (const value of entries) {
      const pin = studyFields(value, PIN_KEYS);
      if (!pin || !isStudyId(pin.id) || ids.has(pin.id) || !Number.isSafeInteger(pin.version) || pin.version < 1
        || !['synthetic-test', 'educational-reference'].includes(pin.classification)
        || !isStudyId(pin.educatorReviewId) || !isStudyId(pin.rightsReviewId) || pin.educatorReviewId === pin.rightsReviewId
        || typeof pin.sha256 !== 'string' || pin.sha256.length !== 64 || /[^a-f0-9]/.test(pin.sha256)
        || !Number.isSafeInteger(pin.byteLength) || pin.byteLength < 1 || pin.byteLength > MAX_BYTES
        || !ArrayBuffer.isView(pin.bytes) || Object.getPrototypeOf(pin.bytes) !== Uint8Array.prototype
        || byteLength.call(pin.bytes) !== pin.byteLength) return null;
      ids.add(pin.id);
      if (pin.id === manifest.activeId) {
        const bytes = new Uint8Array(pin.byteLength);
        bytes.set(pin.bytes);
        selected = { ...pin, bytes };
      }
    }
    if (entries.length && !selected) return null;
    const handle = Object.freeze({});
    INVENTORIES.set(handle, selected);
    return handle;
  } catch { return null; }
}

// Intentionally empty in the app. Held review packets and test geometry must
// not be added here. A future release needs independent checks for these bytes.
export const LOCAL_STUDY_RELEASE_INVENTORY = createStudyReleaseInventory({ activeId: null, entries: [] });

export async function loadStudyRelease(inventory, { signal } = {}) {
  try {
    if (signal?.aborted || !INVENTORIES.has(inventory)) return UNAVAILABLE;
    const pin = INVENTORIES.get(inventory);
    if (!pin) return EMPTY;
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return UNAVAILABLE;
    const digest = await subtle.digest('SHA-256', pin.bytes);
    if (signal?.aborted) return UNAVAILABLE;
    const sha256 = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
    if (sha256 !== pin.sha256) return UNAVAILABLE;
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(pin.bytes);
    const content = validatePack(parseStudyJson(text), pin);
    return content ? Object.freeze({ kind: 'admitted', content }) : UNAVAILABLE;
  } catch { return UNAVAILABLE; }
}

function parseStudyJson(text) {
  const parsed = JSON.parse(text);
  // JSON.parse alone accepts last-wins duplicate fields. Inspect each JSON
  // string key (including escaped names) within its own object after syntax check.
  const stack = [];
  for (const [token, colon] of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"[\t\n\r ]*(:)?|[{}\[\]]/g)) {
    if (token === '{' || token === '[') {
      stack.push(token === '{' ? new Set() : null);
      if (stack.length > 12) return null;
    } else if (token === '}' || token === ']') stack.pop();
    else if (colon) {
      const keys = stack.at(-1);
      const key = JSON.parse(token.slice(0, -1));
      if (keys.has(key)) return null;
      keys.add(key);
    }
  }
  return parsed;
}

function reviewMatches(value, id, scope) {
  const item = studyFields(value, ['id', 'status', 'scope', 'reviewer']);
  return item?.id === id && item.status === 'approved' && item.scope === scope && isStudyText(item.reviewer, 160);
}

function readLicenses(input, synthetic, rightsId) {
  const rows = studyList(input, 1, 8);
  if (!rows) return null;
  const licenses = new Map();
  for (const value of rows) {
    const row = studyFields(value, ['id', 'notice', 'termsUrl', 'evidenceRef']);
    if (!row || licenses.has(row.id) || !isStudyText(row.notice) || row.evidenceRef !== rightsId) return null;
    if (synthetic ? row.id !== 'synthetic-original' || row.termsUrl !== null
      : !RELEASE_LICENSES.has(row.id) || row.termsUrl !== RELEASE_LICENSES.get(row.id)) return null;
    licenses.set(row.id, Object.freeze(row));
  }
  return licenses;
}

function isHttpsCitation(value) {
  if (typeof value !== 'string' || value.length > 512 || /[\s\\]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && url.href === value;
  } catch { return false; }
}

function readSources(input, synthetic, licenses) {
  const rows = studyList(input, 1, 64);
  if (!rows) return null;
  const sources = new Map();
  for (const value of rows) {
    const row = studyFields(value, ['id', 'title', 'credit', 'section', 'url', 'license']);
    if (!row || !isStudyId(row.id) || sources.has(row.id) || !licenses.has(row.license)
      || ![row.title, row.credit, row.section].every((part) => isStudyText(part, 256))
      || (synthetic ? row.url !== null : !isHttpsCitation(row.url))) return null;
    sources.set(row.id, Object.freeze(row));
  }
  return sources;
}

function validatePack(input, pin) {
  const pack = studyFields(input, PACK_KEYS);
  if (pack?.schema !== 'kinelab-study-release/v1' || pack.id !== pin.id || pack.version !== pin.version
    || pack.classification !== pin.classification || !isStudyText(pack.title, 128)) return null;
  const review = studyFields(pack.review, ['educator', 'rights']);
  if (!review || !reviewMatches(review.educator, pin.educatorReviewId, 'educational-accuracy')
    || !reviewMatches(review.rights, pin.rightsReviewId, 'static-study-distribution')) return null;
  const synthetic = pack.classification === 'synthetic-test';
  const licenses = readLicenses(pack.licenses, synthetic, pin.rightsReviewId);
  const sources = licenses && readSources(pack.sources, synthetic, licenses);
  if (!sources) return null;
  const isAttributed = ({ license, sourceRefs }) => licenses.has(license) && Boolean(studyRefs(sourceRefs, sources));
  const meshes = validateStudyMeshes(pack.geometry, isAttributed);
  if (!meshes) return null;
  const catalog = validateStudyCatalog(pack.structures, {
    sourceIds: [...sources.keys()], meshIds: [...meshes.keys()], licenseIds: licenses,
  });
  if (!catalog) return null;
  const routes = validateStudyRoutes(pack.routes, catalog, isAttributed);
  const project = routes && bindStudyProjector(meshes, catalog, routes);
  const createPractical = project && prepareStudyPractical(pack.questions, catalog, project, isAttributed);
  if (!createPractical) return null;
  return Object.freeze({ classification: pack.classification, id: pack.id, version: pack.version, title: pack.title,
    catalog, routes, project, createPractical,
    sources: Object.freeze([...sources.values()]), licenses: Object.freeze([...licenses.values()]) });
}
