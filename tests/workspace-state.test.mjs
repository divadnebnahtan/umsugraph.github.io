import test from 'node:test';
import assert from 'node:assert/strict';
import {
    WORKSPACE_VERSION,
    applyWorkspaceSections,
    createDataset,
    createWorkspace,
    migrateLegacyState,
    parseWorkspace,
    serializeWorkspace,
    stripRuntimeGraphProperties
} from '../workspace-state.js';

const graph = {
    nodes: [{id: 'a', name: 'A', x: 1, vx: 2}, {id: 'b', name: 'B'}],
    links: [{source: {id: 'a'}, target: {id: 'b'}, name: 'Member', _parallelCurvature: 0.2}]
};

function state() {
    return {
        datasets: [createDataset('data.json', graph, 'dataset-1')],
        groups: [{tag: 'club', colour: '#e0b152', radius: 1.5}],
        forces: {charge: -700},
        labels: {nodes: true}
    };
}

test('serializes a complete versioned workspace without runtime graph properties', () => {
    const workspace = JSON.parse(serializeWorkspace(state()));
    assert.equal(workspace.version, WORKSPACE_VERSION);
    assert.deepEqual(Object.keys(workspace.sections), ['data', 'groups', 'forces', 'labels']);
    assert.equal(workspace.sections.data.datasets[0].graph.nodes[0].x, undefined);
    assert.equal(workspace.sections.data.datasets[0].graph.links[0]._parallelCurvature, undefined);
    assert.equal(workspace.sections.data.datasets[0].graph.links[0].source, 'a');
});

test('exports selected sections only', () => {
    const workspace = createWorkspace(state(), ['data', 'groups']);
    assert.deepEqual(Object.keys(workspace.sections), ['data', 'groups']);
});

test('selected imports replace sections and preserve unselected state', () => {
    const current = state();
    const imported = createWorkspace({...state(), groups: [{tag: 'person'}], forces: {charge: -1}});
    const next = applyWorkspaceSections(current, imported, ['groups']);
    assert.deepEqual(next.groups, [{tag: 'person'}]);
    assert.deepEqual(next.forces, {charge: -700});
    assert.equal(next.datasets[0].id, 'dataset-1');
});

test('data import preserves snapshot dataset order', () => {
    const first = createDataset('first.json', graph, 'first');
    const second = createDataset('second.json', graph, 'second');
    const imported = createWorkspace({...state(), datasets: [second, first]});
    const next = applyWorkspaceSections(state(), imported, ['data']);
    assert.deepEqual(next.datasets.map(item => item.id), ['second', 'first']);
});

test('rejects invalid and future workspaces without changing input state', () => {
    const current = state();
    const before = structuredClone(current);
    assert.throws(() => parseWorkspace('{bad'), /Invalid JSON/);
    const future = createWorkspace(current);
    future.version = WORKSPACE_VERSION + 1;
    assert.throws(() => parseWorkspace(future), /newer/);
    assert.deepEqual(current, before);
});

test('migrates legacy base64 datasets', () => {
    const base64 = Buffer.from(JSON.stringify({nodes: [{id: 'a'}], links: []})).toString('base64');
    const migrated = migrateLegacyState({data: [{name: 'legacy.json', base64}], groups: [{tag: 'club'}]});
    assert.equal(migrated.sections.data.datasets[0].name, 'legacy.json');
    assert.equal(migrated.sections.data.datasets[0].graph.nodes[0].id, 'a');
});

test('stripRuntimeGraphProperties does not mutate its input', () => {
    const before = structuredClone(graph);
    stripRuntimeGraphProperties(graph);
    assert.deepEqual(graph, before);
});
