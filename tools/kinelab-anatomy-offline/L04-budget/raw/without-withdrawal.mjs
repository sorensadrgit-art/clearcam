// Negative control only: exercise the identical tests with the demand-withdrawal call omitted in memory.
import { registerHooks } from 'node:module';

const target = new URL('../cross-contract-witness.mjs', import.meta.url).href;
const statement = '        if (!policy.maxPending) scheduler.tick({ face: false });';
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url !== target) return loaded;
    const source = Buffer.from(loaded.source).toString('utf8');
    if (source.split(statement).length !== 2) throw new Error('Expected one exact suspension statement.');
    return { ...loaded, source: source.replace(statement, '        // Control: keep the obsolete T08 demand active.') };
  },
});
