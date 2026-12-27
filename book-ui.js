'use strict';

const BookMatchUI = (() => {
    function escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    function displayMatchScore(score) {
        return score === 100 ? 100 : Math.min(99, Math.round(score));
    }

    function matchScoreHtml(score, light = false) {
        if (score === null) return '';
        if (score < 100) {
            return `<span class="bm-match-score bm-match-score--partial" style="color:#5f3b00; background:#fff3bf; border:1px solid #e67700; font-size:10px; font-weight:800; padding:1px 4px; border-radius:3px; margin-left:4px; vertical-align:middle; display:inline-block; line-height:1.15; white-space:nowrap; box-shadow:0 1px 2px rgba(0,0,0,0.12);" title="유사 매칭 ${score}%: 등록된 책 제목을 확인하세요">유사 ${score}%</span>`;
        }
        const textColor = light ? 'rgba(255,255,255,0.8)' : '#868e96';
        return `<span class="bm-match-score bm-match-score--exact" style="color:${textColor}; font-size:10px; margin-left:4px;" title="일치율: ${score}%">(${score}%)</span>`;
    }

    function getHighestResolution(value) {
        const values = String(value || '').normalize('NFKC').match(/(?<!\d)\d{3,4}(?!\d)/g) || [];
        return values.reduce((highest, number) => Math.max(highest, Number(number)), 0);
    }

    function getSiteResolution(title) {
        const values = String(title || '').normalize('NFKC')
            .match(/(?<!\d)(?:\d{3,4}\s*[,./·]\s*)*\d{3,4}\s*p(?:x)?\b/gi) || [];
        return getHighestResolution(values.join(','));
    }

    function getUpgrades(book, siteRes, siteVol) {
        const regRes = getHighestResolution(book?.resolution);
        const regVol = parseInt(book?.lastVol, 10) || 0;
        return {
            resolution: getHighestResolution(siteRes) > regRes && regRes > 0,
            volume: siteVol > regVol && regVol > 0
        };
    }

    function shouldHidePost({ book, score = 100, siteRes = 0, siteVol = 0, translated = false, forceTranslationHide = false }, settings) {
        if (forceTranslationHide && translated && settings.hideTranslate) return true;
        if (!book) return !!(settings.hideNew || (translated && settings.hideTranslate));
        const hideByType = (book.type === 'exclude' && settings.hideExclude && score > 95)
            || (book.type === 'complete' && settings.hideComplete)
            || (book.type === 'incomplete' && settings.hideIncomplete)
            || (book.type === 'new' && settings.hideNew);
        const upgrades = getUpgrades(book, siteRes, siteVol);
        if (book.type !== 'exclude' && (upgrades.resolution || upgrades.volume || book.missingVols?.length)) return false;
        return !!(hideByType || (translated && settings.hideTranslate));
    }

    function getPresentation(book, siteRes, siteVol, maxScore = 100, detail = false) {
        const result = { html: '', style: '', titleStyles: {}, score: maxScore === null ? null : displayMatchScore(maxScore) };
        if (!book || !['exclude', 'incomplete', 'complete'].includes(book.type)) return result;
        const upgrades = getUpgrades(book, siteRes, siteVol);
        const hasUpgrade = upgrades.resolution || upgrades.volume;
        const resText = escapeHtml(book.resolution || '-');
        const volText = book.lastVol ? escapeHtml(book.lastVol) + '권' : '-';
        const size = detail ? 11 : 10;
        const margin = detail ? 8 : 6;
        const missingHtml = book.missingVols?.length
            ? `<span style="background:#7b1010; color:#fff; font-size:9px; font-weight:bold; padding:1px 4px; border-radius:3px; margin-left:${detail ? 5 : 4}px; vertical-align:middle; display:inline-block; line-height:1.2; box-shadow:0 1px 2px rgba(0,0,0,0.2);">누락:${escapeHtml(book.missingVols.join(','))}</span>`
            : '';
        const orangeValue = (value, up) => up
            ? `<span style="color:#ffc107; font-weight:900;">${value} <b style="background:#ffc107; color:#000; padding:1px 3px; border-radius:2px; font-size:8px;">UP</b></span>`
            : `<span style="color:#ffffff; font-weight:bold;">${value}</span>`;

        if (book.type === 'exclude') {
            result.titleStyles = { 'text-decoration': 'line-through', color: '#aaaaaa', opacity: '0.5' };
            if (!detail) result.titleStyles['font-weight'] = 'normal';
            result.html = `<span style="color:#999;">${resText}</span><span style="color:#ccc;"> | </span><span style="color:#999;">${volText}</span>${missingHtml}${matchScoreHtml(result.score)}`;
            result.style = detail
                ? 'font-size:11px; font-weight:bold; background:#f8f9fa; border:1px solid #dee2e6; padding:2px 5px; border-radius:4px; margin-left:8px; vertical-align:middle; display:inline-block; line-height:1.2; text-decoration:none !important; opacity:1 !important;'
                : 'font-size:10px; background:#f8f9fa; border:1px solid #dee2e6; padding:2px 4px; border-radius:3px; margin-left:6px; vertical-align:middle; display:inline-block; line-height:1.2;';
        } else if (book.type === 'incomplete' || hasUpgrade) {
            result.titleStyles = { 'text-decoration': 'none', color: '#d9480f', 'font-weight': '800' };
            if (!detail) result.titleStyles.opacity = '1';
            result.html = orangeValue(resText, upgrades.resolution) + '<span style="color:rgba(255,255,255,0.5); margin:0 4px;">|</span>' + orangeValue(volText, upgrades.volume) + missingHtml + matchScoreHtml(result.score, true);
            const shadow = hasUpgrade ? 'box-shadow: 0 0 6px rgba(255, 193, 7, 0.8);' : 'box-shadow: 0 1px 2px rgba(0,0,0,0.2);';
            result.style = `font-size:${size}px; background:#e65100; border:1px solid #e65100; padding:3px 6px; border-radius:4px; margin-left:${margin}px; vertical-align:middle; display:inline-block; line-height:1.2; ${shadow}`;
        } else {
            result.titleStyles = { 'text-decoration': 'none', color: '#0056b3', 'font-weight': '600' };
            if (!detail) result.titleStyles.opacity = '1';
            result.html = `<span style="color:#007bff; font-weight:normal;">${resText}</span><span style="color:#007bff; opacity:0.5; margin:0 4px;">|</span><span style="color:#007bff; font-weight:normal;">${volText}</span>${missingHtml}${matchScoreHtml(result.score)}`;
            result.style = `font-size:${size}px; background:#f0f7ff; border:1px solid #007bff; padding:2px ${detail ? 5 : 4}px; border-radius:${detail ? 4 : 3}px; margin-left:${margin}px; vertical-align:middle; display:inline-block; line-height:1.2;`;
        }
        const categoryLabel = typeof getBookCategoryLabel === 'function' ? getBookCategoryLabel(book.categoryId) : '미분류';
        const categoryColor = book.type === 'exclude' ? '#495057'
            : book.type === 'incomplete' || hasUpgrade ? '#ffffff' : '#0056b3';
        result.html = `<span class="bm-book-category" style="color:${categoryColor};">${escapeHtml(categoryLabel)}</span>${result.html}`;
        return result;
    }

    function getMatchPresentation(match, siteRes, siteVol, detail = false) {
        if (!match.ambiguous) return getPresentation(match.book, siteRes, siteVol, match.maxScore, detail);

        const typeLabels = { incomplete: '미완', complete: '완결', exclude: '제외' };
        const candidates = (match.candidates || []).map(book => {
            const presentation = getPresentation(book, siteRes, siteVol, null, detail);
            if (!presentation.html) return '';
            const upgrades = getUpgrades(book, siteRes, siteVol);
            const color = book.type === 'exclude' ? '#495057'
                : book.type === 'incomplete' || upgrades.resolution || upgrades.volume ? '#ffffff' : '#0056b3';
            return `<span class="bm-match-candidate" title="${escapeHtml(book.title)}" style="${presentation.style} margin:0; color:${color};">${typeLabels[book.type]} · ${presentation.html}</span>`;
        }).filter(Boolean);
        return {
            html: candidates.length
                ? `<span style="color:#495057; font-weight:600;">등록 후보 ${candidates.length}개</span>${candidates.join('')}` : '',
            style: `display:inline-flex; flex-wrap:wrap; align-items:center; gap:4px; max-width:100%; vertical-align:middle; margin-left:${detail ? 8 : 6}px; font-size:${detail ? 11 : 10}px;`,
            titleStyles: {},
            score: null
        };
    }

    // 사이트의 태그·버튼 규칙보다 우선하되 모션과 표시 상태는 별도로 제어한다.
    const protectStyles = declarations => declarations.map(value => `${value} !important;`).join(' ');
    const quickActionsStyle = protectStyles([
        'box-sizing: border-box', 'min-width: 0', 'min-height: 0', 'height: auto', 'max-height: none',
        'padding: 0', 'border: 0', 'border-radius: 0', 'background: transparent', 'box-shadow: none',
        "font: 500 11px/1.2 system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif",
        'letter-spacing: normal', 'word-spacing: normal', 'text-transform: none', 'text-decoration: none',
        'text-indent: 0', 'text-shadow: none', 'float: none', 'vertical-align: middle',
        'flex-wrap: wrap', 'align-items: center', 'gap: 4px'
    ]);
    const quickButtonStyle = protectStyles([
        'appearance: none', 'box-sizing: border-box', 'display: inline-flex', 'position: relative',
        'align-items: center', 'justify-content: center', 'align-self: center', 'flex: 0 0 auto', 'gap: 0',
        'width: auto', 'min-width: 0', 'max-width: none', 'height: 18px', 'min-height: 18px', 'max-height: 18px',
        'margin: 0', 'padding: 2px 5px', 'border: 0', 'border-radius: 4px', 'background-image: none',
        'box-shadow: 0 1px 2px rgba(0,0,0,0.2)', 'color: white',
        "font: 700 11px/1.2 system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif",
        'text-align: center', 'text-transform: none', 'text-decoration: none', 'text-indent: 0', 'text-shadow: none',
        'letter-spacing: normal', 'word-spacing: normal', 'white-space: nowrap', 'vertical-align: middle',
        'float: none', 'cursor: pointer', 'user-select: none'
    ]);
    const quickButtons = [
        { label: '복사', color: '#845ef7', action: 'copy', icon: 'images/quick-copy.svg' },
        { label: '제외', color: '#ff6b6b', action: 'exclude', icon: 'images/quick-exclude.svg' },
        { label: '미완', color: '#ff922b', action: 'incomplete', icon: 'images/quick-incomplete.svg' },
        { label: '완결', color: '#4dabf7', action: 'complete', icon: 'images/quick-complete.svg' },
        { label: '삭제', color: '#868e96', action: 'delete', icon: 'images/quick-delete.svg' },
        { label: '누락관리', color: '#f06595', action: 'missing_vol', icon: 'images/quick-missing.svg' },
        { label: '구글검색', color: '#20c997', action: 'search', icon: 'images/logo-google.svg', brand: true },
        { label: '리디검색', color: '#1e90ff', action: 'ridi_preview', icon: 'images/logo-ridi.svg', brand: true },
        { label: '에브리띵검색', color: '#495057', action: 'everything_search', icon: 'images/logo-everything.svg', brand: true },
        { label: '제목정정', color: '#5c7cfa', action: 'correct_title', icon: 'images/quick-edit.svg' }
    ];

    function getQuickPreferences(settings = {}) {
        const saved = settings?.quickButtonVisibility;
        const visibility = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
        return {
            compact: settings?.quickButtonsCompact === true,
            mini: settings?.quickButtonsCompact === true && settings?.quickButtonsMini === true,
            visibility: Object.fromEntries(['category', ...quickButtons.map(button => button.action)]
                .map(action => [action, visibility[action] !== false]))
        };
    }

    function getQuickSettingsSignature(settings = {}) {
        const preferences = getQuickPreferences(settings);
        return `${Number(preferences.compact)}:${Number(preferences.mini)}:${Object.values(preferences.visibility).map(Number).join('')}`;
    }

    function renderQuickButtonContent(button, info, compact, state = '', mini = false) {
        const label = state === 'copied' ? '복사됨!' : state === 'busy' ? `${info.label} 검색 중` : info.label;
        button.dataset.action = info.action;
        button.title = label;
        button.setAttribute('aria-label', label);
        button.setAttribute('aria-busy', String(state === 'busy'));
        button.classList.toggle('bm-quick-button--compact', compact);
        button.classList.toggle('bm-quick-button--brand', compact && !!info.brand);
        const color = state === 'copied' ? '#20c997' : compact && info.brand ? '#ffffff' : info.color;
        button.style.cssText = quickButtonStyle + `background-color: ${color} !important;`;
        if (!compact) {
            button.textContent = label;
            return;
        }
        const width = info.action === 'ridi_preview' ? 40 : 26;
        const height = mini ? 18 : 24;
        const iconHeight = mini ? 12 : 14;
        button.style.cssText += protectStyles([
            `width: ${width}px`, `min-width: ${width}px`, `max-width: ${width}px`,
            `height: ${height}px`, `min-height: ${height}px`, `max-height: ${height}px`,
            `padding: ${mini ? '2px 4px' : '4px'}`,
            `border: 1px solid ${info.brand ? '#d5dbe3' : 'transparent'}`
        ]);
        const icon = document.createElement('img');
        const resource = state === 'copied' ? 'images/quick-complete.svg' : info.icon;
        icon.src = typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL(resource) : resource;
        icon.alt = '';
        icon.setAttribute('aria-hidden', 'true');
        icon.draggable = false;
        icon.className = 'bm-quick-icon';
        icon.style.cssText = protectStyles([
            'display: block', 'position: static', 'box-sizing: border-box', 'width: 100%', `height: ${iconHeight}px`,
            'min-width: 0', 'min-height: 0', 'max-width: 100%', `max-height: ${iconHeight}px`,
            'margin: 0', 'padding: 0', 'border: 0', 'border-radius: 0', 'background: transparent',
            'object-fit: contain', 'box-shadow: none', 'pointer-events: none',
            `filter: ${info.brand && state !== 'copied' ? 'none' : 'brightness(0) invert(1)'}`
        ]);
        icon.addEventListener('error', () => {
            if (icon.parentNode !== button) return;
            renderQuickButtonContent(button, info, false, state);
        }, { once: true });
        button.replaceChildren(icon);
    }

    const boardColumnCounts = Array.from({ length: 10 }, (_, i) => i + 1);

    function setBoardView(control, mode) {
        if (!control) return;
        for (const button of control.children) {
            const pressed = String(button.dataset.view === mode);
            if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
        }
    }

    function createBoardViewControl(onChange) {
        const control = document.createElement('div');
        control.className = 'bm-board-view';
        control.setAttribute('role', 'group');
        control.setAttribute('aria-label', '게시판 보기 방식');
        for (const [mode, label] of [['list', '목록'], ['gallery', '갤러리'], ['tile', '타일']]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.view = mode;
            button.textContent = label;
            button.title = `${label} 보기`;
            button.addEventListener('click', () => {
                if (button.getAttribute('aria-pressed') !== 'true') onChange(mode);
            });
            control.appendChild(button);
        }
        setBoardView(control, 'list');
        return control;
    }

    function setHidePanelCollapsed(panel, value) {
        if (!panel) return;
        const collapsed = value === true;
        const heading = panel.querySelector('.bm-qh-heading');
        const body = panel.querySelector('.bm-qh-body');
        const toggle = panel.querySelector('.bm-qh-toggle-btn');
        panel.classList.toggle('is-collapsed', collapsed);
        heading.setAttribute('aria-hidden', String(collapsed));
        body.inert = collapsed;
        body.setAttribute('aria-hidden', String(collapsed));
        toggle.textContent = collapsed ? '+' : '−';
        toggle.setAttribute('aria-expanded', String(!collapsed));
        toggle.setAttribute('aria-label', collapsed ? '게시물 숨김 펼치기' : '게시물 숨김 접기');
        toggle.title = collapsed ? '게시물 숨김 펼치기' : '게시물 숨김 접기';
    }

    function setHidePanelMatchingEnabled(panel, value) {
        if (!panel) return;
        const enabled = value !== false;
        const input = panel.querySelector('.bm-qh-matching-input');
        const globalInput = panel.querySelector('.bm-qh-global-matching');
        if (globalInput) {
            globalInput.checked = enabled;
            panel.querySelector('.bm-qh-global-hint').hidden = enabled;
        }
        input.checked = enabled;
        input.title = (globalInput ? '전체 ' : '') + (enabled ? '매칭 켜짐 · 클릭하여 끄기' : '매칭 꺼짐 · 클릭하여 켜기');
    }

    function setHidePanelBoardMatching(panel, board) {
        const input = panel?.querySelector('.bm-qh-board-matching');
        if (!input || !board) return;
        if (!board.pending) input.checked = board.enabled;
        input.disabled = !board.label || !!board.pending;
        const scope = panel.querySelector('.bm-qh-board-scope');
        const description = board.label || '사이트 및 게시판 규칙에서 주소를 지정하세요.';
        if (scope.textContent !== description) scope.textContent = description;
        const button = panel.querySelector('.bm-qh-matching-menu-btn');
        button.classList.toggle('is-excluded', !board.enabled);
        button.title = board.enabled ? '매칭 설정' : '매칭 설정 · 이 게시판 매칭 제외 중';
        button.setAttribute('aria-label', button.title);
    }

    function createPanelSwitch(id, name, text, onChange) {
        const label = document.createElement('label');
        label.className = 'bm-qh-label';
        const track = document.createElement('span');
        track.className = 'bm-toggle-switch';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.id = id;
        input.setAttribute('role', 'switch');
        input.setAttribute('aria-label', name);
        const slider = document.createElement('span');
        slider.className = 'bm-slider';
        slider.setAttribute('aria-hidden', 'true');
        const thumb = document.createElement('span');
        thumb.className = 'bm-switch-thumb';
        slider.appendChild(thumb);
        if (text) {
            const caption = document.createElement('span');
            caption.className = 'bm-switch-text';
            caption.textContent = text;
            slider.appendChild(caption);
        } else {
            label.textContent = name;
        }
        input.addEventListener('change', () => {
            if (typeof LibraryMotion !== 'undefined') LibraryMotion.toggleSwitch(thumb, input.checked);
            onChange(input.checked);
        });
        track.append(input, slider);
        label.appendChild(track);
        return { label, input };
    }

    function appendMatchingMenu(panel, prefix, changeGlobal, changeBoard) {
        const menu = document.createElement('div');
        menu.id = `${prefix}-qh-matching-menu`;
        menu.className = 'bm-qh-matching-menu';
        menu.setAttribute('popover', 'auto');
        menu.setAttribute('role', 'dialog');
        menu.setAttribute('aria-label', '매칭 설정');
        const button = document.createElement('button');
        button.type = 'button';
        button.id = `${prefix}-qh-matching-menu-btn`;
        button.className = 'bm-qh-matching-menu-btn';
        button.textContent = '▾';
        button.setAttribute('popovertarget', menu.id);
        button.setAttribute('aria-controls', menu.id);
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-expanded', 'false');
        menu.addEventListener('beforetoggle', event => button.setAttribute('aria-expanded', String(event.newState === 'open')));

        const globalSwitch = createPanelSwitch(`${prefix}-qh-global-matching`, '전체 매칭', '', changeGlobal);
        globalSwitch.input.className = 'bm-qh-global-matching';
        const hint = document.createElement('div');
        hint.className = 'bm-qh-global-hint';
        hint.setAttribute('role', 'status');
        hint.textContent = '전체 매칭을 켜면 게시판 설정이 적용됩니다.';
        const boardSwitch = createPanelSwitch(`${prefix}-qh-board-matching`, '이 게시판 매칭', '', changeBoard);
        boardSwitch.input.className = 'bm-qh-board-matching';
        const scope = document.createElement('div');
        scope.id = `${prefix}-qh-board-scope`;
        scope.className = 'bm-qh-board-scope';
        boardSwitch.input.setAttribute('aria-describedby', scope.id);
        menu.append(globalSwitch.label, hint, boardSwitch.label, scope);
        panel.append(button, menu);
    }

    function createHidePanel(settings, onChange, prefix = 'bm', demo = false) {
        const panel = document.createElement('div');
        panel.id = `${prefix}-quick-hide-panel`;
        panel.className = 'bm-hide-panel';
        panel.setAttribute('role', 'region');
        panel.setAttribute('aria-label', demo ? '게시물 숨김 체험' : '게시물 숨김');
        const heading = document.createElement('div');
        heading.id = `${prefix}-qh-heading`;
        heading.className = 'bm-qh-heading';
        const title = document.createElement('span');
        title.textContent = '🙈 게시물 숨김';
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.id = `${prefix}-qh-toggle-btn`;
        toggle.className = 'bm-qh-toggle-btn';
        toggle.setAttribute('aria-controls', `${prefix}-qh-heading ${prefix}-qh-content`);
        heading.appendChild(title);
        const content = document.createElement('div');
        content.id = `${prefix}-qh-content`;
        content.className = 'bm-qh-content';
        content.setAttribute('role', 'group');
        content.setAttribute('aria-label', '게시물 숨김 유형');
        const body = document.createElement('div');
        body.className = 'bm-qh-body';
        const bodyInner = document.createElement('div');
        bodyInner.className = 'bm-qh-body-inner';
        for (const [type, labelText] of [['exclude', '제외'], ['complete', '완결'], ['incomplete', '미완'], ['translate', '번역'], ['new', '신작']]) {
            const key = `hide${type[0].toUpperCase()}${type.slice(1)}`;
            const { label, input } = createPanelSwitch(`${prefix}-qh-${type}`, `${labelText} 게시물 숨김`, labelText,
                checked => onChange(key, checked));
            input.checked = !!settings[key];
            input.dataset.hideSetting = key;
            content.appendChild(label);
        }
        toggle.addEventListener('click', () => {
            const previousBounds = panel.getBoundingClientRect();
            const collapsed = !panel.classList.contains('is-collapsed');
            setHidePanelCollapsed(panel, collapsed);
            onChange('quickHidePanelCollapsed', collapsed);
            if (typeof LibraryMotion !== 'undefined') LibraryMotion.resize(panel, previousBounds);
        });
        const hasMenu = !demo && !!settings.boardMatching;
        function changeGlobal(checked) {
            setHidePanelMatchingEnabled(panel, checked);
            onChange('matchingEnabled', checked);
        }
        const matching = createPanelSwitch(`${prefix}-qh-matching`, hasMenu ? '전체 매칭' : '도서 매칭', '매칭', changeGlobal);
        matching.label.className = 'bm-qh-label bm-qh-matching';
        matching.input.className = 'bm-qh-matching-input';
        bodyInner.appendChild(content);
        if (demo) {
            const caption = document.createElement('small');
            caption.className = 'bm-qh-demo-caption';
            caption.id = `${prefix}-qh-caption`;
            caption.textContent = '체험용 · 위 게시판 예시에만 적용됩니다.';
            title.title = caption.textContent;
            panel.setAttribute('aria-describedby', caption.id);
            bodyInner.appendChild(caption);
        }
        body.appendChild(bodyInner);
        panel.append(heading, body, toggle, matching.label);
        if (hasMenu) {
            appendMatchingMenu(panel, prefix, changeGlobal, checked => onChange('boardMatchingEnabled', checked));
            setHidePanelBoardMatching(panel, settings.boardMatching);
        }
        setHidePanelCollapsed(panel, settings.quickHidePanelCollapsed);
        setHidePanelMatchingEnabled(panel, settings.matchingEnabled);
        return panel;
    }

    const missingPopoverStyle = 'position:absolute; display:none; background:#fff; border:1px solid #dee2e6; border-radius:10px; padding:15px; box-shadow:0 6px 18px rgba(0,0,0,0.2); z-index:9999999; width:250px; box-sizing:border-box;';

    function missingPopoverHtml(book, closeId = 'bmClosePopoverBtn') {
        const lastVol = parseInt(book.lastVol, 10);
        const missing = new Set(book.missingVols || []);
        return `
            <div style="display:flex; justify-content:space-between; align-items:center; font-size:13px; font-weight:bold; border-bottom:1px solid #dee2e6; padding-bottom:8px; margin-bottom:8px; color:#333;">
                <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:180px;">${escapeHtml(book.title)} (총 ${lastVol}권)</span>
                <button type="button" id="${escapeHtml(closeId)}" aria-label="누락관리 닫기" style="background:transparent; color:#333; padding:0; margin-left:5px; font-size:16px; border:none; cursor:pointer;">✕</button>
            </div>
            <div style="font-size:11px; color:#6c757d; margin-bottom:8px;">빈틈이 발생한 누락 번호를 클릭하세요.</div>
            <div class="bm-vol-grid" style="display:grid; grid-template-columns:repeat(5, 1fr); gap:5px; max-height:200px; overflow-y:auto; padding-right:4px; box-sizing:border-box;">
                ${Array.from({ length: lastVol }, (_, i) => i + 1).map(v => `
                    <button type="button" class="bm-vol-item ${missing.has(v) ? 'missing' : ''}" data-vol="${v}" aria-label="${v}권 누락" aria-pressed="${missing.has(v)}" style="text-align:center; padding:6px 0; font-size:12px; background:${missing.has(v) ? '#ffe3e3' : '#f8f9fa'}; border:1px solid ${missing.has(v) ? '#ffa8a8' : '#dee2e6'}; border-radius:4px; cursor:pointer; user-select:none; color:${missing.has(v) ? '#e03131' : '#333'}; font-weight:500; transition:all 0.1s; ${missing.has(v) ? 'text-decoration:line-through; opacity:0.8;' : ''}">${v}</button>
                `).join('')}
            </div>`;
    }

    return { getPresentation, getMatchPresentation, getSiteResolution, getUpgrades, shouldHidePost, displayMatchScore, matchScoreHtml, boardColumnCounts, createBoardViewControl, setBoardView, createHidePanel, setHidePanelCollapsed, setHidePanelMatchingEnabled, setHidePanelBoardMatching, quickActionsStyle, quickButtonStyle, quickButtons, getQuickPreferences, getQuickSettingsSignature, renderQuickButtonContent, missingPopoverStyle, missingPopoverHtml };
})();
