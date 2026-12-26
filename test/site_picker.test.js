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

test('마우스로 사이트 규칙을 만들고 검토한다', {
    skip: !browserPath && 'CHROME_BIN에 Chromium 실행 파일을 지정하세요.'
}, async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'site-picker-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    const script = ['site-rules.js', 'site-targets.js', 'site-picker.js']
        .map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n');
    fs.writeFileSync(path.join(directory, 'test.js'), `${script}
        ${runPickerTests.toString()}
        runPickerTests().then(results => {
            const output = document.createElement('pre');
            output.id = 'results';
            output.textContent = JSON.stringify(results);
            document.body.replaceChildren(output);
        });
    `);
    const page = path.join(directory, 'test.html');
    fs.writeFileSync(page, '<!doctype html><html lang="ko"><meta charset="utf-8"><body><script src="test.js"></script></body></html>');
    const browser = spawnSync(browserPath, [
        '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        '--disable-background-networking', '--disable-component-update', '--disable-extensions',
        `--user-data-dir=${path.join(directory, 'profile')}`, '--window-size=1200,800', '--dump-dom', pathToFileURL(page).href
    ], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(browser.error);
    assert.equal(browser.status, 0, browser.stderr);
    const match = browser.stdout.match(/<pre id="results">([\s\S]*?)<\/pre>/);
    assert.ok(match, browser.stderr + browser.stdout);
    const results = JSON.parse(match[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
    assert.equal(results.length, 28);
    for (const result of results) await t.test(result.name, () => assert.equal(result.ok, true, result.error));
});

async function runPickerTests() {
    const results = [];
    const rule = { url: 'board.example.org', pattern: '/books*' };
    const attachShadow = Element.prototype.attachShadow;
    let panel, candidate, saved;
    Element.prototype.attachShadow = function(options) {
        panel = attachShadow.call(this, options);
        return panel;
    };
    const find = css => document.querySelector(css);
    const action = name => panel.querySelector(`[data-action="${name}"]`);
    const start = options => SitePicker.open({
        rule, ...options,
        preview(next) {
            candidate = next;
            const { titles, details, items } = SiteTargets.collect(next, { fallback: false, gallery: true });
            return {
                titles, details, rows: [...items.keys()], thumbs: [...items.values()].map(item => item.thumb).filter(Boolean),
                matched: 2, upgrades: 1, examples: titles.map(element => element.textContent.trim())
            };
        },
        save: options?.save || (async next => { saved.push(next); })
    });
    function assert(condition, message) {
        if (!condition) throw new Error(message);
    }
    async function check(name, html, run) {
        document.body.innerHTML = html;
        candidate = null;
        saved = [];
        try {
            await run();
            results.push({ name, ok: true });
        } catch (error) {
            results.push({ name, ok: false, error: error.stack });
        } finally {
            SitePicker.close();
        }
    }

    const rows = ['달빛 도서관', '산책자의 기록', '봄날의 정원'].map((name, index) => `<tr id="post-${index + 1000}" class="post ${index ? 'even' : 'selected'}">
        <td><img class="avatar"><a href="#author">작성자</a></td>
        <td class="subject:cell"><img class="cover"><a href="#post${index}" class="css-abc123 ${index ? 'visited' : 'active'}"><span>${name}</span></a><small class="comments">3</small></td>
    </tr>`).join('');
    const table = `<nav><a href="#menu">메뉴</a></nav><table id="board:books"><tbody>${rows}</tbody></table>`;
    await check('제목을 클릭하면 같은 열의 글과 표지, 링크만 감지하고 저장 전 확인한다', table, async () => {
        const original = document.body.innerHTML;
        const sample = find('td span');
        let clicked = false;
        sample.addEventListener('click', () => { clicked = true; });
        start();
        sample.click();
        assert(!clicked && candidate, '페이지의 클릭 동작을 막지 못했습니다.');
        const { items } = SiteTargets.collect(candidate, { gallery: true });
        assert(items.size === 3 && [...items.values()].every(item => item.thumb?.className === 'cover'
            && item.title === item.link && item.link.hash.startsWith('#post')), JSON.stringify(candidate));
        assert(!/css-|post-1000|selected|active/.test(candidate.selector), '임시 상태가 규칙에 포함되었습니다.');
        assert(panel.querySelectorAll('.highlight').length === 3 && panel.querySelector('.stats').textContent.includes('2소장 매칭'), '강조와 매칭 건수가 잘못되었습니다.');
        assert(!saved.length && !rule.selector && !find('#bm-site-picker').shadowRoot, '저장 전 원본 설정이 바뀌거나 미리보기가 공개되었습니다.');
        action('save').click();
        await Promise.resolve();
        assert(saved.length === 1 && saved[0].pattern === rule.pattern && !find('#bm-site-picker'), '선택한 규칙을 한 번만 저장해야 합니다.');
        assert(document.body.innerHTML === original, '기존 문서가 변경되었습니다.');
        sample.click();
        assert(clicked, '마법사가 닫힌 후에도 클릭이 차단됩니다.');
    });
    await check('두 번째 예시로 다른 클래스의 제목도 찾고 상세 제목과 제외 영역을 별도로 고른다', `
        <ul class="board"><li><a class="featured" href="#a">도서 하나</a><small>댓글 3</small></li>
        <li><a class="regular" href="#b">도서 둘</a><small>댓글 1</small></li></ul><article><h1>도서 하나</h1></article>`, () => {
        start({ element: find('li a') });
        action('sample').click();
        find('li:last-child a').click();
        assert(document.querySelectorAll(candidate.selector).length === 2 && document.querySelectorAll(candidate.linkSelector).length === 2, '추가한 예시가 포함되지 않았습니다.');
        panel.querySelector('[data-field="excludeSelector"]').click();
        find('li small').click();
        panel.querySelector('[data-field="detailSelector"]').click();
        find('h1').click();
        assert(document.querySelectorAll(candidate.excludeSelector).length === 2 && find(candidate.detailSelector) === find('h1'), JSON.stringify(candidate));
        action('cancel').click();
        assert(!saved.length, '취소한 규칙이 저장되었습니다.');
    });
    await check('클래스가 없는 제목 열과 메뉴가 섞인 표를 구분하고 공지만 제외한다', `
        <table><tbody><tr><td><a href="#other">다른 목록</a></td></tr></tbody></table>
        <table><tbody>${['공지', '본문', '다음'].map((text, index) => `<tr class="${index ? '' : 'notice'}">
            <td><a href="#author">작가</a></td><td><a href="#title">${text}</a></td></tr>`).join('')}</tbody></table>`, () => {
        start({ element: find('tr:nth-child(2) td:last-child a') });
        assert(document.querySelectorAll(candidate.selector).length === 3, JSON.stringify(candidate));
        panel.querySelector('[data-field="excludeSelector"]').click();
        find('.notice td:last-child a').click();
        const titles = SiteTargets.collect(candidate).titles;
        assert(titles.length === 2 && titles.every(title => title.hash === '#title'), JSON.stringify(candidate));
    });
    await check('같은 클래스를 쓰는 목록과 페이지 이동 상자 중 클릭한 상자만 제외한다', `
        <section id="board"><div class="box"><a>봄</a><a>여름</a></div>
        <div class="box"><a href="?p=1">1</a><a href="?p=2">2</a></div></section>`, () => {
        const target = find('.box:last-child');
        start({ field: 'excludeSelector', rule: { ...rule, selector: '.box a' }, element: target });
        const excluded = document.querySelectorAll(candidate.excludeSelector);
        assert(excluded.length === 1 && excluded[0] === target, candidate.excludeSelector);
        assert(panel.querySelectorAll('.highlight').length === 1 && panel.querySelector('.highlight.excluded'), '목록까지 강조되었습니다.');
        assert(panel.querySelector('.stats').textContent.includes('2남은 제목') && !panel.querySelector('.examples'), '남은 제목 표시가 잘못되었습니다.');
        assert(getComputedStyle(panel.querySelector('.highlight.excluded')).outlineStyle === 'dashed', '제외 표시가 점선이 아닙니다.');
    });
    await check('페이지 번호 안쪽의 아이콘을 눌러도 같은 모양의 다른 페이지 이동 목록은 선택하지 않는다', `
        <div id="books"><ul class="list"><li><a href="/post/2">책</a></li></ul>
        <ul class="list" aria-label="페이지 이동"><li><a href="?page=1">1</a></li>
        <li><a href="?page=2" aria-label="다음 페이지 이동"><span>다음</span></a></li></ul>
        <ul class="list" aria-label="페이지 이동"><li><a href="?page=2">2</a></li></ul></div>`, () => {
        start({ field: 'excludeSelector', rule: { ...rule, selector: 'li a', hideSelector: 'li' }, element: find('span') });
        const excluded = document.querySelectorAll(candidate.excludeSelector);
        assert(excluded.length === 1 && excluded[0] === find('span').closest('ul'), candidate.excludeSelector);
        assert(SiteTargets.collect(candidate).titles.length === 1, '목록의 글이 제외되었습니다.');
    });
    await check('현재 페이지가 표시된 번호 묶음은 자동으로 거르고 숫자 제목은 유지한다', `
        <div><a href="/books/1">1984</a><a href="/books/2">2001</a></div>
        <div><a href="?page=1">1</a><strong aria-current="page">2</strong><a href="?page=3">3</a></div>`, () => {
        const titles = SiteTargets.collect(rule).titles;
        assert(titles.length === 2 && titles.every(title => title.closest('div:first-child')), '숫자로 된 제목과 페이지 번호를 구분하지 못했습니다.');
        start({ field: 'excludeSelector', rule: { ...rule, selector: 'a' }, element: find('strong') });
        assert(find(candidate.excludeSelector) === find('strong').parentElement, '현재 페이지만 선택되었습니다.');
    });
    await check('페이지 표시가 없는 링크도 번호와 주소가 일치하는 묶음만 제외한다', `
        <div><a href="?no=12&amp;page=1">1984</a><a href="?no=15&amp;page=1">2001</a></div>
        <div><a href="?page=11">11</a><a href="?page=12">12</a></div>`, () => {
        const box = find('div:last-child');
        assert(SiteTargets.collect(rule).titles.map(title => title.textContent).join() === '1984,2001', '숫자 제목 또는 페이지 링크를 잘못 분류했습니다.');
        start({ field: 'excludeSelector', rule: { ...rule, selector: 'a' }, element: box.firstChild });
        assert(find(candidate.excludeSelector) === box, '번호 묶음을 찾지 못했습니다.');
        panel.querySelector('[data-field="selector"]').click();
        action('back').click();
        assert(panel.querySelectorAll('.highlight.excluded').length === 1, '되돌리기 후 제외 영역을 표시하지 않았습니다.');
        box.innerHTML = '<a href="/post/3">새 게시물</a>';
        assert(!box.matches(candidate.excludeSelector), '번호 묶음 자리에 나타난 게시물까지 제외됩니다.');
    });
    await check('모든 게시물 제목을 제외하는 선택은 거부하고 댓글 수만 다시 선택할 수 있다', `
        <ul class="board"><li><a>첫째</a><small>3</small></li><li><a>둘째</a><small>7</small></li></ul>`, () => {
        start({ field: 'excludeSelector', rule: { ...rule, selector: 'li a', hideSelector: 'li' }, element: find('li a') });
        assert(!action('save') && panel.querySelector('[role=alert]').textContent.includes('모든 목록 제목'), '목록 전체 제외를 막지 못했습니다.');
        find('li small').click();
        assert(panel.querySelectorAll('.highlight.excluded').length === 2 && SiteTargets.collect(candidate).titles.length === 2, '댓글 수만 제외되지 않았습니다.');
    });
    const titlePage = `
        <ul class="news"><li><a class="headline" href="#news"><strong>새 소식</strong></a></li></ul>
        <section class="cards"><article><img class="cover"><a href="#a" class="featured">가을</a></article>
        <article><img class="cover"><a href="#b" class="regular">겨울</a></article></section>
        <div id="recent"><h3 class="latest">최근 소식</h3></div>`;
    const titleRule = { ...rule, selector: '.news a', detailSelector: 'h1', excludeSelector: '.notice' };
    const titleButtons = () => panel.querySelectorAll('[data-action="remove-title"]');
    await check('기존 제목에 다른 구조의 제목을 연달아 추가하고 가운데 항목만 삭제한다', titlePage, async () => {
        start({ rule: titleRule });
        assert(action('manage-titles'), '기존 목록 제목 관리가 없습니다.');
        find('.featured').click();
        action('add-title').click();
        find('.latest').click();
        const parts = SiteRules.splitSelectors(candidate.selector);
        assert(parts.length === 3 && parts[0] === '.news a' && find(parts[1]) === find('.featured') && find(parts[2]) === find('.latest'), candidate.selector);
        assert(titleButtons().length === 3 && !saved.length && titleRule.selector === '.news a', '저장 전에 기존 항목이 변경되었습니다.');
        assert([...panel.querySelectorAll('.highlight')].map(mark => mark.dataset.number).join() === '1,2,3', '목록 제목 번호가 일치하지 않습니다.');
        titleButtons()[1].click();
        assert(candidate.selector === parts[0] + ', ' + parts[2] && !candidate.thumbSelector, '삭제한 항목의 자동 감지 결과가 남았거나 다른 항목까지 삭제되었습니다.');
        action('save').click();
        await Promise.resolve();
        assert(saved.length === 1 && saved[0].selector === candidate.selector && saved[0].excludeSelector === '.notice' && saved[0].detailSelector === 'h1', '저장한 다른 규칙이 바뀌었습니다.');
    });
    await check('기존 항목은 유지하고 방금 추가한 항목만 예시로 보정하거나 다시 선택한다', titlePage, () => {
        start({ rule: titleRule, element: find('.featured') });
        action('sample').click();
        find('.regular').click();
        const [first, corrected] = SiteRules.splitSelectors(candidate.selector);
        assert(first === '.news a' && document.querySelectorAll(corrected).length === 2 && titleButtons().length === 2, candidate.selector);
        assert(SiteTargets.collect(candidate, { gallery: true }).items.size === 3, '기존 게시물이나 보정한 제목의 게시물 영역이 사라졌습니다.');
        action('retry').click();
        find('.latest').click();
        assert(titleButtons().length === 2 && find('.headline').matches(candidate.selector) && find('.latest').matches(candidate.selector)
            && !find('.regular').matches(candidate.selector), '다시 선택이 다른 항목까지 바꿨습니다.');
        action('cancel').click();
        assert(!saved.length && titleRule.selector === '.news a', '취소한 선택이 반영되었습니다.');
    });
    await check('한 번에 추가한 구조가 다른 두 목록의 게시물과 링크를 함께 자동 감지한다', titlePage, () => {
        start({ element: find('.headline') });
        panel.querySelector('[data-field="selector"]').click();
        find('.featured').click();
        const { items } = SiteTargets.collect(candidate, { gallery: true });
        assert(items.size === 2 && items.get(find('li')).link === find('.headline')
            && items.get(find('article')).thumb === find('.cover'), JSON.stringify(candidate));
        titleButtons()[0].click();
        assert(!find('li').matches(candidate.hideSelector) && find('article').matches(candidate.hideSelector)
            && find(candidate.linkSelector) === find('.featured'), '자동 감지한 다른 목록 설정이 함께 삭제되었습니다.');
    });
    await check('직접 지정한 게시물 범위를 바꾸지 않고 그 밖의 제목을 안내한다', titlePage, () => {
        const custom = { ...titleRule, hideSelector: '.news li', linkSelector: '.news a', thumbSelector: '.news img' };
        start({ rule: custom, element: find('.featured') });
        assert(SiteTargets.collect(candidate).titles.length === 2 && panel.textContent.includes('게시물 영역 밖의 제목이 1개'), '게시물 범위를 벗어난 제목을 안내하지 않습니다.');
        for (const name of ['hideSelector', 'linkSelector', 'thumbSelector']) {
            assert(candidate[name] === custom[name], name + '을 덮어썼습니다.');
        }
        titleButtons()[1].click();
        assert(candidate.selector === custom.selector && !panel.textContent.includes('게시물 영역 밖'), '삭제한 항목의 안내가 남았습니다.');
    });
    await check('복합 선택자와 현재 없는 목록 제목을 각각 삭제하고 마지막 삭제 시 자동 탐색을 안내한다', titlePage, async () => {
        const original = { ...titleRule, selector: ':is(.news, .top) a, [title="a,b"], .cards a', hideSelector: 'li, article' };
        start({ rule: original });
        action('manage-titles').click();
        assert(titleButtons().length === 3 && panel.querySelectorAll('[data-action="show-title"]')[1].disabled, '다른 페이지의 제목 또는 복합 선택자를 처리하지 못했습니다.');
        titleButtons()[1].click();
        assert(candidate.selector === ':is(.news, .top) a, .cards a', candidate.selector);
        titleButtons()[0].click();
        titleButtons()[0].click();
        assert(!candidate.selector && action('add-title') && panel.querySelector('[role=status]').textContent.includes('자동'), '마지막 삭제 안내가 없습니다.');
        action('save').click();
        await Promise.resolve();
        assert(saved[0].selector === '' && saved[0].hideSelector === original.hideSelector && saved[0].excludeSelector === original.excludeSelector, '직접 등록한 설정을 손상했습니다.');
    });
    await check('중복 제목과 제외된 제목을 구분하여 실제 매칭 수만 표시한다', titlePage, () => {
        start({ rule: { ...titleRule, selector: '.news strong, .cards a', excludeSelector: '.regular' }, element: find('.headline') });
        assert(titleButtons().length === 2 && panel.querySelector('[role=status]').textContent.includes('중복'), '제목 태그를 감싼 링크가 중복 등록되었습니다.');
        assert(panel.querySelectorAll('.highlight').length === 2 && panel.querySelectorAll('[data-action="show-title"]')[1].textContent.includes('1곳'), '제외된 제목이 미리보기에 포함됐습니다.');
        action('add-title').click();
        find('.featured').click();
        assert(titleButtons().length === 2 && candidate.selector === '.news strong, .cards a', '같은 제목을 다시 추가했습니다.');
    });

    await check('머리글을 선택하면 클래스 없는 표의 같은 열만 숨기고 갤러리 링크와 병합 공지는 무시한다', `
        <table><thead><tr><th>제목</th><th>조회수</th></tr></thead><tbody>
        <tr><td colspan="2">안내</td></tr>
        <tr><td><a>도서 하나</a></td><td>16</td></tr><tr><td><a>도서 둘</a></td><td>23</td></tr>
        </tbody></table><table><tbody><tr><td>다른 글</td><td>15</td></tr></tbody></table>`, () => {
        start({ rule: { ...rule, selector: 'td a' }, field: 'hiddenSelector', element: find('th:last-child') });
        assert(candidate && SiteRules.splitSelectors(candidate.hiddenSelector).length === 1, '열을 한 항목으로 저장하지 못했습니다.');
        const row = find('tbody tr:nth-child(2)');
        row.insertAdjacentHTML('beforeend', '<a class="bm-gallery-frame"></a>');
        const targets = SiteTargets.hiddenElements(candidate.hiddenSelector);
        assert(targets.length === 3 && targets.includes(find('th:last-child')) && targets.includes(row.cells[1]), candidate.hiddenSelector);
        assert(panel.querySelectorAll('.highlight.conceal').length === 3, '숨긴 열 외에 제목까지 강조했습니다.');
        action('add-hidden').click();
        row.cells[1].click();
        assert(panel.querySelector('[role=alert]').textContent.includes('이미 숨긴'), '같은 열이 중복 추가되었습니다.');
    });
    await check('반복되는 작성자만 숨기고 조회수와 제목을 유지하며 개별 삭제와 취소를 처리한다', `
        <ul class="posts"><li><strong>겨울</strong><span class="meta"><b>작가1</b><em>조회 7</em></span></li>
        <li><strong>여름</strong><span class="meta"><b>작가2</b><em>조회 8</em></span></li></ul>`, async () => {
        const configured = { ...rule, selector: 'strong', hideSelector: '.posts li', hiddenSelector: '.meta em', excludeSelector: '.ad' };
        start({ rule: configured, field: 'hiddenSelector', element: find('.meta b') });
        assert(SiteTargets.hiddenElements(candidate.hiddenSelector).length === 4 && SiteTargets.collect(candidate).titles.length === 2, '글별로 두 항목을 숨기지 못했습니다.');
        action('remove-hidden').click();
        const authors = SiteTargets.hiddenElements(candidate.hiddenSelector);
        assert(authors.length === 2 && authors.every(node => node.matches('b')) && candidate.excludeSelector === '.ad', '작성자 외의 항목을 숨깁니다.');
        action('preview-hidden').click();
        assert(authors.every(node => node.hasAttribute('data-bm-element-hidden')), '임시 숨김이 적용되지 않았습니다.');
        action('cancel').click();
        assert(!find('[data-bm-element-hidden]') && !saved.length && configured.hiddenSelector === '.meta em', '미리보기 취소 후 임시 숨김이 남았습니다.');
        start({ rule: configured, field: 'hiddenSelector' });
        action('manage-hidden').click();
        action('remove-hidden').click();
        action('save').click();
        await Promise.resolve();
        assert(saved.length === 1 && !saved[0].hiddenSelector && saved[0].hideSelector === '.posts li', '마지막 숨김 항목 해제를 저장하지 못했습니다.');
    });
    await check('수동 숨김 선택자가 편집기나 문서 전체를 가리지 않고 테스트 종료 후 기존 규칙으로 돌아간다', `
        <main><div id="bm-quick-dock"><span>퀵 메뉴</span></div><span class="author">작가</span><em>조회</em></main>`, () => {
        SiteTargets.setHidden('em');
        try {
            start({ testOnly: true, rule: { ...rule, hiddenSelector: 'html, body, main, #bm-site-picker, #bm-quick-dock, span' } });
            assert(document.querySelectorAll('[data-bm-element-hidden]').length === 1 && find('.author').hasAttribute('data-bm-element-hidden'), '페이지나 퀵 메뉴까지 숨겨졌습니다.');
            action('cancel').click();
            assert(find('em').hasAttribute('data-bm-element-hidden') && !find('.author').hasAttribute('data-bm-element-hidden'), '테스트 후 기존 규칙이 복원되지 않았습니다.');
        } finally {
            SitePicker.close();
            SiteTargets.setHidden('');
        }
    });

    const exclusionPage = `
        <ul class="books">
            <li class="notice"><a>공지</a></li><li class="post ad"><a>광고</a></li>
            <li class="post"><a class="subject">책 제목 <small class="comments">댓글 3</small></a></li>
        </ul>
        <div class="pagination"><a href="?page=2">2</a></div>`;
    const baseRule = { ...rule, selector: 'li a', hideSelector: 'li', excludeSelector: '.notice' };
    const removeButtons = () => panel.querySelectorAll('[data-action="remove-exclusion"]');
    await check('기존 제외에 여러 항목을 연달아 추가하고 가운데 항목만 삭제해 저장한다', exclusionPage, async () => {
        start({ field: 'excludeSelector', rule: baseRule });
        assert(action('manage-exclusions'), '기존 제외 영역 관리가 없습니다.');
        find('.ad a').click();
        assert(removeButtons().length === 2 && panel.querySelectorAll('.highlight.excluded').length === 2, '첫 추가가 기존 제외를 덮어썼습니다.');
        action('add-exclusion').click();
        find('.pagination a').click();
        action('add-exclusion').click();
        find('.comments').click();
        const parts = SiteRules.splitSelectors(candidate.excludeSelector);
        assert(parts.length === 4 && parts[0] === '.notice' && find(parts[2]) === find('.pagination') && find(parts[3]) === find('.comments'), JSON.stringify(parts));
        assert([...panel.querySelectorAll('.highlight.excluded')].map(box => box.dataset.number).join() === '1,2,3,4', '번호가 목록과 일치하지 않습니다.');
        assert(!saved.length && baseRule.excludeSelector === '.notice', '저장 전에 원본을 바꿨습니다.');
        removeButtons()[1].click();
        assert(SiteTargets.collect(candidate).titles.length === 2 && removeButtons().length === 3, '삭제한 광고가 매칭에 복원되지 않았습니다.');
        assert(!find('.ad').matches(candidate.excludeSelector) && find('.pagination').matches(candidate.excludeSelector), '다른 제외 영역이 사라졌습니다.');
        action('save').click();
        await Promise.resolve();
        assert(saved.length === 1 && saved[0].excludeSelector === SiteRules.joinSelectors([parts[0], parts[2], parts[3]]), '변경된 목록을 저장하지 못했습니다.');
    });
    await check('복합 선택자와 현재 없는 제외 영역도 각각 삭제하고 마지막 항목을 비워 저장한다', exclusionPage, async () => {
        const original = ':is(.notice, .ad), [data-slot="a,b"], div:has(> a, > li > a)';
        start({ field: 'excludeSelector', rule: { ...baseRule, excludeSelector: original } });
        action('manage-exclusions').click();
        assert(removeButtons().length === 3 && panel.querySelectorAll('[data-action="show-exclusion"]')[1].disabled, '현재 없는 항목이 누락되었거나 복합 선택자가 분리되었습니다.');
        removeButtons()[1].click();
        assert(candidate.excludeSelector === ':is(.notice, .ad), div:has(> a, > li > a)', candidate.excludeSelector);
        removeButtons()[0].click();
        removeButtons()[0].click();
        assert(candidate.excludeSelector === '' && !panel.querySelector('.highlight') && !action('save').disabled, '마지막 항목이 해제되지 않았습니다.');
        assert(SiteTargets.collect(candidate).titles.length === 3, '제외 해제 후 제목이 복원되지 않았습니다.');
        action('save').click();
        await Promise.resolve();
        assert(saved[0].excludeSelector === '' && saved[0].selector === 'li a', '빈 제외 목록이 저장되지 않았습니다.');
    });
    await check('중복 선택과 합쳐서 전체 제목을 제외하는 선택은 거부한다', exclusionPage, () => {
        start({ field: 'excludeSelector', rule: baseRule, element: find('.notice a') });
        assert(!candidate && panel.querySelector('[role=alert]').textContent.includes('이미 제외'), '기존 영역이 다른 CSS로 중복 등록되었습니다.');
        find('.ad a').click();
        action('add-exclusion').click();
        find('li:last-child a').click();
        assert(!action('save') && panel.querySelector('[role=alert]').textContent.includes('모든 목록 제목'), '누적된 제외 규칙으로 전체 목록이 사라집니다.');
        action('back').click();
        assert(removeButtons().length === 2 && SiteTargets.collect(candidate).titles.length === 1, '돌아가기 후 기존 선택이 사라졌습니다.');
    });
    await check('목록 제목 선택을 거쳐 제외 영역을 추가한 뒤 삭제를 취소해도 원본을 보존한다', exclusionPage, () => {
        start({ rule: baseRule, element: find('li:last-child a') });
        panel.querySelector('[data-field="excludeSelector"]').click();
        find('.pagination a').click();
        assert(removeButtons().length === 2, '목록 제목 선택 중 기존 제외 영역이 초기화되었습니다.');
        removeButtons()[0].click();
        action('cancel').click();
        assert(!saved.length && baseRule.excludeSelector === '.notice', '취소한 삭제가 반영되었습니다.');
    });
    for (const [label, first, second] of [
        ['게시물 경로', '/post/123', '/post/456'],
        ['게시물 쿼리 키', '?wr_id=123', '?user=private&wr_id=456']
    ]) {
        const author = '<a class="link" href="/profile/private">작성자</a>';
        await check(`${label}로 순서가 바뀌는 작성자 링크를 구분하고 주소 값은 저장하지 않는다`, `
            <ul><li>${author}<a class="link" href="${first}">한 권</a></li>
            <li><a class="link" href="${second}">두 권</a>${author}</li></ul>`, () => {
            start({ element: find('li:first-child a:last-child') });
            action('sample').click();
            find('li:last-child a:first-child').click();
            for (const css of [candidate.selector, candidate.linkSelector]) {
                const selected = [...document.querySelectorAll(css)];
                assert(selected.length === 2 && selected.every(node => node.textContent !== '작성자'), css);
                assert(!/123|456|user|private|nth-of-type/.test(css), css);
            }
        });
    }
    await check('게시물 전체가 하나의 링크여도 제목만 찾아 연결하고 표지를 직접 재선택한다', `
        <div class="results">${['첫째', '둘째'].map(text => `<a href="#item" class="post">
            <img class="cover"><img class="other"><strong>${text}</strong><time>오늘</time></a>`).join('')}</div>`, () => {
        start({ element: find('strong') });
        panel.querySelector('[data-field="thumbSelector"]').click();
        find('.other').click();
        const { items } = SiteTargets.collect(candidate, { gallery: true });
        assert(items.size === 2 && [...items.values()].every(item => item.title.matches('strong')
            && item.link.hash === '#item' && item.thumb.matches('.other')), JSON.stringify(candidate));
    });
    await check('페이지 전체와 메뉴는 거부하고 Esc와 다시 선택으로 기존 강조를 정리한다', table, () => {
        start({ element: document.body });
        find('nav a').click();
        assert(!candidate && panel.querySelector('[role=alert]').textContent, '메뉴가 제목으로 저장될 수 있습니다.');
        find('td span').click();
        action('retry').click();
        assert(!panel.querySelector('.highlight'), '다시 선택할 때 강조가 남았습니다.');
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        assert(!find('#bm-site-picker') && !saved.length, 'Esc 취소에 실패했습니다.');
    });
    await check('기본 사이트는 상세 제목과 요소 숨기기만 지정하며 특수문자가 있는 ID를 보존한다', '<article><h1 id="page:title"><span>상세 제목</span></h1></article>', () => {
        const element = find('h1 span');
        assert(find(SitePicker.detailSelector(element)) === find('h1'), '상세 선택자 추출에 실패했습니다.');
        start({ builtin: true, element });
        assert(!candidate.selector && find(candidate.detailSelector) === find('h1')
            && [...panel.querySelectorAll('[data-field]')].map(button => button.dataset.field).join() === 'detailSelector,hiddenSelector', '기본 기능의 다른 요소를 변경할 수 있습니다.');
    });
    await check('미리보기 전용은 저장할 수 없고 제목을 HTML로 실행하지 않는다', '<ul><li><a>&lt;img src=x&gt;</a></li></ul>', () => {
        start({ testOnly: true, rule: { ...rule, selector: 'li a' } });
        assert(!action('save') && !panel.querySelector('[data-field]'), '미리보기 전용 화면에 편집 기능이 있습니다.');
        assert(!panel.querySelector('img') && panel.textContent.includes('<img src=x>'), '예시 제목이 마크업으로 처리되었습니다.');
        find('li a').textContent = '새 제목';
        action('refresh').click();
        assert(panel.textContent.includes('새 제목'), '바뀐 제목이 반영되지 않았습니다.');
    });
    await check('저장 오류를 표시하고 선택을 보존하여 다시 저장할 수 있다', table, async () => {
        start({ element: find('td span'), save: async () => { throw new Error('저장 실패'); } });
        action('save').click();
        await Promise.resolve();
        assert(panel.textContent.includes('저장 실패') && !action('save').disabled && candidate.selector, '저장 실패 후 재시도가 불가능합니다.');
    });
    return results;
}
