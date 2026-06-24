import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeDatasets} from '../graph-data.js';

const base = {
    nodes: [{id: 'club', name: 'Base', tags: ['club', 'active']}, {id: 'person', name: 'Person'}],
    links: [{source: 'club', target: 'person', name: 'President'}]
};
const override = {
    nodes: [{id: 'club', name: 'Override', tags: ['featured']}],
    links: []
};

test('dataset ordering controls merge priority without mutating sources', () => {
    const beforeBase = structuredClone(base);
    const beforeOverride = structuredClone(override);
    assert.equal(mergeDatasets([base, override]).nodes.find(node => node.id === 'club').name, 'Base');
    assert.equal(mergeDatasets([override, base]).nodes.find(node => node.id === 'club').name, 'Override');
    assert.deepEqual(base, beforeBase);
    assert.deepEqual(override, beforeOverride);
});

test('negative nodes remove nodes and their links at the higher priority position', () => {
    const merged = mergeDatasets([{nodes: [{id: '-person'}], links: []}, base]);
    assert.equal(merged.nodes.some(node => node.id === 'person'), false);
    assert.equal(merged.links.length, 0);
});

test('negative tags and links retain incremental removal behavior', () => {
    const removals = {
        nodes: [{id: 'club', tags: ['-active']}],
        links: [{source: 'club', target: 'person', name: '-President'}]
    };
    const merged = mergeDatasets([removals, base]);
    assert.deepEqual(merged.nodes.find(node => node.id === 'club').tags, ['club']);
    assert.equal(merged.links.length, 0);
});
