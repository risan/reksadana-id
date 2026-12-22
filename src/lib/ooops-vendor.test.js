import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const VENDOR_DIR = new URL('./vendor/ooops/', import.meta.url);
const { files } = JSON.parse(readFileSync(new URL('manifest.json', VENDOR_DIR), 'utf8'));

test('the vendored Ooops! directory holds exactly the files of its manifest', () => {
  assert.deepEqual(readdirSync(VENDOR_DIR).sort(), [...Object.keys(files), 'manifest.json'].sort());
});

test('every vendored Ooops! file is unchanged since the export', () => {
  for (const [name, expected] of Object.entries(files)) {
    const actual = createHash('sha256').update(readFileSync(new URL(name, VENDOR_DIR))).digest('hex');

    assert.equal(actual, expected, `${name} differs from manifest.json. Change it in Ooops! and export it again.`);
  }
});
