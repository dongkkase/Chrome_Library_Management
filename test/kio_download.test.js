const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = ['common.js', 'kio-download.js']
    .map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')).join('\n');
const pageUrl = 'https://kio.ac/c/aueXireaKibWyfbamcaF7-';
const rootId = Buffer.from('ffeeddccbbaa99887766554433221100', 'hex');
const fileId = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
const token = 'example_token-1.example_token-2';

// 테스트용 CBOR 응답은 고정된 가상 ID와 짧은 문자열로 구성한다.
function text(value) {
    const bytes = Buffer.from(value);
    return bytes.length < 24 ? [0x60 + bytes.length, ...bytes] : [0x78, bytes.length, ...bytes];
}

function cbor(bytes, status = 200) {
    return new Response(Uint8Array.from(bytes), { status, headers: { 'Content-Type': 'application/cbor' } });
}

function collection(value = token) {
    return cbor([0xa2, ...text('token'), ...text(value), ...text('root'), 0x50, ...rootId]);
}

function directory({ id = rootId, files = [fileId], children = [] } = {}) {
    const entries = ids => ids.length ? [0x80 + ids.length, ...ids.flatMap(item => [
        0xa3, ...text('id'), 0x40 + item.length, ...item, ...text('name'), ...text('예시 도서.zip'),
        ...text('size'), 0x1a, 0x01, 0x00, 0x00, 0x00
    ])] : [0xf6];
    return cbor([0xa3, ...text('id'), 0x50, ...id, ...text('files'), ...entries(files),
        ...text('children'), ...entries(children)]);
}

function harness(...responses) {
    const requests = [];
    const controller = new AbortController();
    const api = vm.runInNewContext(`${source}\nKioDownload;`, {
        URL, TextDecoder, TextEncoder,
        AbortSignal: { timeout: () => controller.signal },
        async fetch(url, options) {
            requests.push({ url, ...options });
            options.signal.throwIfAborted();
            const response = responses.shift();
            if (response instanceof Error) throw response;
            return response;
        }
    });
    return { api, requests, controller };
}

test('Kiosk 공유 ID와 루트 ID를 CBOR로 조회하고 단일 파일의 다운로드 주소만 반환한다', async () => {
    const { api, requests } = harness(collection(), directory());
    const result = await api.resolve(`${pageUrl}/?redirect=https://example.org/#section`);
    assert.equal(result.url, `https://alef.mittere.io/edge/v4/downloadFile?id=d-7T3mU6QzIhDMvuqZiHea&cat=${token}`);
    assert.deepEqual(requests.map(request => request.url), [
        'https://api.kio.ac/v0/collection/get',
        'https://api.kio.ac/v0/collection/directory/get'
    ]);
    for (const request of requests) {
        assert.equal(request.method, 'POST');
        assert.equal(request.headers['Content-Type'], 'application/cbor');
        assert.equal(request.credentials, 'omit');
        assert.equal(request.redirect, 'error');
        assert.equal(request.cache, 'no-store');
    }
    assert.equal(requests[0].headers['Kiosk-CAT'], undefined);
    assert.equal(requests[1].headers['Kiosk-CAT'], token);
    assert.equal(Buffer.from(requests[0].body).toString('hex'), 'a1647575696450fffe0102030405060708091011121314');
    assert.equal(Buffer.from(requests[1].body).toString('hex'), 'a162696450' + rootId.toString('hex'));
});

test('Kiosk 호스트·공유 ID가 잘못되면 요청하지 않는다', async () => {
    const { api, requests } = harness();
    for (const url of [pageUrl.replace('kio.ac', 'kio.ac.example.org'), pageUrl.replace('https:', 'ftp:'),
        pageUrl.replace('/c/a', '/c/z'), pageUrl.slice(0, -1), pageUrl + '/extra', 'https://example.org/?url=' + pageUrl]) {
        await assert.rejects(api.resolve(url), /공유 링크/);
    }
    assert.equal(requests.length, 0);
});

test('보호된 공유, 브라우저 확인, 여러 파일 또는 하위 폴더는 원본 공유 페이지로 안내한다', async () => {
    for (const responses of [
        [cbor([0xa1, ...text('code'), ...text('collection:protector_not_provided')], 403)],
        [collection(), new Response(null, { status: 403, headers: { 'cf-mitigated': 'challenge' } })],
        [collection(), directory({ files: [fileId, rootId] })],
        [collection(), directory({ children: [rootId] })]
    ]) {
        const { api, requests } = harness(...responses);
        const result = await api.resolve(`${pageUrl}?tracking=1`);
        assert.equal(result.pageUrl, pageUrl);
        assert.equal(result.url, undefined);
        assert.ok(result.reason);
        assert.equal(requests.length, responses.length);
    }
});

test('만료·빈 폴더·비정상 메타데이터는 파일 다운로드로 이어지지 않는다', async () => {
    for (const code of ['collection:not_found', 'collection:deactivated']) {
        const { api } = harness(cbor([0xa1, ...text('code'), ...text(code)], 404));
        await assert.rejects(api.resolve(pageUrl), /만료|삭제/);
    }
    for (const responses of [
        [new Response('<html>error</html>')],
        [cbor([0xa1, ...text('root'), 0x50, 1])],
        [collection('invalid&token')],
        [collection(), directory({ id: fileId })],
        [collection(), directory({ files: [] })],
        [collection(), directory({ files: [fileId.subarray(1)] })]
    ]) {
        const { api, requests } = harness(...responses);
        await assert.rejects(api.resolve(pageUrl), api.KioError);
        assert.equal(requests.length, responses.length);
    }
});

test('요청 제한·통신 실패·시간 초과 시 재시도하지 않고 오류 본문을 노출하지 않는다', async () => {
    const limited = harness(new Response(null, { status: 429 }));
    await assert.rejects(limited.api.resolve(pageUrl), /요청이 많/);
    const offline = harness(new Error('private response'));
    await assert.rejects(offline.api.resolve(pageUrl), error => !error.message.includes('private response'));
    const timeout = harness();
    timeout.controller.abort();
    await assert.rejects(timeout.api.resolve(pageUrl), /시간이 초과/);
    for (const fixture of [limited, offline, timeout]) assert.equal(fixture.requests.length, 1);
});

function backgroundHarness(responses, downloadError) {
    const { api } = harness(...responses);
    const background = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
    const section = (begin, end) => {
        const start = background.indexOf(begin);
        const stop = background.indexOf(end, start);
        assert.ok(start >= 0 && stop > start);
        return background.slice(start, stop);
    };
    const listeners = [];
    const tabs = [];
    const downloads = [];
    const toasts = [];
    let onFilename;
    const chrome = {
        runtime: { onMessage: { addListener: callback => listeners.push(callback) } },
        tabs: { async create(options) { tabs.push({ ...options }); } },
        storage: { local: { get: (defaults, callback) => callback(defaults) } },
        downloads: {
            onDeterminingFilename: {
                hasListener: callback => callback === onFilename,
                addListener: callback => { onFilename = callback; }
            },
            download(options, callback) {
                downloads.push({ ...options, earlyFilename: filename(17, options.url) });
                chrome.runtime.lastError = downloadError;
                callback(downloadError ? undefined : 17);
                chrome.runtime.lastError = undefined;
            }
        }
    };
    vm.runInNewContext([
        section('let downloadTitlesMap =', 'function ignoreLastError('),
        section('function startDirectDownload(', 'async function performRidiSearch('),
        section('let expectedDownloadFolder =', '// 2. 다운로드가 끝나면')
    ].join('\n'), {
        chrome, KioDownload: api, FileBackup: { isBackupDownload: () => false },
        sendTabMessage: (tabId, message) => toasts.push({ tabId, ...message }),
        setTimeout() {}, clearTimeout() {}
    });
    const response = new Promise(resolve => {
        const message = { action: 'DOWNLOAD_KIO', url: pageUrl, title: '예시 도서', downloadFolder: '만화/예시 도서' };
        const results = listeners.map(listener => listener(message, { tab: { id: 41 } }, resolve));
        assert.deepEqual(results, [true, undefined]);
    });
    function filename(id, url) {
        let suggestion;
        onFilename?.({ id, url, filename: '원본.zip' }, value => { suggestion = value; });
        return suggestion?.filename;
    }
    return { response, tabs, downloads, toasts, filename };
}

test('DOWNLOAD_KIO 요청은 새 탭 없이 파일을 받고 도서 폴더를 해당 다운로드에만 적용한다', async () => {
    const fixture = backgroundHarness([collection(), directory()]);
    const result = await fixture.response;
    assert.equal(result.ok, true);
    assert.equal(result.downloadId, 17);
    assert.equal(fixture.tabs.length, 0);
    assert.deepEqual(fixture.downloads, [{
        url: 'https://alef.mittere.io/edge/v4/downloadFile?id=d-7T3mU6QzIhDMvuqZiHea&cat=' + token,
        conflictAction: 'uniquify',
        earlyFilename: '만화/예시 도서/원본.zip'
    }]);
    assert.equal(fixture.filename(17), '만화/예시 도서/원본.zip');
    assert.equal(fixture.filename(18, fixture.downloads[0].url), undefined);
    assert.equal(fixture.toasts[0].tabId, 41);
    assert.match(fixture.toasts[0].msg, /시작/);
});

test('파일 선택 시 원본 탭만 열고 Chrome 오류 시 다운로드 URL을 표시하지 않는다', async () => {
    const multiple = backgroundHarness([collection(), directory({ files: [rootId, fileId] })]);
    assert.equal((await multiple.response).code, 'manual-download');
    assert.deepEqual(multiple.tabs, [{ url: pageUrl, active: true }]);
    assert.equal(multiple.downloads.length, 0);
    assert.equal(multiple.filename(18), undefined);

    const failed = backgroundHarness([collection(), directory()], { message: 'blocked ' + token });
    const result = await failed.response;
    assert.equal(result.ok, false);
    assert.equal(failed.filename(17, failed.downloads[0].url), undefined);
    assert.equal(failed.toasts[0].isError, true);
    assert.ok(!JSON.stringify([result, failed.toasts]).includes(token));
});
