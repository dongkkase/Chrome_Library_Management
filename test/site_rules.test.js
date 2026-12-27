const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'site-rules.js'), 'utf8');
const createRules = globals => vm.runInNewContext(source + '\nSiteRules;', { URL, ...globals });
const rules = createRules();
const plain = value => JSON.parse(JSON.stringify(value));
const boards = rules.boardMatching;

test('도메인은 정규화하고 하위 도메인은 점 경계로만 비교한다', () => {
    assert.equal(rules.host('  HTTPS://WWW.Books.Example.ORG:8443/news?q=a#b  '), 'www.books.example.org');
    assert.equal(rules.host('Books.Example.ORG./list'), 'books.example.org');
    assert.equal(rules.host('한글.한국'), new URL('https://한글.한국').hostname);
    assert.equal(rules.host('localhost:8080'), 'localhost');
    assert.equal(rules.host('127.0.0.1'), '127.0.0.1');
    assert.equal(rules.matchesHost('books.example.org', 'BOOKS.EXAMPLE.ORG'), true);
    assert.equal(rules.matchesHost('m.books.example.org', 'books.example.org'), true);
    assert.equal(rules.matchesHost('badbooks.example.org', 'books.example.org'), false);
    assert.equal(rules.matchesHost('books.example.org.invalid', 'books.example.org'), false);
    assert.equal(rules.matchesHost('', ''), false);
    for (const value of [null, 1, '', 'com', 'example..org', '/foo.org', '*.books.org', 'file:///example.org',
        'https://a:b@books.example.org', 'https://bad host/', 'javascript:alert(1)', 'bad\\host.org']) {
        assert.equal(rules.host(value), '', String(value));
    }
    assert.deepEqual(Array.from(rules.builtins).sort(),
        ['amazon.co.jp', 'chating.wiki', 'hellkaiv.net', 'lamu.club', 'ridibooks.com', 'tcafe21.com']);
});

test('도메인과 경로별 우선순위에 따라 비활성 규칙도 반환한다', () => {
    const sites = [
        'example.org',
        { url: 'example.org', pattern: '/board/*', selector: '.row' },
        { url: 'example.org', pattern: '/board/*?bo_table=books*', enabled: false },
        { url: 'example.org', pattern: '/board/1?bo_table=books', selector: '.exact' },
        { url: 'm.example.org', selector: '.mobile' }
    ];
    assert.equal(rules.resolve(sites, 'https://example.org/').pattern, '');
    assert.equal(rules.resolve(sites, 'https://example.org/board/other').selector, '.row');
    assert.equal(rules.resolve(sites, 'https://example.org/board/1?bo_table=books&page=2').enabled, false);
    assert.equal(rules.resolve(sites, 'https://example.org/board/1?bo_table=books#comments').selector, '.exact');
    assert.equal(rules.resolve(sites, 'https://m.example.org/board/1?bo_table=books').selector, '.mobile');
    assert.equal(rules.resolve(sites, 'https://notexample.org/'), null);
    assert.equal(rules.resolve(sites, 'ftp://example.org/'), null);
    assert.equal(rules.resolve(sites, '잘못된 주소'), null);
});

test('기본 사이트는 도메인과 게시판 번호를 구분하고 목록과 글, 페이지에서 동일한 키를 사용한다', () => {
    const board = boards.detect('https://www.lamu.club/bbs/board.php?page=2&bo_table=D2002&token=test#top');
    assert.deepEqual(plain(board), { domain: 'lamu.club', type: 'query', key: 'bo_table', value: 'd2002' });
    assert.equal(boards.label(board), '?bo_table=d2002');
    assert.ok(boards.same(board, boards.parse('lamu.club', '?bo_table=D2002')));
    assert.ok(boards.matches(board, 'https://lamu.club/bbs/board.php?BO_TABLE=D2002&wr_id=19'));
    assert.ok(boards.matches(board, 'https://m.lamu.club/bbs/board.php?wr_id=32&bo_table=d2002'));
    for (const href of ['https://tcafe21.com/?bo_table=D2002', 'https://badlamu.club/?bo_table=D2002',
        'https://lamu.club/?bo_table=D20020', 'https://lamu.club/?bo_table=D2003',
        'https://lamu.club/?other_bo_table=D2002', 'https://lamu.club/?bo_table=D2002&bo_table=D2003',
        'https://lamu.club/#bo_table=D2002', 'ftp://lamu.club/?bo_table=D2002', 'invalid']) {
        assert.equal(boards.matches(board, href), false, href);
    }
});

test('채팅위키의 글과 페이지 경로에서 게시판을 찾고 이름이 같은 다른 분류에 적용하지 않는다', () => {
    const path = '/게시판/남성향/만화-웹툰';
    const board = boards.parse('chating.wiki', encodeURI(path));
    assert.equal(boards.label(board), path);
    for (const suffix of ['', '/', '/글/180165', '/page/2/', '/2', '?page=2&sort=recent']) {
        const url = new URL('https://chating.wiki' + path + suffix);
        assert.equal(boards.wikiPath(url.pathname), path);
        assert.ok(boards.same(board, boards.detect(url.href)));
        assert.ok(boards.matches(board, url.href));
    }
    assert.equal(boards.matches(board, 'https://chating.wiki/게시판/여성향/만화-웹툰'), false);
    assert.equal(boards.detect('https://chating.wiki/게시판/남성향'), null);
    assert.equal(boards.detect('https://chating.wiki/게시판/남성향/무협/선협/글/1').value, '/게시판/남성향/무협/선협');
});

test('사용자 사이트는 실제 호스트와 대소문자를 보존하며 게시판 키 하나만 저장한다', () => {
    const board = boards.detect('https://m.library.test/list?board=Books&page=2&search=private&token=secret');
    assert.deepEqual(plain(board), { domain: 'm.library.test', type: 'query', key: 'board', value: 'Books' });
    assert.ok(boards.matches(board, 'https://m.library.test/view?no=19&board=Books'));
    assert.equal(boards.matches(board, 'https://library.test/list?board=Books'), false);
    assert.equal(boards.matches(board, 'https://m.library.test/list?board=books'), false);
    assert.equal(boards.matches(board, 'https://m.library.test/list?board=Bookshelf'), false);
    assert.equal(boards.matches(board, 'https://m.library.test/post/19'), false);
    assert.equal(boards.detect('https://library.test/list?bo_table=Comics').value, 'Comics');
    const dc = boards.detect('https://gall.dcinside.com/board/lists/?id=books&page=1');
    assert.equal(boards.label(dc), '?id=books');
    assert.ok(boards.matches(dc, 'https://gall.dcinside.com/board/view/?id=books&no=31'));
    const manual = boards.parse('library.test', '?room=도서');
    assert.ok(boards.matches(manual, 'https://library.test/post?room=%EB%8F%84%EC%84%9C&no=31'));
});

test('경로형 게시판은 하위 경로까지 적용하고 비슷한 이름의 다른 게시판과 분리한다', () => {
    for (const path of ['/board/free', '/forum/잡담', '/books']) {
        const board = boards.parse('library.test', path + '/');
        assert.equal(boards.label(board), path);
        for (const suffix of ['', '/', '/list', '?page=1', '/page/2/', '/123', '/post/123?sort=desc']) {
            const href = 'https://library.test' + path + suffix;
            assert.ok(boards.same(boards.detect(href), board), href);
            assert.ok(boards.matches(board, href), href);
        }
        assert.equal(boards.matches(board, 'https://library.test' + path + '2/123'), false);
    }
    const manual = boards.parse('library.test', '/custom/소식');
    assert.ok(boards.same(boards.detect('https://library.test/custom/소식/list', '/custom/소식/*'), manual));
    assert.equal(boards.detect('https://library.test/custom/소식/list', '/custom/*'), null);
    assert.equal(boards.detect('https://library.test/board/list?id=books', '/board/*'), null);
    assert.ok(boards.matches(manual, 'https://library.test/custom/소식/글/16'));
    assert.equal(boards.matches(manual, 'https://library.test/custom%2F소식/글/16'), false);
});

test('모호한 주소는 추정하지 않고 수동 등록에서 전체 사이트와 민감한 쿼리를 거부한다', () => {
    for (const path of ['/', '/board', '/board/list', '/board/view/123', '/board/123', '/board/list.php?id=2',
        '/list?id=books', '/post/123', '/?board=', '/?board=a&board=b', '/?board=a&forum=b', '/?token=x']) {
        assert.equal(boards.detect('https://library.test' + path), null, path);
    }
    assert.equal(boards.detect('chrome://extensions/?board=books'), null);
    assert.throws(() => boards.parse('wrong domain', '/books'), /도메인/);
    for (const text of ['', '/', '///', '//other.test/books', '/board/*', '/board/..', '/board/%2e',
        '/board%2Ffree', '/board/%', '/board/free?token=secret', '?board=x&token=secret', '?token=secret',
        '?api-key=secret', '?password=secret', '?session_id=secret', '?page=3', '?q=books', '?board=']) {
        assert.throws(() => boards.parse('library.test', text), /게시판/, text);
    }
});

test('매칭 제외 목록에서 잘못된 항목과 중복을 제거하고 저장할 필드만 복사한다', () => {
    const query = boards.parse('lamu.club', '?bo_table=D2002');
    const path = boards.parse('library.test', '/board/free');
    const items = [null, {}, { ...query, domain: 'www.lamu.club', value: 'D2002', token: 'secret' }, query,
        { ...query, value: 1 }, { ...query, key: 'token' }, { ...path, type: 'unknown' },
        { ...path, value: '/' }, { ...path, value: '/board/free/', key: 'extra' }, path];
    assert.deepEqual(plain(boards.list(items)), plain([query, path]));
    assert.deepEqual(plain(boards.list({})), []);
    assert.equal(items[2].value, 'D2002');
    assert.equal(boards.same(null, path), false);
});

test('매칭 제외와 해제는 정규화된 게시판만 전송하며 백그라운드 저장 실패를 알린다', async () => {
    const sent = [];
    const runtime = { sendMessage: async message => { sent.push(plain(message)); return { ok: true }; } };
    const client = createRules({ chrome: { runtime } }).boardMatching;
    const board = plain(boards.parse('library.test', '/books'));
    for (const disabled of [true, false]) {
        await client.save({ ...board, token: 'secret' }, disabled);
        assert.deepEqual(sent.pop(), { action: 'SET_BOARD_MATCHING_DISABLED', board, disabled });
    }
    await assert.rejects(client.save(null, true), /게시판/);
    await assert.rejects(client.save(board, 'true'), /게시판/);
    assert.equal(sent.length, 0);
    for (const response of [undefined, { ok: false }]) {
        runtime.sendMessage = async () => response;
        await assert.rejects(client.save(board, false), /저장하지 못했습니다/);
    }
    runtime.sendMessage = async () => { throw new Error('disconnected'); };
    await assert.rejects(client.save(board, true), /저장하지 못했습니다/);
});

test('글롭은 한글 경로와 쿼리를 처리하고 별표 외에는 정규식으로 해석하지 않는다', () => {
    const sites = [{ url: 'example.org', pattern: '/게시판/*/list.php?q=a+b*' }];
    assert.ok(rules.resolve(sites, 'https://example.org/게시판/소설/list.php?q=a+b&page=2'));
    assert.ok(!rules.resolve(sites, 'https://example.org/게시판/소설/listXphp?q=a+b'));
    assert.ok(!rules.resolve(sites, 'https://example.org/게시판/소설/list.php?q=aaab'));
    assert.ok(!rules.resolve([{ url: 'example.org', pattern: '/ab*bc' }], 'https://example.org/abc'));
    assert.ok(!rules.resolve([{ url: 'example.org', pattern: '/a*b*c' }], 'https://example.org/aXXc'));
});

test('동일 도메인의 다른 경로와 로컬 테마를 보존하고 변경 전 키로 편집한다', () => {
    const base = { url: 'example.org', customCss: 'b {}', themeCss: 'a {}' };
    const sites = [base];
    const first = rules.upsert(sites, { url: 'EXAMPLE.org', selector: '.title' });
    assert.equal(first.length, 1);
    assert.equal(first[0].selector, '.title');
    assert.equal(first[0].themeCss, base.themeCss);
    assert.equal(first[0].customCss, base.customCss);
    assert.equal(base.selector, undefined);
    const added = rules.upsert(first, { url: base.url, pattern: '/board/*', hideSelector: 'li' });
    assert.equal(added.length, 2);
    const moved = rules.upsert(added, { ...added[1], pattern: '/news/*' }, added[1]);
    assert.equal(moved.length, 2);
    assert.equal(moved[1].pattern, '/news/*');
    assert.equal(added[1].pattern, '/board/*');
    assert.throws(() => rules.upsert(added, base, added[1]), /이미/);
    assert.deepEqual(plain(rules.remove(moved, moved[1])), plain(first));
});

test('공유 JSON에는 허용된 설정만 포함하고 코드, 데이터, 형식 오류를 거부한다', () => {
    const original = {
        url: 'https://example.org/private?id=42', pattern: '/books/*', enabled: false,
        selector: '.item > a, :is(.featured, .top) a, [title="a,b"]', detailSelector: 'h1', hideSelector: '.item', thumbSelector: 'img',
        linkSelector: 'a[href]', excludeSelector: '.ad', hiddenSelector: '.author, :is(.views, .hits)', customCss: 'a {}', themeCss: 'b {}',
        customJS: 'script', bookList: ['private'], token: 'secret'
    };
    const text = rules.exportJSON([original]);
    assert.doesNotMatch(text, /private|token|secret|bookList|customJS|customCss|themeCss/);
    const [rule] = rules.importJSON(text);
    assert.equal(rule.url, 'example.org');
    assert.deepEqual(plain(rules.splitSelectors(rule.selector)), ['.item > a', ':is(.featured, .top) a', '[title="a,b"]']);
    for (const key of ['pattern', 'enabled', 'selector', 'detailSelector', 'hideSelector', 'thumbSelector', 'linkSelector', 'excludeSelector', 'hiddenSelector']) {
        assert.equal(rule[key], original[key]);
    }
    assert.equal(rules.exportJSON([rule]), text);
    for (const invalid of ['{', '{}', '{"version":2,"rules":[]}', '{"version":1,"rules":[],"token":"secret"}']) {
        assert.throws(() => rules.importJSON(invalid));
    }
    for (const raw of [null, { url: 'bad host' }, { url: 'example.org', enabled: 'false' },
        { url: 'example.org', customJS: 'alert(1)' }, { url: 'example.org', customCss: 'a {}' },
        { url: 'example.org', pattern: 'https://other.org/*' }, { url: 'example.org', selector: [] }, { url: 'example.org', hiddenSelector: [] }]) {
        assert.throws(() => rules.importJSON(JSON.stringify({ version: 1, rules: [rule, raw] })), /2번째/);
    }
});

test('기존 규칙의 게시물 선택자를 숨길 요소로 해석하지 않고 이전 공유 파일도 읽는다', () => {
    const legacy = { url: 'example.org', hideSelector: 'li.post', excludeSelector: '.notice' };
    const [rule] = rules.importJSON(JSON.stringify({ version: 1, rules: [legacy] }));
    assert.equal(rule.hiddenSelector, '');
    assert.doesNotMatch(rules.exportJSON([rule]), /hiddenSelector/);
    const [updated] = rules.upsert([legacy], { ...rule, hiddenSelector: '.views' });
    assert.equal(updated.hideSelector, legacy.hideSelector);
    assert.equal(updated.excludeSelector, legacy.excludeSelector);
    assert.equal(rules.resolve([updated], 'https://example.org/list').hiddenSelector, '.views');
});

test('이전 요소 숨김 규칙은 목록, 갤러리, 타일 모두에 계속 적용한다', () => {
    const legacy = { url: 'example.org', hiddenSelector: '.writer, .views' };
    const [shared] = rules.importJSON(JSON.stringify({ version: 1, rules: [legacy] }));
    for (const rule of [legacy, shared, rules.resolve([legacy], 'https://example.org/board')]) {
        assert.deepEqual(plain(rules.hiddenModesFor(rule, '.writer')), ['list', 'gallery', 'tile']);
        for (const mode of ['list', 'gallery', 'tile']) {
            assert.deepEqual(plain(rules.visibilitySelectors(rule, mode)), { hidden: legacy.hiddenSelector, shown: '' });
        }
    }
    assert.doesNotMatch(rules.exportJSON([shared]), /hiddenModes/);
});

test('숨길 보기를 요소별로 선택하고 선택하지 않은 항목과 복합 선택자를 공유 파일에 보존한다', () => {
    const views = ':is(.views, .hits)';
    const author = '[data-column="author,name"]';
    const original = {
        url: 'example.org', pattern: '/books/*', selector: '.title', hideSelector: 'tr', excludeSelector: '.notice',
        hiddenSelector: rules.joinSelectors([author, views, '.date', '.rating'])
    };
    const draft = { ...original };
    rules.setHiddenModes(draft, author, ['gallery', 'tile']);
    rules.setHiddenModes(draft, views, ['gallery', 'tile']);
    rules.setHiddenModes(draft, '.date', ['list']);
    rules.setHiddenModes(draft, '.rating', []);
    const { hiddenModes, ...rest } = draft;
    assert.deepEqual(rest, original);
    assert.deepEqual(plain(hiddenModes), { [author]: ['gallery', 'tile'], [views]: ['gallery', 'tile'], '.date': ['list'], '.rating': [] });
    const stored = rules.upsert([original], draft);
    const [shared] = rules.importJSON(rules.exportJSON(stored));
    for (const rule of [draft, shared, rules.resolve(stored, 'https://example.org/books/1')]) {
        assert.equal(rule.hiddenSelector, original.hiddenSelector);
        assert.deepEqual(plain(rules.hiddenModesFor(rule, '.rating')), []);
        assert.deepEqual(plain(rules.visibilitySelectors(rule, 'list')), { hidden: '.date', shown: author + ', ' + views + ', .rating' });
        for (const view of ['gallery', 'tile']) {
            assert.deepEqual(plain(rules.visibilitySelectors(rule, view)), { hidden: author + ', ' + views, shown: '.date, .rating' });
        }
    }
});

test('요소 삭제 또는 모든 보기 선택 후 저장하면 이전 숨김 범위가 다시 적용되지 않는다', () => {
    const source = {
        url: 'example.org', hiddenSelector: '.author, .views, .date',
        hiddenModes: { '.author': ['list'], '.views': ['tile'], '.date': ['list', 'gallery', 'tile'] }
    };
    const edited = rules.validate({ ...source, hiddenSelector: '.views, .date' });
    assert.deepEqual(plain(edited.hiddenModes), { '.views': ['tile'] });
    const saved = rules.upsert([source], edited);
    assert.equal(rules.visibilitySelectors(saved[0], 'gallery').hidden, '.date');
    assert.equal(rules.visibilitySelectors(saved[0], 'tile').hidden, '.views, .date');
    rules.setHiddenModes(edited, '.views', ['list', 'gallery', 'tile']);
    const [reset] = rules.upsert(saved, edited);
    assert.equal(reset.hiddenModes, undefined);
    assert.equal(rules.visibilitySelectors(reset, 'list').hidden, '.views, .date');
    assert.equal(rules.visibilitySelectors(saved[0], 'list').hidden, '.date');
    const [cleared] = rules.upsert(saved, { ...saved[0], hiddenSelector: '' });
    assert.equal(cleared.hiddenModes, undefined);
    assert.deepEqual(plain(rules.visibilitySelectors(cleared, 'tile')), { hidden: '', shown: '' });
});

test('잘못된 요소별 숨김 범위나 알 수 없는 보기 이름은 저장과 가져오기에서 거부한다', () => {
    for (const hiddenModes of [null, [], 'list', { '.author': 'list' }, { '.author': [1] }, { '.author': ['gallery', 'other'] }]) {
        const invalid = { url: 'example.org', hiddenSelector: '.author', hiddenModes };
        assert.throws(() => rules.validate(invalid));
        assert.throws(() => rules.importJSON(JSON.stringify({ version: 1, rules: [invalid] })), /1번째/);
    }
});

test('기존 제외 영역은 최상위 쉼표로만 나누고 복합 선택자와 이스케이프를 보존한다', () => {
    const parts = [
        '.notice', ':is(.book, .post) > :not(.tag, .new)', 'div:has(> a, > li > a)',
        '[data-note="x, \\"y,z\\""]', "[title='콤마,포함']", '.price\\,label',
        '.ad/* 닫기 ), */ > span', '.end\\\\'
    ];
    const css = '  ' + parts.join(',\n  ') + ', .notice  ';
    assert.deepEqual(plain(rules.splitSelectors(css)), parts);
    assert.deepEqual(plain(rules.splitSelectors('')), []);
    assert.deepEqual(plain(rules.splitSelectors()), []);
    assert.equal(rules.joinSelectors([...parts, ' .notice ', '']), parts.join(', '));
    assert.equal(rules.joinSelectors([]), '');
});

test('여러 제외 영역을 추가하거나 개별 삭제해도 기존 규칙과 공유 파일 형식을 유지한다', () => {
    const original = { url: 'example.org', selector: '.post a', excludeSelector: '.notice, :is(.ad, .promo)' };
    const items = rules.splitSelectors(original.excludeSelector);
    const added = rules.upsert([original], { ...original, excludeSelector: rules.joinSelectors([...items, '.pager']) });
    const [imported] = rules.importJSON(rules.exportJSON(added));
    assert.deepEqual(plain(rules.splitSelectors(imported.excludeSelector)), [...items, '.pager']);
    assert.equal(original.excludeSelector, '.notice, :is(.ad, .promo)');
    const edited = rules.splitSelectors(imported.excludeSelector);
    edited.splice(1, 1);
    const saved = rules.upsert(added, { ...imported, excludeSelector: rules.joinSelectors(edited) });
    assert.equal(rules.resolve(saved, 'https://example.org/list').excludeSelector, '.notice, .pager');
    assert.equal(rules.upsert(saved, { ...imported, excludeSelector: '' })[0].excludeSelector, '');
});

test('기존 CSS 오류는 원본과 사이트를 보존하고 편집과 공유 시 항목명과 함께 알린다', () => {
    const browserRules = createRules({ document: {
        createDocumentFragment: () => ({ querySelector(css) { if (css === '.bad[') throw new SyntaxError(); } })
    } });
    const invalid = { url: 'example.org', selector: '.title', detailSelector: '.bad[' };
    assert.throws(() => browserRules.validate(invalid), /상세 제목 CSS 선택자/);
    assert.equal(browserRules.normalize(invalid).detailSelector, '.bad[');
    assert.equal(browserRules.migrate([invalid])[0].detailSelector, '.bad[');
    assert.equal(browserRules.resolve([invalid], 'https://example.org/').selector, '.title');
    assert.equal(browserRules.resolve([{ ...invalid, selector: '.bad[' }], 'https://example.org/').selector, '.bad[');
    assert.throws(() => browserRules.exportJSON([invalid]), /상세 제목/);
    assert.throws(() => browserRules.importJSON(JSON.stringify({ version: 1, rules: [invalid] })), /1번째.*상세 제목/);
    const [edited] = browserRules.upsert([invalid], { ...invalid, detailSelector: 'h1' });
    assert.equal(edited.detailSelector, 'h1');
});

test('마이그레이션은 누락 필드만 채우고 중복, 알 수 없는 필드와 유효하지 않은 원본을 보존한다', () => {
    const legacy = ['example.org', {
        url: 'example.org', enabled: false, selector: 'a.title', hideSelector: 'tr', detailSelector: 'h1',
        themeCss: 'a {}', customCss: 'tr {}', legacyField: '보존'
    }, null, { url: 'invalid domain' }];
    const before = plain(legacy);
    const result = rules.migrate(legacy);
    assert.equal(result.length, legacy.length);
    assert.equal(result[0].enabled, true);
    assert.equal(result[0].pattern, '');
    assert.equal(result[0].selector, '');
    for (const [key, value] of Object.entries(legacy[1])) assert.equal(result[1][key], value);
    assert.deepEqual(result.slice(2), legacy.slice(2));
    assert.deepEqual(legacy, before);
    assert.deepEqual(plain(rules.migrate(result)), plain(result));
});

test('최초 원본과 마이그레이션 결과를 함께 저장하고 실패 후 재시도해도 중복 기록하지 않는다', async () => {
    const legacy = ['example.org'];
    const data = { allowedSites: legacy };
    const writes = [];
    let fail = true;
    const local = {
        get: async defaults => ({ ...defaults, ...data }),
        async set(values) {
            if (fail && values.allowedSites) throw new Error('저장 실패');
            writes.push(plain(values));
            Object.assign(data, plain(values));
        }
    };
    const worker = createRules({ chrome: { storage: { local } } });
    await assert.rejects(worker.migrateStorage(), /저장 실패/);
    assert.deepEqual(writes, []);
    assert.deepEqual(data.allowedSites, legacy);
    fail = false;
    assert.equal(await worker.migrateStorage(), true);
    assert.equal(data.siteRulesVersion, 1);
    assert.deepEqual(data.allowedSites, plain(rules.migrate(legacy)));
    data.allowedSites = rules.migrate(['restored.org']);
    assert.equal(await worker.migrateStorage(), false);
    assert.equal(data.allowedSites[0].url, 'restored.org');
    assert.deepEqual(data.allowedSitesBackupV1, legacy);
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0], { siteRulesVersion: 1, allowedSitesBackupV1: legacy, allowedSites: plain(rules.migrate(legacy)) });
    data.siteRulesVersion = 0;
    assert.equal(await worker.migrateStorage(), true);
    assert.deepEqual(data.allowedSitesBackupV1, legacy);
});
