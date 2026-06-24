export const config = {runtime: 'edge'};

// Vercel Functions have a 4.5 MB response limit. Leave headroom for platform framing.
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 15000;
const ALLOWED_HOSTS = new Set([
    'dropbox.com',
    'www.dropbox.com',
    'dl.dropboxusercontent.com',
    'drive.google.com',
    'drive.usercontent.google.com',
    'onedrive.live.com',
    '1drv.ms',
    'api.onedrive.com',
    'github.com',
    'raw.githubusercontent.com'
]);
const ALLOWED_SUFFIXES = ['.files.1drv.com', '.onedriveusercontent.com'];

function jsonError(message, status) {
    return new Response(JSON.stringify({error: message}), {
        status,
        headers: {'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*'}
    });
}

function isIpLiteral(hostname) {
    return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':');
}

export function validateRemoteUrl(input) {
    let url;
    try {
        url = new URL(input);
    } catch {
        throw new Error('Invalid remote URL.');
    }
    const host = url.hostname.toLowerCase();
    const allowed = ALLOWED_HOSTS.has(host) || ALLOWED_SUFFIXES.some(suffix => host.endsWith(suffix));
    if (url.protocol !== 'https:') throw new Error('Remote URL must use HTTPS.');
    if (url.username || url.password || url.port) throw new Error('Credentials and custom ports are not allowed.');
    if (isIpLiteral(host) || host === 'localhost' || host.endsWith('.local')) throw new Error('Local and IP addresses are not allowed.');
    if (!allowed) throw new Error('Remote host is not an approved snapshot provider.');
    return url;
}

async function fetchWithValidatedRedirects(initialUrl, signal) {
    let url = validateRemoteUrl(initialUrl);
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
        const response = await fetch(url, {
            method: 'GET',
            redirect: 'manual',
            signal,
            headers: {Accept: 'application/json, text/plain;q=0.9, application/octet-stream;q=0.8'}
        });
        if (![301, 302, 303, 307, 308].includes(response.status)) return response;
        if (redirects === MAX_REDIRECTS) throw new Error('Too many redirects.');
        const location = response.headers.get('location');
        if (!location) throw new Error('Remote server returned a redirect without a destination.');
        url = validateRemoteUrl(new URL(location, url).toString());
    }
}

async function readLimitedBody(response) {
    const declaredSize = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredSize) && declaredSize > MAX_BYTES) throw new Error('Remote snapshot exceeds the 4 MB proxy limit.');
    if (!response.body) return new Uint8Array();
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES) {
            await reader.cancel();
            throw new Error('Remote snapshot exceeds the 4 MB proxy limit.');
        }
        chunks.push(value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    chunks.forEach(chunk => {
        body.set(chunk, offset);
        offset += chunk.byteLength;
    });
    return body;
}

export default async function handler(req) {
    if (req.method !== 'GET') return jsonError('Method not allowed.', 405);
    const remote = new URL(req.url).searchParams.get('url');
    if (!remote) return jsonError('Missing ?url= parameter.', 400);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
        const response = await fetchWithValidatedRedirects(remote, controller.signal);
        if (!response.ok) return jsonError(`Remote server returned HTTP ${response.status}.`, 502);
        const contentType = (response.headers.get('content-type') || '').toLowerCase();
        const allowedType = !contentType || ['json', 'text/plain', 'octet-stream'].some(type => contentType.includes(type));
        if (!allowedType) return jsonError('Remote response is not a JSON-compatible file.', 415);
        const body = await readLimitedBody(response);
        return new Response(body, {
            status: 200,
            headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Content-Length': String(body.byteLength),
                'Access-Control-Allow-Origin': '*',
                'Cache-Control': 'no-store'
            }
        });
    } catch (error) {
        if (error.name === 'AbortError') return jsonError('Remote request timed out.', 504);
        const clientError = /Invalid|HTTPS|Credentials|Local|approved/.test(error.message);
        return jsonError(error.message, clientError ? 400 : 502);
    } finally {
        clearTimeout(timeout);
    }
}
