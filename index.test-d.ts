// Compiled by `npm test`, never run. The first half follows extract-zip's own index.test-d.ts (BSD-2-Clause, see THIRD-PARTY-NOTICES.md).
// One difference is on purpose: `zipfile` is not yauzl's class, so a callback that relies on that must not compile.
import { Entry, ZipFile } from 'yauzl';
import * as extractNamespace from '.';
import extract from '.';
import required = require('.');

const zip = '/path/to/zip';
const dir = '/path/to/dir';

let options: extractNamespace.Options = { dir };
options = {
  dir,
  defaultDirMode: 0o700,
  defaultFileMode: 0o600,
  onEntry: (entry: Entry, zipfile: extractNamespace.ZipFile): void => {
    console.log(entry, zipfile);
  }
};

export async function run(signal: AbortSignal): Promise<void> {
  await extract(zip, options);
  await required(new Uint8Array(), { dir, signal, maxEntries: 1, maxSize: 1, maxRatio: 1 });
  await extract(zip, { dir, onEntry (entry, zipfile) { entry.fileName = `${zipfile.entriesRead}/${zipfile.entryCount}`; } });
  await extract(zip, { dir, onEntry: async () => {} });
  // @ts-expect-error zipfile has no close()
  await extract(zip, { dir, onEntry: (entry: Entry, zipfile: ZipFile) => { zipfile.close(); } });
  // @ts-expect-error dir is required
  await extract(zip, {});
  const code: extract.ErrorCode = 'ERR_ZIP_UNSAFE';
  console.log(code);
}
