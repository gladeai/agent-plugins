import assert from 'node:assert/strict'
import { test } from 'node:test'
import { importSpecifiers } from '../scripts/import-specifiers.ts'

test('audits module syntax without interpreting comments or strings', () => {
  const source = `
    /** Use import files from './skill?agent-files' when authoring. */
    const example = "import fake from 'not-a-module'";
    import value from './real.js';
    export { value } from './exported.js';
    type Snapshot = import('./types.js').Snapshot;
    const load = () => import('yaml');
  `
  assert.deepEqual(importSpecifiers(source, 'example.ts'), [
    './real.js',
    './exported.js',
    './types.js',
    'yaml',
  ])
})
