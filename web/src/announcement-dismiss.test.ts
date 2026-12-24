import assert from 'node:assert/strict';
import test from 'node:test';
import {
  announcementDismissKey,
  announcementDismissible,
  dismissAnnouncement,
  readDismissedAnnouncement,
} from './announcement-dismiss';

const memory = () => {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
};

test('only the 一般 level can be closed', () => {
  assert.equal(announcementDismissible('INFO'), true);
  assert.equal(announcementDismissible('IMPORTANT'), false);
  assert.equal(announcementDismissible('URGENT'), false);
});

test('a closed announcement stays closed until its wording or level changes', () => {
  const storage = memory();
  const key = announcementDismissKey('INFO', 'Android 版已推出', null);
  assert.equal(readDismissedAnnouncement(storage), null);
  dismissAnnouncement(key, storage);
  assert.equal(readDismissedAnnouncement(storage), key);
  assert.notEqual(readDismissedAnnouncement(storage), announcementDismissKey('INFO', 'Android 版已推出，登入更方便', null));
  assert.notEqual(readDismissedAnnouncement(storage), announcementDismissKey('INFO', 'Android 版已推出', '简体'));
  assert.notEqual(readDismissedAnnouncement(storage), announcementDismissKey('URGENT', 'Android 版已推出', null));
});

test('missing or throwing storage never breaks it', () => {
  const throwing = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('denied');
    },
  };
  assert.equal(readDismissedAnnouncement(null), null);
  assert.equal(readDismissedAnnouncement(throwing), null);
  assert.doesNotThrow(() => dismissAnnouncement('x', null));
  assert.doesNotThrow(() => dismissAnnouncement('x', throwing));
});
