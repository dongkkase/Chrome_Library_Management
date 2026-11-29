// [사이트 분리 로직] 사이트별로 허용할 다운로드 모듈을 제한합니다.
const BM_STORAGE_DEFAULTS = { allowedSites: [], missingVolsMap: {}, titleCorrections: {}, editionKeywords: getDefaultEditionKeywords(), filterWords: [], bookStoreChange: null, showDownloadUI: true, hideUselessComments: true, connectEverything: false, showListQuickBtn: false, showListQuickBtnHover: false, quickButtonVisibility: {}, quickButtonsCompact: false, quickButtonsMini: false, useCustomTheme: false, supportSingleChar: false, hideExclude: false, hideComplete: false, hideIncomplete: false, hideTranslate: false, hideNew: false, hideQuickMenu: false, quickHidePanelCollapsed: false, matchingEnabled: true };

function isExtensionContextValid() {
    try {
        return typeof chrome !== "undefined" && !!chrome.runtime && !!chrome.runtime.id;
    } catch (e) {
        return false;
    }
}

function ignoreLastError() {
    try {
        void chrome.runtime.lastError;
    } catch (e) {}
}

function sendRuntimeMessage(message) {
    if (!isExtensionContextValid()) return;
    try {
        chrome.runtime.sendMessage(message, ignoreLastError);
    } catch (e) {}
}

function safeStorageGet(defaults, callback) {
    if (!isExtensionContextValid()) return false;
    try {
        chrome.storage.local.get(defaults, (data) => {
            if (!isExtensionContextValid()) return;
            callback(data);
        });
        return true;
    } catch (e) {
        return false;
    }
}

function safeStorageGetWhenCustomFiltersReady(defaults, callback) {
    return customFiltersReady.then(() => safeStorageGet(defaults, callback));
}

function safeStorageSet(values, callback) {
    if (!isExtensionContextValid()) return false;
    try {
        chrome.storage.local.set(values, () => {
            let succeeded = true;
            try {
                succeeded = !chrome.runtime.lastError;
            } catch (e) {
                succeeded = false;
            }
            if (callback && isExtensionContextValid()) callback(succeeded);
        });
        return true;
    } catch (e) {
        return false;
    }
}

function requestRuntimeResponse(message, callback) {
    if (!isExtensionContextValid()) {
        callback(null);
        return false;
    }

    try {
        chrome.runtime.sendMessage(message, (response) => {
            let hasError = false;
            try {
                hasError = !!chrome.runtime.lastError;
            } catch (e) {
                hasError = true;
            }
            callback(hasError ? null : response);
        });
        return true;
    } catch (e) {
        callback(null);
        return false;
    }
}

let quickUIStylesRequested = false;

function ensureQuickUIStyles() {
    if (quickUIStylesRequested) return;
    quickUIStylesRequested = true;
    requestRuntimeResponse({ action: 'ENSURE_QUICK_UI_STYLES' }, response => {
        if (!response?.ok) quickUIStylesRequested = false;
    });
}

function loadBookListWithLegacyFallback(callback, allowLegacy = false) {
    requestRuntimeResponse({ action: 'GET_BOOK_LIST' }, (response) => {
        if (response && response.ok === true && Array.isArray(response.bookList)) {
            callback(response.bookList, false, normalizeBookStoreRevision(response.revision));
            return;
        }

        if (!allowLegacy) {
            callback(null, false, null);
            return;
        }

        if (!safeStorageGet({ bookList: [] }, (legacyData) => {
            const legacyList = legacyData && Array.isArray(legacyData.bookList) ? legacyData.bookList : [];
            callback(legacyList, true, null);
        })) {
            callback([], true, null);
        }
    });
}

function loadInitialContentData(callback) {
    const loadBooks = (markerTokenBeforeBooks) => {
        loadBookListWithLegacyFallback((bookList, usedLegacy, revision) => {
            safeStorageGetWhenCustomFiltersReady(BM_STORAGE_DEFAULTS, (settings) => {
                callback({ ...settings, bookList, bookStoreRevision: revision }, usedLegacy, markerTokenBeforeBooks);
            });
        }, true);
    };

    if (!safeStorageGet({ bookStoreChange: null }, (data) => {
        loadBooks(getBookStoreToken(data && data.bookStoreChange));
    })) {
        loadBooks(null);
    }
}

function stripEditionTagsForEverythingSearch(title) {
    const normalizedTitle = String(title || '')
        .replace(/&lt;/gi, '(')
        .replace(/&gt;/gi, ')')
        .replace(/</g, '(')
        .replace(/>/g, ')');

    return normalizedTitle
        .replace(/\(([^()]*)\)|\[([^\[\]]*)\]|（([^（）]*)）|【([^【】]*)】|<([^<>]*)>/g, (fullMatch, round, square, fullWidthRound, lenticular, angle) => {
            const innerText = round ?? square ?? fullWidthRound ?? lenticular ?? angle ?? '';
            return isEditionQualifier(innerText) ? ' ' : fullMatch;
        })
        .replace(/\s+/g, ' ')
        .trim();
}

const PRE_DEFINED_SITES = [
{ 
    url: "tcafe21.com", 
    shortcuts: { openSelector: '#clink-open-btn', downloadSelector: '.auto-dl-btn', titleSelector: '.view-wrap > h1' },
    selector: ".board-hot-posts, #fboardlist .list-subject",
    thumbSelector: "img", 
    excludeThumbSelector: ".board-thumbnail",
    hideSelector: "tr",
    allowedDLs: ["giga", "gofile", "transfer", "buzzheavier"],
    autoConfirmKeywords: ["포인트", "열람"], 
    boardFilter: /[?&]bo_table=D2002|D2003(?:&|#|$)/i,
    boardFilter2: /[?&]bo_table=(?:D1007|D1104|D1103|D1201|D1102|D1101|D1011|D2001|D1106)(?:&|#|$)/i,
    boardCss2: `
        #fboardlist table { display: block !important; width: 100%; }
        #fboardlist thead { display: none !important; }
        #fboardlist tbody { display: grid !important; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; padding: 10px 0; align-items: stretch !important; }
        #fboardlist tr { display: flex !important; flex-direction: row !important; flex-wrap: wrap !important; align-content: flex-start !important; align-items: flex-start !important; background-color: #ffffff; border: 1px solid #e0e0e0 !important; border-radius: 8px; padding: 12px; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.05); transition: transform 0.2s ease, box-shadow 0.2s ease; box-sizing: border-box !important; height: 100% !important; }

        #fboardlist tr:hover { transform: translateY(-4px); box-shadow: 0 6px 12px rgba(0, 0, 0, 0.1); }

        #fboardlist td { display: block !important; text-align: left !important; border: none !important; padding: 0 !important; font-size: 13px; box-sizing: border-box !important; }
        #fboardlist td:nth-child(1) { display: none !important; }

        #fboardlist td:nth-child(3) { order: 1; width: 100% !important; flex-basis: 100% !important; margin-bottom: 8px !important; }

        #fboardlist td:nth-child(3) > div,
        #fboardlist td:nth-child(3) > a:has(img) { float: none !important; display: block !important; width: 100% !important; max-height: none !important; height: auto !important; overflow: visible !important; }

        #fboardlist td:nth-child(3) span { display: inline !important; width: auto !important; float: none !important; margin-left: 4px !important; }
        #fboardlist td:nth-child(3) img:not([src*="icon"]){ display: block !important; width: 100% !important; height: 220px !important; min-height: 220px !important; max-height: 220px !important; object-fit: cover !important; border-radius: 6px !important; background-color: #f5f5f5 !important; margin: 0 0 10px 0 !important; padding: 0 !important; border: none !important; flex-shrink: 0 !important; }

        #fboardlist td:nth-child(3) img[src*="icon"]{ width: auto !important; height: auto !important; min-height: 0 !important; display: inline-block !important; margin: 0 2px !important; }

        #fboardlist td:nth-child(3) a.bo_tit,
        #fboardlist td:nth-child(3) a:not(:has(img)) { display: inline !important; font-weight: 600 !important; font-size: 14px !important; line-height: 1.4 !important; color: #333 !important; text-decoration: none !important; white-space: normal !important; }

        #fboardlist td:nth-child(2),
        #fboardlist td:nth-child(4),
        #fboardlist td:nth-child(5),
        #fboardlist td:nth-child(6),
        #fboardlist td:nth-child(7) { order: 2; width: auto !important; flex-basis: auto !important; margin-right: 8px !important; font-size: 12px !important; display: inline-block !important; margin-top: 0 !important; margin-bottom: 0 !important; }

        #fboardlist td:nth-child(2) { color: #007bff !important; font-weight: bold !important; }

        #fboardlist td:nth-child(4),
        #fboardlist td:nth-child(5),
        #fboardlist td:nth-child(6),
        #fboardlist td:nth-child(7) { color: #888888 !important; }

        #fboardlist td:nth-child(6)::before { content: "조회 "; }
        #fboardlist td:nth-child(7)::before { content: "추천 "; }        
    `,
    boardJS2: () => {
        observeBoardJS2Targets();
    },
    commentSelector: ".media-content",
    commentWrapperSelector: ".media",
    
    getHighResUrlAsync: async (thumb) => {
        const link = thumb.closest('a');
        if (!link || !link.href) return "";
        if (thumb.dataset.cachedHighRes) return thumb.dataset.cachedHighRes;

        try {
            const res = await fetch(link.href);
            const html = await res.text();
            // 최적화: 무거운 DOMParser 대신 정규표현식을 사용하여 추출 속도 대폭 향상
            const match = html.match(/class=["'][^"']*view-content[^"']*["'][\s\S]*?<img[^>]+src=["']([^"']+)["']/i);
            if (match && match[1]) {
                const absoluteUrl = new URL(match[1], link.href).href;
                thumb.dataset.cachedHighRes = absoluteUrl; 
                return absoluteUrl;
            }
        } catch (error) {
            console.log("고화질 썸네일 추출 실패:", error);
        }
        return "";
    },
    customCss: `
        .well { 
            border-radius: 10px !important; 
            padding: 20px !important; 
            width: 100% !important;
            max-width: 1200px !important;
            background: rgba(255, 255, 255, 0.95) !important;
            box-shadow: 0 -2px 5px rgba(0,0,0,0.15) !important;
            backdrop-filter: blur(5px) !important;
        }
        body { padding-bottom: 120px !important; }
        .bm-badge-br.list-br { display: block !important; height: 0 !important; margin-top: 8px !important; }
        .bm-quick-actions.list-actions { display: flex !important; flex-wrap: wrap !important; gap: 4px !important; margin-top: 5px !important; width: auto !important; }
        .bm-quick-actions.list-actions > button { margin: 0 !important; flex-shrink: 0 !important; font-weight: 400 !important; opacity: 0.7; }




        
    `,
    themeCss: `
        @import url('https://fonts.googleapis.com/css2?family=Jua&display=swap');
        
        #fboardlist table th:nth-child(1),#fboardlist table td:nth-child(1),
        #fboardlist table th:nth-child(4), #fboardlist table td:nth-child(4),
        #fboardlist table th:nth-child(6), #fboardlist table td:nth-child(6),
        #fboardlist table th:nth-child(7), #fboardlist table td:nth-child(7) {
            display: none !important;
        }
            
        .div-table.table > tbody > tr > td,
        #fboardlist table  td{padding:12px 8px !important;border-bottom: 1px solid #ddd;}
        table.list-pc .list-subject a,
        #fboardlist .list-subject a{font-family: "Jua", sans-serif;}
        #fboardlist .list-subject a button{font-weight:400 !important;}

        .view-content{font-family: "Jua" !important, sans-serif !important;}
        .view-img img,
        .view-content img{display:block;width:98%;max-width:calc(400px - 1.1%);float:left;margin-right:1%;border-radius:15px;box-shadow: 5px 5px 10px rgba(0, 0, 0, 0.1);border: 1px solid rgba(0, 0, 0, 0.11);}
        .view-content a{display:contents}
        .view-content:after{content:"";display:block;clear:both}

        @media screen and (max-width: 1000px) {
            .view-img img,
            .view-content img{max-width:calc(50% - 1.1%);}
        }


        @media screen and (max-width: 480px) {
           .view-img img,
            .view-content img{max-width:calc(100% - 1.1%);}
        }
    `
},
{ 
    url: "lamu.club", 
    shortcuts: { openSelector: '#clink-open-btn', downloadSelector: '.auto-dl-btn', titleSelector: '.view-wrap > h1' },
    selector: ".board-hot-posts, #fboardlist .list-subject",
    detailSelector: ".view-wrap > h1",
    thumbSelector: "img", 
    excludeThumbSelector: ".board-thumbnail",
    hideSelector: "tr",
    translationDetector: link => {
        const rowText = link.closest('tr')?.textContent || '';
        return /번역|(^|[^a-z])ai(?=$|[^a-z])/i.test(rowText);
    },
    allowedDLs: ["giga", "gofile", "transfer", "buzzheavier"],
    autoConfirmKeywords: ["포인트", "열람"], 
    boardFilter: /[?&]bo_table=D2002|D2003(?:&|#|$)/i,
    boardFilter2: /[?&]bo_table=(?:D1007|D1104|D1103|D1201|D1102|D1101|D1011|D2001|D1106)(?:&|#|$)/i,
    boardCss2: `
        #fboardlist table { display: block !important; width: 100%; }
        #fboardlist thead { display: none !important; }
        #fboardlist tbody { display: grid !important; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; padding: 10px 0; align-items: stretch !important; }
        #fboardlist tr { display: flex !important; flex-direction: row !important; flex-wrap: wrap !important; align-content: flex-start !important; align-items: flex-start !important; background-color: #ffffff; border: 1px solid #e0e0e0 !important; border-radius: 8px; padding: 12px; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.05); transition: transform 0.2s ease, box-shadow 0.2s ease; box-sizing: border-box !important; height: 100% !important; }

        #fboardlist tr:hover { transform: translateY(-4px); box-shadow: 0 6px 12px rgba(0, 0, 0, 0.1); }

        #fboardlist td { display: block !important; text-align: left !important; border: none !important; padding: 0 !important; font-size: 13px; box-sizing: border-box !important; }
        #fboardlist td:nth-child(1) { display: none !important; }

        #fboardlist td:nth-child(3) { order: 1; width: 100% !important; flex-basis: 100% !important; margin-bottom: 8px !important; }

        #fboardlist td:nth-child(3) > div,
        #fboardlist td:nth-child(3) > a:has(img) { float: none !important; display: block !important; width: 100% !important; max-height: none !important; height: auto !important; overflow: visible !important; }

        #fboardlist td:nth-child(3) span { display: inline !important; width: auto !important; float: none !important; margin-left: 4px !important; }
        #fboardlist td:nth-child(3) img:not([src*="icon"]){ display: block !important; width: 100% !important; height: 220px !important; min-height: 220px !important; max-height: 220px !important; object-fit: cover !important; border-radius: 6px !important; background-color: #f5f5f5 !important; margin: 0 0 10px 0 !important; padding: 0 !important; border: none !important; flex-shrink: 0 !important; }

        #fboardlist td:nth-child(3) img[src*="icon"]{ width: auto !important; height: auto !important; min-height: 0 !important; display: inline-block !important; margin: 0 2px !important; }

        #fboardlist td:nth-child(3) a.bo_tit,
        #fboardlist td:nth-child(3) a:not(:has(img)) { display: inline !important; font-weight: 600 !important; font-size: 14px !important; line-height: 1.4 !important; color: #333 !important; text-decoration: none !important; white-space: normal !important; }

        #fboardlist td:nth-child(2),
        #fboardlist td:nth-child(4),
        #fboardlist td:nth-child(5),
        #fboardlist td:nth-child(6),
        #fboardlist td:nth-child(7) { order: 2; width: auto !important; flex-basis: auto !important; margin-right: 8px !important; font-size: 12px !important; display: inline-block !important; margin-top: 0 !important; margin-bottom: 0 !important; }

        #fboardlist td:nth-child(2) { color: #007bff !important; font-weight: bold !important; }

        #fboardlist td:nth-child(4),
        #fboardlist td:nth-child(5),
        #fboardlist td:nth-child(6),
        #fboardlist td:nth-child(7) { color: #888888 !important; }

        #fboardlist td:nth-child(6)::before { content: "조회 "; }
        #fboardlist td:nth-child(7)::before { content: "추천 "; }        
    `,
    boardJS2: () => {
        observeBoardJS2Targets();
    },
    commentSelector: ".media-content",
    commentWrapperSelector: ".media",
    
    getHighResUrlAsync: async (thumb) => {
        const link = thumb.closest('a');
        if (!link || !link.href) return "";
        if (thumb.dataset.cachedHighRes) return thumb.dataset.cachedHighRes;

        try {
            const res = await fetch(link.href);
            const html = await res.text();
            // 최적화: 무거운 DOMParser 대신 정규표현식을 사용하여 추출 속도 대폭 향상
            const match = html.match(/class=["'][^"']*view-content[^"']*["'][\s\S]*?<img[^>]+src=["']([^"']+)["']/i);
            if (match && match[1]) {
                const absoluteUrl = new URL(match[1], link.href).href;
                thumb.dataset.cachedHighRes = absoluteUrl; 
                return absoluteUrl;
            }
        } catch (error) {
            console.log("고화질 썸네일 추출 실패:", error);
        }
        return "";
    },
    customCss: `
        .well { 
            border-radius: 10px !important; 
            padding: 20px !important; 
            width: 100% !important;
            max-width: 1200px !important;
            background: rgba(255, 255, 255, 0.95) !important;
            box-shadow: 0 -2px 5px rgba(0,0,0,0.15) !important;
            backdrop-filter: blur(5px) !important;
        }
        body { padding-bottom: 120px !important; }
        .bm-badge-br.list-br { display: block !important; height: 0 !important; margin-top: 8px !important; }
        .bm-quick-actions.list-actions { display: flex !important; flex-wrap: wrap !important; gap: 4px !important; margin-top: 5px !important; width: auto !important; }
        .bm-quick-actions.list-actions > button { margin: 0 !important; flex-shrink: 0 !important; font-weight: 400 !important; opacity: 0.7; }




        
    `,
    themeCss: `
        @import url('https://fonts.googleapis.com/css2?family=Jua&display=swap');
        
        #fboardlist table th:nth-child(1),#fboardlist table td:nth-child(1),
        #fboardlist table th:nth-child(4), #fboardlist table td:nth-child(4),
        #fboardlist table th:nth-child(6), #fboardlist table td:nth-child(6),
        #fboardlist table th:nth-child(7), #fboardlist table td:nth-child(7) {
            display: none !important;
        }
            
        .div-table.table > tbody > tr > td,
        #fboardlist table  td{padding:12px 8px !important;border-bottom: 1px solid #ddd;}
        table.list-pc .list-subject a,
        #fboardlist .list-subject a{font-family: "Jua", sans-serif;}
        #fboardlist .list-subject a button{font-weight:400 !important;}

        .view-content{font-family: "Jua" !important, sans-serif !important;}
        .view-img img,
        .view-content img{display:block;width:98%;max-width:calc(400px - 1.1%);float:left;margin-right:1%;border-radius:15px;box-shadow: 5px 5px 10px rgba(0, 0, 0, 0.1);border: 1px solid rgba(0, 0, 0, 0.11);}
        .view-content a{display:contents}
        .view-content:after{content:"";display:block;clear:both}

        @media screen and (max-width: 1000px) {
            .view-img img,
            .view-content img{max-width:calc(50% - 1.1%);}
        }


        @media screen and (max-width: 480px) {
           .view-img img,
            .view-content img{max-width:calc(100% - 1.1%);}
        }
    `
},
{ 
    url: "127.0.0.1", 
    selector: "#data_list",
    thumbSelector: "img", 
    excludeThumbSelector: ".thumbnail",
    allowedDLs: ["giga", "gofile", "transfer", "buzzheavier"],
    autoConfirmKeywords: ["포인트", "열람"], 
    
    getHighResUrlAsync: async (thumb) => {
        const link = thumb.closest('a');
        if (!link || !link.href) return "";
        if (thumb.dataset.cachedHighRes) return thumb.dataset.cachedHighRes;

        try {
            const res = await fetch(link.href);
            const html = await res.text();
            // 최적화: 무거운 DOMParser 대신 정규표현식을 사용하여 추출 속도 대폭 향상
            const match = html.match(/class=["'][^"']*view-content[^"']*["'][\s\S]*?<img[^>]+src=["']([^"']+)["']/i);
            if (match && match[1]) {
                const absoluteUrl = new URL(match[1], link.href).href;
                thumb.dataset.cachedHighRes = absoluteUrl; 
                return absoluteUrl;
            }
        } catch (error) {
            console.log("고화질 썸네일 추출 실패:", error);
        }
        return "";
    },
},
{
    url: "ridibooks.com", 
    selector: "#books_contents h1, .infinite-scroll-component div>a", 
    excludeSelectorPaths: ["/notification"],
    hideSelector: "li, .rigrid-31l7gp", 
    allowedDLs: []
},
{
    url: "chating.wiki",
    shortcuts: { openSelector: '.cw-material-purchase-action', downloadSelector: '.auto-dl-btn', titleSelector: '.cw-article-header > h1' },
    selector: "a.cw-board-item, .cw-board-item > a.cw-board-item__title, .cw-board-item > .cw-board-item__title a.cw-material-evaluation-title-link",
    detailSelector: ".cw-article-header > h1",
    hideSelector: ".cw-board-item",
    translationDetector: link => /번역/.test((link.closest('.cw-board-item') || link).getAttribute('data-attributes') || ''),
    allowedDLs: ["giga", "gofile", "transfer", "buzzheavier"],
    autoConfirmKeywords: ["자료 이용권을 받을까요?"], 
    boardFilter: new RegExp([
        '[?&]bo_table=(?:sub_manga|manga_jic|joy_new|joy_mh|joy_lv|joy_rofan|books|joy_fan|joy_ai|19novel|joy_bell|joy_fan_request)(?:&|#|$)',
        '/게시판/남성향/(?:전체|최신작|판타지|현대판타지|현판|무협-선협|무협/선협|번역|라노벨|일반서적|만화-웹툰|애니|영화|드라마|라노벨|대체역사|성인소설|일반서적)(?=/|[?#]|$)',
        '/게시판/여성향/(?:전체|최신작|로맨스-로판|BELL|만화-웹툰|BL)(?=/|[?#]|$)'
    ].join('|'), 'i'),
    commentSelector: ".cw-comment-body",
    commentWrapperSelector: ".cw-comment-list > article",
    customCss: `
        .cw-article-header .bm-quick-actions{background:none !important;border:0 !important;  padding-left: 0 !important}
        .cw-article-materials{margin-top:20px !important}
        .cw-article-material__copy h3{overflow:visible !important}
        .cw-board-item__title > .book-badge {
            display: inline-flex !important;
            width: max-content !important;
            max-width: 100% !important;
            flex: 0 0 auto !important;
            justify-self: start !important;
        }
        .cw-request-comment-popups { bottom: 80px !important; }
    `,
    siteCss: `
        .cw-request-comment-popups { bottom: 80px !important; }
    `,
    customJS: () => {
        const openActions = document.querySelectorAll('.cw-material-open-action');
        let isModified = false;
        
        openActions.forEach(actionBtn => {
            const materialContainer = actionBtn.closest('.cw-article-material');
            // 처리된 요소는 건너뛰기 (applyStyles가 여러 번 실행되어도 중복되지 않게 막아줍니다)
            if (!materialContainer || materialContainer.dataset.bmLinkProcessed === "true") return;

            const h3Element = materialContainer.querySelector('h3');
            if (!h3Element) return;

            const textValue = h3Element.textContent.trim();
            const urlRegex = /(https?:\/\/[^\s]+)/i;
            const match = textValue.match(urlRegex);

            if (match && match[1]) {
                const targetUrl = match[1];

                // h3 요소의 텍스트를 클릭 가능한 a 태그로 교체
                h3Element.innerHTML = `<a href="${targetUrl}" target="_blank" style="color: #1e90ff; text-decoration: underline; word-break: break-all;">${textValue}</a>`;
                
                // 중복 변경 방지 마커 설정
                materialContainer.dataset.bmLinkProcessed = "true";
                isModified = true;
            }
        });

        // a 태그가 새로 생성되었다면, 확실한 배열 값을 직접 주입하여 즉시 다운로드 버튼 생성
        if (isModified && typeof injectDirectDownloadButtons === 'function') {
            injectDirectDownloadButtons(["giga", "gofile", "transfer", "buzzheavier"]);
        }

    }
}, 
{ 
    url: "hellkaiv.net", 
    selector: "#gall_ul .bo_tit, .tbl_head01 .bo_tit",
    hideSelector: "li",
    autoConfirmKeywords: ["링크", "발급"], 
    allowedDLs: ["giga", "gofile", "hk", "buzzheavier"],
    customCss: `
        .bm-quick-actions.list-actions {
            display: flex !important;
            flex-wrap: wrap !important;
            gap: 4px !important;
            margin-top: 6px !important;
            width: 100% !important;
        }
        .bm-quick-actions.list-actions > button {
            margin: 0 !important;
            flex-shrink: 0 !important;
        }
        .tbl_head01 .bo_tit > .bm-quick-actions.list-actions {
            clear: both;
        }
    `,
},
{ 
    url: "amazon.co.jp", 
    selector: ".a-carousel-card, div[data-asin], .s-result-item, #gridItemRoot, .a-cardui", 
    hideSelector: ".a-carousel-card, div[data-asin], .s-result-item",
    allowedDLs: [] 
},
{ url: "example.com", selector: "#board_list", hideSelector: "li", allowedDLs: [] }
];

let globalAllowedDLs = [];
let globalTargetSelector = 'a';
let globalDetailSelector = ''; 
let globalHideSelector = '';
let isHideExclude = false;
let isHideComplete = false;
let isHideIncomplete = false;
let isHideTranslate = false;
let isHideNew = false;
let isHideQuickMenu = false;
let globalCustomCss = '';
let globalSiteCss = '';
let globalThemeCss = '';
let globalBoardCss2 = '';
let globalBoardJS2 = null;
let isBoardJS2Executed = false;

let isTargetSite = false;
let exactMatchCache = {};
let cachedBookList = [];
let currentBookList = [];
let currentStorageData = { ...BM_STORAGE_DEFAULTS };
let lastBookStoreToken = null;
let lastBookStoreRevision = null;
let bookListReloadInProgress = false;
let bookListReloadPending = false;
const BOOK_LIST_RELOAD_RETRY_DELAYS = [250, 1000, 3000];
let bookListReloadRetryIndex = 0;
let bookListReloadRetryTimer = null;
let suppressMutationStyleRefresh = false;
let suppressMutationStyleRefreshTimer = null;
let pendingOptimisticChanges = new Map();
let optimisticRecoveryTimer = null;
let isDataLoaded = false;
let titleCorrections = {};
let siteTitleColorObserver = null;

let similarityCache = {};
let lastRightClickedLink = null; 
let lastRightClickedElement = null; 
let lastRightClickedContext = null;
let isRightClickedContextCaptureInstalled = false;

let isDownloadUIEnabled = false;

const bookShortcuts = BookShortcuts.create({ sites: PRE_DEFINED_SITES, isContextValid: isExtensionContextValid });
safeStorageGet({ enableShortcuts: false }, (data) => {
    bookShortcuts.setEnabled(data.enableShortcuts);
});

function setDownloadUIEnabled(enabled) {
    isDownloadUIEnabled = enabled;
    if (isDownloadUIEnabled) return;

    const container = document.getElementById('book-manager-dl-overlay');
    if (container) container.style.display = 'none';
}

safeStorageGet({ showDownloadUI: true }, (data) => {
    setDownloadUIEnabled(data.showDownloadUI !== false);
});

let titleProcessingCache = new Map(); 
let titleProcessingEditionSignature = '';
let isEverythingEnabled = false;
let isShowListQuickBtn = false;
let isShowListQuickBtnHover = false;
let isCustomThemeEnabled = false;
let isAllowedBoard = true;
let isSupportSingleCharEnabled = false;
let isHideUselessCommentsEnabled = true;
let isBoardJS2Initialized = false;
let boardJS2Observer = null;
let boardJS2TargetsQueue = [];
let boardJS2PendingProcessTimer = null;
let boardJS2IsProcessing = false;
let isBoardJS2Scheduled = false;
const boardJS2BatchSize = 4;
const boardJS2ProcessDelay = 120;
const boardJS2TargetSelector = ".board-thumbnail img, img.board-thumbnail, .list-subject>div>a>img";

function isSelectorPathExcluded(config, pathname) {
    if (!config || !Array.isArray(config.excludeSelectorPaths)) return false;

    return config.excludeSelectorPaths.some(excludedPath => {
        if (typeof excludedPath !== 'string' || !excludedPath.trim()) return false;

        const pathWithLeadingSlash = excludedPath.startsWith('/') ? excludedPath : `/${excludedPath}`;
        const normalizedPath = pathWithLeadingSlash.length > 1
            ? pathWithLeadingSlash.replace(/\/+$/, '')
            : pathWithLeadingSlash;

        return pathname === normalizedPath
            || (normalizedPath !== '/' && pathname.startsWith(`${normalizedPath}/`));
    });
}

function getGlobalTargetElements() {
    const hostname = window.location.hostname;
    const config = PRE_DEFINED_SITES.find(site => hostname.includes(site.url));
    if (isSelectorPathExcluded(config, window.location.pathname)) return [];

    return document.querySelectorAll(globalTargetSelector);
}

function hasSiteTranslationEdition(link) {
    if (!link) return false;

    const hostname = window.location.hostname;
    const config = PRE_DEFINED_SITES.find(site => hostname.includes(site.url));
    if (!config || typeof config.translationDetector !== 'function') return false;

    try {
        return !!config.translationDetector(link);
    } catch (error) {
        return false;
    }
}

function normalizeTitleCorrectionKeyPart(value) {
    return String(value || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

function getTitleCorrectionKey(autoTitle) {
    const host = window.location.hostname.replace(/^www\./i, '').toLowerCase();
    const normalizedTitle = normalizeTitleCorrectionKeyPart(autoTitle);
    return normalizedTitle ? `${host}::${normalizedTitle}` : '';
}

function normalizeStoredTitleCorrection(value) {
    if (typeof value === 'string') {
        const correctedTitle = value.trim();
        return correctedTitle ? { correctedTitle, bookId: null, editionKey: '', categoryId: null } : null;
    }
    if (!value || typeof value !== 'object') return null;

    const correctedTitle = String(value.correctedTitle || value.title || '').trim();
    if (!correctedTitle) return null;
    return {
        correctedTitle,
        bookId: value.bookId ?? null,
        editionKey: String(value.editionKey || '').trim(),
        categoryId: value.categoryId === undefined ? null : normalizeBookCategory(value.categoryId)
    };
}

function getResolvedSiteTitle(originalText, hasContextTranslationEdition = false, categoryId = null) {
    const cleanedAutoTitle = typeof cleanSiteTitle === 'function' ? cleanSiteTitle(originalText) : String(originalText || '').trim();
    const sourceTitleParts = getTitleMatchParts(String(originalText || ''));
    const sourceEditionKeys = new Set(sourceTitleParts.editionKey ? sourceTitleParts.editionKey.split('|') : []);
    if (hasContextTranslationEdition) sourceEditionKeys.add(TRANSLATION_EDITION_KEY);
    const sourceEditionKey = Array.from(sourceEditionKeys).filter(Boolean).sort().join('|');
    const hasTranslationEdition = sourceEditionKeys.has(TRANSLATION_EDITION_KEY);
    const baseAutoTitle = hasTranslationEdition ? stripTranslationEditionMarkers(cleanedAutoTitle) : cleanedAutoTitle;
    const autoTitle = hasTranslationEdition && baseAutoTitle
        ? `${baseAutoTitle}(번역판)`
        : baseAutoTitle;
    const correctionKey = getTitleCorrectionKey(autoTitle);
    const globalCorrectionKey = correctionKey ? correctionKey.replace(/^[^:]+::/, '*::') : '';
    const siteCorrection = correctionKey ? normalizeStoredTitleCorrection(titleCorrections[correctionKey]) : null;
    const globalCorrection = globalCorrectionKey ? normalizeStoredTitleCorrection(titleCorrections[globalCorrectionKey]) : null;
    const category = categoryId === null ? null : normalizeBookCategory(categoryId);
    const normalizedTitle = normalizeTitleCorrectionKeyPart(autoTitle);
    const host = window.location.hostname.replace(/^www\./i, '').toLowerCase();
    const knownBooks = typeof cachedBookList === 'undefined' ? [] : cachedBookList;
    const scopedCorrections = BOOK_CATEGORIES.flatMap(item => {
        if (category !== null && item.id !== category) return [];
        const siteKey = `${host}::category=${item.id}::${normalizedTitle}`;
        const globalKey = `*::category=${item.id}::${normalizedTitle}`;
        const stored = normalizeStoredTitleCorrection(titleCorrections[siteKey])
            || normalizeStoredTitleCorrection(titleCorrections[globalKey]);
        if (stored?.bookId !== null && stored?.bookId !== undefined) {
            const referencedBook = knownBooks.find(book => String(book.id) === String(stored.bookId));
            if (!referencedBook || normalizeBookCategory(referencedBook.categoryId) !== item.id) return [];
        }
        return stored ? [{ ...stored, categoryId: item.id, key: titleCorrections[siteKey] ? siteKey : globalKey }] : [];
    });
    const legacyCandidate = siteCorrection || globalCorrection;
    const legacyBook = legacyCandidate?.bookId != null
        ? knownBooks.find(book => String(book.id) === String(legacyCandidate.bookId)) : null;
    const legacyCorrection = legacyCandidate && (legacyCandidate.categoryId === null
        || !legacyBook || normalizeBookCategory(legacyBook.categoryId) === legacyCandidate.categoryId)
        ? legacyCandidate : null;
    const candidateCorrections = [...scopedCorrections, ...(legacyCorrection ? [{
        ...legacyCorrection,
        categoryId: legacyCorrection.categoryId ?? (legacyBook ? normalizeBookCategory(legacyBook.categoryId) : null)
    }] : [])];
    const sourceBase = getTitleMatchParts(autoTitle).baseNoSpace;
    const correctionCandidates = candidateCorrections.length ? knownBooks.filter(book => {
        if (category !== null && normalizeBookCategory(book.categoryId) !== category) return false;
        return book._regBodyNoSpace === sourceBase || candidateCorrections.some(item =>
            (item.categoryId === null || normalizeBookCategory(book.categoryId) === item.categoryId)
            && (String(book.id) === String(item.bookId)
                || book._regBodyNoSpace === getTitleMatchParts(item.correctedTitle).baseNoSpace));
    }) : [];
    const hasCategoryAmbiguity = new Set(correctionCandidates.map(book => normalizeBookCategory(book.categoryId))).size > 1;
    const compatibleLegacy = legacyCorrection && (category === null || legacyCorrection.categoryId === category
        || (legacyCorrection.categoryId === null && (!legacyCorrection.bookId
            || knownBooks.some(book => String(book.id) === String(legacyCorrection.bookId)
                && normalizeBookCategory(book.categoryId) === category))));
    const correction = hasCategoryAmbiguity ? null
        : scopedCorrections.length === 1 ? scopedCorrections[0]
            : compatibleLegacy ? legacyCorrection : null;

    return {
        title: correction ? correction.correctedTitle : autoTitle,
        autoTitle,
        correctionKey,
        appliedCorrectionKey: correction ? correction.key || (siteCorrection ? correctionKey : globalCorrectionKey) : '',
        isCorrected: !!correction,
        bookId: correction ? correction.bookId : null,
        editionKey: correction && correction.editionKey ? correction.editionKey : sourceEditionKey,
        sourceEditionKey,
        sourceEditionState: sourceEditionKey ? 'positive' : sourceTitleParts.editionState,
        categoryCandidates: hasCategoryAmbiguity ? correctionCandidates : []
    };
}

function getResolvedTitleMatchParts(resolvedTitle) {
    const titleParts = getTitleMatchParts(resolvedTitle && resolvedTitle.title ? resolvedTitle.title : '');
    const resolvedEditionKey = resolvedTitle && (resolvedTitle.editionKey || resolvedTitle.sourceEditionKey)
        ? String(resolvedTitle.editionKey || resolvedTitle.sourceEditionKey)
        : '';
    if (resolvedEditionKey) {
        const combinedEditionKeys = new Set([
            ...(titleParts.editionKey ? titleParts.editionKey.split('|') : []),
            ...resolvedEditionKey.split('|')
        ].filter(Boolean));
        titleParts.editionKey = Array.from(combinedEditionKeys).sort().join('|');
        titleParts.editionState = 'positive';
        titleParts.matchKey = `${titleParts.baseNoSpace}::${titleParts.editionKey}`;
    }
    if (titleParts.editionState === 'unknown' && resolvedTitle && resolvedTitle.sourceEditionState === 'standard') {
        titleParts.editionState = 'standard';
    }
    if (resolvedTitle && resolvedTitle.categoryCandidates?.length) titleParts.categoryCandidates = resolvedTitle.categoryCandidates;
    return titleParts;
}

function getResolvedLinkTitle(linkData, categoryId = null) {
    if (linkData && linkData.originalText !== undefined) {
        return getResolvedSiteTitle(linkData.originalText, !!linkData.hasSiteTranslationEdition, categoryId);
    }

    const fallbackTitle = linkData && linkData.pureTitle ? linkData.pureTitle : '';
    return {
        title: fallbackTitle,
        autoTitle: fallbackTitle,
        correctionKey: getTitleCorrectionKey(fallbackTitle),
        appliedCorrectionKey: '',
        isCorrected: false,
        bookId: null,
        editionKey: '',
        sourceEditionKey: '',
        sourceEditionState: 'unknown'
    };
}

function getResolvedQuickActionTitle(linkData, actionElement, categoryId = null) {
    const liveChatingWikiTitle = getChatingWikiListTitle(actionElement);
    if (liveChatingWikiTitle !== null) {
        return getResolvedSiteTitle(liveChatingWikiTitle, !!linkData.hasSiteTranslationEdition, categoryId);
    }

    return getResolvedLinkTitle(linkData, categoryId);
}

function invalidateTitleCorrectionRenderCache() {
    similarityCache = {};
    getGlobalTargetElements().forEach(el => {
        if (el.tagName === 'A' && el._bmData) el._bmData.raw = null;
        else if (el.querySelectorAll) {
            el.querySelectorAll('a').forEach(a => {
                if (a._bmData) a._bmData.raw = null;
            });
        }
    });
    if (globalDetailSelector) {
        document.querySelectorAll(globalDetailSelector).forEach(el => {
            if (el._bmDetailData) el._bmDetailData.raw = null;
        });
    }
    document.querySelectorAll('.bm-quick-actions').forEach(actions => actions.remove());
    debouncedApplyStyles();
}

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

function sanitizeDownloadFolderSegment(name) {
    return String(name || '')
        .replace(/[\\/:*?"<>|]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[.\s]+$/, '');
}

function buildDownloadFolder(folderRule, fallbackTitle) {
    const safeTitle = sanitizeDownloadFolderSegment(fallbackTitle);

    if (!folderRule || !String(folderRule).trim()) {
        return safeTitle;
    }

    const normalizedRule = String(folderRule).trim().replace(/\\/g, '/');
    const safeSegments = normalizedRule
        .split('/')
        .map((segment) => sanitizeDownloadFolderSegment(segment))
        .filter((segment) => segment.length > 0);

    if (safeSegments.length === 0) {
        return safeTitle;
    }

    if (!safeTitle) {
        return safeSegments.join('/');
    }

    return `${safeSegments.join('/')}/${safeTitle}`;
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

function resetBoardJS2State() {
    boardJS2TargetsQueue = [];
    isBoardJS2Scheduled = false;
    if (boardJS2PendingProcessTimer) {
        clearTimeout(boardJS2PendingProcessTimer);
        boardJS2PendingProcessTimer = null;
    }
    boardJS2IsProcessing = false;
    if (boardJS2Observer) {
        boardJS2Observer.disconnect();
        boardJS2Observer = null;
    }
    isBoardJS2Initialized = false;
}

function stopBoardJS2Observer() {
    if (boardJS2Observer) {
        boardJS2Observer.disconnect();
        boardJS2Observer = null;
    }
}

function scheduleBoardJS2Process() {
    if (isBoardJS2Scheduled || boardJS2IsProcessing) return;
    isBoardJS2Scheduled = true;
    boardJS2PendingProcessTimer = setTimeout(() => {
        isBoardJS2Scheduled = false;
        processBoardJS2Targets();
    }, boardJS2ProcessDelay);
}

function enqueueBoardJS2Image(img) {
    if (!img || img.tagName !== 'IMG') return;
    const source = img.getAttribute('data-original') || img.getAttribute('src');
    if (!source) return;

    const normalized = normalizeBoardImageUrl(source);
    if (!normalized) return;

    if (
        img.dataset.bmBoardJS2Done === '1' &&
        img.dataset.bmBoardJS2Source === source &&
        img.dataset.bmBoardJS2Result === normalized
    ) return;

    if (img.dataset.bmBoardJS2Queued === '1') return;
    img.dataset.bmBoardJS2Queued = '1';
    img.dataset.bmBoardJS2NextSource = source;
    img.dataset.bmBoardJS2NextResult = normalized;
    boardJS2TargetsQueue.push(img);
    scheduleBoardJS2Process();
}

function processBoardJS2Targets() {
    if (boardJS2IsProcessing) {
        scheduleBoardJS2Process();
        return;
    }
    boardJS2IsProcessing = true;

    let count = 0;
    while (boardJS2TargetsQueue.length > 0 && count < boardJS2BatchSize) {
        const img = boardJS2TargetsQueue.shift();
        if (!img || img.tagName !== 'IMG') continue;
        const queuedSource = img.dataset.bmBoardJS2NextSource;
        const queuedResult = img.dataset.bmBoardJS2NextResult;
        img.dataset.bmBoardJS2Queued = '0';

        if (!queuedSource || !queuedResult) continue;

        if (img.getAttribute('src') !== queuedResult) {
            img.setAttribute('src', queuedResult);
        }
        img.dataset.bmBoardJS2Done = '1';
        img.dataset.bmBoardJS2Source = queuedSource;
        img.dataset.bmBoardJS2Result = queuedResult;
        count++;
    }

    boardJS2IsProcessing = false;
    if (boardJS2TargetsQueue.length > 0) {
        boardJS2PendingProcessTimer = setTimeout(processBoardJS2Targets, boardJS2ProcessDelay);
        return;
    }
    boardJS2PendingProcessTimer = null;
}

function handleBoardJS2Entries(entries) {
    if (!globalBoardJS2) return;
    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (!entry.isIntersecting) continue;
        enqueueBoardJS2Image(entry.target);
    }
}

function observeBoardJS2Targets() {
    const targets = document.querySelectorAll(boardJS2TargetSelector);
    if (!targets || targets.length === 0) return;

    if (!boardJS2Observer) {
        if (!window.IntersectionObserver) {
            for (let i = 0; i < targets.length; i++) enqueueBoardJS2Image(targets[i]);
            return;
        }
        boardJS2Observer = new IntersectionObserver(handleBoardJS2Entries, { rootMargin: '220px', threshold: 0.01 });
        isBoardJS2Initialized = true;
    }

    const viewportTop = -220;
    const viewportBottom = window.innerHeight + 220;
    for (let i = 0; i < targets.length; i++) {
        boardJS2Observer.observe(targets[i]);
        const rect = targets[i].getBoundingClientRect();
        if (rect.bottom >= viewportTop && rect.top <= viewportBottom) {
            enqueueBoardJS2Image(targets[i]);
        }
    }
}

function isBoardFilterUrlMatched(filter, url) {
    if (!filter) return false;

    const matchesFilter = candidateUrl => {
        filter.lastIndex = 0;
        return filter.test(candidateUrl);
    };

    if (matchesFilter(url)) return true;

    try {
        const decodedUrl = decodeURI(url);
        if (decodedUrl !== url && matchesFilter(decodedUrl)) return true;

        const boardId = new URL(url).searchParams.get('bo_table');
        if (!boardId) return false;
        if (matchesFilter(`?bo_table=${boardId}`)) return true;
        if (matchesFilter(`&bo_table=${boardId}`)) return true;
        return false;
    } catch (e) {
        return false;
    }
}

function getBoardTableFromUrl(url) {
    try {
        const boardId = new URL(url).searchParams.get('bo_table');
        return boardId ? boardId.toUpperCase() : '';
    } catch (e) {
        return '';
    }
}

function getBookStoreToken(marker) {
    if (!marker || marker.token === undefined || marker.token === null) return null;
    return String(marker.token);
}

function normalizeBookStoreRevision(value) {
    const revision = typeof value === 'number'
        ? value
        : typeof value === 'string' && value.trim()
            ? Number(value)
            : NaN;
    return Number.isSafeInteger(revision) && revision >= 0 ? revision : null;
}

function getStoredBookData(book) {
    if (!book || typeof book !== 'object') return null;

    const storedBook = { ...book };
    delete storedBook.cleanTitleStr;
    Object.keys(storedBook).forEach((key) => {
        if (key.startsWith('_')) delete storedBook[key];
    });
    return storedBook;
}

function createEnhancedBook(book) {
    if (!book || typeof book !== 'object') return null;

    const title = String(book.title || '');
    let processedOriginal;
    let processedNoSpace;
    let editionKey;
    let editionState;
    let matchKey;

    if (titleProcessingCache.has(title)) {
        const cached = titleProcessingCache.get(title);
        processedOriginal = cached.original;
        processedNoSpace = cached.nospace;
        editionKey = cached.editionKey;
        editionState = cached.editionState;
        matchKey = cached.matchKey;
    } else {
        const titleParts = getTitleMatchParts(title);
        processedOriginal = titleParts.baseOriginal;
        processedNoSpace = titleParts.baseNoSpace;
        editionKey = titleParts.editionKey;
        editionState = titleParts.editionState === 'unknown' ? 'standard' : titleParts.editionState;
        matchKey = titleParts.matchKey;
        titleProcessingCache.set(title, {
            original: processedOriginal,
            nospace: processedNoSpace,
            editionKey,
            editionState,
            matchKey
        });
    }

    return {
        ...book,
        categoryId: normalizeBookCategory(book.categoryId),
        missingVols: getBookMissingVols(book, currentStorageData.missingVolsMap),
        _regBodyOriginal: processedOriginal,
        _regBodyNoSpace: processedNoSpace,
        _editionKey: editionKey,
        _editionState: editionState || 'standard',
        _matchKey: matchKey
    };
}

function replaceBookCache(bookList) {
    currentBookList = Array.isArray(bookList)
        ? bookList.filter(book => book && typeof book === 'object')
        : [];
    exactMatchCache = {};
    similarityCache = {};
    cachedBookList = currentBookList.map(createEnhancedBook).filter(Boolean);

    cachedBookList.forEach((book) => {
        const previous = exactMatchCache[book._matchKey];
        exactMatchCache[book._matchKey] = !(book._matchKey in exactMatchCache)
            || (previous && normalizeBookCategory(previous.categoryId) === normalizeBookCategory(book.categoryId))
            ? book : null;
    });
    isDataLoaded = true;
}

function applyDataSettings(data) {
    currentStorageData = { ...currentStorageData, ...(data || {}) };
    const settings = currentStorageData;
    const previousBoardJS2 = globalBoardJS2;

    setEditionKeywords(settings.editionKeywords);
    titleCorrections = settings.titleCorrections && typeof settings.titleCorrections === 'object'
        ? settings.titleCorrections
        : {};
    const currentEditionSignature = getEditionKeywordsSignature();
    if (titleProcessingEditionSignature !== currentEditionSignature) {
        titleProcessingCache.clear();
        titleProcessingEditionSignature = currentEditionSignature;
    }

    isEverythingEnabled = !!settings.connectEverything;
    isShowListQuickBtn = !!settings.showListQuickBtn;
    isShowListQuickBtnHover = !!settings.showListQuickBtnHover;
    isCustomThemeEnabled = !!settings.useCustomTheme;
    isSupportSingleCharEnabled = !!settings.supportSingleChar;
    isHideUselessCommentsEnabled = settings.hideUselessComments !== false;
    isHideExclude = !!settings.hideExclude;
    isHideComplete = !!settings.hideComplete;
    isHideIncomplete = !!settings.hideIncomplete;
    isHideTranslate = !!settings.hideTranslate;
    isHideNew = !!settings.hideNew;
    isHideQuickMenu = !!settings.hideQuickMenu;

    const hostname = window.location.hostname;
    let config = PRE_DEFINED_SITES.find(s => hostname.includes(s.url));
    const userSites = Array.isArray(settings.allowedSites) ? settings.allowedSites : [];
    const matchedUserSite = userSites.find(s => {
        const sUrl = typeof s === 'string' ? s : s.url;
        return hostname.includes(sUrl);
    });

    globalSiteCss = config?.siteCss || '';

    if (config) {
        isTargetSite = true;
        globalAllowedDLs = config.allowedDLs || [];
        globalTargetSelector = config.selector || 'a'; 
        globalHideSelector = config.hideSelector || 'tr, li, .list-item';
        globalCustomCss = config.customCss || '';
        globalThemeCss = config.themeCss || '';
        const currentUrl = window.location.href;
        const currentBoardId = getBoardTableFromUrl(currentUrl);
        const isBoardFilterMatched = isBoardFilterUrlMatched(config.boardFilter, currentUrl);
        const isBoardFilter2Matched = isBoardFilterUrlMatched(config.boardFilter2, currentUrl)
            || (hostname.includes('tcafe21.com') && ['D1007', 'D1104', 'D1103', 'D1201', 'D1102', 'D1101', 'D1011', 'D2001'].includes(currentBoardId));
        isAllowedBoard = isBoardFilterMatched || isBoardFilter2Matched || !config.boardFilter;
        globalBoardCss2 = isCustomThemeEnabled && isBoardFilter2Matched && config.boardCss2 ? config.boardCss2 : '';
        globalBoardJS2 = isCustomThemeEnabled && isBoardFilter2Matched && typeof config.boardJS2 === 'function' ? config.boardJS2 : null;
        isBoardJS2Executed = false;
        if (!isBoardFilter2Matched) globalBoardJS2 = null;
    } else if (matchedUserSite) {
        isTargetSite = true;
        globalAllowedDLs = ["giga", "gofile", "buzzheavier"];
        globalTargetSelector = 'a'; 
        globalHideSelector = matchedUserSite.hideSelector || 'tr, li, .list-item';
        globalCustomCss = matchedUserSite.customCss || '';
        globalThemeCss = matchedUserSite.themeCss || '';
        globalBoardCss2 = '';
        globalBoardJS2 = null;
        isBoardJS2Executed = false;
        isAllowedBoard = true;
    } else {
        isTargetSite = false;
        globalAllowedDLs = [];
        globalBoardCss2 = '';
        globalBoardJS2 = null;
        isBoardJS2Executed = false;
        isAllowedBoard = true;
    }

    if (previousBoardJS2 !== globalBoardJS2) {
        if (!globalBoardJS2) {
            resetBoardJS2State();
        }
    }

    globalDetailSelector = (matchedUserSite && typeof matchedUserSite === 'object' && matchedUserSite.detailSelector) 
        ? matchedUserSite.detailSelector : (config && config.detailSelector ? config.detailSelector : '');
}

function initDataCache(data) {
    const initialData = data || {};
    const { bookList, bookStoreRevision, ...settings } = initialData;
    applyDataSettings(settings);
    const markerToken = getBookStoreToken(data && data.bookStoreChange);
    if (markerToken !== null && lastBookStoreToken === null) lastBookStoreToken = markerToken;
    const initialRevision = normalizeBookStoreRevision(bookStoreRevision);
    if (initialRevision !== null) lastBookStoreRevision = initialRevision;
    replaceBookCache(Array.isArray(bookList) ? bookList : []);
}

function createBookChangeImpact() {
    return {
        ids: new Set(),
        matchKeys: new Set(),
        books: [],
        structural: false
    };
}

function addBookToImpact(impact, book) {
    if (!book) return;
    if (book.id !== undefined && book.id !== null) impact.ids.add(String(book.id));
    if (book._matchKey) impact.matchKeys.add(book._matchKey);
    impact.books.push(book);
}

function mergeBookChangeImpact(target, source) {
    source.ids.forEach(id => target.ids.add(id));
    source.matchKeys.forEach(matchKey => target.matchKeys.add(matchKey));
    target.books.push(...source.books);
    target.structural = target.structural || source.structural;
    return target;
}

function areBookIdsEqual(firstId, secondId) {
    if (firstId === undefined || firstId === null || secondId === undefined || secondId === null) return false;
    return String(firstId) === String(secondId);
}

function refreshExactMatchCache(matchKeys) {
    if (!matchKeys || matchKeys.size === 0) return;

    matchKeys.forEach(matchKey => {
        delete exactMatchCache[matchKey];
    });
    cachedBookList.forEach((book) => {
        if (matchKeys.has(book._matchKey)) {
            const previous = exactMatchCache[book._matchKey];
            exactMatchCache[book._matchKey] = !(book._matchKey in exactMatchCache)
                || (previous && normalizeBookCategory(previous.categoryId) === normalizeBookCategory(book.categoryId))
                ? book : null;
        }
    });
}

function isBookCompatibleWithTitleParts(book, titleParts) {
    if (!book || !titleParts) return false;
    if (titleParts.categoryId && normalizeBookCategory(book.categoryId) !== titleParts.categoryId) return false;

    const editionState = titleParts.editionState || (titleParts.editionKey ? 'positive' : 'unknown');
    if (editionState === 'positive' && book._editionKey !== titleParts.editionKey) return false;
    if (editionState === 'standard' && book._editionState !== 'standard') return false;
    if (book._regBodyNoSpace === titleParts.baseNoSpace) return true;

    const shorterLength = Math.min(book._regBodyNoSpace.length, titleParts.baseNoSpace.length);
    if (Math.abs(book._regBodyNoSpace.length - titleParts.baseNoSpace.length) > shorterLength * 2.5) return false;
    return getSimilarity(book._regBodyOriginal, titleParts.baseOriginal) >= 85;
}

function getTitlePartsFromSimilarityCacheKey(cacheKey) {
    const editionStateSeparator = '::edition-state=';
    const separatorIndex = cacheKey.lastIndexOf(editionStateSeparator);
    if (separatorIndex < 0) return null;

    const matchKey = cacheKey.slice(0, separatorIndex);
    const stateAndCategory = cacheKey.slice(separatorIndex + editionStateSeparator.length).split('::category=');
    const editionState = stateAndCategory[0];
    const editionSeparatorIndex = matchKey.indexOf('::');
    const baseNoSpace = editionSeparatorIndex < 0 ? matchKey : matchKey.slice(0, editionSeparatorIndex);
    const editionKey = editionSeparatorIndex < 0 ? '' : matchKey.slice(editionSeparatorIndex + 2);
    return {
        baseOriginal: baseNoSpace,
        baseNoSpace,
        editionKey,
        editionState,
        categoryId: stateAndCategory[1] && stateAndCategory[1] !== '*' ? stateAndCategory[1] : null,
        matchKey
    };
}

function similarityResultReferencesImpact(result, impact) {
    if (!result || typeof result !== 'object') return false;
    if (result.book && result.book.id !== undefined && impact.ids.has(String(result.book.id))) return true;
    return Array.isArray(result.candidates) && result.candidates.some(candidate => {
        return candidate && candidate.id !== undefined && impact.ids.has(String(candidate.id));
    });
}

function invalidateRelatedSimilarityCache(impact) {
    if (!impact.structural) return;

    Object.keys(similarityCache).forEach((cacheKey) => {
        const result = similarityCache[cacheKey];
        if (similarityResultReferencesImpact(result, impact)) {
            delete similarityCache[cacheKey];
            return;
        }

        const titleParts = getTitlePartsFromSimilarityCacheKey(cacheKey);
        if (titleParts && impact.books.some(book => isBookCompatibleWithTitleParts(book, titleParts))) {
            delete similarityCache[cacheKey];
        }
    });
}

function upsertCachedBook(book, optimistic = false) {
    const impact = createBookChangeImpact();
    const storedBook = getStoredBookData(book);
    const enhancedBook = createEnhancedBook(storedBook);
    if (!enhancedBook || !enhancedBook.title) return { applied: false, impact };

    let existingIndex = -1;
    if (enhancedBook.id !== undefined && enhancedBook.id !== null) {
        existingIndex = cachedBookList.findIndex(candidate => areBookIdsEqual(candidate.id, enhancedBook.id));
    }
    if (existingIndex < 0 && !optimistic) {
        existingIndex = cachedBookList.findIndex(candidate => {
            return candidate._optimistic === true && candidate._matchKey === enhancedBook._matchKey
                && normalizeBookCategory(candidate.categoryId) === normalizeBookCategory(enhancedBook.categoryId);
        });
    }

    if (existingIndex >= 0) {
        const existingBook = cachedBookList[existingIndex];
        const previousBook = { ...existingBook };
        const titleChanged = previousBook.title !== enhancedBook.title;
        const matchKeyChanged = previousBook._matchKey !== enhancedBook._matchKey;

        Object.assign(existingBook, enhancedBook);
        if (optimistic) existingBook._optimistic = true;
        else delete existingBook._optimistic;
        currentBookList[existingIndex] = storedBook;

        impact.structural = titleChanged || matchKeyChanged
            || normalizeBookCategory(previousBook.categoryId) !== normalizeBookCategory(enhancedBook.categoryId);
        addBookToImpact(impact, previousBook);
        addBookToImpact(impact, existingBook);
        return { applied: true, impact, book: existingBook };
    }

    if (optimistic) enhancedBook._optimistic = true;
    currentBookList.push(storedBook);
    cachedBookList.push(enhancedBook);
    impact.structural = true;
    addBookToImpact(impact, enhancedBook);
    return { applied: true, impact, book: enhancedBook };
}

function deleteCachedBook(change) {
    const impact = createBookChangeImpact();
    const markerBook = change && change.book ? createEnhancedBook(getStoredBookData(change.book)) : null;
    const targetId = change && change.id !== undefined ? change.id : (markerBook ? markerBook.id : null);
    let existingIndex = -1;

    if (targetId !== undefined && targetId !== null) {
        existingIndex = cachedBookList.findIndex(candidate => areBookIdsEqual(candidate.id, targetId));
    }
    if (existingIndex < 0 && markerBook) {
        existingIndex = cachedBookList.findIndex(candidate => candidate._matchKey === markerBook._matchKey
            && normalizeBookCategory(candidate.categoryId) === normalizeBookCategory(markerBook.categoryId));
    }
    if (existingIndex < 0) {
        return {
            applied: (targetId !== undefined && targetId !== null) || !!markerBook,
            impact
        };
    }

    const deletedBook = cachedBookList.splice(existingIndex, 1)[0];
    currentBookList.splice(existingIndex, 1);
    impact.structural = true;
    addBookToImpact(impact, deletedBook);
    if (markerBook) addBookToImpact(impact, markerBook);
    return { applied: true, impact, book: deletedBook };
}

function finalizeBookChangeImpact(impact) {
    if (!impact || (impact.ids.size === 0 && impact.matchKeys.size === 0 && impact.books.length === 0)) return;
    if (impact.structural) refreshExactMatchCache(impact.matchKeys);
    invalidateRelatedSimilarityCache(impact);
    refreshRelatedBookElements(impact);
}

function applyBookStoreDelta(change, optimistic = false) {
    if (!change || typeof change !== 'object') return { applied: false, impact: createBookChangeImpact() };
    if (change.type === 'upsert' && change.book) return upsertCachedBook(change.book, optimistic);
    if (change.type === 'delete') return deleteCachedBook(change);
    return { applied: false, impact: createBookChangeImpact() };
}

function getBookChangeMatchKey(change) {
    if (!change || !change.book || !change.book.title) return '';
    return getCategorizedBookMatchKey(getTitleMatchParts(String(change.book.title)).matchKey, change.book.categoryId);
}

function clearOptimisticRecoveryTimer() {
    if (!optimisticRecoveryTimer) return;
    clearTimeout(optimisticRecoveryTimer);
    optimisticRecoveryTimer = null;
}

function clearPendingOptimisticChanges() {
    pendingOptimisticChanges.clear();
    clearOptimisticRecoveryTimer();
}

function scheduleOptimisticRecovery() {
    if (optimisticRecoveryTimer || pendingOptimisticChanges.size === 0) return;

    optimisticRecoveryTimer = setTimeout(() => {
        optimisticRecoveryTimer = null;
        if (pendingOptimisticChanges.size === 0) return;
        pendingOptimisticChanges.clear();
        reloadBookListFromSource();
    }, 8000);
}

function markPendingOptimisticChange(matchKey) {
    if (!matchKey) return;
    pendingOptimisticChanges.set(matchKey, (pendingOptimisticChanges.get(matchKey) || 0) + 1);
    scheduleOptimisticRecovery();
}

function settlePendingOptimisticChange(change) {
    const matchKey = getBookChangeMatchKey(change);
    if (!matchKey || !pendingOptimisticChanges.has(matchKey)) return;

    const remainingCount = pendingOptimisticChanges.get(matchKey) - 1;
    if (remainingCount > 0) pendingOptimisticChanges.set(matchKey, remainingCount);
    else pendingOptimisticChanges.delete(matchKey);

    if (pendingOptimisticChanges.size === 0) clearOptimisticRecoveryTimer();
}

function settlePendingOptimisticMarker(marker) {
    if (!marker || typeof marker !== 'object') return;
    if (marker.type === 'reload') {
        clearPendingOptimisticChanges();
        return;
    }

    const changes = marker.type === 'batch' ? marker.changes : [marker];
    if (!Array.isArray(changes)) return;
    changes.forEach(settlePendingOptimisticChange);
}

function recoverPendingOptimisticChanges(forceReload = false) {
    if (pendingOptimisticChanges.size === 0 && !forceReload) return;
    clearPendingOptimisticChanges();
    reloadBookListFromSource();
}

function resetBookListReloadRetry() {
    if (bookListReloadRetryTimer) clearTimeout(bookListReloadRetryTimer);
    bookListReloadRetryTimer = null;
    bookListReloadRetryIndex = 0;
}

function scheduleBookListReloadRetry() {
    if (bookListReloadRetryTimer
        || bookListReloadRetryIndex >= BOOK_LIST_RELOAD_RETRY_DELAYS.length
        || !isExtensionContextValid()) {
        return;
    }

    const retryDelay = BOOK_LIST_RELOAD_RETRY_DELAYS[bookListReloadRetryIndex];
    bookListReloadRetryIndex++;
    bookListReloadRetryTimer = setTimeout(() => {
        bookListReloadRetryTimer = null;
        reloadBookListFromSource(true);
    }, retryDelay);
}

function reloadBookListFromSource(isRetry = false) {
    if (!isRetry) resetBookListReloadRetry();
    if (bookListReloadInProgress) {
        bookListReloadPending = true;
        return;
    }

    bookListReloadInProgress = true;
    const reloadStartToken = lastBookStoreToken;
    loadBookListWithLegacyFallback((bookList, _usedLegacy, revision) => {
        const reloadSucceeded = Array.isArray(bookList);
        if (reloadSucceeded) {
            replaceBookCache(bookList);
            if (revision !== null) lastBookStoreRevision = revision;
            debouncedApplyStyles();
            resetBookListReloadRetry();
        }
        bookListReloadInProgress = false;

        if (bookListReloadPending || reloadStartToken !== lastBookStoreToken) {
            bookListReloadPending = false;
            reloadBookListFromSource();
            return;
        }

        if (!reloadSucceeded) scheduleBookListReloadRetry();
    });
}

function applyBookStoreMarker(marker) {
    if (!marker || typeof marker !== 'object') return;

    const markerToken = getBookStoreToken(marker);
    if (markerToken !== null && markerToken === lastBookStoreToken) return;
    if (markerToken !== null) lastBookStoreToken = markerToken;
    currentStorageData.bookStoreChange = marker;

    const markerRevision = normalizeBookStoreRevision(marker.revision);
    if (markerRevision !== null) {
        if (lastBookStoreRevision === null) {
            clearPendingOptimisticChanges();
            reloadBookListFromSource();
            return;
        }
        if (markerRevision < lastBookStoreRevision) return;
        if (markerRevision === lastBookStoreRevision) {
            settlePendingOptimisticMarker(marker);
            return;
        }
        if (markerRevision > lastBookStoreRevision + 1) {
            clearPendingOptimisticChanges();
            reloadBookListFromSource();
            return;
        }
    }

    if (marker.type === 'reload') {
        settlePendingOptimisticMarker(marker);
        reloadBookListFromSource();
        return;
    }

    const changes = marker.type === 'batch' ? marker.changes : [marker];
    if (!Array.isArray(changes) || changes.some(change => {
        return !change || !['upsert', 'delete'].includes(change.type) || (change.type === 'upsert' && !change.book);
    })) {
        clearPendingOptimisticChanges();
        reloadBookListFromSource();
        return;
    }

    const combinedImpact = createBookChangeImpact();
    for (const change of changes) {
        const result = applyBookStoreDelta(change);
        if (!result.applied) {
            clearPendingOptimisticChanges();
            reloadBookListFromSource();
            return;
        }
        mergeBookChangeImpact(combinedImpact, result.impact);
        settlePendingOptimisticChange(change);
    }
    if (markerRevision !== null) lastBookStoreRevision = markerRevision;
    finalizeBookChangeImpact(combinedImpact);
}

function createRegistrationCategoryControl(compact = false) {
    ensureQuickUIStyles();
    const dropdown = BookCategoryUI.createDropdown({
        options: BookCategoryUI.categoryOptions(),
        value: BookCategoryUI.getRegistrationCategory(),
        label: '등록 분류',
        text: (_value, label) => `분류: ${label}`,
        icon: compact ? 'quick-category.svg' : undefined,
        showText: !compact,
        className: 'bm-registration-category',
        onChange: async value => {
            try {
                await BookCategoryUI.setRegistrationCategory(value);
            } catch (error) {
                showInfoToast('등록 분류를 저장하지 못했습니다. 다시 선택해주세요.', true);
                throw error;
            }
        }
    });
    dropdown.element._bmCategoryDropdown = dropdown;
    return dropdown.element;
}

if (typeof BookCategoryUI !== 'undefined') {
    BookCategoryUI.subscribeRegistrationCategory(categoryId => {
        document.querySelectorAll('.bm-registration-category').forEach(element => {
            element._bmCategoryDropdown?.setValue(categoryId);
        });
    });
}

function injectQuickHidePanel() {
    if (!isTargetSite) return;
    
    if (isHideQuickMenu) {
        document.getElementById('bm-quick-dock')?.remove();
        let existingPanel = document.getElementById('bm-quick-hide-panel');
        if (existingPanel) existingPanel.remove();
        return;
    }
    
    if (document.getElementById('bm-quick-hide-panel')) return;
    if (!document.body) return;

    const panel = BookMatchUI.createHidePanel({
        hideExclude: isHideExclude,
        hideComplete: isHideComplete,
        hideIncomplete: isHideIncomplete,
        hideTranslate: isHideTranslate,
        hideNew: isHideNew,
        quickHidePanelCollapsed: currentStorageData.quickHidePanelCollapsed,
        matchingEnabled: currentStorageData.matchingEnabled
    }, (key, checked) => {
        if (key === 'quickHidePanelCollapsed') currentStorageData[key] = checked;
        if (key === 'matchingEnabled') setBookMatchingEnabled(checked);
        safeStorageSet({ [key]: checked });
    });
    const dock = document.createElement('div');
    dock.id = 'bm-quick-dock';
    dock.className = 'bm-quick-dock';
    const categoryPanel = document.createElement('div');
    categoryPanel.className = 'bm-category-panel';
    categoryPanel.setAttribute('role', 'region');
    categoryPanel.setAttribute('aria-label', '도서 등록 분류');
    categoryPanel.appendChild(createRegistrationCategoryControl());
    dock.append(categoryPanel, panel);
    document.body.appendChild(dock);
}

function updateQuickHidePanel() {
    if (isHideQuickMenu) {
        document.getElementById('bm-quick-dock')?.remove();
        let existingPanel = document.getElementById('bm-quick-hide-panel');
        if (existingPanel) existingPanel.remove();
        return;
    } else {
        injectQuickHidePanel();
    }
    BookMatchUI.setHidePanelCollapsed(document.getElementById('bm-quick-hide-panel'), currentStorageData.quickHidePanelCollapsed);
    BookMatchUI.setHidePanelMatchingEnabled(document.getElementById('bm-quick-hide-panel'), currentStorageData.matchingEnabled);
    const excludeCb = document.getElementById('bm-qh-exclude');
    const completeCb = document.getElementById('bm-qh-complete');
    const incompleteCb = document.getElementById('bm-qh-incomplete');
    const translateCb = document.getElementById('bm-qh-translate');
    const newCb = document.getElementById('bm-qh-new');
    if (excludeCb) excludeCb.checked = isHideExclude;
    if (completeCb) completeCb.checked = isHideComplete;
    if (incompleteCb) incompleteCb.checked = isHideIncomplete;
    if (translateCb) translateCb.checked = isHideTranslate;
    if (newCb) newCb.checked = isHideNew;
}

function getOrCreateHoverContainer() {
  let container = document.getElementById('book-manager-hover-preview');
  if (!container) {
    const style = document.createElement('style');
    style.textContent = "@keyframes bmMgrSpin { 0% { transform: translate(-50%, -50%) rotate(0deg); } 100% { transform: translate(-50%, -50%) rotate(360deg); } }";
    document.head.appendChild(style);

    container = document.createElement('div');
    container.id = 'book-manager-hover-preview';
    container.style.cssText = "position: fixed; z-index: 9999999; display: none; max-width: 350px; max-height: 500px; border-radius: 8px; box-shadow: 0 10px 25px rgba(0,0,0,0.5); background: #111; overflow: hidden; pointer-events: none;";
    
    const previewImg = document.createElement('img');
    previewImg.id = 'book-manager-hover-img';
    previewImg.style.cssText = "display: block; max-width: 350px; max-height: 500px; width: auto; height: auto; object-fit: contain; transition: filter 0.3s ease-in-out;";
    
    const spinner = document.createElement('div');
    spinner.id = 'book-manager-hover-spinner';
    spinner.style.cssText = "position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); width: 40px; height: 40px; border: 4px solid rgba(255, 255, 255, 0.3); border-top: 4px solid #fff; border-radius: 50%; animation: bmMgrSpin 1s linear infinite; z-index: 10; display: none;";

    container.appendChild(previewImg);
    container.appendChild(spinner);
    document.body.appendChild(container);
  }
  return container;
}

let uselessCommentCount = 0;

function extractVisibleCommentText(element) {
    const clone = element.cloneNode(true);
    clone.querySelectorAll('script, style, template, textarea, input, select, option, button, [hidden], [aria-hidden="true"]').forEach(node => {
        node.remove();
    });
    clone.querySelectorAll('*').forEach(node => {
        if (node.style?.display === 'none' || node.style?.visibility === 'hidden') {
            node.remove();
        }
    });
    return clone.textContent.trim();
}

function processUselessComments() {
    if (!isHideUselessCommentsEnabled || !isTargetSite) return;
    if (!isTargetSite) return;

    const hostname = window.location.hostname;
    const config = PRE_DEFINED_SITES.find(s => hostname.includes(s.url));
    if (!config || !config.commentSelector) return;

    // 옵션이 꺼졌을 때, 이미 숨겨진 댓글들을 다시 보여주고 카운트 초기화
    if (!isHideUselessCommentsEnabled) {
        document.querySelectorAll('[data-bm-hidden]').forEach(el => {
            el.style.display = '';
            el.removeAttribute('data-bm-hidden');
        });
        uselessCommentCount = 0;
        return;
    }

    let newlyHidden = 0;
    document.querySelectorAll(config.commentSelector).forEach(el => {
        if (el.dataset.bmHidden) return;
        
        const text = extractVisibleCommentText(el);
        if (isUselessComment(text)) {
            let wrapper = config.commentWrapperSelector ? el.closest(config.commentWrapperSelector) : el;
            if (wrapper && wrapper.style.display !== 'none') {
                wrapper.style.display = 'none';
                wrapper.dataset.bmHidden = 'true';
                el.dataset.bmHidden = 'true';
                newlyHidden++;
                uselessCommentCount++;
            }
        }
    });

    if (newlyHidden > 0) {
        const msg = `의미없는 댓글 <b>${uselessCommentCount}</b>개를 숨김처리했습니다. 해당 댓글들을 다시 보시겠습니까? ` +
                    `<button class="bm-useless-show-btn" style="background:#20c997; color:#fff; border:none; border-radius:4px; padding:3px 8px; margin-left:8px; font-weight:bold; cursor:pointer;">[보기]</button>` +
                    `<button class="bm-useless-opt-btn" style="background:#ffc107; color:#000; border:none; border-radius:4px; padding:3px 8px; margin-left:4px; font-weight:bold; cursor:pointer;">[설정]</button>`;
        showInfoToast(msg);

        setTimeout(() => {
            document.querySelectorAll('.bm-useless-opt-btn').forEach(btn => {
                btn.onclick = () => sendRuntimeMessage({ action: "OPEN_OPTIONS_FOR_COMMENTS" });
            });
            document.querySelectorAll('.bm-useless-show-btn').forEach(btn => {
                btn.onclick = () => {
                    document.querySelectorAll('[data-bm-hidden="true"]').forEach(el => {
                        el.style.display = '';
                        el.dataset.bmHidden = 'revealed'; // 다시 숨김 처리되는 것을 방지
                    });
                    const toastDiv = btn.closest('div');
                    if (toastDiv) {
                        toastDiv.style.opacity = '0';
                        toastDiv.style.transform = 'translateX(20px)';
                        setTimeout(() => { if (toastDiv.parentNode) toastDiv.remove(); }, 300);
                    }
                };
            });
        }, 100);
    }
}

function getTitleTextContent(element, excludedSelector = '') {
    const clone = element.cloneNode(true);
    const ignoredSelector = 'style, script, noscript, template, img, .count, .book-badge, .bm-site-color-badge, .comment-badge, .bm-quick-actions';
    const selector = excludedSelector ? `${ignoredSelector}, ${excludedSelector}` : ignoredSelector;
    if (clone.matches(selector)) return '';

    // textContent는 스타일과 스크립트 본문도 포함하므로 복제본에서 먼저 제외한다.
    clone.querySelectorAll(selector).forEach(node => node.remove());
    return clone.textContent.trim();
}

function getChatingWikiListTitle(link) {
    if (!link || !window.location.hostname.includes('chating.wiki')) return null;
    if (typeof link.matches !== 'function') return null;

    const item = link.matches('.cw-board-item')
        ? link
        : (typeof link.closest === 'function' ? link.closest('.cw-board-item') : null);
    if (!item) return null;

    const titleContainer = item.querySelector(':scope > .cw-board-item__title')
        || item.querySelector('.cw-board-item__title');
    if (!titleContainer) return null;

    const titleElement = titleContainer.querySelector('a.cw-material-evaluation-title-link')
        || titleContainer.querySelector('strong');
    if (titleElement) {
        const title = getTitleTextContent(titleElement, '.cw-post-media, .cw-material-evaluation-badges');
        if (title) return title;
    }

    return getTitleTextContent(titleContainer, '.cw-post-media, .cw-material-evaluation-badges, .cw-board-item__comments, .cw-board-item__tags') || null;
}

function getPureLinkText(link) {
    const chatingWikiTitle = getChatingWikiListTitle(link);
    if (chatingWikiTitle !== null) return chatingWikiTitle;

    return getTitleTextContent(link, '.cw-board-item__title > em, .cw-board-item__tags, .cw-board-item__meta');
}

function getCurrentRightClickedContext() {
    const sourceElement = lastRightClickedLink || lastRightClickedElement;
    if (!sourceElement) return lastRightClickedContext;

    try {
        const title = getPureLinkText(sourceElement).trim();
        if (!title) return lastRightClickedContext;
        const hasTranslationEdition = !!lastRightClickedLink && hasSiteTranslationEdition(lastRightClickedLink);
        const categoryId = typeof BookCategoryUI !== 'undefined' ? BookCategoryUI.getRegistrationCategory() : 'uncategorized';
        const resolvedTitle = getResolvedSiteTitle(title, hasTranslationEdition, categoryId);

        return {
            title,
            hasTranslationEdition,
            categoryId,
            correctedTitle: resolvedTitle.isCorrected ? resolvedTitle.title : null,
            correctedBookId: resolvedTitle.isCorrected ? resolvedTitle.bookId : null,
            pageUrl: window.location.href,
            linkUrl: lastRightClickedLink ? lastRightClickedLink.href : ''
        };
    } catch (e) {
        return lastRightClickedContext;
    }
}

function captureRightClickedContext(event) {
    if (!isExtensionContextValid()) return;

    const target = event.target && event.target.nodeType === 3
        ? event.target.parentElement
        : event.target;
    if (!target) return;

    lastRightClickedElement = target;
    lastRightClickedLink = typeof target.closest === 'function' ? target.closest('a') : null;
    lastRightClickedContext = null;
    lastRightClickedContext = getCurrentRightClickedContext();
    if (!lastRightClickedContext) return;

    sendRuntimeMessage({
        type: 'RIGHT_CLICK_TITLE',
        ...lastRightClickedContext
    });
}

function installRightClickedContextCapture() {
    if (isRightClickedContextCaptureInstalled) return;
    document.addEventListener('contextmenu', captureRightClickedContext, true);
    isRightClickedContextCaptureInstalled = true;
}

if (window.location.hostname.includes('chating.wiki')) {
    installRightClickedContextCapture();
}

const levRow0 = new Int32Array(256);
const levRow1 = new Int32Array(256);

function calculateLevenshtein(s, t) {
  if (s === t) return 100;
  const n = s.length, m = t.length;
  if (n === 0 || m === 0) return 0;
  if (n > 250 || m > 250) return 0; 
  if (Math.max(n, m) > Math.min(n, m) * 2.5) return 0;

  for (let i = 0; i <= m; i++) levRow0[i] = i;

  for (let i = 0; i < n; i++) {
    levRow1[0] = i + 1;
    for (let j = 0; j < m; j++) {
      const cost = (s[i] === t[j]) ? 0 : 1;
      levRow1[j + 1] = Math.min(levRow1[j] + 1, levRow0[j + 1] + 1, levRow0[j] + cost);
    }
    for (let j = 0; j <= m; j++) levRow0[j] = levRow1[j];
  }
  return (1 - levRow0[m] / Math.max(n, m)) * 100;
}

function getSimilarity(regBodyOriginal, siteBodyOriginal) {
  const regBody = regBodyOriginal.replace(/\s+/g, '');
  const siteBody = siteBodyOriginal.replace(/\s+/g, '');

  if (regBody === siteBody) return 100;
  if (siteBody.length <= 2) return 0; 
  if (regBody.length <= 2) {
      const sim = calculateLevenshtein(regBody, siteBody);
      return sim >= 90 ? sim : 0; 
  }

  const spinOffRegex = /(외전|이어\s*원|이어원|스핀오프|앤솔로지)/; 
  const isRegSpinOff = spinOffRegex.test(regBodyOriginal);
  const isSiteSpinOff = spinOffRegex.test(siteBodyOriginal);
  if (isRegSpinOff !== isSiteSpinOff) return 0; 

  const regNumbers = regBodyOriginal.match(/\d+/g) || [];
  const siteNumbers = siteBodyOriginal.match(/\d+/g) || [];
  if (regNumbers.length > 0) {
    const hasRequiredNumbers = regNumbers.every(num => siteNumbers.includes(num));
    if (!hasRequiredNumbers) return 0; 
  }

  const isSiteIncludesReg = siteBody.includes(regBody); 
  const isRegIncludesSite = regBody.includes(siteBody); 

  if (isSiteIncludesReg || isRegIncludesSite) {
    const lengthDiff = Math.abs(regBody.length - siteBody.length);
    if (lengthDiff <= 2) return 95;

    const shorterLength = Math.min(regBody.length, siteBody.length);
    const longerLength = Math.max(regBody.length, siteBody.length);
    if (shorterLength / longerLength < 0.5) return 75;

    if (lengthDiff <= 4) return 85;

    const isPrefixOrSuffix = siteBody.startsWith(regBody) || siteBody.endsWith(regBody) || regBody.startsWith(siteBody) || regBody.endsWith(siteBody);
    if (regBody.length >= 3 && isPrefixOrSuffix && lengthDiff <= 10) return 85; 
    return 75; 
  }

  return calculateLevenshtein(regBody, siteBody);
}

function findMatchingBook(titleParts, preferredBookId = null, categoryId = null) {
    const { baseOriginal, baseNoSpace, editionKey, matchKey } = titleParts;
    const editionState = titleParts.editionState || (editionKey ? 'positive' : 'unknown');
    const category = categoryId === null || categoryId === undefined ? null : normalizeBookCategory(categoryId);
    const scopedBooks = category === null ? cachedBookList
        : cachedBookList.filter(candidate => normalizeBookCategory(candidate.categoryId) === category);

    if (preferredBookId !== null && preferredBookId !== undefined) {
        const preferredBook = scopedBooks.find(candidate => String(candidate.id) === String(preferredBookId));
        if (preferredBook) return { book: preferredBook, maxScore: 100, candidates: [] };
    }

    if (category === null && titleParts.categoryCandidates?.length > 1) {
        return { book: null, maxScore: 0, candidates: titleParts.categoryCandidates, ambiguous: true };
    }

    const exactBook = category === null ? exactMatchCache[matchKey]
        : scopedBooks.findLast(candidate => candidate._matchKey === matchKey);
    const exactTitleCategories = new Set(scopedBooks
        .filter(candidate => candidate._regBodyNoSpace === baseNoSpace
            && (editionState !== 'positive' || candidate._editionKey === editionKey)
            && (editionState !== 'standard' || candidate._editionState === 'standard'))
        .map(candidate => normalizeBookCategory(candidate.categoryId)));
    const isExactCompatible = exactBook && (
        editionState === 'positive'
            ? exactBook._editionKey === editionKey
            : editionState === 'standard'
                ? exactBook._editionState === 'standard'
                : false
    );
    if (isExactCompatible && exactTitleCategories.size <= 1) {
        return { book: exactBook, maxScore: 100 };
    }
    const cacheKey = `${matchKey}::edition-state=${editionState}::category=${category || '*'}`;
    if (similarityCache[cacheKey] !== undefined) {
        return similarityCache[cacheKey];
    }

    const isCompatibleEdition = candidate => {
        if (editionState === 'positive') return candidate._editionKey === editionKey;
        if (editionState === 'standard') return candidate._editionState === 'standard';
        return true;
    };
    const getEditionGroup = candidate => `${normalizeBookCategory(candidate.categoryId)}::${candidate._editionKey || 'standard'}`;
    const exactBaseCandidates = scopedBooks.filter(candidate =>
        candidate._regBodyNoSpace === baseNoSpace && isCompatibleEdition(candidate)
    );

    if (exactTitleCategories.size > 1) {
        const groups = new Map(exactBaseCandidates.map(candidate => [getEditionGroup(candidate), candidate]));
        const result = { book: null, maxScore: 0, candidates: Array.from(groups.values()), ambiguous: true };
        similarityCache[cacheKey] = result;
        return result;
    }

    if (editionState === 'unknown' && exactBaseCandidates.length > 0) {
        const editionGroups = new Map();
        exactBaseCandidates.forEach(candidate => {
            if (!editionGroups.has(getEditionGroup(candidate))) editionGroups.set(getEditionGroup(candidate), candidate);
        });

        const standardCandidates = exactBaseCandidates.filter(candidate => !candidate._editionKey);
        if (standardCandidates.length > 0) {
            const result = { book: standardCandidates[standardCandidates.length - 1], maxScore: 100, candidates: [] };
            similarityCache[cacheKey] = result;
            return result;
        }

        if (editionGroups.size > 1) {
            const result = { book: null, maxScore: 0, candidates: Array.from(editionGroups.values()), ambiguous: true };
            similarityCache[cacheKey] = result;
            return result;
        }
    }

    if (exactBaseCandidates.length > 0) {
        const result = { book: exactBaseCandidates[exactBaseCandidates.length - 1], maxScore: 100, candidates: [] };
        similarityCache[cacheKey] = result;
        return result;
    }

    const bestByEdition = new Map();

    for (let i = scopedBooks.length - 1; i >= 0; i--) {
        const candidate = scopedBooks[i];
        if (!isCompatibleEdition(candidate)) continue;
        if (Math.abs(candidate._regBodyNoSpace.length - baseNoSpace.length) > Math.min(candidate._regBodyNoSpace.length, baseNoSpace.length) * 2.5) continue;

        const score = getSimilarity(candidate._regBodyOriginal, baseOriginal);
        if (score >= 85) {
            const groupKey = getEditionGroup(candidate);
            const currentBest = bestByEdition.get(groupKey);
            if (!currentBest || score > currentBest.score) bestByEdition.set(groupKey, { book: candidate, score });
        }
    }

    const matchedCategories = new Set(Array.from(bestByEdition.values(), item => normalizeBookCategory(item.book.categoryId)));
    if ((editionState === 'unknown' && bestByEdition.size > 1) || matchedCategories.size > 1) {
        const candidates = Array.from(bestByEdition.values())
            .sort((a, b) => b.score - a.score)
            .map(item => item.book);
        const result = { book: null, maxScore: 0, candidates, ambiguous: true };
        similarityCache[cacheKey] = result;
        return result;
    }

    const bestMatch = Array.from(bestByEdition.values()).sort((a, b) => b.score - a.score)[0] || null;
    const result = { book: bestMatch ? bestMatch.book : null, maxScore: bestMatch ? bestMatch.score : 0, candidates: [] };
    similarityCache[cacheKey] = result;
    return result;
}

function renderDataReferencesImpact(renderData, impact) {
    if (!renderData || renderData.skip) return false;

    if (renderData.matchedBookId !== undefined
        && renderData.matchedBookId !== null
        && impact.ids.has(String(renderData.matchedBookId))) {
        return true;
    }
    if (renderData.correctionBookId !== undefined
        && renderData.correctionBookId !== null
        && impact.ids.has(String(renderData.correctionBookId))) {
        return true;
    }
    if (renderData.siteMatchKey && impact.matchKeys.has(renderData.siteMatchKey)) return true;
    if (impact.structural && renderData.autoTitle) {
        const autoBase = getTitleMatchParts(renderData.autoTitle).baseNoSpace;
        if (impact.books.some(book => book._regBodyNoSpace === autoBase)) return true;
    }
    if (Array.isArray(renderData.matchCandidates) && renderData.matchCandidates.some(candidate => {
        return candidate && candidate.id !== undefined && impact.ids.has(String(candidate.id));
    })) {
        return true;
    }

    return impact.structural
        && renderData.titleParts
        && impact.books.some(book => isBookCompatibleWithTitleParts(book, renderData.titleParts));
}

function suppressManagedMutationRefresh() {
    suppressMutationStyleRefresh = true;
    if (suppressMutationStyleRefreshTimer) clearTimeout(suppressMutationStyleRefreshTimer);
    suppressMutationStyleRefreshTimer = setTimeout(() => {
        suppressMutationStyleRefresh = false;
        suppressMutationStyleRefreshTimer = null;
    }, 0);
}

function refreshRelatedBookElements(impact) {
    if (!impact || !isDataLoaded || !isTargetSite || !isBookMatchingEnabled()) return;

    const relatedLinks = [];
    const seenLinks = new Set();
    getGlobalTargetElements().forEach((area) => {
        const links = area.tagName === 'A' ? [area] : Array.from(area.querySelectorAll('a'));
        links.forEach((link) => {
            if (seenLinks.has(link) || !renderDataReferencesImpact(link._bmData, impact)) return;
            seenLinks.add(link);
            relatedLinks.push(link);
        });
    });

    const relatedDetails = [];
    if (globalDetailSelector) {
        document.querySelectorAll(globalDetailSelector).forEach((element) => {
            if (renderDataReferencesImpact(element._bmDetailData, impact)) relatedDetails.push(element);
        });
    }

    if (relatedLinks.length === 0 && relatedDetails.length === 0) return;
    suppressManagedMutationRefresh();
    relatedLinks.forEach(link => {
        if (impact.structural && link._bmData) link._bmData.raw = null;
        applyStyleToSingleLink(link);
    });
    relatedDetails.forEach(element => {
        if (impact.structural && element._bmDetailData) element._bmDetailData.raw = null;
        applyStyleToDetailElement(element);
    });
}

function showInfoToast(msg, isError = false) {
  let container = document.getElementById('book-manager-info-toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'book-manager-info-toast-container';
    container.style.cssText = "position:fixed; bottom:20px; right:20px; z-index:999999; display:flex; flex-direction:column; gap:10px; pointer-events:none;";
    document.body.appendChild(container);
  }
  
  const toast = document.createElement('div');
  const bgColor = isError ? '#dc3545' : '#17a2b8';
  
  toast.style.cssText = "background: " + bgColor + "; color: white; padding: 12px 35px 12px 20px; border-radius: 8px; font-size: 14px; font-weight: bold; box-shadow: 0 4px 12px rgba(0,0,0,0.3); opacity: 0; transform: translateX(20px); transition: all 0.3s ease; white-space: nowrap; pointer-events: auto; position: relative;";
  toast.innerHTML = msg;

  const closeBtn = document.createElement('span');
  closeBtn.innerHTML = "&times;";
  closeBtn.style.cssText = "position: absolute; top: 8px; right: 12px; font-size: 20px; font-weight: normal; cursor: pointer; opacity: 0.6; line-height: 1;";
  closeBtn.onmouseover = () => closeBtn.style.opacity = '1';
  closeBtn.onmouseout = () => closeBtn.style.opacity = '0.6';
  closeBtn.onclick = () => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(20px)';
      setTimeout(() => { if (toast.parentNode) toast.remove(); }, 300);
  };
  toast.appendChild(closeBtn);
  container.appendChild(toast);

  void toast.offsetWidth;
  toast.style.opacity = '1';
  toast.style.transform = 'translateX(0)';
  
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(20px)';
    setTimeout(() => { if (toast.parentNode) toast.remove(); }, 350); 
  }, 7000);
}

function showActionToast(message, allowHTML = false, undoToken = null) {
    let container = document.getElementById('book-manager-toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'book-manager-toast-container';
        container.style.cssText = "position: fixed; bottom: 120px; left: 50%; transform: translateX(-50%); z-index: 999999; display: flex; flex-direction: column; align-items: center; gap: 10px; width: max-content; max-width: calc(100vw - 32px); pointer-events: none;";
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = 'bm-action-toast';
    const text = document.createElement('span');
    text.className = 'bm-action-toast-message';
    text.setAttribute('role', 'status');
    if (allowHTML) text.innerHTML = message;
    else text.textContent = message;
    toast.appendChild(text);

    let timer;
    let busy = false;
    let dismissed = false;
    let hovered = false;
    const dismiss = () => {
        if (busy || dismissed) return;
        dismissed = true;
        clearTimeout(timer);
        void LibraryMotion.conceal(toast, { offset: -10 }).then(() => toast.remove());
    };
    const scheduleDismiss = () => {
        clearTimeout(timer);
        if (!busy && !dismissed && !hovered && !toast.contains(document.activeElement)) {
            timer = setTimeout(dismiss, undoToken ? 8000 : 5000);
        }
    };
    toast.addEventListener('mouseenter', () => { hovered = true; clearTimeout(timer); });
    toast.addEventListener('mouseleave', () => { hovered = false; scheduleDismiss(); });
    toast.addEventListener('focusin', () => clearTimeout(timer));
    toast.addEventListener('focusout', event => {
        if (!toast.contains(event.relatedTarget)) {
            clearTimeout(timer);
            if (!busy && !hovered) timer = setTimeout(dismiss, undoToken ? 8000 : 5000);
        }
    });

    if (undoToken) {
        const undoButton = document.createElement('button');
        undoButton.type = 'button';
        undoButton.className = 'bm-action-toast-undo';
        undoButton.textContent = '되돌리기';
        undoButton.onclick = event => {
            event.preventDefault();
            event.stopPropagation();
            if (busy || dismissed) return;
            busy = true;
            clearTimeout(timer);
            undoButton.disabled = true;
            undoButton.textContent = '되돌리는 중…';
            void LibraryMotion.feedback(undoButton);
            requestRuntimeResponse({ action: 'UNDO_QUICK_ACTION', undoToken }, response => {
                busy = false;
                if (response?.ok === true) {
                    dismiss();
                    showActionToast('변경 전 도서 정보로 되돌렸습니다.');
                } else {
                    undoButton.disabled = false;
                    undoButton.textContent = '되돌리기';
                    showInfoToast(escapeToastText(response?.error || '되돌리지 못했습니다. 다시 시도해주세요.'), true);
                    scheduleDismiss();
                }
            });
        };
        toast.appendChild(undoButton);
    }
    container.appendChild(toast);
    void LibraryMotion.reveal(toast, { offset: 20 });
    scheduleDismiss();
}

function escapeToastText(value) {
    const element = document.createElement('div');
    element.textContent = String(value || '');
    return element.innerHTML;
}

function showToast(book, isDelete = false, undoToken = null) {
    let typeStr = '';
    let typeColor = '';

    if (isDelete) {
        typeStr = '삭제됨';
        typeColor = '#adb5bd';
    } else if (book.type === 'exclude') {
        typeStr = '제외';
        typeColor = '#ff6b6b';
    } else if (book.type === 'incomplete') {
        typeStr = '미완';
        typeColor = '#ff922b';
    } else if (book.type === 'complete') {
        typeStr = '완결';
        typeColor = '#4dabf7';
    }

    const details = [getBookCategoryLabel(book.categoryId)];
    if (book.resolution && !isDelete) details.push(book.resolution);
    if (book.lastVol && !isDelete) details.push(book.lastVol + '권');
    if (book.missingVols && book.missingVols.length > 0 && !isDelete) {
        details.push('누락:' + book.missingVols.join(','));
    }

    const detailStr = ' <span style="color:#adb5bd; font-size:12px; font-weight:normal;">(' + details.map(escapeToastText).join(' | ') + ')</span>';
    const message = '<span style="color:' + typeColor + '; margin-right:5px;">[' + typeStr + ']</span>' + escapeToastText(book.title) + detailStr;
    showActionToast(message, true, undoToken);
}

function getBookTypeForTitle(titleStr, preferredBookId = null) {
    if (!isDataLoaded || !titleStr) return null;

    const match = findMatchingBook(getTitleMatchParts(titleStr), preferredBookId);
    return match.book ? match.book.type : null;
}

function normalizeBuzzheavierShareUrl(value) {
    try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol)
            || !['buzzheavier.com', 'www.buzzheavier.com'].includes(url.hostname)
            || url.username || url.password || url.port) return '';
        const match = url.pathname.match(/^\/([a-z0-9]{12})\/?$/i);
        return match ? `https://buzzheavier.com/${match[1]}` : '';
    } catch (_) {
        return '';
    }
}

function injectDirectDownloadButtons(allowedDLs) {
    if (!allowedDLs || allowedDLs.length === 0) return;

    let regexParts = [];
    if (allowedDLs.includes('giga')) regexParts.push('gigafile\\.(?:nu|jp)|xgf\\.nu');
    if (allowedDLs.includes('gofile')) regexParts.push('gofile\\.io');
    if (allowedDLs.includes('hk')) regexParts.push('hellkdis\\.net\\/s\\/|hellkaiv\\.net\\/s\\/');
    if (allowedDLs.includes('transfer')) regexParts.push('transfer\\.it\\/s\\/|transfer\\.it\\/t\\/'); 
    if (allowedDLs.includes('buzzheavier')) regexParts.push('buzzheavier\\.com(?::(?:80|443))?\\/');

    if (regexParts.length === 0) return;
    
    let regexStr = "(https?:\\/\\/(?:[a-zA-Z0-9-]+\\.)?(?:";
    regexStr += regexParts.join('|');
    regexStr += ")[^\\s\"'<>]+)";
    const targetRegex = new RegExp(regexStr, "i");

    function extractTargetBookTitle(element) {
        let hasTranslation = false;
        const hostname = window.location.hostname.toLowerCase();
        const shortcutSite = PRE_DEFINED_SITES.find(site => site.shortcuts
            && (hostname === site.url || hostname.endsWith(`.${site.url}`)));
        const detailSelector = globalDetailSelector || shortcutSite?.shortcuts.titleSelector;

        if (detailSelector) {
            const detailEl = document.querySelector(detailSelector);
            if (detailEl) {
                const rawText = getTitleTextContent(detailEl, 'button, .auto-dl-btn');
                if (hasTranslationEditionMarker(rawText)) hasTranslation = true;
                let title = getResolvedSiteTitle(rawText).title;
                let skip = false;
                if (!title || title.length < 1) skip = true;
                else if (!isSupportSingleCharEnabled && title.length < 2) skip = true;
                else if (isSupportSingleCharEnabled && title.length === 1 && /^[a-zA-Z0-9]$/.test(title)) skip = true;
                if (!skip) return { title: title, hasTranslation: hasTranslation, sourceText: rawText };
            }
        }

        if (shortcutSite) {
            const pageTitle = document.title.split(/\s+[>|]\s+/)[0].trim();
            return {
                title: getResolvedSiteTitle(pageTitle).title,
                hasTranslation: hasTranslationEditionMarker(pageTitle),
                sourceText: pageTitle
            };
        }

        let container = element.closest('.bsx-body, tr, li, td, .list-item, div.item, .bo_v_atc') || element.parentElement;
        if (container) {
            const rawText = getTitleTextContent(container, 'button, .auto-dl-btn')
                .replace(/탭열기|다운로드\s*링크\s*발급|복사|제외|미완|완결|삭제|검색/gi, ' ').replace(/\s+/g, ' ').trim();
            if (hasTranslationEditionMarker(rawText)) hasTranslation = true;
            let title = getResolvedSiteTitle(rawText).title;
            let skip = false;
            if (!title || title.length < 1) skip = true;
            else if (!isSupportSingleCharEnabled && title.length < 2) skip = true;
            else if (isSupportSingleCharEnabled && title.length === 1 && /^[a-zA-Z0-9]$/.test(title)) skip = true;
            if (!skip) return { title: title, hasTranslation: hasTranslation, sourceText: rawText };
        }

        let pageTitle = document.title.split(/[-|]/)[0]; 
        if (hasTranslationEditionMarker(pageTitle)) hasTranslation = true;
        return { title: getResolvedSiteTitle(pageTitle).title || "알수없는제목", hasTranslation: hasTranslation, sourceText: pageTitle };
    }

    function extractPassword(element) {
        let targets = [
            element,
            element.parentElement,
            element.parentElement ? element.parentElement.parentElement : null,
            element.closest('.bsx-body, .list-board, .bo_v_atc, td, tr, div, section')
        ];
        for (let t of targets) {
            if (!t) continue;
            let text = t.textContent || "";
            let match = text.match(/(?:비밀번호|비번|pw|pass|password|암호)[\s:;\|"'\>]*([a-zA-Z0-9]{4,})/i);
            if (match) return match[1].trim();
            
            let inputs = Array.from(t.querySelectorAll('input[type="text"], input[type="password"]'));
            let urlInputIdx = inputs.findIndex(i => targetRegex.test(i.value));
            if (urlInputIdx > -1 && urlInputIdx + 1 < inputs.length) return inputs[urlInputIdx + 1].value.trim();
        }
        return "";
    }

function createButton(insertAfterElement, url, pw, targetType, bookTitle, hasTranslation, sourceTitleText) {
        if (insertAfterElement.nextElementSibling && insertAfterElement.nextElementSibling.classList.contains('auto-dl-btn')) return;
        
        const autoBtn = document.createElement('a');
        autoBtn.href = "#";
        autoBtn.className = "auto-dl-btn";
        autoBtn.dataset.downloadUrl = url;
        
        let btnText = "⚡ 바로다운로드";
        let bgColor = "#17a2b8";
        
        if (targetType === 'HELLKDIS') bgColor = "#6f42c1"; 
        else if (targetType === 'TRANSFERIT') bgColor = "#dc3545"; 

        autoBtn.innerHTML = btnText;
        autoBtn.style.cssText = `display:inline-block; padding:3px 10px; margin-left:5px; background-color:${bgColor}; color:white; border-radius:3px; text-decoration:none; font-size:12px; font-weight:bold; cursor:pointer; vertical-align:middle; transition: background 0.2s;`;
        const restoreButton = () => {
            autoBtn.innerHTML = btnText;
            autoBtn.style.backgroundColor = bgColor;
            autoBtn.style.pointerEvents = 'auto';
        };
        
        autoBtn.onclick = (e) => {
            e.preventDefault();
            if (targetType === 'HELLKDIS' && !pw) {
                showInfoToast("⚠️ 비밀번호 자동 추출 실패. 페이지가 열리면 수동으로 입력해주세요.", true);
                try { sendRuntimeMessage({ action: "OPEN_HELLKDIS_WITH_PW", url: url, password: "" }); }
                catch(err) { showInfoToast("⚠️ 확장프로그램이 업데이트 되었습니다. 새로고침(F5) 해주세요.", true); }
                return;
            }

            autoBtn.innerHTML = "⏳ 요청 중...";
            autoBtn.style.backgroundColor = "#6c757d";
            autoBtn.style.pointerEvents = "none";
            
            const platformName = targetType === 'BUZZHEAVIER' ? 'Buzzheavier' : (targetType === 'GOFILE' ? 'Gofile' : (targetType === 'HELLKDIS' ? 'Hellkdis' : (targetType === 'TRANSFERIT' ? 'Transfer.it' : 'Gigafile')));
            showInfoToast(`🚀 ${platformName} 서버로 직접 다운로드를 요청합니다...`);
            
            try {
                const resolvedDownloadTitle = sourceTitleText ? getResolvedSiteTitle(sourceTitleText) : null;
                const effectiveBookTitle = resolvedDownloadTitle ? resolvedDownloadTitle.title || bookTitle : bookTitle;
                let downloadTitleParts = resolvedDownloadTitle
                    ? getResolvedTitleMatchParts(resolvedDownloadTitle)
                    : getTitleMatchParts(effectiveBookTitle);
                let finalTitle = effectiveBookTitle;
                const downloadEditionKeys = downloadTitleParts.editionKey ? downloadTitleParts.editionKey.split('|') : [];
                if (hasTranslation && !downloadEditionKeys.includes(TRANSLATION_EDITION_KEY)) {
                    finalTitle += "(번역판)";
                    downloadTitleParts = getTitleMatchParts(finalTitle);
                }
                const match = effectiveBookTitle
                    ? findMatchingBook(downloadTitleParts, resolvedDownloadTitle ? resolvedDownloadTitle.bookId : null)
                    : { book: null };
                let matchedBook = match && match.book ? match.book : null;
                if (match?.ambiguous) {
                    matchedBook = selectBookCategoryCandidate(match.candidates);
                    if (!matchedBook) {
                        autoBtn.innerHTML = btnText;
                        autoBtn.style.backgroundColor = bgColor;
                        autoBtn.style.pointerEvents = 'auto';
                        return;
                    }
                }
                const updateTitle = matchedBook ? matchedBook.title : finalTitle;
                const isShortcutDownload = BookShortcuts.isDownloadTrigger(autoBtn);
                const startDownload = downloadBook => {
                    const downloadTitle = downloadBook?.type === 'incomplete' ? '(미완)' + updateTitle : updateTitle;
                    const downloadFolder = buildDownloadFolder(downloadBook?.folderRule, downloadTitle);
                    const downloadRequest = {
                        action: "DOWNLOAD_" + targetType,
                        url: url,
                        password: pw,
                        title: downloadTitle,
                        downloadFolder: downloadFolder,
                        bookId: downloadBook?.id ?? null
                    };
                    if (targetType === 'BUZZHEAVIER') requestRuntimeResponse(downloadRequest, restoreButton);
                    else sendRuntimeMessage(downloadRequest);
                    if (isShortcutDownload) {
                        requestRuntimeResponse({
                            action: 'SEARCH_EVERYTHING_ON_DOWNLOAD',
                            title: updateTitle
                        }, response => {
                            if (response?.ok === false) showInfoToast('에브리띵 검색을 실행하지 못했습니다.', true);
                        });
                    }
                };
                if (isShortcutDownload) {
                    requestRuntimeResponse({
                        action: 'AUTO_UPDATE_DOWNLOAD_BOOK',
                        bookId: matchedBook ? matchedBook.id : null,
                        categoryId: matchedBook ? normalizeBookCategory(matchedBook.categoryId)
                            : typeof BookCategoryUI !== 'undefined' ? BookCategoryUI.getRegistrationCategory() : 'uncategorized',
                        title: updateTitle,
                        sourceTitle: sourceTitleText
                    }, response => {
                        if (response?.ok === false) showInfoToast('다운로드 도서 상태를 갱신하지 못했습니다.', true);
                        startDownload(response?.ok === true && response.book ? response.book : matchedBook);
                    });
                } else {
                    startDownload(matchedBook);
                }
            } catch (err) {
                showInfoToast("⚠️ 확장프로그램이 새로고침 되었습니다. 현재 페이지를 새로고침(F5) 해주세요!", true);
                if (targetType === 'BUZZHEAVIER') restoreButton();
            }

            if (targetType !== 'BUZZHEAVIER') setTimeout(restoreButton, 50000);
        };
        insertAfterElement.insertAdjacentElement('afterend', autoBtn);
    }

    document.querySelectorAll('a').forEach(link => {
        if (link.nextElementSibling && link.nextElementSibling.classList.contains('auto-dl-btn')) return;
        if (link.classList.contains('auto-dl-btn')) return;
        if (link.children.length > 2 || link.querySelector('img')) return;

        let url = "";
        if (link.href && targetRegex.test(link.href)) url = link.href;
        else {
            let textMatch = (link.textContent || "").match(targetRegex);
            if (textMatch) url = textMatch[1];
        }

        if (url) {
            let targetType = "";
            const buzzheavierUrl = allowedDLs.includes('buzzheavier') ? normalizeBuzzheavierShareUrl(url) : '';
            let isHk = url.includes('hellkdis.net/s/') || url.includes('hellkaiv.net/s/');
            if (buzzheavierUrl) { targetType = 'BUZZHEAVIER'; url = buzzheavierUrl; }
            else if (allowedDLs.includes('hk') && isHk) targetType = "HELLKDIS";
            else if (allowedDLs.includes('gofile') && url.includes('gofile.io')) targetType = "GOFILE";
            else if (allowedDLs.includes('giga') && (url.includes('gigafile') || url.includes('xgf'))) targetType = "GIGAFILE";
            else if (allowedDLs.includes('transfer') && url.includes('transfer.it')) targetType = "TRANSFERIT"; 

            if(targetType){
                let pw = extractPassword(link);
                let extracted = extractTargetBookTitle(link);
                createButton(link, url, pw, targetType, extracted.title, extracted.hasTranslation, extracted.sourceText);
            }
        }
    });

    const specialBtns = Array.from(document.querySelectorAll('a, button, span, div')).filter(el => {
        let t = el.textContent.trim();
        if (t !== '탭열기' && t !== '다운로드 링크 발급') return false;
        let hasInnerMatch = Array.from(el.children).some(child => {
            let ct = child.textContent.trim();
            return ct === '탭열기' || ct === '다운로드 링크 발급';
        });
        return !hasInnerMatch;
    });

    specialBtns.forEach(btn => {
        if (btn.nextElementSibling && btn.nextElementSibling.classList.contains('auto-dl-btn')) return;
        let container = btn.closest('.bsx-body, tr, li, td, p, div') || btn.parentElement;
        if (!container) return;

        let url = "";
        let allInputs = Array.from(container.querySelectorAll('input'));
        let foundInput = allInputs.find(i => targetRegex.test(i.value) || (i.getAttribute('value') && targetRegex.test(i.getAttribute('value'))));
        
        if (foundInput) url = foundInput.value || foundInput.getAttribute('value');
        else {
            let textMatch = container.textContent.match(targetRegex);
            if (textMatch) url = textMatch[1];
        }

        if (url) {
            let targetType = "";
            const buzzheavierUrl = allowedDLs.includes('buzzheavier') ? normalizeBuzzheavierShareUrl(url) : '';
            let isHk = url.includes('hellkdis.net/s/') || url.includes('hellkaiv.net/s/');
            if (buzzheavierUrl) { targetType = 'BUZZHEAVIER'; url = buzzheavierUrl; }
            else if (allowedDLs.includes('hk') && isHk) targetType = "HELLKDIS";
            else if (allowedDLs.includes('gofile') && url.includes('gofile.io')) targetType = "GOFILE";
            else if (allowedDLs.includes('giga') && (url.includes('gigafile') || url.includes('xgf'))) targetType = "GIGAFILE";
            else if (allowedDLs.includes('transfer') && url.includes('transfer.it')) targetType = "TRANSFERIT";

            if(targetType){
                let pw = extractPassword(btn);
                let extracted = extractTargetBookTitle(btn);
                createButton(btn, url, pw, targetType, extracted.title, extracted.hasTranslation, extracted.sourceText);
            }
        }
    });
}

function syncSiteTitleColorBadges(element) {
    if (!isBookMatchingEnabled()) return;
    const hostname = window.location.hostname;
    if (!['tcafe21.com', 'lamu.club'].some(domain => hostname === domain || hostname.endsWith(`.${domain}`))) return;

    const markers = Array.from(element.querySelectorAll('.nm-mark'));
    if (element.matches('.nm-mark')) markers.unshift(element);
    if (!markers.length) return;

    if (!siteTitleColorObserver) {
        siteTitleColorObserver = new MutationObserver(records => {
            if (!isExtensionContextValid()) {
                siteTitleColorObserver.disconnect();
                return;
            }
            const changedMarkers = new Set(records.map(record => record.target));
            changedMarkers.forEach(marker => {
                if (marker.isConnected) syncSiteTitleColorBadges(marker);
            });
        });
    }

    markers.forEach(marker => {
        siteTitleColorObserver.observe(marker, { attributes: true, attributeFilter: ['style'] });
        // 사이트의 인라인 색상은 보존하고, 실제 제목에는 CSS로 부모 스타일을 상속한다.
        const originalColor = marker.style.color;
        let badge = marker.querySelector(':scope > .bm-site-color-badge');
        if (!originalColor || /^(inherit|initial|unset|revert|revert-layer|currentcolor)$/i.test(originalColor)) {
            badge?.remove();
            delete marker.dataset.bmSiteColor;
            return;
        }

        if (!badge) {
            badge = document.createElement('span');
            badge.className = 'bm-site-color-badge';
            badge.setAttribute('role', 'img');
            // 갤러리 테마의 span 스타일보다 우선하여 뱃지 크기와 간격을 유지한다.
            badge.style.cssText = 'display:inline-block !important; width:0.65em !important; height:0.65em !important; margin:0 0.35em 0 0 !important; padding:0 !important; border:0 !important; border-radius:2px !important; vertical-align:0.02em !important; flex-shrink:0 !important;';
            marker.prepend(badge);
        }

        if (marker.dataset.bmSiteColor !== originalColor) marker.dataset.bmSiteColor = originalColor;
        if (badge.style.backgroundColor !== originalColor) {
            badge.style.setProperty('background-color', originalColor, 'important');
            const label = `사이트 원래 제목 색상: ${originalColor}`;
            badge.setAttribute('title', label);
            badge.setAttribute('aria-label', label);
        }
    });
}

function isBookMatchingEnabled() {
    return currentStorageData.matchingEnabled !== false;
}

function rememberMatchingState(element, properties, rememberTitle = false) {
    const state = element._bmMatchingOriginalState || { styles: new Map() };
    for (const property of properties) {
        if (!state.styles.has(property)) {
            state.styles.set(property, [element.style.getPropertyValue(property), element.style.getPropertyPriority(property)]);
        }
    }
    if (rememberTitle && !Object.hasOwn(state, 'title')) state.title = element.getAttribute('title');
    element._bmMatchingOriginalState = state;
    element.dataset.bmMatchingManaged = 'true';
}

function rememberMatchingTitleState(element) {
    rememberMatchingState(element, ['background-color', 'padding', 'border-radius', 'text-decoration', 'color', 'opacity', 'font-weight'], true);
}

function clearBookMatching() {
    if (applyStylesFrame) cancelAnimationFrame(applyStylesFrame);
    applyStylesFrame = null;
    document.querySelectorAll('[data-bm-matching-managed]').forEach(element => {
        const state = element._bmMatchingOriginalState;
        if (state) {
            for (const [property, [value, priority]] of state.styles) {
                if (value) element.style.setProperty(property, value, priority);
                else element.style.removeProperty(property);
            }
            if (Object.hasOwn(state, 'title')) {
                if (state.title === null) element.removeAttribute('title');
                else element.setAttribute('title', state.title);
            }
        }
        delete element._bmMatchingOriginalState;
        delete element._bmData;
        delete element._bmDetailData;
        delete element.dataset.bmMatchingManaged;
        delete element.dataset.bmTitleStyled;
        delete element.dataset.bmShouldHide;
        delete element.dataset.bmIsDetail;
    });
    document.querySelectorAll('.book-badge, .bm-quick-actions, .bm-badge-br, .bm-site-color-badge').forEach(element => element.remove());
    document.querySelectorAll('[data-bm-site-color]').forEach(element => delete element.dataset.bmSiteColor);
    siteTitleColorObserver?.disconnect();
    if (contentVolPopover) {
        flushPendingContentMissingVolSave();
        contentVolPopover.style.display = 'none';
    }
}

function setBookMatchingEnabled(value) {
    const enabled = value !== false;
    const changed = isBookMatchingEnabled() !== enabled;
    currentStorageData.matchingEnabled = enabled;
    BookMatchUI.setHidePanelMatchingEnabled(document.getElementById('bm-quick-hide-panel'), enabled);
    if (!changed) return;
    if (enabled) debouncedApplyStyles();
    else clearBookMatching();
}

function setManagedTitleStyle(target, property, value) {
    if (!target) return;
    target.style.setProperty(property, value, "important");
    target.dataset.bmTitleStyled = "true";
}

function clearManagedTitleStyles(target) {
    if (!target || target.dataset.bmTitleStyled !== "true") return false;

    target.style.removeProperty("text-decoration");
    target.style.removeProperty("color");
    target.style.removeProperty("font-weight");
    delete target.dataset.bmTitleStyled;
    return true;
}

function removeBadge(link, titleStyleTarget = link) {
    const clearedLinkStyle = clearManagedTitleStyles(link);
    const clearedTitleStyle = titleStyleTarget !== link && clearManagedTitleStyles(titleStyleTarget);

    if (clearedLinkStyle || clearedTitleStyle || link.style.textDecoration || link.style.opacity || link.querySelector(':scope > .book-badge')) {
        link.style.removeProperty("text-decoration");
        link.style.removeProperty("color");
        link.style.removeProperty("opacity");
        link.style.removeProperty("font-weight");
        link.style.removeProperty("background-color");
        link.style.removeProperty("padding");
        link.style.removeProperty("border-radius");
        link.removeAttribute("title");
        const badge = link.querySelector(':scope > .book-badge');
        if (badge) badge.remove();
    }
}

// [전면 수정] 상세페이지 누락관리 팝오버 말풍선 디자인 및 애니메이션 적용 로직
let contentVolPopover = null;
let contentMissingVolSaveTimer = null;
let pendingContentMissingVolSave = null;
let contentMissingVolSaveQueue = Promise.resolve();

function applyMissingVolUpdateToCache(update) {
    if (!update || update.bookId === undefined) return null;

    const missingVols = Array.isArray(update.missingVols) ? [...update.missingVols] : [];
    currentStorageData.missingVolsMap = {
        ...(currentStorageData.missingVolsMap || {}),
        [String(update.bookId)]: missingVols
    };
    const cachedBook = cachedBookList.find(book => areBookIdsEqual(book.id, update.bookId));
    if (cachedBook) {
        cachedBook.missingVols = missingVols;
        const impact = createBookChangeImpact();
        addBookToImpact(impact, cachedBook);
        return impact;
    }
    return null;
}

function scheduleContentMissingVolSave(bookId, missingVols) {
    pendingContentMissingVolSave = {
        bookId,
        missingVols: [...missingVols].sort((a, b) => a - b)
    };

    if (contentMissingVolSaveTimer) clearTimeout(contentMissingVolSaveTimer);
    contentMissingVolSaveTimer = setTimeout(flushPendingContentMissingVolSave, 350);
}

function flushPendingContentMissingVolSave() {
    if (contentMissingVolSaveTimer) {
        clearTimeout(contentMissingVolSaveTimer);
        contentMissingVolSaveTimer = null;
    }
    if (!pendingContentMissingVolSave) return contentMissingVolSaveQueue;

    const pending = pendingContentMissingVolSave;
    pendingContentMissingVolSave = null;

    const save = () => new Promise(resolve => {
        requestRuntimeResponse({
            action: 'UPDATE_MISSING_VOLS',
            bookId: pending.bookId,
            missingVols: pending.missingVols
        }, response => {
            resolve(!!response && response.ok === true);
        });
    });

    contentMissingVolSaveQueue = contentMissingVolSaveQueue.then(save, save);
    return contentMissingVolSaveQueue;
}

function openMissingPopoverContent(targetMatchKey, badgeElement, preferredBookId = null) {
    if (!contentVolPopover) {
        contentVolPopover = document.createElement('div');
        contentVolPopover.id = 'bm-missing-popover';
        document.body.appendChild(contentVolPopover);
        
        contentVolPopover.className = 'bm-missing-popover';

        document.addEventListener('click', (e) => {
            if (contentVolPopover && !contentVolPopover.contains(e.target) && !e.target.closest('button')) {
                flushPendingContentMissingVolSave();
                contentVolPopover.style.display = 'none';
            }
        });
    }

    flushPendingContentMissingVolSave().then(() => {
        if (!isBookMatchingEnabled()) return;
        const preferredBook = preferredBookId !== null && preferredBookId !== undefined
            ? cachedBookList.find(book => areBookIdsEqual(book.id, preferredBookId))
            : null;
        const candidates = cachedBookList.filter(book => book._matchKey === targetMatchKey);
        const categories = new Set(candidates.map(book => normalizeBookCategory(book.categoryId)));
        const dbBook = preferredBook || (categories.size <= 1 ? candidates[candidates.length - 1] : selectBookCategoryCandidate(candidates)) || null;

        if (!dbBook) {
            showInfoToast('도서 데이터가 아직 저장되지 않았습니다. 잠시 후 다시 시도해주세요.', true);
            return;
        }

        const lastVol = parseInt(dbBook.lastVol, 10);
        if (isNaN(lastVol) || lastVol <= 0) {
            showInfoToast('권수를 먼저 옵션창에서 숫자로 저장한 뒤에 이용해주세요.', true);
            return;
        }

        const missingVolSet = new Set(getBookMissingVols(dbBook, currentStorageData.missingVolsMap));

        contentVolPopover.innerHTML = BookMatchUI.missingPopoverHtml({
            ...dbBook, missingVols: [...missingVolSet]
        });
        contentVolPopover.style.cssText = BookMatchUI.missingPopoverStyle;

        const rect = badgeElement.getBoundingClientRect();
        // 버튼의 중앙 하단에 말풍선이 오도록 좌표 계산
        const topPos = rect.bottom + window.scrollY + 12; // 삼각형 높이를 고려해 여백 부여
        const leftPos = rect.left + (rect.width / 2) + window.scrollX;

        contentVolPopover.style.top = `${topPos}px`;
        contentVolPopover.style.left = `${leftPos}px`;
        contentVolPopover.style.transform = `translateX(-50%)`; // 수평 중앙 정렬 고정
        contentVolPopover.style.display = 'block';

        document.getElementById('bmClosePopoverBtn').onclick = () => {
            flushPendingContentMissingVolSave();
            contentVolPopover.style.display = 'none';
        };
        
        const volumeGrid = contentVolPopover.querySelector('.bm-vol-grid');
        volumeGrid.onclick = (event) => {
            const item = event.target.closest('.bm-vol-item');
            if (!item) return;

            const vol = parseInt(item.dataset.vol, 10);
            if (missingVolSet.has(vol)) {
                missingVolSet.delete(vol);
                item.classList.remove('missing');
                item.style.cssText = "text-align:center; padding:6px 0; font-size:12px; background:#f8f9fa; border:1px solid #dee2e6; border-radius:4px; cursor:pointer; user-select:none; color:#333; font-weight:500; transition:all 0.1s;";
            } else {
                missingVolSet.add(vol);
                item.classList.add('missing');
                item.style.cssText = "text-align:center; padding:6px 0; font-size:12px; background:#ffe3e3; border:1px solid #ffa8a8; border-radius:4px; cursor:pointer; user-select:none; color:#e03131; font-weight:500; transition:all 0.1s; text-decoration:line-through; opacity:0.8;";
            }

            item.setAttribute('aria-pressed', String(missingVolSet.has(vol)));
            const missingVols = Array.from(missingVolSet).sort((a, b) => a - b);
            const impact = applyMissingVolUpdateToCache({ bookId: dbBook.id, missingVols });
            if (impact) finalizeBookChangeImpact(impact);
            scheduleContentMissingVolSave(dbBook.id, missingVols);
        };
    });
}

window.addEventListener('pagehide', flushPendingContentMissingVolSave);

function selectBookCategoryCandidate(candidates) {
    if (!candidates?.length) return null;
    const candidateText = candidates.map((book, index) => `${index + 1}. [${getBookCategoryLabel(book.categoryId)}] ${book.title}`).join('\n');
    const answer = window.prompt(`처리할 도서 번호를 선택하세요.\n${candidateText}`, '1');
    if (answer === null) return null;
    const index = Number(answer.trim()) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= candidates.length) {
        showInfoToast('올바른 도서 번호를 입력해주세요.', true);
        return null;
    }
    return candidates[index];
}

function createQuickActions(linkData, hasBook) {
    ensureQuickUIStyles();
    const settings = typeof currentStorageData === 'undefined' ? {} : currentStorageData;
    const preferences = BookMatchUI.getQuickPreferences(settings);
    const container = document.createElement('span');
    container.className = 'bm-quick-actions';
    container.classList.toggle('bm-quick-actions--compact', preferences.compact);
    container.classList.toggle('bm-quick-actions--mini', preferences.mini);
    container.dataset.preferencesSignature = BookMatchUI.getQuickSettingsSignature(settings);
    container.style.cssText = BookMatchUI.quickActionsStyle + "display: inline-flex; margin-left: 8px;";
    if (preferences.visibility.category && typeof BookCategoryUI !== 'undefined') {
        container.appendChild(createRegistrationCategoryControl(preferences.compact));
    }

    const canCorrectTitle = hasBook || (Array.isArray(linkData.matchCandidates) && linkData.matchCandidates.length > 0);
    const buttons = BookMatchUI.quickButtons.map(button => ({
        ...button,
        display: button.action === 'correct_title' ? canCorrectTitle
            : ['delete', 'missing_vol'].includes(button.action) ? canCorrectTitle : true
    }));

    buttons.forEach(btnInfo => {
        if (btnInfo.display === false || !preferences.visibility[btnInfo.action]) return;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bm-quick-button';
        BookMatchUI.renderQuickButtonContent(btn, btnInfo, preferences.compact, '', preferences.mini);
        if (preferences.compact && typeof BookCategoryUI !== 'undefined') {
            BookCategoryUI.attachTooltip(btn, () => btn.getAttribute('aria-label'));
        }
        btn.onmouseover = () => btn.style.transform = 'translateY(-1px)';
        btn.onmouseout = () => btn.style.transform = 'translateY(0)';
        
        btn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            
            try {
                const isRegistration = ['exclude', 'incomplete', 'complete'].includes(btnInfo.action);
                const registrationCategory = typeof BookCategoryUI !== 'undefined'
                    ? BookCategoryUI.getRegistrationCategory() : 'uncategorized';
                const resolvedTitle = getResolvedQuickActionTitle(linkData, btn, isRegistration ? registrationCategory : null);
                const actionTitle = resolvedTitle.title;

                if (btnInfo.action === 'correct_title') {
                    const preferredCorrectionBookId = resolvedTitle.bookId
                        ?? linkData.matchedBookId
                        ?? null;
                    const matched = actionTitle
                        ? findMatchingBook(getResolvedTitleMatchParts(resolvedTitle), preferredCorrectionBookId)
                        : { book: null, candidates: [] };
                    let selectedBook = matched.book;
                    if (!selectedBook && Array.isArray(matched.candidates) && matched.candidates.length > 0) {
                        selectedBook = selectBookCategoryCandidate(matched.candidates);
                        if (!selectedBook) return;
                    }
                    const suggestedTitle = selectedBook ? selectedBook.title : actionTitle;
                    const inputTitle = window.prompt(
                        '정정할 제목을 입력하세요.\n빈 값으로 확인하면 저장된 정정 제목을 삭제합니다.',
                        suggestedTitle || ''
                    );
                    if (inputTitle === null || !resolvedTitle.correctionKey) return;

                    const correctedTitle = inputTitle.trim();
                    safeStorageGet({ titleCorrections: {} }, (data) => {
                        const nextCorrections = { ...((data && data.titleCorrections) || {}) };
                        const correctionCategory = selectedBook ? normalizeBookCategory(selectedBook.categoryId) : registrationCategory;
                        const correctionStorageKey = resolvedTitle.correctionKey.replace('::', `::category=${correctionCategory}::`);
                        if (correctedTitle) {
                            nextCorrections[correctionStorageKey] = {
                                correctedTitle,
                                bookId: selectedBook ? selectedBook.id : null,
                                editionKey: selectedBook ? selectedBook._editionKey || '' : '',
                                categoryId: correctionCategory
                            };
                        } else {
                            delete nextCorrections[correctionStorageKey];
                            const appliedKey = resolvedTitle.appliedCorrectionKey;
                            const applied = normalizeStoredTitleCorrection(nextCorrections[appliedKey]);
                            if (applied && (applied.categoryId === correctionCategory
                                || (applied.categoryId === null && (!applied.bookId
                                    || String(applied.bookId) === String(selectedBook?.id))))) {
                                delete nextCorrections[appliedKey];
                            }
                        }

                        const saveTitleCorrection = () => {
                            const saveStarted = safeStorageSet({ titleCorrections: nextCorrections }, (succeeded) => {
                                if (!succeeded) {
                                    showInfoToast('제목 정정 설정을 저장하지 못했습니다.', true);
                                    return;
                                }

                                titleCorrections = nextCorrections;
                                currentStorageData.titleCorrections = nextCorrections;
                                const message = correctedTitle
                                    ? '<span style="color:#74c0fc; margin-right:5px;">[제목 정정]</span>' + escapeToastText(correctedTitle)
                                    : '<span style="color:#adb5bd;">저장된 제목 정정을 삭제했습니다.</span>';
                                showActionToast(message, true);
                            });
                            if (!saveStarted) showInfoToast('제목 정정 설정을 저장하지 못했습니다.', true);
                        };

                        if (correctedTitle && selectedBook) {
                            const selectedMatchKey = selectedBook._matchKey
                                || getTitleMatchParts(selectedBook.title || '').matchKey;
                            requestRuntimeResponse({
                                action: 'CONTENT_UPDATE_BOOK',
                                bookId: selectedBook.id,
                                matchKey: selectedMatchKey,
                                changes: {
                                    title: correctedTitle,
                                    date: new Date().toISOString()
                                }
                            }, (response) => {
                                if (!response || response.ok !== true) {
                                    showInfoToast('도서 제목을 수정하지 못했습니다.', true);
                                    return;
                                }
                                saveTitleCorrection();
                            });
                        } else {
                            saveTitleCorrection();
                        }
                    });
                    return;
                }

                if (btnInfo.action === 'copy') {
                    const titleToCopy = actionTitle;
                    navigator.clipboard.writeText(titleToCopy).then(() => {
                        const copyMessage = '<span style="color:#b197fc; margin-right:5px;">[복사됨]</span>' + escapeToastText(titleToCopy);
                        showActionToast(copyMessage, true);
                        clearTimeout(btn._bmFeedbackTimer);
                        BookMatchUI.renderQuickButtonContent(btn, btnInfo, preferences.compact, 'copied', preferences.mini);
                        btn._bmFeedbackTimer = setTimeout(() => {
                            BookMatchUI.renderQuickButtonContent(btn, btnInfo, preferences.compact, '', preferences.mini);
                        }, 1500);
                    }).catch(() => {
                        showInfoToast("제목 복사에 실패했습니다.", true);
                    });
                    return;
                }

                if (btnInfo.action === 'everything_search') {
                    if (!isEverythingEnabled) {
                        showInfoToast("⚠️ [사이트 및 설정] 탭에서 '에브리띵 연결' 옵션을 먼저 체크해주세요.", true);
                        return;
                    }
                    const cleanTitle = actionTitle;
                    const everythingSearchTitle = stripEditionTagsForEverythingSearch(cleanTitle);
                    let iframe = document.getElementById('bm-everything-iframe');
                    if (!iframe) {
                        iframe = document.createElement('iframe');
                        iframe.id = 'bm-everything-iframe';
                        iframe.style.display = 'none';
                        document.body.appendChild(iframe);
                    }
                    iframe.src = "es:" + encodeURIComponent(everythingSearchTitle);
                    return;
                }

                if (btnInfo.action === 'missing_vol') {
                    const pureCleanTitle = actionTitle;
                    const targetMatchKey = getTitleMatchParts(pureCleanTitle).matchKey;
                    const matched = findMatchingBook(getResolvedTitleMatchParts(resolvedTitle), linkData.matchedBookId);
                    const targetBook = matched.book || selectBookCategoryCandidate(matched.candidates);
                    if (targetBook) openMissingPopoverContent(targetMatchKey, btn, targetBook.id);
                    return;
                }

                if (btnInfo.action === 'search' || btnInfo.action === 'ridi_preview' || btnInfo.action === 'everything_search') {
                    if (btnInfo.action === 'ridi_preview') {
                        BookMatchUI.renderQuickButtonContent(btn, btnInfo, preferences.compact, 'busy', preferences.mini);
                        btn.disabled = true;
                        setTimeout(() => { 
                            BookMatchUI.renderQuickButtonContent(btn, btnInfo, preferences.compact, '', preferences.mini);
                            btn.disabled = false;
                        }, 2500);
                    }
                    sendRuntimeMessage({
                        action: "QUICK_ACTION", 
                        type: btnInfo.action,
                        cleanTitle: btnInfo.action === 'everything_search'
                            ? stripEditionTagsForEverythingSearch(actionTitle)
                            : actionTitle,
                        useExactTitle: resolvedTitle.isCorrected
                    });
                } else {
                    const pureCleanTitle = actionTitle;
                    const titleParts = getTitleMatchParts(pureCleanTitle);
                    const targetMatchKey = titleParts.matchKey;
                    const matchingBooks = cachedBookList.filter(book => book._matchKey === targetMatchKey
                        && normalizeBookCategory(book.categoryId) === registrationCategory);
                    const hasPreferredBookId = linkData.matchedBookId !== null
                        && linkData.matchedBookId !== undefined;
                    const preferredBook = hasPreferredBookId
                        ? cachedBookList.find(book => areBookIdsEqual(book.id, linkData.matchedBookId)) || null
                        : null;
                    let existingBook = preferredBook && normalizeBookCategory(preferredBook.categoryId) === registrationCategory
                        ? preferredBook : matchingBooks[matchingBooks.length - 1] || null;
                    if (btnInfo.action === 'delete') {
                        const matched = findMatchingBook(getResolvedTitleMatchParts(resolvedTitle), linkData.matchedBookId);
                        existingBook = matched.book || selectBookCategoryCandidate(matched.candidates);
                        if (!existingBook) return;
                    }
                    const targetBookId = existingBook ? existingBook.id : null;
                    const targetCategory = btnInfo.action === 'delete'
                        ? normalizeBookCategory(existingBook.categoryId) : registrationCategory;
                    const optimisticMatchKey = existingBook && existingBook._matchKey
                        ? existingBook._matchKey
                        : targetMatchKey;
                    const canApplyOptimistically = !!targetMatchKey
                        && !!optimisticMatchKey
                        && (existingBook ? true : matchingBooks.length <= 1);
                    let optimisticResult = null;

                    if (btnInfo.action === 'delete') {
                        if (existingBook && canApplyOptimistically) {
                            optimisticResult = applyBookStoreDelta({
                                type: 'delete',
                                book: existingBook,
                                id: existingBook.id
                            }, true);
                        }
                    } else if (canApplyOptimistically) {
                        const optimisticBook = existingBook
                            ? {
                                ...getStoredBookData(existingBook),
                                type: btnInfo.action
                            }
                            : {
                                title: pureCleanTitle,
                                categoryId: targetCategory,
                                type: btnInfo.action,
                                resolution: linkData.siteRes ? linkData.siteRes + "px" : "",
                                lastVol: linkData.siteVol ? linkData.siteVol.toString() : "",
                                date: new Date().toISOString()
                            };
                        optimisticResult = applyBookStoreDelta({ type: 'upsert', book: optimisticBook }, true);
                    }

                    if (optimisticResult && optimisticResult.applied) {
                        markPendingOptimisticChange(getCategorizedBookMatchKey(optimisticMatchKey, targetCategory));
                        finalizeBookChangeImpact(optimisticResult.impact);
                    }

                    requestRuntimeResponse({
                        action: "QUICK_ACTION", 
                        type: btnInfo.action,
                        bookId: targetBookId,
                        categoryId: targetCategory,
                        cleanTitle: btnInfo.action === 'delete' && existingBook ? existingBook.title : pureCleanTitle,
                        useExactTitle: resolvedTitle.isCorrected,
                        resolution: linkData.siteRes ? linkData.siteRes + "px" : "",
                        lastVol: linkData.siteVol ? linkData.siteVol.toString() : ""
                    }, (response) => {
                        if (!response || response.ok !== true) recoverPendingOptimisticChanges(true);
                    });
                    
                }
            } catch (err) {}
        };
        container.appendChild(btn);
    });
    container.hidden = container.childElementCount === 0;
    return container;
}

function getDisplayMatchScore(maxScore) {
    return BookMatchUI.displayMatchScore(maxScore);
}

function createMatchScoreHtml(displayScore, useLightText = false) {
    return BookMatchUI.matchScoreHtml(displayScore, useLightText);
}

function getListRenderTargets(link) {
    const defaultTargets = {
        badgeTarget: link,
        actionsTarget: link,
        titleStyleTarget: link,
        usesSeparateTargets: false
    };

    if (window.location.hostname.includes('hellkaiv.net')) {
        const titleTarget = link.parentElement;
        if (titleTarget?.matches('.tbl_head01 .td_subject .bo_tit')) {
            return {
                ...defaultTargets,
                actionsTarget: titleTarget,
                usesSeparateTargets: true
            };
        }
    }

    if (!window.location.hostname.includes('chating.wiki')) return defaultTargets;

    const titleTarget = link.matches('.cw-board-item')
        ? link.querySelector(':scope > .cw-board-item__title')
        : link.closest('.cw-board-item__title');
    if (!titleTarget) return defaultTargets;

    const titleStyleTarget = titleTarget.querySelector('a.cw-material-evaluation-title-link')
        || titleTarget.querySelector('strong') || link;

    const itemTarget = link.closest('.cw-board-item');
    const tagsTarget = titleTarget.querySelector(':scope > .cw-board-item__tags')
        || itemTarget?.querySelector(':scope > .cw-board-item__tags');
    if (tagsTarget) {
        return {
            badgeTarget: titleTarget,
            actionsTarget: tagsTarget,
            titleStyleTarget,
            usesSeparateTargets: true
        };
    }

    return {
        badgeTarget: titleTarget,
        actionsTarget: titleTarget,
        titleStyleTarget,
        usesSeparateTargets: true
    };
}

function getDetailRenderTargets(detailElement) {
    const defaultTargets = {
        badgeTarget: detailElement,
        actionsTarget: detailElement,
        usesSeparateTargets: false
    };

    if (!window.location.hostname.includes('chating.wiki')) return defaultTargets;

    const articleHeader = detailElement.closest('.cw-article-header');
    const actionsTarget = articleHeader?.querySelector(':scope > .cw-article-attributes');
    if (!actionsTarget) return defaultTargets;

    return {
        badgeTarget: detailElement,
        actionsTarget,
        usesSeparateTargets: true
    };
}

function applyStyleToSingleLink(link) {
    if (!isBookMatchingEnabled()) return;
    // 핵심 방어: 이미 상세페이지 로직이 처리한 요소면 일반 링크 함수는 쳐다보지도 않고 도망감 (무한루프 차단)
    if (link.dataset.bmIsDetail === "true") return; 

    syncSiteTitleColorBadges(link);
    const renderTargets = getListRenderTargets(link);
    const badgeTarget = renderTargets.badgeTarget;
    const actionsTarget = renderTargets.actionsTarget;
    const titleStyleTarget = renderTargets.titleStyleTarget || link;
    rememberMatchingTitleState(link);
    if (titleStyleTarget !== link) rememberMatchingTitleState(titleStyleTarget);

    if (renderTargets.usesSeparateTargets) {
        link.querySelectorAll('.book-badge').forEach(badge => {
            if (badge.parentElement !== badgeTarget) badge.remove();
        });
        link.querySelectorAll('.bm-badge-br.list-br').forEach(br => br.remove());
        link.querySelectorAll('.bm-quick-actions.list-actions').forEach(actions => {
            if (actions.parentElement !== actionsTarget) actions.remove();
        });
    }

    const chatingWikiTitle = getChatingWikiListTitle(link);
    const currentRawText = chatingWikiTitle !== null ? chatingWikiTitle : link.textContent || "";
    const hasContextTranslationEdition = hasSiteTranslationEdition(link);
    
    if (!link._bmData
        || link._bmData.raw !== currentRawText
        || link._bmData.hasSiteTranslationEdition !== hasContextTranslationEdition) {
        const originalText = getPureLinkText(link);
        const resolvedTitle = getResolvedSiteTitle(originalText, hasContextTranslationEdition);
        const pureTitle = resolvedTitle.title;
        
        let skip = false;
        if (pureTitle.length < 1) skip = true;
        else if (!isSupportSingleCharEnabled && pureTitle.length < 2) skip = true;
        else if (isSupportSingleCharEnabled && pureTitle.length === 1 && /^[a-zA-Z0-9]$/.test(pureTitle)) skip = true;
        else if (/^[ㄱ-ㅎㅏ-ㅣ\s]+$/.test(pureTitle)) skip = true;
        
        if (skip) {
            link._bmData = { skip: true, raw: currentRawText, hasSiteTranslationEdition: hasContextTranslationEdition };
        } else {
            const titleParts = getResolvedTitleMatchParts(resolvedTitle);
            
            const siteResMatch = originalText.match(/(\d{3,4})\s*p(?:x)?/i);
            const siteRes = siteResMatch ? parseInt(siteResMatch[1], 10) : 0;
            
            const siteVol = getBookVolume(originalText);

            link._bmData = { skip: false, pureTitle, autoTitle: resolvedTitle.autoTitle, isTitleCorrected: resolvedTitle.isCorrected, correctionBookId: resolvedTitle.bookId, titleParts, siteBodyOriginal: titleParts.baseOriginal, siteBodyNoSpace: titleParts.baseNoSpace, siteMatchKey: titleParts.matchKey, siteRes, siteVol, raw: currentRawText, originalText, hasSiteTranslationEdition: hasContextTranslationEdition };
        }
    }

    if (link._bmData.skip) {
        removeBadge(link, titleStyleTarget);
        if (renderTargets.usesSeparateTargets) {
            badgeTarget.querySelector(':scope > .book-badge')?.remove();
            actionsTarget.querySelector(':scope > .bm-quick-actions.list-actions')?.remove();
        }
        link.dataset.bmShouldHide = "false";
        return;
    }

    const { titleParts, siteBodyOriginal, siteRes, siteVol, originalText } = link._bmData;
    const hostname = window.location.hostname;
    const isTcafeSite = hostname.includes('lamu') || hostname.includes('tcafe') || hostname.includes('tcafed');
    const tcafeRow = isTcafeSite ? link.closest('tr') : null;
    const isChatingWikiSite = hostname.includes('chating.wiki');
    const chatingWikiItem = isChatingWikiSite ? link.closest('.cw-board-item') : null;
    const chatingWikiTagText = isChatingWikiSite
        ? Array.from((chatingWikiItem || link).querySelectorAll('.cw-board-item__tags > i:not([data-kind])')).map(tag => tag.textContent || '').join(' ')
        : '';
    const translationText = tcafeRow
        ? tcafeRow.textContent || ''
        : isChatingWikiSite
            ? `${originalText || ''} ${chatingWikiItem?.dataset.attributes || ''} ${chatingWikiTagText}`
            : originalText || '';
    const hasTranslationTag = link._bmData.hasSiteTranslationEdition || hasTranslationEditionMarker(translationText);
    const match = findMatchingBook(titleParts, link._bmData.correctionBookId);
    const book = match.book;
    const maxScore = match.maxScore;
    link._bmData.matchCandidates = match.candidates || [];
    link._bmData.matchedBookId = book ? book.id : null;
    
    const presentation = BookMatchUI.getPresentation(book, siteRes, siteVol, maxScore);
    const badgeStyle = presentation.style;
    const newBadgeHTML = presentation.html;
    const shouldHide = !match.ambiguous && BookMatchUI.shouldHidePost({
        book, score: maxScore, siteRes, siteVol, translated: hasTranslationTag,
        forceTranslationHide: isChatingWikiSite && link._bmData.hasSiteTranslationEdition
    }, {
        hideExclude: isHideExclude, hideComplete: isHideComplete,
        hideIncomplete: isHideIncomplete, hideTranslate: isHideTranslate, hideNew: isHideNew
    });

    if (book) {
        clearManagedTitleStyles(link);
        if (titleStyleTarget !== link) clearManagedTitleStyles(titleStyleTarget);
        ['background-color', 'padding', 'border-radius', 'text-decoration', 'color', 'opacity', 'font-weight'].forEach(property => link.style.removeProperty(property));
        Object.entries(presentation.titleStyles).forEach(([property, value]) => {
            if (property === 'opacity') link.style.setProperty(property, value, 'important');
            else setManagedTitleStyle(titleStyleTarget, property, value);
        });
        if (book.type === 'exclude') link.setAttribute('title', `[제외됨] ${book.title} (매칭률: ${presentation.score}%)`);
        else if (book.type === 'incomplete') link.setAttribute('title', `[미완] ${book.title} (${presentation.score}%)`);
        else if (book.type === 'complete') link.setAttribute('title', `[완결] ${book.title} (${presentation.score}%)`);
    } else {
        removeBadge(link, titleStyleTarget);
    }

    // 뱃지 지울 때 직계 요소(:scope >)만 탐색하여 부모/자식 뱃지를 서로 오해하는 것을 방지
    const existingBadge = badgeTarget.querySelector(':scope > .book-badge');
    if (newBadgeHTML) {
        const existingSharedActions = renderTargets.usesSeparateTargets && actionsTarget === badgeTarget
            ? actionsTarget.querySelector(':scope > .bm-quick-actions.list-actions')
            : null;
        const badgeAnchor = renderTargets.usesSeparateTargets && actionsTarget.parentElement === badgeTarget
            ? actionsTarget
            : existingSharedActions;
        const shouldMoveBadge = existingBadge && badgeAnchor && existingBadge.nextElementSibling !== badgeAnchor;
        if (!existingBadge || existingBadge.dataset.html !== newBadgeHTML || shouldMoveBadge) {
            let badge = existingBadge;
            if (!badge || badge.dataset.html !== newBadgeHTML) {
                if (badge) badge.remove();
                badge = document.createElement('span');
                badge.className = 'book-badge';
                badge.style.cssText = badgeStyle;
                badge.innerHTML = newBadgeHTML;
                badge.dataset.html = newBadgeHTML;
            }

            if (badgeAnchor) badgeTarget.insertBefore(badge, badgeAnchor);
            else badgeTarget.appendChild(badge);
            
            // 기존에 있던 줄바꿈과 퀵버튼을 뱃지 뒤로 밀어내어 순서가 꼬이는 현상 완벽 해결
            if (!renderTargets.usesSeparateTargets) {
                const existingBr = link.querySelector(':scope > .bm-badge-br.list-br');
                const existingActions = link.querySelector(':scope > .bm-quick-actions.list-actions');
                if (existingBr) link.appendChild(existingBr);
                if (existingActions) link.appendChild(existingActions);
            }
        }
    } else if (existingBadge) {
        existingBadge.remove();
    }

    // 리스트 퀵 버튼 렌더링 (데이터가 없어도 표기하되, 작성자명 등 오작동 요소는 필터링)
    const isLikelyTitle = chatingWikiTitle !== null || !!newBadgeHTML || siteRes > 0 || siteVol > 0 || siteBodyOriginal.length > 3;
    if (isShowListQuickBtn && isLikelyTitle && isAllowedBoard) {
        let existingBr = renderTargets.usesSeparateTargets ? null : actionsTarget.querySelector(':scope > .bm-badge-br.list-br');
        let existingActions = actionsTarget.querySelector(':scope > .bm-quick-actions.list-actions');
        
        const hasBook = !!book;
        const matchSignature = `${book?.id ?? ''}:${(match.candidates || []).map(candidate => `${candidate.id}/${normalizeBookCategory(candidate.categoryId)}`).join(',')}`;
        const hasTitleChanged = chatingWikiTitle !== null && existingActions?.dataset.titleSignature !== link._bmData.raw;
        const preferencesSignature = BookMatchUI.getQuickSettingsSignature(typeof currentStorageData === 'undefined' ? {} : currentStorageData);

        if (!existingActions || existingActions.dataset.hasBook !== String(hasBook) || hasTitleChanged
            || existingActions.dataset.matchSignature !== matchSignature
            || existingActions.dataset.preferencesSignature !== preferencesSignature) {
            if (existingBr) existingBr.remove();
            if (existingActions) existingActions.remove();

            const actions = createQuickActions(link._bmData, hasBook);
            if (!renderTargets.usesSeparateTargets && !actions.hidden) {
                const br = document.createElement('br');
                br.className = 'bm-badge-br list-br';
                actionsTarget.appendChild(br);
            }

            actions.classList.add('list-actions');
            actions.dataset.hasBook = String(hasBook);
            actions.dataset.matchSignature = matchSignature;
            if (chatingWikiTitle !== null) actions.dataset.titleSignature = link._bmData.raw;
            actions.style.marginLeft = "0";
            actions.style.marginTop = "4px";
            actions.style.display = renderTargets.usesSeparateTargets ? "flex" : "inline-flex";
            actionsTarget.appendChild(actions);
        }

        if (renderTargets.usesSeparateTargets) {
            existingActions = actionsTarget.querySelector(':scope > .bm-quick-actions.list-actions');
            if (existingActions) {
                if (isChatingWikiSite) {
                    rememberMatchingState(actionsTarget, ['display', 'flex-wrap']);
                    actionsTarget.style.setProperty("display", "flex", "important");
                    actionsTarget.style.setProperty("flex-wrap", "wrap", "important");
                }
                existingActions.style.display = "flex";
                existingActions.style.width = "100%";
                existingActions.style.minWidth = "0";
                existingActions.style.setProperty("flex", "0 0 100%", "important");
                existingActions.style.boxSizing = "border-box";
                existingActions.style.flexWrap = "wrap";
                existingActions.style.overflowX = "visible";
            }
        }
    } else {
        // 옵션이 꺼져있거나, 잘못된 요소로 판단되었을 때 퀵버튼 제거
        let existingBr = renderTargets.usesSeparateTargets ? null : actionsTarget.querySelector(':scope > .bm-badge-br.list-br');
        let existingActions = actionsTarget.querySelector(':scope > .bm-quick-actions.list-actions');
        if (existingBr) existingBr.remove();
        if (existingActions) existingActions.remove();
    }

    // 게시물 숨김 처리 적용
    if (globalHideSelector) {
        const parentEl = link.closest(globalHideSelector);
        if (parentEl) {
            if (shouldHide) {
                rememberMatchingState(parentEl, ['display']);
                link.dataset.bmShouldHide = "true";
                parentEl.style.setProperty("display", "none", "important");
            } else {
                link.dataset.bmShouldHide = "false";
                // 동일 부모 요소 내에 숨김을 요구하는 다른 링크가 없을 때만 숨김 해제
                const siblingHiders = parentEl.querySelectorAll('[data-bm-should-hide="true"]');
                if (siblingHiders.length === 0 && parentEl.style.display === "none") {
                    parentEl.style.removeProperty("display");
                }
            }
        }
    }
}

function applyStyleToDetailElement(el) {
    if (!isBookMatchingEnabled()) return;
    rememberMatchingTitleState(el);
    // 핵심 방어 마커 부착: 내가 상세페이지 로직으로 찜했으니 단일 링크 로직은 건들지 마라 선언
    el.dataset.bmIsDetail = "true"; 

    syncSiteTitleColorBadges(el);
    const renderTargets = getDetailRenderTargets(el);
    const badgeTarget = renderTargets.badgeTarget;
    const actionsTarget = renderTargets.actionsTarget;

    if (renderTargets.usesSeparateTargets) {
        el.querySelector(':scope > .bm-badge-br')?.remove();
        el.querySelector(':scope > .bm-quick-actions')?.remove();
    }
    
    const currentRawText = el.textContent || "";
    
    if (!el._bmDetailData || el._bmDetailData.raw !== currentRawText) {
        const originalText = getPureLinkText(el);
        const resolvedTitle = getResolvedSiteTitle(originalText);
        const pureTitle = resolvedTitle.title;
        
        let skip = false;
        if (pureTitle.length < 1) skip = true;
        else if (!isSupportSingleCharEnabled && pureTitle.length < 2) skip = true;
        else if (isSupportSingleCharEnabled && pureTitle.length === 1 && /^[a-zA-Z0-9]$/.test(pureTitle)) skip = true;
        else if (/^[ㄱ-ㅎㅏ-ㅣ\s]+$/.test(pureTitle)) skip = true;

        if (skip) {
            el._bmDetailData = { skip: true, raw: currentRawText };
        } else {
            const titleParts = getResolvedTitleMatchParts(resolvedTitle);
            
            const siteResMatch = originalText.match(/(\d{3,4})\s*p(?:x)?/i);
            const siteRes = siteResMatch ? parseInt(siteResMatch[1], 10) : 0;
            
            const siteVol = getBookVolume(originalText);

            el._bmDetailData = { skip: false, pureTitle, autoTitle: resolvedTitle.autoTitle, isTitleCorrected: resolvedTitle.isCorrected, correctionBookId: resolvedTitle.bookId, titleParts, siteBodyOriginal: titleParts.baseOriginal, siteBodyNoSpace: titleParts.baseNoSpace, siteMatchKey: titleParts.matchKey, siteRes, siteVol, raw: currentRawText, originalText };
        }
    }

    if (el._bmDetailData.skip) {
        removeBadge(el);
        const act = actionsTarget.querySelector(':scope > .bm-quick-actions'); // 직계만 탐색
        if (act) act.remove(); 
        const bbr = renderTargets.usesSeparateTargets ? null : actionsTarget.querySelector(':scope > .bm-badge-br'); // 직계만 탐색
        if (bbr) bbr.remove();
        return;
    }

    rememberMatchingState(el, ['white-space', 'overflow', 'text-overflow', 'word-break', 'height', 'line-height', 'margin-bottom', 'display']);
    el.style.setProperty("white-space", "normal", "important");
    el.style.setProperty("overflow", "visible", "important");
    el.style.setProperty("text-overflow", "clip", "important");
    el.style.setProperty("word-break", "break-all", "important");
    el.style.setProperty("height", "auto", "important");
    el.style.setProperty("line-height", "1");
    el.style.setProperty("margin-bottom", "10px", "important"); 
    
    if (window.getComputedStyle(el).display === 'inline') {
        el.style.setProperty("display", "inline-block", "important");
    }

    const { titleParts, siteRes, siteVol } = el._bmDetailData;
    const match = findMatchingBook(titleParts, el._bmDetailData.correctionBookId);
    const book = match.book;
    const maxScore = match.maxScore;
    el._bmDetailData.matchCandidates = match.candidates || [];
    el._bmDetailData.matchedBookId = book ? book.id : null;
    
    const presentation = BookMatchUI.getPresentation(book, siteRes, siteVol, maxScore, true);
    const badgeStyle = presentation.style;
    const newBadgeHTML = presentation.html;

    if (book) {
        el.setAttribute('title', '등록된 책 제목: ' + book.title);
        ['background-color', 'padding', 'border-radius', 'text-decoration', 'color', 'opacity', 'font-weight'].forEach(property => el.style.removeProperty(property));
        Object.entries(presentation.titleStyles).forEach(([property, value]) => el.style.setProperty(property, value, 'important'));
    } else {
        el.setAttribute('title', '추출된 책 제목: ' + el._bmDetailData.pureTitle);
        removeBadge(el);
    }

    // 직계 자손(:scope >)만 탐색하도록 교체! (엄한 자식 뱃지를 지우는 대참사 방지)
    let existingBadge = badgeTarget.querySelector(':scope > .book-badge');
    let existingBr = renderTargets.usesSeparateTargets ? null : actionsTarget.querySelector(':scope > .bm-badge-br');
    let existingActions = actionsTarget.querySelector(':scope > .bm-quick-actions');

    const needsBadgeUpdate = newBadgeHTML && (!existingBadge || existingBadge.dataset.html !== newBadgeHTML);
    const needsBadgeRemoval = !newBadgeHTML && existingBadge;
    const matchSignature = `${book?.id ?? ''}:${(match.candidates || []).map(candidate => `${candidate.id}/${normalizeBookCategory(candidate.categoryId)}`).join(',')}`;
    const preferencesSignature = BookMatchUI.getQuickSettingsSignature(typeof currentStorageData === 'undefined' ? {} : currentStorageData);
    const needsActionsUpdate = isAllowedBoard ? (!existingActions || existingActions.dataset.hasBook !== String(!!book)
        || existingActions.dataset.matchSignature !== matchSignature
        || existingActions.dataset.preferencesSignature !== preferencesSignature) : !!existingActions;
    const needsBr = renderTargets.usesSeparateTargets ? false : (isAllowedBoard && !existingActions?.hidden ? !existingBr : !!existingBr);

    // 변경 사항이 하나라도 있을 때만 기존 요소를 뜯어내고 다시 그립니다
    if (needsBadgeUpdate || needsBadgeRemoval || needsActionsUpdate || needsBr) {
        if (existingBadge) existingBadge.remove();
        if (existingBr) existingBr.remove();
        if (existingActions) existingActions.remove();

        if (newBadgeHTML) {
            const badge = document.createElement('span');
            badge.className = 'book-badge';
            badge.style.cssText = badgeStyle;
            badge.innerHTML = newBadgeHTML;
            badge.dataset.html = newBadgeHTML;
            badgeTarget.appendChild(badge);
        }

        if (isAllowedBoard) {
            const actions = createQuickActions(el._bmDetailData, !!book);
            if (!renderTargets.usesSeparateTargets && !actions.hidden) {
                const br = document.createElement('br');
                br.className = 'bm-badge-br';
                actionsTarget.appendChild(br);
            }

            actions.dataset.hasBook = !!book;
            actions.dataset.matchSignature = matchSignature;
            actions.style.marginLeft = "0";
            actions.style.marginTop = "5px";
            actionsTarget.appendChild(actions);
        }
    }

    if (renderTargets.usesSeparateTargets) {
        existingActions = actionsTarget.querySelector(':scope > .bm-quick-actions');
        if (existingActions) {
            actionsTarget.style.setProperty("display", "flex", "important");
            actionsTarget.style.setProperty("flex-wrap", "wrap", "important");
            existingActions.style.display = "flex";
            existingActions.style.width = "100%";
            existingActions.style.minWidth = "0";
            existingActions.style.setProperty("flex", "0 0 100%", "important");
            existingActions.style.boxSizing = "border-box";
            existingActions.style.flexWrap = "wrap";
            existingActions.style.overflowX = "visible";
        }
    }

    const hostname = window.location.hostname;
    if (hostname.includes('tcafe') || hostname.includes('tcafed')) {
        let downloadArea = null;
        const dlLink = document.querySelector('a[href*="download.php?bo_table="]');
        if (dlLink) {
            downloadArea = dlLink.closest('.well, #bo_v_file, .view-attach') || dlLink.parentElement;
        } else {
            downloadArea = document.querySelector('.well');
        }

        if (downloadArea && downloadArea.dataset.moved !== 'true') {
            downloadArea.dataset.moved = 'true'; 
            downloadArea.style.marginTop = '15px';
            downloadArea.style.display = 'block';
            downloadArea.style.clear = 'both'; 
            if (el.parentNode) {
                el.parentNode.insertBefore(downloadArea, el.nextSibling);
            }
        }
    }
}

let applyStylesTimer = null;
let applyStylesFrame = null;

function debouncedApplyStyles() {
    if (applyStylesTimer) clearTimeout(applyStylesTimer);
    applyStylesTimer = setTimeout(() => { applyStyles(); }, 10); 
}

function applyStyles() {
  if (!isExtensionContextValid() || !isDataLoaded || !isTargetSite) return;

  const hostname = window.location.hostname;
  
  // ▼▼▼ 여기에 customJS 실행 코드 추가 (화면이 바뀔 때마다 감지하여 실행) ▼▼▼
  const currentConfig = PRE_DEFINED_SITES.find(s => hostname.includes(s.url));
  if (currentConfig && typeof currentConfig.customJS === 'function') {
      try { currentConfig.customJS(); } catch (err) {}
  }
  // ▲▲▲ 추가 끝 ▲▲▲

  if (globalAllowedDLs.length > 0) injectDirectDownloadButtons(globalAllowedDLs);

  // tcafe21.com 보드 필터 적용 대상인 경우 4번째 td(작성자)를 5번째 td(날짜) 위로 이동
  if (hostname.includes('chating.wiki') && isAllowedBoard) {
      const materials = document.querySelector('.cw-article-materials');
      const articleBody = document.querySelector('.cw-article-body');

      if (materials && articleBody?.parentNode && articleBody.previousElementSibling !== materials) {
          articleBody.parentNode.insertBefore(materials, articleBody);
      }
  }

  if (hostname.includes('lamu.club') && isAllowedBoard) {
      const materials = document.querySelector('.well');
      const articleBody = document.querySelector('.panel.panel-default.view-head');

      if (materials && articleBody?.parentNode && articleBody.previousElementSibling !== materials) {
          articleBody.parentNode.insertBefore(materials, articleBody);
      }
  }

  if ((hostname.includes("tcafe") || hostname.includes("tcafed")) && isAllowedBoard) {
      document.querySelectorAll('#fboardlist table tbody tr').forEach(tr => {
          const td4 = tr.querySelector('td:nth-child(4)');
          const td5 = tr.querySelector('td:nth-child(5)');
          const td6 = tr.querySelector('td:nth-child(6)');
          const td7 = tr.querySelector('td:nth-child(7)');
          
          if (td4 && td5 && !tr.dataset.authorMoved) {
              const authorDiv = document.createElement('div');
              const authorText = td4.textContent.trim();
              console.log('작성자명:', authorText); // 작성자명 로그 추가
              if (authorText === '익명') {
                  authorDiv.innerHTML = '';
              } else if (authorText === '운영자') {
                  authorDiv.innerHTML = '';
              } else {
                  const views = td6 ? td6.textContent.trim() : '0';
                  const recs = td7 ? td7.textContent.trim() : '0';
                  authorDiv.innerHTML = `${td4.innerHTML} / ${views} / ${recs}`;
              }
              
              authorDiv.style.fontSize = "11px";
              authorDiv.style.color = "#868e96";
              authorDiv.style.marginBottom = "2px";
              td5.insertBefore(authorDiv, td5.firstChild);
              tr.dataset.authorMoved = "true"; // 중복 이동 방지
          }
      });
  }

  if (globalDetailSelector && isBookMatchingEnabled()) {
      const detailEls = document.querySelectorAll(globalDetailSelector);
      for(let i=0; i<detailEls.length; i++) applyStyleToDetailElement(detailEls[i]);
  }

  const targetAreas = isBookMatchingEnabled() ? getGlobalTargetElements() : [];
  let allLinks = [];

  targetAreas.forEach(area => {
    if (area.tagName === 'A') allLinks.push(area);
    else {
        const links = area.querySelectorAll('a');
        for (let i = 0; i < links.length; i++) {
            const link = links[i];
            if (globalTargetSelector === 'a' && link.closest('header, footer, nav, #navbar, #navFooter, .header, .footer, #nav-main')) continue;
            allLinks.push(link);
        }
    }
  });

  allLinks = [...new Set(allLinks)];
  if (applyStylesFrame) cancelAnimationFrame(applyStylesFrame);

  processUselessComments();

  let index = 0;
  const maxOpsPerFrame = 30000;
  let currentBookCount = Math.max(1, cachedBookList.length);
  const chunkSize = Math.max(10, Math.floor(maxOpsPerFrame / currentBookCount)); 

    function processChunk() {
        if (!isBookMatchingEnabled()) return;
        const end = Math.min(index + chunkSize, allLinks.length);
        for (; index < end; index++) applyStyleToSingleLink(allLinks[index]);
        if (index < allLinks.length) applyStylesFrame = requestAnimationFrame(processChunk);
    }
    applyStylesFrame = isBookMatchingEnabled() ? requestAnimationFrame(processChunk) : null;

    if (document.readyState === 'complete' && globalBoardJS2) {
        try {
            globalBoardJS2();
        } catch (err) {}
    }

}

function generateOptimalSelector(el) {
    if (!el) return '';
    if (el.nodeType === 3) el = el.parentElement; 
    const classes = Array.from(el.classList).filter(c => !['hover','active','focus'].includes(c));
    if (classes.length > 0) return el.tagName.toLowerCase() + '.' + classes.join('.');
    return el.tagName.toLowerCase();
}

const bookStoreTokenBeforeInitialLoad = lastBookStoreToken;
loadInitialContentData((data, usedLegacyBookList, markerTokenBeforeBooks) => {
    const initialMarkerToken = getBookStoreToken(data.bookStoreChange);
    const initialRevision = normalizeBookStoreRevision(data.bookStoreRevision);
    const markerChangedDuringLoad = markerTokenBeforeBooks !== initialMarkerToken
        || bookStoreTokenBeforeInitialLoad !== lastBookStoreToken
        || (lastBookStoreToken !== null && initialMarkerToken !== lastBookStoreToken)
        || (lastBookStoreRevision !== null && initialRevision !== lastBookStoreRevision);
    initDataCache(data);
    if (markerChangedDuringLoad) reloadBookListFromSource();
    else if (usedLegacyBookList) scheduleBookListReloadRetry();

    if (isTargetSite) {
        const initPanel = () => {
            injectQuickHidePanel();
            updateQuickHidePanel();
            if (document.readyState === 'complete' && globalBoardJS2) {
                try {
                    globalBoardJS2();
                } catch (err) {}
                return;
            }

            window.addEventListener(
                'load',
                () => {
                    if (!globalBoardJS2) return;
                    try {
                        globalBoardJS2();
                    } catch (err) {}
                },
                { once: true }
            );
        };
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initPanel);
        } else {
            initPanel();
        }

        let fixStyle = document.getElementById('bm-custom-style');
        if (!fixStyle) {
            fixStyle = document.createElement('style');
            fixStyle.id = 'bm-custom-style';
            document.head.appendChild(fixStyle);
        }
        let styleContent = ".list-subject > div[style*=\"float:left\"], .list-subject > div[style*=\"float: left\"] { position: relative !important; z-index: 10 !important; } .list-subject a.ellipsis { position: relative !important; z-index: 1 !important; }";
        if (globalSiteCss) styleContent += "\n" + globalSiteCss;
        if (globalCustomCss && isAllowedBoard) styleContent += "\n" + globalCustomCss;
        if (globalBoardCss2) styleContent += "\n" + globalBoardCss2;
        if (globalThemeCss && isAllowedBoard && isCustomThemeEnabled) styleContent += "\n" + globalThemeCss;
        if (isShowListQuickBtnHover) styleContent += "\n.bm-quick-actions.list-actions { opacity: 0 !important; visibility: hidden !important; transition: opacity 0.2s, visibility 0.2s; }\na:hover .bm-quick-actions.list-actions, td:hover .bm-quick-actions.list-actions, li:hover .bm-quick-actions.list-actions, div.list-item:hover .bm-quick-actions.list-actions, .cw-board-item:hover .bm-quick-actions.list-actions { opacity: 1 !important; visibility: visible !important; }";
        fixStyle.textContent = styleContent;

        applyStyles();
        
        new MutationObserver(() => {
            if (!isExtensionContextValid()) return;
            if (suppressMutationStyleRefresh) return;
            debouncedApplyStyles(); 
        }).observe(document.body, { childList: true, subtree: true });

        installRightClickedContextCapture();

        const config = PRE_DEFINED_SITES.find(site => window.location.hostname.includes(site.url));
        if (config && config.thumbSelector && (config.getHighResUrl || config.getHighResUrlAsync)) {
            const hoverContainer = getOrCreateHoverContainer();
            const previewImg = document.getElementById('book-manager-hover-img');
            const hoverSpinner = document.getElementById('book-manager-hover-spinner'); 

            let hoverTimer = null;
            let currentThumb = null;

            document.addEventListener('mouseover', async (e) => {
                const thumb = e.target.closest(config.thumbSelector);
                if (!thumb || thumb.tagName !== 'IMG') return;
                if (config.selector && !thumb.closest(config.selector)) return;
                if (config.excludeThumbSelector && config.excludeThumbSelector && thumb.closest(config.excludeThumbSelector)) return;
                
                currentThumb = thumb;
                if (thumb.dataset.isHighResReplaced === "true") {
                    previewImg.src = thumb.src;
                    previewImg.style.filter = "none";
                    hoverContainer.style.display = 'block';
                    hoverSpinner.style.display = 'none';
                    return;
                }

                previewImg.src = thumb.src;
                previewImg.style.filter = "blur(8px)";
                hoverContainer.style.display = 'block';
                hoverSpinner.style.display = 'block'; 

                if (hoverTimer) clearTimeout(hoverTimer);

                let highResSrc = "";
                if (config.getHighResUrlAsync) highResSrc = await config.getHighResUrlAsync(thumb);
                else if (config.getHighResUrl) highResSrc = config.getHighResUrl(thumb.src);

                if (!highResSrc || currentThumb !== thumb) {
                    if (currentThumb === thumb) hoverSpinner.style.display = 'none';
                    return;
                }

                hoverTimer = setTimeout(() => {
                    const tempImg = new Image();
                    tempImg.src = highResSrc;
                    tempImg.onload = () => {
                        if (currentThumb === thumb) {
                            previewImg.src = highResSrc;
                            previewImg.style.filter = "none"; 
                            hoverSpinner.style.display = 'none'; 
                            thumb.src = highResSrc;
                            thumb.dataset.isHighResReplaced = "true"; 
                        }
                    };
                    tempImg.onerror = () => {
                        if (currentThumb === thumb) hoverSpinner.style.display = 'none';
                    };
                }, 50); 
            });

            document.addEventListener('mousemove', (e) => {
                if (hoverContainer.style.display === 'block') {
                    let x = e.clientX + 15, y = e.clientY + 15;
                    const rect = hoverContainer.getBoundingClientRect();
                    const w = rect.width || 350, h = rect.height || 500;
                    if (x + w > window.innerWidth) x = e.clientX - w - 10;
                    if (y + h > window.innerHeight) y = window.innerHeight - h - 10;
                    hoverContainer.style.left = x + 'px';
                    hoverContainer.style.top = y + 'px';
                }
            });

            document.addEventListener('mouseout', (e) => {
                const thumb = e.target.closest(config.thumbSelector);
                if (thumb) { 
                    if (hoverTimer) clearTimeout(hoverTimer);
                    currentThumb = null;
                    hoverContainer.style.display = 'none'; 
                    previewImg.src = ''; 
                    previewImg.style.filter = "none";
                    hoverSpinner.style.display = 'none'; 
                }
            });
        }
    }
});

function formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function updateDownloadUI(downloads) {
    let container = document.getElementById('book-manager-dl-overlay');
    if (!downloads || downloads.length === 0) {
        if (container) container.style.display = 'none';
        return;
    }

    if (!container) {
        container = document.createElement('div');
        container.id = 'book-manager-dl-overlay';
        container.style.cssText = "position: fixed; bottom: 20px; left: 20px; z-index: 9999999; background: rgba(33, 37, 41, 0.95); color: white; padding: 15px; border-radius: 10px; box-shadow: 0 8px 20px rgba(0,0,0,0.3); width: 320px; max-height: 400px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; font-family: sans-serif;";
        document.body.appendChild(container);
    }
    
    container.style.display = 'flex';
    container.innerHTML = `<div style="font-weight:bold; font-size:13px; border-bottom:1px solid #495057; padding-bottom:8px; margin-bottom:4px;">⬇️ 다운로드 현황 (${downloads.length}개)</div>`;

    downloads.forEach(dl => {
        let percent = dl.totalBytes > 0 ? Math.round((dl.bytesReceived / dl.totalBytes) * 100) : 0;
        let speedStr = dl.speed > 0 ? `${formatBytes(dl.speed)}/s` : "대기 중...";
        let sizeStr = dl.totalBytes > 0 ? `${formatBytes(dl.bytesReceived)} / ${formatBytes(dl.totalBytes)}` : formatBytes(dl.bytesReceived);
        
        let itemHtml = `
            <div style="display:flex; flex-direction:column; gap:6px;">
                <div style="display:flex; justify-content:space-between; font-size:12px;">
                    <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:200px; font-weight:500;" title="${dl.filename}">${dl.filename}</span>
                    <span style="color:#ffc107; font-weight:bold;">${percent}%</span>
                </div>
                <div style="width:100%; background:#495057; height:6px; border-radius:3px; overflow:hidden;">
                    <div style="width:${percent}%; background:#20c997; height:100%; transition:width 0.3s ease;"></div>
                </div>
                <div style="display:flex; justify-content:space-between; font-size:11px; color:#ced4da;">
                    <span>${sizeStr}</span>
                    <span>${speedStr}</span>
                </div>
            </div>
        `;
        container.insertAdjacentHTML('beforeend', itemHtml);
    });
}

function handleDownloadProgress(downloads) {
    updateDownloadUI(isDownloadUIEnabled ? downloads : []);
}

try {
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (!isExtensionContextValid()) return;
      if (request.action === 'GET_RIGHT_CLICK_CONTEXT') {
          const context = getCurrentRightClickedContext();
          sendResponse(context ? { ok: true, ...context } : { ok: false });
          return;
      }
      if (request.action === "GET_AND_REGISTER_SELECTOR") {
          const host = window.location.hostname.replace(/^www\./, '');
          const selector = generateOptimalSelector(lastRightClickedElement);
          
          if(!selector) {
              showInfoToast("❌ 요소 선택자를 추출할 수 없습니다.", true);
              return;
          }
          
          safeStorageGet({ allowedSites: [] }, (data) => {
              let sites = Array.isArray(data.allowedSites) ? data.allowedSites : [];
              let existing = sites.find(s => (typeof s === 'string' ? s : s.url) === host);
              
              if (existing) {
                  if (typeof existing === 'string') existing = { url: existing, detailSelector: selector };
                  else {
                      existing.detailSelector = selector;
                      delete existing.selector; 
                  }
                  sites = sites.map(s => (typeof s === 'string' ? s : s.url) === host ? existing : s);
              } else {
                  sites.push({ url: host, detailSelector: selector });
              }
              
              safeStorageSet({ allowedSites: sites }, () => {
                  showInfoToast(`✅ [${host}] 상세페이지 제목이 등록되었습니다.<br><span style='font-size:12px; color:#ddd;'>추출: ${selector}</span>`);
                  setTimeout(() => window.location.reload(), 1500); 
              });
          });
      } else if (request.action === "SHOW_TOAST" && request.book) {
          showToast(request.book, request.isDelete, request.undoToken);
      } else if (request.action === "SHOW_INFO_TOAST") {
          showInfoToast(request.msg, request.isError);
      } else if (request.action === "UPDATE_DOWNLOAD_PROGRESS") {
          handleDownloadProgress(request.downloads);
      } else if (request.action === "DOWNLOAD_COMPLETE_TOAST") {
          if (isDownloadUIEnabled) {
              const fname = request.filename.split(/[\\/]/).pop();
              const btnId = "btn-open-folder-" + request.id;
              showInfoToast(`✅ 다운로드 완료!<br><span style="font-size:12px; color:#ddd;">${fname}</span><br><button id="${btnId}" style="margin-top:8px; padding:4px 10px; font-size:12px; font-weight:bold; background:#ffc107; color:#000; border:none; border-radius:4px; cursor:pointer; width:100%; pointer-events:auto; box-shadow:0 2px 5px rgba(0,0,0,0.3);">📂 다운로드 폴더 열기</button>`);
              setTimeout(() => {
                  const btn = document.getElementById(btnId);
                  if (btn) {
                      btn.onclick = () => {
                          sendRuntimeMessage({action: 'OPEN_DOWNLOAD_FOLDER', downloadId: request.id});
                          btn.innerText = "열림!";
                      };
                  }
              }, 100);
          }
      }
    });
} catch(e) {}

safeStorageGet({ autoConfirm: true }, (data) => {
    if (data.autoConfirm) {
        const currentHostname = window.location.hostname;
        const activeConfig = PRE_DEFINED_SITES.find(site => currentHostname.includes(site.url));
        if (activeConfig && activeConfig.autoConfirmKeywords && activeConfig.autoConfirmKeywords.length > 0) {
            try {
                sendRuntimeMessage({ action: "INJECT_BYPASS_SCRIPT", keywords: activeConfig.autoConfirmKeywords });
            } catch (err) {}
        }
    }
});

let isTabStale = false;
let markerTokenCheckInProgress = false;

const BM_CONTENT_SETTING_KEYS = [
    'allowedSites',
    'titleCorrections',
    'editionKeywords',
    'filterWords',
    'hideUselessComments',
    'connectEverything',
    'showListQuickBtn',
    'showListQuickBtnHover',
    'quickButtonVisibility',
    'quickButtonsCompact',
    'quickButtonsMini',
    'useCustomTheme',
    'supportSingleChar',
    'hideExclude',
    'hideComplete',
    'hideIncomplete',
    'hideTranslate',
    'hideNew',
    'hideQuickMenu'
];

function updateManagedStyleSheet() {
    const fixStyle = document.getElementById('bm-custom-style');
    if (!fixStyle) return;

    let styleContent = ".list-subject > div[style*=\"float:left\"], .list-subject > div[style*=\"float: left\"] { position: relative !important; z-index: 10 !important; } .list-subject a.ellipsis { position: relative !important; z-index: 1 !important; }";
    if (globalSiteCss) styleContent += "\n" + globalSiteCss;
    if (globalCustomCss && isAllowedBoard) styleContent += "\n" + globalCustomCss;
    if (globalBoardCss2) styleContent += "\n" + globalBoardCss2;
    if (globalThemeCss && isAllowedBoard && isCustomThemeEnabled) styleContent += "\n" + globalThemeCss;
    if (isShowListQuickBtnHover) styleContent += "\n.bm-quick-actions.list-actions { opacity: 0 !important; visibility: hidden !important; transition: opacity 0.2s, visibility 0.2s; }\na:hover .bm-quick-actions.list-actions, td:hover .bm-quick-actions.list-actions, li:hover .bm-quick-actions.list-actions, div.list-item:hover .bm-quick-actions.list-actions, .cw-board-item:hover .bm-quick-actions.list-actions { opacity: 1 !important; visibility: visible !important; }";
    fixStyle.textContent = styleContent;
}

function invalidateAllRenderedTitleData() {
    similarityCache = {};
    getGlobalTargetElements().forEach((element) => {
        if (element.tagName === 'A' && element._bmData) {
            element._bmData.raw = null;
        } else if (element.querySelectorAll) {
            element.querySelectorAll('a').forEach((link) => {
                if (link._bmData) link._bmData.raw = null;
            });
        }
    });
    if (globalDetailSelector) {
        document.querySelectorAll(globalDetailSelector).forEach((element) => {
            if (element._bmDetailData) element._bmDetailData.raw = null;
        });
    }
    debouncedApplyStyles();
}

function checkBookStoreToken() {
    if (markerTokenCheckInProgress || !isExtensionContextValid()) return;
    markerTokenCheckInProgress = true;

    requestRuntimeResponse({ action: 'GET_BOOK_STORE_REVISION' }, (response) => {
        const currentRevision = response && response.ok === true
            ? normalizeBookStoreRevision(response.revision)
            : null;
        if (currentRevision !== null && currentRevision !== lastBookStoreRevision) {
            markerTokenCheckInProgress = false;
            clearPendingOptimisticChanges();
            reloadBookListFromSource();
            return;
        }

        if (!safeStorageGet({ bookStoreChange: null }, (data) => {
            markerTokenCheckInProgress = false;
            const marker = data.bookStoreChange;
            const markerToken = getBookStoreToken(marker);
            if (markerToken === null || markerToken === lastBookStoreToken) return;
            applyBookStoreMarker(marker);
        })) {
            markerTokenCheckInProgress = false;
        }
    });
}

document.addEventListener("visibilitychange", () => {
    if (!document.hidden && isTabStale) {
        isTabStale = false;
        checkBookStoreToken();
    } else if (document.hidden) {
        isTabStale = true;
    }
});

window.addEventListener("focus", () => {
    if (document.hidden) return;
    isTabStale = false;
    checkBookStoreToken();
});

try {
    if (isExtensionContextValid()) {
        chrome.storage.onChanged.addListener((changes, namespace) => {
            if (namespace !== 'local') return;

            if (changes.quickHidePanelCollapsed) {
                currentStorageData.quickHidePanelCollapsed = changes.quickHidePanelCollapsed.newValue === true;
                BookMatchUI.setHidePanelCollapsed(document.getElementById('bm-quick-hide-panel'), currentStorageData.quickHidePanelCollapsed);
            }

            if (changes.matchingEnabled) setBookMatchingEnabled(changes.matchingEnabled.newValue);

            if (changes.enableShortcuts) {
                bookShortcuts.setEnabled(changes.enableShortcuts.newValue);
            }

            if (changes.showDownloadUI) {
                setDownloadUIEnabled(changes.showDownloadUI.newValue !== false);
            }
            if (changes.showDownloadUI) currentStorageData.showDownloadUI = changes.showDownloadUI.newValue !== false;

            const hasBookStoreMarker = !!changes.bookStoreChange;
            if (hasBookStoreMarker) applyBookStoreMarker(changes.bookStoreChange.newValue);

            if (changes.missingVolsMap) {
                currentStorageData.missingVolsMap = changes.missingVolsMap.newValue
                    && typeof changes.missingVolsMap.newValue === 'object'
                    ? changes.missingVolsMap.newValue
                    : {};
            }
            if (changes.missingVolsUpdate) {
                const impact = applyMissingVolUpdateToCache(changes.missingVolsUpdate.newValue);
                if (impact) finalizeBookChangeImpact(impact);
            } else if (changes.missingVolsMap) {
                cachedBookList.forEach((book) => {
                    book.missingVols = getBookMissingVols(book, currentStorageData.missingVolsMap);
                });
                debouncedApplyStyles();
            }

            const changedSettingKeys = BM_CONTENT_SETTING_KEYS.filter(key => !!changes[key]);
            if (changedSettingKeys.length === 0) return;

            const settingsPatch = {};
            changedSettingKeys.forEach((key) => {
                settingsPatch[key] = changes[key].newValue === undefined
                    ? BM_STORAGE_DEFAULTS[key]
                    : changes[key].newValue;
            });
            const editionKeywordsChanged = changedSettingKeys.includes('editionKeywords');
            const parsedTitleSettingsChanged = editionKeywordsChanged
                || changedSettingKeys.includes('titleCorrections')
                || changedSettingKeys.includes('filterWords')
                || changedSettingKeys.includes('supportSingleChar');

            applyDataSettings(settingsPatch);
            if (editionKeywordsChanged) replaceBookCache(currentBookList);
            updateQuickHidePanel();
            updateManagedStyleSheet();

            if (parsedTitleSettingsChanged) invalidateAllRenderedTitleData();
            else debouncedApplyStyles();
        });
    }
} catch (e) {}
