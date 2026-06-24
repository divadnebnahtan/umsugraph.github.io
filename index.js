import {
    WORKSPACE_SECTIONS,
    applyWorkspaceSections,
    createDataset,
    createWorkspace,
    parseWorkspace,
    validateWorkspace
} from './workspace-state.js';
import {
    WorkspaceStore,
    createAutosave,
    createShareUrl,
    downloadJson,
    fetchRemoteWorkspace,
    readJsonFile
} from './workspace-storage.js';
import {mergeDatasets} from './graph-data.js';

const elem = document.getElementById("graph");
const Graph = new ForceGraph(elem);

const sidebarToggleButton = document.getElementById("sidebar-toggle");

const dataSection = document.getElementById('data-section');
const groupsSection = document.getElementById('groups-section');
const forcesSection = document.getElementById('forces-section');
const labelsSection = document.getElementById('labels-section');
const statsSection = document.getElementById('stats-section');
const storageSection = document.getElementById('storage-section');
const searchSection = document.getElementById('search-section');

const datasetList = document.getElementById('dataset-list');
const uploadDatasetBtn = document.getElementById('upload-dataset-btn');
const updateDatasetsBtn = document.getElementById('update-datasets-btn');
const dataStatus = document.getElementById('data-status');

const groupsList = document.getElementById('groups-list');
const addGroupBtn = document.getElementById('add-group-btn');
const searchInput = document.getElementById('search-input');
const searchSuggestions = document.getElementById('search-suggestions');
const searchResult = document.getElementById('search-result');
const statsContent = document.getElementById('stats-content');

const storeDataCheckbox = document.getElementById('store-data-checkbox');
const storeGroupsCheckbox = document.getElementById('store-groups-checkbox');
const storeForcesCheckbox = document.getElementById('store-forces-checkbox');
const storeLabelsCheckbox = document.getElementById('store-labels-checkbox');
const exportWorkspaceBtn = document.getElementById('export-workspace-btn');
const importWorkspaceBtn = document.getElementById('import-workspace-btn');
const resetWorkspaceBtn = document.getElementById('reset-workspace-btn');
const storageSaveStatus = document.getElementById('storage-save-status');
const storageSavedAt = document.getElementById('storage-saved-at');
const storageFileStatus = document.getElementById('storage-file-status');
const shareSourceUrl = document.getElementById('share-source-url');
const copyShareLinkBtn = document.getElementById('copy-share-link-btn');
const retrySharedWorkspaceBtn = document.getElementById('retry-shared-workspace-btn');
const storageShareStatus = document.getElementById('storage-share-status');
const legacyRecovery = document.getElementById('legacy-recovery');
const downloadLegacyBtn = document.getElementById('download-legacy-btn');
const importModal = document.getElementById('workspace-import-modal');
const importSummary = document.getElementById('workspace-import-summary');
const importSections = document.getElementById('workspace-import-sections');
const importError = document.getElementById('workspace-import-error');
const cancelWorkspaceImport = document.getElementById('cancel-workspace-import');
const confirmWorkspaceImport = document.getElementById('confirm-workspace-import');

const abyssOverlay = document.getElementById('abyss');

const PROXY_URL = "api/proxy.js?url=";

const NODE_RELATIVE_RADIUS = 20;
const DEFAULT_GROUP = {name: "default", colour: "#b3b3b3", radius: 1};
const DEFAULT_GROUPS = [{tag: "club", colour: "#e0b152", radius: 1.5}, {tag: "person", colour: "#df5252"}];
const LINK_COLOUR = "#3f3f3f";
const STATS_HIGHLIGHT_COLOUR = "#f0c96f";

const LINK_DISTANCE = 150;
const LINK_STRENGTH = 2.1;
const CHARGE_STRENGTH = -700;
const XY_STRENGTH_MIN = 0.025;
const XY_STRENGTH_MAX = 0.045;

let searchSuggestionsIndex = -1;
let filteredSearchSuggestions = [];

let workingDataset = {};
let zoomLevel = 0;
let nodeLabelAlphaLevel = '00';
let nodeLabelFontSizeLevel = 0;
let linkLabelAlphaLevel = '00';
let linkLabelFontSizeLevel = 0;
let statsHoveredNodeIds = null;
let statsSelectedNodeIds = null;

let datasets = [];
let groups = structuredClone(DEFAULT_GROUPS);
let forces = {};
let labels = {};
let workspaceStore = null;
let workspaceAutosave = null;
let pendingImportWorkspace = null;
let persistenceReady = false;

function getAppState() {
    return {datasets, groups, forces, labels};
}

function renderWorkspace() {
    refreshDatasetList();
    updateDatasets();
    renderGroups();
}

function setAppState(nextState) {
    datasets = nextState.datasets || [];
    groups = nextState.groups || [];
    forces = nextState.forces || {};
    labels = nextState.labels || {};
    renderWorkspace();
}

function scheduleWorkspaceSave() {
    if (persistenceReady) workspaceAutosave?.schedule();
}

function commitWorkspaceChange({data = false, groupsChanged = false, renderDataList = true, renderGroupsList = false} = {}) {
    if (data) {
        if (renderDataList) refreshDatasetList();
        updateDatasets();
    }
    if (groupsChanged) {
        if (renderGroupsList) renderGroups();
        else refreshGraph();
    }
    scheduleWorkspaceSave();
}

function clamp(num, min, max) {
    return Math.min(Math.max(num, min), max);
}

function map(value, inMin, inMax, outMin, outMax) {
    return (value - inMin) * (outMax - outMin) / (inMax - inMin) + outMin;
}

// coefficients [a0, a1, a2, ...] for a0 + a1*x + a2*x^2 + ...
function polynomial(x, coefficients) {
    return coefficients.reduce((acc, coeff, index) => acc + coeff * Math.pow(x, index), 0);
}

function alphaToHex(alpha) {
    return Math.round(alpha * 255).toString(16).padStart(2, '0');
}

function getClubSubgraphs(dataset, clubs) {
    const clubNodes = dataset.nodes.filter(n => clubs.includes(n.name));
    const subgraphs = getSubgraphs(dataset.nodes, dataset.links);

    let newNodes = [];
    let newLinks = [];

    for (const club of clubNodes) {
        const subgraph = subgraphs.find(sg => sg.includes(club.id));
        newNodes = newNodes.concat(dataset.nodes.filter(n => subgraph.includes(n.id)));
        newLinks = newLinks.concat(dataset.links.filter(l => subgraph.includes(l.source) && subgraph.includes(l.target)));
    }

    return {nodes: newNodes, links: newLinks};
}

// Find connected components (subgraphs) in the graph
// BFS approach
function getSubgraphs(nodes, links) {
    const visited = new Set();
    const subgraphs = [];
    for (const node of nodes) {
        if (!visited.has(node.id)) {
            const queue = [node.id];
            const subgraph = [];
            visited.add(node.id);
            while (queue.length) {
                const curr = queue.pop();
                subgraph.push(curr);
                for (const l of links) {
                    const source = typeof l.source === 'object' ? l.source.id : l.source;
                    const target = typeof l.target === 'object' ? l.target.id : l.target;
                    if (source === curr && !visited.has(target)) {
                        visited.add(target);
                        queue.push(target);
                    } else if (target === curr && !visited.has(source)) {
                        visited.add(source);
                        queue.push(source);
                    }
                }
            }
            subgraphs.push(subgraph);
        }
    }
    return subgraphs;
}

function assignParallelLinkCurvatures(links) {
    const linksByNodePair = {};
    links.forEach(link => {
        const sourceId = typeof link.source === 'object' ? link.source.id : link.source;
        const targetId = typeof link.target === 'object' ? link.target.id : link.target;
        const [firstId, secondId] = [String(sourceId), String(targetId)].sort();
        const key = `${firstId}|${secondId}`;
        if (!linksByNodePair[key]) linksByNodePair[key] = [];
        linksByNodePair[key].push({link, sourceId: String(sourceId), firstId});
    });

    Object.values(linksByNodePair).forEach(group => {
        const count = group.length;
        group.forEach(({link, sourceId, firstId}, index) => {
            if (count === 1) {
                link._parallelCurvature = 0;
                return;
            }
            const slot = index - (count - 1) / 2;
            const direction = sourceId === firstId ? 1 : -1;
            link._parallelCurvature = slot * 0.22 * direction;
        });
    });
}

// Calculate "mass" of each subgraph based on node radii
// Returns an array of masses corresponding to subgraphs, although the subgraphs themselves are not returned
function getSubgraphMasses(subgraphs, nodes) {
    // Map node id to node object for quick lookup
    const nodeMap = Object.fromEntries(nodes.map(n => [n.id, n]));
    // For each subgraph, sum radius^2 for all nodes
    return subgraphs.map(comp => {
        return comp.reduce((sum, id) => {
            const node = nodeMap[id];
            const radius = getGroupPropertyFromTags(node.tags, "radius");
            return sum + Math.pow(radius, 2);
        }, 0);
    });
}

// Map each node to its subgraph's mass
// Returns an object mapping node id to mass of its subgraph
function getNodeSubgraphMass(subgraphs, subgraphMasses) {
    // Map each node id to its component's mass
    const nodeSubgraphMass = {};
    subgraphs.forEach((subgraph, idx) => {
        subgraph.forEach(id => {
            nodeSubgraphMass[id] = subgraphMasses[idx];
        });
    });
    return nodeSubgraphMass;
}

function getNormalisedSubgraphStrength() {
    // subgraphs = array of arrays of node ids
    const subgraphs = getSubgraphs(workingDataset.nodes, workingDataset.links);

    // subgraphMasses = array of masses corresponding to subgraphs
    const subgraphMasses = getSubgraphMasses(subgraphs, workingDataset.nodes);

    // nodeSubgraphMass = object mapping node id to mass of its subgraph
    const nodeSubgraphMass = getNodeSubgraphMass(subgraphs, subgraphMasses);

    const minMass = Math.min(...subgraphMasses);
    const maxMass = Math.max(...subgraphMasses);

    const normalisedStrengthByMass = {};
    if (minMass === maxMass) {
        // Only one subgraph, avoid division by zero
        const defaultStrength = (XY_STRENGTH_MIN + XY_STRENGTH_MAX) / 2;
        for (const nodeId of Object.keys(nodeSubgraphMass)) {
            normalisedStrengthByMass[nodeId] = defaultStrength;
        }
    } else {
        for (const [nodeId, mass] of Object.entries(nodeSubgraphMass)) {
            normalisedStrengthByMass[nodeId] = map(mass, minMass, maxMass, XY_STRENGTH_MIN, XY_STRENGTH_MAX);
        }
    }
    return normalisedStrengthByMass;
}

function getGroupPropertyFromTags(tags, property) {
    if (!Array.isArray(tags) || tags.length === 0) return DEFAULT_GROUP[property];
    for (const group of groups) {
        if (group[property] !== undefined && tags.includes(group.tag)) {
            return group[property];
        }
    }
    return DEFAULT_GROUP[property];
}

function nodeLabelFontSize(x) {
    const a = 7.88;
    const b = -2.53;
    const c = -23.78;
    const d = 40.17;

    const y = a * Math.sin(b * x) + c * x + d;
    const output = clamp(y, 7, 28)

    nodeLabelFontSizeLevel = output;
    return output;
}

function nodeLabelOpacity(x) {
    const y = polynomial(x, [-0.351, 2.063]);
    const output = clamp(y, 0, 1);

    nodeLabelAlphaLevel = alphaToHex(output);
    return output;
}

function linkLabelFontSize(_x) {
    const y = 8;
    const output = clamp(y, 7, 28);

    linkLabelFontSizeLevel = output;
    return output;
}

function linkLabelOpacity(x) {
    const y = x - 2;
    const output = clamp(y, 0, 1);

    linkLabelAlphaLevel = alphaToHex(output);
    return output;
}

function nodeLabelCanvas(node, ctx) {
    if (nodeLabelAlphaLevel === '00') return;

    const label = node.name;
    ctx.font = `${nodeLabelFontSizeLevel}px Inter`;

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = `#dadada${nodeLabelAlphaLevel}`;

    const radius = getGroupPropertyFromTags(node.tags, "radius");
    const yOffset = (NODE_RELATIVE_RADIUS - 5) * radius + nodeLabelFontSizeLevel;
    ctx.fillText(label, node.x, node.y + yOffset);
}

function linkLabelCanvas(link, ctx) {
    if (linkLabelAlphaLevel === '00') return;

    const start = link.source;
    const end = link.target;


    const relLink = {x: end.x - start.x, y: end.y - start.y};
    const linkLength = Math.hypot(relLink.x, relLink.y);
    const curvature = link._parallelCurvature || 0;
    const normal = linkLength === 0
        ? {x: 0, y: 0}
        : {x: -relLink.y / linkLength, y: relLink.x / linkLength};
    const textPos = {
        x: start.x + relLink.x / 2 + normal.x * linkLength * curvature / 2,
        y: start.y + relLink.y / 2 + normal.y * linkLength * curvature / 2
    };
    let textAngle = Math.atan2(relLink.y, relLink.x);
    if (textAngle > Math.PI / 2) textAngle = -(Math.PI - textAngle);
    if (textAngle < -Math.PI / 2) textAngle = -(-Math.PI - textAngle);

    const label = link.name;
    ctx.font = `${linkLabelFontSizeLevel}px Inter`;

    ctx.save();
    ctx.translate(textPos.x, textPos.y);
    ctx.rotate(textAngle);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = `#dadada${linkLabelAlphaLevel}`;
    ctx.fillText(label, 0, 0);
    ctx.restore();
}

function handleAbyss(zoomLevel) {
    abyssOverlay.style.opacity = clamp(map(zoomLevel, 50, 150, 0, 1), 0, 1);

    if (zoomLevel > 950) {
        abyssOverlay.style.opacity = 1;
        Graph.zoom(0.001);
        setTimeout(() => {
            abyssOverlay.style.opacity = 0;
        }, 400);
    }
}

function hideSidebar() {
    document.body.classList.add("sidebar-minimised");

}

function showSidebar() {
    document.body.classList.remove("sidebar-minimised");
}

function toggleSidebar() {
    document.body.classList.toggle("sidebar-minimised");
}

function openSidebarSection(section) {
    section.setAttribute('open', '');
}

function closeSidebarSection(section) {
    section.removeAttribute('open');
}

function setupSidebar() {
    sidebarToggleButton.addEventListener("click", () => {
        toggleSidebar();
    });
    document.addEventListener('click', event => {
        if (!event.target.closest('.stats-navigable')) {
            clearStatsHighlight();
        }
    });
    hideSidebar();
    openSidebarSection(searchSection);
    // openSidebarSection(dataSection);
    // openSidebarSection(storageSection);
}

function updateSuggestionsList() {
    if (!workingDataset || !workingDataset.nodes || workingDataset.nodes.length === 0) return;
    const inputValue = searchInput.value.trim().toLowerCase();
    filteredSearchSuggestions = inputValue.length === 0 ? [] : workingDataset.nodes.filter(n => n.name && n.name.toLowerCase().includes(inputValue));
    searchSuggestions.innerHTML = '';
    filteredSearchSuggestions.forEach((node, idx) => {
        const el = document.createElement('div');
        el.className = 'search-suggestion';
        el.textContent = node.name;
        el.addEventListener('mouseenter', () => {
            searchSuggestionsIndex = idx;
            updateSuggestionsHighlight();
        });
        el.addEventListener('mouseleave', () => {
            searchSuggestionsIndex = -1;
            updateSuggestionsHighlight();
        });
        el.addEventListener('mousedown', (e) => {
            e.preventDefault();
            searchSubmit(node.name);
        });
        searchSuggestions.appendChild(el);
    });
    searchSuggestionsIndex = filteredSearchSuggestions.length > 0 ? 0 : -1;
    updateSuggestionsHighlight();
}

function updateSuggestionsHighlight() {
    const suggestions = Array.from(searchSuggestions.getElementsByClassName('search-suggestion'));

    suggestions.forEach((el, idx) => {
        if (idx === searchSuggestionsIndex) {
            el.classList.add('selected');
            el.scrollIntoView({block: 'nearest'});
        } else {
            el.classList.remove('selected');
        }
    });
}

function searchSubmit(query) {
    if (!workingDataset || !Array.isArray(workingDataset.nodes) || workingDataset.nodes.length === 0) {
        return;
    }
    searchInput.value = '';
    blurSearchInput();
    showSearchResult(query);
    const nodes = workingDataset.nodes;
    const node = nodes.find(n => n.name === query);
    Graph.centerAt(node.x, node.y, 600);
}

function showSearchResult(query) {
    if (!workingDataset || !Array.isArray(workingDataset.nodes) || workingDataset.nodes.length === 0) {
        searchResult.innerHTML = '<div class="empty-message">No datasets loaded. Please add a dataset to use search.</div>';
        return;
    }
    const nodes = workingDataset.nodes;
    const node = nodes.find(n => n.name === query);
    if (!node) {
        searchResult.innerHTML = '<div class="empty-message">No matching node found.</div>';
        return;
    }
    const links = (workingDataset.links || []).filter(l => l.source.id === node.id || l.target.id === node.id);
    const description = node["desc_html"];

    const heading = document.createElement('h2');
    const pageUrl = node.url || node.page_url || node.page || node.link;
    if (pageUrl) {
        const headingLink = document.createElement('a');
        headingLink.href = pageUrl;
        headingLink.textContent = node.name;
        headingLink.target = '_blank';
        headingLink.rel = 'noopener noreferrer';
        heading.appendChild(headingLink);
    } else {
        heading.textContent = node.name;
    }

    // Group links by their name
    const linksByName = {};
    links.forEach(l => {
        const linkName = l.name;
        if (!linksByName[linkName]) linksByName[linkName] = [];
        linksByName[linkName].push(l);
    });

    const linksUl = document.createElement('div');
    linksUl.classList.add('node-links');
    const executivePriority = ['president', 'vice president', 'secretary', 'treasurer'];
    const orderedLinkGroups = Object.entries(linksByName).sort(([nameA], [nameB]) => {
        const priorityA = executivePriority.indexOf(nameA.trim().toLowerCase());
        const priorityB = executivePriority.indexOf(nameB.trim().toLowerCase());
        if (priorityA !== -1 || priorityB !== -1) {
            return (priorityA === -1 ? executivePriority.length : priorityA) -
                (priorityB === -1 ? executivePriority.length : priorityB);
        }
        return 0;
    });
    orderedLinkGroups.forEach(([linkName, groupLinks]) => {
        // Parent div for the link name
        const groupDiv = document.createElement('div');
        groupDiv.classList.add('node-link-group');
        // Link name as heading/label
        const linkLabel = document.createElement('div');
        linkLabel.classList.add('link-label');
        linkLabel.textContent = linkName;
        groupDiv.appendChild(linkLabel);
        // Bullet list for other node names
        const ul = document.createElement('ul');
        ul.style.margin = '0 0 0 1.5em';
        groupLinks.forEach(l => {
            let otherNodeId = l.source.id === node.id ? l.target.id : l.source.id;
            let otherNode = nodes.find(n => n.id === otherNodeId);
            let li = document.createElement('li');
            let otherNodeLink = document.createElement('a');
            otherNodeLink.href = '#';
            otherNodeLink.textContent = otherNode.name;
            otherNodeLink.addEventListener('click', (e) => {
                e.preventDefault();
                searchSubmit(otherNode.name, Graph);
            });
            li.appendChild(otherNodeLink);
            ul.appendChild(li);
        });
        groupDiv.appendChild(ul);
        linksUl.appendChild(groupDiv);
    });

    openSidebarSection(searchSection);
    searchResult.innerHTML = '';
    searchResult.appendChild(heading);
    searchResult.appendChild(linksUl);
    if (description !== undefined && description !== null && description !== '') {
        const separator = document.createElement('hr');
        separator.classList.add('separator');
        const descDiv = document.createElement('div');
        descDiv.innerHTML = description;
        searchResult.appendChild(separator);
        searchResult.appendChild(descDiv);
    }
}

function updateStats() {
    const nodes = Array.isArray(workingDataset.nodes) ? workingDataset.nodes : [];
    const links = Array.isArray(workingDataset.links) ? workingDataset.links : [];
    statsHoveredNodeIds = null;
    statsSelectedNodeIds = null;
    statsContent.innerHTML = '';

    if (nodes.length === 0) {
        statsContent.textContent = 'No data loaded.';
        return;
    }

    function createStatSection(title) {
        const details = document.createElement('details');
        details.className = 'stats-block';
        const heading = document.createElement('summary');
        heading.textContent = title;
        const body = document.createElement('div');
        body.className = 'stats-block-content';
        details.append(heading, body);
        statsContent.appendChild(details);
        return body;
    }

    function panToNodeIds(nodeIds) {
        const matchingNodes = nodes.filter(node => nodeIds.has(node.id) &&
            Number.isFinite(node.x) && Number.isFinite(node.y));
        if (matchingNodes.length === 0) return;
        const centre = matchingNodes.reduce((sum, node) => ({
            x: sum.x + node.x,
            y: sum.y + node.y
        }), {x: 0, y: 0});
        Graph.centerAt(centre.x / matchingNodes.length, centre.y / matchingNodes.length, 600);
    }

    function makeNavigable(element, nodeIds) {
        const matchingNodes = nodes.filter(node => nodeIds.has(node.id));
        let selectedIndex = -1;
        const updatePreview = () => {
            if (matchingNodes.length === 0) return;
            const previewNames = [];
            const previewCount = Math.min(3, matchingNodes.length);
            for (let offset = 1; offset <= previewCount; offset++) {
                const node = matchingNodes[(selectedIndex + offset) % matchingNodes.length];
                previewNames.push(node.name || node.id);
            }
            element.dataset.preview = `Next: ${previewNames.join(', ')}`;
        };
        element.classList.add('stats-navigable');
        element.tabIndex = 0;
        element.setAttribute('role', 'button');
        if (element.title) {
            element.setAttribute('aria-label', element.title);
            element.removeAttribute('title');
        }
        updatePreview();
        const highlight = () => {
            statsHoveredNodeIds = nodeIds;
            refreshGraph();
        };
        const stopHover = () => {
            statsHoveredNodeIds = null;
            refreshGraph();
        };
        const select = () => {
            if (matchingNodes.length === 0) return;
            selectedIndex = (selectedIndex + 1) % matchingNodes.length;
            const selectedNode = matchingNodes[selectedIndex];
            statsSelectedNodeIds = new Set([selectedNode.id]);
            statsHoveredNodeIds = null;
            refreshGraph();
            searchSubmit(selectedNode.name);
            updatePreview();
        };
        element.addEventListener('mouseenter', highlight);
        element.addEventListener('mouseleave', stopHover);
        element.addEventListener('focus', highlight);
        element.addEventListener('blur', stopHover);
        element.addEventListener('click', select);
        element.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                select();
            }
        });
    }

    const overview = createStatSection('Overview');
    const summary = document.createElement('p');
    summary.className = 'stats-summary';
    summary.textContent = `${nodes.length} nodes, ${links.length} links`;
    overview.appendChild(summary);

    const tagCounts = {};
    nodes.forEach(node => {
        (Array.isArray(node.tags) ? node.tags : []).forEach(tag => {
            tagCounts[tag] = (tagCounts[tag] || 0) + 1;
        });
    });

    const tagsSection = createStatSection('Tags');
    const tagsList = document.createElement('div');
    tagsList.className = 'stats-counts';
    Object.entries(tagCounts)
        .sort(([, countA], [, countB]) => countB - countA)
        .forEach(([tag, count]) => {
            const row = document.createElement('div');
            row.className = 'stats-count-row';
            row.title = `${count} node${count === 1 ? '' : 's'} tagged ${tag}`;
            const term = document.createElement('span');
            term.textContent = tag;
            const value = document.createElement('span');
            value.className = 'stats-count-value';
            value.textContent = count;
            row.append(term, value);
            makeNavigable(row, new Set(nodes
                .filter(node => Array.isArray(node.tags) && node.tags.includes(tag))
                .map(node => node.id)));
            tagsList.appendChild(row);
        });
    if (Object.keys(tagCounts).length === 0) tagsList.textContent = 'No tags.';
    tagsSection.appendChild(tagsList);

    const degreesByNodeId = Object.fromEntries(nodes.map(node => [node.id, 0]));
    links.forEach(link => {
        const sourceId = typeof link.source === 'object' ? link.source.id : link.source;
        const targetId = typeof link.target === 'object' ? link.target.id : link.target;
        if (sourceId in degreesByNodeId) degreesByNodeId[sourceId]++;
        if (targetId in degreesByNodeId) degreesByNodeId[targetId]++;
    });
    const degreesByTag = {};
    nodes.forEach(node => {
        (Array.isArray(node.tags) ? node.tags : []).forEach(tag => {
            if (!degreesByTag[tag]) degreesByTag[tag] = {};
            const degree = degreesByNodeId[node.id];
            degreesByTag[tag][degree] = (degreesByTag[tag][degree] || 0) + 1;
        });
    });

    const degreeSection = createStatSection('Edges per node by tag');
    Object.entries(degreesByTag)
        .sort(([tagA], [tagB]) => tagA.localeCompare(tagB))
        .forEach(([tag, distribution]) => {
            const tagHeading = document.createElement('h4');
            tagHeading.textContent = tag;
            degreeSection.appendChild(tagHeading);
            const degreeChart = document.createElement('div');
            degreeChart.className = 'stats-chart stats-degree-chart';
            const maxDegreeCount = Math.max(...Object.values(distribution));
            Object.entries(distribution)
                .sort(([degreeA], [degreeB]) => Number(degreeA) - Number(degreeB))
                .forEach(([degree, count]) => {
                    const row = document.createElement('div');
                    row.className = 'stats-chart-row';
                    row.title = `${count} ${tag} node${count === 1 ? '' : 's'} with ${degree} edge${degree === '1' ? '' : 's'}`;
                    const degreeLabel = document.createElement('span');
                    degreeLabel.className = 'stats-chart-label';
                    degreeLabel.textContent = degree;
                    const bar = document.createElement('span');
                    bar.className = 'stats-chart-bar';
                    bar.style.width = `${(count / maxDegreeCount) * 100}%`;
                    const countLabel = document.createElement('span');
                    countLabel.className = 'stats-chart-count';
                    countLabel.textContent = count;
                    row.append(degreeLabel, bar, countLabel);
                    makeNavigable(row, new Set(nodes
                        .filter(node => Array.isArray(node.tags) && node.tags.includes(tag) &&
                            degreesByNodeId[node.id] === Number(degree))
                        .map(node => node.id)));
                    degreeChart.appendChild(row);
                });
            degreeSection.appendChild(degreeChart);
        });
    if (Object.keys(degreesByTag).length === 0) degreeSection.textContent = 'No tagged nodes.';

    const componentsBySize = {};
    getSubgraphs(nodes, links).forEach(component => {
        if (!componentsBySize[component.length]) componentsBySize[component.length] = [];
        componentsBySize[component.length].push(component);
    });

    const componentsSection = createStatSection('Components by node count');
    const chart = document.createElement('div');
    chart.className = 'stats-chart';
    const maxCount = Math.max(...Object.values(componentsBySize).map(components => components.length));
    Object.entries(componentsBySize)
        .sort(([sizeA], [sizeB]) => Number(sizeA) - Number(sizeB))
        .forEach(([size, components]) => {
            const count = components.length;
            let selectedIndex = -1;
            const row = document.createElement('div');
            row.className = 'stats-chart-row stats-navigable';
            row.tabIndex = 0;
            row.setAttribute('role', 'button');
            const sizeLabel = document.createElement('span');
            sizeLabel.className = 'stats-chart-label';
            sizeLabel.textContent = size;
            const bar = document.createElement('span');
            bar.className = 'stats-chart-bar';
            bar.style.width = `${(count / maxCount) * 100}%`;
            bar.title = `${count} component${count === 1 ? '' : 's'} with ${size} node${size === '1' ? '' : 's'}`;
            row.title = bar.title;
            const countLabel = document.createElement('span');
            countLabel.className = 'stats-chart-count';
            countLabel.textContent = count;
            row.append(sizeLabel, bar, countLabel);
            const bucketNodeIds = new Set(components.flat());
            const selectNextComponent = () => {
                selectedIndex = (selectedIndex + 1) % components.length;
                const component = components[selectedIndex];
                statsSelectedNodeIds = new Set(component);
                statsHoveredNodeIds = null;
                row.title = `Component ${selectedIndex + 1} of ${count}; click to show the next`;
                refreshGraph();
                panToNodeIds(statsSelectedNodeIds);
            };
            row.addEventListener('mouseenter', () => {
                statsHoveredNodeIds = bucketNodeIds;
                refreshGraph();
            });
            row.addEventListener('mouseleave', () => {
                statsHoveredNodeIds = null;
                refreshGraph();
            });
            row.addEventListener('focus', () => {
                statsHoveredNodeIds = bucketNodeIds;
                refreshGraph();
            });
            row.addEventListener('blur', () => {
                statsHoveredNodeIds = null;
                refreshGraph();
            });
            row.addEventListener('click', selectNextComponent);
            row.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    selectNextComponent();
                }
            });
            chart.appendChild(row);
        });
    componentsSection.appendChild(chart);
}

function setupSearch() {
    document.body.addEventListener('keydown', (e) => {
        if (e.key === '/') {
            e.preventDefault();
            showSidebar();
            openSidebarSection(searchSection);
            focusSearchInput();
        } else if (e.key === 'Escape') {
            if (!importModal.hidden) return;
            hideSidebar();
        }
    });

    searchInput.addEventListener('input', updateSuggestionsList);

    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (filteredSearchSuggestions.length > 0) {
                searchSuggestionsIndex = (searchSuggestionsIndex + 1) % filteredSearchSuggestions.length;
                updateSuggestionsHighlight();
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (filteredSearchSuggestions.length > 0) {
                searchSuggestionsIndex = (searchSuggestionsIndex - 1 + filteredSearchSuggestions.length) % filteredSearchSuggestions.length;
                updateSuggestionsHighlight();
            }
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (filteredSearchSuggestions.length > 0) {
                if (searchSuggestionsIndex >= 0 && searchSuggestionsIndex < filteredSearchSuggestions.length) {
                    searchSubmit(filteredSearchSuggestions[searchSuggestionsIndex].name, Graph);
                }
            }
        }
    });

    searchInput.addEventListener('focus', () => focusSearchInput());
    searchInput.addEventListener('blur', () => blurSearchInput());
}

function focusSearchInput() {
    searchInput.focus();
    if (!searchSection.classList.contains("search-focused")) {
        searchSection.classList.add('search-focused');
    }

    searchSuggestionsIndex = 0;
    updateSuggestionsList();
    updateSuggestionsHighlight();
}

function blurSearchInput() {
    searchInput.blur();
    if (searchSection.classList.contains("search-focused")) {
        searchSection.classList.remove('search-focused');
    }

    searchSuggestionsIndex = 0;
    updateSuggestionsHighlight();
}

function renderGroups() {
    groupsList.innerHTML = '';
    groups.forEach((group, idx) => {
        const groupDiv = document.createElement('div');
        groupDiv.className = 'group';
        groupDiv.setAttribute('data-group-idx', idx);

        // Handle
        const handle = document.createElement('span');
        handle.className = 'handle';
        handle.innerHTML = '&#x283F;';

        // Tag input
        const tagInput = document.createElement('input');
        tagInput.className = 'group-tag-input ignore-elements';
        tagInput.type = 'text';
        tagInput.placeholder = 'Tag...';
        tagInput.value = group.tag;
        tagInput.addEventListener('input', e => {
            group.tag = e.target.value;
            commitWorkspaceChange({groupsChanged: true});
        });

        // Add property button
        const editBtn = document.createElement('button');
        editBtn.className = 'group-edit-btn ignore-elements';
        editBtn.title = 'Add property';
        editBtn.innerHTML = '&#x270E;';
        editBtn.addEventListener('click', () => {
            createGroupPropertyModal(group, renderGroups);
        });

        // Delete button
        const delBtn = document.createElement('button');
        delBtn.className = 'group-delete-btn ignore-elements';
        delBtn.title = 'Delete group';
        delBtn.textContent = '✕';
        delBtn.addEventListener('click', () => {
            groups.splice(idx, 1);
            commitWorkspaceChange({groupsChanged: true, renderGroupsList: true});
        });

        groupDiv.appendChild(handle);
        groupDiv.appendChild(tagInput);
        groupDiv.appendChild(editBtn);
        groupDiv.appendChild(delBtn);
        groupsList.appendChild(groupDiv);
    });
    refreshGraph();
}

function createGroupPropertyModal(group, onClose) {
    // Remove existing modal if present
    const existingModal = document.getElementById('group-property-modal');
    if (existingModal) existingModal.remove();

    // Modal overlay
    const overlay = document.createElement('div');
    overlay.id = 'group-property-modal';
    overlay.style.position = 'fixed';
    overlay.style.top = '0';
    overlay.style.left = '0';
    overlay.style.width = '100vw';
    overlay.style.height = '100vh';
    overlay.style.background = 'rgba(0,0,0,0.3)';
    overlay.style.display = 'flex';
    overlay.style.alignItems = 'center';
    overlay.style.justifyContent = 'center';
    overlay.style.zIndex = '9999';

    // Modal box
    const modal = document.createElement('div');
    modal.style.background = '#222';
    modal.style.padding = '24px 20px 16px 20px';
    modal.style.borderRadius = '10px';
    modal.style.minWidth = '320px';
    modal.style.boxShadow = '0 2px 16px #0008';
    modal.style.color = '#dadada';

    // Title
    const title = document.createElement('h3');
    title.textContent = 'Edit Group Properties (W.I.P)';
    title.style.marginTop = '0';
    modal.appendChild(title);

    // List of current properties
    const propsDiv = document.createElement('div');
    propsDiv.style.marginBottom = '12px';

    function renderProps() {
        propsDiv.innerHTML = '';
        const propKeys = Object.keys(group).filter(k => k === 'colour' || k === 'radius');
        if (propKeys.length === 0) {
            propsDiv.textContent = 'No properties set.';
        } else {
            propKeys.forEach(key => {
                const row = document.createElement('div');
                row.style.display = 'flex';
                row.style.alignItems = 'center';
                row.style.marginBottom = '6px';
                // Label
                const label = document.createElement('span');
                label.textContent = key.charAt(0).toUpperCase() + key.slice(1) + ': ';
                label.style.width = '70px';
                // Input
                let input;
                if (key === 'colour') {
                    input = document.createElement('input');
                    input.type = 'color';
                    input.value = group.colour || '#b3b3b3';
                    input.addEventListener('input', e => {
                        group.colour = e.target.value;
                        commitWorkspaceChange({groupsChanged: true});
                    });
                } else if (key === 'radius') {
                    input = document.createElement('input');
                    input.type = 'number';
                    input.min = '0.1';
                    input.step = '0.1';
                    input.value = group.radius || 1;
                    input.style.width = '60px';
                    input.addEventListener('input', e => {
                        group.radius = parseFloat(e.target.value) || 1;
                        commitWorkspaceChange({groupsChanged: true});
                    });
                }
                // Remove button
                const removeBtn = document.createElement('button');
                removeBtn.textContent = 'Remove';
                removeBtn.style.marginLeft = '10px';
                removeBtn.addEventListener('click', () => {
                    delete group[key];
                    renderProps();
                    commitWorkspaceChange({groupsChanged: true});
                });
                row.appendChild(label);
                row.appendChild(input);
                row.appendChild(removeBtn);
                propsDiv.appendChild(row);
            });
        }
    }

    renderProps();
    modal.appendChild(propsDiv);

    // Add property section
    const addPropDiv = document.createElement('div');
    addPropDiv.style.display = 'flex';
    addPropDiv.style.alignItems = 'center';
    addPropDiv.style.marginBottom = '10px';
    const propSelect = document.createElement('select');
    propSelect.innerHTML = '<option value="">Add property...</option>' + '<option value="colour">Colour</option>' + '<option value="radius">Radius</option>';
    const addBtn = document.createElement('button');
    addBtn.textContent = 'Add';
    addBtn.style.marginLeft = '8px';
    addBtn.addEventListener('click', () => {
        const val = propSelect.value;
        if (!val) return;
        if (val === 'colour' && !group.colour) {
            group.colour = '#b3b3b3';
        } else if (val === 'radius' && !group.radius) {
            group.radius = 1;
        }
        renderProps();
        commitWorkspaceChange({groupsChanged: true});
        propSelect.value = '';
    });
    addPropDiv.appendChild(propSelect);
    addPropDiv.appendChild(addBtn);
    modal.appendChild(addPropDiv);

    // Close button
    const closeBtn = document.createElement('button');
    closeBtn.textContent = 'Close';
    closeBtn.style.marginTop = '10px';
    closeBtn.style.float = 'right';
    closeBtn.addEventListener('click', () => {
        overlay.remove();
        if (onClose) onClose();
    });
    modal.appendChild(closeBtn);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
}

function setupGroups() {
    addGroupBtn.addEventListener('click', () => {
        groups.push({tag: ''});
        commitWorkspaceChange({groupsChanged: true, renderGroupsList: true});
    });

    renderGroups();

    new Sortable(groupsList, {
        filter: '.ignore-elements', preventOnFilter: false, animation: 150, onUpdate: (_evt) => {
            const newGroups = [];
            const groupDivs = Array.from(groupsList.children);
            groupDivs.forEach(div => {
                const origIdx = parseInt(div.getAttribute('data-group-idx'), 10);
                newGroups.push(groups[origIdx]);
            });
            groups = newGroups;
            commitWorkspaceChange({groupsChanged: true, renderGroupsList: true});
        }
    });
}

function graphOnZoom(zoom) {
    if (zoom.k === zoomLevel) return;
    zoomLevel = zoom.k;

    nodeLabelFontSize(zoomLevel);
    nodeLabelOpacity(zoomLevel);
    linkLabelFontSize(zoomLevel);
    linkLabelOpacity(zoomLevel);


    handleAbyss(zoomLevel);
}

function graphOnNodeClick(node, _event) {
    clearStatsHighlight();
    showSidebar();
    showSearchResult(node.name);
}

function graphOnBackgroundClick(_event) {
    clearStatsHighlight();
    hideSidebar();
}

function clearStatsHighlight() {
    if (!statsHoveredNodeIds && !statsSelectedNodeIds) return;
    statsHoveredNodeIds = null;
    statsSelectedNodeIds = null;
    refreshGraph();
}

function refreshGraph() {
    if (!workingDataset || !Array.isArray(workingDataset.nodes) || workingDataset.nodes.length === 0) {
        // Graph.clear(); does not exist
        // elem.innerHTML = '<div class="empty-message" style="text-align:center;padding:2em;">No datasets loaded.<br>Please add a dataset to view the graph.</div>';
        return;
    }
    Graph.nodeVal(n => getGroupPropertyFromTags(n.tags, "radius"));
    Graph.nodeColor(n => {
        const highlightedNodeIds = statsHoveredNodeIds || statsSelectedNodeIds;
        return highlightedNodeIds && highlightedNodeIds.has(n.id)
            ? STATS_HIGHLIGHT_COLOUR
            : getGroupPropertyFromTags(n.tags, "colour");
    });
    Graph.linkColor(link => {
        const highlightedNodeIds = statsHoveredNodeIds || statsSelectedNodeIds;
        const sourceId = typeof link.source === 'object' ? link.source.id : link.source;
        const targetId = typeof link.target === 'object' ? link.target.id : link.target;
        return highlightedNodeIds && highlightedNodeIds.has(sourceId) && highlightedNodeIds.has(targetId)
            ? STATS_HIGHLIGHT_COLOUR
            : LINK_COLOUR;
    });
}

function refreshGraphData() {
    // Always provide a valid structure to ForceGraph
    const safeDataset = {
        nodes: Array.isArray(workingDataset.nodes) ? workingDataset.nodes : [],
        links: Array.isArray(workingDataset.links) ? workingDataset.links : []
    };
    assignParallelLinkCurvatures(safeDataset.links);
    Graph.graphData(safeDataset);

    // Only run subgraph logic if there are nodes
    if (safeDataset.nodes.length > 0 && safeDataset.links.length > 0) {
        const normalisedStrengthByMass = getNormalisedSubgraphStrength();
        Graph.d3Force('x', d3.forceX(0).strength(n => normalisedStrengthByMass[n.id]));
        Graph.d3Force('y', d3.forceY(0).strength(n => normalisedStrengthByMass[n.id]));
    }
    refreshGraph();
}

function setupGraph() {
    Graph.nodeRelSize(20);
    Graph.nodeLabel(null);
    Graph.linkColor(() => LINK_COLOUR);
    Graph.linkWidth(2);
    Graph.linkCurvature(link => link._parallelCurvature || 0);
    Graph.linkLabel(null);

    Graph.d3Force('center', null);
    Graph.d3Force('link').distance(LINK_DISTANCE).strength(LINK_STRENGTH);
    Graph.d3Force('charge').strength(CHARGE_STRENGTH);

    Graph
        .nodeCanvasObjectMode(() => 'after')
        .nodeCanvasObject(nodeLabelCanvas)
        .linkCanvasObjectMode(() => 'after')
        .linkCanvasObject(linkLabelCanvas);

    Graph.onZoom(graphOnZoom);
    Graph.onNodeClick(graphOnNodeClick);
    Graph.onBackgroundClick(graphOnBackgroundClick);

    refreshGraph();
    refreshGraphData();
}

function updateDatasets() {
    const merged = mergeDatasets(datasets.map(dataset => dataset.graph));
    if (merged && Array.isArray(merged.nodes) && Array.isArray(merged.links)) {
        workingDataset = merged;
        refreshGraphData();
        updateStats();
    }
}

function refreshDatasetList() {
    datasetList.innerHTML = '';
    datasets.forEach((ds, idx) => {
        const div = document.createElement('div');
        div.className = 'dataset';
        div.setAttribute('data-dataset-idx', idx);

        const nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.className = 'dataset-name-input ignore-elements';
        nameInput.value = ds.name;
        nameInput.addEventListener('change', e => {
            const name = e.target.value.trim();
            if (!name) {
                e.target.value = ds.name;
                return;
            }
            ds.name = name;
            commitWorkspaceChange();
        });
        
        const downloadBtn = document.createElement('button');
        downloadBtn.className = 'dataset-download-btn ignore-elements';
        downloadBtn.title = 'Download dataset';
        downloadBtn.setAttribute('aria-label', 'Download dataset');
        downloadBtn.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3v12m0 0 5-5m-5 5-5-5M5 19h14"/></svg>';
        downloadBtn.addEventListener('click', () => {
            downloadJson(ds.graph, ds.name || 'dataset.json');
        });

        const delBtn = document.createElement('button');
        delBtn.className = 'dataset-delete-btn ignore-elements';
        delBtn.title = 'Delete dataset';
        delBtn.textContent = '✕';
        delBtn.addEventListener('click', () => {
            datasets.splice(idx, 1);
            commitWorkspaceChange({data: true});
        });

        div.appendChild(nameInput);
        div.appendChild(downloadBtn);
        div.appendChild(delBtn);
        datasetList.appendChild(div);
    });
}

function setupDatasets() {
    uploadDatasetBtn.addEventListener('change', async event => {
        const files = [...event.target.files];
        if (!files || files.length === 0) return;
        try {
            const imported = await Promise.all(files.map(async file => {
                const graph = JSON.parse(await file.text());
                return createDataset(file.name, graph);
            }));
            datasets.push(...imported);
            commitWorkspaceChange({data: true});
            dataStatus.textContent = `Added ${imported.length} dataset${imported.length === 1 ? '' : 's'}.`;
            dataStatus.className = 'storage-status storage-status-success';
        } catch (error) {
            dataStatus.textContent = `Dataset import failed: ${error.message}`;
            dataStatus.className = 'storage-status storage-status-error';
        } finally {
            event.target.value = '';
        }
    });

    updateDatasetsBtn.addEventListener('click', () => commitWorkspaceChange({data: true, renderDataList: false}));

    new Sortable(datasetList, {
        filter: '.ignore-elements', preventOnFilter: false, animation: 150, onUpdate: (_evt) => {
            const newDatasets = [];
            const datasetDivs = Array.from(datasetList.children);
            datasetDivs.forEach(div => {
                const origIdx = parseInt(div.getAttribute('data-dataset-idx'), 10);
                newDatasets.push(datasets[origIdx]);
            });

            datasets = newDatasets;
            commitWorkspaceChange({data: true});
        }
    });
}

function selectedExportSections() {
    return [
        [storeDataCheckbox, 'data'],
        [storeGroupsCheckbox, 'groups'],
        [storeForcesCheckbox, 'forces'],
        [storeLabelsCheckbox, 'labels']
    ].filter(([checkbox]) => checkbox.checked).map(([, section]) => section);
}

function updateStorageStatus({state, savedAt, error}) {
    storageSaveStatus.className = 'storage-status';
    if (state === 'saving') {
        storageSaveStatus.textContent = 'Saving…';
    } else if (state === 'saved') {
        storageSaveStatus.textContent = 'Saved locally';
        storageSaveStatus.classList.add('storage-status-success');
        storageSavedAt.textContent = `Last saved ${savedAt.toLocaleString()}`;
    } else if (state === 'failed') {
        storageSaveStatus.textContent = `Save failed: ${error.message}`;
        storageSaveStatus.classList.add('storage-status-error');
    }
}

function applySnapshot(snapshot, selectedSections) {
    validateWorkspace(snapshot);
    const nextState = applyWorkspaceSections(getAppState(), snapshot, selectedSections);
    setAppState(nextState);
    scheduleWorkspaceSave();
}

function closeImportPreview() {
    pendingImportWorkspace = null;
    importModal.hidden = true;
    importError.textContent = '';
    importWorkspaceBtn.value = '';
}

function openImportPreview(snapshot) {
    const validation = validateWorkspace(snapshot);
    pendingImportWorkspace = snapshot;
    importSummary.innerHTML = '';
    const created = document.createElement('p');
    created.textContent = `Created: ${snapshot.createdAt ? new Date(snapshot.createdAt).toLocaleString() : 'Unknown'}`;
    const version = document.createElement('p');
    version.textContent = `Format version: ${snapshot.version}`;
    importSummary.append(created, version);
    if (snapshot.sections.data) {
        const datasetsSummary = document.createElement('p');
        const names = snapshot.sections.data.datasets.map(dataset => dataset.name);
        datasetsSummary.textContent = `${names.length} dataset${names.length === 1 ? '' : 's'}: ${names.join(', ') || 'none'}`;
        importSummary.appendChild(datasetsSummary);
    }
    importSections.innerHTML = '';
    validation.sections.forEach(section => {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = section;
        checkbox.checked = true;
        label.append(checkbox, section[0].toUpperCase() + section.slice(1));
        importSections.appendChild(label);
    });
    importModal.hidden = false;
    confirmWorkspaceImport.focus();
}

async function setupStorage() {
    try {
        workspaceStore = new WorkspaceStore();
        workspaceAutosave = createAutosave({store: workspaceStore, getState: getAppState, onStatus: updateStorageStatus});
        const preferences = await workspaceStore.loadPreferences();
        const exportSections = preferences.exportSections || WORKSPACE_SECTIONS;
        [
            [storeDataCheckbox, 'data'],
            [storeGroupsCheckbox, 'groups'],
            [storeForcesCheckbox, 'forces'],
            [storeLabelsCheckbox, 'labels']
        ].forEach(([checkbox, section]) => { checkbox.checked = exportSections.includes(section); });

        try {
            const {workspace, migrated} = await workspaceStore.migrateLegacyStorage();
            if (workspace) {
                applySnapshot(workspace, Object.keys(workspace.sections));
                await workspaceStore.save(createWorkspace(getAppState()));
                storageSaveStatus.textContent = migrated ? 'Legacy workspace migrated' : 'Workspace restored';
                storageSaveStatus.className = 'storage-status storage-status-success';
                if (workspace.createdAt) storageSavedAt.textContent = `Saved snapshot from ${new Date(workspace.createdAt).toLocaleString()}`;
            } else {
                storageSaveStatus.textContent = 'No saved workspace yet';
            }
        } catch (error) {
            storageSaveStatus.textContent = `Workspace restore failed: ${error.message}`;
            storageSaveStatus.className = 'storage-status storage-status-error';
            legacyRecovery.hidden = !(await workspaceStore.getLegacyState());
        }
        persistenceReady = true;
    } catch (error) {
        storageSaveStatus.textContent = `Local storage unavailable: ${error.message}`;
        storageSaveStatus.className = 'storage-status storage-status-error';
    }

    document.querySelectorAll('#storage-options input').forEach(checkbox => {
        checkbox.addEventListener('change', () => {
            workspaceStore?.savePreferences({exportSections: selectedExportSections()}).catch(error => {
                storageFileStatus.textContent = `Could not save export preferences: ${error.message}`;
                storageFileStatus.className = 'storage-status storage-status-error';
            });
        });
    });

    exportWorkspaceBtn.addEventListener('click', () => {
        try {
            const sections = selectedExportSections();
            const snapshot = createWorkspace(getAppState(), sections);
            const time = snapshot.createdAt.replace(/[:.]/g, '-');
            downloadJson(snapshot, `umsugraph-workspace-${time}.json`);
            storageFileStatus.textContent = `Exported ${sections.length} section${sections.length === 1 ? '' : 's'}.`;
            storageFileStatus.className = 'storage-status storage-status-success';
        } catch (error) {
            storageFileStatus.textContent = error.message;
            storageFileStatus.className = 'storage-status storage-status-error';
        }
    });

    importWorkspaceBtn.addEventListener('change', async event => {
        const file = event.target.files[0];
        if (!file) return;
        try {
            openImportPreview(await readJsonFile(file));
        } catch (error) {
            storageFileStatus.textContent = `Import failed: ${error.message}`;
            storageFileStatus.className = 'storage-status storage-status-error';
            event.target.value = '';
        }
    });

    cancelWorkspaceImport.addEventListener('click', closeImportPreview);
    importModal.addEventListener('click', event => {
        if (event.target === importModal) closeImportPreview();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !importModal.hidden) closeImportPreview();
    });
    confirmWorkspaceImport.addEventListener('click', () => {
        try {
            const sections = [...importSections.querySelectorAll('input:checked')].map(input => input.value);
            applySnapshot(pendingImportWorkspace, sections);
            storageFileStatus.textContent = `Imported ${sections.length} section${sections.length === 1 ? '' : 's'}.`;
            storageFileStatus.className = 'storage-status storage-status-success';
            closeImportPreview();
        } catch (error) {
            importError.textContent = error.message;
        }
    });

    resetWorkspaceBtn.addEventListener('click', async () => {
        if (!confirm('Reset the current workspace and remove its browser save?')) return;
        try {
            persistenceReady = false;
            setAppState({datasets: [], groups: structuredClone(DEFAULT_GROUPS), forces: {}, labels: {}});
            await workspaceStore?.clear();
            storageSaveStatus.textContent = 'Workspace reset';
            storageSaveStatus.className = 'storage-status storage-status-success';
            storageSavedAt.textContent = '';
        } catch (error) {
            updateStorageStatus({state: 'failed', error});
        } finally {
            persistenceReady = Boolean(workspaceStore);
        }
    });

    copyShareLinkBtn.addEventListener('click', async () => {
        try {
            const shareUrl = createShareUrl(shareSourceUrl.value);
            await navigator.clipboard.writeText(shareUrl);
            storageShareStatus.textContent = 'Share link copied.';
            storageShareStatus.className = 'storage-status storage-status-success';
        } catch (error) {
            storageShareStatus.textContent = `Could not create share link: ${error.message}`;
            storageShareStatus.className = 'storage-status storage-status-error';
        }
    });

    downloadLegacyBtn.addEventListener('click', async () => {
        const legacy = await workspaceStore?.getLegacyState();
        if (legacy) downloadJson(legacy, 'umsugraph-legacy-state.json');
    });

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') workspaceAutosave?.flush().catch(() => {});
    });

    async function loadSharedWorkspace(remoteUrl) {
        const pageUrl = new URL(window.location.href);
        retrySharedWorkspaceBtn.hidden = true;
        storageShareStatus.textContent = 'Loading shared workspace…';
        try {
            const snapshot = await fetchRemoteWorkspace(remoteUrl, PROXY_URL);
            applySnapshot(snapshot, Object.keys(snapshot.sections));
            await workspaceAutosave?.flush();
            pageUrl.searchParams.delete('workspace');
            pageUrl.searchParams.delete('state');
            pageUrl.searchParams.delete('autosave');
            history.replaceState(null, '', pageUrl);
            storageShareStatus.textContent = 'Shared workspace loaded.';
            storageShareStatus.className = 'storage-status storage-status-success';
        } catch (error) {
            storageShareStatus.textContent = error.message;
            storageShareStatus.className = 'storage-status storage-status-error';
            retrySharedWorkspaceBtn.hidden = false;
        }
    }
    const pageUrl = new URL(window.location.href);
    const remoteUrl = pageUrl.searchParams.get('workspace') || pageUrl.searchParams.get('state');
    if (remoteUrl) {
        retrySharedWorkspaceBtn.addEventListener('click', () => loadSharedWorkspace(remoteUrl));
        await loadSharedWorkspace(remoteUrl);
    }
}

setupDatasets();
setupGroups();
// setupForces();
// setupLabels();
setupSearch();
setupSidebar();
setupGraph();
updateStats();
await setupStorage();
