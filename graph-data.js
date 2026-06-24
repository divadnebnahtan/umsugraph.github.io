function isEmptyValue(value) {
    if (value === null || value === undefined) return true;
    if (typeof value === 'string' && value.trim() === '') return true;
    if (Array.isArray(value) && value.length === 0) return true;
    return typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0;
}

function undirectedLinkKey(source, target, name) {
    const [first, second] = [source, target].sort();
    return `${first}|${second}|${name || ''}`;
}

export function mergeDatasets(datasets) {
    if (!Array.isArray(datasets) || datasets.length === 0) return {nodes: [], links: []};
    const nodeMap = {};
    const linkMap = {};

    for (let index = datasets.length - 1; index >= 0; index--) {
        const dataset = datasets[index];
        if (!dataset || !Array.isArray(dataset.nodes) || !Array.isArray(dataset.links)) {
            console.warn('Invalid dataset skipped during merge.', dataset);
            continue;
        }
        dataset.nodes.forEach(node => {
            if (typeof node.id === 'string' && node.id.startsWith('-')) {
                const positiveId = node.id.slice(1);
                delete nodeMap[positiveId];
                Object.keys(linkMap).forEach(linkKey => {
                    const link = linkMap[linkKey];
                    if (link.source === positiveId || link.target === positiveId) delete linkMap[linkKey];
                });
                return;
            }
            if (!nodeMap[node.id]) {
                nodeMap[node.id] = {...node};
                return;
            }
            const existing = nodeMap[node.id];
            const merged = {...existing};
            Object.keys(node).forEach(key => {
                if (key !== 'tags' && !isEmptyValue(node[key])) merged[key] = node[key];
            });
            const existingTags = Array.isArray(existing.tags) ? existing.tags : [];
            const newTags = Array.isArray(node.tags) ? node.tags : [];
            let mergedTags = [...new Set([...existingTags, ...newTags])];
            newTags.forEach(tag => {
                if (typeof tag === 'string' && tag.startsWith('-')) {
                    mergedTags = mergedTags.filter(existingTag => existingTag !== tag.slice(1));
                }
            });
            merged.tags = mergedTags.filter(tag => !(typeof tag === 'string' && tag.startsWith('-')));
            nodeMap[node.id] = merged;
        });
        dataset.links.forEach(link => {
            const isNegative = typeof link.name === 'string' && link.name.startsWith('-');
            const baseName = isNegative ? link.name.slice(1) : link.name;
            const key = undirectedLinkKey(link.source, link.target, baseName);
            if (isNegative) {
                delete linkMap[key];
                return;
            }
            if (!linkMap[key]) {
                linkMap[key] = {...link};
                return;
            }
            const merged = {...linkMap[key]};
            Object.keys(link).forEach(property => {
                if (!isEmptyValue(link[property])) merged[property] = link[property];
            });
            linkMap[key] = merged;
        });
    }
    return {nodes: Object.values(nodeMap), links: Object.values(linkMap)};
}
