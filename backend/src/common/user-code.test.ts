import assert from 'node:assert/strict';
import { test } from 'node:test';
import { userCodeOf } from './user-code';

test('a 用戶編號 typed or read out in any case, with spaces or dashes, or O, I and L for 0 and 1, is found', () => {
  assert.equal(userCodeOf('s9wvnk'), 'S9WVNK');
  assert.equal(userCodeOf(' S9W-VNK '), 'S9WVNK');
  assert.equal(userCodeOf('o1ilxz'), '0111XZ');
});
