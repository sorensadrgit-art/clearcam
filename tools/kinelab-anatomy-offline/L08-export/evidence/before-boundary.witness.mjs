import { exportToCSV, exportToJSON } from '../input/export-helpers.mjs';
import { registerLegacyExportContract } from '../support/legacy-export-contract.mjs';

// Deliberately unguarded scratch caller for the RED control only. This is not
// an app caller. Its needless sidecar read is discarded, never serialized.
registerLegacyExportContract((sources) => (sessionId, format) => {
  sources.readVisualSidecar?.(sessionId);
  const session = sources.readBaseSession(sessionId)?.session;
  return (format === 'csv' ? exportToCSV : exportToJSON)(session);
});
