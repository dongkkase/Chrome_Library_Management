// 사용자가 선택한 영역을 미리보기와 실제 매칭에서 같은 기준으로 해석한다.
const SiteTargets = (() => {
    const controls = [
        '#bm-site-picker', '#bm-quick-dock', '#book-manager-hover-preview', '#book-manager-dl-overlay',
        '#book-manager-info-toast-container', '.bm-quick-actions', '.book-badge', '.bm-gallery-frame',
        'head', 'script', 'style', 'noscript', 'template', 'input', 'textarea', 'select', 'svg', '[contenteditable="true"]'
    ].join(',');
    const navigation = 'header, footer, nav, #navbar, #navFooter, .header, .footer, #nav-main';
    const pagerSelectors = [
        '.bottom_paging_box', '.top_paging_box', '.paging_box', '.paging_wrap', '.paging_area', '.paging', '.pager',
        '.pagination', '.pagination-container', '.pagination-wrap', '.page-numbers', '.page_navi', '.page-nav',
        '.pg_wrap', '.wp-pagenavi', '#pagination', '#paging', '#pager',
        '[aria-label*="pagination" i]', '[aria-label*="page navigation" i]',
        '[aria-label*="페이지 이동"]', '[aria-label*="페이지 탐색"]', '[aria-label*="페이지 번호"]'
    ];
    const pagination = pagerSelectors.join(',');
    const skipLinks = [
        '#skip', '#skipNav', '#skipNavigation', '#skip_navi', '.skip-link', '.skipnav', '.skip_nav', '.skip-navigation',
        'a[rel~="prev"]', 'a[rel~="next"]', 'a[aria-current="page"]'
    ].join(',');
    const defaultRows = 'tr, li, .list-item';
    const protectedElements = 'html, body, main, form, table, thead, tbody, tfoot, tr, ul, ol, iframe';
    const pageControl = /^(?:\d+|이전|다음|처음|마지막|prev(?:ious)?|next|[«»‹›<>]+)$/i;

    function pageNumberKey(node) {
        const match = node.getAttribute('href')?.match(/[?&](page|pageNo|pageIndex|pg)=(\d+)(?:[&#]|$)/i);
        return match && match[2] === node.textContent.trim() ? match[1] : '';
    }

    function paginationHint(node) {
        const marker = pagerSelectors.find(selector => node.matches(selector));
        if (marker) return marker;
        // 클래스가 없어도 다른 페이지에서 같은 위치의 게시물 목록을 제외하지 않도록 한다.
        const key = [...node.querySelectorAll(':scope > a, :scope > li > a')].map(pageNumberKey).find(Boolean);
        const indicator = key ? 'a[href*="' + key + '=" i]' : '[aria-current="page"]';
        return ':has(> ' + indicator + ', > li > ' + indicator + ')';
    }

    function paginationArea(node) {
        // 개별 버튼보다 페이지 번호 묶음을 우선한다. 숫자로 된 도서 제목은 그대로 허용한다.
        let group = node.closest(pagination);
        if (group?.matches('a, button, span, li')) group = group.parentElement?.closest(pagination) || group;
        if (group && !group.matches('body, html')) return group;
        const link = node.closest('a[href], button, [aria-current="page"]');
        if (link && !pageControl.test(link.textContent.trim())) return null;
        const parent = link ? link.parentElement : node;
        const container = parent?.matches('li') ? parent.parentElement : parent;
        if (!container || container.matches('body, html') || container.childElementCount < 2) return null;
        const buttons = [...container.querySelectorAll(':scope > :is(a, button, [aria-current="page"]), :scope > li > :is(a, button, [aria-current="page"])')];
        if (buttons.length < 2 || !buttons.every(button => pageControl.test(button.textContent.trim()))) return null;
        const numbers = buttons.filter(button => /^\d+$/.test(button.textContent.trim()));
        if (numbers.length < 2 || container.querySelector('table, article, form')) return null;
        const current = buttons.some(button => button.matches('[aria-current="page"]'));
        return current || numbers.filter(pageNumberKey).length >= 2 ? container : null;
    }

    function isNavigation(node) {
        if (node.closest(skipLinks) || paginationArea(node)) return true;
        const link = node.closest('a[href^="#"]');
        return !!link && /(?:바로\s*가기|건너\s*뛰기|^skip to\b)/i.test(link.textContent.trim());
    }

    function validSelector(selector) {
        if (!selector || typeof selector !== 'string') return '';
        try {
            document.documentElement.matches(selector);
            return selector;
        } catch {
            return '';
        }
    }

    function query(selector, exclude = '') {
        if (!validSelector(selector)) return [];
        return Array.from(document.querySelectorAll(selector)).filter(node =>
            node instanceof document.defaultView.HTMLElement && !node.matches('html, body, head')
            && !node.closest(controls) && !(exclude && node.closest(exclude)) && !isNavigation(node));
    }

    // 원래 표시 속성은 건드리지 않고, 편집 중에는 저장된 규칙 대신 미리보기만 적용한다.
    let savedVisibility = {};
    let activeView = 'list';
    let previewSelectors = null;
    let overrideThemeColumns = false;
    let hiddenNodes = new Set();
    let shownColumns = new Set();

    function hiddenElements(selector) {
        if (!validSelector(selector)) return [];
        const nodes = new Set();
        const columns = new Map();
        for (const node of document.querySelectorAll(selector)) {
            if (!(node instanceof document.defaultView.HTMLElement) || !document.body.contains(node)
                || node.matches(protectedElements) || node.closest(controls)
                || node.closest('.bm-site-color-badge, #book-manager-toast-container')) continue;
            nodes.add(node);
            if (!node.matches('tbody > tr > td') || node.colSpan !== 1 || node.rowSpan !== 1) continue;
            const table = node.closest('table');
            if (!table) continue;
            const index = node.cellIndex;
            if (node.parentElement.dataset.authorMoved) {
                const copy = node.parentElement.querySelector(':scope > td > .bm-author-summary > [data-bm-summary-column="' + (index + 1) + '"]');
                if (copy) nodes.add(copy);
            }
            if (!columns.has(table)) columns.set(table, new Set());
            columns.get(table).add(index);
        }
        // 병합된 표나 일부 행만 선택한 경우 다른 열의 머리글이 사라지지 않도록 한다.
        for (const [table, indexes] of columns) {
            if (table.tHead?.rows.length !== 1) continue;
            const headers = [...table.tHead.rows[0].cells];
            if (headers.some(cell => cell.colSpan !== 1 || cell.rowSpan !== 1)) continue;
            const rows = [...table.tBodies].flatMap(body => [...body.rows])
                .filter(row => row.cells.length === headers.length);
            if (!rows.length) continue;
            const cols = table.querySelectorAll(':scope > colgroup > col');
            for (const index of indexes) {
                if (!headers[index] || !rows.every(row => nodes.has(row.cells[index]))) continue;
                nodes.add(headers[index]);
                if (cols.length === headers.length && cols[index].span === 1) nodes.add(cols[index]);
            }
        }
        return [...nodes];
    }

    function updateMarkers(markers, attribute, selector) {
        if (!selector && !markers.size) return markers;
        const next = new Set(hiddenElements(selector));
        for (const node of markers) {
            if (!next.has(node)) node.removeAttribute(attribute);
        }
        for (const node of next) {
            if (!node.hasAttribute(attribute)) node.setAttribute(attribute, '');
        }
        return next;
    }

    function refreshHidden() {
        const selectors = previewSelectors ?? savedVisibility[activeView];
        hiddenNodes = updateMarkers(hiddenNodes, 'data-bm-element-hidden', selectors?.hidden);
        // 전용 테마가 기본으로 가리는 열 중 사용자가 직접 체크를 해제한 열만 복원한다.
        const shown = overrideThemeColumns && activeView === 'list' ? selectors?.shown : '';
        shownColumns = updateMarkers(shownColumns, 'data-bm-theme-visible', shown);
    }

    function setHidden(selector, hiddenModes, allowThemeOverrides = false) {
        const rule = { hiddenSelector: validSelector(selector), hiddenModes };
        overrideThemeColumns = allowThemeOverrides;
        savedVisibility = Object.fromEntries(Object.keys(SiteRules.viewLabels).map(view => [view, SiteRules.visibilitySelectors(rule, view)]));
        refreshHidden();
    }

    function setView(view) {
        if (activeView === view) return;
        activeView = view;
        refreshHidden();
    }

    function previewVisibility(selectors) {
        previewSelectors = selectors;
        refreshHidden();
    }

    function collect(rule, { fallback = true, gallery = false } = {}) {
        const exclude = validSelector(rule.excludeSelector);
        const details = query(rule.detailSelector, exclude);
        const rowSelector = validSelector(rule.hideSelector || defaultRows);
        const titles = [];
        const items = new Map();
        const list = rule.selector || (fallback ? 'a' : '');
        const detail = validSelector(rule.detailSelector);
        for (const title of query(list, exclude)) {
            if (!rule.selector && title.closest(navigation)) continue;
            if (detail && (title.closest(detail) || title.querySelector(detail))) continue;
            titles.push(title);
            if (!gallery || !rowSelector) continue;
            const row = title.closest(rowSelector);
            if (!row || !row.parentElement || row.parentElement.matches('html, body') || items.has(row)) continue;
            items.set(row, { title, thumb: null, link: null });
        }
        if (gallery && items.size) {
            for (const thumb of query(rule.thumbSelector, exclude)) {
                const item = items.get(thumb.closest(rowSelector));
                if (!item || item.thumb) continue;
                const image = thumb.matches('img') ? thumb : thumb.querySelector('img');
                if (image && !image.closest(controls)) item.thumb = image;
            }
            for (const link of query(rule.linkSelector, exclude)) {
                const item = items.get(link.closest(rowSelector));
                if (item && !item.link) item.link = link.closest('a[href]') || link.querySelector('a[href]');
            }
            for (const item of items.values()) {
                item.link ||= item.title.closest('a[href]') || item.title.querySelector('a[href]');
            }
        }
        return { titles, details, items };
    }

    return {
        collect, validSelector, query, defaultRows, paginationArea, paginationHint, isNavigation,
        hiddenElements, setHidden, setView, previewVisibility, refreshHidden
    };
})();
