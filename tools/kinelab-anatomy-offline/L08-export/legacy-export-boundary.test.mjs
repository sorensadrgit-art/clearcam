import { createLegacyExporter } from './legacy-export-boundary.mjs';
import { registerLegacyExportContract } from './support/legacy-export-contract.mjs';

registerLegacyExportContract(createLegacyExporter);
