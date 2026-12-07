'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const { port: PORT } = require('./config.json');
const { HINT, READER_LOADER } = require('./snippets');
const { stripInjected, bodyEnd } = require('./help-html');
const managed = process.argv[2] === undefined;
const ROOT = fs.realpathSync(path.resolve(managed ? path.join(__dirname, '..') : process.argv[2]));
const PID_FILE = path.join(__dirname, 'server.pid');
const LOG_FILE = path.join(__dirname, 'server.log');
const TESSERACT_DIR = path.join(__dirname, 'vendor', 'tesseract');
const TRANSLATION_CACHE = new Map();
const MAX_TRANSLATION_BODY = 16 * 1024;
let translationQueue = Promise.resolve();

// Strip the surrounding <script> tag from the template, keeping the JS body.
const READER_JS = HINT
    .replace(/^[\s\S]*?<script[^>]*>/i, '')
    .replace(/<\/script>\s*$/i, '');

function log(message, error = false) {
    const line = new Date().toISOString() + ' ' + message;
    if (managed) {
        try {
            fs.appendFileSync(LOG_FILE, line + '\n');
            return;
        } catch (e) {
            console.error('Could not write service log:', e.message);
        }
    }
    (error ? console.error : console.log)(line);
}

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    log('Invalid port in config.json', true);
    process.exit(1);
}

const masterPage = path.join(ROOT, 'master.htm');
if (!fs.existsSync(masterPage) || !fs.statSync(masterPage).isFile()) {
    log('Help directory must contain master.htm: ' + ROOT, true);
    process.exit(1);
}

// 1x1 transparent PNG
const PIXEL_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=',
    'base64'
);

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.wasm': 'application/wasm',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.txt': 'text/plain; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
};

const TOOL_ASSETS = new Map([
    ['/__aht/tesseract.min.js', [path.join(TESSERACT_DIR, 'tesseract.min.js'), 'application/javascript; charset=utf-8']],
    ['/__aht/tesseract-worker.min.js', [path.join(TESSERACT_DIR, 'tesseract-worker.min.js'), 'application/javascript; charset=utf-8']],
    ['/__aht/tesseract-core-simd-lstm.wasm.js', [path.join(TESSERACT_DIR, 'tesseract-core-simd-lstm.wasm.js'), 'application/javascript; charset=utf-8']],
    ['/__aht/langdata/eng.traineddata.gz', [path.join(TESSERACT_DIR, 'langdata', 'eng.traineddata.gz'), 'application/octet-stream']],
]);

function sendJson(res, status, body) {
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(body));
}

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        let tooLarge = false;
        req.setEncoding('utf8');
        req.on('data', (chunk) => {
            if (tooLarge) return;
            body += chunk;
            if (Buffer.byteLength(body, 'utf8') > MAX_TRANSLATION_BODY) {
                tooLarge = true;
                reject(Object.assign(new Error('Translation request is too large'), { statusCode: 413 }));
                req.resume();
            }
        });
        req.on('end', () => {
            if (tooLarge) return;
            try { resolve(JSON.parse(body)); }
            catch (_) { reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 })); }
        });
        req.on('error', reject);
    });
}

async function requestTranslation(url) {
    if (typeof fetch !== 'function') throw new Error('Image translation requires Node.js 18 or newer.');
    for (let attempt = 0; attempt < 3; attempt++) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        try {
            const response = await fetch(url, { signal: controller.signal });
            if (!response.ok) {
                const error = new Error('Translation service returned HTTP ' + response.status);
                error.retryable = response.status === 429 || response.status >= 500;
                throw error;
            }
            return await response.json();
        } catch (error) {
            const retryable = error.retryable || error instanceof TypeError || error.name === 'AbortError';
            if (!retryable || attempt === 2) throw error;
        } finally {
            clearTimeout(timeout);
        }
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
}

async function translateRemoteOne(text) {
    const query = new URLSearchParams({ client: 'gtx', sl: 'en', tl: 'zh-CN', dt: 't', q: text });
    const data = await requestTranslation(new URL('https://translate.googleapis.com/translate_a/single?' + query));
    const segments = data && data[0];
    if (!Array.isArray(segments)) throw new Error('Translation service returned an invalid response.');
    return segments.map((segment) => String(segment[0] || '')).join('').trim();
}

async function translateRemote(texts) {
    const separator = 'ZXQ9F14EZXQ';
    const query = new URLSearchParams({ client: 'gtx', sl: 'en', tl: 'zh-CN', dt: 't', q: texts.join('\n' + separator + '\n') });
    const url = new URL('https://translate.googleapis.com/translate_a/single?' + query);
    const data = await requestTranslation(url);
    const segments = data && data[0];
    if (!Array.isArray(segments)) throw new Error('Translation service returned an invalid response.');
    const translated = segments.map((segment) => String(segment[0] || '')).join('').split(separator);
    if (translated.length !== texts.length) {
        const individual = [];
        for (const text of texts) individual.push(await translateRemoteOne(text));
        return individual;
    }
    return translated.map((value) => value.trim());
}

async function translateTexts(texts) {
    const task = translationQueue.catch(() => {}).then(() => translateTextsNow(texts));
    translationQueue = task;
    return task;
}

async function translateTextsNow(texts) {
    const result = new Array(texts.length);
    const pending = [];
    texts.forEach((text, index) => {
        const key = text.trim();
        if (TRANSLATION_CACHE.has(key)) {
            result[index] = TRANSLATION_CACHE.get(key);
        } else if (key) {
            pending.push({ index, text: key });
        } else {
            result[index] = '';
        }
    });

    for (let start = 0; start < pending.length;) {
        const group = [];
        let length = 0;
        while (start < pending.length && group.length < 10) {
            const item = pending[start];
            if (group.length && length + item.text.length + 1 > 900) break;
            group.push(item);
            length += item.text.length + 1;
            start++;
        }
        const translated = await translateRemote(group.map((item) => item.text));
        group.forEach((item, index) => {
            const value = translated[index];
            result[item.index] = value;
            if (TRANSLATION_CACHE.size >= 1000) TRANSLATION_CACHE.delete(TRANSLATION_CACHE.keys().next().value);
            TRANSLATION_CACHE.set(item.text, value);
        });
    }
    return result;
}

const getMime = (filePath) => {
    const ext = path.extname(filePath).toLowerCase();
    return MIME[ext] || 'application/octet-stream';
};

const isSafe = (filePath) => {
    const relative = path.relative(ROOT, filePath);
    return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

function addReaderLoader(content) {
    let html = content.toString('utf8');
    // Older versions injected the reader inline. Remove those tool scripts
    // from the response so only the current reader runs, without editing disk.
    html = stripInjected(html);
    const index = bodyEnd(html);
    if (index === -1) return content;
    return html.slice(0, index) + READER_LOADER + '\n' + html.slice(index);
}

const server = http.createServer(async (req, res) => {
    try {
        let urlPath;
        try {
            urlPath = decodeURIComponent(req.url.split('?')[0]);
            if (!urlPath.startsWith('/') || urlPath.includes('\0')) throw new URIError('Invalid path');
        } catch (_) {
            res.writeHead(400);
            res.end('Bad Request');
            return;
        }

        if (req.method === 'POST' && urlPath === '/__aht/translate') {
            const origin = req.headers.origin;
            if (origin) {
                let originUrl;
                try { originUrl = new URL(origin); }
                catch (_) {
                    sendJson(res, 403, { error: 'Translation is only available to the local help viewer.' });
                    return;
                }
                if (!['localhost', '127.0.0.1'].includes(originUrl.hostname) || originUrl.port !== String(PORT)) {
                    sendJson(res, 403, { error: 'Translation is only available to the local help viewer.' });
                    return;
                }
            }
            if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
                sendJson(res, 415, { error: 'Expected an application/json request containing OCR text.' });
                return;
            }
            try {
                const body = await readJsonBody(req);
                if (!body || !Array.isArray(body.texts) || body.texts.length > 100 ||
                    body.texts.some((text) => typeof text !== 'string' || text.length > 600)) {
                    sendJson(res, 400, { error: 'Expected up to 100 OCR text paragraphs, each no longer than 600 characters.' });
                    return;
                }
                const totalCharacters = body.texts.reduce((total, text) => total + text.length, 0);
                if (totalCharacters > 5000) {
                    sendJson(res, 413, { error: 'OCR text exceeds the per-image translation limit.' });
                    return;
                }
                sendJson(res, 200, { translations: await translateTexts(body.texts) });
            } catch (error) {
                if (!res.headersSent) sendJson(res, error.statusCode || 502, { error: error.message });
            }
            return;
        }

        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { Allow: 'GET, HEAD' });
            res.end();
            return;
        }

        // Health check
        if ((req.method === 'GET' || req.method === 'HEAD') && urlPath === '/__health') {
            res.writeHead(200, {
                'Content-Type': 'image/png',
                'X-Adams-Help-Translator': '1',
                'X-Adams-Help-Pid': String(process.pid),
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                'Pragma': 'no-cache',
                'Expires': '0',
            });
            res.end(PIXEL_PNG);
            return;
        }

        // The loader is added to HTTP responses or by the optional F1 setup.
        if (urlPath === '/__aht/reader.js') {
            res.writeHead(200, {
                'Content-Type': 'application/javascript; charset=utf-8',
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                'Pragma': 'no-cache',
                'Expires': '0',
            });
            res.end(READER_JS);
            return;
        }

        if (TOOL_ASSETS.has(urlPath)) {
            const [assetPath, contentType] = TOOL_ASSETS.get(urlPath);
            if (!fs.existsSync(assetPath)) {
                res.writeHead(404);
                res.end('Not Found');
                return;
            }
            res.writeHead(200, {
                'Content-Type': contentType,
                'Cache-Control': 'public, max-age=31536000, immutable',
                'X-Content-Type-Options': 'nosniff',
            });
            if (req.method === 'HEAD') res.end();
            else res.end(fs.readFileSync(assetPath));
            return;
        }

        // Default to master.htm
        const relPath = urlPath === '/' ? '/master.htm' : urlPath;
        let filePath = path.join(ROOT, relPath);

        if (!isSafe(filePath)) {
            res.writeHead(403);
            res.end('Forbidden');
            return;
        }

        // If path is directory, try index
        if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
            filePath = path.join(filePath, 'master.htm');
        }

        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
            res.writeHead(404);
            res.end('Not Found');
            return;
        }

        // A junction or symbolic link must not expose files outside help.
        if (!isSafe(fs.realpathSync(filePath))) {
            res.writeHead(403);
            res.end('Forbidden');
            return;
        }

        if (req.method === 'HEAD') {
            res.writeHead(200, { 'Content-Type': getMime(filePath) });
            res.end();
            return;
        }
        const content = fs.readFileSync(filePath);
        const mime = getMime(filePath);
        res.writeHead(200, { 'Content-Type': mime });
        res.end(mime.startsWith('text/html') ? addReaderLoader(content) : content);
    } catch (e) {
        log('Request error: ' + e.message, true);
        if (!res.headersSent) {
            res.writeHead(500);
            res.end('Internal Server Error');
        }
    }
});

let ownsPidFile = false;
const cleanup = () => {
    if (!ownsPidFile) return;
    try {
        if (fs.readFileSync(PID_FILE, 'utf8').trim() === String(process.pid)) {
            fs.unlinkSync(PID_FILE);
        }
    } catch (e) {
        if (e.code !== 'ENOENT') log('Could not remove PID record: ' + e.message, true);
    }
};
process.on('exit', cleanup);
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));

server.listen(PORT, '127.0.0.1', () => {
    if (managed) {
        try {
            fs.writeFileSync(PID_FILE, String(process.pid));
            ownsPidFile = true;
        } catch (e) {
            log('Could not write PID record: ' + e.message, true);
            process.exit(1);
        }
    }
    log('Serving ' + ROOT + ' at http://localhost:' + PORT);
});

server.on('error', (err) => {
    log('Failed to start: ' + err.message, true);
    process.exit(1);
});
