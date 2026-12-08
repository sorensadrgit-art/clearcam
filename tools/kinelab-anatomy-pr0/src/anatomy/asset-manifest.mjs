/** Metadata gate for Anatomy Vision reference assets. No fetches, decoding or legal approval. */
const ASSET_FIELDS = ['id', 'path', 'sha256', 'bytes', 'metersPerUnit', 'side', 'parent', 'lod', 'source', 'license'];
const SOURCE_FIELDS = ['url', 'version', 'assetId', 'path'];
const LICENSE_FIELDS = ['id', 'attribution', 'changes'];
const LICENSES = new Set(['CC-BY-SA-2.1-JP', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'CC0-1.0']);
const MAX_ASSETS = 256;
const MAX_BYTES = 32 * 1024 * 1024; // Structural upper bound, not a performance budget.
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PATH = /^assets\/anatomy\/(?:[a-z0-9][a-z0-9-]{0,63}\/)*[a-z0-9][a-z0-9-]{0,63}\.glb$/;

const matches = (value, pattern) => typeof value === 'string' && value === value.trim() && pattern.test(value);
const text = (value, limit = 512) => typeof value === 'string' && value.length > 0 && value.length <= limit
  && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
const keys = (value, allowed) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === allowed.length && allowed.every(key => Object.hasOwn(value, key));

function isSourceUrl(value) {
  if (!text(value)) return false;
  try {
    const url = new URL(value);
    // Provenance links are metadata only; never use them as fetch or import inputs.
    return url.href === value && url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function invalidField(asset) {
  if (!keys(asset, ASSET_FIELDS)) return 'fields';
  if (!matches(asset.id, SLUG)) return 'id';
  if (!text(asset.path, 240) || !matches(asset.path, PATH)) return 'local GLB path';
  if (!matches(asset.sha256, /^[0-9a-f]{64}$/)) return 'SHA-256';
  if (!Number.isSafeInteger(asset.bytes) || asset.bytes < 1 || asset.bytes > MAX_BYTES) return 'byte count';
  if (!Number.isFinite(asset.metersPerUnit) || asset.metersPerUnit <= 0) return 'units';
  if (!['left', 'right', 'midline', 'none'].includes(asset.side)) return 'side';
  if (asset.parent !== null && !matches(asset.parent, SLUG)) return 'parent';
  if (!Number.isInteger(asset.lod) || asset.lod < 0 || asset.lod > 3) return 'LOD';
  const { source, license } = asset;
  if (!keys(source, SOURCE_FIELDS) || !isSourceUrl(source.url)
      || !text(source.version, 128) || !text(source.assetId, 128) || !text(source.path)) return 'source provenance';
  if (!keys(license, LICENSE_FIELDS) || !LICENSES.has(license.id)
      || !text(license.attribution) || !text(license.changes)) return 'license or attribution';
  return null;
}

function sameReview(asset, review) {
  return ASSET_FIELDS.every(field => field === 'source' || field === 'license' || asset[field] === review[field])
    && SOURCE_FIELDS.every(field => asset.source[field] === review.source[field])
    && LICENSE_FIELDS.every(field => asset.license[field] === review.license[field]);
}

/**
 * Only a separate, trusted reviewed inventory can admit an asset. The default
 * inventory is empty. Never derive reviewedAssets from the manifest itself.
 * This checks metadata, not asset bytes; the future loader must check bytes and
 * forbid external GLB subresources before decoding or fetching any dependency.
 */
export function validateManifest(manifest, { reviewedAssets = [] } = {}) {
  const errors = [];
  const fail = message => ({ valid: false, errors: [message] });
  if (!keys(manifest, ['version', 'assets']) || manifest.version !== 1 || !Array.isArray(manifest.assets)
      || manifest.assets.length > MAX_ASSETS) return fail('Expected a version 1 manifest with a bounded assets array');
  if (!Array.isArray(reviewedAssets) || reviewedAssets.length > MAX_ASSETS) return fail('Invalid reviewed inventory');

  const reviews = new Map();
  for (const asset of reviewedAssets) {
    if (invalidField(asset) || reviews.has(asset.id)) return fail('Invalid or duplicate reviewed entry');
    reviews.set(asset.id, asset);
  }
  const entries = new Map();
  const paths = new Set();
  for (const [index, asset] of manifest.assets.entries()) {
    const field = invalidField(asset);
    if (field) {
      errors.push(`Entry ${index}: invalid ${field}`);
      continue;
    }
    const { id, path } = asset;
    if (entries.has(id) || paths.has(path)) errors.push(`Entry ${index}: duplicate ID or path`);
    const review = reviews.get(id);
    if (!review || !sameReview(asset, review)) errors.push(`Entry ${index}: no exact reviewed match`);
    entries.set(id, asset);
    paths.add(path);
  }
  for (const { id, parent } of entries.values()) {
    const seen = new Set([id]);
    for (let next = parent; next !== null;) {
      if (!entries.has(next) || seen.has(next)) {
        errors.push(`Asset ${id}: missing parent or parent cycle`);
        break;
      }
      seen.add(next);
      next = entries.get(next).parent;
    }
  }
  return { valid: errors.length === 0, errors };
}
