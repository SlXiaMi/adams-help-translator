'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const assert = require('node:assert/strict');

const repo = path.resolve(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'aht-retry-'));

async function main() {
    const help = path.join(scratch, 'help');
    const tool = path.join(help, 'translation');
    fs.mkdirSync(tool, { recursive: true });
    fs.writeFileSync(path.join(help, 'master.htm'), '<body>Test home</body>');
    for (const name of ['server.js', 'snippets.js', 'help-html.js']) fs.copyFileSync(path.join(repo, name), path.join(tool, name));
    const reservation = net.createServer().listen(0, '127.0.0.1');
    await once(reservation, 'listening');
    const port = reservation.address().port;
    await new Promise(resolve => reservation.close(resolve));
    fs.writeFileSync(path.join(tool, 'config.json'), JSON.stringify({ port }));

    const preload = path.join(scratch, 'mock-network.cjs');
    fs.writeFileSync(preload, [
        "const fs=require('node:fs'),path=require('node:path');",
        "const counts={},report=path.join(__dirname,'attempts.json');let active=0,peak=0;",
        "global.fetch=async input=>{const text=new URL(input).searchParams.get('q');counts[text]=(counts[text]||0)+1;",
        "active++;peak=Math.max(peak,active);try{await new Promise(r=>setTimeout(r,20));",
        "if(text==='ALWAYS'||(text==='TRANSIENT'&&counts[text]<3))throw new TypeError('fetch failed');",
        "if(text==='ABORT'&&counts[text]<3){const e=Error('Timed out');e.name='AbortError';throw e;}",
        "if(text==='PERMANENT')return {ok:false,status:400};",
        "if(text==='RATE'&&counts[text]<3)return {ok:false,status:429};",
        "return {ok:true,json:async()=>[[['translated',text]]]};",
        "}finally{active--;fs.writeFileSync(report,JSON.stringify({counts,peak}));}};",
    ].join('\n'));
    const server = spawn(process.execPath, ['--require', preload, path.join(tool, 'server.js'), help], { windowsHide: true });
    try {
        await once(server.stdout, 'data');
        const base = 'http://127.0.0.1:' + port;
        const translate = async text => {
            const response = await fetch(base + '/__aht/translate', {
                method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base },
                body: JSON.stringify({ texts: [text] }),
            });
            return { status: response.status, body: await response.json() };
        };
        const recovered = await Promise.all(['TRANSIENT', 'RATE', 'ABORT'].map(translate));
        assert.ok(recovered.every(result => result.status === 200));
        assert.equal((await translate('PERMANENT')).status, 502);
        assert.equal((await translate('ALWAYS')).status, 502);
        assert.equal((await translate('OK')).status, 200);
        assert.equal((await translate('TRANSIENT')).status, 200);
        const report = JSON.parse(fs.readFileSync(path.join(scratch, 'attempts.json'), 'utf8'));
        assert.deepEqual(report.counts, { TRANSIENT: 3, RATE: 3, ABORT: 3, PERMANENT: 1, ALWAYS: 3, OK: 1 });
        assert.equal(report.peak, 1);
        console.log('PASS: bounded retries, serial queue, failure recovery and cached translations');
    } finally {
        const stopped = once(server, 'exit');
        server.kill();
        await stopped;
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; })
    .finally(() => fs.rmSync(scratch, { recursive: true, force: true }));
