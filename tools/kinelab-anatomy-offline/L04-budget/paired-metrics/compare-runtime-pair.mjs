import { openSync, fstatSync, readSync, closeSync } from 'node:fs';
import { compareRuntimePair } from './runtime-pair.mjs';

const MAX_BYTES = 2 * 1024 * 1024;
function readReceipt(path) {
  const fd = openSync(path, 'r');
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size < 1 || info.size > MAX_BYTES) throw new Error('Expected a bounded regular receipt file.');
    const bytes = Buffer.alloc(info.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const n = readSync(fd, bytes, size, bytes.length - size, null);
      if (!n) break;
      size += n;
    }
    if (size !== info.size) throw new Error('Receipt size changed while reading.');
    return JSON.parse(bytes.toString('utf8', 0, size));
  } finally { closeSync(fd); }
}

try {
  if (process.argv.length !== 4) throw new Error('Usage: node compare-runtime-pair.mjs OFF.json ON.json');
  const [off, on] = process.argv.slice(2).map(readReceipt);
  console.log(JSON.stringify(compareRuntimePair(off, on), null, 2));
} catch (error) {
  // Do not echo receipt content or paths (including JSON parser error previews).
  const code = /^[A-Z_]+$/.test(error?.code ?? '') ? error.code : 'INPUT_REQUIRED';
  console.error(`T22 development comparison rejected: ${code}`);
  process.exitCode = 1;
}
