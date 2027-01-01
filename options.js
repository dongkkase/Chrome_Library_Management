const listBody = document.getElementById('listBody');
document.body.classList.toggle('options-window-mode', window.location.hash !== '#sidepanel');

function storageLocalGet(defaults) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.get(defaults, data => {
            const error = chrome.runtime.lastError;
            if (error) {
                reject(new Error(error.message));
                return;
            }
            resolve(data);
        });
    });
}

function storageLocalSet(values) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.set(values, () => {
            const error = chrome.runtime.lastError;
            if (error) {
                reject(new Error(error.message));
                return;
            }
            resolve();
        });
    });
}

function updateShortcutSettingsUI(settings = {}) {
    const shortcuts = document.getElementById('enableShortcutsCheckbox');
    if (shortcuts && Object.prototype.hasOwnProperty.call(settings, 'enableShortcuts')) {
        shortcuts.checked = settings.enableShortcuts === true;
    }
    for (const key of ['autoUpdateDownloadBook', 'searchEverythingOnDownload']) {
        const checkbox = document.getElementById(`${key}Checkbox`);
        if (!checkbox) continue;
        if (Object.prototype.hasOwnProperty.call(settings, key)) {
            checkbox.checked = settings[key] === true;
        }
        checkbox.disabled = !shortcuts?.checked;
    }
}

async function initializeBoardColumnSettings() {
    const defaults = { galleryColumns: 0, tileColumns: 0 };
    const saved = {};
    const keys = Object.keys(defaults);
    function display(key, value) {
        saved[key] = BookMatchUI.boardColumnCounts.includes(value) ? value : 0;
        document.getElementById(key).value = String(saved[key]);
    }

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        for (const key of keys) {
            if (changes[key]) display(key, changes[key].newValue);
        }
    });
    const settings = await storageLocalGet(defaults);
    for (const key of keys) {
        const select = document.getElementById(key);
        for (const count of BookMatchUI.boardColumnCounts) {
            select.add(new Option(`${count}개`, String(count)));
        }
        display(key, saved[key] ?? settings[key]);
        select.disabled = false;
        select.addEventListener('change', async () => {
            select.disabled = true;
            try {
                await storageLocalSet({ [key]: Number(select.value) });
            } catch (error) {
                select.value = String(saved[key]);
                showInfoToast('한 줄에 표시할 게시물 수를 저장하지 못했습니다.', true);
                console.error('게시물 수 설정 저장 실패:', error);
            } finally {
                select.disabled = false;
            }
        });
    }
}

async function initializeFullTitleSetting() {
    const checkbox = document.getElementById('showFullTitlesCheckbox');
    let saved;
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes.showFullTitles) return;
        saved = changes.showFullTitles.newValue !== false;
        checkbox.checked = saved;
    });
    const settings = await storageLocalGet({ showFullTitles: true });
    saved ??= settings.showFullTitles !== false;
    checkbox.checked = saved;
    checkbox.disabled = false;
    checkbox.addEventListener('change', async () => {
        checkbox.disabled = true;
        try {
            await storageLocalSet({ showFullTitles: checkbox.checked });
        } catch (error) {
            checkbox.checked = saved;
            showInfoToast('사이트 제목 전체 표시 설정을 저장하지 못했습니다.', true);
            console.error('사이트 제목 전체 표시 설정 저장 실패:', error);
        } finally {
            checkbox.disabled = false;
        }
    });
}

function initializeQuickButtonSettings() {
    const grid = document.getElementById('quickButtonVisibilityControls');
    if (!grid) return Promise.resolve();
    const defaults = {
        showListQuickBtn: false,
        showListQuickBtnHover: false,
        quickButtonsCompact: false,
        quickButtonsMini: false,
        quickButtonVisibility: {}
    };
    const settings = { ...defaults };
    const revisions = Object.fromEntries(Object.keys(defaults).map(key => [key, 0]));
    const controls = new Map();
    const pending = new Set();
    const status = document.getElementById('quickButtonSettingsStatus');
    const compactCheckbox = document.getElementById('quickButtonsCompactCheckbox');
    const miniPanel = document.getElementById('quickMiniSettingsPanel');
    const miniPanelController = miniPanel
        ? LibraryMotion.createSlidePanel(miniPanel, { focusTarget: compactCheckbox })
        : null;
    let ready = false;
    let hasRenderedReadyState = false;
    let writes = Promise.resolve();

    const visibilityMap = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const setStatus = message => {
        if (!status) return;
        status.textContent = message;
        status.dataset.error = String(!!message);
    };
    const render = () => {
        for (const [input, config] of controls) {
            if (!pending.has(input)) {
                input.checked = config.action
                    ? visibilityMap(settings.quickButtonVisibility)[config.action] !== false
                    : settings[config.key] === true;
            }
            input.disabled = !ready || pending.has(input)
                || (config.key === 'showListQuickBtnHover' && !document.getElementById('showListQuickBtnCheckbox')?.checked)
                || (config.key === 'quickButtonsMini' && !document.getElementById('quickButtonsCompactCheckbox')?.checked);
        }
        if (miniPanelController) {
            void miniPanelController.setExpanded(ready && compactCheckbox?.checked === true, {
                animate: ready && hasRenderedReadyState
            });
        }
        if (ready) hasRenderedReadyState = true;
    };
    const refresh = async () => {
        const started = { ...revisions };
        const stored = await storageLocalGet(defaults);
        for (const key of Object.keys(defaults)) {
            if (started[key] === revisions[key]) settings[key] = stored[key];
        }
    };
    const bind = (input, config) => {
        if (!input) return;
        controls.set(input, config);
        input.addEventListener('change', () => {
            const checked = input.checked;
            pending.add(input);
            setStatus('');
            render();
            writes = writes.then(async () => {
                let value = checked;
                if (config.action) {
                    const stored = await storageLocalGet({ quickButtonVisibility: {} });
                    value = { ...visibilityMap(stored.quickButtonVisibility), [config.action]: checked };
                }
                await storageLocalSet({ [config.key]: value });
            }).catch(error => {
                setStatus('퀵 메뉴 설정을 저장하지 못했습니다. 다시 시도해 주세요.');
                console.error('퀵 메뉴 설정 저장 실패:', error);
            }).finally(async () => {
                try {
                    await refresh();
                } catch (error) {
                    setStatus('퀵 메뉴 설정을 확인하지 못했습니다. 옵션창을 다시 열어 주세요.');
                    console.error('퀵 메뉴 설정 확인 실패:', error);
                }
                pending.delete(input);
                render();
            });
            return writes;
        });
    };

    for (const key of ['showListQuickBtn', 'showListQuickBtnHover', 'quickButtonsCompact', 'quickButtonsMini']) {
        bind(document.getElementById(`${key}Checkbox`), { key });
    }
    const items = [{ action: 'category', label: '등록 분류' }, ...BookMatchUI.quickButtons];
    for (const item of items) {
        const label = document.createElement('label');
        label.className = 'quick-setting-switch';
        const name = document.createElement('span');
        name.className = 'quick-setting-name';
        name.textContent = item.label;
        const control = document.createElement('span');
        control.className = 'quick-setting-control';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.id = `quickButtonVisibility-${item.action}`;
        input.dataset.quickAction = item.action;
        input.setAttribute('role', 'switch');
        input.setAttribute('aria-label', `${item.label} 표시`);
        const track = document.createElement('span');
        track.className = 'quick-setting-track';
        track.setAttribute('aria-hidden', 'true');
        const thumb = document.createElement('span');
        thumb.className = 'quick-setting-thumb';
        track.appendChild(thumb);
        control.append(input, track);
        label.append(name, control);
        grid.appendChild(label);
        bind(input, { key: 'quickButtonVisibility', action: item.action });
    }
    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;
        for (const key of Object.keys(defaults)) {
            if (!Object.prototype.hasOwnProperty.call(changes, key)) continue;
            revisions[key]++;
            settings[key] = changes[key].newValue ?? defaults[key];
        }
        render();
    });
    render();
    return refresh().catch(error => {
        setStatus('퀵 메뉴 설정을 불러오지 못했습니다. 옵션창을 다시 열어 주세요.');
        console.error('퀵 메뉴 설정 불러오기 실패:', error);
    }).finally(() => {
        ready = true;
        render();
    });
}

function requestRuntimeResult(message) {
    return new Promise(resolve => {
        try {
            chrome.runtime.sendMessage(message, response => {
                const error = chrome.runtime.lastError;
                resolve(!error && !!response && response.ok === true);
            });
        } catch (error) {
            resolve(false);
        }
    });
}

function runOptionsAsyncTask(task, actionLabel = '도서 목록 처리', button = null) {
    return Promise.resolve()
        .then(() => button ? ButtonUI.run(button, task) : task())
        .catch(error => {
            showInfoToast(`❌ ${actionLabel} 중 오류가 발생했습니다.`, true);
            console.error(`${actionLabel} 실패:`, error);
        });
}

function showInfoToast(msg, isError = false) {
    let container = document.getElementById('book-manager-info-toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'book-manager-info-toast-container';
        container.className = 'info-toast-container';
        document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = `info-toast${isError ? ' is-error' : ''}`;
    toast.setAttribute('role', isError ? 'alert' : 'status');
    toast.innerHTML = msg;
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'info-toast-close';
    closeButton.setAttribute('aria-label', '알림 닫기');
    closeButton.textContent = '×';
    let closing = false;
    let timer;
    function close() {
        if (closing) return;
        closing = true;
        clearTimeout(timer);
        void LibraryMotion.conceal(toast, { offset: 8 }).then(() => toast.remove());
    }
    closeButton.addEventListener('click', close);
    toast.appendChild(closeButton);
    container.appendChild(toast);
    void LibraryMotion.reveal(toast, { offset: 8 });
    timer = setTimeout(close, isError ? 5000 : 3000);
}

function parseDateStr(str) {
    if (!str) return 0;
    let d = new Date(str).getTime();
    if (!isNaN(d)) return d;
    d = new Date(str.replace(/\.\s*/g, '/').replace(/\/$/, '')).getTime();
    return isNaN(d) ? 0 : d;
}

function formatDisplayDate(str) {
    if (!str) return '';
    if (str.includes('T') || str.includes('-')) {
        return new Date(str).toLocaleDateString('ko-KR');
    }
    return str; 
}

let siteManager;
function renderSites() {
    siteManager ??= SiteManager.create();
    return runOptionsAsyncTask(siteManager.refresh, '사이트 규칙 불러오기');
}

function renderFilters() {
  chrome.storage.local.get({ filterWords: [] }, (data) => {
    const filters = Array.isArray(data.filterWords) ? data.filterWords : [];
    document.getElementById('filterList').innerHTML = filters.map(f => {
        return `<span class="site-tag" style="background: rgba(220,53,69,0.05); border-color: rgba(220,53,69,0.2); margin:0;">
                  <b style="font-size:13px; color:#dc3545;">${f}</b> 
                  <button type="button" class="tag-delete" aria-label="금지어 삭제" data-filter="${escapeOptionsHtml(f)}">×</button>
                </span>`;
    }).join('');
  });
}

function renderEditionKeywords() {
    chrome.storage.local.get({ editionKeywords: getDefaultEditionKeywords() }, (data) => {
        const keywords = Array.isArray(data.editionKeywords) ? data.editionKeywords : getDefaultEditionKeywords();
        const container = document.getElementById('editionKeywordList');
        if (!container) return;

        container.innerHTML = '';
        keywords.forEach(keyword => {
            const tag = document.createElement('span');
            tag.className = 'site-tag';
            tag.style.cssText = 'background: rgba(32,201,151,0.05); border-color: rgba(32,201,151,0.25); margin:0;';

            const label = document.createElement('b');
            label.style.cssText = 'font-size:13px; color:#20c997;';
            label.textContent = keyword;

            const removeButton = document.createElement('button');
            removeButton.type = 'button';
            removeButton.className = 'tag-delete';
            removeButton.setAttribute('aria-label', '판본 키워드 삭제');
            removeButton.dataset.editionKeyword = keyword;
            removeButton.textContent = '×';

            tag.appendChild(label);
            tag.appendChild(removeButton);
            container.appendChild(tag);
        });
    });
}

let renderFrame;

let currentPage = 1;
const itemsPerPage = 100; // 한 페이지에 보여줄 항목 수 (100개 권장)
let totalPages = 1;
let folderRulePreview;
let activeFolderRuleInput = null;
let folderRulePreviewHideTimer;
let folderRulePreviewEnabled = true;

function normalizeTitleCorrectionKeyPart(value) {
    return String(value || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

function getStoredCorrectionTitle(value) {
    if (typeof value === 'string') return value.trim();
    if (!value || typeof value !== 'object') return '';
    return String(value.correctedTitle || value.title || '').trim();
}

function ensureFolderRulePreview() {
    if (folderRulePreview) return folderRulePreview;

    folderRulePreview = document.createElement('div');
    folderRulePreview.id = 'folderRulePreview';
    folderRulePreview.className = 'folder-rule-preview-popover';
    folderRulePreview.setAttribute('role', 'dialog');
    folderRulePreview.setAttribute('aria-label', '상위 폴더 규칙 안내');
    folderRulePreview.setAttribute('aria-hidden', 'true');
    folderRulePreview.addEventListener('focusout', (event) => {
        if (event.relatedTarget === activeFolderRuleInput || folderRulePreview.contains(event.relatedTarget)) return;
        hideFolderRulePreview();
    });
    document.body.appendChild(folderRulePreview);

    return folderRulePreview;
}

function setFolderRulePreviewEnabled(enabled, options = {}) {
    folderRulePreviewEnabled = enabled !== false;
    const inputToRestore = !folderRulePreviewEnabled ? activeFolderRuleInput : null;

    const settingCheckbox = document.getElementById('showFolderRulePreviewCheckbox');
    const popoverToggle = folderRulePreview?.querySelector('.folder-rule-preview-toggle');
    if (settingCheckbox) settingCheckbox.checked = folderRulePreviewEnabled;
    if (popoverToggle) popoverToggle.setAttribute('aria-checked', String(folderRulePreviewEnabled));

    if (!folderRulePreviewEnabled) {
        hideFolderRulePreview();
        inputToRestore?.focus({ preventScroll: true });
    }

    if (options.persist) {
        void runOptionsAsyncTask(
            () => storageLocalSet({ showFolderRulePreview: folderRulePreviewEnabled }),
            '상위 폴더 규칙 말풍선 설정 저장'
        );
    }
    if (options.announceDisabled && !folderRulePreviewEnabled) {
        showInfoToast('사이트 및 설정에서 다시 표시할 수 있습니다.');
    }
}

function sanitizeFolderRulePreviewSegment(value) {
    return String(value || '')
        .replace(/[\\/:*?"<>|]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[.\s]+$/, '');
}

function getFolderRulePreviewData(folderInput) {
    if (!folderInput) {
        return {
            title: '책 제목',
            ruleSegments: ['입력한 규칙'],
            usesPlaceholder: true
        };
    }

    const row = folderInput.closest('tr');
    const rawTitle = row ? (row.querySelector('.edit-title')?.value || '').trim() : '';
    const title = sanitizeFolderRulePreviewSegment(rawTitle) || '책 제목';
    const currentFolderRule = (folderInput.value || '').trim();
    const ruleSegments = currentFolderRule
        .replace(/\\/g, '/')
        .split('/')
        .map((segment) => sanitizeFolderRulePreviewSegment(segment))
        .filter(Boolean);

    return {
        title,
        ruleSegments: currentFolderRule ? ruleSegments : ['입력한 규칙'],
        usesPlaceholder: !currentFolderRule
    };
}

function createFolderRulePreviewPath(ruleSegments, title, usesPlaceholder = false) {
    const path = document.createElement('code');
    path.className = 'folder-rule-preview-path';
    const segments = [
        ...ruleSegments.map((segment) => ({ text: segment, type: 'rule' })),
        { text: title, type: 'title' }
    ];

    segments.forEach((segment, index) => {
        if (index > 0) {
            const separator = document.createElement('span');
            separator.className = 'folder-rule-preview-separator';
            separator.textContent = '/';
            path.appendChild(separator);
        }

        const value = document.createElement('span');
        value.className = `folder-rule-preview-segment is-${segment.type}`;
        if (usesPlaceholder && segment.type === 'rule') {
            value.classList.add('is-placeholder');
        }
        value.textContent = segment.text;
        path.appendChild(value);
    });

    return path;
}

function createFolderRulePreviewCase(labelText, ruleSegments, title, options = {}) {
    const item = document.createElement('div');
    item.className = `folder-rule-preview-case ${options.className || ''}`.trim();

    const label = document.createElement('span');
    label.className = 'folder-rule-preview-label';
    label.textContent = labelText;
    item.appendChild(label);
    item.appendChild(createFolderRulePreviewPath(ruleSegments, title, options.usesPlaceholder));

    return item;
}

function updateFolderRulePreviewContent(folderInput) {
    const preview = ensureFolderRulePreview();
    const data = getFolderRulePreviewData(folderInput);

    const header = document.createElement('div');
    header.className = 'folder-rule-preview-header';

    const heading = document.createElement('div');
    heading.className = 'folder-rule-preview-heading';
    heading.textContent = '저장 후 다운로드 폴더 예시';

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'folder-rule-preview-toggle';
    toggle.title = '상위 폴더 규칙 안내 말풍선 표시 여부';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-checked', String(folderRulePreviewEnabled));
    toggle.setAttribute('aria-label', '상위 폴더 규칙 안내 말풍선 표시');
    toggle.addEventListener('mousedown', (event) => {
        event.preventDefault();
    });
    toggle.addEventListener('click', () => {
        const nextEnabled = toggle.getAttribute('aria-checked') !== 'true';
        setFolderRulePreviewEnabled(nextEnabled, {
            persist: true,
            announceDisabled: true
        });
    });

    const toggleLabel = document.createElement('span');
    toggleLabel.textContent = '표시';

    const toggleTrack = document.createElement('span');
    toggleTrack.className = 'folder-rule-preview-toggle-track';
    toggleTrack.setAttribute('aria-hidden', 'true');

    toggle.append(toggleLabel, toggleTrack);
    header.append(heading, toggle);

    const examples = document.createElement('div');
    examples.className = 'folder-rule-preview-examples';
    examples.appendChild(createFolderRulePreviewCase(
        '규칙 입력',
        data.ruleSegments,
        data.title,
        { className: 'has-rule', usesPlaceholder: data.usesPlaceholder }
    ));
    examples.appendChild(createFolderRulePreviewCase(
        '규칙 미입력',
        [],
        data.title,
        { className: 'has-no-rule' }
    ));

    const guide = document.createElement('div');
    guide.className = 'folder-rule-preview-guide';

    const guideLabel = document.createElement('span');
    guideLabel.className = 'folder-rule-preview-guide-label';
    guideLabel.textContent = '여러 단계 예시';

    const guideInput = document.createElement('code');
    guideInput.textContent = '장르/작가';

    const guideArrow = document.createElement('span');
    guideArrow.className = 'folder-rule-preview-guide-arrow';
    guideArrow.textContent = '→';

    const guideResult = document.createElement('code');
    guideResult.textContent = '장르/작가/책 제목';

    guide.append(guideLabel, guideInput, guideArrow, guideResult);
    preview.replaceChildren(header, examples, guide);
}

function updateFolderRulePreviewPosition(folderInput) {
    if (!folderInput || !folderInput.isConnected) return false;

    const preview = ensureFolderRulePreview();
    const inputRect = folderInput.getBoundingClientRect();

    preview.style.display = 'block';
    const previewRect = preview.getBoundingClientRect();
    const viewportTop = window.scrollY + 8;
    const viewportBottom = window.scrollY + window.innerHeight - 8;
    const roomBelow = window.innerHeight - inputRect.bottom;
    const roomAbove = inputRect.top;
    const placeAbove = roomBelow < previewRect.height + 12 && roomAbove > roomBelow;
    const preferredTop = placeAbove
        ? inputRect.top + window.scrollY - previewRect.height - 10
        : inputRect.bottom + window.scrollY + 10;

    let top = preferredTop;
    let left = inputRect.left + window.scrollX + (inputRect.width / 2) - (previewRect.width / 2);

    top = Math.max(viewportTop, Math.min(viewportBottom - previewRect.height, top));
    left = Math.max(window.scrollX + 8, Math.min(window.scrollX + window.innerWidth - previewRect.width - 8, left));

    const arrowLeft = Math.max(
        10,
        Math.min(previewRect.width - 20, inputRect.left + window.scrollX + (inputRect.width / 2) - left - 8)
    );

    preview.style.left = `${left}px`;
    preview.style.top = `${top}px`;
    preview.style.setProperty('--folder-rule-arrow-x', `${arrowLeft}px`);
    preview.classList.toggle('is-above', placeAbove);

    return true;
}

function showFolderRulePreview(folderInput) {
    if (!folderRulePreviewEnabled) return;
    if (!folderInput || !(folderInput instanceof HTMLInputElement) || !folderInput.isConnected) return;
    const preview = ensureFolderRulePreview();
    const wasOpen = preview.classList.contains('open');

    if (folderRulePreviewHideTimer) {
        clearTimeout(folderRulePreviewHideTimer);
        folderRulePreviewHideTimer = null;
    }

    updateFolderRulePreviewContent(folderInput);
    if (!updateFolderRulePreviewPosition(folderInput)) return;

    activeFolderRuleInput = folderInput;
    const descriptionIds = new Set(
        (folderInput.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean)
    );
    descriptionIds.add(preview.id);
    folderInput.setAttribute('aria-describedby', [...descriptionIds].join(' '));
    preview.setAttribute('aria-hidden', 'false');
    if (!wasOpen) {
        preview.classList.add('open');
    }
}

function hideFolderRulePreview() {
    const describedInput = activeFolderRuleInput;
    activeFolderRuleInput = null;
    if (describedInput) {
        const descriptionIds = (describedInput.getAttribute('aria-describedby') || '')
            .split(/\s+/)
            .filter((id) => id && id !== 'folderRulePreview');
        if (descriptionIds.length > 0) {
            describedInput.setAttribute('aria-describedby', descriptionIds.join(' '));
        } else {
            describedInput.removeAttribute('aria-describedby');
        }
    }
    if (!folderRulePreview) return;

    folderRulePreview.classList.remove('open');
    folderRulePreview.setAttribute('aria-hidden', 'true');
    if (folderRulePreviewHideTimer) {
        clearTimeout(folderRulePreviewHideTimer);
    }
    folderRulePreviewHideTimer = setTimeout(() => {
        if (!folderRulePreview.classList.contains('open') && !activeFolderRuleInput) {
            folderRulePreview.style.display = 'none';
        }
        folderRulePreviewHideTimer = null;
    }, 180);
}

let bookCategoryFilter = 'all';
let categoryFilterDropdown = null;
let sortDropdown = null;

function initializeBookCategoryControls() {
    const bulkCategorySelect = document.getElementById('bulkCategorySelect');
    bulkCategorySelect.innerHTML = getBookCategoryOptionsHtml(BookCategoryUI.getRegistrationCategory());
    const unsubscribe = BookCategoryUI.subscribeRegistrationCategory(categoryId => {
        bulkCategorySelect.value = categoryId;
    });
    window.addEventListener('pagehide', unsubscribe, { once: true });
    bulkCategorySelect.addEventListener('change', () => {
        void BookCategoryUI.setRegistrationCategory(bulkCategorySelect.value).catch(error => {
            bulkCategorySelect.value = BookCategoryUI.getRegistrationCategory();
            showInfoToast('등록 분류를 저장하지 못했습니다.', true);
            console.error('등록 분류 저장 실패:', error);
        });
    });
    document.getElementById('batchCategorySelect').innerHTML = getBookCategoryOptionsHtml('unchanged', true);
    categoryFilterDropdown = BookCategoryUI.createDropdown({
        options: BookCategoryUI.categoryOptions({ includeAll: true }),
        value: 'all',
        label: '분류 필터',
        icon: 'sliders-solid-full.svg',
        showText: false,
        onChange: async value => {
            try {
                await storageLocalSet({ bookCategoryFilter: value });
                bookCategoryFilter = value;
                document.getElementById('categoryFilterControl').dataset.filtered = String(value !== 'all');
                await renderList(getCurrentBookFilter(), true);
            } catch (error) {
                showInfoToast('분류 필터를 변경하지 못했습니다.', true);
                throw error;
            }
        }
    });
    document.getElementById('categoryFilterControl').appendChild(categoryFilterDropdown.element);
    sortDropdown = BookCategoryUI.createDropdown({
        options: [
            { value: 'id_desc', label: '최신 등록순' },
            { value: 'id_asc', label: '오래된 등록순' },
            { value: 'title_asc', label: '제목 가나다순' },
            { value: 'title_desc', label: '제목 역순' }
        ],
        value: 'id_desc',
        label: '정렬',
        icon: value => value.endsWith('_asc') ? 'arrow-up-short-wide-solid-full.svg' : 'arrow-up-wide-short-solid-full.svg',
        showText: false,
        onChange: async value => {
            try {
                await storageLocalSet({ sortOption: value });
                await renderList(getCurrentBookFilter(), true);
            } catch (error) {
                showInfoToast('정렬 방식을 변경하지 못했습니다.', true);
                throw error;
            }
        }
    });
    document.getElementById('sortControl').appendChild(sortDropdown.element);
}

function getBookCategoryOptionsHtml(selectedCategory, includeUnchanged = false) {
    const options = includeUnchanged ? [{ id: 'unchanged', label: '분류 변경 안 함' }, ...BOOK_CATEGORIES] : BOOK_CATEGORIES;
    const selected = selectedCategory === 'unchanged' ? 'unchanged' : normalizeBookCategory(selectedCategory);
    return options.map(category => `<option value="${category.id}"${category.id === selected ? ' selected' : ''}>${category.label}</option>`).join('');
}

function escapeOptionsHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
}

function normalizeBookSearchText(value) {
    return String(value || '').replace(/[^a-zA-Z0-9가-힣ㄱ-ㅎㅏ-ㅣ\sぁ-んァ-ヶー一-龥]/g, '').toLowerCase().trim().replace(/\s+/g, '');
}

function getFilteredBookList(list, filter = '', categoryFilter = 'all', missingVolsMap = {}) {
    const categoryId = categoryFilter === 'all' ? 'all' : normalizeBookCategory(categoryFilter);
    const categoryBooks = list.filter(book => book && book.title
        && (categoryId === 'all' || normalizeBookCategory(book.categoryId) === categoryId));
    const search = String(filter || '').toLowerCase();
    const normalizedFilter = normalizeBookSearchText(search);
    const isDuplicateSearch = search === '#중복';
    const isMissingSearch = search === '#누락';
    const folderRulePrefix = '#폴더규칙';
    const isFolderRuleSearch = search === folderRulePrefix || search.startsWith(folderRulePrefix + ':');
    const folderRuleKeyword = isFolderRuleSearch ? search.slice(folderRulePrefix.length).replace(/^[:\s]*/, '').trim() : '';
    const normalizedFolderRuleKeyword = normalizeBookSearchText(folderRuleKeyword);
    const duplicateCounts = new Map();
    if (isDuplicateSearch) {
        categoryBooks.forEach(book => {
            const key = getCategorizedBookMatchKey(getTitleMatchParts(book.title).matchKey, book.categoryId);
            duplicateCounts.set(key, (duplicateCounts.get(key) || 0) + 1);
        });
    }
    return categoryBooks.filter(book => {
        if (isDuplicateSearch) {
            const key = getCategorizedBookMatchKey(getTitleMatchParts(book.title).matchKey, book.categoryId);
            return duplicateCounts.get(key) > 1;
        }
        if (isMissingSearch) return getBookMissingVols(book, missingVolsMap).length > 0;
        if (isFolderRuleSearch) {
            const folderRule = String(book.folderRule || '').trim();
            if (!folderRule) return false;
            return !folderRuleKeyword || folderRule.toLowerCase().includes(folderRuleKeyword)
                || (normalizedFolderRuleKeyword && normalizeBookSearchText(folderRule).includes(normalizedFolderRuleKeyword));
        }
        return book.title.toLowerCase().includes(search)
            || (!!normalizedFilter && normalizeBookSearchText(book.title).includes(normalizedFilter));
    });
}

let renderListGeneration = 0;

async function renderList(filter = "", resetPage = false) {
    const generation = ++renderListGeneration;
    if (resetPage) currentPage = 1; // 검색/정렬 시 페이지 1로 리셋

    await ensureBookStoreReady();
    const [list, data] = await Promise.all([
        bookStoreGetAll(),
        storageLocalGet({ missingVolsMap: {}, sortOption: 'id_desc' })
    ]);
    if (generation !== renderListGeneration) return;

    listBody.innerHTML = '';
    hideFolderRulePreview();
    
    const completeCount = list.filter(b => b.type === 'complete').length;
    const incompleteCount = list.filter(b => b.type === 'incomplete').length;
    const excludeCount = list.filter(b => b.type === 'exclude').length;
    
    document.getElementById('stat-total').innerText = list.length.toLocaleString('ko-KR');
    document.getElementById('stat-complete').innerText = completeCount.toLocaleString('ko-KR');
    document.getElementById('stat-incomplete').innerText = incompleteCount.toLocaleString('ko-KR');
    document.getElementById('stat-exclude').innerText = excludeCount.toLocaleString('ko-KR');

    const folderRulePrefix = "#폴더규칙";
    const isDuplicateSearch = filter === "#중복";
    const isMissingSearch = filter === "#누락";
    const isFolderRuleSearch = filter === folderRulePrefix || filter.startsWith(folderRulePrefix + ":");
    const folderRuleKeyword = isFolderRuleSearch ? filter.slice(folderRulePrefix.length).replace(/^[:\s]*/, '').trim() : '';
    const filteredList = getFilteredBookList(list, filter, bookCategoryFilter, data.missingVolsMap);
    
    // 전체 페이지 계산 및 현재 페이지 보정
    totalPages = Math.ceil(filteredList.length / itemsPerPage) || 1;
    if (currentPage > totalPages) currentPage = totalPages;

    const countDisplay = document.getElementById('listCountDisplay');
    if (countDisplay) {
        const formattedCount = filteredList.length.toLocaleString('ko-KR');
        if (isDuplicateSearch) {
            countDisplay.innerHTML = `중복 의심 목록: 총 <span style="color:#fd7e14;">${formattedCount}</span>건 (공백/기호 무시 시 동일한 항목 묶음)`;
        } else if (isMissingSearch) {
            countDisplay.innerHTML = `누락 권수 등록 목록: 총 <span style="color:#e83e8c;">${formattedCount}</span>건 (누락 권수가 하나 이상인 도서)`;
        } else if (isFolderRuleSearch) {
            const keywordText = folderRuleKeyword ? `"${folderRuleKeyword}"(이)` : '등록된';
            countDisplay.innerHTML = `상위 폴더 규칙 ${keywordText}인 목록: 총 <span style="color:#20c997;">${formattedCount}</span>건`;
        } else if (filter.trim() === "") {
            countDisplay.innerHTML = `${bookCategoryFilter === 'all' ? '전체' : getBookCategoryLabel(bookCategoryFilter)} 목록: 총 <span style="color:#0d6efd;">${formattedCount}</span>건 (현재 <b style="color:var(--text);">${currentPage} / ${totalPages}</b> 페이지)`;
        } else {
            countDisplay.innerHTML = `검색 결과: 총 <span style="color:#e83e8c;">${formattedCount}</span>건 (현재 <b style="color:var(--text);">${currentPage} / ${totalPages}</b> 페이지)`;
        }
    }

    // 정렬 로직 적용
    let sortFn;
    switch(data.sortOption) {
        case 'title_asc': sortFn = (a, b) => (a.title || '').localeCompare(b.title || ''); break;
        case 'title_desc': sortFn = (a, b) => (b.title || '').localeCompare(a.title || ''); break;
        case 'date_asc': sortFn = (a, b) => (parseDateStr(a.date) - parseDateStr(b.date)) || ((a.id || 0) - (b.id || 0)); break;
        case 'date_desc': sortFn = (a, b) => (parseDateStr(b.date) - parseDateStr(a.date)) || ((b.id || 0) - (a.id || 0)); break;
        case 'id_asc': sortFn = (a, b) => (a.id || 0) - (b.id || 0); break;
        case 'id_desc': 
        default: sortFn = (a, b) => (b.id || 0) - (a.id || 0); break;
    }
    
    if (isDuplicateSearch) {
        filteredList.sort((a, b) => {
            const normA = getCategorizedBookMatchKey(getTitleMatchParts(a.title || '').matchKey, a.categoryId);
            const normB = getCategorizedBookMatchKey(getTitleMatchParts(b.title || '').matchKey, b.categoryId);
            if (normA < normB) return -1;
            if (normA > normB) return 1;
            return sortFn(a, b);
        });
    } else {
        filteredList.sort(sortFn);
    }

    // 데이터 자르기 (Slice)
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = Math.min(startIndex + itemsPerPage, filteredList.length);
    const pageItems = filteredList.slice(startIndex, endIndex);

    // 화면에 그리기
    const fragment = document.createDocumentFragment();
    let prevNorm = null;

    pageItems.forEach(book => {
        const displayMissingVols = getBookMissingVols(book, data.missingVolsMap);
        if (isDuplicateSearch) {
            const normTitle = getCategorizedBookMatchKey(getTitleMatchParts(book.title || '').matchKey, book.categoryId);
            if (normTitle !== prevNorm) {
                prevNorm = normTitle;
                const groupTr = document.createElement('tr');
                groupTr.className = 'group-header-tr';
                groupTr.innerHTML = `<td colspan="8" style="text-align: left; padding: 6px 12px; font-weight: bold; font-size: 12px; background-color: rgba(127, 127, 127, 0.1); color: var(--text); border-bottom: 2px solid #fd7e14; border-top: 2px solid var(--border);">📦 동일 항목 그룹: <span style="color:#fd7e14;">${getBookCategoryLabel(book.categoryId)} · ${escapeOptionsHtml(book.title)}</span></td>`;
                fragment.appendChild(groupTr);
            }
        }

        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td class="book-type-cell">
            <select aria-label="도서 타입" class="edit-type" data-id="${book.id}" data-type="${book.type}" style="padding: 4px;">
              <option value="exclude" ${book.type==='exclude'?'selected':''}>제외</option>
              <option value="incomplete" ${book.type==='incomplete'?'selected':''}>미완</option>
              <option value="complete" ${book.type==='complete'?'selected':''}>완결</option>
            </select>
          </td>
          <td class="book-category-cell">
            <select aria-label="도서 분류" class="edit-category" data-id="${book.id}">${getBookCategoryOptionsHtml(book.categoryId)}</select>
          </td>
          <td class="book-title-cell">
            <div class="title-correction-editor">
              <input type="text" class="edit-title" value="${escapeOptionsHtml(book.title)}" data-id="${book.id}">
              <button type="button" class="btn-title-correction-bulk" data-id="${book.id}">제목정정</button>
            </div>
          </td>
          <td class="book-folder-cell">
            <div class="folder-rule-editor">
              <input type="text" class="edit-folder-rule" value="${escapeOptionsHtml(book.folderRule)}" data-id="${book.id}" placeholder="상위 폴더 규칙">
              <button type="button" class="btn-folder-rule-bulk" data-id="${book.id}">일괄 수정</button>
            </div>
          </td>
          <td class="book-resolution-cell"><input type="text" class="edit-res" value="${escapeOptionsHtml(book.resolution)}" data-id="${book.id}" placeholder="해상도" style="width:100%"></td>
          
          <td class="book-volume-cell" style="position:relative; vertical-align:middle; padding:0;">
            <div style="display:flex; align-items:center; justify-content:center; gap:4px; width:100%; height:100%;">
              <input type="text" class="edit-vol" value="${escapeOptionsHtml(book.lastVol)}" data-id="${book.id}" placeholder="권수" style="width:100%; min-width:52px; margin:0; padding:4px;">
              ${displayMissingVols.length > 0
                  ? `<span class="missing-badge" style="flex-shrink:0; padding:2px 4px;" data-id="${book.id}">${displayMissingVols.length}누락</span>`
                  : `<span class="missing-badge empty" style="flex-shrink:0; padding:2px 4px;" data-id="${book.id}">+누락</span>`}
            </div>
          </td>
          
          <td class="book-date-cell" style="color:var(--text-muted); font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${formatDisplayDate(book.date)}</td>
          <td class="book-actions-cell">
              <button type="button" class="btn-save" data-id="${book.id}" aria-label="저장"><span class="option-action-icon" style="--action-icon: url('images/floppy-disk-solid-full.svg')" aria-hidden="true"></span></button>
              <button type="button" class="btn-del" data-id="${book.id}" aria-label="삭제"><span class="option-action-icon" style="--action-icon: url('images/trash-solid-full.svg')" aria-hidden="true"></span></button>
          </td>
        `;
        tr.querySelectorAll('.btn-save, .btn-del').forEach(button => {
            BookCategoryUI.attachTooltip(button, button.getAttribute('aria-label'));
        });
        fragment.appendChild(tr);
    });
    
    listBody.appendChild(fragment);
    
    // 페이지네이션 버튼 렌더링 호출
    renderPagination();
}

// 하단 페이지네이션 버튼 생성 로직
function renderPagination() {
    const container = document.getElementById('paginationContainer');
    if (!container) return;
    container.innerHTML = '';

    if (totalPages <= 1) return;

    const createBtn = (text, targetPage, disabled = false, active = false) => {
        const btn = document.createElement('button');
        btn.className = 'page-btn' + (active ? ' active' : '');
        btn.innerHTML = text;
        btn.disabled = disabled;
        
        if (!disabled && !active) {
            btn.onclick = () => {
                currentPage = targetPage;
                void runOptionsAsyncTask(
                    () => renderList(document.getElementById('searchInput').value, false),
                    '도서 목록 페이지 이동'
                );
                window.scrollTo({ top: 0, behavior: 'smooth' }); // 페이지 이동 시 맨 위로
            };
        }
        return btn;
    };

    // 처음, 이전 버튼
    container.appendChild(createBtn('«', 1, currentPage === 1));
    container.appendChild(createBtn('‹', currentPage - 1, currentPage === 1));

    // 페이지 숫자 목록 (현재 페이지 기준으로 +- 2개씩 표시, 최대 5개)
    let startPage = Math.max(1, currentPage - 2);
    let endPage = Math.min(totalPages, startPage + 4);
    if (endPage - startPage < 4) {
        startPage = Math.max(1, endPage - 4);
    }

    for (let i = startPage; i <= endPage; i++) {
        container.appendChild(createBtn(i, i, false, i === currentPage));
    }

    // 다음, 마지막 버튼
    container.appendChild(createBtn('›', currentPage + 1, currentPage === totalPages));
    container.appendChild(createBtn('»', totalPages, currentPage === totalPages));
}

const undoButton = document.getElementById('undoBtn');
let pendingBookUndo = null;
let undoHideTimer = null;

function cloneUndoValue(value) {
    if (typeof structuredClone === 'function') return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
}

function hydrateRestoredBookMissingVols(bookList, missingVolsMap) {
    if (!Array.isArray(bookList) || !missingVolsMap || typeof missingVolsMap !== 'object') {
        return bookList;
    }

    return bookList.map(book => {
        if (!book || typeof book !== 'object' || Array.isArray(book.missingVols)) return book;
        const mappedMissingVols = missingVolsMap[String(book.id)];
        return Array.isArray(mappedMissingVols)
            ? { ...book, missingVols: [...mappedMissingVols] }
            : book;
    });
}

function getCurrentBookFilter() {
    const searchInput = document.getElementById('searchInput');
    return searchInput ? searchInput.value : '';
}

async function renderCurrentBookList() {
    await renderList(getCurrentBookFilter(), false);
}

function clearBookUndo() {
    pendingBookUndo = null;
    if (undoHideTimer) {
        clearTimeout(undoHideTimer);
        undoHideTimer = null;
    }
    if (undoButton) undoButton.style.display = 'none';
}

function setBookUndo(undoState) {
    pendingBookUndo = undoState;
    if (!undoButton) return;

    if (undoHideTimer) clearTimeout(undoHideTimer);
    undoButton.style.display = 'block';
    undoHideTimer = setTimeout(() => {
        if (pendingBookUndo === undoState) clearBookUndo();
    }, 15000);
}

async function saveWithUndo(newList, successMsg, additionalValues = {}, previousList = null, expectedRevision = null) {
    return bookStoreWithSyncLock(async () => {
        await ensureBookStoreReady();

        let undoList = previousList;
        let replaceRevision = expectedRevision;
        if (undoList === null || replaceRevision === null) {
            const currentSnapshot = await bookStoreGetAllWithRevision();
            if (undoList === null) undoList = currentSnapshot.bookList;
            if (replaceRevision === null) replaceRevision = currentSnapshot.revision;
        }
        const undoSnapshot = cloneUndoValue(undoList);
        const settingKeys = Object.keys(additionalValues);
        const knownSettingDefaults = {
            allowedSites: [],
            disabledMatchingBoards: [],
            filterWords: [],
            editionKeywords: getDefaultEditionKeywords(),
            missingVolsMap: {},
            titleCorrections: {}
        };
        const settingDefaults = Object.fromEntries(settingKeys.map(key => [
            key,
            Object.prototype.hasOwnProperty.call(knownSettingDefaults, key)
                ? knownSettingDefaults[key]
                : null
        ]));
        const previousSettings = settingKeys.length > 0
            ? await storageLocalGet(settingDefaults)
            : {};

        const listToStore = hydrateRestoredBookMissingVols(newList, additionalValues.missingVolsMap);
        const replaceResult = await bookStoreReplaceAll(listToStore, replaceRevision);
        setBookUndo({
            type: 'replace',
            bookList: undoSnapshot,
            settings: previousSettings,
            expectedRevision: replaceResult.revision
        });

        if (settingKeys.length > 0) await storageLocalSet(additionalValues);
        await bookStorePublishChange({
            type: 'reload',
            reason: 'options-bulk-update',
            revision: replaceResult.revision
        });

        if (successMsg) showInfoToast(successMsg);
        await renderCurrentBookList();
    });
}

async function saveSingleBookWithUndo(book, previousBook, successMsg) {
    await ensureBookStoreReady();
    const undoBook = cloneUndoValue(previousBook);
    const changedValues = {};
    Object.keys(book || {}).forEach(key => {
        if (key === 'id' || key.startsWith('_')) return;
        if (book[key] !== previousBook[key]) changedValues[key] = book[key];
    });
    const savedBook = await bookStorePutByTarget({
        id: previousBook.id,
        matchKey: getTitleMatchParts(previousBook.title || '').matchKey
    }, currentBook => {
        if (!currentBook) throw new Error('수정할 도서 데이터를 찾을 수 없습니다.');
        return {
            ...currentBook,
            ...changedValues,
            id: currentBook.id
        };
    });
    const previousValues = {};
    const savedValues = {};
    Object.keys(changedValues).forEach(key => {
        previousValues[key] = undoBook[key];
        savedValues[key] = savedBook[key];
    });
    setBookUndo({
        type: 'patch',
        bookId: savedBook.id,
        matchKey: getTitleMatchParts(savedBook.title || '').matchKey,
        previousValues,
        savedValues
    });
    await bookStorePublishChange({ type: 'upsert', book: savedBook });

    if (successMsg) showInfoToast(successMsg);
    await renderCurrentBookList();
}

async function deleteSingleBookWithUndo(book, successMsg) {
    await ensureBookStoreReady();
    const undoBook = cloneUndoValue(book);
    const deletedBook = await bookStoreDelete(book.id);
    if (!deletedBook) return;
    setBookUndo({ type: 'restore', book: undoBook });
    await bookStorePublishChange({ type: 'delete', id: deletedBook.id, book: deletedBook });

    if (successMsg) showInfoToast(successMsg);
    await renderCurrentBookList();
}

if (undoButton) {
    undoButton.onclick = async () => {
        if (!pendingBookUndo) return;
        const finishBusy = ButtonUI.start(undoButton);
        if (!finishBusy) return;
        if (undoHideTimer) {
            clearTimeout(undoHideTimer);
            undoHideTimer = null;
        }

        const undoState = pendingBookUndo;

        try {
            await ensureBookStoreReady();
            if (undoState.type === 'replace') {
                await bookStoreWithSyncLock(async () => {
                    const replaceResult = await bookStoreReplaceAll(
                        undoState.bookList,
                        undoState.expectedRevision
                    );
                    if (Object.keys(undoState.settings).length > 0) {
                        await storageLocalSet(undoState.settings);
                        renderRestoredSettingPanels(undoState.settings);
                    }
                    await bookStorePublishChange({
                        type: 'reload',
                        reason: 'options-undo-bulk',
                        revision: replaceResult.revision
                    });
                });
            } else if (undoState.type === 'patch') {
                const restoredBook = await bookStorePutByTarget({
                    id: undoState.bookId,
                    matchKey: undoState.matchKey
                }, currentBook => {
                    if (!currentBook) throw new Error('실행 취소할 도서 데이터를 찾을 수 없습니다.');

                    const restoredValues = { ...currentBook };
                    Object.keys(undoState.savedValues).forEach(key => {
                        if (currentBook[key] !== undoState.savedValues[key]) {
                            if (key === 'date') return;
                            throw new Error('도서가 다른 화면에서 변경되어 실행 취소할 수 없습니다.');
                        }
                        if (undoState.previousValues[key] === undefined) delete restoredValues[key];
                        else restoredValues[key] = undoState.previousValues[key];
                    });
                    return restoredValues;
                });
                await bookStorePublishChange({ type: 'upsert', book: restoredBook });
            } else if (undoState.type === 'restore') {
                const restoredBook = await bookStorePutByTarget({ id: undoState.book.id }, currentBook => {
                    if (currentBook) throw new Error('같은 ID의 도서가 이미 있어 복구할 수 없습니다.');
                    return undoState.book;
                });
                await bookStorePublishChange({ type: 'upsert', book: restoredBook });
            }

            clearBookUndo();
            showInfoToast('⏪ 방금 전 작업이 완벽하게 취소(복구)되었습니다.');
            await renderCurrentBookList();
        } catch (error) {
            setBookUndo(undoState);
            showInfoToast('❌ 실행 취소 중 오류가 발생했습니다.', true);
            console.error('도서 작업 실행 취소 실패:', error);
        } finally {
            finishBusy();
        }
    };
}

document.getElementById('batchUpdateBtn').onclick = async () => {
    const targetType = document.getElementById('batchTypeSelect').value;
    const targetCategory = document.getElementById('batchCategorySelect').value;
    const changes = {};
    const descriptions = [];
    if (['exclude', 'incomplete', 'complete'].includes(targetType)) {
        changes.type = targetType;
        descriptions.push(`타입: ${{ exclude: '제외', incomplete: '미완', complete: '완결' }[targetType]}`);
    }
    if (targetCategory !== 'unchanged') {
        changes.categoryId = normalizeBookCategory(targetCategory);
        descriptions.push(`분류: ${getBookCategoryLabel(changes.categoryId)}`);
    }
    if (descriptions.length === 0) {
        showInfoToast('변경할 타입 또는 분류를 선택해주세요.');
        return;
    }

    const button = document.getElementById('batchUpdateBtn');
    const finishBusy = ButtonUI.start(button);
    if (!finishBusy) return;
    try {
        await ensureBookStoreReady();
        const [bookSnapshot, data] = await Promise.all([
            bookStoreGetAllWithRevision(),
            storageLocalGet({ missingVolsMap: {} })
        ]);
        const { bookList: list, revision } = bookSnapshot;
        const targets = getFilteredBookList(list, getCurrentBookFilter(), bookCategoryFilter, data.missingVolsMap);
        if (targets.length === 0) {
            showInfoToast('현재 검색 조건에 맞는 도서가 없습니다.');
            return;
        }
        if (!confirm(`현재 검색된 전체 ${targets.length.toLocaleString('ko-KR')}건을 변경하시겠습니까?\n${descriptions.join(' / ')}`)) return;
        const targetIds = new Set(targets.map(book => book.id));
        const date = new Date().toISOString();
        const updatedList = list.map(book => targetIds.has(book.id) ? { ...book, ...changes, date } : book);
        await saveWithUndo(updatedList, `${targets.length.toLocaleString('ko-KR')}건의 ${descriptions.join(' / ')} 변경이 완료되었습니다.`, {}, list, revision);
    } catch (error) {
        showInfoToast('도서 목록을 일괄 변경하지 못했습니다.', true);
        console.error('도서 목록 일괄 변경 실패:', error);
    } finally {
        finishBusy();
    }
};

// ============================================================================
// [수정됨] 백업 (내보내기) 로직: 도서 목록 + 사이트 설정 + 금지어 설정 모두 포함
// ============================================================================
document.getElementById('exportBtn').onclick = async () => {
    const finishBusy = ButtonUI.start(document.getElementById('exportBtn'));
    if (!finishBusy) return;
    try {
        await ensureBookStoreReady();
        const [bookList, data] = await Promise.all([
            bookStoreGetAll(),
            storageLocalGet({ missingVolsMap: {}, allowedSites: [], disabledMatchingBoards: [], filterWords: [], editionKeywords: getDefaultEditionKeywords() })
        ]);
        // 객체(Object) 형태로 데이터를 묶어서 백업
        const exportData = {
            bookList,
            missingVolsMap: data.missingVolsMap,
            allowedSites: data.allowedSites,
            disabledMatchingBoards: data.disabledMatchingBoards,
            filterWords: data.filterWords,
            editionKeywords: data.editionKeywords
        };
        
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'book_manager_backup.json'; 
        a.click();
        URL.revokeObjectURL(url);

        const now = new Date();
        const backupTime = now.toLocaleString('ko-KR'); 
        await storageLocalSet({ lastBackup: backupTime });
        const timeSpan = document.getElementById('lastBackupTime');
        if(timeSpan) timeSpan.innerText = `최근 백업: ${backupTime}`;
    } catch (error) {
        showInfoToast('❌ 백업 파일을 만드는 중 오류가 발생했습니다.', true);
        console.error('도서 목록 내보내기 실패:', error);
    } finally {
        finishBusy();
    }
};

document.getElementById('importBtn').onclick = () => document.getElementById('fileInput').click();

function renderRestoredSettingPanels(settings) {
    if (Object.prototype.hasOwnProperty.call(settings, 'allowedSites')) renderSites();
    if (Object.prototype.hasOwnProperty.call(settings, 'filterWords')) renderFilters();
    if (Object.prototype.hasOwnProperty.call(settings, 'editionKeywords')) renderEditionKeywords();
}

// ============================================================================
// [수정됨] 복구 (불러오기) 로직: 신규 포맷 및 구버전 포맷(하위 호환) 완벽 지원
// ============================================================================
document.getElementById('fileInput').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (!confirm('경고: 파일의 데이터가 기존 데이터를 완전히 덮어씁니다. 계속하시겠습니까?\n(오류 시 우측 하단의 실행 취소 버튼으로 되돌릴 수 있습니다)')) {
        e.target.value = '';
        return;
    }

    const finishBusy = ButtonUI.start(document.getElementById('importBtn'));
    if (!finishBusy) return;
    try {
        const importedData = JSON.parse(await file.text());

        // 1. 신규 포맷 검사 (객체 형태: 도서 목록 + 사이트 설정 + 금지어)
        if (importedData && typeof importedData === 'object' && !Array.isArray(importedData)) {
            const restoredSettings = {};

            // 사이트 설정이 존재하면 복구
            if (Array.isArray(importedData.allowedSites)) {
                restoredSettings.allowedSites = SiteRules.migrate(importedData.allowedSites);
            }
            if (Array.isArray(importedData.disabledMatchingBoards)) {
                restoredSettings.disabledMatchingBoards = SiteRules.boardMatching.list(importedData.disabledMatchingBoards);
            }

            // 필터(금지어) 설정이 존재하면 복구
            if (Array.isArray(importedData.filterWords)) {
                restoredSettings.filterWords = importedData.filterWords;
            }

            if (Array.isArray(importedData.editionKeywords)) {
                restoredSettings.editionKeywords = importedData.editionKeywords;
            }

            if (importedData.missingVolsMap && typeof importedData.missingVolsMap === 'object' && !Array.isArray(importedData.missingVolsMap)) {
                restoredSettings.missingVolsMap = importedData.missingVolsMap;
            }

            const hasSettings = Object.keys(restoredSettings).length > 0;

            // 도서 목록이 존재하면 복구 (기존 saveWithUndo 재활용하여 취소 기능 유지)
            if (Array.isArray(importedData.bookList)) {
                await saveWithUndo(
                    importedData.bookList,
                    '✅ 도서 목록 및 추가 설정 복구가 완료되었습니다.',
                    restoredSettings
                );
                renderRestoredSettingPanels(restoredSettings);
            } else if (hasSettings) {
                await storageLocalSet(restoredSettings);
                renderRestoredSettingPanels(restoredSettings);
                if (Object.prototype.hasOwnProperty.call(restoredSettings, 'missingVolsMap')) {
                    await renderCurrentBookList();
                }
                showInfoToast('✅ 추가 설정(사이트/금지어) 복구가 완료되었습니다.');
            } else {
                showInfoToast('❌ 유효한 백업 데이터가 없습니다.', true);
            }
        }
        // 2. 구버전 포맷 검사 (배열 형태: 과거에 도서 목록만 백업했던 파일)
        else if (Array.isArray(importedData)) {
            await saveWithUndo(importedData, '✅ 도서 목록 복구가 완료되었습니다. (구버전 백업 파일 호환 적용)');
        }
        else {
            showInfoToast('❌ 올바른 백업 파일 형식이 아닙니다.', true);
        }
    } catch (error) {
        showInfoToast('❌ 백업 파일을 불러오는 중 오류가 발생했습니다.', true);
        console.error('도서 목록 가져오기 실패:', error);
    } finally {
        e.target.value = '';
        finishBusy();
    }
};

// ============================================================================
// [신규 추가] 타임머신 스냅샷 렌더링 및 복원 로직
// ============================================================================
async function renderSnapshots() {
    const container = document.getElementById('snapshotList');
    if (!container) return;
    try {
        const snapshots = await db.snapshots.orderBy('timestamp').reverse().toArray();
        if (snapshots.length === 0) {
            container.innerHTML = '<li class="snapshot-empty">저장된 복원 지점이 없습니다. 일일 백업 또는 Google 동기화로 목록을 교체하기 전에 생성됩니다.</li>';
            return;
        }
        container.innerHTML = snapshots.map(snap => {
            const date = new Date(snap.timestamp);
            const displayTime = `${date.getFullYear()}년 ${date.getMonth()+1}월 ${date.getDate()}일 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
            const bookCount = snap.data && snap.data.bookList ? snap.data.bookList.length : 0;
            return `
                <li class="snapshot-item">
                    <div class="snapshot-details">
                        <strong>${escapeOptionsHtml(snap.dateStr)} 자동 백업</strong>
                        <span>저장 시간: ${displayTime} · 도서 ${bookCount.toLocaleString('ko-KR')}건</span>
                    </div>
                    <button class="btn-restore-snap backup-secondary" type="button" data-id="${snap.id}">이 시점으로 복원</button>
                </li>`;
        }).join('');
        
        document.querySelectorAll('.btn-restore-snap').forEach(btn => {
            btn.onclick = () => {
                void runOptionsAsyncTask(async () => {
                    const id = parseInt(btn.dataset.id, 10);
                    if (!confirm('정말로 이 시점의 데이터로 되돌리시겠습니까?\n현재 저장된 모든 데이터는 해당 시점의 데이터로 덮어씌워집니다.')) return;

                    const snap = await db.snapshots.get(id);
                    if (!snap || !snap.data) return;

                    const restoredSettings = {};
                    if (Array.isArray(snap.data.allowedSites)) restoredSettings.allowedSites = SiteRules.migrate(snap.data.allowedSites);
                    if (Array.isArray(snap.data.disabledMatchingBoards)) {
                        restoredSettings.disabledMatchingBoards = SiteRules.boardMatching.list(snap.data.disabledMatchingBoards);
                    }
                    if (Array.isArray(snap.data.filterWords)) restoredSettings.filterWords = snap.data.filterWords;
                    if (Array.isArray(snap.data.editionKeywords)) restoredSettings.editionKeywords = snap.data.editionKeywords;
                    if (snap.data.missingVolsMap && typeof snap.data.missingVolsMap === 'object' && !Array.isArray(snap.data.missingVolsMap)) {
                        restoredSettings.missingVolsMap = snap.data.missingVolsMap;
                    }

                    const hasSettings = Object.keys(restoredSettings).length > 0;
                    if (Array.isArray(snap.data.bookList)) {
                        await saveWithUndo(
                            snap.data.bookList,
                            '✅ 선택한 시점으로 복원이 완료되었습니다.',
                            restoredSettings
                        );
                        renderRestoredSettingPanels(restoredSettings);
                    } else if (hasSettings) {
                        await storageLocalSet(restoredSettings);
                        renderRestoredSettingPanels(restoredSettings);
                        if (Object.prototype.hasOwnProperty.call(restoredSettings, 'missingVolsMap')) {
                            await renderCurrentBookList();
                        }
                        showInfoToast('✅ 추가 설정(사이트/금지어) 복구가 완료되었습니다.');
                    }
                }, '스냅샷 복원', btn);
            };
        });
    } catch (err) {
        container.innerHTML = '<li class="snapshot-empty is-error" role="alert">복원 지점을 불러오지 못했습니다.</li>';
    }
}

const bulkInput = document.getElementById('bulkInput');
const bulkPreview = document.getElementById('bulkPreview');
const bulkPanel = document.getElementById('bulkPanel');
const bulkPanelToggle = document.getElementById('bulkPanelToggle');

function updateBulkPanelToggle(expanded) {
    const isCollapsed = !expanded;
    bulkPanelToggle.setAttribute('aria-label', `새로운 도서 일괄 등록 ${isCollapsed ? '펼치기' : '접기'}`);
}

bulkInput.addEventListener('input', async () => {
    await customFiltersReady;
    const lines = bulkInput.value.split('\n').filter(t => t.trim());
    if (lines.length === 0) { 
        bulkPreview.style.display = 'none'; 
        return; 
    }
    
    bulkPreview.style.display = 'block';
    const line = lines[0]; 
    
    const resMatch = line.match(/\d{3,4}\s*px/gi);
    const parsedVol = String(getBookVolume(line, 'bulk') || '');
    
    let cleanTitle = cleanSiteTitle(line)
      .replace(/\d+\s*권/g, '')
      .replace(/완결/g, '')
      .replace(/개$/g, '')
      .replace(/(\d+)?완/g, '')
      .replace(/\s?완$/g, '')
      .replace(/[^a-zA-Z0-9가-힣ㄱ-ㅎㅏ-ㅣ\sぁ-んァ-ヶー一-龥()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    let extras = lines.length > 1 ? `<span style="color:var(--text-muted); float:right;">(+ 외 ${lines.length - 1}건)</span>` : '';
    
    bulkPreview.innerHTML = `
        <span style="display:inline-block; margin-bottom:5px;"><b>👀 첫 번째 줄 파싱 결과</b> ${extras}</span><br>
        📚 제목: <span style="color:#0d6efd; font-weight:bold;">${cleanTitle || '(없음)'}</span> | 
        📑 권수: <span style="color:#e83e8c; font-weight:bold;">${parsedVol || '(없음)'}</span> | 
        📺 해상도: <span style="color:#20c997; font-weight:bold;">${resMatch ? Array.from(new Set(resMatch)).join(',') : '(없음)'}</span>
    `;
});

document.getElementById('saveBtn').onclick = async () => {
    const btn = document.getElementById('saveBtn');
    const finishBusy = ButtonUI.start(btn);
    if (!finishBusy) return;
    try {
        await customFiltersReady;
        const lines = document.getElementById('bulkInput').value.split('\n').filter(t => t.trim());
        const selectedTypeSelect = document.getElementById('bulkTypeSelect');
        const targetType = selectedTypeSelect ? selectedTypeSelect.value : 'exclude';
        const targetCategory = normalizeBookCategory(document.getElementById('bulkCategorySelect')?.value);
        await storageLocalSet({ lastBulkType: targetType });
        await new Promise(resolve => setTimeout(resolve, 50));
        await ensureBookStoreReady();
        const bookSnapshot = await bookStoreGetAllWithRevision();
        let currentList = bookSnapshot.bookList;
        const previousList = [...currentList];
        let skippedCount = 0;

        // 매번 findIndex로 찾지 않도록 기존 목록을 Map 형태로 준비합니다.
        const titleMap = new Map();
        currentList.forEach((book, idx) => {
            if (book && book.title) {
                const normalized = getCategorizedBookMatchKey(getTitleMatchParts(book.title).matchKey, book.categoryId);
                const indexes = titleMap.get(normalized) || [];
                indexes.push(idx);
                titleMap.set(normalized, indexes);
            }
        });

        // 새 항목은 별도 배열에 모아 한 번에 합칩니다.
        const newBooks = [];
        const newBookIndexes = new Map();

        lines.forEach(line => {
            const resMatch = line.match(/\d{3,4}\s*px/gi);

            const parsedVol = String(getBookVolume(line, 'bulk') || '');

            let cleanTitle = cleanSiteTitle(line)
                .replace(/\d+\s*권/g, '')
                .replace(/완결/g, '')
                .replace(/개$/g, '')
                .replace(/(\d+)?완/g, '')
                .replace(/\s?완$/g, '')
                .replace(/[^a-zA-Z0-9가-힣ㄱ-ㅎㅏ-ㅣ\sぁ-んァ-ヶー一-龥()]/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();

            if (!cleanTitle) {
                skippedCount++;
                return;
            }

            const normalizedNewTitle = getCategorizedBookMatchKey(getTitleMatchParts(cleanTitle).matchKey, targetCategory);

            const bookData = {
                categoryId: targetCategory,
                type: targetType,
                title: cleanTitle,
                folderRule: "",
                resolution: resMatch ? Array.from(new Set(resMatch)).join(',') : "",
                lastVol: parsedVol,
                date: new Date().toISOString()
            };

            if (titleMap.has(normalizedNewTitle)) {
                const indexes = titleMap.get(normalizedNewTitle);
                if (indexes.length > 1) {
                    throw new Error(`[${getBookCategoryLabel(targetCategory)}] ${cleanTitle}: 같은 분류에 중복 항목이 있습니다. 목록에서 정리한 뒤 다시 등록해주세요.`);
                }
                const existingIdx = indexes[0];
                currentList[existingIdx] = { ...currentList[existingIdx], ...bookData };
            } else if (newBookIndexes.has(normalizedNewTitle)) {
                const newBookIndex = newBookIndexes.get(normalizedNewTitle);
                newBooks[newBookIndex] = { ...newBooks[newBookIndex], ...bookData };
            } else {
                newBookIndexes.set(normalizedNewTitle, newBooks.length);
                newBooks.push(bookData);
            }
        });

        // 기존 unshift처럼 최신 항목이 위로 오게 하려면, 새 책들을 뒤집은(reverse) 후 기존 목록 앞에 붙이면 됩니다.
        currentList = [...newBooks.reverse(), ...currentList];

        let typeNameKOR = targetType === 'exclude' ? '제외' : (targetType === 'complete' ? '완결' : '미완');
        let alertMsg = `[${getBookCategoryLabel(targetCategory)} · ${typeNameKOR}] 일괄 저장이 완료되었습니다.`;
        if (skippedCount > 0) alertMsg += `\n(단, 제목을 식별할 수 없는 ${skippedCount}개의 항목은 제외됨)`;

        await saveWithUndo(currentList, alertMsg, {}, previousList, bookSnapshot.revision);

        document.getElementById('bulkInput').value = '';
        const bulkPreview = document.getElementById('bulkPreview');
        if (bulkPreview) bulkPreview.style.display = 'none';
    } catch (error) {
        showInfoToast(escapeOptionsHtml(error.message || '도서 목록을 저장하는 중 오류가 발생했습니다.'), true);
        console.error('도서 목록 일괄 저장 실패:', error);
    } finally {
        finishBusy();
    }
};

document.body.onclick = async (e) => {
    const button = e.target.closest('button.btn-save, button.btn-del, button.btn-title-correction-bulk, button.btn-folder-rule-bulk, button.tag-delete');
    if (!button) return;
    const finishBusy = ButtonUI.start(button);
    if (!finishBusy) return;
    const id = parseFloat(button.dataset.id);
    const filterWord = button.dataset.filter;
    const editionKeyword = button.dataset.editionKeyword;

    try {
        if (id && button.classList.contains('btn-del')) {
            await ensureBookStoreReady();
            const book = await bookStoreGet(id);
            if (book) await deleteSingleBookWithUndo(book, null);
        } else if (id && button.classList.contains('btn-save')) {
            await ensureBookStoreReady();
            const previousBook = await bookStoreGet(id);
            const row = button.closest('tr');
            if (previousBook && row) {
                const newTitle = row.querySelector('.edit-title').value.trim();
                if (!newTitle) {
                    showInfoToast('❌ 제목은 비워둘 수 없습니다!', true);
                    return;
                }

                const updatedBook = {
                    ...previousBook,
                    type: row.querySelector('.edit-type').value,
                    categoryId: normalizeBookCategory(row.querySelector('.edit-category').value),
                    title: newTitle,
                    resolution: row.querySelector('.edit-res').value.trim(),
                    lastVol: row.querySelector('.edit-vol').value.trim(),
                    folderRule: row.querySelector('.edit-folder-rule').value.trim(),
                    date: new Date().toISOString()
                };
                await saveSingleBookWithUndo(updatedBook, previousBook, '✅ 수정이 완료되었습니다.');
            }
        } else if (id && button.classList.contains('btn-title-correction-bulk')) {
            await ensureBookStoreReady();
            const [bookSnapshot, data] = await Promise.all([
                bookStoreGetAllWithRevision(),
                storageLocalGet({ titleCorrections: {} })
            ]);
            const { bookList: list, revision } = bookSnapshot;
            const baseIndex = list.findIndex(b => b.id === id);
            if (baseIndex < 0) return;

            const row = button.closest('tr');
            if (!row) return;

            const nextTitle = (row.querySelector('.edit-title')?.value || '').trim();
            const baseTitle = String(list[baseIndex].title || '').trim();
            if (!nextTitle) {
                showInfoToast('❌ 제목은 비워둘 수 없습니다!', true);
                return;
            }
            if (baseTitle === nextTitle) {
                showInfoToast('⚠️ 변경값이 동일해 제목을 정정할 대상이 없습니다.');
                return;
            }

            const baseCategory = normalizeBookCategory(list[baseIndex].categoryId);
            const isSameCategoryTitle = book => String(book.title || '').trim() === baseTitle
                && normalizeBookCategory(book.categoryId) === baseCategory;
            const targetCount = list.filter(isSameCategoryTitle).length;
            if (targetCount <= 0) return;
            if (!confirm(`[${getBookCategoryLabel(baseCategory)}] "${baseTitle}" 제목으로 등록된 ${targetCount}건을 "${nextTitle}"(으)로 정정할까요?`)) return;

            const now = new Date().toISOString();
            const updatedList = list.map(book => {
                if (!isSameCategoryTitle(book)) return book;
                return { ...book, title: nextTitle, date: now };
            });
            const nextCorrections = { ...(data.titleCorrections || {}) };
            Object.keys(nextCorrections).forEach(key => {
                if (getStoredCorrectionTitle(nextCorrections[key]) === baseTitle
                    && nextCorrections[key]?.categoryId === baseCategory) {
                    nextCorrections[key] = typeof nextCorrections[key] === 'object'
                        ? { ...nextCorrections[key], correctedTitle: nextTitle, editionKey: getTitleMatchParts(nextTitle).editionKey }
                        : nextTitle;
                }
            });
            const globalCorrectionKey = `*::category=${baseCategory}::${normalizeTitleCorrectionKeyPart(baseTitle)}`;
            nextCorrections[globalCorrectionKey] = {
                categoryId: baseCategory,
                correctedTitle: nextTitle,
                bookId: list[baseIndex].id,
                editionKey: getTitleMatchParts(nextTitle).editionKey
            };

            await saveWithUndo(
                updatedList,
                `✅ ${targetCount}건의 도서 제목을 "${nextTitle}"(으)로 정정했습니다.`,
                { titleCorrections: nextCorrections },
                list,
                revision
            );
        } else if (id && button.classList.contains('btn-folder-rule-bulk')) {
            await ensureBookStoreReady();
            const bookSnapshot = await bookStoreGetAllWithRevision();
            const list = bookSnapshot.bookList;
            const baseIndex = list.findIndex(b => b.id === id);
            if (baseIndex < 0) return;

            const row = button.closest('tr');
            if (!row) return;

            const nextRule = (row.querySelector('.edit-folder-rule')?.value || '').trim();
            const baseRule = String(list[baseIndex].folderRule || '').trim();

            if (baseRule === nextRule) {
                showInfoToast('⚠️ 변경값이 동일해 일괄 수정할 대상이 없습니다.');
                return;
            }

            const targetCount = list.filter(book => String(book.folderRule || '').trim() === baseRule).length;
            if (targetCount <= 0) return;

            const targetLabel = baseRule || '(미설정)';
            const changedLabel = nextRule || '(비움)';
            if (!confirm(`"[${targetLabel}]" 규칙으로 등록된 ${targetCount}건을 "${changedLabel}"(으)로 일괄 수정할까요?`)) return;

            const now = new Date().toISOString();
            const updatedList = list.map(book => {
                const currentRule = String(book.folderRule || '').trim();
                if (currentRule !== baseRule) return book;
                return { ...book, folderRule: nextRule, date: now };
            });
            await saveWithUndo(
                updatedList,
                `✅ 규칙 "${changedLabel}"(으)로 ${targetCount}건의 상위 폴더 규칙을 일괄 수정했습니다.`,
                {},
                list,
                bookSnapshot.revision
            );
        } else if (filterWord) {
            const data = await storageLocalGet({ filterWords: [] });
            const filters = Array.isArray(data.filterWords) ? data.filterWords : [];
            await storageLocalSet({ filterWords: filters.filter(item => item !== filterWord) });
            renderFilters();
        } else if (editionKeyword !== undefined) {
            const data = await storageLocalGet({ editionKeywords: getDefaultEditionKeywords() });
            const keywords = Array.isArray(data.editionKeywords) ? data.editionKeywords : getDefaultEditionKeywords();
            await storageLocalSet({ editionKeywords: keywords.filter(keyword => keyword !== editionKeyword) });
            renderEditionKeywords();
        }
    } catch (error) {
        showInfoToast('❌ 도서 목록 작업 중 오류가 발생했습니다.', true);
        console.error('도서 목록 작업 실패:', error);
    } finally {
        finishBusy();
    }
};

async function loadReleaseHistory() {
    const container = document.getElementById('releaseHistoryContainer');
    if (container.dataset.loaded === "true") return; 

    try {
        const response = await fetch('https://api.github.com/repos/dongkkase/Chrome_Library_Management/releases');
        if (!response.ok) throw new Error('GitHub API 응답 오류');
        const releases = await response.json();

        if (releases.length === 0) {
            container.innerHTML = '<div style="text-align: center; color: var(--text-muted); padding: 30px;">등록된 업데이트 내역이 없습니다.</div>';
            return;
        }

        let html = '';
        releases.forEach(rel => {
            const date = new Date(rel.published_at).toLocaleDateString('ko-KR');
            
            let lines = (rel.body || '').split('\n');
            let htmlLines = [];
            let inList = false;

            lines.forEach(line => {
                let trimmedLine = line.trimRight();
                
                let safeLine = trimmedLine.replace(/</g, '&lt;').replace(/>/g, '&gt;');
                safeLine = safeLine.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
                
                let h3Match = safeLine.match(/^\s*###\s+(.*)/);
                let h2Match = safeLine.match(/^\s*##\s+(.*)/);
                let h1Match = safeLine.match(/^\s*#\s+(.*)/);
                let listMatch = safeLine.match(/^(\s*)[-*]\s+(.*)/);

                if (h3Match) {
                    if (inList) { htmlLines.push('</ul>'); inList = false; }
                    htmlLines.push('<h4>' + h3Match[1] + '</h4>');
                } else if (h2Match) {
                    if (inList) { htmlLines.push('</ul>'); inList = false; }
                    htmlLines.push('<h3>' + h2Match[1] + '</h3>');
                } else if (h1Match) {
                    if (inList) { htmlLines.push('</ul>'); inList = false; }
                    htmlLines.push('<h3>' + h1Match[1] + '</h3>');
                } else if (listMatch) {
                    if (!inList) { htmlLines.push('<ul>'); inList = true; }
                    let indent = listMatch[1].length;
                    let text = listMatch[2];
                    let liClass = indent > 0 ? ' class="sub-li"' : '';
                    htmlLines.push(`<li${liClass}>${text}</li>`);
                } else if (safeLine.trim() === '') {
                    if (inList) { htmlLines.push('</ul>'); inList = false; }
                } else {
                    if (inList) { htmlLines.push('</ul>'); inList = false; }
                    htmlLines.push('<p>' + safeLine + '</p>');
                }
            });
            if (inList) htmlLines.push('</ul>');
            
            let bodyHtml = htmlLines.join('\n');

            html += `
                <div class="release-item">
                    <div class="release-version">
                        <span>🏷️ ${rel.name || rel.tag_name}</span>
                        <span class="release-date">${date}</span>
                    </div>
                    <div class="release-body">${bodyHtml}</div>
                </div>
            `;
        });
        container.innerHTML = html;
        container.dataset.loaded = "true";
    } catch (error) {
        container.innerHTML = `<div style="text-align: center; color: #dc3545; padding: 30px;">오류가 발생했습니다.<br>${error.message}</div>`;
    }
}

function initializeOptionDisclosures() {
    const entries = new Map();

    const applyStoredState = (entry, value) => {
        const expanded = typeof value === 'boolean'
            ? (entry.collapsedValue ? !value : value)
            : entry.defaultExpanded;
        if (entry.controller.getExpanded() !== expanded) {
            void entry.controller.setExpanded(expanded, { animate: false });
        }
    };

    const refreshStoredState = entry => {
        const revision = entry.revision;
        void storageLocalGet({ [entry.key]: null }).then(data => {
            if (entry.revision === revision && entry.pendingWrites === 0) {
                applyStoredState(entry, data[entry.key]);
            }
        }).catch(error => console.error('접기·펼치기 상태 확인 실패:', error));
    };

    const register = (panel, trigger, options, key, collapsedValue = false) => {
        const controller = LibraryMotion.bindDisclosure(panel, trigger, options);
        const entry = {
            key, controller, collapsedValue,
            defaultExpanded: options.expanded,
            revision: 0,
            pendingWrites: 0,
            writes: Promise.resolve()
        };
        entries.set(key, entry);
        trigger.addEventListener('click', () => {
            entry.revision++;
            entry.pendingWrites++;
            const expanded = controller.getExpanded();
            const value = collapsedValue ? !expanded : expanded;
            entry.writes = entry.writes.then(() => storageLocalSet({ [key]: value }))
                .catch(error => {
                    showInfoToast('접기·펼치기 상태를 저장하지 못했습니다.', true);
                    console.error('접기·펼치기 상태 저장 실패:', error);
                })
                .finally(() => {
                    entry.pendingWrites--;
                    if (entry.pendingWrites === 0) refreshStoredState(entry);
                });
        });
    };

    document.querySelectorAll('details[id]').forEach(panel => {
        const summary = panel.querySelector(':scope > summary');
        if (!summary) return;
        register(panel, summary, {
            expanded: panel.open,
            render: expanded => { panel.open = expanded; }
        }, `optionsPanelExpanded:${panel.id}`);
    });
    if (bulkPanel && bulkPanelToggle) {
        register(bulkPanel, bulkPanelToggle, {
            expanded: !bulkPanel.classList.contains('is-collapsed'),
            render: expanded => bulkPanel.classList.toggle('is-collapsed', !expanded),
            onChange: updateBulkPanelToggle
        }, 'bulkPanelCollapsed', true);
    }

    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;
        for (const [key, entry] of entries) {
            if (!Object.prototype.hasOwnProperty.call(changes, key)) continue;
            entry.revision++;
            if (entry.pendingWrites === 0) applyStoredState(entry, changes[key].newValue);
        }
    });
    const defaults = Object.fromEntries([...entries.keys()].map(key => [key, null]));
    void storageLocalGet(defaults).then(data => {
        for (const [key, entry] of entries) {
            if (entry.revision === 0) applyStoredState(entry, data[key]);
        }
    }).catch(error => console.error('접기·펼치기 상태 불러오기 실패:', error));
}

document.addEventListener('DOMContentLoaded', () => {
    document.addEventListener('change', event => {
        if (event.target.matches('input[role="switch"]')) void LibraryMotion.animateSwitch(event.target);
    }, true);
    initializeOptionDisclosures();
    void runOptionsAsyncTask(initializeBoardColumnSettings, '게시물 수 설정 불러오기');
    void runOptionsAsyncTask(initializeFullTitleSetting, '사이트 제목 전체 표시 설정 불러오기');
    void initializeQuickButtonSettings();

    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            
            const targetId = e.target.getAttribute('data-target');
            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            document.getElementById(targetId).classList.add('active');

            if (targetId === 'tab-history') {
                loadReleaseHistory();
            } else if (targetId === 'tab-backup') {
                renderSnapshots(); // 백업 탭 열릴 때 스냅샷 목록 갱신
            }
        });
    });

    const themeToggle = document.getElementById('themeToggle');
    const prefersDarkScheme = window.matchMedia("(prefers-color-scheme: dark)");

    chrome.storage.local.get(['darkMode'], (data) => {
        let isDark = data.darkMode;
        if (isDark === undefined) {
            isDark = prefersDarkScheme.matches; 
        }
        themeToggle.checked = isDark;
        if (isDark) document.body.classList.add('dark-mode');
    });

    themeToggle.addEventListener('change', (e) => {
        const isDark = e.target.checked;
        if (isDark) document.body.classList.add('dark-mode');
        else document.body.classList.remove('dark-mode');
        chrome.storage.local.set({ darkMode: isDark });
    });

    initializeBookCategoryControls();
    chrome.storage.local.get({ lastBackup: null, sortOption: 'id_desc', lastBulkType: 'exclude', bookCategoryFilter: 'all' }, (data) => {
        sortDropdown.setValue(data.sortOption);
        bookCategoryFilter = data.bookCategoryFilter === 'all' ? 'all' : normalizeBookCategory(data.bookCategoryFilter);
        categoryFilterDropdown.setValue(bookCategoryFilter);
        document.getElementById('categoryFilterControl').dataset.filtered = String(bookCategoryFilter !== 'all');
        
        const bulkTypeSelect = document.getElementById('bulkTypeSelect');
        if (bulkTypeSelect) {
            bulkTypeSelect.value = data.lastBulkType;
            bulkTypeSelect.addEventListener('change', (e) => {
                chrome.storage.local.set({ lastBulkType: e.target.value });
            });
        }

        void runOptionsAsyncTask(() => renderList('', true), '도서 목록 불러오기');
        renderSites();
        renderFilters(); 
        renderEditionKeywords();
        renderSnapshots();

        const timeSpan = document.getElementById('lastBackupTime');
        if (timeSpan) {
            if (data.lastBackup) {
                timeSpan.innerText = `최근 백업: ${data.lastBackup}`;
            } else {
                timeSpan.innerText = `최근 백업: 기록 없음`;
            }
        }
    });

    // 라이브 타입 변경 색상 반영을 위한 이벤트 리스너
    if (listBody) {
        listBody.addEventListener('change', (e) => {
            if (e.target.classList.contains('edit-type')) {
                e.target.setAttribute('data-type', e.target.value);
            }
        });

        listBody.addEventListener('focusin', (e) => {
            if (e.target.classList.contains('edit-folder-rule')) {
                showFolderRulePreview(e.target);
            }
        });

        listBody.addEventListener('input', (e) => {
            if (e.target.classList.contains('edit-folder-rule')) {
                showFolderRulePreview(e.target);
            }
        });

        listBody.addEventListener('focusout', (e) => {
            if (!e.target.classList.contains('edit-folder-rule')) return;
            if (folderRulePreview?.contains(e.relatedTarget)) return;
            hideFolderRulePreview();
        });

        window.addEventListener('scroll', () => {
            if (!activeFolderRuleInput) return;
            updateFolderRulePreviewPosition(activeFolderRuleInput);
        }, true);

        window.addEventListener('resize', () => {
            if (!activeFolderRuleInput) return;
            updateFolderRulePreviewPosition(activeFolderRuleInput);
        });
    }

    const addFilterBtn = document.getElementById('addFilterBtn');
    if (addFilterBtn) {
        addFilterBtn.onclick = () => runOptionsAsyncTask(async () => {
            const filterInput = document.getElementById('filterInput');
            const value = filterInput?.value.trim();
            if (!value) return;
            const data = await storageLocalGet({ filterWords: [] });
            const filters = Array.isArray(data.filterWords) ? data.filterWords : [];
            if (filters.includes(value)) {
                showInfoToast('❌ 이미 등록된 금지어입니다.', true);
                return;
            }
            await storageLocalSet({ filterWords: [...filters, value] });
            filterInput.value = '';
            renderFilters();
        }, '금지어 추가', addFilterBtn);
    }

    const addEditionKeywordBtn = document.getElementById('addEditionKeywordBtn');
    const editionKeywordInput = document.getElementById('editionKeywordInput');
    const addEditionKeyword = () => runOptionsAsyncTask(async () => {
        const value = editionKeywordInput?.value.trim();
        const normalizedValue = normalizeTitleText(value);
        if (!normalizedValue) return;
        const data = await storageLocalGet({ editionKeywords: getDefaultEditionKeywords() });
        const keywords = Array.isArray(data.editionKeywords) ? data.editionKeywords : getDefaultEditionKeywords();
        if (keywords.some(keyword => normalizeTitleText(keyword) === normalizedValue)) {
            showInfoToast('❌ 이미 등록된 판본 키워드입니다.', true);
            return;
        }
        await storageLocalSet({ editionKeywords: [...keywords, value] });
        editionKeywordInput.value = '';
        renderEditionKeywords();
    }, '판본 키워드 추가', addEditionKeywordBtn);

    if (addEditionKeywordBtn) addEditionKeywordBtn.onclick = addEditionKeyword;
    if (editionKeywordInput) {
        editionKeywordInput.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                void addEditionKeyword();
            }
        });
    }

    const searchInput = document.getElementById('searchInput');
    const clearSearchBtn = document.getElementById('clearSearchBtn');
    const searchToolsBtn = document.getElementById('searchToolsBtn');
    const searchToolsMenu = document.getElementById('searchToolsMenu');
    const searchToolsLabel = searchToolsBtn ? searchToolsBtn.querySelector('.search-tools-label') : null;
    let searchDebounceTimer;
    let searchToolsMenuOpen = false;
    let searchToolsMenuRevision = 0;

    const updateSearchToolsLabel = value => {
        if (!searchToolsLabel) return;
        if (value === '#중복') searchToolsLabel.textContent = '중복 찾기';
        else if (value === '#누락') searchToolsLabel.textContent = '누락 찾기';
        else if (value === '#폴더규칙' || value.startsWith('#폴더규칙:')) searchToolsLabel.textContent = '폴더 규칙';
        else searchToolsLabel.textContent = '목록 찾기';
    };

    const closeSearchToolsMenu = () => {
        if (!searchToolsMenuOpen) return;
        searchToolsMenuOpen = false;
        const revision = ++searchToolsMenuRevision;
        searchToolsBtn.setAttribute('aria-expanded', 'false');
        searchToolsMenu.inert = true;
        void LibraryMotion.conceal(searchToolsMenu).then(() => {
            if (revision === searchToolsMenuRevision) searchToolsMenu.classList.remove('open');
        });
    };

    if (searchToolsBtn && searchToolsMenu) {
        BookCategoryUI.attachTooltip(searchToolsBtn, () => `목록 찾기: ${searchToolsLabel?.textContent || '목록 찾기'}`);
        searchToolsBtn.onclick = event => {
            event.stopPropagation();
            if (searchToolsMenuOpen) {
                closeSearchToolsMenu();
                return;
            }
            searchToolsMenuOpen = true;
            searchToolsMenuRevision++;
            LibraryMotion.cancel(searchToolsMenu);
            searchToolsMenu.inert = false;
            searchToolsMenu.classList.add('open');
            searchToolsBtn.setAttribute('aria-expanded', 'true');
            void LibraryMotion.reveal(searchToolsMenu);
            const firstMenuItem = searchToolsMenu.querySelector('[data-special-filter]');
            if (firstMenuItem) firstMenuItem.focus({ preventScroll: true });
        };

        searchToolsMenu.onclick = event => {
            event.stopPropagation();
            const menuItem = event.target.closest('[data-special-filter]');
            if (!menuItem || !searchInput) return;

            const specialFilter = menuItem.dataset.specialFilter || '';
            searchInput.value = specialFilter;
            searchInput.dispatchEvent(new Event('input'));
            closeSearchToolsMenu();
            searchInput.focus();
            if (typeof searchInput.setSelectionRange === 'function') {
                const len = searchInput.value.length;
                searchInput.setSelectionRange(len, len);
            }
        };

        document.addEventListener('click', event => {
            if (!searchToolsBtn.contains(event.target) && !searchToolsMenu.contains(event.target)) {
                closeSearchToolsMenu();
            }
        }, true);
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && searchToolsMenuOpen) {
                closeSearchToolsMenu();
                searchToolsBtn.focus();
            }
        });
    }

    if (searchInput) {
        if (clearSearchBtn) {
            clearSearchBtn.style.display = searchInput.value ? 'block' : 'none';
        }
        updateSearchToolsLabel(searchInput.value);
        searchInput.oninput = (e) => {
            if (clearSearchBtn) {
                clearSearchBtn.style.display = e.target.value ? 'block' : 'none';
            }
            updateSearchToolsLabel(e.target.value);
            clearTimeout(searchDebounceTimer);
            searchDebounceTimer = setTimeout(() => {
                // 검색어 입력 시 1페이지로 리셋 (true 전달)
                void runOptionsAsyncTask(() => renderList(e.target.value, true), '도서 목록 검색');
            }, 300);
        };
    }

    if (clearSearchBtn && searchInput) {
        clearSearchBtn.onclick = () => {
            searchInput.value = '';
            clearSearchBtn.style.display = 'none';
            updateSearchToolsLabel('');
            void runOptionsAsyncTask(() => renderList('', true), '도서 목록 검색 초기화');
        };
    }

    initVersionCheck();

    const uiCheckbox = document.getElementById('showDownloadUICheckbox');
    const shortcutsCheckbox = document.getElementById('enableShortcutsCheckbox');
    const autoUpdateDownloadBookCheckbox = document.getElementById('autoUpdateDownloadBookCheckbox');
    const searchEverythingOnDownloadCheckbox = document.getElementById('searchEverythingOnDownloadCheckbox');
    const shortcutDefaults = { enableShortcuts: false, autoUpdateDownloadBook: false, searchEverythingOnDownload: false };
    chrome.storage.local.get(shortcutDefaults, updateShortcutSettingsUI);
    for (const [checkbox, key] of [
        [shortcutsCheckbox, 'enableShortcuts'],
        [autoUpdateDownloadBookCheckbox, 'autoUpdateDownloadBook'],
        [searchEverythingOnDownloadCheckbox, 'searchEverythingOnDownload']
    ]) {
        if (!checkbox) continue;
        checkbox.addEventListener('change', () => {
            const checked = checkbox.checked;
            updateShortcutSettingsUI();
            void runOptionsAsyncTask(async () => {
                try {
                    await storageLocalSet({ [key]: checked });
                } catch (error) {
                    updateShortcutSettingsUI(await storageLocalGet(shortcutDefaults));
                    throw error;
                }
            }, '단축키 설정 저장');
        });
    }
    const confirmCheckbox = document.getElementById('autoConfirmCheckbox');
    const folderCheckbox = document.getElementById('autoFolderCheckbox'); 
    const focusLeftCheckbox = document.getElementById('focusLeftTabCheckbox');
    const slidePanelCheckbox = document.getElementById('openSlidePanelCheckbox');
    const hideUselessCommentsCheckbox = document.getElementById('hideUselessCommentsCheckbox');
    const connectEverythingCheckbox = document.getElementById('connectEverythingCheckbox');
    const customThemeCheckbox = document.getElementById('useCustomThemeCheckbox');
    const supportSingleCharCheckbox = document.getElementById('supportSingleCharCheckbox');
    const folderRulePreviewCheckbox = document.getElementById('showFolderRulePreviewCheckbox');
    const hideExcludeCheckbox = document.getElementById('hideExcludeCheckbox');
    const hideCompleteCheckbox = document.getElementById('hideCompleteCheckbox');
    const hideIncompleteCheckbox = document.getElementById('hideIncompleteCheckbox');
    const hideTranslateCheckbox = document.getElementById('hideTranslateCheckbox');
    const hideNewCheckbox = document.getElementById('hideNewCheckbox');
    const hideQuickMenuCheckbox = document.getElementById('hideQuickMenuCheckbox');

    chrome.storage.local.get({ showDownloadUI: true, autoConfirm: true, autoFolder: true, focusLeftTab: false, openSlidePanel: false, hideUselessComments: true, connectEverything: false, useCustomTheme: false, supportSingleChar: false, showFolderRulePreview: true, hideExclude: false, hideComplete: false, hideIncomplete: false, hideTranslate: false, hideNew: false, hideQuickMenu: false }, (data) => {
        if (uiCheckbox) uiCheckbox.checked = data.showDownloadUI;
        if (confirmCheckbox) confirmCheckbox.checked = data.autoConfirm;
        if (folderCheckbox) folderCheckbox.checked = data.autoFolder; 
        if (focusLeftCheckbox) focusLeftCheckbox.checked = data.focusLeftTab;
        if (slidePanelCheckbox) slidePanelCheckbox.checked = data.openSlidePanel;
        if (hideUselessCommentsCheckbox) hideUselessCommentsCheckbox.checked = data.hideUselessComments;
        if (connectEverythingCheckbox) connectEverythingCheckbox.checked = data.connectEverything;
        if (customThemeCheckbox) customThemeCheckbox.checked = data.useCustomTheme;
        if (supportSingleCharCheckbox) supportSingleCharCheckbox.checked = data.supportSingleChar;
        setFolderRulePreviewEnabled(data.showFolderRulePreview);
        if (hideExcludeCheckbox) hideExcludeCheckbox.checked = data.hideExclude;
        if (hideCompleteCheckbox) hideCompleteCheckbox.checked = data.hideComplete;
        if (hideIncompleteCheckbox) hideIncompleteCheckbox.checked = data.hideIncomplete;
        if (hideTranslateCheckbox) hideTranslateCheckbox.checked = data.hideTranslate;
        if (hideNewCheckbox) hideNewCheckbox.checked = data.hideNew;
        if (hideQuickMenuCheckbox) hideQuickMenuCheckbox.checked = data.hideQuickMenu;
    });
    
    // 옵션값 변경 시 저장 로직
    if (uiCheckbox) {
        uiCheckbox.addEventListener('change', (e) => {
            chrome.storage.local.set({ showDownloadUI: e.target.checked });
        });
    }
    if (supportSingleCharCheckbox) {
        supportSingleCharCheckbox.addEventListener('change', (e) => {
            chrome.storage.local.set({ supportSingleChar: e.target.checked });
        });
    }
    if (folderRulePreviewCheckbox) {
        folderRulePreviewCheckbox.addEventListener('change', (e) => {
            setFolderRulePreviewEnabled(e.target.checked, { persist: true });
        });
    }
    if (confirmCheckbox) {
        confirmCheckbox.addEventListener('change', (e) => {
            chrome.storage.local.set({ autoConfirm: e.target.checked });
        });
    }
    if (folderCheckbox) {
        folderCheckbox.addEventListener('change', (e) => {
            chrome.storage.local.set({ autoFolder: e.target.checked });
        });
    }
    if (hideUselessCommentsCheckbox) {
        hideUselessCommentsCheckbox.addEventListener('change', (e) => {
            chrome.storage.local.set({ hideUselessComments: e.target.checked });
        });
    }
    // 왼쪽 탭 포커스 저장 로직 추가
    if (focusLeftCheckbox) {
        focusLeftCheckbox.addEventListener('change', (e) => {
            chrome.storage.local.set({ focusLeftTab: e.target.checked });
        });
    }
    // 슬라이드 패널 저장 로직 수정 (레이스 컨디션 방지 및 백그라운드 이관)
    if (slidePanelCheckbox) {
        slidePanelCheckbox.addEventListener('change', (e) => {
            const isSlide = e.target.checked;
            chrome.storage.local.set({ openSlidePanel: isSlide }, () => {
                if (isSlide) {
                    chrome.windows.getCurrent({ populate: false }, (currentWindow) => {
                        if (chrome.sidePanel && chrome.sidePanel.open) {
                            chrome.sidePanel.open({ windowId: currentWindow.id })
                                .then(() => {
                                    window.close();
                                })
                                .catch((err) => {
                                    console.error(err);
                                    window.close();
                                });
                        } else {
                            window.close();
                        }
                    });
                } else {
                    // 확장 프로그램 아이콘을 프로그래밍 방식으로 강제 클릭(트리거)하여 원래의 팝업 말풍선을 엽니다.
                    if (chrome.action && chrome.action.openPopup) {
                        chrome.action.setPopup({ popup: "options.html" }, () => {
                            chrome.action.openPopup()
                                .then(() => {
                                    window.close();
                                })
                                .catch((err) => {
                                    console.error("Popup trigger failed:", err);
                                    // API 지원이 안 되거나 권한 문제 시 기존 단독 창 모드로 대체
                                    chrome.windows.create({
                                        url: "options.html",
                                        type: "popup",
                                        width: 630,
                                        height: 850
                                    }, () => {
                                        window.close();
                                    });
                                });
                        });
                    } else {
                        // 하위 버전 크롬 호환용 폴백
                        chrome.windows.create({
                            url: "options.html",
                            type: "popup",
                            width: 630,
                            height: 850
                        }, () => {
                            window.close();
                        });
                    }
                }
            });
        });
    }

    if (connectEverythingCheckbox) {
        connectEverythingCheckbox.addEventListener('change', (e) => {
            chrome.storage.local.set({ connectEverything: e.target.checked });
        });
    }
    if (customThemeCheckbox) {
        customThemeCheckbox.addEventListener('change', (e) => {
            chrome.storage.local.set({ useCustomTheme: e.target.checked });
        });
    }
    if (hideExcludeCheckbox) {
        hideExcludeCheckbox.addEventListener('change', e => chrome.storage.local.set({ hideExclude: e.target.checked }));
    }
    if (hideCompleteCheckbox) {
        hideCompleteCheckbox.addEventListener('change', e => chrome.storage.local.set({ hideComplete: e.target.checked }));
    }
    if (hideIncompleteCheckbox) {
        hideIncompleteCheckbox.addEventListener('change', e => chrome.storage.local.set({ hideIncomplete: e.target.checked }));
    }
    if (hideTranslateCheckbox) {
        hideTranslateCheckbox.addEventListener('change', e => chrome.storage.local.set({ hideTranslate: e.target.checked }));
    }
    if (hideNewCheckbox) {
        hideNewCheckbox.addEventListener('change', e => chrome.storage.local.set({ hideNew: e.target.checked }));
    }
    if (hideQuickMenuCheckbox) {
        hideQuickMenuCheckbox.addEventListener('change', e => chrome.storage.local.set({ hideQuickMenu: e.target.checked }));
    }

    // [신규 추가] '보기' 버튼 클릭을 통해 접근 시 포커스 애니메이션 처리
    function focusUselessCommentsOption() {
        const tabBtn = document.querySelector('.tab-btn[data-target="tab-settings"]');
        if (tabBtn) tabBtn.click();
        
        setTimeout(() => {
            const targetLabel = document.getElementById('hideUselessCommentsContainer');
            if (targetLabel) {
                targetLabel.scrollIntoView({ behavior: 'smooth', block: 'center' });
                let blinkCount = 0;
                targetLabel.style.transition = 'background-color 0.3s ease';
                const blinkInterval = setInterval(() => {
                    targetLabel.style.backgroundColor = blinkCount % 2 === 0 ? 'rgba(255, 193, 7, 0.4)' : 'transparent';
                    targetLabel.style.borderRadius = '8px';
                    targetLabel.style.padding = '5px';
                    blinkCount++;
                    if (blinkCount > 6) {
                        clearInterval(blinkInterval);
                        targetLabel.style.backgroundColor = 'transparent';
                    }
                }, 300);
            }
        }, 300);
    }

    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('focus') === 'hideUselessComments') focusUselessCommentsOption();

    chrome.storage.local.get(['pendingFocus'], (data) => {
        if (data.pendingFocus === 'hideUselessComments') {
            focusUselessCommentsOption();
            chrome.storage.local.remove('pendingFocus');
        }
    });

    chrome.runtime.onMessage.addListener((msg) => {
        if (msg.action === "FOCUS_USELESS_COMMENTS") {
            focusUselessCommentsOption();
            chrome.storage.local.remove('pendingFocus');
        }
    });
});

async function initVersionCheck() {
    const manifest = chrome.runtime.getManifest();
    const currentVersion = manifest.version;
    const versionSpan = document.getElementById('current-version');
    if (versionSpan) versionSpan.textContent = "v" + currentVersion;

    const updateLink = document.getElementById('update-link');
    const manualBtn = document.getElementById('manual-check-btn');
    const statusMsg = document.getElementById('update-status-msg');
    const statusTooltip = document.getElementById('update-status-tooltip');

    let extensionInfo;
    try {
        extensionInfo = await chrome.management.getSelf();
    } catch (error) {
        console.log("설치 유형 확인 실패:", error);
        return;
    }

    const isManualInstall = extensionInfo.installType === 'development';
    const isStoreInstall = extensionInfo.installType === 'normal';

    if (manualBtn) {
        const updateCheckLabel = isStoreInstall || isManualInstall
            ? "업데이트 확인"
            : "GitHub 버전 확인";
        manualBtn.setAttribute('aria-label', updateCheckLabel);
        const tooltipLabel = manualBtn.querySelector('.header-tooltip > span');
        if (tooltipLabel) tooltipLabel.textContent = updateCheckLabel;
        manualBtn.style.display = 'inline-flex';
    }

    const GITHUB_RAW_URL = "https://raw.githubusercontent.com/dongkkase/Chrome_Library_Management/main/version.json";
    let statusHideTimer = null;
    let refreshAnimationTimer = null;
    let storeUpdateUiTimeout = null;
    let isApplyingStoreUpdate = false;

    const showStatus = (message, color = "#6c757d", hideAfter = 0, asTooltip = false) => {
        if (!statusMsg) return;
        if (statusHideTimer) clearTimeout(statusHideTimer);
        if (asTooltip && statusTooltip) {
            statusMsg.style.display = "none";
            statusTooltip.textContent = message;
            statusTooltip.classList.add('is-visible');
        } else {
            if (statusTooltip) statusTooltip.classList.remove('is-visible');
            statusMsg.textContent = message;
            statusMsg.style.color = color;
            statusMsg.style.display = "inline-block";
        }

        if (hideAfter > 0) {
            statusHideTimer = setTimeout(() => {
                statusMsg.style.display = "none";
                if (statusTooltip) statusTooltip.classList.remove('is-visible');
                statusHideTimer = null;
            }, hideAfter);
        }
    };

    const hideUpdateAction = () => {
        if (!updateLink) return;
        updateLink.style.display = "none";
        updateLink.onclick = null;
    };

    const setControlsBusy = (isBusy) => {
        if (manualBtn) {
            manualBtn.disabled = isBusy;
            manualBtn.setAttribute('aria-busy', String(isBusy));
        }
        if (updateLink) {
            updateLink.style.pointerEvents = isBusy ? "none" : "auto";
            updateLink.style.opacity = isBusy ? "0.65" : "1";
            updateLink.setAttribute("aria-disabled", String(isBusy));
        }
    };

    const setNewVersionBadge = (hasNewVersion) => {
        if (!chrome.action || !chrome.action.setBadgeText) return;
        chrome.action.setBadgeText({ text: hasNewVersion ? "NEW" : "" });
        if (hasNewVersion) chrome.action.setBadgeBackgroundColor({ color: "#dc3545" });
    };

    const findGitHubUpdateUrl = async (version) => {
        const baseUrl = "https://github.com/dongkkase/Chrome_Library_Management/releases/download";
        const signal = AbortSignal.timeout(15000);
        for (const tag of [`v${version}`, version]) {
            const url = `${baseUrl}/${tag}/libmanagement.zip`;
            const response = await fetch(url, { method: "HEAD", cache: "no-store", signal });
            if (response.status === 404) continue;
            if (!response.ok || response.headers.get("content-type")?.startsWith("text/")) {
                throw new Error(`GitHub 업데이트 파일 응답 오류 (HTTP ${response.status})`);
            }
            return url;
        }
        return null;
    };

    const downloadGitHubUpdate = async (latestVersion) => {
        if (updateLink.getAttribute("aria-disabled") === "true") return;
        setControlsBusy(true);
        showStatus(`v${latestVersion} 업데이트 파일을 확인하는 중...`);
        try {
            const url = await findGitHubUpdateUrl(latestVersion);
            if (!url) {
                showStatus(`GitHub에 v${latestVersion} 업데이트 파일이 없습니다. 잠시 후 다시 시도해 주세요.`, "#dc3545");
                return;
            }

            await chrome.downloads.download({ url });
            showStatus(`v${latestVersion} 다운로드를 시작했습니다.`, "#28a745", 3000);
            alert(`📥 [v${latestVersion}] 업데이트 파일(.zip) 다운로드가 시작되었습니다!\n\n[수동 업데이트 방법]\n1. 다운로드된 압축 파일을 풉니다.\n2. 기존 확장프로그램 폴더에 파일들을 모두 덮어씌웁니다.\n3. 크롬 '확장프로그램 관리(chrome://extensions)' 페이지에서 [↻ 새로고침] 버튼을 누르면 적용됩니다.`);
        } catch (error) {
            console.log("GitHub 업데이트 다운로드 실패:", error);
            showStatus("업데이트 파일 다운로드에 실패했습니다. 잠시 후 다시 시도해 주세요.", "#dc3545");
        } finally {
            setControlsBusy(false);
        }
    };

    const requestStoreUpdate = async (latestVersion) => {
        if (storeUpdateUiTimeout) {
            clearTimeout(storeUpdateUiTimeout);
            storeUpdateUiTimeout = null;
        }
        isApplyingStoreUpdate = true;
        setControlsBusy(true);
        showStatus(`Chrome 웹 스토어에서 v${latestVersion} 업데이트를 확인하는 중...`);

        try {
            const result = await chrome.runtime.sendMessage({ action: "REQUEST_STORE_UPDATE" });
            if (!result || !result.ok) {
                if (result && result.status === "unsupported_install_type") {
                    showStatus("현재 설치 방식에서는 웹 스토어 자동 업데이트를 요청할 수 없습니다.", "#dc3545");
                } else if (result && result.status === "unsupported_api") {
                    showStatus("현재 브라우저는 즉시 업데이트 확인 기능을 지원하지 않습니다.", "#dc3545");
                } else {
                    showStatus("Chrome 웹 스토어 업데이트 확인에 실패했습니다.", "#dc3545");
                }
                isApplyingStoreUpdate = false;
                return;
            }

            if (result.status === "update_available") {
                const updateVersion = result.version || latestVersion;
                showStatus(`v${updateVersion} 업데이트를 다운로드합니다. 준비되면 자동으로 적용됩니다.`, "#28a745");
                storeUpdateUiTimeout = setTimeout(() => {
                    isApplyingStoreUpdate = false;
                    storeUpdateUiTimeout = null;
                    setControlsBusy(false);
                    showStatus("업데이트 준비가 지연되고 있습니다. 잠시 후 다시 확인해 주세요.", "#d9480f");
                }, 2 * 60 * 1000);
                return;
            }

            if (result.status === "no_update") {
                showStatus(`GitHub에는 v${latestVersion}이 있지만 웹 스토어 배포가 아직 준비되지 않았습니다.`, "#d9480f");
            } else if (result.status === "throttled") {
                showStatus("Chrome이 업데이트 확인 요청을 제한했습니다. 잠시 후 다시 시도해 주세요.", "#d9480f");
            } else {
                showStatus("Chrome 웹 스토어에서 설치 가능한 업데이트를 찾지 못했습니다.", "#d9480f");
            }
            isApplyingStoreUpdate = false;
        } catch (error) {
            console.log("웹 스토어 업데이트 요청 실패:", error);
            showStatus("Chrome 웹 스토어 업데이트 확인에 실패했습니다.", "#dc3545");
            isApplyingStoreUpdate = false;
        } finally {
            if (!isApplyingStoreUpdate) setControlsBusy(false);
        }
    };

    const configureUpdateAction = (latestVersion) => {
        if (!updateLink) return;

        if (isManualInstall) {
            updateLink.textContent = `📥 최신 파일 받기 (v${latestVersion})`;
            updateLink.onclick = (event) => {
                event.preventDefault();
                return downloadGitHubUpdate(latestVersion);
            };
        } else if (isStoreInstall) {
            updateLink.textContent = `웹 스토어 업데이트 (v${latestVersion})`;
            updateLink.onclick = (event) => {
                event.preventDefault();
                requestStoreUpdate(latestVersion);
            };
        } else {
            hideUpdateAction();
            return;
        }

        updateLink.style.display = "inline-block";
    };

    const checkVersion = async (isManual = false) => {
        if (isManual) {
            setControlsBusy(true);
            hideUpdateAction();
            showStatus("GitHub에서 최신 버전을 확인하는 중...", "#6c757d", 0, true);
        }

        try {
            const data = await chrome.storage.local.get(['lastVersionCheckTime', 'latestVersionInfo']);
            const now = Date.now();
            const updateInterval = 2 * 60 * 60 * 1000;
            let latestData = data.latestVersionInfo;
            const shouldFetch = isManual || !data.lastVersionCheckTime || (now - data.lastVersionCheckTime > updateInterval);

            if (shouldFetch) {
                const response = await fetch(GITHUB_RAW_URL + "?t=" + now);
                if (!response.ok) throw new Error("서버 응답 오류");

                latestData = await response.json();
                await chrome.storage.local.set({
                    lastVersionCheckTime: now,
                    latestVersionInfo: latestData
                });
            }

            if (!latestData || !latestData.latest_version) throw new Error("버전 정보가 올바르지 않습니다.");

            const latestVersion = String(latestData.latest_version).replace(/^v/i, '');
            if (!/^\d+(?:\.\d+){0,3}$/.test(latestVersion)) throw new Error("버전 형식이 올바르지 않습니다.");
            const hasNewVersion = isNewerExtensionVersion(latestVersion, currentVersion);
            setNewVersionBadge(hasNewVersion);

            if (hasNewVersion) {
                configureUpdateAction(latestVersion);

                if (isStoreInstall) {
                    if (isManual) await requestStoreUpdate(latestVersion);
                    else showStatus(`GitHub에서 v${latestVersion} 신규 버전을 확인했습니다.`, "#dc3545");
                } else if (isManualInstall) {
                    showStatus(`GitHub에서 v${latestVersion} 신규 버전을 확인했습니다.`, "#dc3545");
                } else {
                    showStatus(`GitHub에는 v${latestVersion}이 있습니다. 브라우저 관리 정책에서 업데이트해야 합니다.`, "#d9480f");
                }
                return;
            }

            hideUpdateAction();
            if (isManual) {
                showStatus("최신 버전입니다.", "#28a745", 3000, true);
            } else if (isStoreInstall) {
                showStatus("Chrome 웹 스토어 설치본 · 최신 버전", "#28a745");
            } else if (!isManualInstall) {
                showStatus("브라우저 관리 설치본 · 최신 GitHub 버전", "#28a745");
            }
        } catch (error) {
            console.log("버전 체크 실패:", error);
            if (isManual) showStatus("버전 확인에 실패했습니다. 인터넷 연결을 확인해 주세요.", "#dc3545", 3000);
        } finally {
            if (!isApplyingStoreUpdate) setControlsBusy(false);
        }
    };

    checkVersion(false);

    if (manualBtn) {
        manualBtn.addEventListener('click', () => {
            if (refreshAnimationTimer) clearTimeout(refreshAnimationTimer);
            manualBtn.classList.remove('is-refreshing');
            void manualBtn.offsetWidth;
            manualBtn.classList.add('is-refreshing');
            refreshAnimationTimer = setTimeout(() => {
                manualBtn.classList.remove('is-refreshing');
                refreshAnimationTimer = null;
            }, 700);
            checkVersion(true);
        });
    }
}


// ============================================================================
// [신규 추가] 실시간 데이터 동기화 리스너
// 우클릭 메뉴 등 외부(백그라운드)에서 데이터가 변경되었을 때, 
// 열려있는 슬라이드 패널(또는 옵션창)의 리스트를 즉시 새로고침합니다.
// ============================================================================
let externalBookListRenderTimer = null;
let externalBookListRenderPending = false;
let externalBookListRenderRunning = false;

function scheduleExternalBookListRender() {
    externalBookListRenderPending = true;
    if (externalBookListRenderTimer) clearTimeout(externalBookListRenderTimer);
    externalBookListRenderTimer = setTimeout(() => {
        externalBookListRenderTimer = null;
        void flushExternalBookListRender();
    }, 150);
}

async function flushExternalBookListRender() {
    if (externalBookListRenderRunning) return;

    externalBookListRenderPending = false;
    externalBookListRenderRunning = true;
    try {
        await renderList(getCurrentBookFilter(), false);
    } catch (error) {
        console.error('외부 도서 목록 동기화 실패:', error);
    } finally {
        externalBookListRenderRunning = false;
        if (externalBookListRenderPending) scheduleExternalBookListRender();
    }
}

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes.bookCategoryFilter) {
        const value = changes.bookCategoryFilter.newValue;
        bookCategoryFilter = value === 'all' || value === undefined ? 'all' : normalizeBookCategory(value);
        if (categoryFilterDropdown) categoryFilterDropdown.setValue(bookCategoryFilter);
        const control = document.getElementById('categoryFilterControl');
        if (control) control.dataset.filtered = String(bookCategoryFilter !== 'all');
        currentPage = 1;
        scheduleExternalBookListRender();
    }
    if (areaName === 'local' && changes.sortOption && sortDropdown) {
        sortDropdown.setValue(changes.sortOption.newValue || 'id_desc');
        currentPage = 1;
        scheduleExternalBookListRender();
    }
    if (areaName === 'local' && (changes.enableShortcuts || changes.autoUpdateDownloadBook || changes.searchEverythingOnDownload)) {
        const settings = {};
        for (const key of ['enableShortcuts', 'autoUpdateDownloadBook', 'searchEverythingOnDownload']) {
            if (changes[key]) settings[key] = changes[key].newValue;
        }
        updateShortcutSettingsUI(settings);
    }
    if (areaName === 'local' && changes.googleSyncState) {
        const { oldValue, newValue } = changes.googleSyncState;
        if (newValue?.runCompletedAt !== oldValue?.runCompletedAt
            && document.getElementById('tab-backup')?.classList.contains('active')) {
            void renderSnapshots();
        }
    }

    if (areaName === 'local' && changes.missingVolsMap && changes.missingVolsUpdate) {
        const searchInput = document.getElementById('searchInput');
        if (searchInput && searchInput.value === '#누락') {
            void runOptionsAsyncTask(() => renderList('#누락', false), '누락 도서 목록 갱신');
            return;
        }

        updateMissingBadge(changes.missingVolsUpdate.newValue);
        return;
    }

    if (areaName === 'local' && changes.bookStoreChange) {
        const marker = changes.bookStoreChange.newValue;
        if (!marker || marker.source === BOOK_STORE_CONTEXT_ID) return;
        scheduleExternalBookListRender();
    }
});


// 누락 권수 관리 팝오버 초기화 및 이벤트 리스너 추가
let missingVolSaveTimer = null;
let pendingMissingVolSave = null;
let missingVolSaveQueue = Promise.resolve();

function updateMissingBadge(update) {
    if (!update || update.bookId === undefined) return;

    const badge = Array.from(document.querySelectorAll('.missing-badge')).find(element => {
        return Number(element.dataset.id) === Number(update.bookId);
    });
    if (!badge) return;

    const missingCount = Array.isArray(update.missingVols) ? update.missingVols.length : 0;
    badge.classList.toggle('empty', missingCount === 0);
    badge.textContent = missingCount > 0 ? `${missingCount}누락` : '+누락';
}

function scheduleMissingVolSave(_missingVolsMap, bookId, missingVols) {
    pendingMissingVolSave = {
        bookId,
        missingVols: [...missingVols].sort((a, b) => a - b)
    };

    if (missingVolSaveTimer) clearTimeout(missingVolSaveTimer);
    missingVolSaveTimer = setTimeout(flushPendingMissingVolSave, 350);
}

function flushPendingMissingVolSave() {
    if (missingVolSaveTimer) {
        clearTimeout(missingVolSaveTimer);
        missingVolSaveTimer = null;
    }
    if (!pendingMissingVolSave) return missingVolSaveQueue;

    const pending = pendingMissingVolSave;
    pendingMissingVolSave = null;

    const save = () => requestRuntimeResult({
        action: 'UPDATE_MISSING_VOLS',
        bookId: pending.bookId,
        missingVols: pending.missingVols
    });

    missingVolSaveQueue = missingVolSaveQueue.then(save, save);
    return missingVolSaveQueue;
}

let volPopover = document.getElementById('missingPopover');
if (!volPopover) {
    volPopover = document.createElement('div');
    volPopover.id = 'missingPopover';
    document.body.appendChild(volPopover);
    
    // 팝오버 외부 클릭 시 닫기
    document.addEventListener('click', (e) => {
        if (!volPopover.contains(e.target) && !e.target.closest('.missing-badge')) {
            flushPendingMissingVolSave();
            volPopover.style.display = 'none';
        }
    });
}

window.addEventListener('pagehide', flushPendingMissingVolSave);

// 리스트 내의 누락 배지 클릭 감지
if (listBody) {
    listBody.addEventListener('click', (e) => {
        const badge = e.target.closest('.missing-badge');
        if (badge) {
            const id = parseFloat(badge.dataset.id);
            void runOptionsAsyncTask(() => openMissingPopover(id, badge), '누락 권수 불러오기');
        }
    });
}

async function openMissingPopover(bookId, badgeElement) {
    await flushPendingMissingVolSave();
    await ensureBookStoreReady();
    const [book, data] = await Promise.all([
        bookStoreGet(bookId),
        storageLocalGet({ missingVolsMap: {} })
    ]);
    if (!book) return;

    const lastVol = parseInt(book.lastVol, 10);
    if (isNaN(lastVol) || lastVol <= 0) {
        showInfoToast('❌ 권수를 먼저 숫자로 입력하고 [수정] 버튼으로 저장한 뒤에 이용해주세요.', true);
        return;
    }

    const missingVolSet = new Set(getBookMissingVols(book, data.missingVolsMap));

    // 팝오버 내부 HTML 구성 (입력된 최대 권수까지 번호표 렌더링)
    volPopover.innerHTML = `
        <div class="popover-header">
            <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:180px;">${book.title} (총 ${lastVol}권)</span>
            <button id="closePopoverBtn" style="background:transparent; color:var(--text); padding:0; margin-left:5px; font-size:14px; box-shadow:none; cursor:pointer;">✕</button>
        </div>
        <div style="font-size:11px; color:var(--text-muted); margin-bottom:8px;">빈틈이 발생한 누락 번호를 클릭하세요.</div>
        <div class="vol-grid">
            ${Array.from({length: lastVol}, (_, i) => i + 1).map(v => `
                <div class="vol-item ${missingVolSet.has(v) ? 'missing' : ''}" data-vol="${v}">${v}</div>
            `).join('')}
        </div>
    `;

    // 클릭된 배지 위치를 계산하여 팝오버 띄우기
    const rect = badgeElement.getBoundingClientRect();
    volPopover.style.display = 'block';
    volPopover.style.top = `${rect.bottom + window.scrollY + 8}px`;
    let leftPos = rect.left + window.scrollX - 180;
    if (leftPos < 10) leftPos = 10; // 화면 왼쪽 벗어남 방지
    volPopover.style.left = `${leftPos}px`;

    document.getElementById('closePopoverBtn').onclick = () => {
        flushPendingMissingVolSave();
        volPopover.style.display = 'none';
    };

    const volumeGrid = volPopover.querySelector('.vol-grid');
    volumeGrid.onclick = event => {
        const item = event.target.closest('.vol-item');
        if (!item) return;

        const vol = parseInt(item.dataset.vol, 10);
        if (missingVolSet.has(vol)) {
            missingVolSet.delete(vol);
            item.classList.remove('missing');
        } else {
            missingVolSet.add(vol);
            item.classList.add('missing');
        }

        const missingVols = Array.from(missingVolSet).sort((a, b) => a - b);
        updateMissingBadge({ bookId, missingVols });
        scheduleMissingVolSave(data.missingVolsMap, bookId, missingVols);
    };
}
