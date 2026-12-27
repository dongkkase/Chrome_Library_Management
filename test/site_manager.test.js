const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const chrome = [
    process.env.CHROME_BIN,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'
].find(binary => binary && fs.existsSync(binary));

test('옵션의 사이트 규칙을 실제 DOM에서 관리한다', { skip: !chrome && 'Chrome이 필요합니다.' }, t => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'site-manager-test-'));
    t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    const html = fs.readFileSync(path.join(root, 'options.html'), 'utf8');
    const panel = html.slice(html.indexOf('<details id="allowedSitesPanel"'), html.indexOf('<details id="filterWordsPanel"'));
    const page = path.join(folder, 'site-manager.html');
    fs.writeFileSync(page, `<!doctype html><html lang="ko"><meta charset="utf-8">
        <base href="${pathToFileURL(root + path.sep).href}">
        <link rel="stylesheet" href="options.css"><body class="side-panel-mode">${panel}
        <script src="site-rules.js"></script><script src="button-ui.js"></script><script src="site-manager.js"></script>
        <script>
            const listeners = [], messages = [], prompts = [], toasts = [];
            const activated = [], updated = [];
            let stored = ['board.example'], copies = '', approved = true, closed = false;
            let boards = [{ domain: 'removed.example', type: 'path', value: '/board/free' }];
            let failBoardSave = false;
            let tabId = 7, tabUrl = 'https://board.example/books/list';
            const activeTab = () => ({ id: tabId, windowId: 1, active: true, url: tabUrl });
            window.close = () => { closed = true; };
            window.confirm = value => { prompts.push(value); return approved; };
            Object.defineProperty(navigator, 'clipboard', { value: { writeText: text => { copies = text; } } });
            const chrome = {
                storage: { onChanged: { addListener: listener => listeners.push(listener) } },
                runtime: {
                    sendMessage: async ({ action, board, disabled }) => {
                        if (action !== 'SET_BOARD_MATCHING_DISABLED' || failBoardSave) {
                            return { ok: false, error: '저장 실패' };
                        }
                        const next = boards.filter(item => !SiteRules.boardMatching.same(item, board));
                        if (disabled) next.push(board);
                        await storageLocalSet({ disabledMatchingBoards: next });
                        return { ok: true };
                    }
                },
                tabs: {
                    query: async options => options.active && options.currentWindow ? [activeTab()] : [],
                    onActivated: { addListener: listener => activated.push(listener) },
                    onUpdated: { addListener: listener => updated.push(listener) },
                    sendMessage: async (id, message) => { messages.push({ id, message }); return { ok: true }; }
                }
            };
            const escapeOptionsHtml = String;
            const showInfoToast = text => toasts.push(text);
            const storageLocalGet = async () => ({ allowedSites: stored, disabledMatchingBoards: boards });
            const storageLocalSet = async data => {
                if ('allowedSites' in data) stored = data.allowedSites;
                if ('disabledMatchingBoards' in data) boards = data.disabledMatchingBoards;
                const changes = Object.fromEntries(Object.entries(data).map(([key, newValue]) => [key, { newValue }]));
                listeners.forEach(listener => listener(changes, 'local'));
            };
            (${runTests.toString()})().then(() => document.body.textContent = 'PASSED')
                .catch(error => document.body.textContent = error.stack);
        </script></body></html>`);
    const result = spawnSync(chrome, [
        '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        '--disable-background-networking', '--disable-component-update', '--disable-extensions',
        '--window-size=360,850', '--virtual-time-budget=3000', '--user-data-dir=' + path.join(folder, 'profile'),
        '--dump-dom', pathToFileURL(page).href + '#sidepanel'
    ], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /<body class="side-panel-mode">PASSED<\/body>/, result.stdout);
});

async function runTests() {
    const check = (value, message) => { if (!value) throw new Error(message); };
    const id = name => document.getElementById(name);
    const click = async element => {
        element.click();
        await new Promise(resolve => setTimeout(resolve, 0));
    };
    const rows = () => [...document.querySelectorAll('#siteList .site-row')];
    const siteAction = id('pickSiteBtn');
    const editCurrent = async (domain, pattern = '') => {
        check(siteAction.textContent.trim() === '현재 사이트 수정', '등록된 주소에 수정 버튼이 없습니다. ' + tabUrl);
        const sent = messages.length;
        await click(siteAction);
        check(!closed && messages.length === sent, '현재 규칙을 수정할 때 페이지 선택을 실행하거나 팝업을 닫았습니다.');
        check(!id('siteEditor').hidden && id('siteEditorTitle').textContent === '규칙 수정'
            && id('siteInput').value === domain && id('sitePattern').value === pattern,
            '현재 주소와 다른 규칙이 열렸습니다. ' + tabUrl);
    };
    const current = (domain, pattern) => {
        const matches = rows().filter(row => row.getAttribute('aria-current') === 'location');
        check(matches.length === (domain ? 1 : 0), '현재 사이트 강조 개수 오류 · ' + tabUrl);
        if (!domain) return;
        const [row] = matches;
        check(row.querySelector('.site-name strong').textContent === domain && row.textContent.includes('현재 사이트'),
            '현재 사이트의 도메인이나 강조 문구가 잘못되었습니다.');
        if (pattern) check(row.querySelector('.site-name small').textContent.includes(pattern), '게시판 주소 규칙이 다릅니다.');
        return row;
    };
    const settle = () => new Promise(resolve => setTimeout(resolve, 50));
    const navigate = async (url, nextId = tabId) => {
        tabUrl = url;
        if (tabId === nextId) {
            updated.forEach(listener => listener(tabId, { url }, activeTab()));
        } else {
            tabId = nextId;
            activated.forEach(listener => listener({ tabId, windowId: 1 }));
        }
        await settle();
    };
    const selectors = name => [...id(name).querySelectorAll('code')].map(element => element.textContent);
    const titles = () => selectors('siteTitles');
    const exclusions = () => selectors('siteExclusions');
    const hiddenElements = () => selectors('siteHiddenElements');
    const addHidden = () => id('site-hiddenSelector').nextElementSibling;
    const hiddenRow = index => id('siteHiddenElements').children[index];
    const checkedModes = index => [...hiddenRow(index).querySelectorAll('input:checked')].map(box => box.value).join();
    const toggleMode = (index, mode) => click(hiddenRow(index).querySelector('input[value="' + mode + '"]'));
    const set = (key, value) => {
        id(key).value = value;
        id(key).dispatchEvent(new Event('input', { bubbles: true }));
    };
    const manager = SiteManager.create();
    await manager.refresh();
    check(rows().length === SiteRules.builtins.length + 1, '기존 사이트 또는 기본 사이트 누락');
    check(rows()[0].querySelectorAll('[data-registered="false"]').length === 3, '미등록 상태 표시');
    await settle();
    current('board.example');
    const initialSites = stored;
    const initialUrl = tabUrl;
    const sites = [...stored, ...Array.from({ length: 12 }, (_, index) => 'site' + index + '.example'),
        { url: 'board.example', pattern: '/books/*', selector: '.book', enabled: false }];
    await storageLocalSet({ allowedSites: sites });
    await settle();
    const specific = current('board.example', '/books/*');
    check(!specific.querySelector('input').checked, '현재 사이트를 강조하면서 중지된 규칙을 켰습니다.');

    const boardPanel = id('boardMatchingPanel');
    const boardGroups = () => [...id('boardMatchingList').querySelectorAll('h5')].map(title => title.textContent);
    const boardLabels = () => selectors('boardMatchingList');
    const addBoard = id('excludeBoardBtn');
    check(!boardPanel.open && boardPanel.querySelector('summary').textContent.includes('매칭 제외 게시판 1개'), '매칭 제외 게시판 개수');
    await click(boardPanel.querySelector('summary'));
    check(boardGroups().join() === 'removed.example' && boardLabels().join() === '/board/free', '삭제된 사이트의 예외 확인');
    await click(id('boardMatchingList').querySelector('button'));
    check(!boards.length && id('boardMatchingCount').textContent === '0개', '삭제된 사이트의 매칭 제외 해제');
    await navigate('https://www.tcafe21.com/bbs/board.php?bo_table=free&page=2&token=private');
    check(id('boardMatchingDomain').value === 'tcafe21.com' && id('boardMatchingAddress').value === '?bo_table=free',
        '기본 사이트의 도메인과 게시판 식별자만 자동 입력해야 합니다.');
    await click(addBoard);
    check(boardGroups().join() === 'tcafe21.com' && boardLabels().join() === '?bo_table=free', '기본 사이트 게시판 매칭 제외');
    check(current('tcafe21.com').textContent.includes('이 게시판 매칭 제외'), '현재 게시판의 제외 상태 표시');
    const badge = current('tcafe21.com').querySelector('.site-current');
    check(badge.getBoundingClientRect().right <= badge.parentElement.getBoundingClientRect().right + 1,
        '게시판 매칭 제외 표시가 사이트 사용 스위치 영역을 침범합니다.');
    await navigate('https://www.tcafe21.com/bbs/board.php?bo_table=books');
    check(!current('tcafe21.com').textContent.includes('이 게시판 매칭 제외'), '다른 게시판에 제외 상태가 남았습니다.');
    await navigate('https://m.board.example/bbs/board.php?bo_table=books&wr_id=1');
    check(id('boardMatchingDomain').value === 'm.board.example' && id('boardMatchingAddress').value === '?bo_table=books',
        '사용자가 등록한 사이트는 실제 하위 도메인을 사용해야 합니다.');
    await click(addBoard);
    set('boardMatchingDomain', 'board.example');
    set('boardMatchingAddress', '/board/news');
    await navigate(initialUrl);
    failBoardSave = true;
    await click(addBoard);
    check(boards.length === 2 && id('boardMatchingAddress').value === '/board/news', '탭 변경과 저장 실패 후 입력값 보존');
    failBoardSave = false;
    await click(addBoard);
    set('boardMatchingAddress', '?board=books');
    await click(addBoard);
    check(stored === sites && boards.length === 4 && boardGroups().length === 3 && boardLabels().includes('?board=books'),
        '여러 규칙이 있는 사이트에서 매칭 제외 항목을 한 번씩만 표시하고 기존 규칙을 유지해야 합니다.');
    check(boardPanel.scrollWidth <= boardPanel.clientWidth, '매칭 제외 게시판 영역이 사이드 패널 너비를 벗어났습니다.');
    set('boardMatchingAddress', '?board=books');
    await click(addBoard);
    check(boards.length === 4 && toasts.at(-1).includes('이미'), '동일한 제외 항목 중복 등록');
    await storageLocalSet({ disabledMatchingBoards: [] });
    check(!boardLabels().length && id('boardMatchingCount').textContent === '0개', '다른 탭에서 변경된 매칭 제외 목록 반영');
    await click(boardPanel.querySelector('summary'));
    await editCurrent('board.example', '/books/*');
    check(id('site-selector').value === '.book', '사용을 중지한 게시판 규칙의 제목을 불러오지 못했습니다.');
    set('site-selector', '.unsaved');
    await navigate('https://www.amazon.co.jp/books', 8);
    check(!id('siteEditor').hidden && id('site-selector').value === '.unsaved', '탭 전환으로 편집 중인 값을 잃었습니다.');
    await click(id('cancelSiteBtn'));
    await settle();
    const visible = current('amazon.co.jp').getBoundingClientRect();
    const bounds = id('siteList').getBoundingClientRect();
    check(visible.height > 0 && visible.top >= bounds.top - 1 && visible.bottom <= bounds.bottom + 1,
        '현재 사이트가 긴 목록의 보이는 범위를 벗어났습니다.');
    set('siteSearch', 'board.example');
    check(rows().length === 2, '검색 중에 현재 사이트가 강제로 추가되었습니다.');
    current();
    await editCurrent('amazon.co.jp');
    check(id('siteInput').readOnly && !id('siteBuiltinNote').hidden, '검색 결과에 없는 기본 사이트를 전용 편집기로 열지 않았습니다.');
    await click(id('cancelSiteBtn'));
    check(document.activeElement === siteAction, '취소 후 현재 사이트 수정 버튼으로 포커스가 돌아오지 않았습니다.');
    check(id('siteSearch').value === 'board.example', '현재 규칙 수정 취소 후 검색어가 사라졌습니다.');
    const query = chrome.tabs.query;
    let finishOldTab;
    chrome.tabs.query = () => new Promise(resolve => { finishOldTab = resolve; });
    activated.forEach(listener => listener({ tabId, windowId: 1 }));
    chrome.tabs.query = query;
    id('siteSearch').focus();
    await navigate('https://board.example/news');
    finishOldTab([{ id: tabId, url: initialUrl }]);
    await settle();
    current('board.example', '전체 주소');
    check(document.activeElement === id('siteSearch'), '탭을 확인하면서 검색창 포커스가 이동했습니다.');
    updated.forEach(listener => listener(999, { url: initialUrl }, { id: 999, active: false, url: initialUrl }));
    await settle();
    current('board.example', '전체 주소');
    await navigate(initialUrl);
    current('board.example', '/books/*');
    check(id('siteSearch').value === 'board.example', '주소 변경으로 검색어가 사라졌습니다.');
    set('siteSearch', '');
    await settle();
    current('board.example', '/books/*');
    await navigate('https://notboard.example/books/list');
    current();
    await navigate(initialUrl, 7);
    current('board.example', '/books/*');
    await navigate(undefined, 9);
    current();
    await navigate('chrome://settings/');
    current();
    await navigate(initialUrl, 7);
    await storageLocalSet({ allowedSites: initialSites });
    await settle();
    current('board.example', '전체 주소');
    await editCurrent('board.example');
    await click(id('cancelSiteBtn'));
    await navigate('https://new.example/books');
    check(siteAction.textContent.trim() === '현재 사이트 등록', '미등록 사이트로 이동해도 등록 버튼이 표시되지 않습니다.');
    await click(siteAction);
    check(messages[0]?.id === 7 && messages[0].message.field === 'selector' && !closed, '사이드 패널에서 현재 사이트 등록');
    // 탭 변경 알림보다 클릭이 먼저 도착해도 현재 주소로 판단한다.
    tabUrl = initialUrl;
    await click(siteAction);
    check(messages.length === 1 && !id('siteEditor').hidden && id('siteInput').value === 'board.example',
        '버튼을 누른 시점의 주소로 수정 화면을 열지 않았습니다.');
    await click(id('cancelSiteBtn'));
    check(siteAction.textContent.trim() === '현재 사이트 수정', '처리 완료 후 이전 버튼 문구가 복원되었습니다.');
    const builtin = rows()[1];
    await click(builtin.querySelector('input'));
    check(stored.find(rule => rule.url === SiteRules.builtins[0])?.enabled === false, '기본 사이트 중지');
    await click(rows()[1].querySelector('button'));
    check(!id('siteBuiltinNote').hidden && id('site-selector').parentElement.hidden, '기본 사이트의 전용 목록 유지');
    check(id('siteTitles').parentElement.hidden && id('siteExclusions').parentElement.hidden, '기본 사이트에서 목록 제목과 제외 영역 편집 비활성화');
    check(!id('siteHiddenElements').parentElement.hidden && !id('site-detailSelector').parentElement.hidden
        && id('site-hideSelector').parentElement.hidden, '기본 사이트에서도 상세 제목과 요소 숨기기만 편집');
    const originalUrl = tabUrl;
    tabUrl = 'https://' + SiteRules.builtins[0] + '/books';
    set('site-detailSelector', 'h2');
    set('site-hiddenSelector', '.author');
    check(checkedModes(0) === 'list,gallery,tile', '새 숨김 항목의 기본 적용 범위');
    check([...hiddenRow(0).querySelectorAll('label')].map(label => label.textContent).join() === '목록,갤러리,타일', '보기별 숨김 체크박스 이름');
    await toggleMode(0, 'list');
    await click(addHidden());
    const builtinPick = messages.at(-1).message;
    check(builtinPick.action === 'BM_SITE_PICK' && builtinPick.field === 'hiddenSelector' && builtinPick.rule.hiddenSelector === '.author'
        && builtinPick.rule.detailSelector === 'h2' && !builtinPick.rule.selector
        && builtinPick.rule.hiddenModes['.author'].join() === 'gallery,tile', '기본 사이트에서 요소 숨기기 요청');
    await click(id('saveSiteBtn'));
    check(stored[1].hiddenSelector === '.author' && stored[1].detailSelector === 'h2' && !stored[1].enabled, '기본 사이트 숨김 설정과 사용 상태 보존');
    await click(rows()[1].querySelector('button'));
    check(hiddenElements().join() === '.author' && checkedModes(0) === 'gallery,tile', '기본 사이트의 숨김 목록 다시 열기');
    await click(id('cancelSiteBtn'));
    await click(rows()[1].querySelector('.site-remove'));
    tabUrl = originalUrl;
    check(stored.length === 1 && rows()[1].querySelector('input').checked, '기본 사이트 복원');

    await click(id('addSiteBtn'));
    const titleHint = id('siteTitles').parentElement.querySelector('.site-hint');
    check(!titleHint.hidden && titleHint.textContent.includes('자동'), '빈 제목 필드에서 자동 탐색 안내');
    set('siteInput', 'board.example');
    set('sitePattern', '/books/*');
    set('site-selector', '...bad');
    await click(id('saveSiteBtn'));
    check(!id('siteEditor').hidden && stored.length === 1 && toasts.at(-1).includes('CSS'), '잘못된 CSS 검증');
    set('site-selector', '.title a');
    set('site-hideSelector', '.post');
    set('site-thumbSelector', '.cover img');
    set('site-detailSelector', 'h1');
    set('site-excludeSelector', '.notice');
    set('site-hiddenSelector', '.author');
    check(checkedModes(0) === 'list,gallery,tile', '같은 선택자를 쓰는 다른 사이트의 보기 설정이 섞였습니다.');
    set('site-linkSelector', '.title a[href]');
    await click(id('testSiteBtn'));
    const preview = messages.at(-1).message;
    check(preview.action === 'BM_SITE_TEST' && preview.rule.thumbSelector === '.cover img' && stored.length === 1, '저장 전 규칙 테스트');
    await storageLocalSet({ allowedSites: [...stored, 'other.example'] });
    check(id('site-selector').value === '.title a', '외부 변경으로 편집 중 선택자를 덮어씀');
    await click(id('saveSiteBtn'));
    check(stored.length === 3 && stored[2].pattern === '/books/*' && stored[2].detailSelector === 'h1', '도메인별 복수 규칙 저장');
    set('siteSearch', '/books');
    check(rows().length === 1, '게시판 검색');
    check(rows()[0].querySelectorAll('[data-registered="true"]').length === 3, '선택자 등록 상태 표시');
    await editCurrent('board.example', '/books/*');
    check(id('site-selector').value === '.title a' && id('site-detailSelector').value === 'h1',
        '저장 직후 새 게시판 규칙의 선택자를 불러오지 못했습니다.');
    await click(id('site-detailSelector').nextElementSibling);
    const pick = messages.at(-1).message;
    check(pick.action === 'BM_SITE_PICK' && pick.field === 'detailSelector' && pick.previousRule.detailSelector === 'h1', '필드 재선택');
    set('site-selector', '.editing');
    await storageLocalSet({ allowedSites: SiteRules.upsert(stored, { ...pick.rule, detailSelector: 'h2' }) });
    check(id('site-detailSelector').value === 'h2' && id('site-selector').value === '.editing' && titles().join() === '.editing', '선택 결과 동기화 및 편집 유지');
    await click(id('saveSiteBtn'));
    check(stored[2].selector === '.editing' && stored[2].detailSelector === 'h2', '재선택 후 수정 저장');

    set('siteSearch', '/books');
    await click(rows()[0].querySelector('button'));
    check(addHidden().textContent === '추가' && hiddenElements().join() === '.author', '기존 요소 숨기기 항목 보존');
    check(checkedModes(0) === 'list,gallery,tile', '이전 숨김 항목의 세 가지 보기 유지');
    await toggleMode(0, 'list');
    const countSelector = ':is(.views, .hits)';
    set('site-hiddenSelector', '.author, ' + countSelector);
    check(checkedModes(0) === 'gallery,tile' && checkedModes(1) === 'list,gallery,tile', '수동 추가 시 기존 보기 설정과 새 항목의 기본값');
    await toggleMode(1, 'list');
    set('site-hiddenSelector', countSelector + ', .author');
    await toggleMode(0, 'tile');
    set('site-hiddenSelector', '.author, ' + countSelector);
    check(checkedModes(0) === 'gallery,tile' && checkedModes(1) === 'gallery', '목록을 재정렬해도 선택자별 보기 설정 유지');
    await click(addHidden());
    const hiddenPick = messages.at(-1).message;
    check(hiddenPick.action === 'BM_SITE_PICK' && hiddenPick.field === 'hiddenSelector' && hiddenPick.previousRule.hiddenSelector === '.author'
        && hiddenPick.rule.hiddenSelector === '.author, ' + countSelector, '기존 및 편집 중인 숨김 항목을 유지해 요소 추가');
    check(hiddenPick.rule.hiddenModes['.author'].join() === 'gallery,tile' && hiddenPick.rule.hiddenModes[countSelector].join() === 'gallery'
        && !hiddenPick.previousRule.hiddenModes?.['.author'], '페이지 선택 요청이 저장된 원본을 변경했습니다.');
    await toggleMode(0, 'tile');
    const hiddenRule = { ...hiddenPick.rule, hiddenSelector: hiddenPick.rule.hiddenSelector + ', .date' };
    SiteRules.setHiddenModes(hiddenRule, '.date', ['tile']);
    await storageLocalSet({ allowedSites: SiteRules.upsert(stored, hiddenRule) });
    check(hiddenElements().length === 3 && hiddenElements()[1] === countSelector && hiddenElements()[2] === '.date', '숨김 요소 선택 결과 동기화');
    check(checkedModes(0) === 'gallery' && checkedModes(1) === 'gallery' && checkedModes(2) === 'tile', '페이지에서 추가한 요소와 사이드 패널에서 편집한 보기 병합');
    await click(id('siteHiddenElements').children[1].querySelector('button'));
    await click(id('testSiteBtn'));
    const hiddenPreview = messages.at(-1).message.rule;
    check(hiddenPreview.hiddenSelector === '.author, .date' && hiddenPreview.hideSelector === '.post' && hiddenPreview.excludeSelector === '.notice'
        && hiddenPreview.selector === '.editing' && stored[2].hiddenSelector === hiddenRule.hiddenSelector, '게시물 및 제외 영역과 독립적으로 요소 숨기기 삭제 미리보기');
    check(hiddenPreview.hiddenModes['.author'].join() === 'gallery' && !hiddenPreview.hiddenModes[countSelector]
        && stored[2].hiddenModes['.author'].join() === 'gallery,tile', '미리보기에만 개별 보기 설정과 삭제 반영');
    await click(id('cancelSiteBtn'));
    await click(rows()[0].querySelector('button'));
    check(hiddenElements().length === 3 && hiddenElements()[1] === countSelector, '숨김 항목 삭제 취소');
    check(checkedModes(0) === 'gallery,tile' && checkedModes(1) === 'gallery' && checkedModes(2) === 'tile', '보기 체크 변경 취소');
    await click(id('siteHiddenElements').children[1].querySelector('button'));
    set('site-hiddenSelector', '.author, .date, ' + countSelector);
    check(checkedModes(2) === 'list,gallery,tile', '삭제한 요소를 다시 추가하면 모든 보기가 기본값이어야 합니다.');
    await click(hiddenRow(2).querySelector('button'));
    await toggleMode(1, 'tile');
    check(!checkedModes(1) && hiddenElements().length === 2, '모든 보기 해제 시에도 항목 유지');
    await click(id('saveSiteBtn'));
    check(stored[2].hiddenSelector === '.author, .date' && !stored[2].hiddenModes[countSelector]
        && stored[2].hiddenModes['.date'].length === 0, '개별 숨김 삭제와 모든 보기 해제 저장');

    set('siteSearch', '/books');
    await click(rows()[0].querySelector('button'));
    const addTitle = id('site-selector').nextElementSibling;
    check(checkedModes(0) === 'gallery,tile' && checkedModes(1) === '', '저장 후 재진입 시 보기별 체크 복원');
    await toggleMode(0, 'list');
    await toggleMode(1, 'list');
    await toggleMode(1, 'gallery');
    await toggleMode(1, 'tile');
    await click(id('copySiteBtn'));
    check(!SiteRules.importJSON(copies)[0].hiddenModes?.['.author'] && !SiteRules.importJSON(copies)[0].hiddenModes?.['.date'], '모든 보기 체크 시 기존 보기 제한 제거');
    check(addTitle.textContent === '추가' && titles().join() === '.editing' && titleHint.hidden, '등록된 목록 제목 표시');
    const titleGroup = ':is(.normal, .featured) > a';
    const titleAttr = '[data-topic="books,movies"] a';
    set('site-selector', '.editing, ' + titleGroup);
    check(titles().length === 2 && titles()[1] === titleGroup, '복합 목록 제목을 별도 항목으로 분리');
    await click(addTitle);
    const addTitleRequest = messages.at(-1).message;
    check(addTitleRequest.action === 'BM_SITE_PICK' && addTitleRequest.field === 'selector'
        && addTitleRequest.previousRule.selector === '.editing' && addTitleRequest.rule.selector === '.editing, ' + titleGroup
        && addTitleRequest.rule.excludeSelector === '.notice', '목록 제목 추가 요청에 기존 제목과 편집 중인 값을 유지');
    const appended = { ...addTitleRequest.rule, selector: addTitleRequest.rule.selector + ', ' + titleAttr };
    await storageLocalSet({ allowedSites: SiteRules.upsert(stored, appended) });
    check(titles().length === 3 && titles()[2] === titleAttr && exclusions().join() === '.notice', '새로 추가한 제목과 기존 제외 영역 동기화');
    await click(id('siteTitles').children[1].querySelector('button'));
    await click(id('testSiteBtn'));
    check(titles().length === 2 && messages.at(-1).message.rule.selector === '.editing, ' + titleAttr
        && stored[2].selector === appended.selector, '가운데 목록 제목만 삭제한 결과를 저장 전에 미리보기');
    await click(id('cancelSiteBtn'));
    await click(rows()[0].querySelector('button'));
    check(titles().length === 3 && titles()[1] === titleGroup, '목록 제목 삭제 취소 후 원본 복원');
    await click(id('siteTitles').children[1].querySelector('button'));
    await click(id('saveSiteBtn'));
    check(stored[2].selector === '.editing, ' + titleAttr && stored[2].excludeSelector === '.notice'
        && stored[2].hideSelector === '.post' && stored[2].detailSelector === 'h2', '개별 삭제 저장 시 다른 규칙 보존');
    set('siteSearch', '/books');
    await click(rows()[0].querySelector('button'));
    check(titles().length === 2 && titles()[1] === titleAttr, '저장한 제목 목록 다시 열기');
    await click(id('siteTitles').querySelector('button'));
    await click(id('siteTitles').querySelector('button'));
    check(!titles().length && !id('site-selector').value && !titleHint.hidden, '마지막 제목 삭제 시 자동 탐색 안내');
    await click(id('saveSiteBtn'));
    check(stored[2].selector === '' && stored[2].excludeSelector === '.notice', '빈 제목 목록 저장');
    set('siteSearch', '/books');
    await click(rows()[0].querySelector('button'));
    set('site-selector', '.editing');
    const addExclusion = id('site-excludeSelector').nextElementSibling;
    check(addExclusion.textContent === '추가' && exclusions().join() === '.notice', '이전 제외 영역 표시');
    const group = ':is(.banner, .ad)';
    const attr = '[data-slot="a,b"]';
    set('site-excludeSelector', ['.notice', group].join(', '));
    check(exclusions().length === 2 && exclusions()[1] === group, '선택자 안의 쉼표를 별도 항목으로 처리');
    await click(addExclusion);
    const add = messages.at(-1).message;
    check(add.action === 'BM_SITE_PICK' && add.field === 'excludeSelector' && add.previousRule.excludeSelector === '.notice'
        && add.rule.excludeSelector === '.notice, ' + group, '제외 영역 추가 요청에서 기존 선택자를 지움');
    await storageLocalSet({ allowedSites: SiteRules.upsert(stored, { ...add.rule, excludeSelector: add.rule.excludeSelector + ', ' + attr }) });
    check(exclusions().length === 3 && exclusions()[2] === attr, '새로 선택한 영역 동기화');
    await click(id('siteExclusions').children[1].querySelector('button'));
    check(exclusions().length === 2 && id('site-excludeSelector').value === '.notice, ' + attr, '가운데 항목만 삭제');
    await click(id('testSiteBtn'));
    check(messages.at(-1).message.rule.excludeSelector === '.notice, ' + attr && stored[2].excludeSelector.includes(group), '개별 삭제는 저장 전에만 미리 반영');
    await click(id('saveSiteBtn'));
    check(stored[2].excludeSelector === '.notice, ' + attr && stored[2].selector === '.editing', '개별 삭제 저장 시 다른 규칙 보존');
    set('siteSearch', '/books');
    await click(rows()[0].querySelector('button'));
    check(exclusions().length === 2 && exclusions()[1] === attr, '저장한 제외 영역 다시 열기');
    await click(id('siteExclusions').querySelector('button'));
    await click(id('siteExclusions').querySelector('button'));
    check(!exclusions().length && !id('site-excludeSelector').value, '마지막 제외 영역 삭제');
    await click(id('saveSiteBtn'));
    check(stored[2].excludeSelector === '' && stored[2].detailSelector === 'h2', '빈 제외 영역 목록 저장');
    set('siteSearch', '/books');
    await click(rows()[0].querySelector('button'));
    check(hiddenElements().length === 2 && hiddenElements()[1] === '.date', '목록 제목과 제외 영역 변경 후 숨김 항목 유지');
    await click(id('siteHiddenElements').querySelector('button'));
    await click(id('siteHiddenElements').querySelector('button'));
    await click(id('saveSiteBtn'));
    check(stored[2].hiddenSelector === '' && stored[2].hideSelector === '.post' && stored[2].selector === '.editing', '마지막 숨김 항목 삭제 후 원래 목록 설정 보존');

    await click(id('copySiteRulesBtn'));
    check(SiteRules.importJSON(copies).length === 3 && !copies.includes('bookList'), '규칙만 복사');
    id('siteRulesJson').value = SiteRules.exportJSON([{ ...stored[2], selector: '.imported' }]);
    approved = false;
    await click(id('applySiteRulesBtn'));
    check(prompts.at(-1).includes('중복') && stored[2].selector === '.editing', '중복 거부');
    approved = true;
    await click(id('applySiteRulesBtn'));
    check(stored.length === 3 && stored[2].selector === '.imported', '중복 승인 후 갱신');
    id('siteRulesJson').value = JSON.stringify({ version: 1, rules: [{ url: 'other.example', bookList: [] }] });
    await click(id('applySiteRulesBtn'));
    check(stored.length === 3 && toasts.at(-1).includes('허용되지 않은'), '사이트 외 데이터 가져오기 차단');
    set('siteSearch', '/books');
    await editCurrent('board.example', '/books/*');
    check(id('site-selector').value === '.imported', '같은 주소의 규칙을 덮어쓴 후 이전 선택자가 열렸습니다.');
    set('site-selector', '.local');
    await storageLocalSet({ allowedSites: SiteRules.upsert(stored, { ...stored[2], selector: '.external' }) });
    await click(id('saveSiteBtn'));
    check(stored[2].selector === '.external' && id('site-selector').value === '.local', '같은 규칙 편집 충돌 처리');
    await click(id('cancelSiteBtn'));
    await click(rows()[0].querySelector('.site-remove'));
    check(stored.length === 2 && stored[0] === 'board.example', '게시판만 삭제');
    location.hash = '';
    await editCurrent('board.example');
    await click(id('cancelSiteBtn'));
    set('siteSearch', 'board.example');
    await click(rows()[0].querySelector('.site-remove'));
    check(siteAction.textContent.trim() === '현재 사이트 등록', '일치하는 마지막 규칙 삭제 후 등록 버튼으로 돌아오지 않았습니다.');
    chrome.tabs.sendMessage = async () => ({ ok: false, error: '등록 실패' });
    await click(siteAction);
    check(!closed && toasts.at(-1) === '등록 실패', '선택 모드 진입 실패 시 팝업 유지');
    chrome.tabs.sendMessage = async () => ({ ok: true });
    await click(siteAction);
    check(closed, '선택 모드 진입 후 팝업 닫기');
}
