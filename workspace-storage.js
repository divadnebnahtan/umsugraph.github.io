import {createWorkspace, migrateLegacyState, parseWorkspace, validateWorkspace} from './workspace-state.js';

const DB_NAME = 'umsugraph';
const DB_VERSION = 1;
const STORE_NAME = 'app';
const WORKSPACE_KEY = 'workspace:v2';
const PREFERENCES_KEY = 'preferences:v1';
const LEGACY_KEY = 'state';
const MAX_REMOTE_BYTES = 25 * 1024 * 1024;

export class WorkspaceStore {
    constructor(openDB = globalThis.idb?.openDB) {
        if (!openDB) throw new Error('IndexedDB support is unavailable.');
        this.dbPromise = openDB(DB_NAME, DB_VERSION, {
            upgrade(db) {
                if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
            }
        });
    }

    async load() {
        return await (await this.dbPromise).get(STORE_NAME, WORKSPACE_KEY);
    }

    async save(workspace) {
        validateWorkspace(workspace);
        await (await this.dbPromise).put(STORE_NAME, workspace, WORKSPACE_KEY);
    }

    async clear() {
        await (await this.dbPromise).delete(STORE_NAME, WORKSPACE_KEY);
    }

    async loadPreferences() {
        return (await (await this.dbPromise).get(STORE_NAME, PREFERENCES_KEY)) || {};
    }

    async savePreferences(preferences) {
        await (await this.dbPromise).put(STORE_NAME, structuredClone(preferences), PREFERENCES_KEY);
    }

    async migrateLegacyStorage() {
        const existing = await this.load();
        if (existing) return {workspace: parseWorkspace(existing), migrated: false};
        const db = await this.dbPromise;
        const legacy = await db.get(STORE_NAME, LEGACY_KEY);
        if (!legacy) return {workspace: null, migrated: false};
        const workspace = migrateLegacyState(legacy);
        await this.save(workspace);
        await db.delete(STORE_NAME, LEGACY_KEY);
        return {workspace, migrated: true};
    }

    async getLegacyState() {
        return await (await this.dbPromise).get(STORE_NAME, LEGACY_KEY);
    }
}

export function createAutosave({store, getState, onStatus, delay = 400}) {
    let timer = null;
    let pending = null;
    let dirty = false;

    async function flush() {
        if (timer) clearTimeout(timer);
        timer = null;
        if (pending) {
            try {
                await pending;
            } finally {
                if (dirty) return flush();
            }
            return;
        }
        if (!dirty) return;
        dirty = false;
        onStatus?.({state: 'saving'});
        pending = Promise.resolve().then(async () => {
            const workspace = createWorkspace(getState());
            await store.save(workspace);
            onStatus?.({state: 'saved', savedAt: new Date()});
        }).catch(error => {
            onStatus?.({state: 'failed', error});
            throw error;
        }).finally(() => { pending = null; });
        return pending;
    }

    function schedule() {
        if (timer) clearTimeout(timer);
        dirty = true;
        onStatus?.({state: 'saving'});
        timer = setTimeout(() => { flush().catch(() => {}); }, delay);
    }

    return {schedule, flush, hasPending: () => Boolean(timer || pending || dirty)};
}

export function downloadJson(value, filename) {
    const blob = new Blob([typeof value === 'string' ? value : JSON.stringify(value, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function readJsonFile(file) {
    return file.text().then(text => parseWorkspace(text));
}

export function normalizeProviderUrl(input) {
    let url;
    try {
        url = new URL(input);
    } catch {
        throw new Error('Enter a valid snapshot URL.');
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) {
        throw new Error('Snapshot URLs must use standard HTTPS without embedded credentials.');
    }
    const host = url.hostname.toLowerCase();
    if (host === 'www.dropbox.com' || host === 'dropbox.com') {
        url.hostname = 'www.dropbox.com';
        url.searchParams.set('dl', '1');
        return url.toString();
    }
    if (host === 'drive.google.com') {
        const match = url.pathname.match(/^\/file\/d\/([^/]+)/);
        const id = match?.[1] || url.searchParams.get('id');
        if (!id) throw new Error('Could not identify the Google Drive file.');
        return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
    }
    if (host === 'onedrive.live.com' || host === '1drv.ms') {
        const bytes = new TextEncoder().encode(url.toString());
        let binary = '';
        bytes.forEach(byte => { binary += String.fromCharCode(byte); });
        const encoded = btoa(binary).replace(/=/g, '').replace(/\//g, '_').replace(/\+/g, '-');
        return `https://api.onedrive.com/v1.0/shares/u!${encoded}/root/content`;
    }
    if (host === 'github.com') {
        const match = url.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/);
        if (!match) throw new Error('Use a GitHub file URL containing /blob/.');
        return `https://raw.githubusercontent.com/${match[1]}/${match[2]}/${match[3]}/${match[4]}`;
    }
    if (host === 'raw.githubusercontent.com') return url.toString();
    throw new Error('Supported providers are Dropbox, Google Drive, OneDrive, and GitHub.');
}

async function checkedResponse(response) {
    if (!response.ok) throw new Error(`Remote server returned HTTP ${response.status}.`);
    const length = Number(response.headers.get('content-length'));
    if (Number.isFinite(length) && length > MAX_REMOTE_BYTES) throw new Error('Remote snapshot exceeds the 25 MB limit.');
    const text = await response.text();
    if (new Blob([text]).size > MAX_REMOTE_BYTES) throw new Error('Remote snapshot exceeds the 25 MB limit.');
    return parseWorkspace(text);
}

export async function fetchRemoteWorkspace(input, proxyUrl = 'api/proxy.js?url=') {
    const normalized = normalizeProviderUrl(input);
    try {
        return await checkedResponse(await fetch(normalized, {headers: {Accept: 'application/json'}}));
    } catch (directError) {
        try {
            return await checkedResponse(await fetch(proxyUrl + encodeURIComponent(normalized), {headers: {Accept: 'application/json'}}));
        } catch (proxyError) {
            throw new Error(`Could not load remote snapshot: ${proxyError.message}`);
        }
    }
}

export function createShareUrl(remoteUrl, locationUrl = window.location.href) {
    const normalized = normalizeProviderUrl(remoteUrl);
    const shareUrl = new URL(locationUrl);
    shareUrl.searchParams.delete('state');
    shareUrl.searchParams.delete('autosave');
    shareUrl.searchParams.set('workspace', normalized);
    return shareUrl.toString();
}
