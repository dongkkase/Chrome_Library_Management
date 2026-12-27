importScripts('dexie.min.js', 'db.js', 'common.js', 'site-rules.js', 'download-book-update.js', 'buzzheavier-download.js', 'kio-download.js', 'google-drive.js', 'google-sync.js', 'file-backup.js');

const rightClickedContexts = new Map();
const RIGHT_CLICK_CONTEXT_MAX_AGE_MS = 30 * 1000;
let downloadTitlesMap = {}; // 다운로드 ID와 폴더 경로 매핑
const pendingDownloadFolders = new Map();
let gofileAuthLock = null;

function sanitizeDownloadFolderSegment(segment) {
    return String(segment || '')
        .replace(/[\\/:*?"<>|]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[.\s]+$/, '');
}

function sanitizeDownloadFolderPath(rawPath) {
    const normalizedPath = String(rawPath || '').replace(/\\/g, '/').trim();
    if (!normalizedPath) return '';

    const segments = normalizedPath
        .split('/')
        .map((segment) => sanitizeDownloadFolderSegment(segment))
        .filter((segment) => segment.length > 0);

    return segments.join('/');
}

function ignoreLastError() {
    void chrome.runtime.lastError;
}

function sendRuntimeMessage(message) {
    try {
        chrome.runtime.sendMessage(message, ignoreLastError);
    } catch (e) {}
}

function sendTabMessage(tabId, message) {
    if (!tabId) return;
    try {
        chrome.tabs.sendMessage(tabId, message, ignoreLastError);
    } catch (e) {}
}

function getRightClickedContextKey(tabId, frameId = 0) {
    if (!Number.isInteger(tabId)) return '';
    return `${tabId}:${Number.isInteger(frameId) ? frameId : 0}`;
}

function normalizeRightClickedContext(value) {
    if (!value || typeof value !== 'object') return null;

    const title = String(value.title || '').trim();
    if (!title) return null;

    return {
        title,
        correctedTitle: String(value.correctedTitle || '').trim() || null,
        correctedBookId: value.correctedBookId ?? null,
        categoryId: typeof value.categoryId === 'string' ? value.categoryId : null,
        hasTranslationEdition: !!value.hasTranslationEdition,
        pageUrl: String(value.pageUrl || ''),
        linkUrl: String(value.linkUrl || ''),
        timestamp: Number(value.timestamp) || Date.now()
    };
}

function rememberRightClickedContext(tabId, frameId, value) {
    const key = getRightClickedContextKey(tabId, frameId);
    const context = normalizeRightClickedContext(value);
    if (!key || !context) return null;

    rightClickedContexts.set(key, context);
    return context;
}

function doesRightClickedContextMatch(context, info) {
    if (!context) return false;
    if (Date.now() - context.timestamp > RIGHT_CLICK_CONTEXT_MAX_AGE_MS) return false;
    const infoPageUrl = String(info.frameUrl || info.pageUrl || '');
    if (infoPageUrl && context.pageUrl !== infoPageUrl) return false;
    if (context.linkUrl !== String(info.linkUrl || '')) return false;
    return true;
}

function getCachedRightClickedContext(tabId, frameId, info) {
    const key = getRightClickedContextKey(tabId, frameId);
    if (!key) return null;

    const context = rightClickedContexts.get(key) || null;
    if (doesRightClickedContextMatch(context, info || {})) return context;

    rightClickedContexts.delete(key);
    return null;
}

function requestRightClickedContext(tabId, frameId) {
    return new Promise(resolve => {
        if (!Number.isInteger(tabId)) {
            resolve(null);
            return;
        }

        const callback = response => {
            let hasError = false;
            try {
                hasError = !!chrome.runtime.lastError;
            } catch (e) {
                hasError = true;
            }

            resolve(hasError || !response || response.ok !== true
                ? null
                : normalizeRightClickedContext(response));
        };

        try {
            chrome.tabs.sendMessage(
                tabId,
                { action: 'GET_RIGHT_CLICK_CONTEXT' },
                { frameId: Number.isInteger(frameId) ? frameId : 0 },
                callback
            );
        } catch (e) {
            resolve(null);
        }
    });
}

function isChatingWikiUrl(value) {
    try {
        const hostname = new URL(String(value || '')).hostname.toLowerCase();
        return hostname === 'chating.wiki' || hostname.endsWith('.chating.wiki');
    } catch (e) {
        return false;
    }
}

async function resolveContextMenuClickContext(info, tab) {
    const tabId = tab && Number.isInteger(tab.id) ? tab.id : null;
    const frameId = info && Number.isInteger(info.frameId) ? info.frameId : 0;
    const requestedContext = await requestRightClickedContext(tabId, frameId);
    const liveContext = doesRightClickedContextMatch(requestedContext, info || {})
        ? rememberRightClickedContext(tabId, frameId, requestedContext)
        : null;
    const capturedContext = liveContext || getCachedRightClickedContext(tabId, frameId, info || {});
    const selectionTitle = String((info && info.selectionText) || '').trim();
    const capturedTitle = capturedContext ? capturedContext.title : '';
    const linkTitle = String((info && info.linkText) || '').trim();
    const contextUrl = String((info && (info.frameUrl || info.pageUrl || info.linkUrl)) || '');
    const isChatingWikiEverythingSearch = !!(info && info.linkUrl)
        && info.menuItemId === 'searchEverything'
        && isChatingWikiUrl(contextUrl);
    const normalizedSelectionTitle = selectionTitle.replace(/\s+/g, '');
    const normalizedCapturedTitle = capturedTitle.replace(/\s+/g, '');
    const canUseChatingWikiSelection = !!normalizedSelectionTitle
        && normalizedCapturedTitle.includes(normalizedSelectionTitle);
    const title = isChatingWikiEverythingSearch
        ? (canUseChatingWikiSelection ? selectionTitle : capturedTitle)
        : selectionTitle || capturedTitle || linkTitle;
    const matchesCapturedTitle = !!capturedContext
        && title.replace(/\s+/g, ' ').trim() === capturedTitle.replace(/\s+/g, ' ').trim();

    return {
        title,
        correctedTitle: matchesCapturedTitle ? capturedContext.correctedTitle || null : null,
        correctedBookId: matchesCapturedTitle ? capturedContext.correctedBookId ?? null : null,
        categoryId: matchesCapturedTitle ? capturedContext.categoryId ?? null : null,
        hasTranslationEdition: !!(capturedContext && capturedContext.hasTranslationEdition)
    };
}

function runHellkdisAutoDownload(url, pw) {
    chrome.tabs.create({ url: url, active: true }, function(tab) {
        let listener = function(tabId, changeInfo, updatedTab) {
            if (tabId === tab.id && changeInfo.status === 'complete') {
                chrome.tabs.onUpdated.removeListener(listener);

                chrome.scripting.executeScript({
                    target: { tabId: tab.id },
                    func: (password) => {
                        const closeCurrentTab = () => {
                            try {
                                chrome.runtime.sendMessage({ action: "CLOSE_ME" }, () => {
                                    void chrome.runtime.lastError;
                                });
                            } catch (e) {}
                        };

                        if (!document.getElementById('bm-macro-overlay')) {
                            const overlay = document.createElement('div');
                            overlay.id = 'bm-macro-overlay';
                            overlay.style.cssText = `
                                position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
                                background: rgba(0, 0, 0, 0.85); z-index: 2147483647;
                                display: flex; flex-direction: column; align-items: center; justify-content: center;
                                color: white; font-family: 'Malgun Gothic', sans-serif; pointer-events: all;
                            `;
                            overlay.innerHTML = `
                                <style>@keyframes bm-spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }</style>
                                <div style="width: 60px; height: 60px; border: 6px solid rgba(255,255,255,0.2); border-top: 6px solid #6f42c1; border-radius: 50%; animation: bm-spin 1s linear infinite; margin-bottom: 25px;"></div>
                                <h2 style="margin: 0 0 15px 0; color: #fff; font-size: 26px; font-weight: bold; letter-spacing: -1px;">🚀 자동 다운로드 진행 중...</h2>
                                <p style="margin: 0; color: #ced4da; font-size: 16px;">매크로가 안전하게 동작 중입니다. 마우스를 클릭하지 말고 잠시만 기다려주세요.</p>
                                <p id="bm-macro-status" style="margin: 15px 0 0 0; color: #ffc107; font-size: 15px; font-weight: bold;">(다운로드가 서버에서 시작되면 창이 자동으로 닫힙니다)</p>
                            `;
                            document.body.appendChild(overlay);
                        }

                        const setNativeValue = (element, value) => {
                            const valueSetter = Object.getOwnPropertyDescriptor(element, 'value').set;
                            const prototype = Object.getPrototypeOf(element);
                            const prototypeValueSetter = Object.getOwnPropertyDescriptor(prototype, 'value').set;
                            if (valueSetter && valueSetter !== prototypeValueSetter) {
                                prototypeValueSetter.call(element, value);
                            } else {
                                valueSetter.call(element, value);
                            }
                            element.dispatchEvent(new Event('input', { bubbles: true }));
                        };

                        const getVisiblePwInput = () => {
                            return Array.from(document.querySelectorAll('input[type="password"]')).find(el => {
                                if (el.disabled) return false;
                                const rect = el.getBoundingClientRect();
                                return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden' && window.getComputedStyle(el).display !== 'none';
                            });
                        };

                        let attempts = 0;
                        let stage = 'INIT';

                        const autoMacro = () => {
                            if (stage === 'DONE') return;
                            attempts++;

                            let pwInput = getVisiblePwInput();
                            let dlBtn = document.querySelector('#public-page-menu--primary, a[href*="/dav/files/"]');
                            if (!dlBtn) {
                                dlBtn = Array.from(document.querySelectorAll('a[role="button"], button')).find(el => (el.textContent||'').includes('다운로드'));
                            }

                            if (pwInput && password && stage === 'INIT') {
                                setNativeValue(pwInput, password);

                                let submitBtn = document.querySelector('button.icon-confirm, button[type="submit"], input[type="submit"], .button-vue--primary, button.primary');
                                if (submitBtn) {
                                    submitBtn.click();
                                } else {
                                    let form = pwInput.closest('form');
                                    if(form) form.submit();
                                    else pwInput.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', keyCode: 13, which: 13, bubbles: true}));
                                }
                                stage = 'PW_ENTERED';
                                setTimeout(autoMacro, 1500);
                                return;

                            } else if (dlBtn && stage !== 'DL_CLICKED') {
                                stage = 'DL_CLICKED';

                                setTimeout(() => {
                                    dlBtn.click();
                                    let statusText = document.getElementById('bm-macro-status');
                                    if (statusText) statusText.innerText = "✅ 다운로드 요청 완료! 곧 창이 닫힙니다...";

                                    setTimeout(closeCurrentTab, 6000);
                                }, 1000);

                            } else if (attempts < 40 && stage !== 'DL_CLICKED') {
                                setTimeout(autoMacro, 500);
                            } else if (attempts >= 40 && stage !== 'DL_CLICKED') {
                                let ov = document.getElementById('bm-macro-overlay');
                                if (ov) {
                                    ov.innerHTML = `<h2 style="color:#dc3545;">⚠️ 자동 다운로드 지연됨</h2><p>화면을 클릭하여 수동으로 다운로드를 진행해 주세요.</p>`;
                                    setTimeout(() => ov.remove(), 2500);
                                }
                            }
                        };
                        setTimeout(autoMacro, 1000);
                    },
                    args: [pw || ""]
                }).catch(err => console.log(err));
            }
        };
        chrome.tabs.onUpdated.addListener(listener);
    });
}

async function getGofileCredentials(forceRefresh = false) {
    let now = Date.now();
    let stored = await chrome.storage.local.get(['gfToken', 'gfWt', 'gfTime']);
    
    if (!forceRefresh && stored.gfToken && stored.gfWt && stored.gfTime && (now - stored.gfTime < 1000 * 60 * 60 * 1)) {
        return { token: stored.gfToken, wt: stored.gfWt };
    }

    if (gofileAuthLock && !forceRefresh) {
        return await gofileAuthLock;
    }

    let task = (async () => {
        let token = "";
        let wt = "4fd6sg89d7s6"; 
        try {
            let accRes = await fetch('https://api.gofile.io/accounts', { method: 'POST' });
            let accData = await accRes.json();
            if (accData.status === 'ok') token = accData.data.token;

            let htmlRes = await fetch('https://gofile.io/');
            let html = await htmlRes.text();
            let jsPaths = [...html.matchAll(/src=["'](\/dist\/js\/[^"']+\.js)["']/g)].map(m => m[1]);
            
            for (let path of jsPaths) {
                let jsRes = await fetch("https://gofile.io" + path);
                if (jsRes.ok) {
                    let jsText = await jsRes.text();
                    let wtMatch = jsText.match(/wt\s*[:=]\s*["']([a-zA-Z0-9]{10,64})["']/i) || jsText.match(/["']wt["']\s*[:=]\s*["']([a-zA-Z0-9]{10,64})["']/i);
                    if (wtMatch) {
                        wt = wtMatch[1];
                        break; 
                    }
                }
            }

            if (token) {
                await chrome.storage.local.set({ gfToken: token, gfWt: wt, gfTime: Date.now() });
            }
            return { token, wt };
        } catch (e) {
            console.log("Gofile 인증 실패:", e);
            if (stored.gfToken) return { token: stored.gfToken, wt: stored.gfWt || wt };
            throw e;
        }
    })();

    if (!forceRefresh) gofileAuthLock = task;
    
    try {
        let result = await task;
        return result;
    } finally {
        if (!forceRefresh) gofileAuthLock = null;
    }
}

async function handleQuickAction(message, sender) {
    await customFiltersReady;

    const tabId = sender.tab ? sender.tab.id : null;
    const sanitizedTitle = message.useExactTitle
        ? normalizeExactBookTitle(message.cleanTitle)
        : sanitizeBookTitleForStorage(message.cleanTitle);

    if (message.type === "search") {
        chrome.tabs.create({ url: "https://www.google.com/search?q=" + encodeURIComponent(sanitizedTitle) }).catch(() => {});
        return { ok: true };
    }

    if (message.type === "everything_search") {
        executeEverythingSearch(stripEditionTagsForEverythingSearch(sanitizedTitle), tabId);
        return { ok: true };
    }

    console.log(message.type);
    if (message.type === "ridi_preview") {
        performRidiSearch(sanitizedTitle);
        return { ok: true };
    }

    const categorySettings = message.categoryId === undefined && message.bookId == null
        ? await chrome.storage.local.get({ lastRegistrationCategory: 'uncategorized' })
        : null;
    const categoryId = message.categoryId !== undefined
        ? normalizeBookCategory(message.categoryId)
        : categorySettings ? normalizeBookCategory(categorySettings.lastRegistrationCategory) : undefined;

    if (message.type === "delete") {
        return enqueueBookMutation(() => {
            return bookStoreWithSyncLock(() => deleteBookByMatchKey(
                sanitizedTitle, tabId, 'quick-action', message.bookId, categoryId, { tabId }
            ));
        });
    }

    const task = {
        cleanTitle: sanitizedTitle,
        matchKey: getTitleMatchParts(sanitizedTitle).matchKey,
        bookId: message.bookId,
        categoryId,
        resolution: message.resolution,
        lastVol: message.lastVol,
        type: message.type,
        dateString: new Date().toISOString(),
        tabId,
        undoContext: { tabId }
    };
    return enqueueBookMutation(() => bookStoreWithSyncLock(() => processSaveQueue([task])));
}

async function handleQuickActionUndo(message, sender) {
    return bookStoreWithSyncLock(async () => {
        const change = await bookStoreUndoQuickAction(message.undoToken, sender.tab?.id ?? null);
        await bookStorePublishChange({ ...change, reason: 'quick-action-undo' });
        return { ok: true };
    });
}

function waitForBuzzheavierTabReady(tabId, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
        let settled = false;
        let timeoutId;
        const finish = error => {
            if (settled) return;
            settled = true;
            clearTimeout(timeoutId);
            chrome.tabs.onUpdated.removeListener(onUpdated);
            chrome.tabs.onRemoved.removeListener(onRemoved);
            if (error) reject(error);
            else resolve();
        };
        const onUpdated = (updatedTabId, changeInfo) => {
            if (updatedTabId === tabId && changeInfo.status === 'complete') finish();
        };
        const onRemoved = removedTabId => {
            if (removedTabId === tabId) finish(new Error('다운로드 준비 탭이 닫혔습니다.'));
        };
        chrome.tabs.onUpdated.addListener(onUpdated);
        chrome.tabs.onRemoved.addListener(onRemoved);
        timeoutId = setTimeout(() => finish(new Error('Buzzheavier 페이지를 불러오는 시간이 초과되었습니다.')), timeoutMs);
        Promise.resolve().then(() => chrome.tabs.get(tabId)).then(tab => {
            if (tab.status === 'complete') finish();
        }).catch(finish);
    });
}

function startDirectDownload(url, folder) {
    return new Promise((resolve, reject) => {
        chrome.downloads.download({ url, conflictAction: 'uniquify' }, downloadId => {
            const error = chrome.runtime.lastError;
            if (error) {
                reject(new Error(error.message || '다운로드를 시작하지 못했습니다.'));
                return;
            }
            if (!Number.isInteger(downloadId) || downloadId < 0) {
                reject(new Error('다운로드 ID를 확인할 수 없습니다.'));
                return;
            }
            if (folder) downloadTitlesMap[downloadId] = folder;
            resolve(downloadId);
        });
    });
}

async function handleKioDownload(message, sender) {
    const tabId = sender?.tab?.id;
    try {
        const result = await KioDownload.resolve(message.url);
        if (result.pageUrl) {
            await chrome.tabs.create({ url: result.pageUrl, active: true });
            sendTabMessage(tabId, { action: 'SHOW_INFO_TOAST', msg: result.reason });
            return { ok: false, code: 'manual-download', error: result.reason };
        }
        const folder = message.downloadFolder || message.title;
        if (folder) {
            enableDownloadFolderListener();
            // Chrome이 다운로드 ID를 반환하기 전에 파일명을 요청할 수도 있다.
            pendingDownloadFolders.set(result.url, folder);
        }
        const downloadId = await startDirectDownload(result.url, folder)
            .finally(() => pendingDownloadFolders.delete(result.url));
        sendTabMessage(tabId, { action: 'SHOW_INFO_TOAST', msg: 'Kiosk 다운로드가 시작되었습니다.' });
        return { ok: true, downloadId };
    } catch (error) {
        const msg = error instanceof KioDownload.KioError ? error.message : 'Kiosk 다운로드를 시작하지 못했습니다.';
        sendTabMessage(tabId, { action: 'SHOW_INFO_TOAST', msg, isError: true });
        return { ok: false, error: msg };
    }
}

async function handleBuzzheavierDownload(message, sender) {
    let ownedTabId = null;
    let keepVerificationTab = false;
    try {
        const canonicalUrl = BuzzheavierDownload.normalizePageUrl(message.url);
        const tab = await chrome.tabs.create({ url: canonicalUrl, active: false });
        if (!Number.isInteger(tab?.id) || tab.id < 0) throw new Error('다운로드 준비 탭을 열지 못했습니다.');
        ownedTabId = tab.id;
        await waitForBuzzheavierTabReady(ownedTabId);
        const probeResults = await chrome.scripting.executeScript({
            target: { tabId: ownedTabId, frameIds: [0] },
            func: () => window.location.href
        });
        const probe = probeResults?.find(result => result.frameId === 0);
        if (!probe || BuzzheavierDownload.normalizePageUrl(probe.result) !== canonicalUrl) {
            throw new Error('다운로드 준비 페이지가 다른 주소로 이동했습니다.');
        }
        const target = { tabId: ownedTabId };
        if (typeof probe.documentId === 'string' && probe.documentId) target.documentIds = [probe.documentId];
        else target.frameIds = [0];
        const results = await chrome.scripting.executeScript({
            target,
            func: BuzzheavierDownload.resolveInPage,
            args: [canonicalUrl]
        });
        const result = results?.find(entry => entry.frameId === 0)?.result;
        if (!result || result.ok !== true) {
            const error = new Error(result?.error || 'Buzzheavier 다운로드 주소를 확인하지 못했습니다.');
            error.code = result?.code || 'resolve-failed';
            throw error;
        }
        const downloadUrl = BuzzheavierDownload.validateDownloadUrl(result.url);
        const downloadId = await startDirectDownload(downloadUrl, message.downloadFolder || message.title);
        sendTabMessage(sender?.tab?.id, {
            action: 'SHOW_INFO_TOAST',
            msg: 'Buzzheavier 다운로드가 시작되었습니다.'
        });
        return { ok: true, downloadId };
    } catch (error) {
        if (error?.code === 'verification-required' && ownedTabId !== null) {
            try {
                await chrome.tabs.update(ownedTabId, { active: true });
                keepVerificationTab = true;
            } catch (_) {}
        }
        sendTabMessage(sender?.tab?.id, {
            action: 'SHOW_INFO_TOAST',
            msg: keepVerificationTab
                ? 'Buzzheavier에서 브라우저 확인이 필요합니다. 열린 탭에서 확인한 뒤 다운로드 버튼을 다시 눌러주세요.'
                : `Buzzheavier 다운로드를 시작하지 못했습니다. ${getBookStoreErrorMessage(error)}`,
            isError: true
        });
        return { ok: false, code: error?.code || 'download-failed', error: getBookStoreErrorMessage(error) };
    } finally {
        if (ownedTabId !== null && !keepVerificationTab) {
            try {
                await chrome.tabs.remove(ownedTabId);
            } catch (_) {}
        }
    }
}

async function ensureQuickUiStyles(sender) {
    const tabId = sender?.tab?.id;
    if (!Number.isInteger(tabId) || tabId < 0) {
        throw new Error('스타일을 적용할 탭을 확인할 수 없습니다.');
    }
    const target = { tabId };
    if (typeof sender.documentId === 'string' && sender.documentId.trim()) {
        target.documentIds = [sender.documentId];
    } else {
        target.frameIds = [Number.isInteger(sender.frameId) && sender.frameId >= 0 ? sender.frameId : 0];
    }
    await chrome.scripting.insertCSS({
        target,
        files: ['book-ui.css', 'category-ui.css'],
        origin: 'USER'
    });
    return { ok: true };
}

// 여러 탭과 설정 화면에서 동시에 수정해도 다른 게시판의 변경을 보존한다.
let boardMatchingQueue = Promise.resolve();

function setBoardMatchingDisabled(raw, disabled) {
    const write = boardMatchingQueue.then(async () => {
        const rules = SiteRules.boardMatching;
        const [board] = rules.list([raw]);
        if (!board || typeof disabled !== 'boolean') throw new Error('게시판 주소와 매칭 설정을 확인해 주세요.');
        const { disabledMatchingBoards } = await chrome.storage.local.get({ disabledMatchingBoards: [] });
        const boards = rules.list(disabledMatchingBoards);
        const index = boards.findIndex(item => rules.same(item, board));
        if ((index >= 0) === disabled) return;
        if (disabled) boards.push(board);
        else boards.splice(index, 1);
        await chrome.storage.local.set({ disabledMatchingBoards: boards });
    });
    boardMatchingQueue = write.catch(() => {});
    return write;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "RIGHT_CLICK_TITLE") {
    rememberRightClickedContext(sender.tab && sender.tab.id, sender.frameId, {
        title: message.title,
        correctedTitle: message.correctedTitle,
        correctedBookId: message.correctedBookId,
        categoryId: message.categoryId,
        hasTranslationEdition: message.hasTranslationEdition,
        pageUrl: message.pageUrl || (sender.tab && sender.tab.url),
        linkUrl: message.linkUrl,
        timestamp: Date.now()
    });
  }
  
  else if (message.action === "CLOSE_ME") {
      if (sender.tab && sender.tab.id) {
          chrome.tabs.remove(sender.tab.id).catch(() => {});
      }
      return true;
  }

    else if (message.action === 'ENSURE_QUICK_UI_STYLES') {
        ensureQuickUiStyles(sender).then(sendResponse).catch(error => {
            sendResponse({ ok: false, error: getBookStoreErrorMessage(error) });
        });
        return true;
    }

    else if (message.action === 'SET_BOARD_MATCHING_DISABLED') {
        setBoardMatchingDisabled(message.board, message.disabled).then(
            () => sendResponse({ ok: true }),
            error => sendResponse({ ok: false, error: getBookStoreErrorMessage(error) })
        );
        return true;
    }

    else if (message.action === "GET_BOOK_LIST") {
        bookStoreGetAllWithRevision().then(result => {
            sendResponse({
                ok: true,
                bookList: result.bookList,
                revision: result.revision
            });
        }).catch(error => {
            sendResponse({ ok: false, error: getBookStoreErrorMessage(error) });
        });
        return true;
    }

    else if (message.action === "GET_BOOK_STORE_REVISION") {
        bookStoreGetRevision().then(revision => {
            sendResponse({ ok: true, revision });
        }).catch(error => {
            sendResponse({ ok: false, error: getBookStoreErrorMessage(error) });
        });
        return true;
    }

    else if (message.action === "CONTENT_UPDATE_BOOK") {
        enqueueBookMutation(() => handleContentUpdateBook(message, sender)).then(result => {
            sendResponse({ ok: true, book: result });
        }).catch(error => {
            const errorMessage = getBookStoreErrorMessage(error);
            sendTabMessage(sender.tab && sender.tab.id, {
                action: "SHOW_INFO_TOAST",
                msg: `❌ 도서 수정에 실패했습니다: ${errorMessage}`,
                isError: true
            });
            sendResponse({ ok: false, error: errorMessage, code: error.code, candidates: error.candidates });
        });
        return true;
    }

    else if (message.action === 'SEARCH_EVERYTHING_ON_DOWNLOAD') {
        handleShortcutEverythingSearch(message, sender).then(sendResponse).catch(error => {
            sendResponse({ ok: false, error: getBookStoreErrorMessage(error) });
        });
        return true;
    }

    else if (message.action === 'AUTO_UPDATE_DOWNLOAD_BOOK') {
        enqueueBookMutation(() => handleDownloadBookUpdate(message, sender)).then(sendResponse).catch(error => {
            sendResponse({ ok: false, error: getBookStoreErrorMessage(error), code: error.code, candidates: error.candidates });
        });
        return true;
    }

    else if (message.action === "UPDATE_MISSING_VOLS") {
        enqueueBookMutation(() => handleMissingVolUpdate(message)).then(result => {
            sendResponse({ ok: true, update: result });
        }).catch(error => {
            sendResponse({ ok: false, error: getBookStoreErrorMessage(error) });
        });
        return true;
    }

  else if (message.action === "REQUEST_STORE_UPDATE") {
      requestChromeStoreUpdate().then((result) => {
          sendResponse(result);
      }).catch((error) => {
          sendResponse({
              ok: false,
              status: "error",
              message: error && error.message ? error.message : "업데이트 확인에 실패했습니다."
          });
      });
      return true;
  }
  
  else if (message.action === "INJECT_BYPASS_SCRIPT") {
      if (sender.tab && sender.tab.id) {
          chrome.scripting.executeScript({
              target: { tabId: sender.tab.id },
              world: "MAIN", 
              func: (keywords) => {
                  if (window._bmBypassInjected) return; 
                  window._bmBypassInjected = true;
                  
                  const _originalConfirm = window.confirm;
                  window.confirm = function(msg) {
                      if (msg && keywords.every(kw => msg.includes(kw))) {
                          return true; 
                      }
                      return _originalConfirm(msg);
                  };
              },
              args: [message.keywords]
          }).catch(err => console.log("Bypass injection failed:", err));
      }
      return true;
  }

  else if (message.action === "OPEN_DOWNLOAD_FOLDER") {
      chrome.downloads.show(message.downloadId);
      return true;
  }
  
  else if (message.action === "OPEN_OPTIONS_FOR_COMMENTS") {
      chrome.storage.local.get({ openSlidePanel: false }, (data) => {
          const optionsUrl = chrome.runtime.getURL("options.html");
          const targetUrl = optionsUrl + "?focus=hideUselessComments";
          
          const openPopup = () => {
              chrome.tabs.query({url: optionsUrl + "*"}, function(tabs) {
                  const mainOptionsTab = tabs.find(tab => !tab.url.includes("#sidepanel"));
                  if (mainOptionsTab) {
                      chrome.windows.update(mainOptionsTab.windowId, { focused: true }).catch(()=>{});
                      chrome.tabs.update(mainOptionsTab.id, {active: true, url: targetUrl}).catch(()=>{});
                  } else {
                      chrome.storage.local.set({ pendingFocus: 'hideUselessComments' }, () => {
                          if (chrome.action && chrome.action.openPopup) {
                              chrome.action.openPopup().catch(() => {
                                  // 비동기 처리로 인해 사용자 제스처(클릭)가 유실되어 팝업 열기가 실패하면, 폴백으로 윈도우 창을 엽니다.
                                  chrome.windows.create({ url: targetUrl, type: "popup", width: 630, height: 850 });
                              });
                          } else {
                              chrome.windows.create({ url: targetUrl, type: "popup", width: 630, height: 850 });
                          }
                      });
                  }
              });
          };

          if (data.openSlidePanel) {
              const windowId = sender.tab ? sender.tab.windowId : null;
              if (windowId && chrome.sidePanel && chrome.sidePanel.open) {
                  chrome.storage.local.set({ pendingFocus: 'hideUselessComments' });
                  chrome.sidePanel.open({ windowId: windowId }).then(() => {
                      sendRuntimeMessage({ action: "FOCUS_USELESS_COMMENTS" });
                  }).catch(() => openPopup());
              } else {
                  openPopup();
              }
          } else {
              openPopup();
          }
      });
      return true;
  }

    else if (message.action === 'UNDO_QUICK_ACTION') {
        enqueueBookMutation(() => handleQuickActionUndo(message, sender)).then(sendResponse).catch(error => {
            sendResponse({ ok: false, error: getBookStoreErrorMessage(error) });
        });
        return true;
    }

  else if (message.action === "QUICK_ACTION") {
      handleQuickAction(message, sender).then(result => {
          sendResponse(result && typeof result === 'object' ? result : { ok: true });
      }).catch(error => {
          const errorMessage = getBookStoreErrorMessage(error);
          console.error('빠른 작업 처리 실패:', error);
          sendResponse({ ok: false, error: errorMessage, code: error.code, candidates: error.candidates });
      });
      return true;
  }
  
    else if (message.action === 'DOWNLOAD_KIO') {
        handleKioDownload(message, sender).then(sendResponse);
        return true;
    }

    else if (message.action === 'DOWNLOAD_BUZZHEAVIER') {
        handleBuzzheavierDownload(message, sender).then(sendResponse).catch(error => {
            sendResponse({ ok: false, error: getBookStoreErrorMessage(error) });
        });
        return true;
    }

  else if (message.action === "DOWNLOAD_GIGAFILE") {
    (async () => {
      try {
        let url = message.url;
        let pw = message.password || "";

        let res = await fetch(url);
        let finalUrl = res.url;

        let hostMatch = finalUrl.match(/https?:\/\/([^\/]+)/);
        console.log('hostMatch', hostMatch);
        let host = hostMatch ? hostMatch[1] : "94.gigafile.nu";
        let fileIdMatch = finalUrl.match(/[?&]file=([0-9]{4}-[0-9a-zA-Z]+)/) || finalUrl.match(/\/([0-9]{4}-[0-9a-zA-Z]+)(?:[?&\/]|$)/);
        let fileId = fileIdMatch ? fileIdMatch[1] : null;

        if (!fileId) {
          sendTabMessage(sender.tab && sender.tab.id, { action: "SHOW_INFO_TOAST", msg: "❌ 파일 ID를 찾을 수 없습니다.", isError: true });
          return;
        }

        let pwQuery = pw ? "&dlkey=" + encodeURIComponent(pw) : "";
        let zipUrl = "https://" + host + "/dl_zip.php?file=" + fileId + pwQuery;       
        let singleUrl = "https://" + host + "/download.php?file=" + fileId + pwQuery;  

        let targetDlUrl = null;

        for (let testUrl of [zipUrl, singleUrl]) {
            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 5000); 
                
                const fetchRes = await fetch(testUrl, { method: 'GET', signal: controller.signal });
                clearTimeout(timeoutId);

                const ct = (fetchRes.headers.get('content-type') || '').toLowerCase();
                const cd = (fetchRes.headers.get('content-disposition') || '').toLowerCase();
                
                controller.abort(); 

                if (fetchRes.ok && (!ct.includes('text/html') || cd.includes('attachment'))) {
                    targetDlUrl = testUrl;
                    break;
                }
            } catch (e) {
            }
        }

        if (!targetDlUrl) {
            sendTabMessage(sender.tab && sender.tab.id, { action: "SHOW_INFO_TOAST", msg: "❌ 다운로드 링크를 찾지 못했거나 기간이 만료되었습니다.", isError: true });
            return;
        }

        // 콜백에서 다운로드 ID와 폴더명(title) 연결
        chrome.downloads.download({ url: targetDlUrl, conflictAction: "uniquify" }, (downloadId) => {
            if (downloadId && (message.downloadFolder || message.title)) {
                downloadTitlesMap[downloadId] = message.downloadFolder || message.title; 
            }
            if (chrome.runtime.lastError) {
                sendTabMessage(sender.tab && sender.tab.id, { action: "SHOW_INFO_TOAST", msg: "❌ 다운로드 시작 실패: " + chrome.runtime.lastError.message, isError: true });
            } else {
                sendTabMessage(sender.tab && sender.tab.id, { action: "SHOW_INFO_TOAST", msg: "✅ Gigafile 백그라운드 다운로드가 시작되었습니다!" });
            }
        });

      } catch (error) {
        sendTabMessage(sender.tab && sender.tab.id, { action: "SHOW_INFO_TOAST", msg: "❌ 주소 해석 중 에러가 발생했습니다.", isError: true });
      }
    })();
    return true; 
  }

  else if (message.action === "DOWNLOAD_GOFILE") {
      let url = message.url;
      let pw = message.password || "";
      
      sendTabMessage(sender.tab && sender.tab.id, { action: "SHOW_INFO_TOAST", msg: "🚀 Gofile 보안 회피를 위해 새 탭에서 자동 다운로드를 진행합니다." });

      chrome.tabs.create({ url: url, active: true }, function(tab) {
          let listener = function(tabId, changeInfo) {
              if (tabId === tab.id && changeInfo.status === 'complete') {
                  chrome.tabs.onUpdated.removeListener(listener);
                  
                  chrome.scripting.executeScript({
                      target: { tabId: tab.id },
                      func: (password) => {
                          if (!document.getElementById('bm-macro-overlay')) {
                              const overlay = document.createElement('div');
                              overlay.id = 'bm-macro-overlay';
                              overlay.style.cssText = `
                                  position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
                                  background: rgba(0, 0, 0, 0.85); z-index: 2147483647;
                                  display: flex; flex-direction: column; align-items: center; justify-content: center;
                                  color: white; font-family: 'Malgun Gothic', sans-serif; pointer-events: all;
                              `;
                              overlay.innerHTML = `
                                  <style>@keyframes bm-spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }</style>
                                  <div style="width: 60px; height: 60px; border: 6px solid rgba(255,255,255,0.2); border-top: 6px solid #20c997; border-radius: 50%; animation: bm-spin 1s linear infinite; margin-bottom: 25px;"></div>
                                  <h2 style="margin: 0 0 15px 0; color: #fff; font-size: 26px; font-weight: bold; letter-spacing: -1px;">🚀 자동 다운로드 진행 중...</h2>
                                  <p style="margin: 0; color: #ced4da; font-size: 16px;">매크로가 안전하게 동작 중입니다. 마우스를 클릭하지 말고 잠시만 기다려주세요.</p>
                                  <p id="bm-macro-status" style="margin: 15px 0 0 0; color: #ffc107; font-size: 15px; font-weight: bold;">(Gofile 서버가 준비될 때까지 대기 중...)</p>
                              `;
                              document.body.appendChild(overlay);
                          }

                          let attempts = 0;
                          let stage = 'INIT'; 
                          let lastBtnCount = 0;
                          let stableCount = 0;
                          let totalBtnsToDownload = 0;
                          let clickedCount = 0;

                          const setNativeValue = (element, value) => {
                              const valueSetter = Object.getOwnPropertyDescriptor(element, 'value').set;
                              const prototype = Object.getPrototypeOf(element);
                              const prototypeValueSetter = Object.getOwnPropertyDescriptor(prototype, 'value').set;
                              if (valueSetter && valueSetter !== prototypeValueSetter) {
                                  prototypeValueSetter.call(element, value);
                              } else {
                                  valueSetter.call(element, value);
                              }
                              element.dispatchEvent(new Event('input', { bubbles: true }));
                          };
                          
                          const getVisiblePwInput = () => {
                              return Array.from(document.querySelectorAll('input[type="password"]')).find(el => {
                                  if (el.disabled) return false;
                                  const rect = el.getBoundingClientRect();
                                  return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden' && window.getComputedStyle(el).display !== 'none';
                              });
                          };

                          const getDlBtns = () => {
                              return Array.from(document.querySelectorAll('button, a, div[role="button"]')).filter(el => {
                                  if (el.offsetParent === null || el.disabled) return false;
                                  let t = (el.textContent || '').trim().toLowerCase();
                                  if (t.includes('premium') || t.includes('app') || t.includes('vpn') || t.includes('download all') || t.includes('zip') || t.includes('play')) return false;
                                  return t === 'download' || el.querySelector('.fa-download, [data-icon="download"], i[class*="download"]');
                              });
                          };

                          const autoMacro = () => {
                              if (stage === 'DONE') return;

                              let pwInput = getVisiblePwInput();
                              
                              if (pwInput && stage === 'INIT') {
                                  if (!password) {
                                      let ov = document.getElementById('bm-macro-overlay');
                                      if (ov) {
                                          ov.innerHTML = `<h2 style="color:#ffc107;">🔒 비밀번호 필요</h2><p>본문에서 추출된 비밀번호가 없습니다. 수동으로 입력해주세요.</p>`;
                                          setTimeout(() => ov.remove(), 3000);
                                      }
                                      stage = 'DONE';
                                      return;
                                  }

                                  setNativeValue(pwInput, password);
                                  let submitBtn = document.querySelector('#passwordSubmit') || 
                                                  Array.from(document.querySelectorAll('button')).find(b => (b.textContent||'').toLowerCase().includes('enter') || (b.textContent||'').toLowerCase().includes('submit'));
                                  
                                  if (submitBtn) submitBtn.click();
                                  else pwInput.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', keyCode: 13, which: 13, bubbles: true}));
                                  
                                  stage = 'WAIT_FOR_LIST';
                                  setTimeout(autoMacro, 2000); 
                                  return;
                              }

                              if (stage === 'INIT' && !pwInput) {
                                  stage = 'WAIT_FOR_LIST';
                              }
                              
                              if (stage === 'WAIT_FOR_LIST') {
                                  let currentValidBtns = getDlBtns();
                                  let statusText = document.getElementById('bm-macro-status');

                                  if (currentValidBtns.length > 0) {
                                      if (currentValidBtns.length === lastBtnCount) {
                                          stableCount++;
                                          if (statusText) statusText.innerText = `⏳ 파일 렌더링 완료 대기 중... (${stableCount}/2)`;
                                      } else {
                                          lastBtnCount = currentValidBtns.length;
                                          stableCount = 0;
                                          if (statusText) statusText.innerText = `⏳ 파일 목록 불러오는 중... (${lastBtnCount}개 발견)`;
                                      }

                                      if (stableCount >= 2) { 
                                          stage = 'DL_CLICKED';
                                          totalBtnsToDownload = currentValidBtns.length;
                                          if (statusText) statusText.innerText = `✅ 총 ${totalBtnsToDownload}개 파일 확인됨. 다운로드 시작!`;

                                          setTimeout(() => {
                                              let clickInterval = setInterval(() => {
                                                  let freshBtns = getDlBtns();

                                                  if (clickedCount < freshBtns.length) {
                                                      let targetBtn = freshBtns[clickedCount];
                                                      try { 
                                                          targetBtn.scrollIntoView({block: 'center', behavior: 'smooth'}); 
                                                          targetBtn.click(); 
                                                          clickedCount++;
                                                          
                                                          let statusText2 = document.getElementById('bm-macro-status');
                                                          if (statusText2) statusText2.innerText = `⏳ 파일 순차 다운로드 중... (${clickedCount} / ${totalBtnsToDownload})`;
                                                      } catch(e){}
                                                  } else {
                                                      clearInterval(clickInterval);
                                                      let statusText3 = document.getElementById('bm-macro-status');
                                                      if (statusText3) statusText3.innerText = `✅ 총 ${clickedCount}개 다운로드 요청 완료! (곧 창이 닫힙니다)`;
                                                      
                                                      stage = 'DONE';
                                                      setTimeout(() => {
                                                          try {
                                                              chrome.runtime.sendMessage({ action: "CLOSE_ME" }, () => {
                                                                  void chrome.runtime.lastError;
                                                              });
                                                          } catch (e) {}
                                                      }, 5000);
                                                  }
                                              }, 2500); 
                                              
                                          }, 1000); 
                                          return; 
                                      }
                                  } else {
                                      attempts++;
                                      if (attempts > 30) {
                                          let ov = document.getElementById('bm-macro-overlay');
                                          if (ov) {
                                              ov.innerHTML = `<h2 style="color:#dc3545;">⚠️ 자동 다운로드 지연됨</h2><p>화면을 클릭하여 수동으로 진행해 주세요.</p>`;
                                              setTimeout(() => ov.remove(), 3000);
                                          }
                                          stage = 'DONE';
                                      }
                                  }

                                  if (stage === 'WAIT_FOR_LIST') {
                                      setTimeout(autoMacro, 800); 
                                  }
                              }
                          };
                          
                          setTimeout(autoMacro, 1000);
                      },
                      args: [pw]
                  }).catch(err => console.log(err));
              }
          };
          chrome.tabs.onUpdated.addListener(listener);
      });
      return true;
  }
  
  else if (message.action === "DOWNLOAD_HELLKDIS") {
    (async () => {
        try {
            let url = message.url;
            let pw = message.password || "";
            
            let urlObj = new URL(url);
            let host = urlObj.origin;
            let tokenMatch = url.match(/\/s\/([a-zA-Z0-9]+)/);
            if (!tokenMatch) throw new Error("토큰을 찾을 수 없습니다.");
            let token = tokenMatch[1];

            let res = await fetch(url);
            let currentUrl = res.url; 
            let html = await res.text();
            
            let isPasswordProtected = html.includes('name="password"') || html.includes('password-input-form');
            let authHtml = html;

            if (isPasswordProtected) {
                if (!pw) throw new Error("비밀번호가 필요합니다.");
                
                let rtMatch = html.match(/data-requesttoken="([^"]+)"/);
                if (!rtMatch) throw new Error("CSRF 토큰을 추출할 수 없습니다.");
                let requestToken = rtMatch[1];

                let params = new URLSearchParams();
                params.append('password', pw);
                params.append('requesttoken', requestToken);
                
                let stMatch = html.match(/name="sharingToken" value="([^"]+)"/);
                if(stMatch) params.append('sharingToken', stMatch[1]);
                params.append('sharingType', '3'); 

                let authRes = await fetch(currentUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'requesttoken': requestToken 
                    },
                    body: params.toString()
                });
                
                authHtml = await authRes.text();
                if (authHtml.includes('name="password"') || authHtml.includes('Wrong password') || authHtml.includes('비밀번호가 잘못되었습니다')) {
                    throw new Error("비밀번호가 틀렸습니다.");
                }
            }
            
            let dlMatch = authHtml.match(/href="([^"]+dav\/files[^"]+)"/);
            let dlUrl = "";
            if (dlMatch) {
                dlUrl = dlMatch[1].replace(/&amp;/g, '&');
                if (dlUrl.startsWith('/')) dlUrl = host + dlUrl;
            } else {
                dlUrl = `${host}/s/${token}/download`; 
            }
            
            // 콜백에서 다운로드 ID와 폴더명(title) 연결
            chrome.downloads.download({ url: dlUrl, conflictAction: "uniquify" }, (downloadId) => {
                if (downloadId && (message.downloadFolder || message.title)) {
                    downloadTitlesMap[downloadId] = message.downloadFolder || message.title;
                }
                if (chrome.runtime.lastError) {
                    sendTabMessage(sender.tab && sender.tab.id, { action: "SHOW_INFO_TOAST", msg: "❌ 다운로드 시작 실패: " + chrome.runtime.lastError.message, isError: true });
                } else {
                    sendTabMessage(sender.tab && sender.tab.id, { action: "SHOW_INFO_TOAST", msg: "✅ Hellkdis 백그라운드 다운로드가 시작되었습니다!" });
                }
            });
            
        } catch (error) {
            sendTabMessage(sender.tab && sender.tab.id, { action: "SHOW_INFO_TOAST", msg: "⚠️ 백그라운드 통신 실패. 새 탭을 열어 다운로드를 진행합니다.", isError: true });
            runHellkdisAutoDownload(message.url, message.password);
        }
    })();
    return true;
  }
  
  else if (message.action === "OPEN_HELLKDIS_WITH_PW") {
      runHellkdisAutoDownload(message.url, message.password);
      return true;
  }


else if (message.action === "DOWNLOAD_TRANSFERIT") {
      (async () => {
          try {
              const transferUrl = message.url;
              
              sendTabMessage(sender.tab && sender.tab.id, {
                  action: "SHOW_INFO_TOAST",
                  msg: "🚀 Transfer.it 백그라운드 다운로드를 준비합니다..."
              });

              // 1. 화면 포커스를 뺏지 않고(active: false) 뒤쪽에 조용히 탭 열기
              chrome.tabs.create({ url: transferUrl, active: false }, (tab) => {
                  const macroTabId = tab.id;

                  // 2. 탭 로드 대기
                  const tabListener = (updatedTabId, changeInfo) => {
                      if (updatedTabId === macroTabId && changeInfo.status === 'complete') {
                          chrome.tabs.onUpdated.removeListener(tabListener);

                          // 3. 강력한 버튼 추적 매크로 주입
                          chrome.scripting.executeScript({
                              target: { tabId: macroTabId },
                              func: () => {
                                  // 디버깅 및 사용자 안내용 오버레이 (클릭을 방해하지 않도록 pointer-events: none 처리)
                                  if (!document.getElementById('bm-macro-overlay')) {
                                      const overlay = document.createElement('div');
                                      overlay.id = 'bm-macro-overlay';
                                      overlay.style.cssText = `
                                          position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
                                          background: rgba(0, 0, 0, 0.85); z-index: 2147483647;
                                          display: flex; flex-direction: column; align-items: center; justify-content: center;
                                          color: white; font-family: 'Malgun Gothic', sans-serif; pointer-events: none;
                                      `;
                                      overlay.innerHTML = `
                                          <div style="width: 50px; height: 50px; border: 5px solid rgba(255,255,255,0.2); border-top: 5px solid #dc3545; border-radius: 50%; animation: spin 1s linear infinite; margin-bottom: 20px;"></div>
                                          <h2 style="margin: 0 0 15px 0; color: #fff; font-size: 26px;">🚀 Transfer.it 자동 다운로드 중...</h2>
                                          <p style="margin: 0; color: #ced4da; font-size: 16px;">파일을 준비하고 있습니다. 다운로드가 시작되면 이 탭은 자동으로 닫힙니다.</p>
                                          <p id="bm-macro-status" style="margin: 15px 0 0 0; color: #ffc107; font-size: 15px; font-weight: bold;">(다운로드 버튼 추적 중...)</p>
                                          <style>@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }</style>
                                      `;
                                      document.body.appendChild(overlay);
                                  }

                                  let attempts = 0;
                                  const clickDownload = () => {
                                      attempts++;
                                      
                                      // 🚨 [핵심 수정] 버튼을 찾는 조건을 극단적으로 넓혔습니다. (div, span 태그 모두 포함)
                                      let dlBtn = document.querySelector('.js-standard-download, .js-zip-download, .download-btn');
                                      
                                      if (!dlBtn) {
                                          const elements = Array.from(document.querySelectorAll('button, a, div, span'));
                                          dlBtn = elements.find(el => {
                                              if (el.offsetParent === null) return false; // 화면에 안 보이는 요소 제외
                                              if (el.children.length > 2) return false;   // 너무 큰 컨테이너 영역 제외
                                              
                                              const text = (el.innerText || el.textContent || '').trim().toLowerCase();
                                              return text === 'download' || 
                                                     text === '다운로드' || 
                                                     text === 'download as zip' || 
                                                     text === 'zip으로 다운로드' || 
                                                     text === '모두 다운로드' || 
                                                     text === '일반 다운로드' ||
                                                     text === 'download all';
                                          });
                                      }

                                      const statusEl = document.getElementById('bm-macro-status');

                                      if (dlBtn) {
                                          if (statusEl) statusEl.innerText = "✅ 버튼 클릭 완료! 서버 응답 대기 중...";
                                          dlBtn.click(); 
                                      } else if (attempts < 60) {
                                          // SPA 사이트는 렌더링이 늦으므로 최대 60초까지 끈질기게 추적합니다.
                                          setTimeout(clickDownload, 1000);
                                      } else {
                                          if (statusEl) {
                                              statusEl.innerText = "⚠️ 버튼을 찾을 수 없습니다. 화면을 클릭하여 수동으로 다운로드 해주세요.";
                                              statusEl.style.color = "#dc3545";
                                          }
                                      }
                                  };
                                  setTimeout(clickDownload, 2000);
                              }
                          }).catch(err => console.log("스크립트 주입 에러:", err));
                      }
                  };
                  chrome.tabs.onUpdated.addListener(tabListener);

                  // 4. 다운로드 감지 및 숨김 탭 자동 종료 로직
                  let myDownloadId = null;

                  const onCreatedListener = (item) => {
                      // 🚨 [핵심 수정] ZIP 파일의 직접 다운로드 주소(userstorage.mega.co.nz) 완벽 대응
                      const isTransferItDownload = 
                          item.url.includes('.userstorage.mega.co.nz') || 
                          item.url.includes('transfer.it') ||
                          (item.referrer && item.referrer.includes('transfer.it'));

                      if (isTransferItDownload) {
                          myDownloadId = item.id;
                          if (message.downloadFolder || message.title) downloadTitlesMap[item.id] = message.downloadFolder || message.title; 
                          
                          sendTabMessage(sender.tab && sender.tab.id, {
                              action: "SHOW_INFO_TOAST", msg: "✅ Transfer.it 다운로드가 시작되었습니다! (탭 자동 종료)"
                          });
                          
                          chrome.downloads.onCreated.removeListener(onCreatedListener);

                          // Blob 다운로드(개별 파일 암호 해독)가 아닌, 일반 HTTPS 주소(ZIP 파일)면 탭을 바로 닫아도 안전함
                          if (!item.url.startsWith('blob:')) {
                              setTimeout(() => { chrome.tabs.remove(macroTabId).catch(() => {}); }, 2000);
                          }
                      }
                  };
                  chrome.downloads.onCreated.addListener(onCreatedListener);

                  // Blob 다운로드일 경우 다운로드가 '완료'되어야 탭을 닫음 (도중에 닫으면 끊김)
                  const onChangedListener = (delta) => {
                      if (delta.id === myDownloadId && delta.state) {
                          if (delta.state.current === 'complete' || delta.state.current === 'interrupted') {
                              chrome.tabs.remove(macroTabId).catch(() => {}); 
                              chrome.downloads.onChanged.removeListener(onChangedListener);
                          }
                      }
                  };
                  chrome.downloads.onChanged.addListener(onChangedListener);
                  
                  // 무한 대기 방지 10분 타이머
                  setTimeout(() => {
                      chrome.tabs.remove(macroTabId).catch(() => {});
                      chrome.downloads.onCreated.removeListener(onCreatedListener);
                      chrome.downloads.onChanged.removeListener(onChangedListener);
                  }, 1000 * 60 * 10);
              });

          } catch (error) {
              console.error("[Transfer.it] 에러:", error);
              sendTabMessage(sender.tab && sender.tab.id, {
                  action: "SHOW_INFO_TOAST", msg: `❌ Transfer.it 오류: ${error.message}`, isError: true
              });
          }
      })();
      return true;
  }



});

async function performRidiSearch(cleanTitle) {
    // 1. 책 제목 앞뒤에 쌍따옴표를 붙여 구글 정확도 검색(Exact match)을 유도합니다.
    const query = `site:https://ridibooks.com/books "${cleanTitle}"`;
    const googleUrl = "https://www.google.com/search?q=" + encodeURIComponent(query);

    console.log('googleUrl:', googleUrl);

    // 매칭 실패 시 사용할 일반 구글 검색 주소
    const fallbackGoogleUrl = "https://www.google.com/search?q=" + encodeURIComponent(cleanTitle);
    
    try {
        // 2. 화면 이동 없이 백그라운드에서 구글 검색 결과를 가져옵니다.
        const res = await fetch(googleUrl);
        const html = await res.text();
        
        // 3. 정규식을 사용하여 a 태그 내부의 href 링크와 텍스트(제목)를 추출합니다.
        const aTagRegex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi;
        let matches = [];
        let m;
        while ((m = aTagRegex.exec(html)) !== null) {
            let href = m[1];
            let innerHtml = m[2];
            
            // 구글 리다이렉트 주소 형태 (/url?q=...) 처리
            if (href.startsWith('/url?q=')) {
                href = decodeURIComponent(href.split('&')[0].replace('/url?q=', ''));
            }
            
            // 리디북스 책 상세페이지 링크인 경우만 수집
            if (href.includes('ridibooks.com/books/')) {
                // 태그 제거 및 띄어쓰기 정제
                let text = innerHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                matches.push({ url: href, title: text });
            }
        }

        // [버그 수정] 구글 대체 검색 및 오탈자 방어를 위한 고도화된 교차 검증 로직
        // 레벤슈타인 거리 알고리즘 (오탈자 및 띄어쓰기 뭉개짐 계산용)
        const getSimilarity = (a, b) => {
            if (!a) return b ? 0 : 1;
            if (!b) return 0;
            const matrix = [];
            for (let i = 0; i <= b.length; i++) matrix[i] = [i];
            for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
            for (let i = 1; i <= b.length; i++) {
                for (let j = 1; j <= a.length; j++) {
                    if (b.charAt(i - 1) === a.charAt(j - 1)) matrix[i][j] = matrix[i - 1][j - 1];
                    else matrix[i][j] = Math.min(matrix[i - 1][j - 1] + 1, Math.min(matrix[i][j - 1] + 1, matrix[i - 1][j] + 1));
                }
            }
            let maxLen = Math.max(a.length, b.length);
            return maxLen === 0 ? 1 : (maxLen - matrix[b.length][a.length]) / maxLen;
        };

        // 원본 검색어에서도 혹시 모를 대괄호와 공백을 제거하여 비교 기준을 잡습니다.
        let targetBase = cleanTitle.replace(/^(\s*\[.*?\])+\s*/g, '').replace(/\s+/g, '');
        
        let validMatches = matches.filter(match => {
            let rTitle = match.title;
            let hasBracket = /^(\s*\[.*?\])+/.test(rTitle);
            let cleanRTitle = rTitle.replace(/^(\s*\[.*?\])+\s*/g, '').replace(/\s+/g, '');
            let limit = hasBracket ? 13 : 30;
            let t1 = targetBase.substring(0, limit);
            let t2 = cleanRTitle.substring(0, limit);
            let similarity = getSimilarity(t1, t2);
            let isIncluded = (t1.length > 1 && t2.length > 1) && (t1.includes(t2) || t2.includes(t1));
            return similarity >= 0.70 || isIncluded;
        });

        let finalRidiUrl = null;
        if (validMatches.length > 0) {
            let p1 = validMatches.find(m => m.title.includes('1권 미리보기'));
            let p2 = validMatches.find(m => m.title.includes('- 만화 e북'));
            let p3 = validMatches.find(m => m.title.includes('- 만화 연재'));
            let p4 = validMatches.find(m => m.title.includes('바닐라'));
            let p5 = validMatches.find(m => m.title.includes('코믹'));
            if (p1) finalRidiUrl = p1.url;
            else if (p2) finalRidiUrl = p2.url;
            else if (p3) finalRidiUrl = p3.url;
            else if (p4) finalRidiUrl = p4.url;
            else if (p5) finalRidiUrl = p5.url;
            else finalRidiUrl = validMatches[0].url;
        }

        if (finalRidiUrl) {
            chrome.tabs.create({ url: finalRidiUrl }).catch(() => {});
        } else {
            chrome.tabs.create({ url: fallbackGoogleUrl }).catch(() => {});
        }
    } catch (err) {
        chrome.tabs.create({ url: googleUrl }).catch(() => {});
    }
}

function createIndependentMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "addExclude", title: "1. 제외 추가", contexts: ["link", "selection"] });
    chrome.contextMenus.create({ id: "addIncomplete", title: "2. 미완 추가", contexts: ["link", "selection"] });
    chrome.contextMenus.create({ id: "addComplete", title: "3. 완결 추가", contexts: ["link", "selection"] });
    chrome.contextMenus.create({ id: "deleteBook", title: "4. 삭제 처리", contexts: ["link", "selection"] });
    chrome.contextMenus.create({ id: "searchBook", title: "5. 검색", contexts: ["link", "selection"] });
    chrome.contextMenus.create({ id: "searchRidi", title: "6. 리디검색", contexts: ["link", "selection"] });
    chrome.contextMenus.create({ id: "searchEverything", title: "7. 애브리띵검색", contexts: ["link", "selection"] });
    
    chrome.contextMenus.create({ id: "separator", type: "separator", contexts: ["all"] });
    chrome.contextMenus.create({ id: "registerListSelector", title: "이 요소로 게시물 목록 설정", contexts: ["all"], documentUrlPatterns: ["http://*/*", "https://*/*"] });
    chrome.contextMenus.create({ id: "registerHiddenSelector", title: "이 요소 숨기기", contexts: ["all"], documentUrlPatterns: ["http://*/*", "https://*/*"] });
    chrome.contextMenus.create({ id: "registerDetailSelector", title: "🎯 이 요소를 상세페이지 제목으로 등록 (버튼 표시)", contexts: ["all"] });
    updateContextMenuCategories().catch(console.error);
  });
}

async function updateContextMenuCategories(categoryId) {
    if (categoryId === undefined) {
        const settings = await chrome.storage.local.get({ lastRegistrationCategory: 'uncategorized' });
        categoryId = settings.lastRegistrationCategory;
    }
    const label = getBookCategoryLabel(categoryId);
    for (const [id, title] of [['addExclude', '1. 제외 추가'], ['addIncomplete', '2. 미완 추가'], ['addComplete', '3. 완결 추가'], ['deleteBook', '4. 삭제 처리']]) {
        chrome.contextMenus.update(id, { title: `${title} · ${label}` }, ignoreLastError);
    }
}

function initSidePanelBehavior() {
    chrome.storage.local.get({ openSlidePanel: false }, (data) => {
        if (chrome.action) {
            chrome.action.setPopup({ popup: data.openSlidePanel ? "" : "options.html" });
        }
        if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
            chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: data.openSlidePanel }).catch(console.error);
        }
    });
}

// ==============================================================================
// 일일 로컬 스냅샷 (타임머신) 생성 로직 (최대 7일 보관)
// ==============================================================================
async function createDailySnapshot() {
    try {
        const now = new Date();
        const dateStr = now.toLocaleDateString('ko-KR');
        await ensureBookStoreReady();
        
        // 오늘 날짜의 스냅샷이 이미 있다면 패스
        const existing = await db.snapshots.where('dateStr').equals(dateStr).first();
        if (existing) return;

        const [bookList, storedData] = await Promise.all([
            bookStoreGetAll(),
            chrome.storage.local.get({
                missingVolsMap: {},
                allowedSites: [],
                disabledMatchingBoards: [],
                filterWords: [],
                editionKeywords: getDefaultEditionKeywords()
            })
        ]);
        const snapshotData = {
            timestamp: now.getTime(),
            dateStr,
            data: { ...storedData, bookList }
        };
        await db.transaction('rw', db.snapshots, async () => {
            if (await db.snapshots.where('dateStr').equals(dateStr).first()) return;
            await db.snapshots.add(snapshotData);
            await bookStorePruneSnapshots();
        });
    } catch (e) { console.error("Snapshot creation failed:", e); }
}

async function getExtensionInstallType() {
    try {
        const extensionInfo = await chrome.management.getSelf();
        return extensionInfo.installType;
    } catch (error) {
        console.warn("설치 유형 확인 실패:", error);
        return null;
    }
}

let storeUpdateCheckPromise = null;
let storeUpdateReloadTimer = null;

function requestRuntimeUpdateCheck() {
    return new Promise((resolve, reject) => {
        chrome.runtime.requestUpdateCheck((status, details) => {
            const error = chrome.runtime.lastError;
            if (error) {
                reject(new Error(error.message));
                return;
            }

            resolve({
                status,
                version: details && details.version ? details.version : null
            });
        });
    });
}

async function requestChromeStoreUpdate() {
    if (storeUpdateCheckPromise) return storeUpdateCheckPromise;

    const task = (async () => {
        const installType = await getExtensionInstallType();
        if (installType !== 'normal') {
            return {
                ok: false,
                status: "unsupported_install_type",
                installType
            };
        }

        if (typeof chrome.runtime.requestUpdateCheck !== 'function') {
            return {
                ok: false,
                status: "unsupported_api"
            };
        }

        try {
            const result = await requestRuntimeUpdateCheck();
            return {
                ok: true,
                status: result.status,
                version: result.version
            };
        } catch (error) {
            return {
                ok: false,
                status: "error",
                message: error && error.message ? error.message : "업데이트 확인에 실패했습니다."
            };
        }
    })();

    storeUpdateCheckPromise = task;
    try {
        return await task;
    } finally {
        storeUpdateCheckPromise = null;
    }
}

async function scheduleStoreUpdateReload() {
    if (storeUpdateReloadTimer) return;

    const installType = await getExtensionInstallType();
    if (installType !== 'normal') return;

    storeUpdateReloadTimer = setTimeout(() => {
        storeUpdateReloadTimer = null;
        chrome.runtime.reload();
    }, 1000);
}

async function checkUpdateInBackground() {
    const GITHUB_RAW_URL = "https://raw.githubusercontent.com/dongkkase/Chrome_Library_Management/main/version.json";
    const currentVersion = chrome.runtime.getManifest().version;
    const now = Date.now();

    chrome.storage.local.get(['lastVersionCheckTime', 'latestVersionInfo'], async (data) => {
        const updateInterval = 12 * 60 * 60 * 1000; // 12시간 주기
        let shouldFetch = !data.lastVersionCheckTime || (now - data.lastVersionCheckTime > updateInterval);

        if (shouldFetch) {
            try {
                const response = await fetch(GITHUB_RAW_URL + "?t=" + now);
                if (response.ok) {
                    const latestData = await response.json();
                    chrome.storage.local.set({ lastVersionCheckTime: now, latestVersionInfo: latestData });
                    if (latestData && isNewerExtensionVersion(latestData.latest_version, currentVersion)) {
                        chrome.action.setBadgeText({ text: "NEW" });
                        chrome.action.setBadgeBackgroundColor({ color: "#dc3545" });
                    } else {
                        chrome.action.setBadgeText({ text: "" });
                    }
                }
            } catch (e) {}
        } else if (data.latestVersionInfo && isNewerExtensionVersion(data.latestVersionInfo.latest_version, currentVersion)) {
            chrome.action.setBadgeText({ text: "NEW" });
            chrome.action.setBadgeBackgroundColor({ color: "#dc3545" });
        } else {
            chrome.action.setBadgeText({ text: "" });
        }
    });
}

chrome.runtime.onUpdateAvailable.addListener(() => {
    scheduleStoreUpdateReload().catch(() => {});
});

let bookMutationQueue = Promise.resolve();

function enqueueBookMutation(operation) {
    const result = bookMutationQueue.then(operation, operation);
    bookMutationQueue = result.then(() => undefined, () => undefined);
    return result;
}

// 스토리지 변경 감지 리스너 추가 (옵션 설정 실시간 반영 및 레이스 컨디션 해결)
chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes.lastRegistrationCategory) {
        updateContextMenuCategories(changes.lastRegistrationCategory.newValue).catch(console.error);
    }
    if (areaName === 'local' && changes.editionKeywords) {
        const nextEditionKeywords = changes.editionKeywords.newValue;
        void enqueueBookMutation(async () => {
            setEditionKeywords(nextEditionKeywords);
            await bookStoreReindexAll();
            await bookStorePublishChange({
                type: 'reload',
                reason: 'edition-keywords-reindex'
            });
        }).catch(error => {
            console.error('도서 검색 키 재색인 실패:', error);
        });
    }
    if (areaName === 'local' && changes.openSlidePanel) {
        const isSlide = changes.openSlidePanel.newValue;
        if (chrome.action) {
            chrome.action.setPopup({ popup: isSlide ? "" : "options.html" });
        }
        if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
            chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: isSlide }).catch(console.error);
        }
    }
});

chrome.runtime.onInstalled.addListener(() => {
    SiteRules.migrateStorage().catch(error => console.error('사이트 규칙 이전 실패', error));
    createIndependentMenus();
    initSidePanelBehavior();
    checkUpdateInBackground();
    createDailySnapshot();
    chrome.alarms.create("updateCheckAlarm", { periodInMinutes: 720 });
});

chrome.runtime.onStartup.addListener(() => {
    SiteRules.migrateStorage().catch(error => console.error('사이트 규칙 이전 실패', error));
    createIndependentMenus();
    initSidePanelBehavior();
    checkUpdateInBackground();
    createDailySnapshot();
});

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === "updateCheckAlarm") {
        checkUpdateInBackground();
        createDailySnapshot();
    }
});

function getBookStoreErrorMessage(error) {
    if (error && error.message) return error.message;
    return String(error || '알 수 없는 오류');
}

async function handleMissingVolUpdate(message) {
    return bookStoreWithSyncLock(async () => {
        if (message.bookId === undefined || message.bookId === null) {
            throw new TypeError('누락 권수를 저장할 도서 ID가 없습니다.');
        }

        const missingVols = Array.isArray(message.missingVols)
            ? Array.from(new Set(message.missingVols.map(Number).filter(value => {
                return Number.isInteger(value) && value > 0;
            }))).sort((a, b) => a - b)
            : [];
        const data = await chrome.storage.local.get({ missingVolsMap: {} });
        const currentMap = data.missingVolsMap && typeof data.missingVolsMap === 'object'
            ? data.missingVolsMap
            : {};
        const missingVolsMap = {
            ...currentMap,
            [String(message.bookId)]: missingVols
        };
        const update = {
            bookId: message.bookId,
            missingVols,
            timestamp: Date.now()
        };

        await chrome.storage.local.set({ missingVolsMap, missingVolsUpdate: update });
        return update;
    });
}

function isShortcutDownloadSender(sender) {
    try {
        const hostname = new URL(sender.url || sender.tab?.url).hostname.toLowerCase();
        return ['tcafe21.com', 'lamu.club', 'chating.wiki'].some(domain => hostname === domain || hostname.endsWith(`.${domain}`));
    } catch (error) {
        return false;
    }
}

async function handleShortcutEverythingSearch(message, sender) {
    if (!isShortcutDownloadSender(sender)) return { ok: true, skipped: true };
    const settings = await chrome.storage.local.get({ enableShortcuts: false, searchEverythingOnDownload: false });
    if (settings.enableShortcuts !== true || settings.searchEverythingOnDownload !== true) return { ok: true, skipped: true };
    await customFiltersReady;
    const title = normalizeExactBookTitle(message.title);
    if (!title) return { ok: true, skipped: true };
    executeEverythingSearch(title, sender.tab?.id);
    return { ok: true };
}

async function handleDownloadBookUpdate(message, sender) {
    if (!isShortcutDownloadSender(sender)) return { ok: true, skipped: true };
    await customFiltersReady;
    return bookStoreWithSyncLock(async () => {
        const settings = await chrome.storage.local.get({ enableShortcuts: false, autoUpdateDownloadBook: false, missingVolsMap: {}, lastRegistrationCategory: 'uncategorized' });
        if (settings.enableShortcuts !== true || settings.autoUpdateDownloadBook !== true) return { ok: true, skipped: true };
        const title = String(message.title || '').trim();
        if (!title || !message.sourceTitle) return { ok: true, skipped: true };
        const metadata = DownloadBookUpdate.parseTitle(message.sourceTitle);
        const savedBook = await bookStoreApplyDownloadUpdate({
            id: message.bookId,
            title,
            categoryId: message.categoryId !== undefined
                ? normalizeBookCategory(message.categoryId)
                : message.bookId == null ? normalizeBookCategory(settings.lastRegistrationCategory) : undefined,
            rejectLowCoverageId: true
        }, metadata, settings.missingVolsMap);
        if (!savedBook) return { ok: true, skipped: true };
        await bookStorePublishChange({ type: 'upsert', reason: 'shortcut-download', book: savedBook });
        sendTabMessage(sender.tab?.id, { action: 'SHOW_TOAST', book: savedBook });
        return { ok: true, book: savedBook };
    });
}

async function deleteBookByMatchKey(title, tabId, reason, bookId = null, categoryId, undoContext = null) {
    try {
        await customFiltersReady;
        const targetMatchKey = getTitleMatchParts(title || '').matchKey;
        const deletedBook = await bookStoreDeleteByTarget({
            id: bookId,
            matchKey: targetMatchKey,
            title,
            categoryId,
            rejectLowCoverageId: true
        }, undoContext);

        if (!deletedBook) {
            sendTabMessage(tabId, {
                action: "SHOW_INFO_TOAST",
                msg: "❌ 등록된 데이터가 없어 삭제할 수 없습니다.",
                isError: true
            });
            return { ok: false, error: '등록된 데이터가 없습니다.' };
        }

        await bookStorePublishChange({
            type: 'delete',
            reason,
            id: deletedBook.id,
            book: deletedBook
        });
        sendTabMessage(tabId, { action: "SHOW_TOAST", book: deletedBook, isDelete: true, undoToken: deletedBook._quickUndoToken });
        return { ok: true, book: deletedBook };
    } catch (error) {
        const errorMessage = getBookStoreErrorMessage(error);
        console.error('도서 삭제 실패:', error);
        sendTabMessage(tabId, {
            action: "SHOW_INFO_TOAST",
            msg: `❌ 삭제 처리에 실패했습니다: ${errorMessage}`,
            isError: true
        });
        return { ok: false, error: errorMessage, code: error.code, candidates: error.candidates };
    }
}

async function handleContentUpdateBook(message) {
    await customFiltersReady;

    const messageBook = message.book && typeof message.book === 'object' ? message.book : null;
    const bookId = message.bookId ?? message.id ?? (messageBook ? messageBook.id : null);
    const lookupMatchKey = message.matchKey
        || message.cleanTitleStr
        || (message.originalTitle ? getTitleMatchParts(message.originalTitle).matchKey : '');

    const suppliedChanges = message.changes && typeof message.changes === 'object'
        ? message.changes
        : message.updates && typeof message.updates === 'object'
            ? message.updates
            : message.patch && typeof message.patch === 'object'
                ? message.patch
                : messageBook || {};
    const changes = {};
    ['title', 'type', 'resolution', 'lastVol', 'folderRule', 'date'].forEach(key => {
        if (Object.prototype.hasOwnProperty.call(suppliedChanges, key)) {
            changes[key] = suppliedChanges[key];
        }
    });

    if (message.title !== undefined) changes.title = message.title;
    if (message.date !== undefined) changes.date = message.date;

    const savedBook = await bookStorePutByTarget({ id: bookId, matchKey: lookupMatchKey, categoryId: message.categoryId }, existingBook => {
        if (!existingBook) {
            throw new Error('수정할 도서 데이터를 찾을 수 없습니다.');
        }

        const updatedBook = {
            ...existingBook,
            ...changes,
            id: existingBook.id,
            date: changes.date || new Date().toISOString()
        };
        updatedBook.title = String(updatedBook.title || '').trim();
        if (!updatedBook.title) throw new Error('도서 제목은 비워둘 수 없습니다.');
        return updatedBook;
    });
    await bookStorePublishChange({
        type: 'upsert',
        reason: 'content-update',
        book: savedBook
    });
    return savedBook;
}

function sanitizeBookTitleForStorage(title) {
    return cleanSiteTitle(
        String(title || '')
            .replace(/&lt;/gi, '(')
            .replace(/&gt;/gi, ')')
            .replace(/</g, '(')
            .replace(/>/g, ')')
    );
}

function normalizeExactBookTitle(title) {
    return String(title || '')
        .replace(/&lt;/gi, '(')
        .replace(/&gt;/gi, ')')
        .replace(/</g, '(')
        .replace(/>/g, ')')
        .replace(/[\u200B-\u200F\uFEFF\u202A-\u202E\u2060]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function stripEditionTagsForEverythingSearch(title) {
    return String(title || '')
        .replace(/\(([^()]*)\)|\[([^\[\]]*)\]|（([^（）]*)）|【([^【】]*)】|<([^<>]*)>/g, (fullMatch, round, square, fullWidthRound, lenticular, angle) => {
            const innerText = round ?? square ?? fullWidthRound ?? lenticular ?? angle ?? '';
            return isEditionQualifier(innerText) ? ' ' : fullMatch;
        })
        .replace(/\s+/g, ' ')
        .trim();
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const menuId = info.menuItemId;

  const selectorFields = {
      registerDetailSelector: "detailSelector",
      registerListSelector: "selector",
      registerHiddenSelector: "hiddenSelector"
  };
  if (Object.hasOwn(selectorFields, menuId)) {
      if (tab && tab.id) {
          sendTabMessage(tab.id, {
              action: "BM_SITE_PICK",
              field: selectorFields[menuId],
              fromContextMenu: true
          });
      }
      return;
  }

  await customFiltersReady;

  const clickedContext = await resolveContextMenuClickContext(info, tab);
  let rawTitle = clickedContext.title;
  if (!rawTitle) return;

  let cleanTitle = sanitizeBookTitleForStorage(rawTitle);

  if (clickedContext.hasTranslationEdition || hasTranslationEditionMarker(rawTitle)) {
      const baseTitle = stripTranslationEditionMarkers(cleanTitle);
      if (baseTitle) cleanTitle = `${baseTitle}(번역판)`;
  }

  if (!cleanTitle) {
      if (tab && tab.id) {
          sendTabMessage(tab.id, { action: "SHOW_INFO_TOAST", msg: "❌ 제목을 식별할 수 없어 취소되었습니다.", isError: true });
      }
      return; 
  }

  if (menuId === "searchBook") {
      chrome.tabs.create({ url: "https://www.google.com/search?q=" + encodeURIComponent(cleanTitle) }).catch(() => {});
      return;
  }

  if (menuId === "searchRidi") {
      performRidiSearch(cleanTitle);
      return;
  }

  if (menuId === "searchEverything") {
      executeEverythingSearch(cleanTitle, tab ? tab.id : null);
      return;
  }

    const settings = await chrome.storage.local.get({ lastRegistrationCategory: 'uncategorized' });
    const categoryId = normalizeBookCategory(settings.lastRegistrationCategory);
    const correctedTitle = clickedContext.categoryId === categoryId
        ? normalizeExactBookTitle(clickedContext.correctedTitle)
        : '';
    const bookId = correctedTitle ? clickedContext.correctedBookId : null;
    if (correctedTitle) cleanTitle = correctedTitle;

    if (menuId === "deleteBook") {
        await enqueueBookMutation(() => {
            return deleteBookByMatchKey(cleanTitle, tab ? tab.id : null, 'context-menu', bookId, categoryId);
        });
        return;
    }

    let type = "exclude";
    if (menuId === "addIncomplete") type = "incomplete";
    if (menuId === "addComplete") type = "complete";

    const resMatch = rawTitle.match(/\d{3,4}\s*p(?:x)?/gi);
    const resolution = resMatch ? Array.from(new Set(resMatch)).map(s => {
        let lower = s.toLowerCase();
        return lower.endsWith('px') ? lower : lower + 'x';
    }).join(',') : "";
    const lastVol = String(getBookVolume(rawTitle, 'context') || '');

    const dateString = new Date().toISOString();

    await enqueueBookMutation(() => processSaveQueue([{
        cleanTitle,
        matchKey: getTitleMatchParts(cleanTitle).matchKey,
        bookId,
        categoryId,
        resolution,
        lastVol,
        type,
        dateString,
        tabId: tab?.id
    }]));
});

function executeEverythingSearch(cleanTitle, tabId) {
    const searchTitle = stripEditionTagsForEverythingSearch(cleanTitle);

    if (tabId) {
        chrome.scripting.executeScript({
            target: { tabId: tabId },
            func: (title) => {
                let iframe = document.getElementById('bm-everything-iframe');
                if (!iframe) {
                    iframe = document.createElement('iframe');
                    iframe.id = 'bm-everything-iframe';
                    iframe.style.display = 'none';
                    document.body.appendChild(iframe);
                }
                iframe.src = "es:" + encodeURIComponent(title);
            },
            args: [searchTitle]
        }).catch(() => {
            chrome.tabs.create({ url: "es:" + encodeURIComponent(searchTitle) }).catch(() => {});
        });
    } else {
        chrome.tabs.create({ url: "es:" + encodeURIComponent(searchTitle) }).catch(() => {});
    }
}

async function processSaveQueue(tasks) {
    await customFiltersReady;
    const queuedTasks = Array.isArray(tasks) ? tasks : [];
    if (queuedTasks.length === 0) return { ok: true, books: [] };

    let lastSavedBook = null;
    let targetTabId = null;
    queuedTasks.forEach(task => {
        if (task.tabId) targetTabId = task.tabId;
    });

    try {
        await ensureBookStoreReady();
        const mutationEntries = queuedTasks.map(task => {
            const normalizedTaskTitle = String(task.cleanTitle || '').trim();
            const targetMatchKey = task.matchKey || getTitleMatchParts(normalizedTaskTitle).matchKey;
            return {
                target: {
                    id: task.bookId,
                    matchKey: targetMatchKey,
                    title: normalizedTaskTitle,
                    categoryId: task.categoryId,
                    rejectLowCoverageId: true
                },
                undoContext: task.undoContext,
                updateBook: existingBook => {
                    return existingBook ? {
                        ...existingBook,
                        lastVol: task.lastVol || existingBook.lastVol,
                        resolution: task.resolution || existingBook.resolution,
                        type: task.type,
                        date: task.dateString,
                        title: existingBook.title
                    }
                    : {
                        title: normalizedTaskTitle,
                        categoryId: normalizeBookCategory(task.categoryId),
                        type: task.type,
                        resolution: task.resolution,
                        lastVol: task.lastVol,
                        date: task.dateString
                    };
                }
            };
        });
        const mutationResult = await bookStorePutManyByTarget(mutationEntries);
        const savedChanges = mutationResult.books.map(book => ({ type: 'upsert', book }));
        lastSavedBook = mutationResult.books[mutationResult.books.length - 1] || null;

        const markerPayload = savedChanges.length === 1
            ? { type: 'upsert', reason: 'quick-action', book: lastSavedBook }
            : {
                type: 'batch',
                reason: 'quick-action-batch',
                changes: savedChanges,
                revision: mutationResult.revision
            };
        await bookStorePublishChange(markerPayload);

        if (targetTabId && lastSavedBook) {
            const msgBook = { ...lastSavedBook };
            if (queuedTasks.length > 1) {
                msgBook.title = "[총 " + queuedTasks.length + "건 연속 처리] " + msgBook.title;
            }
            const undoToken = queuedTasks.length === 1 ? mutationResult.undoTokens?.[0] : null;
            sendTabMessage(targetTabId, { action: "SHOW_TOAST", book: msgBook, undoToken });
        }
        return { ok: true, book: lastSavedBook, books: savedChanges.map(change => change.book) };
    } catch (error) {
        const errorMessage = getBookStoreErrorMessage(error);
        const errorTabId = targetTabId || queuedTasks.find(task => task.tabId)?.tabId;
        console.error('도서 저장 실패:', error);
        sendTabMessage(errorTabId, {
            action: "SHOW_INFO_TOAST",
            msg: `❌ 저장 처리에 실패했습니다: ${errorMessage}`,
            isError: true
        });
        return { ok: false, error: errorMessage, code: error.code, candidates: error.candidates };
    }
}

let downloadSpeedCache = {};
let progressInterval = null;

function startProgressBroadcasting() {
    if (progressInterval) return;
    progressInterval = setInterval(() => {
        chrome.downloads.search({ state: "in_progress" }, (results) => {
            results = results?.filter(item => !FileBackup.isBackupDownload(item));
            if (!results || results.length === 0) {
                clearInterval(progressInterval);
                progressInterval = null;
                broadcastToAllTabs({ action: "UPDATE_DOWNLOAD_PROGRESS", downloads: [] });
                return;
            }

            let now = Date.now();
            let progressData = results.map(dl => {
                let speed = 0;
                let cache = downloadSpeedCache[dl.id];

                if (cache) {
                    let timeDiff = (now - cache.lastTime) / 1000;
                    let bytesDiff = dl.bytesReceived - cache.lastBytes;
                    if (timeDiff > 0) {
                        speed = bytesDiff / timeDiff;
                    }
                }
                
                downloadSpeedCache[dl.id] = { lastBytes: dl.bytesReceived, lastTime: now };

                return {
                    id: dl.id,
                    filename: dl.filename.split(/[\\/]/).pop() || "알 수 없는 파일",
                    bytesReceived: dl.bytesReceived,
                    totalBytes: dl.totalBytes,
                    speed: speed,
                    state: dl.state
                };
            });

            broadcastToAllTabs({ action: "UPDATE_DOWNLOAD_PROGRESS", downloads: progressData });
        });
    }, 1000); 
}

function broadcastToAllTabs(message) {
    chrome.tabs.query({}, function(tabs) {
        for (let tab of tabs) {
            sendTabMessage(tab.id, message);
        }
    });
}

chrome.downloads.onCreated.addListener((downloadItem) => {
    if (FileBackup.isBackupDownload(downloadItem)) return;
    startProgressBroadcasting();
});

// [수정] 다운로드가 끝났을 때 메모리 누수 방지를 위해 제목 맵핑 데이터(downloadTitlesMap) 삭제
chrome.downloads.onChanged.addListener((delta) => {
    if (FileBackup.isBackupDownloadId(delta.id)) return;
    if (delta.state && delta.state.current === 'complete') {
        chrome.downloads.search({ id: delta.id }, (res) => {
            if (res && res[0] && !FileBackup.isBackupDownload(res[0])) {
                broadcastToAllTabs({ action: "DOWNLOAD_COMPLETE_TOAST", id: delta.id, filename: res[0].filename });
            }
        });
    }

    if (delta.state && (delta.state.current === 'complete' || delta.state.current === 'interrupted')) {
        delete downloadSpeedCache[delta.id];
        delete downloadTitlesMap[delta.id]; // 메모리 정리
        startProgressBroadcasting();
    }
});

// ==============================================================================
// VDH 충돌 완벽 차단: 스마트 스위치 (Smart Switch) 로직
// 평상시에는 리스너를 지워두고, 우리 도서를 다운받을 때만 찰나의 순간에 켭니다.
// ==============================================================================
let expectedDownloadFolder = null;
let hookFallbackTimer = null;

const dynamicFolderListener = (item, suggest) => {
    if (FileBackup.isBackupDownload(item)) return false;
    const targetPath = downloadTitlesMap[item.id] || pendingDownloadFolders.get(item.url) || expectedDownloadFolder;
    const safePath = sanitizeDownloadFolderPath(targetPath);
    if (safePath) {
        chrome.storage.local.get({ autoFolder: true }, (data) => {
            if (data.autoFolder !== false) {
                suggest({ filename: safePath + "/" + item.filename, conflictAction: "uniquify" });
                return;
            }
            suggest();
        });
        return true;
    }
    return false; 
};

// 1. 사용자가 도서 다운로드를 지시(DOWNLOAD_*)할 때만 스위치를 ON
chrome.runtime.onMessage.addListener((message) => {
    // Kiosk는 파일 주소가 확인된 뒤 해당 다운로드에만 폴더를 적용한다.
    if (message?.action === 'DOWNLOAD_KIO') return;
    const expectedFolder = message && (message.downloadFolder || message.title);
    if (message && message.action && message.action.startsWith("DOWNLOAD_") && expectedFolder) {
        expectedDownloadFolder = expectedFolder;
        enableDownloadFolderListener();
    }
});

function enableDownloadFolderListener() {
    if (!chrome.downloads.onDeterminingFilename.hasListener(dynamicFolderListener)) {
        chrome.downloads.onDeterminingFilename.addListener(dynamicFolderListener);
    }
    if (hookFallbackTimer) clearTimeout(hookFallbackTimer);
    hookFallbackTimer = setTimeout(() => {
        if (chrome.downloads.onDeterminingFilename.hasListener(dynamicFolderListener)) {
            chrome.downloads.onDeterminingFilename.removeListener(dynamicFolderListener);
            expectedDownloadFolder = null;
        }
    }, 3 * 60 * 1000);
}

// 2. 다운로드가 끝나면 즉시 스위치를 물리적으로 OFF (VDH에게 통제권 100% 반환)
chrome.downloads.onChanged.addListener((delta) => {
    if (FileBackup.isBackupDownloadId(delta.id)) return;
    if (delta.state && (delta.state.current === 'complete' || delta.state.current === 'interrupted')) {
        if (Object.keys(downloadTitlesMap).length === 0 && !pendingDownloadFolders.size) {
            // 진행 중인 우리 다운로드가 없다면 브라우저에서 리스너 완전 철거
            if (chrome.downloads.onDeterminingFilename.hasListener(dynamicFolderListener)) {
                chrome.downloads.onDeterminingFilename.removeListener(dynamicFolderListener);
                expectedDownloadFolder = null;
            }
        }
    }
});

/**
 * Resolves a transfer.it public link to the final MEGA download URL.
 * * @param {string} url - The original transfer.it URL (e.g., https://transfer.it/t/VNuLzl5xULIS)
 * @returns {Promise<string>} - The final direct download URL
 */
async function getTransferDownloadUrl(url) {
    try {
        // Step 1: Extract transfer_id from the URL
        const idMatch = url.match(/\/(?:t|s)\/([a-zA-Z0-9_-]+)/);
        if (!idMatch || !idMatch[1]) {
            throw new Error("Invalid transfer.it URL. Could not extract transfer ID.");
        }
        const transferId = idMatch[1];
        console.log("[Transfer.it] Extracted Transfer ID:", transferId);

        // Step 2: Call the internal transfer.it API to get the exact state
        const transferApiUrl = `https://transfer.it/api/transfer/${transferId}`;
        const transferApiRes = await fetch(transferApiUrl);
        
        if (!transferApiRes.ok) {
            throw new Error(`Failed to fetch transfer details (HTTP ${transferApiRes.status}). The link might be expired or invalid.`);
        }
        
        const transferData = await transferApiRes.json();
        const nParam = transferData.n;
        
        if (!nParam) {
            throw new Error("Security parameter 'n' is missing from the transfer.it API response.");
        }
        console.log("[Transfer.it] Successfully extracted 'n':", nParam);

        // Step 3: Call the MEGA API using the exact 'n' parameter
        const megaApiUrl = 'https://bt7.api.mega.co.nz/cs';
        const megaApiRes = await fetch(megaApiUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Referer': 'https://transfer.it/'
            },
            body: JSON.stringify([
                {
                    "a": "g",    // Action: Get file info/url
                    "g": 1,      // Request download link generation
                    "n": nParam  // Security node ID
                }
            ])
        });

        if (!megaApiRes.ok) {
            throw new Error(`MEGA API communication failed (HTTP ${megaApiRes.status})`);
        }
        
        const megaData = await megaApiRes.json();
        console.log("[Transfer.it] MEGA API Response:", megaData);

        // Step 4: Robust Error Handling for MEGA's proprietary error codes
        if (typeof megaData === 'number' && megaData < 0) {
            throw new Error(`MEGA API Error Code: ${megaData}`);
        }
        if (Array.isArray(megaData) && typeof megaData[0] === 'number' && megaData[0] < 0) {
            throw new Error(`MEGA API Error Array: ${megaData[0]}`);
        }

        // Step 5: Extract and return the final download URL
        if (!Array.isArray(megaData) || !megaData[0] || !megaData[0].g) {
            throw new Error("MEGA API did not return a valid download URL.");
        }

        const finalUrl = megaData[0].g;
        console.log("[Transfer.it] Final Download URL Resolved:", finalUrl);

        return finalUrl;

    } catch (error) {
        console.error("[Transfer.it] Resolution Error:", error);
        throw error; // Re-throw to be handled by the caller
    }
}


// [수정] 활성 탭 종료 시 왼쪽 탭으로 포커스 이동시키는 매크로 로직 (크롬 레이스 컨디션 완벽 대응)
let focusWindowStates = {}; 
let focusTabIndices = {};

function initFocusLeftMacro() {
    if (!chrome.tabs) return;

    // 전체 탭 인덱스 및 활성 상태 초기화
    chrome.tabs.query({}, tabs => {
        tabs.forEach(t => {
            focusTabIndices[t.id] = t.index;
            if (t.active) {
                focusWindowStates[t.windowId] = { activeTabId: t.id, prevTabId: null, lastSwitchTime: 0 };
            }
        });
    });

    // 탭 이동, 생성 시 인덱스 업데이트
    const updateIndices = () => {
        chrome.tabs.query({}, tabs => {
            tabs.forEach(t => focusTabIndices[t.id] = t.index);
        });
    };
    
    chrome.tabs.onCreated.addListener(updateIndices);
    chrome.tabs.onMoved.addListener(updateIndices);
    chrome.tabs.onAttached.addListener(updateIndices);
    chrome.tabs.onDetached.addListener(updateIndices);

    // 탭 활성화 변경 시 히스토리 기록 (크롬의 자동 포커스 이동 이벤트 캐치)
    chrome.tabs.onActivated.addListener(activeInfo => {
        let win = focusWindowStates[activeInfo.windowId] || { activeTabId: null, prevTabId: null, lastSwitchTime: 0 };
        win.prevTabId = win.activeTabId;
        win.activeTabId = activeInfo.tabId;
        win.lastSwitchTime = Date.now(); // 포커스가 바뀐 시간 기록
        focusWindowStates[activeInfo.windowId] = win;
    });

    // 탭 삭제 이벤트 감지
    chrome.tabs.onRemoved.addListener((tabId, removeInfo) => {
        if (removeInfo.isWindowClosing) return;

        chrome.storage.local.get({ focusLeftTab: false }, (data) => {
            if (!data.focusLeftTab) return;

            let win = focusWindowStates[removeInfo.windowId];
            let closedIndex = focusTabIndices[tabId];

            // 탭이 닫힐 때 크롬이 자동으로 우측 탭을 포커스하는 찰나의 시간(약 100ms 이내)을 계산하여 
            // 실제로 활성화되어 있던 탭이 닫힌 것인지 정확하게 판별합니다.
            let wasActive = false;
            if (win) {
                if (win.activeTabId === tabId) {
                    wasActive = true;
                } else if (win.prevTabId === tabId && (Date.now() - win.lastSwitchTime < 150)) {
                    wasActive = true;
                }
            }

            // 활성화 상태였던 탭이 닫혔고, 왼쪽에 탭이 존재한다면 강제 이동
            if (wasActive && closedIndex > 0) {
                let leftIndex = closedIndex - 1;
                
                chrome.tabs.query({ windowId: removeInfo.windowId }, (tabs) => {
                    let leftTab = tabs.find(t => t.index === leftIndex);
                    if (leftTab) {
                        chrome.tabs.update(leftTab.id, { active: true });
                    }
                });
            }
            
            delete focusTabIndices[tabId];
        });
    });
}

initFocusLeftMacro();

void GoogleBookSync.initialize({ syncOnStart: false }).catch(() => {});
void FileBackup.initialize();
