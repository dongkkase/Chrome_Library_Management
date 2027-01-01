const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const browserPath = [
    process.env.CHROME_BIN,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(candidate => candidate && fs.existsSync(candidate));

test('게시판 보기 전환과 설정 복원', {
    skip: !browserPath && 'CHROME_BIN에 Chromium 실행 파일을 지정하세요.'
}, async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'board-gallery-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    const read = name => fs.readFileSync(path.join(root, name), 'utf8');
    const entry = JSON.parse(read('manifest.json')).content_scripts.find(item => item.js.includes('content.js'));
    const background = read('background.js');
    const script = `
        const styles = ${JSON.stringify(entry.css.map(read).join('\n'))};
        function createWorker(storage) {
            let receive;
            const chrome = { storage, runtime: { onMessage: { addListener(listener) { receive = listener; } } } };
            ${read('site-rules.js')}
            ${background.slice(background.indexOf('let boardMatchingQueue'), background.indexOf('async function performRidiSearch('))}
            ${background.slice(background.indexOf('function getBookStoreErrorMessage('), background.indexOf('async function handleMissingVolUpdate('))}
            return message => new Promise(resolve => receive(message, {}, resolve));
        }
        function runExtension(window, document, chrome) {
            const location = window.location;
            const { CSSStyleSheet, AbortController } = document.defaultView;
            const fetch = async () => new Response('[]');
            const requestAnimationFrame = callback => setTimeout(callback, 1);
            const cancelAnimationFrame = clearTimeout;
            ${entry.js.filter(name => !name.startsWith('vendor/')).map(read).join('\n;\n')}
        }
        ${runBoardTests.toString()}
        runBoardTests().then(results => {
            const output = document.createElement('pre');
            output.id = 'results';
            output.textContent = JSON.stringify(results);
            document.body.replaceChildren(output);
        });
    `;
    fs.writeFileSync(path.join(directory, 'test.js'), script);
    const page = path.join(directory, 'test.html');
    fs.writeFileSync(page, `<!doctype html><html lang="ko"><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src 'self'; script-src file:; style-src 'unsafe-inline'; img-src data:">
        <body><script src="test.js"></script></body></html>`);
    const browser = spawnSync(browserPath, [
        '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        '--disable-background-networking', '--disable-component-update', '--disable-extensions',
        `--user-data-dir=${path.join(directory, 'profile')}`, '--virtual-time-budget=12000', '--dump-dom', pathToFileURL(page).href
    ], { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
    assert.ifError(browser.error);
    assert.equal(browser.status, 0, browser.stderr);
    const match = browser.stdout.match(/<pre id="results">([\s\S]*?)<\/pre>/);
    assert.ok(match, `브라우저 테스트 결과가 없습니다: ${browser.stderr}\n${browser.stdout}`);
    const results = JSON.parse(match[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
    assert.equal(results.length, 37);
    for (const result of results) await t.test(result.name, () => assert.equal(result.ok, true, result.error));
});

async function runBoardTests() {
    const results = [];
    const settle = () => new Promise(resolve => setTimeout(resolve, 60));
    const image = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    const table = `<form id="fboardlist"><table><thead><tr><th>제목</th></tr></thead><tbody>
        <tr><td>1</td><td>만화</td><td class="list-subject"><div class="board-thumbnail"><a href="#post"><img src="${image}" width="65" height="50"></a></div><a class="ellipsis" href="#post">예시 도서</a></td></tr>
        <tr><td>2</td><td>소설</td><td class="list-subject"><a href="#new">새로 올라온 소설</a></td></tr>
    </tbody></table></form>`;
    const control = '#bm-quick-dock .bm-board-view';
    const display = node => getComputedStyle(node).display;
    function assert(condition, message) {
        if (!condition) throw new Error(message);
    }

    function checkFrame(row, empty = false) {
        const frames = row.querySelectorAll('.bm-gallery-frame');
        assert(frames.length === 1, `게시물에 표지 프레임이 ${frames.length}개 있습니다.`);
        const frame = frames[0];
        const { width, height } = frame.getBoundingClientRect();
        assert(width > 0 && Math.abs(height - width * 1.5) < 1, `표지 비율이 2:3이 아닙니다. ${width} × ${height}`);
        assert(frame.classList.contains('is-empty') === empty, '빈 표지 상태가 이미지와 다릅니다.');
        if (empty) {
            assert(getComputedStyle(frame, '::after').content === '"NO IMAGE"', '이미지 없음 안내가 표시되지 않습니다.');
            assert(!frame.textContent.trim(), '안내 문구가 제목 추출용 텍스트에 포함됩니다.');
        }
        return frame;
    }

    async function check(name, run) {
        const listeners = [];
        const settings = { matchingEnabled: false, autoConfirm: false };
        const storage = {
            onChanged: { addListener: listener => listeners.push(listener) },
            local: {
                async get(defaults, callback) {
                    const data = Object.fromEntries(Object.entries(defaults).map(([key, value]) =>
                        [key, Object.hasOwn(settings, key) ? settings[key] : value]));
                    callback?.(data);
                    return data;
                },
                async set(values, callback) {
                    Object.assign(settings, values);
                    const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }]));
                    listeners.forEach(listener => listener(changes, 'local'));
                    callback?.();
                }
            }
        };
        const sendToWorker = createWorker(storage);
        async function open(href, html = table, observer = IntersectionObserver) {
            const frame = document.createElement('iframe');
            frame.width = 1024;
            document.body.appendChild(frame);
            const doc = frame.contentDocument;
            doc.head.appendChild(doc.createElement('style')).textContent = styles;
            doc.body.innerHTML = html;
            const messages = [];
            let picker;
            const prototype = frame.contentWindow.Element.prototype;
            const attachShadow = prototype.attachShadow;
            prototype.attachShadow = function(options) {
                const root = attachShadow.call(this, options);
                if (this.id === 'bm-site-picker') picker = root;
                return root;
            };
            const runtime = {
                id: 'test', getURL: () => image, onMessage: { addListener: listener => messages.push(listener) },
                sendMessage(message, callback) {
                    if (message.action === 'SET_BOARD_MATCHING_DISABLED') return sendToWorker(message);
                    callback?.({ ok: true, bookList: [{ id: 1, title: '예시 도서', type: 'complete' }] });
                }
            };
            const location = new URL(href);
            runExtension({
                location, addEventListener: frame.contentWindow.addEventListener.bind(frame.contentWindow),
                getComputedStyle: frame.contentWindow.getComputedStyle.bind(frame.contentWindow),
                innerWidth: 1024, innerHeight: 768, IntersectionObserver: observer
            }, doc, { storage, runtime });
            await settle();
            const find = selector => doc.querySelector(selector);
            const button = mode => find(`${control} button[data-view="${mode}"]`);
            return {
                frame, find, button,
                async navigate(url) {
                    location.href = url;
                    frame.contentWindow.dispatchEvent(new Event('popstate'));
                    await settle();
                },
                get picker() { return picker; },
                send(request) {
                    let result;
                    for (const listener of messages) listener(request, {}, response => { result = response; });
                    assert(result?.ok, result?.error || '사이트 등록 메시지 응답이 없습니다.');
                },
                async choose(mode) {
                    assert(button(mode), `${href}에서 ${mode} 선택 버튼이 없습니다.`);
                    button(mode).click();
                    await settle();
                },
                expect(mode, selector = 'tbody') {
                    assert(doc.querySelectorAll(control).length === 1, `${href}에서 보기 선택 영역이 없거나 중복되었습니다.`);
                    const selected = doc.querySelectorAll(`${control} [aria-pressed="true"]`);
                    assert(selected.length === 1 && selected[0] === button(mode), `${mode} 선택 상태가 다릅니다.`);
                    assert((display(find(selector)) === 'grid') === (mode !== 'list'), `${href}에서 ${mode} 배치가 적용되지 않았습니다.`);
                }
            };
        }
        try {
            await run(open, settings, storage.local, sendToWorker);
            results.push({ name, ok: true });
        } catch (error) {
            results.push({ name, ok: false, error: error.stack });
        } finally {
            document.querySelectorAll('iframe').forEach(frame => frame.remove());
        }
    }

    await check('목록과 갤러리에서 링크, 배지, 퀵 아이콘과 숨김을 유지한다', async (open, settings) => {
        Object.assign(settings, { matchingEnabled: true, showListQuickBtn: true, quickButtonsCompact: true, hideNew: true });
        const page = await open('https://tcafe21.com/bbs/board.php?bo_table=D2002');
        const { find } = page;
        page.expect('list');
        const link = find('a.ellipsis');
        const badge = find('.book-badge');
        const icon = find('.bm-quick-icon');
        const thumb = find('.board-thumbnail img');
        const thumbLink = thumb.parentElement;
        assert(badge && icon, '목록의 배지와 퀵 아이콘을 찾을 수 없습니다.');
        await page.choose('gallery');
        page.expect('gallery');
        assert(thumb.width > 65 && icon.height === 14, '썸네일만 확대되어야 합니다.');
        const frame = checkFrame(find('tbody tr'));
        const cover = getComputedStyle(thumb);
        const backdrop = getComputedStyle(frame, '::before');
        assert(frame.querySelector('img.bm-gallery-cover') === thumb, '기존 썸네일을 표지로 사용하지 않았습니다.');
        assert(cover.objectFit === 'contain' && cover.objectPosition === '50% 50%', '표지 전체를 가운데에 배치하지 않았습니다.');
        assert(backdrop.backgroundImage.includes(image) && backdrop.filter.includes('blur('), '정사각형 이미지 뒤에 같은 이미지의 흐린 배경이 없습니다.');
        assert(display(find('tbody tr:last-child')) === 'none', '갤러리에서 숨긴 신작이 다시 표시됩니다.');
        await page.choose('list');
        page.expect('list');
        assert(display(find('thead')) === 'table-header-group' && thumb.width === 65, '목록 표와 썸네일 크기가 복원되지 않았습니다.');
        assert(!find('.bm-gallery-frame') && thumb.parentElement === thumbLink, '목록에 프레임이 남았거나 썸네일 링크가 변경되었습니다.');
        assert(find('a.ellipsis') === link && find('.book-badge') === badge && find('.bm-quick-icon') === icon, '기존 링크나 퀵 메뉴가 교체되었습니다.');
    });

    await check('타일은 표지 오른쪽에 제목과 퀵 버튼을 배치하고 갤러리 전환 시 같은 표지를 쓴다', async (open, settings) => {
        Object.assign(settings, { matchingEnabled: true, showListQuickBtn: true });
        function checkTile(row, empty, metaSelector) {
            const frame = checkFrame(row, empty);
            const cover = frame.getBoundingClientRect();
            const bounds = row.getBoundingClientRect();
            const [title, actions, meta] = ['strong', '.bm-quick-actions', metaSelector]
                .map(selector => row.querySelector(selector).getBoundingClientRect());
            assert(cover.width < bounds.width / 2 && title.top < cover.bottom, '작은 표지 옆에 제목이 표시되지 않습니다.');
            assert([title, actions, meta].every(rect => rect.left > cover.right && rect.right <= bounds.right && rect.width > 0),
                '타일의 제목, 퀵 버튼 또는 게시물 정보가 표지와 겹치거나 카드 밖으로 나갑니다.');
            assert(actions.top >= title.bottom - 1 && meta.top >= actions.bottom - 1, '제목, 퀵 버튼, 게시물 정보가 서로 겹칩니다.');
            return frame;
        }

        const href = 'https://lamu.club/bbs/board.php?bo_table=D2003';
        const html = table.replace('예시 도서', '<strong>예시 도서</strong>')
            .replace('새로 올라온 소설', '<strong>바람의 언덕 너머 잊힌 왕국에서 시작하는 두 번째 모험과 사라진 보석의 비밀</strong>');
        const page = await open(href, html);
        const [first, second] = page.find('tbody').children;
        const imageLink = page.find('.board-thumbnail a');
        const thumb = imageLink.firstElementChild;
        await page.choose('tile');
        page.expect('tile');
        const cover = checkTile(first, false, 'td:nth-child(2)');
        const tileWidth = cover.offsetWidth;
        (await open(href + '&page=2')).expect('tile');
        (await open('https://lamu.club/bbs/board.php?bo_table=D2002')).expect('list');
        page.frame.width = 360;
        checkTile(second, true, 'td:nth-child(2)');
        const buttons = second.querySelectorAll('.bm-quick-button');
        assert(second.offsetTop >= first.offsetTop + first.offsetHeight - 1 && second.scrollWidth <= second.clientWidth + 1
            && buttons[0].offsetTop < buttons[buttons.length - 1].offsetTop, '좁은 타일에서 카드와 퀵 버튼이 줄바꿈되지 않습니다.');
        await page.choose('gallery');
        assert(checkFrame(first) === cover && cover.offsetWidth > tileWidth, '갤러리에서 타일 표지를 재사용하지 않았습니다.');
        await page.choose('tile');
        assert(checkTile(first, false, 'td:nth-child(2)') === cover, '타일 전환 시 기존 표지가 교체되었습니다.');
        await page.choose('list');
        page.expect('list');
        assert(!page.find('.bm-gallery-frame') && imageLink.firstElementChild === thumb && thumb.width === 65, '원래 이미지 링크가 복원되지 않았습니다.');

        const wiki = await open('https://chating.wiki/게시판/남성향/만화-웹툰', `<section><div class="cw-board-item">
            <a class="cw-board-item__title" href="#post"><strong>바람의 언덕</strong><span class="cw-board-item__tags"><i>만화</i></span></a>
            <span class="cw-board-item__meta">조회 31</span></div></section>`);
        await wiki.choose('tile');
        wiki.expect('tile', 'section');
        checkTile(wiki.find('.cw-board-item'), true, '.cw-board-item__meta');
    });

    await check('갤러리와 타일의 열 수를 따로 적용하고 화면 너비와 자동 설정에 맞춰 복원한다', async (open, settings, local) => {
        const rows = Array.from({ length: 10 }, (_, i) =>
            `<tr><td>${i + 1}</td><td class="list-subject"><a href="#${i}">예시 게시물 ${i + 1}</a></td></tr>`).join('');
        const html = `<form id="fboardlist"><table><tbody>${rows}</tbody></table></form>`;
        const page = await open('https://lamu.club/bbs/board.php?bo_table=D2003', html);
        const board = page.find('tbody');
        function columns(grid = board) {
            const top = grid.rows[0].getBoundingClientRect().top;
            return Array.from(grid.rows).filter(row => row.getBoundingClientRect().top === top).length;
        }
        const automatic = {};
        const modes = [['gallery', 'galleryColumns', 5, 11], ['tile', 'tileColumns', 3, 1.5]];
        for (const [mode, key, count] of modes) {
            await page.choose(mode);
            automatic[mode] = columns();
            await local.set({ [key]: count });
            await settle();
            assert(columns() === count, `${mode}의 ${count}열 설정이 즉시 반영되지 않았습니다.`);
            page.frame.width = 360;
            await settle();
            assert(columns() < count && board.scrollWidth <= board.clientWidth + 1, `좁은 화면에서 ${mode}의 열 수가 줄지 않거나 넘칩니다.`);
            page.frame.width = 1024;
            await settle();
            assert(columns() === count, `넓은 화면에서 ${mode}의 열 수가 복원되지 않았습니다.`);
        }
        await page.choose('list');
        page.expect('list');
        assert(display(board) === 'table-row-group', '목록으로 돌아온 뒤에도 열 설정이 표 배치에 영향을 줍니다.');
        const other = await open('https://lamu.club/bbs/board.php?bo_table=D2002', html);
        await other.choose('gallery');
        assert(columns(other.find('tbody')) === 5, '새로 연 다른 게시판에서 저장된 갤러리 열 수가 적용되지 않았습니다.');
        other.frame.width = 2100;
        await local.set({ galleryColumns: 10 });
        await settle();
        assert(columns(other.find('tbody')) === 10, '넓은 게시판에서 최대 10열을 표시할 수 없습니다.');
        await local.set({ galleryColumns: 5 });
        for (const [mode, key, count, invalid] of modes) {
            await page.choose(mode);
            assert(columns() === count, `보기 전환 후 ${mode}의 열 설정이 유지되지 않았습니다.`);
            for (const [value, expected] of [[0, automatic[mode]], [1, 1], [invalid, automatic[mode]]]) {
                await local.set({ [key]: value });
                await settle();
                assert(columns() === expected, `${key} 값 ${value}에서 ${expected}열로 배치되지 않았습니다.`);
            }
        }
    });

    await check('이미지가 없거나 깨진 게시물은 빈 표지를 표시하고 나중에 삽입된 썸네일을 반영한다', async open => {
        const html = table.replace(image, 'data:image/png;base64,AA==');
        const page = await open('https://lamu.club/bbs/board.php?bo_table=D2002', html);
        const [broken, missing] = page.find('tbody').children;
        const original = page.find('.board-thumbnail img');
        await page.choose('gallery');
        checkFrame(broken, true);
        checkFrame(missing, true);
        original.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"></svg>');
        const title = missing.querySelector('a[href="#new"]');
        title.insertAdjacentHTML('beforebegin', `<a class="board-thumbnail" href="#new"><img src="${image}"></a>`);
        await settle();
        assert(original.naturalWidth === 200 && getComputedStyle(original).visibility === 'visible', '깨진 이미지의 주소를 바꿔도 표지가 표시되지 않습니다.');
        assert(getComputedStyle(checkFrame(broken), '::before').backgroundImage === 'none', '2:3 표지에 불필요한 배경이 남았습니다.');
        const replacement = missing.querySelector('img');
        assert(checkFrame(missing).contains(replacement), '추가된 썸네일이 빈 표지를 대체하지 않았습니다.');
        await page.choose('list');
        assert(!page.find('.bm-gallery-frame') && broken.contains(original) && missing.contains(replacement), '목록 복귀 시 원본 이미지가 유실되었습니다.');
    });

    await check('매칭을 꺼도 게시판별로 선택을 저장하고 같은 게시판의 다른 페이지에 반영한다', async (open, settings, local) => {
        const href = 'https://lamu.club/bbs/board.php?bo_table=D2002';
        const first = await open(href);
        await first.choose('gallery');
        const [left, right] = first.find('tbody').children;
        assert(left.offsetLeft < right.offsetLeft && left.offsetTop === right.offsetTop, '넓은 화면에서 두 게시물이 나란히 배치되지 않았습니다.');
        first.frame.width = 360;
        assert(left.offsetTop < right.offsetTop && first.find(control).getBoundingClientRect().left >= 0, '좁은 화면의 게시물이나 메뉴가 잘립니다.');
        await local.set({ hideQuickMenu: true });
        await settle();
        assert(!first.find(control) && display(first.find('tbody')) === 'grid', '퀵 메뉴를 가릴 때 보기 방식이 변경되었습니다.');
        await local.set({ hideQuickMenu: false });
        await settle();
        first.expect('gallery');
        const second = await open(href + '&page=2');
        second.expect('gallery');
        (await open('https://lamu.club/bbs/board.php?bo_table=D2003')).expect('list');
        (await open('https://tcafe21.com/bbs/board.php?bo_table=D2002')).expect('list');
        await second.choose('list');
        first.expect('list');
    });

    await check('라무와 채팅위키의 짧은 카드는 옆 글의 제목·태그·조회수가 줄바꿈되어도 늘어나지 않는다', async (open, settings) => {
        Object.assign(settings, { matchingEnabled: true, showListQuickBtn: true, quickButtonsCompact: true });
        const titles = ['바람의 언덕', '바람의 언덕 너머 잊힌 왕국에서 시작하는 두 번째 모험과 사라진 보석의 비밀 1~12권'];
        const rect = node => node.getBoundingClientRect();
        function checkSpacing([short, tall], firstMeta, lastMeta, [first, second]) {
            const gap = rect(firstMeta).top - rect(short.querySelector('.bm-quick-actions')).bottom;
            assert(gap >= 4 && gap <= 10, `퀵 버튼과 게시물 정보 사이의 간격이 ${gap}px입니다.`);
            assert(rect(second).left - rect(first).right >= 4, '이웃한 게시물 정보가 붙어 있습니다.');
            assert(rect(short).top === rect(tall).top && rect(short).height < rect(tall).height, '같은 줄의 짧은 카드가 늘어났습니다.');
            assert(rect(short).bottom - rect(lastMeta).bottom <= 18, '게시물 정보 아래에 빈 공간이 남습니다.');
        }

        const rows = titles.map((title, i) => `<tr><td>${i + 1}</td><td>만화</td>
            <td class="list-subject"><a class="ellipsis" href="#${i}">${title}</a></td>
            <td>${i ? '도서관의긴닉네임2026' : '익명'}</td><td>${i ? '2026.12.26' : '오늘'}</td>
            <td>${i ? '12345' : '42'}</td><td>1</td></tr>`).join('');
        const lamu = await open('https://lamu.club/bbs/board.php?bo_table=D2003', `
            <style>
                .div-table.table > tbody > tr > td { padding: 8px 5px !important; }
                #fboardlist .table tr td:not(.list-subject) { width: 64px !important; }
            </style>
            <form id="fboardlist"><table class="div-table table"><tbody>${rows}</tbody></table></form>`);
        await lamu.choose('gallery');
        const posts = lamu.find('tbody').children;
        const cells = posts[0].cells;
        checkSpacing(posts, cells[1], cells[6], [cells[5], cells[6]]);
        assert(rect(cells[6]).top === rect(cells[1]).top, '짧은 게시물 정보에 표의 고정 열 너비가 남았습니다.');
        assert(rect(posts[1].cells[6]).top > rect(posts[1].cells[1]).top, '긴 게시물 정보의 줄바꿈을 재현하지 못했습니다.');

        const items = titles.map((title, i) => `<div class="cw-board-item"><a class="cw-board-item__title" href="#${i}">
            <span class="cw-board-item__headline"><strong>${title}</strong></span>
            <span class="cw-board-item__tags"><i>만화</i>${i ? '<i>웹추출</i><i>1500px이상</i><i>미완결</i><i>판타지</i>' : ''}</span></a>
            <span class="cw-board-item__meta"><span class="cw-board-item__recommend">2/0</span><span class="cw-board-item__views">31</span><time>1분 전</time></span></div>`).join('');
        const wiki = await open('https://chating.wiki/게시판/남성향/만화-웹툰', `<section>${items}</section>`);
        await wiki.choose('gallery');
        const meta = wiki.find('.cw-board-item__meta');
        checkSpacing(wiki.find('section').children, meta, meta, meta.children);
        const gap = rect(wiki.find('.cw-board-item__title')).top - rect(wiki.find('.bm-gallery-frame')).bottom;
        assert(gap >= 4 && gap <= 10, `채팅위키 표지와 제목 사이의 간격이 ${gap}px입니다.`);
    });

    await check('큰 이미지 오류와 빠른 보기 전환 후에도 원래 썸네일과 공지를 유지한다', async open => {
        const html = table.replace('<tbody>', '<tbody><tr><td colspan="3">공지</td></tr>');
        const page = await open('https://tcafe21.com/bbs/board.php?bo_table=D2002', html, null);
        const thumb = page.find('.board-thumbnail img');
        thumb.dataset.original = '/cover_65x50.jpg?v=1&size=2';
        page.button('gallery').click();
        assert(thumb.getAttribute('src') === '/cover_480p.jpg?size=2', '큰 썸네일 경로가 올바르지 않습니다.');
        assert(page.find('td[colspan]').offsetWidth > 0, '공지 셀이 사라졌습니다.');
        assert(!page.find('tr:has(td[colspan]) .bm-gallery-frame'), '일반 공지에 빈 표지가 생성되었습니다.');
        thumb.dispatchEvent(new Event('error'));
        assert(thumb.getAttribute('src') === image, '이미지 오류 후 원본을 복구하지 못했습니다.');
        page.button('list').click();
        page.button('gallery').click();
        assert(thumb.getAttribute('src') === '/cover_480p.jpg?size=2', '다시 켠 갤러리에서 큰 이미지를 요청하지 않았습니다.');
        page.button('list').click();
        await settle();
        page.expect('list');
        assert(thumb.getAttribute('src') === image && !thumb.classList.contains('bm-gallery-cover'), '목록 복귀 후에도 갤러리 이미지가 남았습니다.');
    });

    await check('전용 테마의 자동 갤러리를 유지하되 명시적인 목록 선택을 우선한다', async (open, settings) => {
        settings.useCustomTheme = true;
        const href = 'https://lamu.club/bbs/board.php?bo_table=D1007';
        (await open('https://lamu.club/bbs/board.php?bo_table=D2002')).expect('list');
        const html = table.replace('</td></tr>', '</td><td>작성자</td><td>오늘</td><td>10</td><td>1</td></tr>');
        const page = await open(href, html);
        page.expect('gallery');
        assert(page.find('td:nth-child(4)').offsetWidth > 0, '테마가 갤러리의 작성자를 가렸습니다.');
        await page.choose('list');
        assert(display(page.find('td:nth-child(4)')) === 'none', '목록 복귀 시 기존 테마가 복원되지 않았습니다.');
        (await open(href)).expect('list');
    });

    await check('라무의 전용 테마 대상 밖에서도 게시판별로 보기를 바꾸고 제목 퀵 버튼은 기존 범위를 유지한다', async (open, settings) => {
        Object.assign(settings, { matchingEnabled: true, showListQuickBtn: true, useCustomTheme: true });
        const base = 'https://lamu.club/bbs/board.php?bo_table=';
        const page = await open(base + 'D1008');
        page.expect('list');
        assert(page.find('.ellipsis .book-badge') && !page.find('.bm-quick-actions.list-actions'),
            '도서 매칭이 사라졌거나 제목 퀵 버튼이 전용 게시판 밖에 표시됩니다.');
        await page.choose('gallery');
        page.expect('gallery');
        checkFrame(page.find('tbody tr'));
        await page.choose('tile');
        page.expect('tile');
        (await open(base + 'D1008&page=2')).expect('tile');
        const other = await open(base + 'other');
        other.expect('list');
        await other.choose('gallery');
        other.expect('gallery');
        page.expect('tile');
        const themed = await open(base + 'D1007');
        themed.expect('gallery');
        assert(themed.find('.bm-quick-actions.list-actions'), '기존 전용 게시판에서 제목 퀵 버튼이 사라졌습니다.');
    });

    await check('채팅위키는 전용 테마 밖에서 목록이 동적으로 나타나거나 교체될 때도 글과 태그를 보존한다', async (open, settings) => {
        settings.matchingEnabled = true;
        const page = await open('https://chating.wiki/게시판/남성향/자게', '<main></main>');
        assert(!page.find(control), '목록 없는 페이지에 보기 버튼이 표시됩니다.');
        const row = '<div class="cw-board-item"><a class="cw-board-item__title" href="#post"><strong>예시 도서</strong><span class="cw-board-item__tags">만화</span></a><span class="cw-board-item__meta">1분 전</span></div>';
        page.find('main').innerHTML = `<section>${row}${row}</section>`;
        await settle();
        await page.choose('gallery');
        page.expect('gallery', 'section');
        checkFrame(page.find('.cw-board-item'), true);
        page.find('main').innerHTML = `<section>${row.replace('<strong>예시 도서</strong>', '예시 도서')}</section>`;
        await settle();
        page.expect('gallery', 'section');
        checkFrame(page.find('.cw-board-item'), true);
        const title = page.find('.cw-board-item__title');
        assert(title._bmData?.originalText === '예시 도서' && title._bmData.matchedBookId === 1, '빈 표지가 매칭 제목에 영향을 줍니다.');
        assert(page.find('.cw-board-item__tags').textContent === '만화' && page.find('.cw-board-item__meta').offsetWidth > 0, '태그나 메타정보가 사라졌습니다.');
        await page.choose('list');
        assert(!page.find('.bm-gallery-frame') && title.isConnected, '목록 복귀 시 빈 표지가 남거나 제목 링크가 사라졌습니다.');
        page.find('main').replaceChildren();
        await settle();
        assert(!page.find(control), '게시물 목록이 사라진 뒤 보기 버튼이 남았습니다.');
    });

    await check('채팅위키 일반 목록에서 제목 공간이 부족하면 배지를 내리고 제목과 댓글을 모두 표시한다', async (open, settings, local) => {
        settings.matchingEnabled = true;
        const { find, frame } = await open('https://chating.wiki/게시판/남성향/전체', `<style>
            .cw-board-item { display: grid; grid-template-columns: minmax(0, 1fr) 180px; width: 590px; gap: 10px; }
            .cw-board-item__title { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 8px; }
            .cw-aggregate-board-label { flex: 0 0 78px; }
            .cw-board-item__headline { display: flex; min-width: 0; max-width: 100%; flex: 1 1 160px; gap: 6px; }
            .cw-board-item__title strong { min-width: 0; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
            .cw-post-media { display: inline-block; width: 45px; }
            .cw-board-item__comments { flex: none; width: 30px; }
            .cw-board-item__tags { flex: 0 0 100%; }
        </style><section><div class="cw-board-item">
            <div class="cw-board-item__title"><span class="cw-aggregate-board-label">무협/선협</span>
                <span class="cw-board-item__headline"><strong><span class="cw-post-media"></span><a class="cw-material-evaluation-title-link" href="#post">예시 도서 1~432권 [1440px]</a></strong><em class="cw-board-item__comments">0</em></span>
                <span class="cw-board-item__tags">구작 TXT 완결</span>
            </div><span class="cw-board-item__meta">조회 33</span>
        </div></section>`);
        frame.width = 3840;
        const rect = selector => find(selector).getBoundingClientRect();
        const title = find('strong');
        const badge = find('.book-badge');
        assert(badge && title.scrollWidth <= title.clientWidth + 1, '기본 설정에서 제목이 잘립니다.');
        assert(rect('.book-badge').top >= rect('.cw-board-item__headline').bottom
            && rect('.cw-board-item__tags').top >= rect('.book-badge').bottom, '배지가 제목 또는 태그를 가립니다.');
        assert(rect('.cw-material-evaluation-title-link').right <= rect('.cw-board-item__comments').left
            && rect('.cw-board-item__comments').right < rect('.cw-board-item__meta').left, '댓글이나 조회수가 제목과 겹칩니다.');
        await local.set({ showFullTitles: false });
        await settle();
        assert(getComputedStyle(title).textOverflow === 'ellipsis' && title.scrollWidth > title.clientWidth, '사이트 말줄임을 재현하지 못했습니다.');
        await local.set({ showFullTitles: true });
        await settle();
        assert(title.scrollWidth <= title.clientWidth + 1 && find('.book-badge') === badge, '다시 켤 때 제목 또는 배지가 잘못 표시됩니다.');
        find('.cw-board-item').style.width = '950px';
        assert(rect('.book-badge').left >= rect('.cw-board-item__headline').right, '공간이 충분해도 배지를 내립니다.');
    });

    await check('기본 사이트에서 매칭되지 않은 긴 제목과 제목을 감싼 칸의 줄 수 제한을 해제한다', async (open, settings) => {
        settings.matchingEnabled = true;
        const title = '아직 등록하지 않은 매우 긴 제목 ' + 'LONGTITLE'.repeat(8);
        const css = `<style>
            .cell, .cell a, .cell strong { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
                max-height: 40px; line-height: 20px; overflow: hidden; width: 155px; }
        </style>`;
        for (const [url, row] of [
            ['https://lamu.club/', `<div id="fboardlist"><div class="cell list-subject"><a href="#book"><strong>${title}</strong></a></div></div>`],
            ['https://hellkaiv.net/', `<div class="tbl_head01"><div class="cell bo_tit"><a href="#book"><strong>${title}</strong></a></div></div>`],
            ['https://ridibooks.com/', `<div class="infinite-scroll-component"><div><a class="cell" href="#book"><strong>${title}</strong></a></div></div>`],
            ['https://amazon.co.jp/', `<div class="s-result-item"><a class="cell" href="#book"><strong>${title}</strong></a></div>`],
            ['https://chating.wiki/게시판/남성향/전체', `<div class="cw-board-item"><a class="cell cw-board-item__title" href="#book"><strong>봄 1~1234권 [${title}]</strong></a></div>`],
            ['https://chating.wiki/게시판/남성향/자게', `<a class="cw-board-item" href="#book"><span class="cell cw-board-item__title"><strong>${title}</strong></span></a>`]
        ]) {
            const { find } = await open(url, css + row);
            const strong = find('.cell strong');
            assert(!find('.book-badge, .bm-quick-actions'), '미등록 제목에 배지나 퀵 버튼이 추가되었습니다.');
            assert(strong.scrollWidth <= strong.clientWidth + 1 && strong.clientHeight > 40
                && find('.cell').clientHeight >= strong.scrollHeight - 1,
                `${url} 제목 높이 ${strong.clientHeight}px, 필요한 높이 ${strong.scrollHeight}px, 표시 영역 ${find('.cell').clientHeight}px`);
        }
    });

    await check('등록한 사이트에서는 목록과 상세 제목만 펼치고 설정과 매칭을 끄면 원래 스타일을 복원한다', async (open, settings, local) => {
        settings.matchingEnabled = true;
        settings.allowedSites = [{ url: 'library.test', selector: '.post', detailSelector: 'h1', excludeSelector: '.promo' }];
        const title = '등록한 사이트의 긴 게시물 제목과 부제목 1~432권';
        const style = 'display:block; width:124px; height:20px; line-height:20px; white-space:nowrap; text-overflow:ellipsis; overflow:hidden;';
        const { find } = await open('https://library.test/list', `<main>
            <a class="post" style="${style}">${title}</a><h1 style="${style}">${title}</h1>
            <a class="post" id="nested"><span aria-hidden="true" style="display:block; height:12px; overflow:hidden;">*</span><span class="title" style="${style}">${title}</span></a>
            <a class="post promo" style="${style}">${title}</a><div class="author" style="${style}">${title}</div>
        </main>`);
        const expanded = node => node.clientHeight > 20 && node.scrollWidth <= node.clientWidth + 1;
        const restored = node => node.clientHeight === 20 && getComputedStyle(node).textOverflow === 'ellipsis';
        const checkTitles = verify => assert(verify(find('a')) && verify(find('h1')), '목록이나 상세 제목에 설정이 반영되지 않았습니다.');
        checkTitles(expanded);
        assert(expanded(find('#nested .title')) && find('#nested [aria-hidden]').clientHeight === 12, '제목 앞 아이콘의 크기가 바뀌거나 제목이 잘립니다.');
        assert(restored(find('.promo')) && restored(find('.author')), '제외 요소나 작성자 영역을 변경했습니다.');
        find('#nested').classList.remove('post');
        await local.set({ showFullTitles: false });
        await settle();
        checkTitles(restored);
        assert(restored(find('#nested .title')), '더 이상 매칭 대상이 아닌 요소에 제목 스타일이 남았습니다.');
        await local.set({ showFullTitles: undefined });
        await settle();
        checkTitles(expanded);
        await local.set({ matchingEnabled: false });
        await settle();
        checkTitles(restored);
    });

    await check('헬카이브 목록만 전환하고 대상 밖 표에는 보기 버튼을 추가하지 않는다', async open => {
        const html = '<section class="tbl_head01"><table><tbody><tr><td class="td_subject"><div class="bo_tit"><a href="#post">예시 도서</a></div></td></tr></tbody></table></section>';
        const page = await open('https://hellkaiv.net/bbs/board.php?bo_table=books', html);
        await page.choose('gallery');
        page.expect('gallery');
        await page.choose('list');
        page.expect('list');
        const plainTable = '<table><tbody><tr><td><a href="#info">안내</a></td></tr></tbody></table>';
        for (const url of ['https://lamu.club/bbs/board.php?bo_table=other', 'https://ridibooks.com/']) {
            const other = await open(url, plainTable);
            assert(!other.find(control) && display(other.find('tbody')) === 'table-row-group', `${url}의 일반 표가 변경되었습니다.`);
        }
    });

    await check('헬카이브 카드형 게시물은 표지 링크를 유지하고 목록 복귀 시 원래 배치를 복원한다', async open => {
        const html = `<ul id="gall_ul"><li>
            <div class="gall_img"><a href="#post"><img src="${image}"></a></div>
            <div class="bo_tit"><a href="#post">예시 도서</a></div>
        </li></ul>`;
        const page = await open('https://hellkaiv.net/bbs/board.php?bo_table=cards', html);
        const row = page.find('#gall_ul > li');
        const thumb = page.find('.gall_img img');
        const link = thumb.parentElement;
        for (const view of ['gallery', 'tile']) {
            await page.choose(view);
            page.expect(view, '#gall_ul');
            const cover = checkFrame(row);
            assert(display(row) === 'flex' && link.contains(cover) && cover.contains(thumb), '카드 표지나 링크가 유실되었습니다.');
            if (view === 'tile') assert(cover.getBoundingClientRect().right <= page.find('.bo_tit').getBoundingClientRect().left,
                '타일 표지가 제목 영역을 가립니다.');
        }
        await page.choose('list');
        page.expect('list', '#gall_ul');
        assert(thumb.parentElement === link && !page.find('.bm-gallery-frame'), '카드 원본이 복원되지 않았습니다.');
    });

    const userRule = {
        url: 'library.test', pattern: '/list?board=books*', selector: '.entry > .title',
        hideSelector: 'article.entry', thumbSelector: '.entry > img.cover',
        linkSelector: '.entry > a.read', excludeSelector: '.promo, .feed .title > .replies'
    };
    const userHref = 'https://m.library.test/list?board=books&page=1';
    const userBoard = `<section class="feed">
        <article class="entry"><img class="cover" src="${image}" width="50" height="50">
            <strong class="title">예시 도서<span class="replies">댓글 28개</span></strong>
            <a class="read" href="https://m.library.test/post/1" target="_blank">읽기</a></article>
        <article class="entry"><a class="title" href="https://m.library.test/post/2">새로 올라온 소설</a></article>
        <article class="entry promo"><strong class="title">예시 도서</strong></article>
    </section>`;

    await check('기존 도메인과 상세 제목 등록은 목록 링크 매칭을 유지한다', async (open, settings) => {
        settings.matchingEnabled = true;
        const html = '<nav><a href="#menu">예시 도서</a></nav><main><h1>예시 도서</h1><a href="#book">예시 도서</a></main>';
        for (const legacy of ['library.test', { url: 'library.test', detailSelector: 'main h1' }]) {
            settings.allowedSites = [legacy];
            const { find } = await open(userHref, html);
            assert(find('main a .book-badge') && !find('nav .book-badge'), '기존 링크 매칭이나 탐색 메뉴 제외가 깨졌습니다.');
            assert(!!find('h1 .bm-quick-actions') === !!legacy.detailSelector, '이전 상세 제목 등록 여부가 반영되지 않았습니다.');
            assert(!find(control), '게시물 규칙이 없는 사이트에 보기 버튼이 생겼습니다.');
        }
    });

    await check('사용자 사이트에서 게시물 선택자를 생략하면 목록 제목을 포함하는 기본 행만 전환한다', async (open, settings) => {
        settings.allowedSites = [{ url: 'library.test', selector: 'a.title' }];
        const title = '<a class="title" href="/post/1">예시 도서</a>';
        const html = `<table><tbody><tr><td>${title}</td></tr></tbody></table>`;
        const page = await open(userHref, html);
        page.expect('list');
        await page.choose('tile');
        page.expect('tile');
        checkFrame(page.find('tr'), true);
        (await open(userHref.replace('page=1', 'page=2'), html)).expect('tile');
        const detail = await open(userHref, `<main>${title}</main>`);
        assert(detail.find('#bm-quick-dock') && !detail.find(control) && !detail.find('[data-bm-gallery]'),
            '게시물 행이 없는 화면에 보기 전환이나 저장된 타일 배치가 적용되었습니다.');
    });

    await check('사용자 게시물 영역의 링크를 제목으로 인식하고 규칙을 지우면 원래 목록으로 복원한다', async (open, settings, local) => {
        settings.allowedSites = [{ url: 'library.test', hideSelector: '.entry' }];
        const html = '<main><article class="entry"><a href="https://m.library.test/post/1">예시 도서</a></article></main>';
        const page = await open(userHref, html);
        await page.choose('gallery');
        page.expect('gallery', 'main');
        assert(checkFrame(page.find('.entry'), true).href === page.find('.entry > a:not(.bm-gallery-frame)').href,
            '게시물 안의 링크가 표지에 연결되지 않았습니다.');
        await local.set({ allowedSites: ['library.test'] });
        await settle();
        assert(page.find('#bm-quick-dock') && !page.find(control) && !page.find('[data-bm-gallery], .bm-gallery-frame'),
            '게시물 규칙을 지운 뒤에도 보기 전환이나 표지가 남았습니다.');
    });

    const dcHost = 'gall.dcinside.com';
    const dcHref = 'https://gall.dcinside.com/board/lists/?id=books&page=1';
    const dcBoard = `<div class="list-item" id="shortcuts">
        <a href="#container">본문영역 바로가기</a><a href="#bottom_list">페이지 하단 게시물 리스트로 바로가기</a>
    </div>
    <main id="container"><table class="gall_list"><tbody>
        <tr><td class="gall_tit"><a href="/board/view/?id=books&amp;no=31">예시 도서</a></td></tr>
        <tr><td class="gall_tit"><a href="/board/view/?id=books&amp;no=32">1984</a></td></tr>
    </tbody></table>
    <div id="bottom_list">
        <div class="bottom_paging_box list-item"><a href="?id=books&amp;page=11">11</a>
            <a href="?id=books&amp;page=12">12</a><a href="?id=books&amp;page=21"><span>다음</span></a></div>
        <ul class="pagination"><li><a href="?page=3">세 번째 페이지</a></li></ul>
        <div class="list-item" aria-label="페이지 이동"><a href="?page=4">다른 페이지</a></div>
    </div></main>`;

    await check('도메인 등록과 모든 링크 규칙에서 페이지 이동과 건너뛰기 링크를 매칭하거나 숨기지 않는다', async (open, settings) => {
        Object.assign(settings, { matchingEnabled: true, showListQuickBtn: true, hideNew: true });
        for (const rule of [dcHost, { url: dcHost, selector: 'a' }]) {
            settings.allowedSites = [rule];
            const { find, frame } = await open(dcHref, dcBoard);
            assert(find('.gall_tit .book-badge') && find('.gall_tit .bm-quick-actions'), '실제 게시물 제목을 처리하지 않았습니다.');
            const numeric = find('tr:nth-child(2) .gall_tit > a');
            assert(numeric._bmData?.originalText === '1984' && display(numeric.closest('tr')) === 'none',
                '숫자 제목을 페이지 번호로 처리했거나 신작 숨김을 적용하지 않았습니다.');
            const links = frame.contentDocument.querySelectorAll('#shortcuts a, #bottom_list a');
            assert(links.length === 7, '페이지 이동 링크가 삭제되거나 추가되었습니다.');
            for (const link of links) {
                assert(!link._bmData && !link.hasAttribute('data-bm-matching-managed')
                    && !link.querySelector('.book-badge, .bm-quick-actions') && link.getClientRects().length,
                    `${link.textContent} 링크가 매칭되거나 숨겨졌습니다.`);
            }
        }
    });

    await check('페이지 번호를 제외 영역으로 선택하면 페이징 상자만 표시하고 저장한다', async (open, settings) => {
        Object.assign(settings, { matchingEnabled: true, allowedSites: [{ url: dcHost, selector: 'a' }] });
        const page = await open(dcHref, dcBoard);
        const box = page.find('.bottom_paging_box');
        page.send({ action: 'BM_SITE_PICK', field: 'excludeSelector' });
        box.querySelector('a').click();
        await settle();
        const marks = page.picker.querySelectorAll('.highlight');
        assert(marks.length === 1 && marks[0].classList.contains('excluded'), '제외 미리보기에 제목이나 다른 영역이 함께 표시됩니다.');
        const marked = marks[0].getBoundingClientRect();
        const expected = box.getBoundingClientRect();
        assert(['top', 'left', 'width', 'height'].every(key => Math.abs(marked[key] - expected[key]) < 1),
            '제외 표시가 페이징 상자와 일치하지 않습니다.');
        page.picker.querySelector('[data-action="save"]').click();
        await settle();
        const rule = settings.allowedSites[0];
        assert(rule.selector === 'a' && rule.excludeSelector, '제외 영역을 저장하면서 기존 목록 선택자가 바뀌었습니다.');
        const excluded = page.frame.contentDocument.querySelectorAll(rule.excludeSelector);
        assert(excluded.length === 1 && excluded[0] === box && page.find('.gall_tit .book-badge'),
            '저장한 제외 규칙이 페이징 상자 외에 게시물 제목도 제외합니다.');
    });

    await check('기존 공지 제외에 페이징을 추가하고 다시 열어 공지만 삭제하면 공지 매칭이 복원된다', async (open, settings) => {
        const rule = { url: dcHost, selector: '.gall_tit > a', hideSelector: 'tr', excludeSelector: '.notice' };
        Object.assign(settings, { matchingEnabled: true, allowedSites: [rule] });
        const noticeRow = '<tr class="notice"><td class="gall_tit"><a href="?no=30">예시 도서</a></td></tr>';
        const page = await open(dcHref, dcBoard.replace('<tbody>', '<tbody>' + noticeRow));
        const { find, send } = page;
        const action = name => page.picker.querySelector('[data-action="' + name + '"]');
        const exclusions = () => page.frame.contentDocument.querySelectorAll(settings.allowedSites[0].excludeSelector);
        const notice = find('.notice');
        const box = find('.bottom_paging_box');
        assert(!notice.querySelector('.book-badge') && find('tr:not(.notice) .book-badge'), '기존 공지 제외가 적용되지 않았습니다.');

        send({ action: 'BM_SITE_PICK', field: 'excludeSelector' });
        box.querySelector('a').click();
        assert(settings.allowedSites[0].excludeSelector === '.notice', '미리보기만으로 기존 규칙이 바뀌었습니다.');
        action('save').click();
        await settle();
        const added = exclusions();
        assert(added.length === 2 && added[0] === notice && added[1] === box && !notice.querySelector('.book-badge'),
            '페이징을 추가하면서 기존 공지 제외가 사라졌습니다.');

        send({ action: 'BM_SITE_PICK', field: 'excludeSelector' });
        action('manage-exclusions').click();
        assert(page.picker.querySelectorAll('[data-action="remove-exclusion"]').length === 2, '저장한 두 영역을 개별 삭제할 수 없습니다.');
        action('remove-exclusion').click();
        assert(exclusions().length === 2 && !notice.querySelector('.book-badge'), '저장하기 전에 삭제가 적용되었습니다.');
        action('save').click();
        await settle();
        const remaining = exclusions();
        assert(remaining.length === 1 && remaining[0] === box, '공지 삭제가 페이징 제외 규칙까지 변경했습니다.');
        assert(notice.querySelector('.book-badge') && find('tr:not(.notice) .book-badge') && !box.querySelector('.book-badge'),
            '제외를 해제한 공지와 원래 게시물이 함께 매칭되지 않습니다.');
    });

    await check('기존 목록 제목에 다른 구조의 제목을 추가하고 하나만 삭제하면 매칭과 갤러리에 반영된다', async (open, settings) => {
        const rule = { ...userRule, selector: '.entry > strong.title', detailSelector: 'main h1' };
        Object.assign(settings, { matchingEnabled: true, allowedSites: [rule] });
        const page = await open(userHref, userBoard.replace('새로 올라온 소설', '예시 도서'));
        const { find, send } = page;
        const action = name => page.picker.querySelector('[data-action="' + name + '"]');
        const [first, second, promo] = find('.feed').children;
        const original = first.querySelector('strong.title');
        const added = second.querySelector('a.title');
        function checkOtherFields() {
            assert(settings.allowedSites.length === 1, '동일 주소의 규칙이 중복 등록되었습니다.');
            for (const [key, value] of Object.entries(rule)) {
                if (key !== 'selector') assert(settings.allowedSites[0][key] === value, key + ' 설정이 변경되었습니다.');
            }
            assert(!promo.querySelector('.book-badge, .bm-gallery-frame'), '기존 제외 영역에 매칭이 적용되었습니다.');
        }
        assert(original.querySelector('.book-badge') && !added.querySelector('.book-badge'), '기존 제목만 매칭되어야 합니다.');
        send({ action: 'BM_SITE_PICK', field: 'selector' });
        added.click();
        assert(page.picker.querySelector('.stats')?.textContent.includes('2소장 매칭'), page.picker.textContent);
        assert(settings.allowedSites[0].selector === rule.selector && !added.querySelector('.book-badge'), '추가를 저장하기 전에 반영했습니다.');
        action('save').click();
        await settle();
        const combined = settings.allowedSites[0].selector;
        assert(original.matches(combined) && added.matches(combined), '새 제목을 추가하면서 기존 제목을 덮어썼습니다.');
        assert(original.querySelector('.book-badge') && added.querySelector('.book-badge'), '저장한 두 목록 제목이 즉시 매칭되지 않았습니다.');
        await page.choose('gallery');
        page.expect('gallery', '.feed');
        assert(checkFrame(first).href === first.querySelector('a.read').href && checkFrame(second, true).href === added.href,
            '기존 게시물 링크나 새 제목의 링크가 갤러리에 반영되지 않았습니다.');
        checkOtherFields();
        await page.choose('list');

        send({ action: 'BM_SITE_PICK', field: 'selector' });
        action('manage-titles').click();
        assert(page.picker.querySelectorAll('[data-action="remove-title"]').length === 2, '저장한 제목을 개별 삭제할 수 없습니다.');
        action('remove-title').click();
        assert(settings.allowedSites[0].selector === combined && original.querySelector('.book-badge'), '제목 삭제를 저장하기 전에 반영했습니다.');
        action('save').click();
        await settle();
        const remaining = settings.allowedSites[0].selector;
        assert(!original.matches(remaining) && added.matches(remaining), '다른 제목까지 삭제되었습니다.');
        assert(!original.querySelector('.book-badge') && added.querySelector('.book-badge'), '삭제한 제목의 매칭만 해제되지 않았습니다.');
        checkOtherFields();
    });

    const metadataRow = number => `<tr><td class="subject"><a href="#book${number}">예시 도서</a></td>
        <td class="writer"><a href="#author${number}">작성자 ${number}</a></td><td class="views">${number * 10}</td></tr>`;
    const metadataBoard = id => `<table id="${id}"><thead><tr><th>제목</th><th>작성자</th><th>조회수</th></tr></thead>
        <tbody>${metadataRow(1)}${metadataRow(2)}</tbody></table>`;

    await check('목록에만 작성자와 조회수를 표시하고 갤러리·타일의 숨김을 개별 변경한다', async (open, settings, local) => {
        const rule = { url: 'library.test', selector: '.subject a', hideSelector: 'tbody tr', hiddenSelector: '.writer, .views' };
        Object.assign(settings, { matchingEnabled: true, allowedSites: [rule] });
        const html = metadataBoard('books');
        const page = await open(userHref, html);
        const manage = () => {
            page.send({ action: 'BM_SITE_PICK', field: 'hiddenSelector' });
            action('manage-hidden').click();
        };
        const action = name => page.picker.querySelector('[data-action="' + name + '"]');
        const inputs = view => [...page.picker.querySelectorAll('input[data-view="' + view + '"]')];
        function checkMode(board, mode, writerHidden, viewsHidden) {
            board.expect(mode);
            const body = board.find('tbody');
            const rows = mode === 'list' ? [board.find('thead tr'), ...body.rows] : [...body.rows];
            assert(rows.every(row => (display(row.cells[1]) === 'none') === writerHidden
                && (display(row.cells[2]) === 'none') === viewsHidden && display(row.cells[0]) !== 'none'),
                `${mode}에서 열 숨김이 다릅니다. 작성자 ${writerHidden}, 조회수 ${viewsHidden}`);
            assert(board.find('.subject .book-badge'), '보기별 숨김을 바꾼 뒤 제목 매칭이 사라졌습니다.');
        }

        checkMode(page, 'list', true, true);
        manage();
        for (const mode of ['list', 'gallery', 'tile']) {
            assert(inputs(mode).length === 2 && inputs(mode).every(box => box.checked), '이전 숨김 항목은 모든 보기에서 체크되어야 합니다.');
        }
        inputs('list')[0].click();
        inputs('list')[1].click();
        action('preview-hidden').click();
        checkMode(page, 'list', false, false);
        action('preview-gallery').click();
        checkMode(page, 'gallery', true, true);
        inputs('gallery')[1].click();
        checkMode(page, 'gallery', true, false);
        inputs('gallery')[1].click();
        action('preview-tile').click();
        checkMode(page, 'tile', true, true);
        assert(!settings.allowedSites[0].hiddenModes, '저장 전에 이전 숨김 규칙을 변경했습니다.');
        action('save').click();
        await settle();
        const saved = settings.allowedSites[0];
        for (const css of ['.writer', '.views']) {
            assert(saved.hiddenModes[css].join() === 'gallery,tile', css + '의 보기 선택이 저장되지 않았습니다.');
        }
        checkMode(page, 'list', false, false);
        await page.choose('gallery');
        checkMode(page, 'gallery', true, true);
        page.find('tbody').insertAdjacentHTML('beforeend', metadataRow(3));
        await settle();
        checkMode(page, 'gallery', true, true);
        await page.choose('tile');
        checkMode(page, 'tile', true, true);
        manage();
        assert(inputs('list').every(box => !box.checked), '편집기를 다시 열었을 때 저장한 선택이 사라졌습니다.');
        inputs('tile')[0].click();
        action('preview-hidden').click();
        checkMode(page, 'tile', false, true);
        action('preview-list').click();
        checkMode(page, 'list', false, false);
        action('cancel').click();
        await settle();
        checkMode(page, 'tile', true, true);
        page.send({ action: 'BM_SITE_TEST', rule: { ...saved, hiddenModes: { '.writer': [], '.views': ['gallery'] } } });
        checkMode(page, 'tile', false, false);
        action('preview-gallery').click();
        checkMode(page, 'gallery', false, true);
        action('cancel').click();
        await settle();
        checkMode(page, 'tile', true, true);
        const reloaded = await open(userHref, html);
        checkMode(reloaded, 'tile', true, true);
        await local.set({ allowedSites: [{ ...saved, hiddenModes: { '.writer': ['gallery'], '.views': ['tile'] } }] });
        await settle();
        checkMode(page, 'tile', false, true);
        await reloaded.choose('gallery');
        checkMode(page, 'gallery', true, false);
        await page.choose('tile');
        checkMode(reloaded, 'tile', false, true);
        await reloaded.choose('list');
        checkMode(page, 'list', false, false);
    });

    await check('라무 전용 테마에서 목록 숨김을 해제한 열과 머리글만 다시 표시한다', async (open, settings, local) => {
        const rule = {
            url: 'lamu.club', hiddenSelector: '.writer, .views',
            hiddenModes: { '.writer': ['gallery', 'tile'], '.views': ['gallery', 'tile'] }
        };
        settings.useCustomTheme = true;
        const html = table.replace('<th>제목</th>', '<th>번호</th><th>분류</th><th>제목</th><th>작성자</th><th>날짜</th><th>조회수</th><th>추천</th>')
            .replaceAll('</td></tr>', '</td><td class="writer">작가</td><td>오늘</td><td class="views">10</td><td>1</td></tr>');
        const page = await open('https://lamu.club/bbs/board.php?bo_table=D2003', html);
        const { find, send } = page;
        function checkList(visible) {
            page.expect('list');
            for (const row of find('table').rows) {
                assert((display(row.cells[3]) !== 'none') === visible && (display(row.cells[5]) !== 'none') === visible,
                    '테마의 작성자와 조회수 표시가 목록 체크와 다릅니다.');
                assert(display(row.cells[0]) === 'none' && display(row.cells[6]) === 'none', '설정하지 않은 열의 테마가 해제되었습니다.');
            }
        }
        checkList(false);
        send({ action: 'BM_SITE_TEST', rule });
        checkList(true);
        page.picker.querySelector('[data-action="cancel"]').click();
        checkList(false);
        await local.set({ allowedSites: [rule] });
        checkList(true);
        for (const view of ['gallery', 'tile']) {
            await page.choose(view);
            assert(display(find('.writer')) === 'none' && display(find('.views')) === 'none', view + '에서 열을 숨기지 않았습니다.');
        }
        await page.choose('list');
        checkList(true);
        await local.set({ allowedSites: [] });
        checkList(false);
    });

    await check('기본 사이트의 자동 갤러리와 퀵 메뉴를 숨긴 상태에서도 실제 보기의 숨김 설정을 적용한다', async (open, settings, local) => {
        const rule = {
            url: 'lamu.club', hiddenSelector: '.writer, .views',
            hiddenModes: { '.writer': ['gallery'], '.views': [] }
        };
        Object.assign(settings, { allowedSites: [rule], useCustomTheme: true, hideQuickMenu: true });
        const html = table.replace('<td>만화</td>', '<td><span class="writer">작성자</span><span class="views">10</span></td>');
        const page = await open('https://lamu.club/bbs/board.php?bo_table=D1007', html);
        const { find } = page;
        assert(!find(control) && display(find('tbody')) === 'grid' && display(find('.writer')) === 'none'
            && display(find('.views')) !== 'none', '메뉴가 없는 자동 갤러리에서 숨김 또는 전체 해제가 적용되지 않았습니다.');
        await local.set({ hideQuickMenu: false });
        await settle();
        await page.choose('tile');
        assert(display(find('.writer')) !== 'none', '타일 전환 후에도 자동 갤러리의 숨김이 남았습니다.');
        await local.set({ allowedSites: [{ ...rule, hiddenModes: { '.writer': [], '.views': ['list'] } }] });
        await settle();
        await page.choose('list');
        assert(display(find('.writer')) !== 'none' && display(find('.views')) === 'none', '목록에서만 숨기는 규칙이 적용되지 않았습니다.');
        await page.choose('gallery');
        assert(display(find('.writer')) !== 'none' && display(find('.views')) !== 'none', '목록의 숨김이 갤러리까지 적용되었습니다.');
    });

    await check('작성자와 조회수 열을 개별 숨김 처리하고 편집 취소와 삭제 시 원래 열을 복원한다', async (open, settings, local) => {
        const rule = { url: 'library.test', selector: '#books .subject a', hideSelector: '#books tbody tr', excludeSelector: '.ad' };
        Object.assign(settings, { matchingEnabled: true, allowedSites: [rule] });
        const page = await open(userHref, metadataBoard('books') + metadataBoard('other'));
        const { find, send } = page;
        const pick = () => send({ action: 'BM_SITE_PICK', field: 'hiddenSelector' });
        const action = name => page.picker.querySelector('[data-action="' + name + '"]');
        const writer = find('#books .writer a');
        const body = find('#books tbody');
        function checkColumns(writerHidden, viewsHidden) {
            const cells = [find('#books thead tr'), ...body.rows].map(tr => tr.cells);
            assert(cells.every(row => row.length === 3 && display(row[0]) !== 'none'
                && (display(row[1]) === 'none') === writerHidden && (display(row[2]) === 'none') === viewsHidden),
                `목록과 머리글의 열 숨김이 다릅니다. 작성자 ${writerHidden}, 조회수 ${viewsHidden}`);
            assert([...find('#other').querySelectorAll('th, td')].every(cell => display(cell) !== 'none'), '다른 표까지 가려졌습니다.');
        }
        checkColumns(false, false);
        pick();
        writer.click();
        action('add-hidden').click();
        find('#books .views').click();
        assert(page.picker.querySelectorAll('[data-action="remove-hidden"]').length === 2, '두 열이 각각 한 항목으로 등록되지 않았습니다.');
        const labels = [...page.picker.querySelectorAll('.column-name')].map(node => node.textContent);
        assert(labels.join() === '작성자 열,조회수 열' && page.picker.querySelectorAll('.highlight.conceal[data-number]').length === 2,
            '각 열의 이름과 위치 번호가 일치하지 않습니다.');
        assert(!settings.allowedSites[0].hiddenSelector, '저장 전 숨김 설정이 바뀌었습니다.');
        action('preview-hidden').click();
        checkColumns(true, true);
        action('preview-hidden').click();
        checkColumns(false, false);
        action('save').click();
        await settle();
        checkColumns(true, true);
        const saved = settings.allowedSites[0];
        assert(saved.hiddenSelector && Object.keys(rule).every(key => saved[key] === rule[key]), '요소 숨기기가 제목·게시물·제외 영역 설정을 바꿨습니다.');
        assert(find('#books .subject .book-badge'), '일부 열을 가리면서 제목 매칭이 중지되었습니다.');
        await page.choose('gallery');
        page.expect('gallery', '#books tbody');
        assert(display(find('#books .writer')) === 'none' && display(find('#books .views')) === 'none'
            && find('#books .book-badge'), '갤러리에서 숨김 또는 매칭이 해제되었습니다.');
        await page.choose('tile');
        assert(display(find('#books .writer')) === 'none' && display(find('#books .views')) === 'none', '타일에서 숨김이 해제되었습니다.');
        await page.choose('list');
        await local.set({ matchingEnabled: false });
        body.insertAdjacentHTML('beforeend', metadataRow(3));
        await settle();
        checkColumns(true, true);
        assert(!find('#books .book-badge'), '매칭을 꺼도 배지가 남았습니다.');
        pick();
        await settle();
        checkColumns(false, false);
        action('manage-hidden').click();
        action('remove-hidden').click();
        action('cancel').click();
        await settle();
        checkColumns(true, true);
        assert(settings.allowedSites[0].hiddenSelector === saved.hiddenSelector, '취소한 변경이 저장되었습니다.');
        pick();
        action('manage-hidden').click();
        action('remove-hidden').click();
        action('save').click();
        await settle();
        checkColumns(false, true);
        assert(find('#books .writer a') === writer && writer.getAttribute('href') === '#author1', '복원한 작성자 링크가 교체되었습니다.');
        await local.set({ allowedSites: [] });
        await settle();
        checkColumns(false, false);
    });

    await check('목록이 아닌 상세 글에서도 우클릭으로 작성자만 가리고 주소 규칙 해제 시 원래 표시를 복원한다', async (open, settings, local) => {
        const rule = { url: 'library.test', pattern: '/list*', detailSelector: 'h1', selector: '.subjects a' };
        Object.assign(settings, { matchingEnabled: true, allowedSites: [rule] });
        const page = await open(userHref, '<article class="post"><h1>예시 도서</h1><div class="meta"><span class="writer" style="display:inline-flex">작성자</span><span class="views">조회 53</span></div></article>');
        const { find, send } = page;
        const writer = find('.writer');
        writer.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
        send({ action: 'BM_SITE_PICK', field: 'hiddenSelector', fromContextMenu: true });
        assert(page.picker.querySelector('.highlight.conceal'), '우클릭한 작성자 표시를 찾지 못했습니다.');
        page.picker.querySelector('[data-action="save"]').click();
        await settle();
        const saved = settings.allowedSites[0];
        assert(display(writer) === 'none' && writer.style.display === 'inline-flex' && display(find('.views')) !== 'none', '다른 항목 또는 원본 스타일을 변경했습니다.');
        await local.set({ allowedSites: [{ ...saved, enabled: false }] });
        assert(display(writer) === 'inline-flex', '규칙을 중지한 뒤에도 숨김이 남았습니다.');
        await local.set({ allowedSites: [saved] });
        assert(display(writer) === 'none', '규칙을 켠 뒤에 숨김이 다시 적용되지 않았습니다.');
        await local.set({ allowedSites: [{ ...saved, pattern: '/other/*' }] });
        assert(display(writer) === 'inline-flex', '주소 규칙과 일치하지 않아도 숨김이 남았습니다.');
    });

    await check('티카페의 작성자와 조회수는 원래 열과 요약에 같이 적용하고 추천 수는 유지한다', async (open, settings, local) => {
        Object.assign(settings, { useCustomTheme: true });
        const html = table.replace('</td></tr>', '</td><td>글쓴이</td><td>오늘</td><td>10</td><td>1</td></tr>');
        const page = await open('https://tcafe21.com/bbs/board.php?bo_table=D2002', html);
        const { find, send } = page;
        const column = index => find('tbody td:nth-child(' + index + ')');
        const summary = index => find('[data-bm-summary-column="' + index + '"]');
        assert(display(column(4)) === 'none' && display(summary(4)) !== 'none', '원래 테마가 적용되지 않았습니다.');
        send({ action: 'BM_SITE_PICK', field: 'hiddenSelector' });
        assert(display(column(4)) !== 'none', '테마에서 가린 열을 편집할 수 없습니다.');
        summary(4).click();
        page.picker.querySelector('[data-action="add-hidden"]').click();
        column(6).click();
        page.picker.querySelector('[data-action="save"]').click();
        await settle();
        assert(display(summary(4)) === 'none' && display(summary(6)) === 'none' && display(summary(7)) !== 'none', '요약에 숨긴 값이 남았거나 다른 값도 가렸습니다.');
        await page.choose('gallery');
        assert(display(column(4)) === 'none' && display(column(6)) === 'none' && display(column(7)) !== 'none', '갤러리의 원본 열을 가리지 못했습니다.');
        await local.set({ allowedSites: [] });
        assert(display(column(4)) !== 'none' && display(column(6)) !== 'none', '원래 열을 복원하지 못했습니다.');
    });

    await check('내장 사이트에서도 요소 숨기기만 변경하고 삭제해도 전용 목록 매칭이 유지된다', async (open, settings, local) => {
        Object.assign(settings, { matchingEnabled: true });
        const page = await open('https://tcafe21.com/bbs/board.php?bo_table=D2002',
            table.replace('<td>만화</td>', '<td><span class="writer">작성자</span><span class="views">15</span></td>'));
        const { find, send } = page;
        send({ action: 'BM_SITE_PICK', field: 'hiddenSelector' });
        find('.writer').click();
        page.picker.querySelector('[data-action="save"]').click();
        await settle();
        assert(settings.allowedSites[0].hiddenSelector && !find('.writer').getClientRects().length
            && find('.ellipsis .book-badge'), '기본 사이트의 전용 목록이 바뀌었거나 작성자가 가려지지 않았습니다.');
        await local.set({ allowedSites: [{ url: 'tcafe21.com', hiddenSelector: '.views' }] });
        await settle();
        assert(find('.writer').getClientRects().length && !find('.views').getClientRects().length
            && find('.ellipsis .book-badge'), '숨김 대상만 변경한 뒤 이전 설정을 복원하지 않았습니다.');
        await local.set({ allowedSites: [] });
        await settle();
        assert(find('.views').getClientRects().length && find('.ellipsis .book-badge'), '내장 사이트 초기화 후 화면이 복원되지 않았습니다.');
    });

    await check('사용자 게시판의 일반 제목, 제외 영역, 썸네일과 별도 링크를 갤러리와 타일에 반영한다', async (open, settings) => {
        Object.assign(settings, { matchingEnabled: true, allowedSites: [userRule], showListQuickBtn: true });
        const page = await open(userHref, userBoard);
        const feed = page.find('.feed');
        const [first, second, promo] = feed.children;
        const thumb = first.querySelector('img.cover');
        const link = first.querySelector('a.read');
        page.expect('list', '.feed');
        assert(first.querySelector('strong .book-badge') && first.querySelector('strong .bm-quick-actions'), '링크가 아닌 제목을 매칭하지 못했습니다.');
        assert(first.querySelector('strong')._bmData.originalText === '예시 도서' && first.querySelector('.replies').textContent === '댓글 28개',
            '제목에서 제외한 댓글 수가 매칭에 섞였거나 화면에서 삭제되었습니다.');
        assert(!link.querySelector('.book-badge, .bm-quick-actions'), '별도 읽기 링크를 제목으로 처리했습니다.');
        await page.choose('gallery');
        page.expect('gallery', '.feed');
        const cover = checkFrame(first);
        assert(cover.querySelector('img')?.src === image && !thumb.getClientRects().length, '원래 썸네일이 중복 표시되거나 표지에서 누락되었습니다.');
        assert(cover.href === link.href && cover.target === '_blank', '표지의 상세 주소나 새 탭 속성이 다릅니다.');
        assert(checkFrame(second, true).href === second.querySelector('.title').href, '이미지가 없는 글의 제목 링크가 누락되었습니다.');
        assert(!promo.querySelector('.book-badge, .bm-quick-actions, .bm-gallery-frame'), '제외 영역에 확장 기능이 표시됩니다.');
        assert(first.offsetLeft < second.offsetLeft && first.offsetTop === second.offsetTop, '사용자 게시물이 나란히 표시되지 않습니다.');
        await page.choose('tile');
        page.expect('tile', '.feed');
        assert(checkFrame(first).getBoundingClientRect().right < first.querySelector('.title').getBoundingClientRect().left,
            '타일에서 제목이 왼쪽 표지와 겹칩니다.');
        link.href = 'https://m.library.test/post/31';
        await settle();
        assert(checkFrame(first).href === link.href, '페이지에서 교체한 링크가 표지에 반영되지 않았습니다.');
        page.send({ action: 'BM_SITE_TEST', rule: userRule });
        assert(!feed.querySelector('.bm-gallery-frame'), '재선택 중 원본 이미지가 보이지 않습니다.');
        page.picker.querySelector('[data-action="cancel"]').click();
        page.expect('tile', '.feed');
        feed.insertAdjacentHTML('beforeend', '<article class="entry"><strong class="title">예시 도서</strong></article>');
        await settle();
        assert(feed.lastElementChild.querySelector('.book-badge'), '나중에 추가된 게시물의 제목을 매칭하지 않았습니다.');
        checkFrame(feed.lastElementChild, true);
        await page.choose('list');
        page.expect('list', '.feed');
        assert(!feed.querySelector('.bm-gallery-frame') && first.firstElementChild === thumb && thumb.width === 50
            && first.querySelector('.read') === link, '목록 전환 후 원래 이미지와 링크가 복원되지 않았습니다.');
    });

    await check('여러 탭에서 경로가 맞는 규칙만 즉시 적용하고 비활성화와 삭제 시 복원한다', async (open, settings, local) => {
        Object.assign(settings, { matchingEnabled: true, hideNew: true });
        const first = await open(userHref, userBoard);
        const second = await open(userHref.replace('page=1', 'page=2'), userBoard);
        const other = await open(userHref.replace('board=books', 'board=notice'), userBoard);
        async function update(allowedSites) {
            await local.set({ allowedSites });
            await settle();
            assert(!other.find('#bm-quick-dock, .book-badge, .bm-gallery-frame'), '다른 게시판에 규칙이 적용되었습니다.');
        }
        function expectRestored(page) {
            assert(!page.find('#bm-quick-dock, .book-badge, .bm-gallery-frame, [data-bm-gallery], [data-bm-source]'),
                '비활성화된 사이트에 표시 요소가 남았습니다.');
            assert(display(page.find('.entry:nth-child(2)')) !== 'none' && page.find('.cover').width === 50, '숨겨진 게시물이나 표지가 복원되지 않았습니다.');
        }
        expectRestored(first);
        await update([userRule]);
        await first.choose('gallery');
        second.expect('gallery', '.feed');
        assert(second.find('.book-badge') && display(second.find('.entry:nth-child(2)')) === 'none', '다른 탭에 매칭과 숨김이 적용되지 않았습니다.');
        await update([{ ...userRule, enabled: false }]);
        expectRestored(first);
        expectRestored(second);
        await update([userRule]);
        first.expect('gallery', '.feed');
        await update([{ ...userRule, selector: '.changed-structure' }]);
        assert(first.find('.bm-check-site-rule') && !first.find('.book-badge'), '더 이상 맞지 않는 규칙을 안내하지 않습니다.');
        await update([userRule]);
        assert(!first.find('.bm-check-site-rule') && first.find('.book-badge'), '제목을 찾은 뒤에도 재선택 안내가 남았습니다.');
        await update([]);
        expectRestored(first);
        expectRestored(second);
    });

    await check('내장 사이트는 전용 목록과 표지를 유지하며 사용자 상세 제목과 사용 여부만 반영한다', async (open, settings, local) => {
        const rule = { url: 'lamu.club', selector: '.unrelated', hideSelector: 'article', detailSelector: 'h2' };
        Object.assign(settings, { matchingEnabled: true, allowedSites: [rule] });
        const page = await open('https://www.lamu.club/bbs/board.php?bo_table=D2002',
            '<div class="view-wrap"><h1>예시 도서</h1><h2>예시 도서</h2></div><a class="unrelated">예시 도서</a>' + table);
        assert(page.find('.ellipsis .book-badge') && !page.find('.unrelated .book-badge'), '사용자 목록 선택자가 내장 목록을 덮어썼습니다.');
        assert(page.find('h2 .book-badge') && !page.find('h1 .book-badge'), '사용자 상세 제목을 우선하지 않았습니다.');
        await page.choose('gallery');
        assert(checkFrame(page.find('tbody tr')).contains(page.find('.board-thumbnail img')), '전용 표지 처리가 유지되지 않았습니다.');
        await local.set({ allowedSites: [{ ...rule, enabled: false }] });
        await settle();
        assert(!page.find('#bm-quick-dock, .book-badge, .bm-gallery-frame'), '내장 사이트를 끌 수 없습니다.');
        await local.set({ allowedSites: [] });
        await settle();
        page.expect('gallery');
        assert(page.find('h1 .book-badge') && !page.find('h2 .book-badge'), '초기화 후 내장 상세 제목이 복원되지 않았습니다.');
    });

    await check('미등록 사이트에서 실제 제목 선택과 소장 미리보기, 저장, 상세 재지정이 연결된다', async (open, settings) => {
        settings.matchingEnabled = true;
        const page = await open(userHref, '<h1>예시 도서</h1>' + table);
        const { find, send } = page;
        const action = name => page.picker.querySelector('[data-action="' + name + '"]');
        send({ action: 'BM_SITE_PICK', field: 'selector' });
        find('.ellipsis').click();
        const stats = page.picker.querySelector('.stats');
        assert(stats && stats.textContent.includes('1소장 매칭'), page.picker.textContent);
        assert(!settings.allowedSites && !find('.book-badge'), '확인 전에 사이트가 등록되었습니다.');
        action('save').click();
        await settle();
        const rule = settings.allowedSites[0];
        assert(rule.url === 'm.library.test' && rule.selector && rule.hideSelector && find('.ellipsis .book-badge'),
            '목록 설정이 새로고침 없이 적용되지 않았습니다.');
        find('h1').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
        send({ action: 'BM_SITE_PICK', field: 'detailSelector', fromContextMenu: true });
        action('save').click();
        await settle();
        assert(find('h1 .book-badge') && settings.allowedSites[0].selector === rule.selector, '상세 재등록이 목록 규칙을 훼손했습니다.');
        send({ action: 'BM_SITE_TEST', rule: settings.allowedSites[0] });
        assert(!action('save') && page.picker.querySelector('.stats'), '읽기 전용 규칙 확인에 실패했습니다.');
        action('cancel').click();
    });

    const boardToggle = '#bm-qh-board-matching';
    await check('기본 게시판 매칭만 끄면 새 탭과 상세 글까지 반영하고 보기와 다른 게시판은 유지한다', async (open, settings) => {
        const base = 'https://lamu.club/bbs/board.php?bo_table=D2002';
        Object.assign(settings, { matchingEnabled: true, hideNew: true, showListQuickBtn: true });
        const page = await open(base);
        const detail = await open(base + '&wr_id=123', '<div class="view-wrap"><h1>예시 도서</h1></div>');
        const other = await open(base.replace('D2002', 'D2003'));
        const otherSite = await open(base.replace('lamu.club', 'tcafe21.com'));
        await page.choose('gallery');
        page.find('#bm-qh-toggle-btn').click();
        page.find('#bm-qh-matching-menu-btn').click();
        const menu = page.find('#bm-qh-matching-menu');
        assert(menu.matches(':popover-open') && display(menu) !== 'none', '접힌 상태에서 매칭 설정이 열리지 않습니다.');
        assert(page.find(boardToggle).checked && page.find('.bm-qh-board-scope').textContent.toLowerCase() === '?bo_table=d2002',
            '현재 게시판 범위를 안내하지 않습니다.');
        assert(detail.find('h1 .book-badge') && page.find('.bm-quick-actions'), '목록과 상세 초기 매칭이 없습니다.');
        page.find(boardToggle).click();
        await settle();
        const next = await open('https://www.lamu.club/bbs/board.php?page=3&bo_table=d2002&stx=검색어');
        for (const item of [page, detail, next]) {
            assert(!item.find(boardToggle).checked && item.find('#bm-qh-matching').checked, '게시판 설정과 전체 설정이 섞였습니다.');
            assert(!item.find('.book-badge, .bm-quick-actions, [data-bm-matching-managed]'), '목록 또는 상세 매칭이 남아 있습니다.');
        }
        assert(display(page.find('tbody tr:nth-child(2)')) !== 'none', '매칭으로 숨긴 게시물이 복원되지 않았습니다.');
        page.expect('gallery');
        assert(other.find('.book-badge') && otherSite.find('.book-badge'), '다른 게시판이나 도메인까지 꺼졌습니다.');
        page.find('#bm-qh-global-matching').click();
        await settle();
        assert(!other.find('.book-badge') && !page.find('.bm-qh-global-hint').hidden, '전체 매칭 끄기가 동작하지 않습니다.');
        other.find('#bm-qh-matching').click();
        await settle();
        assert(other.find('.book-badge') && !page.find('.book-badge'), '전체 매칭을 켤 때 제외 항목을 잃었습니다.');
        page.find(boardToggle).click();
        await settle();
        assert(detail.find('.book-badge') && page.find('.bm-quick-actions') && !settings.disabledMatchingBoards.length,
            '제외 해제 후 기존 매칭이 복원되지 않았습니다.');
    });

    await check('포괄적인 사용자 규칙에서 게시판 이동과 수동 주소 제외를 구분한다', async (open, settings, local) => {
        const rule = { ...userRule, pattern: '', hiddenSelector: '.promo' };
        Object.assign(settings, { allowedSites: [rule], matchingEnabled: true });
        const page = await open(userHref, userBoard);
        await page.choose('tile');
        page.find(boardToggle).click();
        await settle();
        page.expect('tile', '.feed');
        assert(!page.find('.book-badge') && display(page.find('.promo')) === 'none', '사용자 지정 요소 숨김이 사라졌습니다.');
        await page.navigate(userHref.replace('books', 'notice'));
        assert(page.find('.book-badge') && page.find(boardToggle).checked, '같은 규칙의 다른 게시판이 꺼졌습니다.');
        await page.navigate(userHref.replace('page=1', 'page=2'));
        assert(!page.find('.book-badge') && !page.find(boardToggle).checked, '뒤로 이동 시 매칭이 남았습니다.');
        await page.navigate('https://m.library.test/list?section=general');
        assert(page.find(boardToggle).disabled && page.find('.book-badge'), '불명확한 게시판을 임의로 적용했습니다.');
        await local.set({ disabledMatchingBoards: [{ domain: 'm.library.test', type: 'query', key: 'section', value: 'general' }] });
        await settle();
        assert(!page.find('.book-badge') && !page.find(boardToggle).disabled, '수동 주소를 퀵 메뉴에서 해제할 수 없습니다.');
        page.find(boardToggle).click();
        await settle();
        assert(page.find('.book-badge') && settings.allowedSites[0] === rule, '수동 제외 해제 후 사이트 설정이 바뀌었습니다.');
    });

    await check('여러 탭의 동시 저장과 실패 후 재시도에서 게시판 목록을 보존한다', async (open, settings, local, send) => {
        const action = 'SET_BOARD_MATCHING_DISABLED';
        const board = { domain: 'library.test', type: 'path', value: '/board/free' };
        const second = { ...board, value: '/board/books' };
        const requests = [board, second, board].map(item => send({ action, board: item, disabled: true }));
        const results = await Promise.all(requests);
        assert(results.every(result => result.ok) && settings.disabledMatchingBoards.length === 2, '동시 저장 결과가 누락되거나 중복되었습니다.');
        assert(!(await send({ action, board, disabled: 'no' })).ok, '잘못된 요청이 저장되었습니다.');
        assert((await send({ action, board, disabled: false })).ok && settings.disabledMatchingBoards[0].value === second.value,
            '실패 후 다른 게시판 설정을 잃었습니다.');
        Object.assign(settings, { matchingEnabled: true, allowedSites: [userRule] });
        const page = await open(userHref, userBoard);
        local.set = async () => { throw new Error('저장 실패'); };
        page.find(boardToggle).click();
        await settle();
        assert(page.find(boardToggle).checked && !page.find(boardToggle).disabled && page.find('.book-badge') &&
            page.find('#book-manager-info-toast-container'), '실패한 설정이 적용되거나 실패 안내가 없습니다.');
    });

    await check('퀵 메뉴를 숨긴 경우에도 제외 목록 변경과 초기화를 즉시 적용한다', async (open, settings, local) => {
        const board = { domain: 'library.test', type: 'path', value: '/board/free' };
        Object.assign(settings, { matchingEnabled: true, hideQuickMenu: true, allowedSites: [{ ...userRule, pattern: '/board/*' }],
            disabledMatchingBoards: [board] });
        const page = await open('https://library.test/board/free/page/2', userBoard);
        assert(!page.find('.book-badge, #bm-quick-dock'), '처음부터 제외한 게시판에서 매칭합니다.');
        await local.set({ disabledMatchingBoards: [] });
        await settle();
        assert(page.find('.book-badge') && !page.find('#bm-quick-dock'), '제외 해제 시 퀵 메뉴가 나타나거나 매칭이 복원되지 않습니다.');
        await local.set({ disabledMatchingBoards: [board] });
        await settle();
        assert(!page.find('.book-badge'), '퀵 메뉴 없이 게시판을 제외할 수 없습니다.');
    });

    return results;
}
