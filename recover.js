'use strict';

const fs = require('fs');
const path = require('path');
const { stripInjected, readHtml, helpPages } = require('./help-html');

const HELP_DIR = path.resolve(__dirname, '..');
let total = 0, recovered = 0, clean = 0;

const processFile = (filePath) => {
    const content = readHtml(filePath);

    const newContent = stripInjected(content);
    if (newContent === content) {
        clean++;
        return;
    }

    fs.writeFileSync(filePath, newContent, 'utf-8');
    recovered++;
    console.log('  DONE:', path.relative(HELP_DIR, filePath));
};

console.log('Scanning help directory...');
const pages = helpPages(HELP_DIR, __dirname);
total = pages.length;
let failed = 0;
for (const file of pages) {
    try { processFile(file); }
    catch (error) {
        failed++;
        console.error('  ERROR:', path.relative(HELP_DIR, file), '-', error.message);
    }
}
console.log('');
console.log('Total scanned:', total);
console.log('Recovered:', recovered);
console.log('Already clean:', clean);
console.log('Failed:', failed);
if (failed) process.exitCode = 1;
