'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { once } = require('node:events');

const repo = path.resolve(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'aht-reader-'));
const help = path.join(scratch, 'help');
const tool = path.join(help, 'translation');
const edge = process.env.AHT_EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

function fixture(code, body) {
    return '<!doctype html><html lang="en"><meta charset="utf-8"><body><main id="page_content">' + body +
        '</main><script>window.addEventListener("DOMContentLoaded",async()=>{try{const checks={};' + code +
        ';const out=document.createElement("pre");out.id="audit-results";out.textContent=JSON.stringify(checks);document.body.appendChild(out);' +
        '}catch(e){const out=document.createElement("pre");out.id="audit-error";out.textContent=e.stack;document.body.appendChild(out);}});</script></body></html>';
}

const normalTest = String.raw`
const button=document.querySelector('#_tr_read_btn');
checks.nativeButtons=button.tagName==='BUTTON'&&document.querySelector('#_tr_dual_btn').tagName==='BUTTON';
checks.notReaderForTen=!document.querySelector('#_tr_dual');
button.click();
const dialog=document.querySelector('[role=dialog]');
checks.dialogOpen=!!dialog&&dialog.getAttribute('aria-modal')==='true';
checks.absoluteImage=dialog.querySelector('img').src===location.origin+'/module/images/example.png';
checks.absoluteLink=dialog.querySelector('a').href===location.origin+'/module/next.htm#part';
document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
checks.escapeCloses=!document.querySelector('._tr_overlay')&&document.activeElement===button;
button.click();
window.dispatchEvent(new Event('beforeunload'));
checks.navigationCleansOverlay=!document.querySelector('._tr_overlay')&&!document.querySelector('#_tr_read_btn');
`;

const readerTest = String.raw`
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const left=document.querySelector('#_tr_left'),right=document.querySelector('#_tr_right');
checks.title=document.querySelector('#_tr_title').textContent==='Joints <2> & details';
checks.translate=document.documentElement.translate&&document.body.translate&&right.translate&&!left.translate;
checks.leftDescendantsProtected=[...left.querySelectorAll('*')].every(el=>el.getAttribute('translate')==='no');
checks.noPageOptOut=!document.querySelector('meta[content="notranslate"]');
await wait(180);
checks.encodedInitialAnchor=left.scrollTop>100;
right.querySelectorAll('p').forEach((el,i)=>{el.style.lineHeight=(i%2?3:2)+'em';});
left.scrollTop=(left.scrollHeight-left.clientHeight)*.35;
// dump-dom virtual time needs explicit scroll events to exercise pane mapping.
left.dispatchEvent(new Event('scroll'));
await wait(350);
checks.leftToRight=Math.abs(right.scrollTop/(right.scrollHeight-right.clientHeight)-.35)<.015;
right.scrollTop=(right.scrollHeight-right.clientHeight)*.77;
right.dispatchEvent(new Event('scroll'));
await wait(350);
checks.rightToLeft=Math.abs(left.scrollTop/(left.scrollHeight-left.clientHeight)-.77)<.015;
window.__legacyAnchorClicks=0;
for(const pane of [left,right]){
    for(const id of ['jump','next'])pane.querySelector('#'+id).setAttribute('onclick','window.__legacyAnchorClicks++;event.stopPropagation();return false');
}
left.querySelector('#jump').click();
await wait(300);
const target=left.querySelector('[id="chapter one"]');
checks.encodedClickAnchor=Math.abs(target.getBoundingClientRect().top-left.getBoundingClientRect().top)<2;
checks.legacyAnchorHandlerBypassed=window.__legacyAnchorClicks===0;
let opened;
window.open=url=>{opened=url;};
right.querySelector('#next').setAttribute('href','#rewritten-by-host-page');
right.querySelector('#next').click();
const destination=new URL(opened);
checks.nextStaysBilingual=destination.searchParams.get('__reader')==='1';
checks.originalCrossPageHrefSurvivesHostRewrite=destination.pathname.endsWith('/next.htm')&&destination.hash==='#part'&&destination.searchParams.get('mode')==='a';
checks.legacyLinkHandlersBypassed=window.__legacyAnchorClicks===0;
`;

async function request(port, url, method = 'GET') {
    return new Promise((resolve, reject) => {
        const req = http.request({ hostname: '127.0.0.1', port, path: url, method }, res => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
        });
        req.on('error', reject);
        req.end();
    });
}

async function main() {
    assert.ok(fs.existsSync(edge), 'Microsoft Edge not found. Set AHT_EDGE_PATH to its executable.');
    fs.mkdirSync(path.join(help, 'module', 'images'), { recursive: true });
    fs.mkdirSync(tool);
    for (const file of ['server.js', 'snippets.js', 'help-html.js']) fs.copyFileSync(path.join(repo, file), path.join(tool, file));
    fs.writeFileSync(path.join(scratch, 'outside.txt'), 'outside help');
    fs.symlinkSync(scratch, path.join(help, 'junction'), 'junction');
    fs.writeFileSync(path.join(help, 'master.htm'), '<body>Home</body>');
    const body = '<h1>Joints &lt;2&gt; &amp; details</h1><img src="images/example.png"><a href="next.htm#part">Related topic</a>';
    const paragraphs = Array.from({ length: 90 }, (_, i) => (i === 50 ? '<h2 id="chapter one">Section</h2>' : '') +
        '<p>Paragraph ' + i + ' ' + 'English example text. '.repeat(8) + '</p>').join('');
    fs.writeFileSync(path.join(help, 'module', 'normal.htm'), fixture(normalTest, body));
    fs.writeFileSync(path.join(help, 'module', 'reader.htm'), fixture(readerTest, body +
        '<a id="jump" href="#chapter%20one">Jump</a><a id="next" href="next.htm?mode=a#part">Next</a>' + paragraphs));
    fs.writeFileSync(path.join(help, 'legacy.htm'), '<body>Old<script data-translate-injected="true">window.legacy=true;</script><script src="/__aht/reader.js" data-translate-injected="true" defer></script></body>');
    const reservation = http.createServer().listen(0, '127.0.0.1');
    await once(reservation, 'listening');
    const port = reservation.address().port;
    await new Promise(resolve => reservation.close(resolve));
    fs.writeFileSync(path.join(tool, 'config.json'), JSON.stringify({ port }));
    const server = spawn(process.execPath, [path.join(tool, 'server.js'), help], { windowsHide: true });
    try {
        await once(server.stdout, 'data');
        for (const [url, status] of [
            ['/', 200], ['/missing.htm', 404], ['/../outside.txt', 403], ['/..%5coutside.txt', 403],
            ['/junction/outside.txt', 403], ['/%E0%A4%A', 400], ['/%00', 400],
        ]) assert.equal((await request(port, url)).status, status, url);
        const posted = await request(port, '/__health', 'POST');
        assert.equal(posted.status, 405);
        assert.equal(posted.headers.allow, 'GET, HEAD');
        const head = await request(port, '/__aht/reader.js', 'HEAD');
        assert.equal(head.status, 200);
        assert.match(head.headers['content-type'], /javascript/);
        assert.equal(head.body, '');
        const legacy = await request(port, '/legacy.htm');
        assert.equal(legacy.body.match(/src="\/__aht\/reader.js"/g).length, 1);
        assert.doesNotMatch(legacy.body, /window.legacy/);
        console.log('PASS: HTTP methods, invalid paths, traversal/junction boundaries and reader deduplication');

        for (const [name, suffix] of [['normal', 'normal.htm?__reader=10'], ['reader', 'reader.htm?__reader=1#chapter%20one']]) {
            const { stdout } = await promisify(execFile)(edge, [
                '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--no-proxy-server',
                '--disable-background-networking', '--user-data-dir=' + path.join(scratch, name + '-profile'),
                '--virtual-time-budget=5000', '--window-size=1400,900', '--dump-dom',
                'http://127.0.0.1:' + port + '/module/' + suffix,
            ], { encoding: 'utf8', windowsHide: true, timeout: 20000, maxBuffer: 4 * 1024 * 1024 });
            const error = stdout.match(/<pre id="audit-error">([\s\S]*?)<\/pre>/);
            assert.equal(error, null, error?.[1]);
            const json = stdout.match(/<pre id="audit-results">([^<]*)<\/pre>/)?.[1];
            assert.ok(json, 'No browser results: ' + name);
            const checks = JSON.parse(json.replaceAll('&amp;', '&'));
            for (const [check, passed] of Object.entries(checks)) assert.equal(passed, true, name + ': ' + check);
            console.log('PASS: ' + name + ' browser checks ' + JSON.stringify(checks));
        }
    } finally {
        const stopped = once(server, 'exit');
        server.kill();
        await stopped;
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; })
    .finally(() => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
