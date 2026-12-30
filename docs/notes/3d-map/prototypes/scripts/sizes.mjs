// Raw, gzip and brotli sizes of the files a 3D view would download.
import fs from 'node:fs';
import zlib from 'node:zlib';
for (const f of process.argv.slice(2)) {
  const b = fs.readFileSync(f);
  const gz = zlib.gzipSync(b, { level: 9 }).length;
  const br = zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
  console.log(`${f.replace(/.*node_modules\//, '')}\traw ${b.length}\tgz ${gz}\tbr ${br}`);
}
