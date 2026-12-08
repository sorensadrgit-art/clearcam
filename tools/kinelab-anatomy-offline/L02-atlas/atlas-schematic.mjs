import { readFileSync } from 'node:fs';
import { searchStructures, validateCatalog } from './input/catalog.mjs';
import { validateNeuroSchematic } from './input/neuro-schematic.mjs';

// Fictional citation labels, not upstream provenance or license/rights evidence.
const fixtureLabels = new Map([
  ['fixture-workshop-card', 'Fictional workshop card F-01 (test only)'],
  ['fixture-node-notes', 'Fictional node notes F-02 (test only)']
]);
const labeledSource = (id) => Object.freeze({ id, label: fixtureLabels.get(id) });

function ownData(input, key) {
  const descriptor = Object.getOwnPropertyDescriptor(input, key);
  return descriptor?.enumerable && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

// No manifest, assets or admission metadata are accepted at this boundary.
export function buildFixtureSchematic(input) {
  try {
    if (input === null || typeof input !== 'object') return null;
    const proto = Object.getPrototypeOf(input);
    if ((proto !== Object.prototype && proto !== null) || Reflect.ownKeys(input).length !== 2) return null;
    const catalog = ownData(input, 'catalog');
    const routes = ownData(input, 'routes');
    const records = searchStructures(catalog, ''); // T25's reader enforces the private brand.
    if (records.some(({ meshId, sourceRefs }) =>
      meshId !== null || sourceRefs.some((id) => !fixtureLabels.has(id)))) return null;

    const schematic = validateNeuroSchematic(routes, catalog);
    if (schematic === null) return null;
    const sourcesById = new Map(records.map(({ id, sourceRefs }) => [id, sourceRefs]));
    return Object.freeze({
      scope: 'fictional-education-only',
      notice: 'Fictional teaching example only. No model or asset admission.',
      routes: Object.freeze(schematic.map(({ id, kind, interpretation, sourceRef, pathIds }) => Object.freeze({
        id, kind, interpretation,
        source: labeledSource(sourceRef),
        path: Object.freeze(pathIds.map((nodeId) => Object.freeze({
          id: nodeId,
          sources: Object.freeze(sourcesById.get(nodeId).map(labeledSource))
        })))
      })))
    });
  } catch {
    return null; // Malformed envelope introspection fails closed.
  }
}

if (import.meta.main) {
  const { records, routes, sourceIds } = JSON.parse(readFileSync(new URL('./atlas-fixture.json', import.meta.url), 'utf8'));
  const catalog = validateCatalog(records, { sourceIds, meshIds: [] });
  const schematic = buildFixtureSchematic({ catalog, routes });
  if (schematic === null) throw new Error('Fictional atlas fixture failed validation.');
  process.stdout.write(`${JSON.stringify(schematic, null, 2)}\n`);
}
