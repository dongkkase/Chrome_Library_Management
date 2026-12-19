const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const common = fs.readFileSync(path.join(root, 'common.js'), 'utf8');
const source = fs.readFileSync(path.join(root, 'options.js'), 'utf8');
const start = source.indexOf('async function initVersionCheck()');
const end = source.indexOf('let externalBookListRenderTimer', start);
assert.ok(start >= 0 && end > start);

const base = 'https://github.com/dongkkase/Chrome_Library_Management/releases/download';
const prefixed = `${base}/v1.40.0/libmanagement.zip`;
const plain = `${base}/1.40.0/libmanagement.zip`;
const zip = new Response(null, { headers: { 'Content-Type': 'application/octet-stream' } });
const missing = new Response(null, { status: 404 });

async function createHarness(responses, { version = '1.40.0', rejectDownload = false } = {}) {
    const requests = [];
    const downloads = [];
    const alerts = [];
    const link = {
        style: {},
        setAttribute(name, value) { this[name] = value; },
        getAttribute(name) { return this[name]; }
    };
    const status = { style: {} };
    const elements = { 'update-link': link, 'update-status-msg': status };
    const cached = { lastVersionCheckTime: Date.now(), latestVersionInfo: { latest_version: version } };
    const context = vm.createContext();
    vm.runInContext(common, context);
    Object.assign(context, {
        AbortSignal,
        setTimeout() {},
        clearTimeout() {},
        document: { getElementById: id => elements[id] },
        alert: message => alerts.push(message),
        chrome: {
            runtime: { getManifest: () => ({ version: '1.39.2' }) },
            management: { getSelf: async () => ({ installType: 'development' }) },
            storage: { local: { get: async () => cached } },
            downloads: {
                async download({ url }) {
                    downloads.push(url);
                    if (rejectDownload) throw new Error('Download failed');
                    return 42;
                }
            }
        },
        async fetch(url, options) {
            requests.push([options.method, url]);
            return responses.shift();
        }
    });
    vm.runInContext(source.slice(start, end), context);
    await context.initVersionCheck();
    await new Promise(resolve => setImmediate(resolve));
    const click = () => link.onclick({ preventDefault() {} });
    return { link, status, requests, downloads, alerts, click };
}

test('v 태그에 ZIP이 없으면 같은 버전의 숫자 태그에서 한 번만 다운로드한다', async () => {
    const ui = await createHarness([missing, zip]);
    await Promise.all([ui.click(), ui.click()]);
    assert.deepEqual(ui.requests, [['HEAD', prefixed], ['HEAD', plain]]);
    assert.deepEqual(ui.downloads, [plain]);
    assert.equal(ui.alerts.length, 1);
    assert.equal(ui.link.getAttribute('aria-disabled'), 'false');
});

test('버전 정보에 v가 있어도 접두사를 중복하지 않고 기존 태그를 우선한다', async () => {
    const ui = await createHarness([zip], { version: 'v1.40.0' });
    assert.match(ui.link.textContent, /\(v1\.40\.0\)/);
    await ui.click();
    assert.deepEqual(ui.requests, [['HEAD', prefixed]]);
    assert.deepEqual(ui.downloads, [prefixed]);
});

test('두 태그 모두 ZIP이 없으면 다운로드를 시작하지 않고 다시 시도할 수 있다', async () => {
    const ui = await createHarness([missing, missing, zip]);
    await ui.click();
    assert.deepEqual(ui.requests, [['HEAD', prefixed], ['HEAD', plain]]);
    assert.deepEqual(ui.downloads, []);
    assert.deepEqual(ui.alerts, []);
    assert.match(ui.status.textContent, /파일이 없습니다/);
    await ui.click();
    assert.deepEqual(ui.downloads, [prefixed]);
});

test('서버 오류나 HTML 응답을 ZIP으로 다운로드하지 않는다', async () => {
    const html = new Response(null, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    for (const response of [new Response(null, { status: 503 }), html]) {
        const ui = await createHarness([response]);
        await ui.click();
        assert.deepEqual(ui.requests, [['HEAD', prefixed]]);
        assert.deepEqual(ui.downloads, []);
        assert.deepEqual(ui.alerts, []);
        assert.match(ui.status.textContent, /다시 시도/);
    }
});

test('크롬이 다운로드 요청을 거절하면 시작 안내를 띄우지 않고 버튼을 복원한다', async () => {
    const ui = await createHarness([zip], { rejectDownload: true });
    await ui.click();
    assert.deepEqual(ui.downloads, [prefixed]);
    assert.deepEqual(ui.alerts, []);
    assert.match(ui.status.textContent, /다시 시도/);
    assert.equal(ui.link.getAttribute('aria-disabled'), 'false');
});
