import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLabs } from '../lib/labs.ts';

test('labs turn on with ?labs=1, off with ?labs=0, and otherwise follow what this browser remembered', () => {
  assert.deepEqual(resolveLabs('?model=Monitoring&labs=1', null), { enabled: true, store: '1' });
  assert.deepEqual(resolveLabs('?labs=0', '1'), { enabled: false, store: null });
  assert.deepEqual(resolveLabs('?model=Monitoring', '1'), { enabled: true });
  assert.deepEqual(resolveLabs('', null), { enabled: false });
  assert.deepEqual(resolveLabs('?labs=yes', null), { enabled: false });
});
