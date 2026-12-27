const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const uiSource = fs.readFileSync(path.join(root, 'book-ui.js'), 'utf8');
const contentSource = fs.readFileSync(path.join(root, 'content.js'), 'utf8');

function extractFunction(name) {
    const match = contentSource.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}`, 'm'));
    assert.ok(match, `${name} 함수가 필요합니다.`);
    return match[0];
}

function createDocument() {
    class Element {
        constructor() {
            this.children = [];
            this.attributes = {};
            this.dataset = {};
            this.listeners = {};
            this.className = '';
            this.classList = {
                contains: name => this.className.split(' ').includes(name),
                toggle: (name, force) => {
                    const enabled = force ?? !this.classList.contains(name);
                    const names = this.className.split(' ').filter(value => value && value !== name);
                    if (enabled) names.push(name);
                    this.className = names.join(' ');
                    return enabled;
                }
            };
        }
        append(...nodes) {
            nodes.forEach(node => {
                node.remove();
                this.children.push(node);
                node.parentNode = this;
            });
        }
        appendChild(node) { this.append(node); return node; }
        remove() {
            if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(node => node !== this);
            this.parentNode = null;
        }
        setAttribute(name, value) { this.attributes[name] = String(value); }
        getAttribute(name) { return this.attributes[name] ?? null; }
        addEventListener(name, listener) { (this.listeners[name] ??= []).push(listener); }
        click() { (this.listeners.click || []).forEach(listener => listener()); }
        change() { (this.listeners.change || []).forEach(listener => listener()); }
        getBoundingClientRect() { return { width: 500, height: 44 }; }
        find(predicate) {
            for (const child of this.children) {
                if (predicate(child)) return child;
                const found = child.find(predicate);
                if (found) return found;
            }
            return null;
        }
        querySelector(selector) { return this.find(node => node.classList.contains(selector.slice(1))); }
    }
    const body = new Element();
    return {
        body,
        createElement: () => new Element(),
        getElementById: id => body.find(node => node.id === id)
    };
}

function createStorage(initial = {}) {
    const values = { ...initial };
    const listeners = [];
    const writes = [];
    const pending = [];
    const notify = (changes, namespace = 'local') => listeners.forEach(listener => listener(changes, namespace));
    return {
        values, writes, notify,
        flush: () => { while (pending.length) notify(pending.shift()); },
        api: {
            local: {
                get(defaults, callback) {
                    callback(Object.fromEntries(Object.entries(defaults).map(([key, value]) => [
                        key, Object.hasOwn(values, key) ? values[key] : value
                    ])));
                },
                set(patch, callback) {
                    writes.push({ ...patch });
                    pending.push(Object.fromEntries(Object.entries(patch).map(([key, newValue]) => [
                        key, { oldValue: values[key], newValue }
                    ])));
                    Object.assign(values, patch);
                    callback();
                }
            },
            onChanged: { addListener: listener => listeners.push(listener) }
        }
    };
}

function createPage(storage) {
    const document = createDocument();
    const motions = [];
    const matchingChanges = [];
    const defaults = contentSource.match(/^const BM_STORAGE_DEFAULTS = .+;$/m)[0];
    const settingKeys = contentSource.match(/const BM_CONTENT_SETTING_KEYS = \[[\s\S]*?\];/)[0];
    const listenerStart = contentSource.lastIndexOf('try {\n    if (isExtensionContextValid()) {\n        chrome.storage.onChanged.addListener');
    assert.ok(listenerStart >= 0);
    const api = vm.runInNewContext(`
        ${defaults}
        ${settingKeys}
        ${uiSource}
        let currentStorageData = {};
        let currentBoardMatching = { enabled: true, label: '?board=books' };
        const isTargetSite = true, isDataLoaded = true;
        let isHideQuickMenu = false;
        let isHideExclude = false, isHideComplete = false, isHideIncomplete = false;
        let isHideTranslate = false, isHideNew = false;
        const createRegistrationCategoryControl = () => document.createElement('button');
        ${['isExtensionContextValid', 'safeStorageGet', 'safeStorageSet', 'injectQuickHidePanel', 'updateQuickHidePanel', 'isBookMatchingEnabled', 'setBookMatchingEnabled'].map(extractFunction).join('\n')}
        ${contentSource.slice(listenerStart)}
        safeStorageGet(BM_STORAGE_DEFAULTS, data => {
            currentStorageData = data;
            isHideQuickMenu = data.hideQuickMenu;
            isHideExclude = data.hideExclude;
            injectQuickHidePanel();
        });
        ({
            refresh: updateQuickHidePanel,
            setMenuHidden: hidden => { isHideQuickMenu = hidden; updateQuickHidePanel(); },
            createDemo: () => BookMatchUI.createHidePanel({}, () => {}, 'demo', true)
        });
    `, {
        document,
        getDefaultEditionKeywords: () => [],
        chrome: { runtime: { id: 'test-extension' }, storage: storage.api },
        LibraryMotion: { resize: panel => motions.push(panel), toggleSwitch() {} },
        debouncedApplyStyles: () => matchingChanges.push(true),
        clearBookMatching: () => matchingChanges.push(false)
    });
    return {
        ...api, document, motions, matchingChanges,
        panel: () => document.getElementById('bm-quick-hide-panel'),
        toggle: () => document.getElementById('bm-qh-toggle-btn').click()
    };
}

function assertCollapsed(page, collapsed) {
    const panel = page.panel();
    assert.equal(panel.classList.contains('is-collapsed'), collapsed);
    assert.equal(panel.querySelector('.bm-qh-heading').getAttribute('aria-hidden'), String(collapsed));
    assert.equal(panel.querySelector('.bm-qh-body').inert, collapsed);
    assert.equal(panel.querySelector('.bm-qh-body').getAttribute('aria-hidden'), String(collapsed));
    const toggle = panel.querySelector('.bm-qh-toggle-btn');
    assert.equal(toggle.textContent, collapsed ? '+' : '−');
    assert.equal(toggle.getAttribute('aria-expanded'), String(!collapsed));
    assert.equal(toggle.getAttribute('aria-label'), collapsed ? '게시물 숨김 펼치기' : '게시물 숨김 접기');
    assert.equal(toggle.title, toggle.getAttribute('aria-label'));
}

test('접기와 펼치기를 저장하고 새 페이지에서도 마지막 상태와 접근성 속성을 복원한다', () => {
    const storage = createStorage({ hideExclude: true });
    const first = createPage(storage);
    assertCollapsed(first, false);
    first.toggle();
    assertCollapsed(first, true);
    assert.deepEqual(storage.writes, [{ quickHidePanelCollapsed: true }]);
    assert.equal(storage.values.hideExclude, true);
    first.refresh();
    assertCollapsed(first, true);
    assert.equal(first.motions.length, 1);
    storage.flush();

    const reloaded = createPage(storage);
    assertCollapsed(reloaded, true);
    assert.equal(reloaded.document.getElementById('bm-qh-exclude').checked, true);
    assert.equal(reloaded.motions.length, 0, '복원 시에는 펼침 애니메이션을 실행하지 않습니다.');
    reloaded.toggle();
    storage.flush();
    assertCollapsed(first, false);
    assertCollapsed(createPage(storage), false);
    assert.deepEqual(storage.writes, [{ quickHidePanelCollapsed: true }, { quickHidePanelCollapsed: false }]);
    assert.deepEqual(first.matchingChanges, [], '접기 상태 변경은 매칭을 다시 실행하지 않습니다.');
});

test('매칭 토글은 접힌 상태에서도 독립 저장하고 새 페이지 및 다른 탭에 반영한다', () => {
    const storage = createStorage({ hideExclude: true, quickHidePanelCollapsed: true });
    const first = createPage(storage);
    const second = createPage(storage);
    const input = first.document.getElementById('bm-qh-matching');
    assert.equal(input.checked, true);
    assert.equal(input.getAttribute('role'), 'switch');
    assert.equal(input.getAttribute('aria-label'), '전체 매칭');
    input.checked = false;
    input.change();
    assert.deepEqual(first.matchingChanges, [false], '매칭 해제는 저장 이벤트 전에 즉시 적용합니다.');
    storage.flush();
    assert.equal(second.document.getElementById('bm-qh-matching').checked, false);
    assert.equal(createPage(storage).document.getElementById('bm-qh-matching').checked, false);
    assertCollapsed(first, true);
    assert.equal(storage.values.hideExclude, true);
    assert.deepEqual(storage.writes, [{ matchingEnabled: false }]);
    assert.deepEqual(first.matchingChanges, [false], '저장 이벤트는 매칭 해제를 중복 실행하지 않습니다.');

    input.checked = true;
    input.change();
    storage.flush();
    assert.equal(second.document.getElementById('bm-qh-matching').checked, true);
    assert.equal(createPage(storage).document.getElementById('bm-qh-matching').checked, true);
    assert.deepEqual(first.matchingChanges, [false, true]);
    assertCollapsed(first, true);
});

test('매칭 설정을 삭제하면 기본 켜짐 상태로 복원한다', () => {
    const storage = createStorage({ matchingEnabled: false });
    const page = createPage(storage);
    storage.notify({ matchingEnabled: {} }, 'sync');
    assert.equal(page.document.getElementById('bm-qh-matching').checked, false);
    storage.notify({ matchingEnabled: {} });
    assert.equal(page.document.getElementById('bm-qh-matching').checked, true);
    assert.deepEqual(page.matchingChanges, [true]);
    assert.deepEqual(storage.writes, []);
});

test('매칭을 끄면 목록·상세 처리와 예약 프레임을 중지하고 다운로드와 사이트 처리는 유지한다', () => {
    const calls = [];
    const frame = vm.runInNewContext(`
        const currentStorageData = { matchingEnabled: false };
        const currentBoardMatching = null;
        const isDataLoaded = true, isTargetSite = true, isAllowedBoard = false;
        const globalDetailSelector = 'h1', globalTargetSelector = 'a';
        const globalAllowedDLs = ['gofile'], cachedBookList = [];
        const activeConfig = { url: 'library.example', customJS: () => calls.push('custom') };
        const customRule = null;
        const currentBoardUrl = 'https://library.example', useGalleryByDefault = false;
        let applyStylesFrame = 123;
        ${extractFunction('isBookMatchingEnabled')}
        ${extractFunction('applyStyles')}
        applyStyles();
        applyStylesFrame;
    `, {
        calls,
        boardGallery: { refresh: byDefault => calls.push(['board', byDefault]) },
        SiteTargets: { refreshHidden: () => calls.push('visibility') },
        window: { location: { hostname: 'library.example', href: 'https://library.example' } },
        document: { readyState: 'complete', querySelectorAll: () => assert.fail('상세 매칭을 조회하면 안 됩니다.') },
        isExtensionContextValid: () => true,
        injectDirectDownloadButtons: () => calls.push('downloads'),
        processUselessComments: () => calls.push('comments'),
        getGlobalTargetElements: () => assert.fail('목록 매칭을 조회하면 안 됩니다.'),
        requestAnimationFrame: () => assert.fail('매칭 프레임을 다시 예약하면 안 됩니다.'),
        cancelAnimationFrame: value => calls.push(['cancel', value])
    });
    assert.equal(frame, null);
    assert.deepEqual(calls, ['custom', 'downloads', ['cancel', 123], 'comments', ['board', false], 'visibility']);
});

test('패널 제거 후 재생성해도 저장 이벤트를 기다리지 않고 접기 상태를 유지한다', () => {
    const page = createPage(createStorage());
    page.toggle();
    page.setMenuHidden(true);
    assert.equal(page.panel(), null);
    page.setMenuHidden(false);
    assertCollapsed(page, true);
});

test('다른 탭의 접기 상태와 설정 삭제를 반영하며 local 이외의 변경은 무시한다', () => {
    const storage = createStorage();
    const first = createPage(storage);
    const second = createPage(storage);
    first.toggle();
    storage.flush();
    assertCollapsed(second, true);
    storage.notify({ quickHidePanelCollapsed: { newValue: false } }, 'sync');
    assertCollapsed(second, true);
    storage.notify({ quickHidePanelCollapsed: {} });
    assertCollapsed(first, false);
    assertCollapsed(second, false);
    assert.equal(storage.writes.length, 1, '복원과 탭 간 동기화는 추가 저장을 발생시키지 않습니다.');
});

test('저장값이 없거나 boolean이 아니면 펼쳐두고 도움말 체험은 저장소를 변경하지 않는다', () => {
    for (const value of [undefined, null, false, 'true', 1]) {
        const storage = createStorage({ quickHidePanelCollapsed: value });
        const page = createPage(storage);
        assertCollapsed(page, false);
        const demo = page.createDemo();
        demo.querySelector('.bm-qh-toggle-btn').click();
        assert.equal(demo.classList.contains('is-collapsed'), true);
        assert.deepEqual(storage.writes, []);
    }
});
