'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const repo = path.resolve(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'aht-files-'));
const help = path.join(scratch, 'help');
const tool = path.join(help, 'translation');
const files = ['inject.js', 'recover.js', 'snippets.js', 'config.json', 'help-html.js'];
const run = (name) => spawnSync(process.execPath, [path.join(tool, name)], { encoding: 'utf8', windowsHide: true });

fs.mkdirSync(tool, { recursive: true });
for (const name of files) fs.copyFileSync(path.join(repo, name), path.join(tool, name));
const pages = {
    'master.htm': '<html><body>Help home</body></html>',
    'upper.htm': '<HTML><BODY>Uppercase body</BODY></HTML>',
    'whitespace.htm': '<html><body>Whitespace body</body ></html>',
    'bom.htm': '\ufeff<html><body>BOM text\r\n</body></html>',
    'damaged.htm': '<html><body>Damaged<!--aht:start--><script data-translate-injected>old</script></body></html>',
    'older.htm': '<html><body>Older loader<script src="/__aht/reader.js" data-translate-injected="true" defer></script></body></html>',
};

try {
    for (const [name, html] of Object.entries(pages)) fs.writeFileSync(path.join(help, name), html);
    assert.equal(run('inject.js').status, 1);
    for (const [name, html] of Object.entries(pages)) assert.equal(fs.readFileSync(path.join(help, name), 'utf8'), html);
    console.log('PASS: incomplete injection fails before any help page changes');

    fs.writeFileSync(path.join(help, 'damaged.htm'), '<html><body>Repaired original</body></html>');
    const originals = Object.fromEntries(Object.keys(pages).filter(name => name !== 'older.htm')
        .map(name => [name, fs.readFileSync(path.join(help, name))]));
    const injected = run('inject.js');
    assert.equal(injected.status, 0, injected.stderr);
    for (const name of Object.keys(pages)) {
        const html = fs.readFileSync(path.join(help, name), 'utf8');
        assert.equal(html.split('<!--aht:start-->').length - 1, 1, name);
        assert.equal(html.match(/src="\/__aht\/reader.js"/g).length, 1, name);
    }
    const timestamps = Object.keys(pages).map(name => fs.statSync(path.join(help, name)).mtimeMs);
    execFileSync(process.execPath, [path.join(tool, 'inject.js')], { stdio: 'pipe', windowsHide: true });
    assert.deepEqual(Object.keys(pages).map(name => fs.statSync(path.join(help, name)).mtimeMs), timestamps);
    console.log('PASS: uppercase/whitespace body tags and old loaders work; repeated injection is idempotent');

    const recovered = run('recover.js');
    assert.equal(recovered.status, 0, recovered.stderr);
    for (const [name, bytes] of Object.entries(originals)) assert.deepEqual(fs.readFileSync(path.join(help, name)), bytes, name);
    assert.equal(fs.readFileSync(path.join(help, 'older.htm'), 'utf8'), '<html><body>Older loader</body></html>');
    console.log('PASS: recovery preserves original bytes, BOM and line endings');

    const invalid = Buffer.concat([Buffer.from('<body>'), Buffer.from([0xff]), Buffer.from('</body>')]);
    fs.writeFileSync(path.join(help, 'invalid.htm'), invalid);
    assert.equal(run('inject.js').status, 1);
    assert.deepEqual(fs.readFileSync(path.join(help, 'invalid.htm')), invalid);
    assert.equal(fs.readFileSync(path.join(help, 'master.htm'), 'utf8'), pages['master.htm']);
    console.log('PASS: invalid UTF-8 cannot corrupt originals or partially modify the directory');

    const misplaced = path.join(scratch, 'misplaced', 'translation');
    fs.mkdirSync(misplaced, { recursive: true });
    for (const name of files) fs.copyFileSync(path.join(repo, name), path.join(misplaced, name));
    assert.equal(spawnSync(process.execPath, [path.join(misplaced, 'inject.js')], { windowsHide: true }).status, 1);
    console.log('PASS: injection refuses a directory without master.htm');
} finally {
    fs.rmSync(scratch, { recursive: true, force: true });
}
