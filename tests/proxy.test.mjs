import test from 'node:test';
import assert from 'node:assert/strict';
import {validateRemoteUrl} from '../api/proxy.js';

test('proxy accepts configured provider hosts', () => {
    assert.equal(validateRemoteUrl('https://www.dropbox.com/file.json').hostname, 'www.dropbox.com');
    assert.equal(validateRemoteUrl('https://raw.githubusercontent.com/a/b/main/file.json').hostname, 'raw.githubusercontent.com');
    assert.equal(validateRemoteUrl('https://public.dm.files.1drv.com/file.json').hostname, 'public.dm.files.1drv.com');
});

test('proxy rejects unsafe and unapproved targets', () => {
    assert.throws(() => validateRemoteUrl('http://www.dropbox.com/file.json'), /HTTPS/);
    assert.throws(() => validateRemoteUrl('https://user:pass@www.dropbox.com/file.json'), /Credentials/);
    assert.throws(() => validateRemoteUrl('https://127.0.0.1/file.json'), /Local/);
    assert.throws(() => validateRemoteUrl('https://example.com/file.json'), /approved/);
});
