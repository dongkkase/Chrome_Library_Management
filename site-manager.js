'use strict';

const SiteManager = (() => {
    const fields = [
        ['selector', '목록 제목', '.subject a', 'siteTitles'],
        ['hideSelector', '게시물', 'tbody > tr'],
        ['linkSelector', '게시물 링크', '.subject a[href]'],
        ['thumbSelector', '썸네일', '.thumbnail img'],
        ['detailSelector', '상세 제목', 'article h1'],
        ['excludeSelector', '제외 영역', '.notice, .ad', 'siteExclusions'],
        ['hiddenSelector', '요소 숨기기', '.author, .views', 'siteHiddenElements']
    ];

    const isBuiltin = host => SiteRules.builtins.some(url => SiteRules.matchesHost(host, url));
    const sameKey = (a, b) => a?.url === b?.url && a?.pattern === b?.pattern;
    const labelOf = rule => rule.url + (rule.pattern ? ' ' + rule.pattern : '');
    const rulesOf = sites => sites.map(SiteRules.normalize).filter(Boolean);

    async function activeTab() {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        return tab;
    }

    async function sendToPage(message, tab) {
        tab ??= await activeTab();
        if (!tab?.id || (tab.url && !/^https?:\/\//i.test(tab.url))) {
            throw new Error('등록할 웹페이지를 연 뒤 다시 시도하세요.');
        }
        if (message.rule && tab.url && !SiteRules.resolve([message.rule], tab.url)) {
            throw new Error('현재 페이지 주소가 도메인 또는 게시판 주소 규칙과 일치하지 않습니다.');
        }
        let response;
        try {
            response = await chrome.tabs.sendMessage(tab.id, message);
        } catch {
            throw new Error('현재 페이지에 연결하지 못했습니다. 페이지를 새로고침한 뒤 다시 시도하세요.');
        }
        if (!response?.ok) throw new Error(response?.error || '현재 페이지에서 사용할 수 없습니다.');
        if (message.action === 'BM_SITE_PICK' && window.location.hash !== '#sidepanel') window.close();
    }

    function create() {
        const byId = id => document.getElementById(id);
        const browse = byId('siteBrowse');
        const list = byId('siteList');
        const search = byId('siteSearch');
        const pickSite = byId('pickSiteBtn');
        const addSite = byId('addSiteBtn');
        const editor = byId('siteEditor');
        const domain = byId('siteInput');
        const pattern = byId('sitePattern');
        const boardForm = byId('boardMatchingForm');
        const boardDomain = byId('boardMatchingDomain');
        const boardAddress = byId('boardMatchingAddress');
        const boardList = byId('boardMatchingList');
        const matching = SiteRules.boardMatching;
        const inputs = new Map();
        const selectorLists = new Map();
        const displayedRows = new Map();
        const currentBadge = document.createElement('span');
        currentBadge.className = 'site-current';
        currentBadge.textContent = '현재 사이트';
        let tabRevision = 0;
        let activeUrl = '';
        let currentRule = null;
        let editorOpener = addSite;
        let hiddenDraft = {};
        let saved = [];
        let previous = null;
        let pendingPick = null;
        let writes = Promise.resolve();
        let revision = 0;
        let boardRevision = 0;
        let disabledBoards = [];
        let editingBoard = false;

        function run(button, task) {
            return ButtonUI.run(button, task).catch(error => {
                showInfoToast(escapeOptionsHtml(error.message || '사이트 규칙 처리 중 오류가 발생했습니다.'), true);
            });
        }

        const read = async () => {
            const { allowedSites } = await storageLocalGet({ allowedSites: [] });
            return Array.isArray(allowedSites) ? allowedSites : [];
        };

        function store(change) {
            const operation = writes.then(async () => {
                const result = change(await read());
                if (!result) return false;
                await storageLocalSet({ allowedSites: result });
                return true;
            });
            writes = operation.catch(() => {});
            return operation;
        }

        function button(text, action) {
            const element = document.createElement('button');
            element.type = 'button';
            element.className = 'site-secondary';
            element.textContent = text;
            element.addEventListener('click', () => run(element, action));
            return element;
        }

        function prefillBoard() {
            const excluded = disabledBoards.find(board => matching.matches(board, activeUrl));
            currentBadge.textContent = excluded ? '현재 사이트 · 이 게시판 매칭 제외' : '현재 사이트';
            if (editingBoard) return;
            const host = currentRule ? SiteRules.host(activeUrl) : '';
            const board = host && (excluded || matching.detect(activeUrl, currentRule.pattern));
            boardDomain.value = board?.domain || SiteRules.builtins.find(url => SiteRules.matchesHost(host, url)) || host;
            boardAddress.value = board ? matching.label(board) : '';
        }

        function updateBoards(raw) {
            boardRevision++;
            disabledBoards = matching.list(raw);
            prefillBoard();
            byId('boardMatchingCount').textContent = disabledBoards.length + '개';
            // 같은 도메인의 여러 규칙과 독립적으로 관리하고 사이트 삭제 후에도 해제할 수 있게 한다.
            const groups = new Map();
            boardList.replaceChildren();
            for (const board of disabledBoards) {
                if (!groups.has(board.domain)) {
                    const title = document.createElement('h5');
                    title.textContent = board.domain;
                    const group = document.createElement('ul');
                    group.className = 'site-selector-list';
                    group.setAttribute('aria-label', board.domain + ' 매칭 제외 게시판');
                    groups.set(board.domain, group);
                    boardList.append(title, group);
                }
                const item = document.createElement('li');
                const code = document.createElement('code');
                code.textContent = matching.label(board);
                const restore = button('제외 해제', async () => {
                    await matching.save(board, false);
                    showInfoToast('게시판 매칭 제외를 해제했습니다.');
                });
                restore.setAttribute('aria-label', board.domain + ' ' + code.textContent + ' 제외 해제');
                item.append(code, restore);
                groups.get(board.domain).append(item);
            }
        }

        boardForm.addEventListener('input', event => {
            if (event.target === boardDomain && !editingBoard) boardAddress.value = '';
            editingBoard = true;
        });
        boardForm.onsubmit = event => {
            event.preventDefault();
            return run(byId('excludeBoardBtn'), async () => {
                const host = boardDomain.value;
                const address = boardAddress.value;
                const board = matching.parse(host, address);
                if (!isBuiltin(board.domain) && !saved.some(rule => SiteRules.matchesHost(board.domain, rule.url))) {
                    throw new Error('기본 사이트 또는 등록한 사이트의 도메인을 입력하세요.');
                }
                if (disabledBoards.some(item => matching.same(item, board))) {
                    throw new Error('이미 매칭에서 제외한 게시판입니다.');
                }
                await matching.save(board, true);
                if (boardDomain.value === host && boardAddress.value === address) {
                    editingBoard = false;
                    boardAddress.value = '';
                }
                showInfoToast('이 게시판을 매칭에서 제외했습니다.');
            });
        };

        function revealCurrentSite() {
            const item = currentRule && displayedRows.get(labelOf(currentRule));
            if (!item || !list.clientHeight) return;
            // 옵션 화면과 키보드 포커스는 그대로 두고 목록 안에서만 이동한다.
            const bounds = list.getBoundingClientRect();
            const rect = item.getBoundingClientRect();
            if (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1) {
                list.scrollTop += (rect.top + rect.bottom - bounds.top - bounds.bottom) / 2;
            }
        }

        function updateCurrentRule() {
            // 검색 결과에 행이 없어도 버튼과 강조 표시는 같은 주소 규칙을 사용한다.
            const previousRule = currentRule;
            currentRule = SiteRules.resolve(saved, activeUrl) || SiteRules.resolve(SiteRules.builtins, activeUrl);
            prefillBoard();
            byId('pickSiteLabel').textContent = currentRule ? '현재 사이트 수정' : '현재 사이트 등록';
            pickSite.title = currentRule ? labelOf(currentRule) + ' 규칙 수정' : '열린 게시판에서 목록 제목 선택';
            return !sameKey(previousRule, currentRule);
        }

        function highlightCurrentSite(reveal) {
            currentBadge.closest('.site-row')?.removeAttribute('aria-current');
            currentBadge.remove();
            const item = currentRule && displayedRows.get(labelOf(currentRule));
            if (item) {
                item.setAttribute('aria-current', 'location');
                item.querySelector('.site-name strong').after(currentBadge);
                if (reveal) revealCurrentSite();
            }
        }

        async function refreshActiveTab() {
            const request = ++tabRevision;
            let tab;
            try {
                tab = await activeTab();
            } catch {
                // 탭을 읽을 수 없는 경우에도 저장한 규칙은 계속 관리할 수 있다.
            }
            if (request !== tabRevision) return;
            const url = tab?.url || '';
            if (url !== activeUrl) {
                activeUrl = url;
                if (updateCurrentRule()) highlightCurrentSite(true);
            }
            return tab;
        }

        function row(rule, builtinDefault = false) {
            const item = document.createElement('div');
            item.className = 'site-row';
            const name = document.createElement('div');
            name.className = 'site-name';
            const title = document.createElement('strong');
            title.textContent = rule.url;
            const description = document.createElement('small');
            description.textContent = rule.pattern || '전체 주소';
            name.append(title, description);
            item.append(name);
            if (isBuiltin(rule.url)) {
                description.textContent += rule.detailSelector ? ' · 상세 직접 지정' : ' · 기본 규칙';
            } else {
                const status = document.createElement('div');
                status.className = 'site-status';
                for (const [field, label] of [['selector', '목록'], ['detailSelector', '상세'], ['thumbSelector', '썸네일']]) {
                    const badge = document.createElement('span');
                    badge.textContent = label;
                    badge.dataset.registered = String(!!rule[field]);
                    badge.title = label + (rule[field] ? ' 등록됨' : ' 미등록');
                    badge.setAttribute('aria-label', badge.title);
                    status.append(badge);
                }
                item.append(status);
            }
            if (rule.hiddenSelector) description.textContent += ' · 숨김 규칙 ' + SiteRules.splitSelectors(rule.hiddenSelector).length + '개';

            const toggle = byId('siteToggle').content.firstElementChild.cloneNode(true);
            const input = toggle.querySelector('input');
            input.setAttribute('aria-label', labelOf(rule) + ' 사용');
            input.checked = rule.enabled;
            input.addEventListener('change', async () => {
                const enabled = input.checked;
                input.disabled = true;
                try {
                    await store(sites => {
                        const current = rulesOf(sites).find(value => sameKey(value, rule));
                        if (!current && !builtinDefault) throw new Error();
                        return SiteRules.upsert(sites, { ...(current || rule), enabled });
                    });
                } catch {
                    input.checked = !enabled;
                    showInfoToast('사이트 사용 여부를 저장하지 못했습니다. 다시 시도하세요.', true);
                } finally {
                    input.disabled = false;
                }
            });
            const edit = button('수정', () => openEditor(rule));
            const remove = button(builtinDefault ? '초기화' : '삭제', async () => {
                const action = builtinDefault ? '기본 설정으로 되돌릴까요?' : '삭제할까요?';
                if (!confirm(`‘${labelOf(rule)}’ 규칙을 ${action}`)) return;
                await store(sites => SiteRules.remove(sites, rule));
            });
            remove.classList.add('site-remove');
            remove.disabled = builtinDefault && !saved.some(value => sameKey(value, rule));
            item.append(toggle, edit, remove);
            return item;
        }

        function render(reveal = true) {
            const query = search.value.trim().toLowerCase();
            const matches = rule => labelOf(rule).toLowerCase().includes(query);
            const builtinRules = SiteRules.builtins.map(url =>
                saved.find(rule => rule.url === url && !rule.pattern) || SiteRules.validate(url));
            const custom = saved.filter(rule => rule.pattern || !SiteRules.builtins.includes(rule.url));
            displayedRows.clear();
            list.replaceChildren();
            for (const [heading, entries, builtin] of [
                ['사용자 사이트', custom, false], ['기본 사이트', builtinRules, true]
            ]) {
                const visible = entries.filter(matches);
                if (query && !visible.length) continue;
                const title = document.createElement('h5');
                title.textContent = `${heading} · ${visible.length}`;
                list.append(title);
                for (const rule of visible) {
                    const item = row(rule, builtin);
                    displayedRows.set(labelOf(rule), item);
                    list.append(item);
                }
            }
            if (!list.childElementCount) list.textContent = '일치하는 사이트가 없습니다.';
            highlightCurrentSite(reveal);
        }

        function resetHiddenModes(rule) {
            hiddenDraft = { hiddenModes: { ...rule?.hiddenModes } };
            selectorLists.get('hiddenSelector').rendered = null;
        }

        function hiddenModeControls(selector) {
            const modes = SiteRules.hiddenModesFor(hiddenDraft, selector);
            const group = document.createElement('div');
            group.className = 'site-hidden-modes';
            group.setAttribute('role', 'group');
            group.setAttribute('aria-label', selector + ' 숨길 보기');
            const caption = document.createElement('span');
            caption.textContent = '숨길 보기';
            group.append(caption);
            for (const [mode, text] of Object.entries(SiteRules.viewLabels)) {
                const label = document.createElement('label');
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.value = mode;
                checkbox.checked = modes.includes(mode);
                label.append(checkbox, text);
                group.append(label);
            }
            group.addEventListener('change', () => {
                const selected = [...group.querySelectorAll('input:checked')].map(box => box.value);
                SiteRules.setHiddenModes(hiddenDraft, selector, selected);
            });
            return group;
        }

        function renderSelectorList(input, list) {
            if (list.rendered === input.value) return;
            list.rendered = input.value;
            const selectors = SiteRules.splitSelectors(input.value);
            const { element, label, emptyHint, key } = list;
            if (emptyHint) emptyHint.hidden = !!input.value.trim();
            element.replaceChildren();
            selectors.forEach((selector, index) => {
                const row = document.createElement('li');
                const code = document.createElement('code');
                code.textContent = selector;
                const remove = button('삭제', () => {
                    if (key === 'hiddenSelector') SiteRules.setHiddenModes(hiddenDraft, selector, Object.keys(SiteRules.viewLabels));
                    input.value = SiteRules.joinSelectors(selectors.filter((_, i) => i !== index));
                    renderSelectorList(input, list);
                    const next = element.children[index] || element.lastElementChild;
                    (next?.querySelector('button') || input).focus();
                });
                remove.setAttribute('aria-label', selector + ' ' + label + ' 삭제');
                row.append(code, remove);
                if (key === 'hiddenSelector') row.append(hiddenModeControls(selector));
                element.append(row);
            });
        }

        function updateFields() {
            const builtin = isBuiltin(domain.value);
            byId('siteBuiltinNote').hidden = !builtin;
            byId('siteSelectorHint').hidden = builtin;
            byId('sitePatternHint').hidden = pattern.readOnly;
            for (const [key, input] of inputs) {
                input.parentElement.hidden = builtin && key !== 'detailSelector' && key !== 'hiddenSelector';
                if (selectorLists.has(key)) {
                    renderSelectorList(input, selectorLists.get(key));
                    continue;
                }
                const pick = input.nextElementSibling;
                if (!pick.disabled) pick.textContent = input.value.trim() ? '재선택' : '선택';
            }
        }

        function openEditor(rule = null, opener = addSite) {
            editorOpener = opener;
            previous = rule;
            pendingPick = null;
            resetHiddenModes(rule);
            byId('siteEditorTitle').textContent = rule ? '규칙 수정' : '사이트 추가';
            domain.value = rule?.url || '';
            pattern.value = rule?.pattern || '';
            domain.readOnly = pattern.readOnly = !!rule && !rule.pattern && SiteRules.builtins.includes(rule.url);
            for (const [key, input] of inputs) input.value = rule?.[key] || '';
            updateFields();
            browse.hidden = true;
            editor.hidden = false;
            editor.scrollIntoView({ block: 'nearest' });
            (domain.readOnly ? inputs.get('detailSelector') : domain).focus();
        }

        function closeEditor() {
            previous = pendingPick = null;
            editor.hidden = true;
            browse.hidden = false;
            revealCurrentSite();
            editorOpener.focus();
        }

        function draft(selecting = '') {
            const rule = { ...previous, url: domain.value, pattern: pattern.value, hiddenModes: hiddenDraft.hiddenModes };
            for (const [key, input] of inputs) {
                if (!input.parentElement.hidden) rule[key] = key === selecting && !selectorLists.has(key) ? '' : input.value;
            }
            return SiteRules.validate(rule);
        }

        function checkConflict(sites, rule) {
            const rules = rulesOf(sites);
            if (!sameKey(previous, rule) && rules.some(value => sameKey(value, rule))) {
                throw new Error('같은 도메인과 주소 규칙이 이미 있습니다. 기존 규칙을 수정하세요.');
            }
            if (!previous) return;
            const current = rules.find(value => sameKey(value, previous));
            const builtin = !previous.pattern && SiteRules.builtins.includes(previous.url);
            const baseline = current || (builtin && SiteRules.validate(previous.url));
            if (JSON.stringify(baseline) !== JSON.stringify(previous)) {
                throw new Error('편집하는 동안 다른 창에서 규칙을 변경했습니다. 취소 후 다시 열어 주세요.');
            }
        }

        for (const [key, text, example, listId] of fields) {
            const field = document.createElement('div');
            field.className = 'site-field';
            const label = document.createElement('label');
            label.textContent = text;
            const input = document.createElement('input');
            input.type = 'text';
            input.id = 'site-' + key;
            input.placeholder = example;
            input.spellcheck = false;
            label.htmlFor = input.id;
            input.addEventListener('input', updateFields);
            const pick = button(listId ? '추가' : '선택', async () => {
                const rule = draft(key);
                checkConflict(await read(), rule);
                await sendToPage({ action: 'BM_SITE_PICK', field: key, rule, previousRule: previous });
                pendingPick = { rule, values: new Map([...inputs].map(([name, field]) => [name, field.value])) };
            });
            pick.setAttribute('aria-label', listId ? '현재 페이지에서 ' + text + ' 추가' : text + ' 요소 선택');
            field.append(label, input, pick);
            if (listId) {
                const element = document.createElement('ul');
                element.id = listId;
                element.className = 'site-selector-list';
                element.setAttribute('aria-label', text + ' 목록');
                field.append(element);
                const list = { key, element, label: text };
                if (key === 'selector') {
                    list.emptyHint = document.createElement('p');
                    list.emptyHint.className = 'site-hint';
                    list.emptyHint.textContent = '목록 제목을 비워 두면 페이지의 링크에서 제목을 자동으로 찾습니다.';
                    field.append(list.emptyHint);
                } else if (key === 'hiddenSelector') {
                    const hint = document.createElement('p');
                    hint.className = 'site-hint';
                    hint.textContent = '체크한 보기에서만 요소를 숨깁니다. 모두 해제하면 모든 보기에 다시 표시됩니다.';
                    field.append(hint);
                }
                selectorLists.set(key, list);
            }
            inputs.set(key, input);
            byId('siteSelectorFields').append(field);
        }

        function update(sites) {
            revision++;
            const next = rulesOf(sites);
            const picked = pendingPick && next.find(rule => sameKey(rule, pendingPick.rule));
            if (picked && JSON.stringify(picked) !== JSON.stringify(saved.find(rule => sameKey(rule, picked)))) {
                for (const [key, input] of inputs) {
                    if (input.value === pendingPick.values.get(key)) input.value = picked[key];
                }
                // 페이지에서 요소를 고르는 동안 사이드 패널에서 바꾼 항목만 편집값을 우선한다.
                const local = hiddenDraft;
                resetHiddenModes(picked);
                for (const css of SiteRules.splitSelectors(inputs.get('hiddenSelector').value)) {
                    const modes = SiteRules.hiddenModesFor(local, css);
                    if (modes.join() !== SiteRules.hiddenModesFor(pendingPick.rule, css).join()) {
                        SiteRules.setHiddenModes(hiddenDraft, css, modes);
                    }
                }
                previous = picked;
                pendingPick = null;
                byId('siteEditorTitle').textContent = '규칙 수정';
                updateFields();
            }
            saved = next;
            const domains = new Set([...saved.map(rule => rule.url), ...SiteRules.builtins]);
            byId('boardMatchingSites').replaceChildren(...Array.from(domains, url => new Option(url)));
            const changed = updateCurrentRule();
            render(changed);
        }

        async function refresh() {
            const start = revision;
            const boardStart = boardRevision;
            const [data] = await Promise.all([
                storageLocalGet({ allowedSites: [], disabledMatchingBoards: [] }),
                refreshActiveTab()
            ]);
            if (start === revision) update(Array.isArray(data.allowedSites) ? data.allowedSites : []);
            if (boardStart === boardRevision) updateBoards(data.disabledMatchingBoards);
        }

        chrome.tabs.onActivated.addListener(refreshActiveTab);
        chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
            if (tab.active && (change.url || change.status === 'complete')) void refreshActiveTab();
        });
        // 다른 옵션 탭이나 접힌 패널에서는 목록 높이가 0이므로 표시된 뒤 위치를 확인한다.
        new ResizeObserver(revealCurrentSite).observe(list);
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local') return;
            if (changes.allowedSites) update(changes.allowedSites.newValue || []);
            if (changes.disabledMatchingBoards) updateBoards(changes.disabledMatchingBoards.newValue);
        });
        domain.addEventListener('input', updateFields);
        search.addEventListener('input', () => render());
        addSite.onclick = () => openEditor();
        byId('cancelSiteBtn').onclick = closeEditor;
        pickSite.onclick = () => run(pickSite, async () => {
            const tab = await refreshActiveTab();
            if (!tab) throw new Error('현재 탭을 확인하지 못했습니다. 다시 시도하세요.');
            if (browse.hidden) return;
            if (currentRule) openEditor(currentRule, pickSite);
            else await sendToPage({ action: 'BM_SITE_PICK', field: 'selector' }, tab);
        });
        byId('testSiteBtn').onclick = event => run(event.currentTarget, () =>
            sendToPage({ action: 'BM_SITE_TEST', rule: draft() }));
        editor.onsubmit = event => {
            event.preventDefault();
            return run(byId('saveSiteBtn'), async () => {
                const rule = draft();
                await store(sites => {
                    checkConflict(sites, rule);
                    return SiteRules.upsert(sites, rule, previous);
                });
                search.value = '';
                closeEditor();
                render();
                showInfoToast('사이트 규칙을 저장했습니다.');
            });
        };

        function exportRules(rules) {
            if (!rules.length) throw new Error('공유할 사이트 규칙이 없습니다.');
            return SiteRules.exportJSON(rules);
        }

        async function copy(rules) {
            await navigator.clipboard.writeText(exportRules(rules));
            showInfoToast('사이트 규칙을 복사했습니다.');
        }
        byId('copySiteBtn').onclick = event => run(event.currentTarget, () => copy([draft()]));
        byId('copySiteRulesBtn').onclick = event => run(event.currentTarget, () => copy(saved));
        byId('exportSiteRulesBtn').onclick = event => run(event.currentTarget, () => {
            const file = new Blob([exportRules(saved)], { type: 'application/json' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(file);
            link.download = 'site-rules.json';
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        });

        async function importRules(text) {
            const imported = SiteRules.importJSON(text);
            if (!imported.length) throw new Error('가져올 규칙이 없습니다.');
            const applied = await store(sites => {
                const duplicates = new Set();
                let next = sites;
                for (const rule of imported) {
                    if (rulesOf(next).some(current => sameKey(current, rule))) duplicates.add(labelOf(rule));
                    next = SiteRules.upsert(next, rule);
                }
                const preview = Array.from(duplicates).slice(0, 4).join('\n');
                const warning = duplicates.size ? `\n중복된 규칙 ${duplicates.size}개는 마지막 값으로 덮어씁니다.\n${preview}` : '';
                return confirm(`사이트 규칙 ${imported.length}개를 가져올까요?${warning}`) ? next : null;
            });
            if (applied) {
                byId('siteRulesJson').value = '';
                search.value = '';
                render();
                showInfoToast('사이트 규칙을 가져왔습니다.');
            }
        }

        const fileInput = byId('siteRulesFile');
        byId('importSiteRulesBtn').onclick = () => fileInput.click();
        fileInput.onchange = () => {
            const file = fileInput.files[0];
            fileInput.value = '';
            if (file) return run(byId('importSiteRulesBtn'), async () => importRules(await file.text()));
        };
        byId('applySiteRulesBtn').onclick = event => run(event.currentTarget, () => importRules(byId('siteRulesJson').value));
        return { refresh };
    }

    return { create };
})();
