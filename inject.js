'use strict';

const fs = require('fs');
const path = require('path');
const { SNIPPET, READER_LOADER } = require('./snippets');
const { START, END, MARKER, stripInjected, bodyEnd, readHtml, helpPages } = require('./help-html');

const HELP_DIR = path.resolve(__dirname, '..');

// What gets injected into every page:
//   1. the redirect snippet, kept inline because it has to run on file:// pages
//      before the page is redirected to the local server;
//   2. a loader for the reader UI, which server.js serves from /__aht/reader.js.
//      Keeping the UI external means editing snippets.js and restarting the
//      service is enough - no re-injection of all pages.
// The payload sits between <!--aht:start--> and <!--aht:end--> so that any
// future version can be removed byte-for-byte.
const PAYLOAD = START + '\n' + SNIPPET + '\n' + READER_LOADER + '\n' + END + '\n';

let total = 0, injected = 0, updated = 0, current = 0, warned = 0;

const rel = (p) => path.relative(HELP_DIR, p);

const processFile = (filePath) => {
    const content = readHtml(filePath);
    const hadMarker = content.includes(MARKER);

    // Strip a previous injection first: the delimited region if present (exact
    // for any version), otherwise per-block regex for pages injected before the
    // delimiters were introduced.
    const base = stripInjected(content);
    const idx = bodyEnd(base);
    if (idx === -1) {
        console.log('  WARN: no </body> in', rel(filePath));
        warned++;
        return;
    }

    const newContent = base.slice(0, idx) + PAYLOAD + base.slice(idx);

    // Already the current version: do not touch the file, keep its timestamp.
    if (newContent === content) {
        current++;
        return;
    }

    fs.writeFileSync(filePath, newContent, 'utf-8');
    if (hadMarker) {
        updated++;
        console.log('  UPDATE:', rel(filePath));
    } else {
        injected++;
        console.log('  ADD:', rel(filePath));
    }
};

console.log('Scanning help directory...');
const pages = helpPages(HELP_DIR, __dirname);
total = pages.length;
// Validate every page before changing any of them.
for (const file of pages) {
    try {
        const html = stripInjected(readHtml(file));
        if (bodyEnd(html) === -1) throw new Error('No closing body tag');
    } catch (error) {
        console.error('  ERROR:', rel(file), '-', error.message);
        warned++;
    }
}
if (warned) {
    console.error('Preflight failed. No help files were changed.');
    process.exit(1);
}
for (const file of pages) processFile(file);
console.log('');
console.log('Total scanned:', total);
console.log('Injected (new pages):', injected);
console.log('Updated (refreshed):', updated);
console.log('Already current:', current);
console.log('Warnings:', warned);
