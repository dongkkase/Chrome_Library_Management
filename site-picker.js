const SitePicker = (() => {
    const fields = {
        selector: ['목록 제목', '게시물 제목 하나를 클릭하세요. 같은 구조의 글도 함께 찾습니다.'],
        hideSelector: ['게시물', '한 게시물의 제목과 작성자, 조회수를 감싼 영역을 클릭하세요.'],
        thumbSelector: ['썸네일', '목록에서 표지로 쓸 이미지를 클릭하세요.'],
        linkSelector: ['링크', '상세 페이지로 연결되는 링크를 클릭하세요.'],
        excludeSelector: ['제외 영역', '제외할 영역이나 제목에서 뺄 댓글 수, 태그를 클릭하세요. 페이지 번호를 누르면 번호 묶음을 선택합니다.'],
        detailSelector: ['상세 제목', '상세 페이지에 표시된 글 제목을 클릭하세요.'],
        hiddenSelector: ['요소 숨기기', '작성자나 조회수처럼 화면에서 숨길 항목을 클릭하세요. 표에서 한 칸을 선택하면 같은 열이 함께 선택됩니다.']
    };
    const ownUI = '#bm-site-picker, #bm-quick-dock, .bm-quick-actions, .book-badge, .bm-site-color-badge, #book-manager-hover-preview, #book-manager-toast-container, #book-manager-dl-overlay, #book-manager-info-toast-container';
    const shell = 'html, head, body, main, form, table, thead, tbody, ul, ol, script, style, iframe';
    const rowTags = 'tr, li, article, [role="row"], [role="listitem"]';
    const excludedRows = ['.notice', '.bo_notice', '.is-notice', '.ad', '.sticky'];
    const multiple = { selector: 'title', excludeSelector: 'exclusion', hiddenSelector: 'hidden' };
    const builtinFields = ['detailSelector', 'hiddenSelector'];
    let current = null;

    // 화면 상태, 글 번호, 빌드할 때마다 바뀌는 해시 등은 다른 페이지의 글을 찾는 단서로 쓰지 않는다.
    function stable(value) {
        return value && value.length <= 80
            && !/^(?:bm-|is-|has-|css-|sc-|jsx-|active$|hover$|selected$|current$|focus$|odd$|even$|read$|visited$|new$)/i.test(value)
            && !/(?:\d{3}|[-_]\d+$|[-_][\da-f]{6,}$|__[\w-]+_[\w-]{5,}$)/i.test(value);
    }

    function segment(nodes, positional, hint = '') {
        const first = nodes[0];
        const tag = first.localName;
        let part = tag;
        const names = [...first.classList].filter(name => stable(name) && nodes.every(node => node.classList.contains(name)));
        const name = names.find(value => /title|subject|list|row|post|item|thumb|cover|author/i.test(value)) || names[0];
        if (hint) part += hint;
        else if (name) part += '.' + CSS.escape(name);
        else if (first.getAttribute('role') && nodes.every(node => node.getAttribute('role') === first.getAttribute('role'))) {
            part += '[role="' + CSS.escape(first.getAttribute('role')) + '"]';
        }
        if (positional && first.parentElement.querySelectorAll(':scope > ' + part).length > 1) {
            const ordinal = node => [...node.parentElement.children].filter(item => item.localName === tag).indexOf(node) + 1;
            const index = ordinal(first);
            if (nodes.every(node => ordinal(node) === index)) part += ':nth-of-type(' + index + ')';
        }
        return part;
    }

    function scoped(node, exact = false, siblings = [node], hint = '') {
        const path = [];
        let anchored = false;
        for (let parent = node; parent && !parent.matches('html, body') && path.length < 7; parent = parent.parentElement) {
            if ((exact || parent !== node) && stable(parent.id) && document.getElementById(parent.id) === parent) {
                path.unshift('#' + CSS.escape(parent.id));
                anchored = true;
                break;
            }
            const part = segment(parent === node ? siblings : [parent], exact || (parent !== node && !parent.matches(rowTags)),
                parent === node ? hint : '');
            path.unshift(part);
            if (part.includes('.') || part.includes('[')) {
                anchored = true;
                if (parent !== node && !exact && document.querySelectorAll(part).length === 1) break;
            }
        }
        const css = path.join(' > ');
        if (!anchored && !hint && !node.matches('h1, h2, h3, table, tr, li, article') && !node.closest('tr, li, article')
            && !(node.matches('div, section') && path.length > 1 && document.querySelectorAll(css).length > 1)) return '';
        if (exact && document.querySelectorAll(css).length !== 1) return '';
        return css;
    }

    function detailSelector(element) {
        if (!element?.isConnected || !element.closest || element.closest(ownUI) || element.matches(shell)) return '';
        const title = element.closest('h1, h2, h3, [role="heading"]') || element;
        if (!title.textContent.trim() || title.querySelector('table, ul, ol, article, form')) return '';
        return scoped(title, true);
    }

    function findRows(samples) {
        let best = null;
        let score = 0;
        for (let node = samples[0], depth = 0; node && depth < 9; node = node.parentElement, depth++) {
            if (node.matches('body, main, table, tbody, ul, ol, form')) break;
            if (!node.matches('tr, li, article, div, section, a, [role="row"], [role="listitem"]')) continue;
            const siblings = [...node.parentElement.children].filter(child => child.localName === node.localName);
            const selected = samples.map(sample => siblings.find(child => child.contains(sample)));
            if (selected.includes(undefined) || new Set(selected).size !== samples.length) continue;
            const semantic = node.matches(rowTags);
            const named = [...node.classList].some(name => /(?:^|[-_])(post|row|item|card|entry)$/i.test(name));
            if (!semantic && !named && (depth === 0 || siblings.length < 2)) continue;
            if (!semantic && node.querySelector('tr, article, li:has(a[href])')) continue;
            const rowPart = segment(selected, false);
            const peers = siblings.filter(sibling => sibling.matches(rowPart));
            if (!semantic && peers.length < 2 && !named) continue;
            const weight = (semantic ? 8 : named ? 5 : 0) + (peers.length > 1 ? 4 : 0) - depth / 10;
            if (weight > score) {
                best = { selected, peers, css: scoped(node, false, selected) };
                score = weight;
            }
        }
        return best;
    }

    function linkHint(links) {
        const hrefs = links.map(link => link.getAttribute('href'));
        if (hrefs.some(href => !URL.canParse(href, 'https://example.invalid/'))) return '';
        const urls = hrefs.map(href => new URL(href, 'https://example.invalid/'));
        if (urls.some(url => !['http:', 'https:'].includes(url.protocol))) return '';

        // 공유 규칙에 사이트의 실제 경로 값이나 쿼리 값이 섞이지 않도록 알려진 이름만 사용한다.
        const route = ['post', 'posts', 'article', 'articles', 'view', 'read', 'book', 'books', 'thread', 'threads']
            .find(name => urls.every(url => url.pathname.includes('/' + name + '/')));
        if (route && new Set(urls.map(url => url.pathname)).size > 1) return `[href*="/${route}/"]`;
        const key = ['wr_id', 'post_id', 'article_id', 'book_id', 'document_srl', 'idx', 'no', 'id']
            .find(name => urls.every(url => url.searchParams.has(name))
                && new Set(urls.map(url => url.searchParams.get(name))).size > 1);
        return key ? `:is([href*="?${key}="], [href*="&${key}="])` : '';
    }

    function relative(nodes, rows) {
        const paths = nodes.map(node => {
            const row = rows.selected.find(candidate => candidate.contains(node));
            const path = [];
            for (let child = node; child && child !== row; child = child.parentElement) {
                if (!child.matches('.bm-gallery-frame')) path.unshift(child);
            }
            return path;
        });
        if (!paths.every(path => path.length === paths[0].length && path.every((node, i) => node.localName === paths[0][i].localName))) {
            throw new Error('두 제목의 구조가 다릅니다. 같은 목록에서 다른 글을 선택해 주세요.');
        }
        const parts = paths[0].map((_, i) => segment(paths.map(path => path[i]), true));
        const css = [rows.css, ...parts].join(' > ');
        const anchor = paths[0].findIndex(node => node.matches('a[href]'));
        if (nodes.length > 1 && anchor >= 0 && (parts.some(part => part.includes(':nth-of-type('))
            || rows.selected.some(row => row.querySelectorAll(css).length > 1))) {
            const links = paths.map(path => path[anchor]);
            const hint = linkHint(links);
            const corrected = [rows.css + ' ' + segment(links, false) + hint, ...parts.slice(anchor + 1)].join(' > ');
            if (hint && nodes.every(node => node.matches(corrected))
                && rows.selected.every(row => row.querySelectorAll(corrected).length === 1)) return corrected;
        }
        return css;
    }

    function hiddenTarget(raw) {
        if (raw.matches(shell + ', tr, tfoot') || raw.closest('.bm-gallery-frame') || raw.querySelector('table, form, article')) return null;
        const copy = raw.closest('.bm-author-summary > [data-bm-summary-column]');
        if (copy) return copy.closest('tr')?.cells[Number(copy.dataset.bmSummaryColumn) - 1] || null;
        const cell = raw.closest('td, th');
        // 작성자와 날짜 등이 한 칸에 섞여 있으면 클릭한 하위 요소만 선택한다.
        if (cell && cell.textContent.trim() === raw.textContent.trim()) return cell;
        return raw;
    }

    function hiddenSelector(node, rowSelector) {
        if (node.matches('tbody > tr > td, thead > tr > th')) {
            const table = node.closest('table');
            const scope = scoped(table, true);
            if (!scope || node.colSpan !== 1 || node.rowSpan !== 1) return '';
            const column = node.cellIndex + 1;
            const width = node.parentElement.cells.length;
            const cells = [...table.tBodies].flatMap(body => [...body.rows])
                .filter(row => row.cells.length === width)
                .map(row => row.cells[column - 1]).filter(cell => cell?.matches('td') && cell.colSpan === 1);
            if (!cells.length) return '';
            const part = segment(cells, false);
            const unique = part !== 'td' && cells.every(cell => cell.parentElement.querySelectorAll(':scope > ' + part).length === 1);
            // 갤러리가 행에 추가하는 표지 링크를 열 개수에 포함하지 않는다.
            const columnCss = unique ? part : 'td:nth-child(' + column + ' of td, th):nth-last-child(' + (width - column + 1) + ' of td, th)';
            return scope + ' > tbody > tr > ' + columnCss;
        }
        const row = rowSelector && node.closest(rowSelector);
        if (row && row !== node) return relative([node], { selected: [row], css: ':is(' + rowSelector + ')' });
        const rows = findRows([node]);
        if (rows?.css && rows.selected[0] !== node) return relative([node], rows);
        return scoped(node) || scoped(node, true);
    }

    function pickTarget(raw, key) {
        if (!raw?.isConnected || !raw.matches || raw.closest(ownUI)
            || raw.closest('input, textarea, select, [contenteditable="true"]')) return null;
        if (key === 'hiddenSelector') return hiddenTarget(raw);
        if (key === 'excludeSelector') {
            const pager = SiteTargets.paginationArea(raw);
            if (pager) return pager;
        } else if (SiteTargets.isNavigation(raw)) return null;
        if (raw.matches(shell)) return null;
        if (key === 'detailSelector') return raw.closest('h1, h2, h3, [role="heading"]') || raw;
        if (key === 'hideSelector') return findRows([raw])?.selected[0] || raw;
        if (key === 'linkSelector') return raw.closest('a[href]') || raw.querySelector('a[href]');
        if (key === 'thumbSelector') return raw.matches('img') ? raw : raw.querySelector('img');
        if (key === 'excludeSelector') return raw.closest(excludedRows.join(',')) || raw;
        if (raw.closest('nav, footer, [role="navigation"]') || raw.querySelector('tr, li, article')) return null;
        const title = raw.closest('a, h1, h2, h3, h4, [role="heading"]') || raw;
        if (!title.textContent.trim() || title.querySelectorAll('a').length > 1) return null;
        if (title.matches('a') && title.textContent.trim() !== raw.textContent.trim()) {
            const inner = raw.closest('strong, .title, .subject, [class*="__title"]');
            if (inner && title.contains(inner)) return inner;
        }
        return title;
    }

    function infer(samples) {
        const title = samples[0];
        const rows = findRows(samples);
        if (!rows?.css) {
            const css = scoped(title);
            if (css && samples.every(node => node.matches(css))) return { selector: css, linkSelector: title.matches('a[href]') ? css : '' };
            throw new Error('목록의 공통 구조를 찾지 못했습니다. 다른 글의 제목을 선택해 주세요.');
        }
        const selector = relative(samples, rows);
        if (!samples.every(node => node.matches(selector))) {
            throw new Error('두 글의 제목 위치가 다릅니다. 같은 형식의 글을 선택해 주세요.');
        }
        const links = samples.map((node, i) => node.closest('a[href]') || node.querySelector('a[href]') || rows.selected[i].querySelector('a[href]'));
        let thumbSelector = '';
        for (const row of rows.peers) {
            const images = [...row.querySelectorAll('img')].filter(image => !image.closest(ownUI)
                && !/avatar|profile|icon|emoji|badge/i.test(image.className + ' ' + image.getAttribute('src'))
                && !(image.width && image.width < 25));
            const image = images.find(item => /thumb|cover|poster/i.test(item.className + ' ' + item.parentElement.className)) || images[0];
            if (!image) continue;
            thumbSelector = relative([image], { ...rows, selected: [row] });
            break;
        }
        return {
            selector, hideSelector: rows.css, thumbSelector,
            linkSelector: links[0] === title ? selector : links.every((link, i) => link && rows.selected[i].contains(link)) ? relative(links, rows) : ''
        };
    }

    const styles = `
        :host { all: initial !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; pointer-events: none !important; }
        * { box-sizing: border-box; }
        .highlight { position: fixed; pointer-events: none; outline: 2px solid #3670ff; border-radius: 3px; background: #3670ff20; }
        .highlight.hover { outline-color: #078663; background: #10b98124; }
        .highlight.excluded { outline: 2px dashed #dc354b; background: #ed374b1c; }
        .highlight.conceal { outline: 2px dashed #8754db; background: #8754db22; }
        .highlight[data-number]::before, .selector-number {
            background: #bc263d; color: white; border-radius: 6px; min-width: 20px; padding: 0 4px;
            font: 600 12px/20px system-ui, sans-serif; text-align: center; box-sizing: border-box;
        }
        .highlight[data-number]::before {
            content: attr(data-number); position: absolute; left: 0; top: 0; transform: translate(-15%, -40%);
        }
        .highlight:not(.excluded)[data-number]::before, .titles .selector-number { background: #2951c3; }
        .highlight.conceal[data-number]::before, .conceal .selector-number { background: #7441be; }
        .highlight:not(.excluded)[data-number]::before { transform: translate(calc(-100% - 5px), -50%); top: 50%; white-space: nowrap; }
        .highlight.near-edge[data-number]::before { left: auto; right: 0; }
        .highlight.near-edge:not(.excluded)[data-number]::before { transform: translate(calc(100% + 5px), -50%); }
        .highlight.conceal.column[data-number]::before { top: 0; left: 50%; transform: translate(-50%, calc(-100% - 4px)); }
        section {
            --panel: #fff; --text: #213049; --soft: #f1f5fd; --muted: #5d6e87; --line: #dce4f0; --accent: #2951c3; --danger: #b42b40;
            position: fixed; top: 16px; right: 16px; width: min(348px, 100vw - 32px);
            max-height: calc(100vh - 32px); overflow: auto; pointer-events: auto;
            padding: 16px; border-radius: 16px; background: var(--panel); color: var(--text);
            border: 1px solid var(--line); box-shadow: 0 8px 32px #13234726;
            font: 13px/1.55 system-ui, -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif;
            word-break: keep-all; overflow-wrap: anywhere; text-align: left;
        }
        section.left { right: auto; left: 16px; }
        @media (prefers-color-scheme: dark) {
            section { --panel: #1c2738; --text: #e3eaf5; --soft: #233249; --muted: #a8b6ca; --line: #354259; --accent: #a6bfff; --danger: #ff99a9; }
        }
        @media (max-width: 520px) {
            section { max-height: min(62vh, 100vh - 32px); }
            section.left { top: auto; bottom: 16px; left: auto; right: 16px; }
        }
        header, footer, .tools, .stats { display: flex; align-items: center; gap: 6px; }
        header strong { font-size: 16px; margin-right: auto; }
        small { display: block; color: var(--muted); font-size: 12px; }
        p { margin: 10px 0; }
        [role=alert] { color: var(--danger); }
        [role=alert]:empty { display: none; }
        button { font: 600 12px/1.35 system-ui, sans-serif; cursor: pointer; border: 1px solid var(--line); border-radius: 8px; padding: 7px 9px; color: inherit; background: var(--panel); }
        button:hover, button[aria-pressed=true] { border-color: var(--accent); color: var(--accent); background: var(--soft); }
        button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        button:disabled { opacity: .6; cursor: wait; }
        button.primary { background: #365edc; color: #fff; border-color: #365edc; }
        button.primary:hover { background: #294bba; }
        .fields { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; margin-top: 10px; }
        .fields [data-field="hiddenSelector"] { grid-column: 1 / -1; }
        .fields.builtin { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .fields.builtin [data-field="hiddenSelector"] { grid-column: auto; }
        .stats { margin-top: 10px; padding: 10px; border-radius: 10px; background: var(--soft); }
        .stats span { text-align: center; flex: 1; font-size: 12px; }
        .stats b { display: block; font-size: 19px; color: var(--accent); }
        .examples { margin: 10px 0; }
        .examples div { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
        .tools { flex-wrap: wrap; }
        small + .tools { margin-top: 10px; }
        .selector-list { margin: 10px 0; display: grid; gap: 5px; max-height: 162px; overflow: auto; }
        .selector-list.conceal { max-height: 238px; }
        .selector-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 5px; }
        .selector-target { display: flex; align-items: center; gap: 7px; text-align: left; padding: 6px; background: var(--soft); }
        .selector-target code {
            min-width: 0; flex: 1; padding: 0; font: 12px/1.4 monospace; word-break: normal; overflow-wrap: anywhere;
            display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
        }
        .selector-target small { white-space: nowrap; font-weight: 400; }
        .selector-target .column-name { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .selector-target:disabled { opacity: 1; cursor: default; color: var(--muted); }
        .selector-row [data-action^="remove-"] { color: var(--danger); }
        .selector-row [data-action^="remove-"]:hover { border-color: var(--danger); }
        .conceal .selector-row { border: 1px solid var(--line); border-radius: 10px; padding: 6px; }
        .visibility-views, .preview-views { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
        .visibility-views { grid-column: 1 / -1; padding: 2px 4px; }
        .visibility-views label { cursor: pointer; display: inline-flex; gap: 4px; align-items: center; font-size: 12px; margin-left: auto; }
        .visibility-views input { cursor: pointer; accent-color: #8052cd; width: 15px; height: 15px; margin: 0; }
        .preview-views, .preview-views:not([hidden]) + .tools { margin-top: 10px; }
        .preview-views[hidden] { display: none; }
        .preview-views button { flex: 1; }
        details { margin: 10px 0; font-size: 12px; color: var(--muted); }
        summary { cursor: pointer; }
        code { display: block; padding-top: 3px; white-space: pre-wrap; word-break: break-all; }
        footer { border-top: 1px solid var(--line); justify-content: flex-end; margin-top: 12px; padding-top: 12px; }
        footer button:first-child:not(:only-child) { margin-right: auto; }
    `;

    function make(tag, text, className) {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function button(label, action, click) {
        const control = make('button', label);
        control.type = 'button';
        control.dataset.action = action;
        control.addEventListener('click', click);
        return control;
    }

    function open({
        rule, field = 'selector', element, preview, save, onClose, testOnly = false, builtin = false, newSite = false,
        initialView = 'list', previewView = () => 'list'
    }) {
        current?.();
        const previousFocus = document.activeElement;
        const controller = new AbortController();
        const host = make('div');
        host.id = 'bm-site-picker';
        const root = host.attachShadow({ mode: 'closed' });
        const sheet = new document.defaultView.CSSStyleSheet();
        sheet.replaceSync(styles);
        root.adoptedStyleSheets = [sheet];
        const marks = make('div');
        marks.setAttribute('aria-hidden', 'true');
        const panel = make('section');
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', '사이트 규칙 설정');
        const header = make('header');
        header.append(make('strong', testOnly ? '규칙 미리보기' : '사이트 규칙 설정'),
            button('위치 이동', 'move', () => panel.classList.toggle('left')));
        const status = make('p');
        status.setAttribute('role', 'status');
        const error = make('p');
        error.setAttribute('role', 'alert');
        const body = make('div');
        const footer = make('footer');
        const scope = make('small', rule.url + (rule.pattern || ' · 사이트 전체'));
        panel.append(header, scope);
        if (newSite) panel.append(make('small', '저장하면 이 사이트를 등록합니다. 목록 제목을 비워 두면 페이지 링크에서 제목을 자동으로 찾습니다.'));
        panel.append(status, body, error, footer);
        root.append(marks, panel);
        document.documentElement.append(host);

        let draft = { ...rule };
        let key = builtin && !builtinFields.includes(field) ? 'detailSelector' : Object.hasOwn(fields, field) ? field : 'selector';
        const locked = new Set(Object.keys(fields).filter(name => draft[name]));
        const inferred = new Map();
        let currentTitle = '';
        let picking = false;
        let titleMode = 'add';
        let pending = false;
        let highlighted = [];
        const selectorNumbers = new Map();
        let frame = 0;
        let hasPreview = false;
        let selectedView = initialView;
        let showingPreview = false;

        function close() {
            if (controller.signal.aborted) return;
            controller.abort();
            cancelAnimationFrame(frame);
            host.remove();
            SiteTargets.previewVisibility(null);
            current = null;
            onClose?.();
            previousFocus?.focus?.({ preventScroll: true });
        }
        current = close;

        function previewVisibility(apply = false) {
            showingPreview = apply || (testOnly && !!draft.hiddenSelector);
            const mode = showingPreview ? selectedView : 'list';
            const reveal = key === 'hiddenSelector' && !testOnly && !showingPreview;
            host.toggleAttribute('data-bm-show-columns', reveal);
            const renderedView = previewView(mode);
            SiteTargets.previewVisibility(reveal ? {} : SiteRules.visibilitySelectors(draft, mode));
            if (showingPreview) {
                const label = SiteRules.viewLabels[mode];
                status.textContent = renderedView === mode ? label + ' 보기에서 숨김 설정을 적용한 모습입니다.'
                    : '이 페이지에서는 현재 배치에 ' + label + ' 보기의 숨김 설정만 적용합니다.';
            }
        }

        function paint() {
            frame = 0;
            if (showingPreview && !testOnly) {
                marks.replaceChildren();
                return;
            }
            const boxes = document.createDocumentFragment();
            const numberedColumns = new Map();
            const excluding = key === 'excludeSelector' && !testOnly;
            const marker = excluding ? 'highlight excluded' : key === 'hiddenSelector' && !testOnly
                ? 'highlight conceal' : picking ? 'highlight hover' : 'highlight';
            for (const node of highlighted) {
                if (!node?.isConnected) continue;
                const { top, left, width, height, bottom, right } = node.getBoundingClientRect();
                if (!width || !height || bottom < 0 || top > window.innerHeight || right < 0 || left > window.innerWidth) continue;
                const box = make('div', undefined, marker);
                if (key === 'hiddenSelector' && node.matches('td, th') && selectorNumbers.has(node)) {
                    const table = node.closest('table');
                    if (!numberedColumns.has(table)) numberedColumns.set(table, new Set());
                    const seen = numberedColumns.get(table);
                    if (!seen.has(node.cellIndex) && top >= 24) {
                        box.classList.add('column');
                        box.dataset.number = selectorNumbers.get(node).join(', ');
                        seen.add(node.cellIndex);
                    }
                } else if (selectorNumbers.has(node)) {
                    box.dataset.number = selectorNumbers.get(node).join(', ');
                    if (!excluding && left < 30) box.classList.add('near-edge');
                }
                Object.assign(box.style, { top: top + 'px', left: left + 'px', width: width + 'px', height: height + 'px' });
                boxes.append(box);
            }
            marks.replaceChildren(boxes);
        }

        function redraw() {
            if (!frame) frame = requestAnimationFrame(paint);
        }

        function begin(name, mode = 'add') {
            const previousKey = key;
            key = name;
            previewVisibility();
            picking = true;
            titleMode = mode;
            highlighted = [];
            selectorNumbers.clear();
            paint();
            const count = multiple[key] && mode === 'add' ? SiteRules.splitSelectors(draft[key]).length : 0;
            const [label, hint] = fields[key];
            const hiding = key === 'hiddenSelector';
            header.querySelector('strong').textContent = hiding ? '숨길 요소 선택' : label + (count ? ' 추가' : ' 선택');
            status.textContent = hint;
            if (mode === 'sample') status.textContent = '같은 목록에서 다른 글의 제목을 클릭하세요. 방금 추가한 항목만 보정합니다.';
            if (mode === 'retry') status.textContent = '방금 선택한 항목을 바꿀 제목을 클릭하세요. 다른 항목은 유지됩니다.';
            error.textContent = '';
            body.replaceChildren(make('small', '마우스를 올려 범위를 확인하세요. Esc를 누르면 취소합니다.'));
            if (count) {
                if (!hasPreview || previousKey !== key) {
                    const tools = make('div', undefined, 'tools');
                    const manage = hiding ? '숨긴 요소 관리' : '기존 ' + label + ' 관리';
                    tools.append(button(manage + ' (' + count + ')', hiding ? 'manage-hidden' : 'manage-' + multiple[key] + 's', review));
                    body.append(tools);
                }
                status.textContent = hiding ? '숨긴 요소를 잠시 표시합니다. 추가로 숨길 요소를 클릭하세요.'
                    : '기존 ' + label + ' ' + count + '개는 유지됩니다. 추가할 ' + (key === 'selector' ? '제목을' : '영역을') + ' 클릭하세요.';
            }
            footer.replaceChildren(button('취소', 'cancel', close));
            if (hasPreview) footer.append(button('미리보기로 돌아가기', 'back', () => {
                key = previousKey;
                review();
            }));
        }

        function setTitles(next, parts) {
            next.selector = SiteRules.joinSelectors(parts);
            // 이번 편집에서 자동으로 찾은 선택자만 다시 계산한다. 직접 지정한 값은 유지한다.
            for (const name of ['hideSelector', 'linkSelector', 'thumbSelector']) {
                if (locked.has(name)) continue;
                const values = parts.flatMap(css => SiteRules.splitSelectors(inferred.get(css)?.[name]));
                if (name === 'hideSelector' && values.length && parts.some(css => !inferred.get(css)?.hideSelector)) {
                    values.push(...SiteRules.splitSelectors(SiteTargets.defaultRows));
                }
                next[name] = SiteRules.joinSelectors(values);
            }
        }

        function chooseTitle(next, node) {
            const replacing = titleMode === 'add' ? '' : currentTitle;
            const parts = SiteRules.splitSelectors(draft.selector).filter(css => css !== replacing);
            const existing = SiteRules.joinSelectors(parts);
            const samples = titleMode === 'sample' ? [...inferred.get(replacing).samples, node] : [node];
            if (new Set(samples).size !== samples.length) throw new Error('이미 선택한 제목입니다. 다른 글을 선택해 주세요.');
            if (existing && (node.closest(existing) || node.querySelector(existing))) {
                if (replacing) throw new Error('이미 등록한 목록 제목입니다. 다른 제목을 선택해 주세요.');
                return false;
            }
            const result = infer(samples);
            if (replacing) inferred.delete(replacing);
            currentTitle = result.selector;
            inferred.set(currentTitle, { ...result, samples });
            setTitles(next, [...parts, currentTitle]);
            return true;
        }

        function choose(raw) {
            const node = pickTarget(raw, key);
            if (!node) {
                error.textContent = fields[key][0] + '에 해당하는 요소를 선택해 주세요.';
                return;
            }
            try {
                const next = { ...draft };
                if (key === 'selector') {
                    if (!chooseTitle(next, node)) {
                        review();
                        status.textContent = '이미 등록한 목록 제목이라 중복 추가하지 않았습니다.';
                        return;
                    }
                } else {
                    const row = key !== 'hideSelector' && draft.hideSelector && node.closest(draft.hideSelector);
                    const marker = key === 'excludeSelector' && excludedRows.find(css => node.matches(css));
                    if (key === 'detailSelector') next[key] = detailSelector(node);
                    else if (key === 'hiddenSelector') next[key] = hiddenSelector(node, draft.hideSelector);
                    else if (key === 'excludeSelector' && SiteTargets.paginationArea(node) === node) {
                        next[key] = scoped(node, true, [node], SiteTargets.paginationHint(node));
                    } else if (marker && (!row || node === row)) {
                        next[key] = row ? ':is(' + draft.hideSelector + ')' + marker : scoped(node, false, [node], marker);
                    } else if (key === 'excludeSelector' && node === row) {
                        const all = [...document.querySelectorAll(draft.hideSelector)];
                        const name = [...node.classList].find(value => stable(value) && all.some(item => !item.classList.contains(value)));
                        if (!name) throw new Error('모든 게시물이 제외됩니다. 제외할 글에만 있는 표시를 골라 주세요.');
                        next[key] = ':is(' + draft.hideSelector + ').' + CSS.escape(name);
                    } else if (row) next[key] = relative([node], { selected: [row], css: ':is(' + draft.hideSelector + ')' });
                    else next[key] = scoped(node, key === 'excludeSelector' && !node.closest(rowTags));
                    if (!next[key]) throw new Error('이 요소를 구분하기 어렵습니다. 더 구체적인 영역을 선택해 주세요.');
                    if (key === 'excludeSelector' || key === 'hiddenSelector') {
                        const existing = SiteRules.splitSelectors(draft[key]);
                        if (existing.includes(next[key]) || (draft[key] && node.closest(draft[key]))) {
                            throw new Error(key === 'hiddenSelector' ? '이미 숨긴 요소입니다. 다른 요소를 선택해 주세요.'
                                : '이미 제외된 영역입니다. 다른 영역을 선택해 주세요.');
                        }
                        if (key === 'hiddenSelector' && !SiteTargets.hiddenElements(next[key]).includes(node)) {
                            throw new Error('이 요소만 구분할 수 없습니다. 더 구체적인 항목을 선택해 주세요.');
                        }
                        next[key] = SiteRules.joinSelectors([...existing, next[key]]);
                    }
                    if (key === 'excludeSelector') {
                        const { titles } = SiteTargets.collect({ ...draft, excludeSelector: '' });
                        if (titles.length && titles.every(title => title.closest(next[key]))) {
                            throw new Error('모든 목록 제목이 제외됩니다. 더 좁은 영역을 선택해 주세요.');
                        }
                    }
                    locked.add(key);
                }
                draft = SiteRules.validate(next);
                review();
            } catch (e) {
                error.textContent = e.message;
            }
        }

        function visibilityControls(css, label) {
            const group = make('div', undefined, 'visibility-views');
            group.setAttribute('role', 'group');
            group.setAttribute('aria-label', label + ' 숨길 보기');
            group.append(make('small', '숨길 보기'));
            const selected = SiteRules.hiddenModesFor(draft, css);
            for (const [view, text] of Object.entries(SiteRules.viewLabels)) {
                const item = make('label');
                const input = make('input');
                input.type = 'checkbox';
                input.dataset.view = view;
                input.checked = selected.includes(view);
                item.append(input, text);
                group.append(item);
            }
            group.addEventListener('change', () => {
                const views = [...group.querySelectorAll('input:checked')].map(input => input.dataset.view);
                SiteRules.setHiddenModes(draft, css, views);
                if (showingPreview) previewVisibility(true);
            });
            return group;
        }

        function previewViewControls() {
            const group = make('div', undefined, 'preview-views');
            group.setAttribute('role', 'group');
            group.setAttribute('aria-label', '숨김 미리보기 방식');
            group.append(make('small', '미리보기'));
            for (const [mode, label] of Object.entries(SiteRules.viewLabels)) {
                const item = button(label, 'preview-' + mode, () => {
                    selectedView = mode;
                    for (const other of group.querySelectorAll('button')) other.setAttribute('aria-pressed', String(other === item));
                    previewVisibility(true);
                    paint();
                });
                item.setAttribute('aria-pressed', String(selectedView === mode));
                group.append(item);
            }
            return group;
        }

        function selectorList(parts, titles) {
            const kind = multiple[key];
            const label = fields[key][0];
            const list = make('div', undefined, 'selector-list ' + (kind === 'hidden' ? 'conceal' : kind + 's'));
            const targets = new Set();
            parts.forEach((css, index) => {
                const nodes = key === 'selector' ? titles.filter(node => node.matches(css))
                    : key === 'hiddenSelector' ? SiteTargets.hiddenElements(css).filter(node => !node.matches('col'))
                    : [...document.querySelectorAll(css)].filter(node => !node.closest(ownUI));
                const headers = kind === 'hidden' ? nodes.filter(node => node.matches('thead th')) : [];
                const columnName = headers.length === 1 ? headers[0].textContent.trim() : '';
                for (const node of nodes) {
                    targets.add(node);
                    if (parts.length > 1) {
                        if (!selectorNumbers.has(node)) selectorNumbers.set(node, []);
                        selectorNumbers.get(node).push(index + 1);
                    }
                }
                const item = make('div', undefined, 'selector-row');
                const target = button('', 'show-' + kind, () => {
                    if (kind === 'hidden') body.querySelector('[data-action="preview-hidden"][aria-pressed="true"]')?.click();
                    const first = nodes.find(node => node.getClientRects().length);
                    first?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
                    redraw();
                });
                target.className = 'selector-target';
                target.disabled = nodes.length === 0;
                target.title = css;
                target.setAttribute('aria-label', (index + 1) + '번 ' + label + ' 위치 보기 · ' + (columnName || css) + ' · ' + nodes.length + '곳');
                const description = columnName ? make('span', columnName + ' 열', 'column-name') : make('code', css);
                target.append(make('span', index + 1, 'selector-number'), description, make('small', nodes.length + '곳'));
                const remove = button('삭제', 'remove-' + kind, () => {
                    const kept = parts.filter((_, i) => i !== index);
                    if (key === 'selector') {
                        inferred.delete(css);
                        if (currentTitle === css) currentTitle = '';
                        setTitles(draft, kept);
                    } else draft[key] = SiteRules.joinSelectors(kept);
                    review();
                    const remaining = body.querySelectorAll('[data-action="remove-' + kind + '"]');
                    (remaining[index] || remaining[index - 1] || body.querySelector('[data-action="add-' + kind + '"]'))?.focus();
                });
                remove.setAttribute('aria-label', (index + 1) + '번 ' + label + ' 삭제 · ' + (columnName || css));
                item.append(target, remove);
                if (kind === 'hidden') item.append(visibilityControls(css, columnName || css));
                list.append(item);
            });
            if (key !== 'selector') highlighted = [...targets];
            if (kind === 'hidden') highlighted.sort((a, b) => Number(b.matches('thead th')) - Number(a.matches('thead th')));
            return list;
        }

        function review() {
            picking = false;
            hasPreview = true;
            selectorNumbers.clear();
            const excluding = key === 'excludeSelector' && !testOnly;
            const kind = !testOnly && multiple[key];
            const hiding = kind === 'hidden';
            previewVisibility();
            header.querySelector('strong').textContent = kind ? fields[key][0] + ' 미리보기' : '규칙 미리보기';
            error.textContent = '';
            body.replaceChildren();
            footer.replaceChildren(button(testOnly ? '닫기' : '취소', 'cancel', close));
            let valid = false;
            try {
                draft = SiteRules.validate(draft);
                const { titles, details, rows, thumbs, matched, upgrades, examples } = preview(draft);
                const parts = kind ? SiteRules.splitSelectors(draft[key]) : [];
                const entries = kind ? selectorList(parts, titles) : null;
                if (hiding) {
                    if (!parts.length) status.textContent = '숨길 요소가 없습니다. 저장하면 이전에 숨긴 요소가 다시 표시됩니다.';
                    else if (!highlighted.length) status.textContent = '이 페이지에 숨길 요소가 없습니다.';
                    else status.textContent = '요소마다 숨길 보기를 체크하세요. 모두 해제하면 모든 보기에서 표시됩니다.';
                } else if (excluding) {
                    if (!parts.length) status.textContent = '직접 지정한 제외 영역이 없습니다.';
                    else if (!highlighted.length) status.textContent = '등록한 제외 영역이 이 페이지에 없습니다.';
                    else status.textContent = '빨간 점선으로 표시한 ' + highlighted.length + '곳을 제외합니다. 항목을 누르면 해당 위치로 이동합니다.';
                } else if (kind === 'title') {
                    highlighted = titles;
                    if (!parts.length) status.textContent = '목록 제목을 모두 삭제했습니다. 저장하면 페이지 링크에서 제목을 자동으로 찾습니다.';
                    else if (!titles.length) status.textContent = '이 페이지에서 등록한 목록 제목을 찾지 못했습니다.';
                    else status.textContent = '파란 테두리가 목록 제목입니다. 항목을 누르면 해당 위치로 이동합니다.';
                } else {
                    highlighted = [...new Set([...titles, ...details])];
                    if (!testOnly && key !== 'selector' && key !== 'detailSelector' && draft[key]) {
                        highlighted = [...new Set([...highlighted, ...document.querySelectorAll(draft[key])])];
                    }
                    if (!showingPreview) status.textContent = titles.length || details.length
                        ? '파란 테두리로 표시한 범위와 제목을 확인하세요.'
                        : '이 페이지에서 제목을 찾지 못했습니다.';
                }
                const stats = make('div', undefined, 'stats');
                for (const [label, count] of [[excluding ? '남은 제목' : '제목', titles.length + details.length], ['소장 매칭', matched], ['업그레이드', upgrades]]) {
                    const item = make('span');
                    item.append(make('b', count), label);
                    stats.append(item);
                }
                body.append(stats, make('small', '게시물 ' + rows.length + '개 · 썸네일 ' + thumbs.length + '개 · 상세 제목 ' + details.length + '개'));
                if (kind === 'title' && draft.selector && draft.hideSelector) {
                    const outside = titles.filter(node => !node.closest(draft.hideSelector)).length;
                    if (outside) body.append(make('small', '게시물 영역 밖의 제목이 ' + outside + '개 있습니다. 갤러리와 타일에 표시하려면 ‘게시물’ 설정을 확인하세요.'));
                }
                if (entries?.childElementCount) body.append(entries);
                if (!excluding && !hiding) {
                    const list = make('div', undefined, 'examples');
                    for (const title of examples.slice(0, 3)) {
                        const item = make('div', title);
                        item.title = title;
                        list.append(item);
                    }
                    body.append(list);
                }
                valid = true;
            } catch (e) {
                highlighted = [];
                status.textContent = '규칙을 확인할 수 없습니다.';
                error.textContent = e.message;
            }
            paint();
            if (testOnly) {
                if (draft.hiddenSelector) body.append(previewViewControls());
                footer.prepend(button('다시 확인', 'refresh', review));
                return;
            }

            const tools = make('div', undefined, 'tools');
            if (hiding) {
                tools.append(button('숨길 요소 추가', 'add-hidden', () => begin(key)));
                if (draft.hiddenSelector) {
                    const explanation = status.textContent;
                    const views = previewViewControls();
                    views.hidden = true;
                    body.append(views);
                    const toggle = button('숨긴 모습 보기', 'preview-hidden', () => {
                        const apply = toggle.getAttribute('aria-pressed') !== 'true';
                        toggle.setAttribute('aria-pressed', String(apply));
                        toggle.textContent = apply ? '위치 다시 보기' : '숨긴 모습 보기';
                        views.hidden = !apply;
                        if (!apply) status.textContent = explanation;
                        previewVisibility(apply);
                        paint();
                    });
                    toggle.setAttribute('aria-pressed', 'false');
                    tools.append(toggle);
                }
            } else if (kind) {
                tools.append(button(fields[key][0] + ' 추가', 'add-' + kind, () => begin(key)));
            }
            if (kind === 'title' && currentTitle) {
                tools.append(button('다시 선택', 'retry', () => begin('selector', 'retry')));
                if (inferred.get(currentTitle).samples.length === 1) {
                    tools.append(button('예시로 보정', 'sample', () => begin('selector', 'sample')));
                }
            } else if (!kind) {
                tools.append(button('다시 선택', 'retry', () => begin(key)));
            }
            tools.append(button('다시 확인', 'refresh', review));
            body.append(tools);
            const choices = make('div', undefined, builtin ? 'fields builtin' : 'fields');
            for (const [name, [label]] of Object.entries(fields)) {
                if (builtin && !builtinFields.includes(name)) continue;
                const item = button(label, 'pick', () => begin(name));
                item.dataset.field = name;
                item.setAttribute('aria-pressed', String(name === key));
                item.title = draft[name] || '직접 선택';
                choices.append(item);
            }
            body.append(choices);
            const selectors = make('details');
            selectors.append(make('summary', '선택한 요소 보기'));
            for (const [name, [label]] of Object.entries(fields)) {
                if (draft[name] && (!builtin || builtinFields.includes(name))) selectors.append(make('code', label + ' · ' + draft[name]));
            }
            body.append(selectors);
            const commit = button('저장', 'save', async () => {
                if (pending) return;
                pending = true;
                const buttons = [...panel.querySelectorAll('button:enabled, input:enabled')];
                buttons.forEach(control => { control.disabled = true; });
                try {
                    await save({ ...draft });
                    close();
                } catch (e) {
                    error.textContent = e.message || '규칙을 저장하지 못했습니다.';
                    buttons.forEach(control => { control.disabled = false; });
                    pending = false;
                }
            });
            commit.className = 'primary';
            commit.disabled = !valid;
            footer.append(commit);
        }

        function intercept(event) {
            if (event.target === host) return;
            if (event.type === 'pointermove') {
                if (!picking) return;
                const node = pickTarget(event.target, key);
                if (node === highlighted[0]) return;
                highlighted = node ? [node] : [];
                redraw();
                return;
            }
            event.preventDefault();
            event.stopImmediatePropagation();
            if (picking && event.type === 'click') choose(event.target);
        }

        const options = { capture: true, signal: controller.signal };
        for (const type of ['pointermove', 'pointerdown', 'mousedown', 'click', 'auxclick']) {
            window.addEventListener(type, intercept, options);
        }
        window.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || pending) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            close();
        }, options);
        window.addEventListener('scroll', redraw, options);
        window.addEventListener('resize', redraw, options);
        window.addEventListener('pagehide', close, options);
        if (testOnly) review();
        else {
            begin(key);
            if (element) choose(element);
        }
        footer.querySelector('button')?.focus({ preventScroll: true });
        return close;
    }

    return { open, detailSelector, close: () => current?.() };
})();
