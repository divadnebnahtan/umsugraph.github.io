export const WORKSPACE_FORMAT = 'umsugraph-workspace';
export const WORKSPACE_VERSION = 2;
export const WORKSPACE_SECTIONS = ['data', 'groups', 'forces', 'labels'];

const RUNTIME_GRAPH_KEYS = new Set(['x', 'y', 'vx', 'vy', 'fx', 'fy', 'index', '_parallelCurvature']);

function clone(value) {
    return value === undefined ? undefined : structuredClone(value);
}

function endpointId(value) {
    return value && typeof value === 'object' ? value.id : value;
}

function assertPlainObject(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${label} must be an object.`);
    }
}

export function stripRuntimeGraphProperties(graph) {
    validateGraph(graph);
    return {
        nodes: graph.nodes.map(node => Object.fromEntries(
            Object.entries(node).filter(([key]) => !RUNTIME_GRAPH_KEYS.has(key))
        )),
        links: graph.links.map(link => {
            const cleaned = Object.fromEntries(
                Object.entries(link).filter(([key]) => !RUNTIME_GRAPH_KEYS.has(key))
            );
            cleaned.source = endpointId(link.source);
            cleaned.target = endpointId(link.target);
            return cleaned;
        })
    };
}

export function validateGraph(graph, label = 'Dataset graph') {
    assertPlainObject(graph, label);
    if (!Array.isArray(graph.nodes) || !Array.isArray(graph.links)) {
        throw new Error(`${label} must contain nodes and links arrays.`);
    }
    const ids = new Set();
    graph.nodes.forEach((node, index) => {
        assertPlainObject(node, `${label} node ${index + 1}`);
        if (!['string', 'number'].includes(typeof node.id) || String(node.id).length === 0) {
            throw new Error(`${label} node ${index + 1} has an invalid id.`);
        }
        const id = String(node.id);
        if (ids.has(id)) throw new Error(`${label} contains duplicate node id "${id}".`);
        ids.add(id);
    });
    graph.links.forEach((link, index) => {
        assertPlainObject(link, `${label} link ${index + 1}`);
        const source = endpointId(link.source);
        const target = endpointId(link.target);
        if (!['string', 'number'].includes(typeof source) || !['string', 'number'].includes(typeof target)) {
            throw new Error(`${label} link ${index + 1} has invalid endpoints.`);
        }
    });
    return true;
}

export function createDataset(name, parsedGraph, id = crypto.randomUUID()) {
    if (typeof name !== 'string' || !name.trim()) throw new Error('Dataset name is required.');
    if (typeof id !== 'string' || !id) throw new Error('Dataset id is required.');
    return {id, name: name.trim(), graph: stripRuntimeGraphProperties(parsedGraph)};
}

function validateGroups(items) {
    if (!Array.isArray(items)) throw new Error('Groups must be an array.');
    items.forEach((group, index) => {
        assertPlainObject(group, `Group ${index + 1}`);
        if (typeof group.tag !== 'string') throw new Error(`Group ${index + 1} requires a tag.`);
        if (group.colour !== undefined && !/^#[0-9a-f]{6}$/i.test(group.colour)) {
            throw new Error(`Group ${index + 1} has an invalid colour.`);
        }
        if (group.radius !== undefined && (!Number.isFinite(group.radius) || group.radius <= 0 || group.radius > 1000)) {
            throw new Error(`Group ${index + 1} has an invalid radius.`);
        }
    });
}

function validateSection(name, section) {
    assertPlainObject(section, `${name} section`);
    if (name === 'data') {
        if (!Array.isArray(section.datasets)) throw new Error('Data section requires a datasets array.');
        const ids = new Set();
        section.datasets.forEach((dataset, index) => {
            assertPlainObject(dataset, `Dataset ${index + 1}`);
            if (typeof dataset.id !== 'string' || !dataset.id) throw new Error(`Dataset ${index + 1} requires an id.`);
            if (ids.has(dataset.id)) throw new Error(`Duplicate dataset id "${dataset.id}".`);
            ids.add(dataset.id);
            if (typeof dataset.name !== 'string' || !dataset.name.trim()) throw new Error(`Dataset ${index + 1} requires a name.`);
            validateGraph(dataset.graph, `Dataset "${dataset.name}"`);
        });
    } else if (name === 'groups') {
        validateGroups(section.items);
    }
}

export function validateWorkspace(snapshot) {
    assertPlainObject(snapshot, 'Workspace');
    if (snapshot.format !== WORKSPACE_FORMAT) throw new Error('This is not an UMSUgraph workspace file.');
    if (!Number.isInteger(snapshot.version)) throw new Error('Workspace version is missing or invalid.');
    if (snapshot.version > WORKSPACE_VERSION) throw new Error(`Workspace version ${snapshot.version} is newer than this app supports.`);
    if (snapshot.version < WORKSPACE_VERSION) throw new Error(`Workspace version ${snapshot.version} must be migrated.`);
    assertPlainObject(snapshot.sections, 'Workspace sections');
    const present = WORKSPACE_SECTIONS.filter(name => snapshot.sections[name] !== undefined);
    if (present.length === 0) throw new Error('Workspace contains no recognised sections.');
    present.forEach(name => validateSection(name, snapshot.sections[name]));
    return {sections: present, warnings: []};
}

function appSection(appState, name) {
    if (name === 'data') {
        return {datasets: (appState.datasets || []).map(dataset => createDataset(dataset.name, dataset.graph, dataset.id))};
    }
    if (name === 'groups') return {items: clone(appState.groups || [])};
    return clone(appState[name] || {});
}

export function createWorkspace(appState, selectedSections = WORKSPACE_SECTIONS) {
    const selected = [...new Set(selectedSections)].filter(name => WORKSPACE_SECTIONS.includes(name));
    if (selected.length === 0) throw new Error('Select at least one workspace section.');
    const sections = {};
    selected.forEach(name => { sections[name] = appSection(appState, name); });
    const workspace = {
        format: WORKSPACE_FORMAT,
        version: WORKSPACE_VERSION,
        createdAt: new Date().toISOString(),
        sections
    };
    validateWorkspace(workspace);
    return workspace;
}

export function serializeWorkspace(appState, selectedSections = WORKSPACE_SECTIONS) {
    return JSON.stringify(createWorkspace(appState, selectedSections), null, 2);
}

export function migrateWorkspace(snapshot) {
    if (snapshot?.format === WORKSPACE_FORMAT && snapshot.version === WORKSPACE_VERSION) return clone(snapshot);
    if (!snapshot?.format && snapshot && typeof snapshot === 'object') return migrateLegacyState(snapshot);
    if (snapshot?.format === WORKSPACE_FORMAT && snapshot.version > WORKSPACE_VERSION) {
        throw new Error(`Workspace version ${snapshot.version} is newer than this app supports.`);
    }
    throw new Error(`Unsupported workspace version ${snapshot?.version ?? 'unknown'}.`);
}

export function parseWorkspace(json) {
    let parsed;
    try {
        parsed = typeof json === 'string' ? JSON.parse(json) : clone(json);
    } catch (error) {
        throw new Error(`Invalid JSON: ${error.message}`);
    }
    const migrated = migrateWorkspace(parsed);
    validateWorkspace(migrated);
    return migrated;
}

export function applyWorkspaceSections(currentState, snapshot, selectedSections) {
    validateWorkspace(snapshot);
    const available = WORKSPACE_SECTIONS.filter(name => snapshot.sections[name] !== undefined);
    const selected = [...new Set(selectedSections)].filter(name => available.includes(name));
    if (selected.length === 0) throw new Error('Select at least one available section to import.');
    const next = clone(currentState);
    selected.forEach(name => {
        const section = clone(snapshot.sections[name]);
        if (name === 'data') next.datasets = section.datasets;
        else if (name === 'groups') next.groups = section.items;
        else next[name] = section;
    });
    createWorkspace(next);
    return next;
}

function decodeBase64Utf8(value) {
    if (typeof Buffer !== 'undefined') return Buffer.from(value, 'base64').toString('utf8');
    const binary = atob(value);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}

export function migrateLegacyState(legacyState) {
    assertPlainObject(legacyState, 'Legacy workspace');
    const sections = {};
    if (legacyState.data !== undefined) {
        if (!Array.isArray(legacyState.data)) throw new Error('Legacy Data section is invalid.');
        sections.data = {
            datasets: legacyState.data.map((dataset, index) => {
                try {
                    const graph = dataset.graph || JSON.parse(decodeBase64Utf8(dataset.base64));
                    return createDataset(dataset.name || `dataset-${index + 1}.json`, graph, dataset.id || crypto.randomUUID());
                } catch (error) {
                    throw new Error(`Could not migrate legacy dataset "${dataset.name || index + 1}": ${error.message}`);
                }
            })
        };
    }
    if (legacyState.groups !== undefined) sections.groups = {items: clone(legacyState.groups)};
    if (legacyState.forces !== undefined) sections.forces = clone(legacyState.forces);
    if (legacyState.labels !== undefined) sections.labels = clone(legacyState.labels);
    if (Object.keys(sections).length === 0) throw new Error('Legacy workspace contains no recognised sections.');
    const workspace = {format: WORKSPACE_FORMAT, version: WORKSPACE_VERSION, createdAt: new Date().toISOString(), sections};
    validateWorkspace(workspace);
    return workspace;
}
