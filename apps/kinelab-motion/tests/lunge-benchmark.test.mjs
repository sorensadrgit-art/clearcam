import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

test('projection CLI reads the dataset workspace with optional second pass', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'lunge-bench-'));
  t.after(() => rmSync(cwd, { recursive:true, force:true }));
  const script = fileURLToPath(new URL('../bench/projected-lunge.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath,[script,...args],{cwd,encoding:'utf8'});
  const label = {id:'lunge',clip:'sample',side:'left',sha256:'sample',
    anchors:[5,15].map(frame=>({frame,points:[[1,0],[0,0],[0,1]]}))};
  writeFileSync(join(cwd,'all-clips.json'),JSON.stringify([label]));
  for (const [dir,kind] of [['projdata','native'],['stills','still']]) {
    mkdirSync(join(cwd,dir));
    writeFileSync(join(cwd,dir,'sample.'+kind+'.json'),JSON.stringify({sha256:'sample',rows:[null,null,null,{i:3,t:100,image:[]}]}));
  }
  for (const args of [[],['--stills']]) {
    const result=run(...args);
    assert.equal(result.status,0,result.stderr);
    assert.match(result.stdout,/sample,left,0.00,,,unavailable/);
  }
  assert.notEqual(run('unexpected').status,0);
});
