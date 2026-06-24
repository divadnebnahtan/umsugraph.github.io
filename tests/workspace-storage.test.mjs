import test from 'node:test';
import assert from 'node:assert/strict';
import {WorkspaceStore, createAutosave, createShareUrl, normalizeProviderUrl} from '../workspace-storage.js';

const graph = {nodes: [], links: []};

test('autosave coalesces rapid changes and saves the latest state', async () => {
    const saved = [];
    let state = {datasets: [], groups: [], forces: {}, labels: {}};
    const store = {save: async workspace => saved.push(workspace)};
    const autosave = createAutosave({store, getState: () => state, delay: 5});
    autosave.schedule();
    state = {...state, datasets: [{id: 'latest', name: 'latest.json', graph}]};
    autosave.schedule();
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(saved.length, 1);
    assert.equal(saved[0].sections.data.datasets[0].id, 'latest');
});

test('autosave follows an in-flight save with a newly dirty state', async () => {
    const saved = [];
    let releaseFirst;
    let state = {datasets: [], groups: [], forces: {}, labels: {}};
    const store = {
        save: workspace => new Promise(resolve => {
            saved.push(workspace);
            if (saved.length === 1) releaseFirst = resolve;
            else resolve();
        })
    };
    const autosave = createAutosave({store, getState: () => state, delay: 100});
    autosave.schedule();
    const firstFlush = autosave.flush();
    await Promise.resolve();
    state = {...state, groups: [{tag: 'new'}]};
    autosave.schedule();
    releaseFirst();
    await firstFlush;
    await autosave.flush();
    assert.equal(saved.length, 2);
    assert.deepEqual(saved[1].sections.groups.items, [{tag: 'new'}]);
});

test('normalizes supported provider URLs and rejects unsafe schemes', () => {
    assert.match(normalizeProviderUrl('https://www.dropbox.com/s/a/file.json?dl=0'), /dl=1/);
    assert.equal(
        normalizeProviderUrl('https://github.com/example/repo/blob/main/state.json'),
        'https://raw.githubusercontent.com/example/repo/main/state.json'
    );
    assert.equal(
        normalizeProviderUrl('https://drive.google.com/file/d/file-id/view?usp=sharing'),
        'https://drive.google.com/uc?export=download&id=file-id'
    );
    assert.match(normalizeProviderUrl('https://1drv.ms/u/s!example'), /^https:\/\/api\.onedrive\.com\/v1\.0\/shares\/u!/);
    assert.throws(() => normalizeProviderUrl('http://localhost/state.json'), /HTTPS/);
    assert.throws(() => normalizeProviderUrl('https://example.com/state.json'), /Supported providers/);
});

test('share URLs retain backward-compatible page state while using workspace parameter', () => {
    const share = new URL(createShareUrl(
        'https://raw.githubusercontent.com/example/repo/main/state.json',
        'https://graph.example/?state=old&autosave=1'
    ));
    assert.equal(share.searchParams.has('state'), false);
    assert.equal(share.searchParams.has('autosave'), false);
    assert.match(share.searchParams.get('workspace'), /^https:\/\/raw\.githubusercontent\.com/);
});

function fakeOpenDb(initial = {}) {
    const records = new Map(Object.entries(initial));
    const db = {
        get: async (_store, key) => records.get(key),
        put: async (_store, value, key) => records.set(key, structuredClone(value)),
        delete: async (_store, key) => records.delete(key)
    };
    return {openDB: async () => db, records};
}

test('legacy browser storage migrates only when no v2 workspace exists', async () => {
    const base64 = Buffer.from(JSON.stringify(graph)).toString('base64');
    const fake = fakeOpenDb({state: {data: [{name: 'legacy.json', base64}]}});
    const store = new WorkspaceStore(fake.openDB);
    const result = await store.migrateLegacyStorage();
    assert.equal(result.migrated, true);
    assert.equal(result.workspace.sections.data.datasets[0].name, 'legacy.json');
    assert.equal(fake.records.has('state'), false);
    assert.equal(fake.records.has('workspace:v2'), true);
});

test('failed legacy migration preserves the legacy record', async () => {
    const fake = fakeOpenDb({state: {data: [{name: 'broken.json', base64: 'not-json'}]}});
    const store = new WorkspaceStore(fake.openDB);
    await assert.rejects(() => store.migrateLegacyStorage(), /Could not migrate/);
    assert.equal(fake.records.has('state'), true);
    assert.equal(fake.records.has('workspace:v2'), false);
});
