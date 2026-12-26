const BoardGallery = (() => {
    function removeVQuery(query) {
        if (!query) return '';
        const filtered = query
            .split('&')
            .filter((param) => {
                const eqIndex = param.indexOf('=');
                const key = (eqIndex === -1 ? param : param.slice(0, eqIndex)).trim().toLowerCase();
                return key !== 'v';
            })
            .join('&');
        return filtered ? `?${filtered}` : '';
    }

    function normalizeBoardImageUrl(source) {
        const hashStart = source.indexOf('#');
        const hashPart = hashStart === -1 ? '' : source.slice(hashStart);
        const sourceWithoutHash = hashStart === -1 ? source : source.slice(0, hashStart);
        const queryStart = sourceWithoutHash.indexOf('?');
        const basePart = queryStart === -1 ? sourceWithoutHash : sourceWithoutHash.slice(0, queryStart);
        const queryPart = queryStart === -1 ? '' : sourceWithoutHash.slice(queryStart + 1);

        const sourceName = basePart.slice(basePart.lastIndexOf('/') + 1);
        const lowerSourceName = sourceName.toLowerCase();
        const isGifOrPng = lowerSourceName.endsWith('.gif') || lowerSourceName.endsWith('.png');
        const cleanQuery = removeVQuery(queryPart);
        const lastSlash = basePart.lastIndexOf('/');
        const sourcePath = lastSlash === -1 ? '' : basePart.slice(0, lastSlash + 1);
        let imageBase = sourceName;

        if (isGifOrPng) {
            imageBase = imageBase.replace(/^thumb2-/, '')
                .replace(/_65x50(?=\.[^./?#]+$)/i, '')
                .replace(/_480p(?=\.[^./?#]+$)/i, '');
        } else {
            imageBase = imageBase.replace(/_65x50(?=(?:\.[^./?#]+|$))/i, '_480p');
        }

        return `${sourcePath}${imageBase}` + cleanQuery + hashPart;
    }

    const rows = {
        tcafe: '#fboardlist tbody > tr:has(.list-subject), #fboardlist .list-item:has(.list-subject)',
        wiki: '.cw-board-item:has(> .cw-board-item__title)',
        gnuboard: '.tbl_head01 tbody > tr:has(.bo_tit), #gall_ul > li:has(.bo_tit)'
    };
    const thumbnails = [
        '.bm-gallery-frame img',
        '.board-thumbnail img', 'img.board-thumbnail', '.list-subject > div > a > img',
        '.list-subject > a > img', '.td_img img', '.bo_tit > a > img', '#gall_ul .gall_img img',
        '.cw-board-item__thumbnail img', 'img.cw-board-item__thumbnail'
    ].join(', ');

    function getBoardKey(site, href) {
        const url = new URL(href);
        const table = url.searchParams.get('bo_table');
        let path = url.pathname.replace(/\/+$/, '');
        if (site.gallery === 'custom') {
            return `boardView:custom:${url.hostname}:${site.pattern || table || path}`;
        }
        if (site.gallery === 'wiki') {
            // 게시글 번호와 페이지가 바뀌어도 같은 게시판의 보기 설정을 사용한다.
            try {
                path = decodeURI(path).split('/글/')[0].replace(/\/(?:page\/)?\d+$/i, '');
            } catch (error) {}
        }
        return `boardView:${site.url}:${table ? table.toLowerCase() : path}`;
    }

    function findCover(row) {
        for (const image of row.querySelectorAll(thumbnails)) {
            const source = image.getAttribute('data-original') || image.getAttribute('src') || '';
            if (image.closest('.bm-quick-actions, .book-badge, .cw-post-media, .icon')
                || /icon|\.svg(?:[?#]|$)/i.test(source)) continue;
            return image;
        }
        return null;
    }

    function updateFrame(frame, image) {
        const empty = !image || (image.complete && !image.naturalWidth);
        frame.classList.toggle('is-empty', empty);
        if (empty) {
            frame.setAttribute('role', 'img');
            frame.setAttribute('aria-label', '이미지 없음');
        } else {
            frame.removeAttribute('role');
            frame.removeAttribute('aria-label');
        }

        // 앞쪽 이미지는 자르지 않고 비율이 다른 표지의 여백만 같은 이미지로 채운다.
        const hasBackdrop = !empty && image.naturalWidth * 3 !== image.naturalHeight * 2;
        frame.classList.toggle('has-backdrop', hasBackdrop);
        if (hasBackdrop) {
            const source = image.currentSrc || image.src;
            frame.style.setProperty('--bm-cover-backdrop', `url(${JSON.stringify(source)})`);
        } else {
            frame.style.removeProperty('--bm-cover-backdrop');
        }
    }

    function createCovers() {
        const covers = new Map();
        let observer = null;

        function restore(image) {
            const state = covers.get(image);
            if (!state?.result) return;
            if (image.getAttribute('src') === state.result) {
                if (state.original === null) image.removeAttribute('src');
                else image.setAttribute('src', state.original);
            }
            state.result = null;
        }

        function onImageChange(event) {
            const image = event.currentTarget;
            if (event.type === 'error') restore(image);
            updateFrame(covers.get(image).frame, image);
        }

        function upgrade(image) {
            observer?.unobserve(image);
            const state = covers.get(image);
            if (!state || !image.isConnected) return;
            const original = image.getAttribute('src');
            const source = image.getAttribute('data-original') || original;
            if (!source || !URL.canParse(source, window.location.href)) return;
            if (!['http:', 'https:'].includes(new URL(source, window.location.href).protocol)) return;
            const result = normalizeBoardImageUrl(source);
            if (result === original) return;
            state.original = original;
            state.result = result;
            image.setAttribute('src', result);
        }

        function mount(target, image, highResolution) {
            const frame = document.createElement('span');
            frame.className = 'bm-gallery-frame';
            covers.set(target, { frame, image });
            updateFrame(frame, image);
            if (!image) {
                target.prepend(frame);
                return;
            }

            const media = image.closest('picture') || image;
            media.before(frame);
            frame.append(media);
            image.classList.add('bm-gallery-cover');
            image.addEventListener('load', onImageChange);
            image.addEventListener('error', onImageChange);
            if (!highResolution) return;
            if (!window.IntersectionObserver) {
                upgrade(image);
                return;
            }
            if (!observer) {
                observer = new IntersectionObserver(entries => {
                    for (const entry of entries) {
                        if (entry.isIntersecting) upgrade(entry.target);
                    }
                }, { rootMargin: '220px' });
            }
            observer.observe(image);
        }

        function unmount(target) {
            const { frame, image } = covers.get(target);
            if (image) {
                observer?.unobserve(image);
                image.removeEventListener('load', onImageChange);
                image.removeEventListener('error', onImageChange);
                restore(image);
                image.classList.remove('bm-gallery-cover');
            }
            frame.replaceWith(...frame.childNodes);
            covers.delete(target);
        }

        function sync(posts, highResolution) {
            const active = new Set();
            for (const row of posts) {
                if (row.matches('.bo_notice, .list-notice, .is-notice, tr:has(> td[colspan])')) continue;
                const image = findCover(row);
                const target = image || (row.matches('tr')
                    ? row.querySelector(':scope > td:is(.list-subject, .td_subject, :has(.list-subject, .bo_tit))')
                    : row);
                if (!target) continue;
                active.add(target);
                const current = covers.get(target);
                if (current && (image ? current.frame.contains(image) : current.frame.parentElement === target)) continue;
                if (current) unmount(target);
                mount(target, image, highResolution);
            }
            for (const target of covers.keys()) {
                if (!active.has(target)) unmount(target);
            }
            if (!covers.size && observer) {
                observer.disconnect();
                observer = null;
            }
        }

        return { sync };
    }

    // 사용자 사이트의 원래 이미지와 링크를 옮기면 등록한 자식 선택자가 깨질 수 있다.
    function createCustomCovers() {
        const covers = new Map();
        function unmount(row) {
            const { frame, thumb, title } = covers.get(row);
            frame.remove();
            row.removeAttribute('data-bm-post');
            thumb?.removeAttribute('data-bm-source');
            title.removeAttribute('data-bm-post-title');
            covers.delete(row);
        }

        function sync(posts, items) {
            const active = new Set(posts);
            for (const row of covers.keys()) {
                if (!active.has(row)) unmount(row);
            }
            for (const row of posts) {
                const { title, thumb, link } = items.get(row);
                const src = thumb?.dataset.original || thumb?.dataset.src || thumb?.currentSrc || thumb?.src || '';
                const href = link && /^https?:$/.test(link.protocol) && !row.closest('a') ? link.href : '';
                const current = covers.get(row);
                if (current && current.frame.parentElement === row && current.src === src
                    && current.href === href && current.thumb === thumb && current.title === title) continue;
                if (current) unmount(row);
                const frame = document.createElement(href ? 'a' : 'span');
                frame.className = 'bm-gallery-frame';
                if (href) {
                    frame.href = href;
                    frame.setAttribute('aria-label', '게시물 열기');
                    if (link.target === '_blank') {
                        frame.target = '_blank';
                        frame.rel = 'noopener';
                    }
                }
                row.setAttribute('data-bm-post', '');
                title.setAttribute('data-bm-post-title', '');
                thumb?.setAttribute('data-bm-source', '');
                updateFrame(frame, null);
                if (src && URL.canParse(src, document.baseURI)
                    && /^(https?:|data:|blob:)$/.test(new URL(src, document.baseURI).protocol)) {
                    const image = document.createElement('img');
                    image.className = 'bm-gallery-cover';
                    image.alt = '';
                    image.loading = 'lazy';
                    image.addEventListener('load', () => updateFrame(frame, image));
                    image.addEventListener('error', () => updateFrame(frame, null));
                    image.src = src;
                    frame.append(image);
                }
                row.append(frame);
                covers.set(row, { frame, src, href, title, thumb });
            }
        }
        return { sync };
    }

    function create({ site, read, write, onSaveError, onViewChange }) {
        const custom = site.gallery === 'custom';
        const covers = custom ? createCustomCovers() : createCovers();
        let roots = new Set();
        let posts = [];
        let items = null;
        let control = null;
        let key = null;
        let revision = 0;
        let preference = null;
        let defaultMode = 'list';
        let columns = {};
        let editingView = null;

        function setLayout(root, mode) {
            if (mode === 'list') {
                delete root.dataset.bmGallery;
            } else if (root.dataset.bmGallery !== site.gallery) {
                root.dataset.bmGallery = site.gallery;
            }
            root.toggleAttribute('data-bm-tile', mode === 'tile');
            const count = columns[mode];
            if (BookMatchUI.boardColumnCounts.includes(count)) {
                root.style.setProperty('--bm-board-columns', count);
            } else {
                root.style.removeProperty('--bm-board-columns');
            }
        }

        function currentView() {
            if (!roots.size) return 'list';
            return editingView || (['list', 'gallery', 'tile'].includes(preference) ? preference : defaultMode);
        }

        function render() {
            const mode = currentView();
            for (const root of roots) {
                setLayout(root, mode);
            }
            covers.sync(mode === 'list' ? [] : posts, custom ? items : site.gallery === 'tcafe');
            onViewChange?.(mode);
            const dock = document.getElementById('bm-quick-dock');
            if (!dock || !roots.size) {
                control?.remove();
                control = null;
                return;
            }
            if (!control) control = BookMatchUI.createBoardViewControl(select);
            BookMatchUI.setBoardView(control, mode);
            if (control.parentElement !== dock) dock.prepend(control);
        }

        function load() {
            const request = ++revision;
            read({ [key]: null }, values => {
                if (revision !== request) return;
                preference = values[key];
                render();
            });
        }

        function select(mode) {
            const request = ++revision;
            preference = mode;
            render();
            const onSaved = success => {
                if (success || revision !== request) return;
                onSaveError();
                load();
            };
            if (!write({ [key]: mode }, onSaved)) onSaved(false);
        }

        function onStorageChanged(changes, area) {
            if (area !== 'local' || !key || !changes[key]) return;
            revision++;
            preference = changes[key].newValue;
            render();
        }

        function updateRows(candidates) {
            const nextRoots = new Set();
            posts = [];
            for (const row of candidates) {
                const parent = row.parentElement;
                if (!parent || parent === document.body || parent === document.documentElement) continue;
                nextRoots.add(parent);
                posts.push(row);
            }
            for (const root of roots) {
                if (!nextRoots.has(root)) setLayout(root, 'list');
            }
            roots = nextRoots;
            const nextKey = roots.size ? getBoardKey(site, window.location.href) : null;
            if (key !== nextKey) {
                revision++;
                key = nextKey;
                preference = null;
                if (key) load();
            }
            render();
        }

        function refresh(galleryByDefault, settings, customItems) {
            items = customItems;
            columns = { gallery: settings.galleryColumns, tile: settings.tileColumns };
            defaultMode = galleryByDefault ? 'gallery' : 'list';
            updateRows(custom ? items.keys() : document.querySelectorAll(rows[site.gallery]));
        }

        function clear() {
            items = null;
            updateRows([]);
        }

        function setEditing(value, view = 'list') {
            const next = value ? view : null;
            if (editingView === next) return;
            editingView = next;
            render();
        }

        return { refresh, clear, onStorageChanged, setEditing, currentView };
    }

    return { create };
})();
