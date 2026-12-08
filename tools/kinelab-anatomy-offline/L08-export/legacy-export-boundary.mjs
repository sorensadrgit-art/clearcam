import { exportToCSV, exportToJSON } from './input/export-helpers.mjs';

/**
 * Scratch default-export caller. The trusted base-only reader returns
 * { kind: 'legacy-session', session } for an ID, or undefined if missing.
 * It must not consume a merged replay view. The kind tag is outside the payload;
 * this boundary checks provenance by contract, not by redacting legacy fields.
 */
export function createLegacyExporter({ readBaseSession }) {
  return function exportLegacy(sessionId, format) {
    if (typeof sessionId !== 'string' || sessionId === '') {
      throw new TypeError('Expected a legacy session ID');
    }
    const serialize = format === 'json' ? exportToJSON : format === 'csv' ? exportToCSV : null;
    if (!serialize) throw new TypeError('Expected csv or json export');

    const record = readBaseSession(sessionId);
    if (!record || !Object.hasOwn(record, 'kind') || record.kind !== 'legacy-session') {
      throw new TypeError('Expected a legacy-session record');
    }
    const session = record.session;
    if (session?.id !== sessionId) throw new TypeError('Legacy session does not match requested ID');

    return serialize(session);
  };
}
