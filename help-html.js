'use strict';

const fs = require('fs');
const path = require('path');
const { TextDecoder } = require('util');

const START = '<!--aht:start-->';
const END = '<!--aht:end-->';
const MARKER = 'data-translate-injected';

function stripInjected(html) {
    const cleaned = html
        .replace(/<!--aht:start-->[\s\S]*?<!--aht:end-->[ \t]*\r?\n?/g, '')
        .replace(/<script\b[^>]*\sdata-translate-injected\b[^>]*>[\s\S]*?<\/script\s*>\r?\n?/gi, '');
    if (cleaned.includes(START) || cleaned.includes(END) || cleaned.includes(MARKER)) {
        throw new Error('Unrecognized or incomplete translation scripts; the file was left untouched');
    }
    return cleaned;
}

function bodyEnd(html) {
    const closingTag = /<\/body\s*>/gi;
    let index = -1;
    let match;
    while ((match = closingTag.exec(html))) index = match.index;
    return index;
}

function readHtml(file) {
    const bytes = fs.readFileSync(file);
    // Decoding with replacement characters would make recovery lossy. Keep the
    // original UTF-8 bytes, including a possible BOM, or fail before writing.
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return bytes.toString('utf8');
}

function helpPages(root, toolDir) {
    if (!fs.existsSync(path.join(root, 'master.htm'))) {
        throw new Error('The parent help directory must contain master.htm');
    }
    const pages = [];
    function walk(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (full === toolDir) continue;
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile() && /\.html?$/i.test(entry.name)) pages.push(full);
        }
    }
    walk(root);
    return pages;
}

module.exports = { START, END, MARKER, stripInjected, bodyEnd, readHtml, helpPages };
