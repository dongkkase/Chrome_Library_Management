// common.js (공통 정규식 관리 파일)
const BOOK_CATEGORIES = Object.freeze([
    { id: 'uncategorized', label: '미분류' },
    { id: 'comic', label: '만화' },
    { id: 'epub', label: '도서(EPUB)' },
    { id: 'pdf', label: '도서(PDF)' },
    { id: 'txt', label: '도서(TXT)' },
    { id: 'scan', label: '도서(SCAN)' },
    { id: 'audiobook', label: '오디오북' },
    { id: 'video', label: '영상' },
    { id: 'other', label: '기타' }
].map(category => Object.freeze(category)));

function normalizeBookCategory(categoryId) {
    return BOOK_CATEGORIES.some(category => category.id === categoryId) ? categoryId : 'uncategorized';
}

function getBookCategoryLabel(categoryId) {
    return BOOK_CATEGORIES.find(category => category.id === normalizeBookCategory(categoryId)).label;
}

function getCategorizedBookMatchKey(matchKey, categoryId) {
    return `${normalizeBookCategory(categoryId)}::${String(matchKey || '')}`;
}

function normalizeKioShareUrl(value) {
    try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol) || url.hostname !== 'kio.ac'
            || url.username || url.password || url.port) return '';
        // Kiosk는 128비트 ID를 22자로 표기하므로 첫 자리는 2비트만 사용한다.
        const match = url.pathname.match(/^\/c\/([a-d][a-zA-Z0-9_-]{21})\/?$/);
        return match ? 'https://kio.ac/c/' + match[1] : '';
    } catch (_) {
        return '';
    }
}

function compareExtensionVersions(leftVersion, rightVersion) {
    const normalizeVersion = (version) => String(version || '')
        .replace(/^v/i, '')
        .split('.')
        .map(part => {
            const match = part.match(/^\d+/);
            return match ? Number(match[0]) : 0;
        });

    const leftParts = normalizeVersion(leftVersion);
    const rightParts = normalizeVersion(rightVersion);
    const maxLength = Math.max(leftParts.length, rightParts.length);

    for (let index = 0; index < maxLength; index++) {
        const leftPart = leftParts[index] || 0;
        const rightPart = rightParts[index] || 0;
        if (leftPart > rightPart) return 1;
        if (leftPart < rightPart) return -1;
    }

    return 0;
}

function isNewerExtensionVersion(candidateVersion, currentVersion) {
    if (!candidateVersion || !currentVersion) return false;
    return compareExtensionVersions(candidateVersion, currentVersion) > 0;
}

let globalFilters = [
    "⁜",
    "＃","＆","＊","＠","§","※","☆","★",
    "○","●","◎","◇","◆","□","■","△","▲",
    "▽","▼","→","←","↑","↓","↔","〓","◁",
    "◀","▷","▶","♤","♠","♡","♥","♧",
    "♣","⊙","◈","▣","◐","◑","▒","▤",
    "▥","▨","▧","▦","▩","♨","☏","☎",
    "☜","☞","¶","†","‡","↕","↗","↙","↖","↘",
    "♭","♩","♪","♬","㉿","㈜","№","㏇","™","㏂","㏘","℡","®","ª","º",    
    "_", "__", "=", "❤️",  "⭐", "한방팩", "묶음팩", "[완결]", "직작 |", 
    "상/하권", "상,하권", "상-하권", "상~하", "상,하", "상/하", 
    "[미완결]", "[미완]", "(미완결)", "(미완)",
    "$공금$직", "$공금$", "(19)",
    "신규 19禁)", "라노벨)", "(라노벨)", "이펍 >>", "신작 )", "(금일완결)",
    "(지원사격)", "지원사격)", "(지원)", "지원)", "[지원]", "지원]", "지원 -", "Web툰", "(웹툰)", "( 웹툰)", " 웹툰)", "웹툰)", "웹툰",
    "(신작완결)", "갱신 19禁완)", "19禁완)", "(완결)", "완결)", "완결]", "★★★★신작완결)", "(최신완결)", "최신완결)", 
    "(신작)","신작)", "신작]", "PDF", "epub", "完",
    "Ebook 본", "ㅂ", "시리즈 모음팩",
    "♣갱신♣", "갱신 ",
    "(번역)", "번역)", "上", "下", "☎", ".txt", "♣",
    // "", "", "", "", "", "", "", "", "", "",
    // "", "", "", "", "", "", "", "", "", "",
    "✅", "✓", "신규 19禁", 
];

let defaultCustomFilters = [];
let userCustomFilters = [];
let globalCustomFilters = [];

function rebuildGlobalCustomFilters() {
    globalCustomFilters = [...defaultCustomFilters, ...userCustomFilters];
}

function validateCustomFilterList(value, sourceName) {
    if (!Array.isArray(value)) throw new Error(`${sourceName}의 최상위 값은 배열이어야 합니다.`);

    const invalidIndex = value.findIndex(filter => typeof filter !== 'string' || !filter.trim());
    if (invalidIndex >= 0) throw new Error(`${sourceName}의 ${invalidIndex + 1}번째 값이 유효한 문자열이 아닙니다.`);
    return [...value];
}

async function loadDefaultCustomFilters() {
    try {
        if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.getURL !== 'function') return;

        const response = await fetch(chrome.runtime.getURL('author.json'));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        defaultCustomFilters = validateCustomFilterList(await response.json(), 'author.json');
    } catch (error) {
        console.error('author.json 기본 필터를 불러오지 못했습니다.', error);
    } finally {
        rebuildGlobalCustomFilters();
    }
}

const defaultCustomFiltersReady = loadDefaultCustomFilters();
let customFiltersReady = defaultCustomFiltersReady;

const defaultEditionKeywords = [
    "신장판", "개정판", "애장판", "완전판", "개정 완전판", "특별합본판",
    "합본판", "특장판", "증보판", "컬러판", "리마스터판", "리뉴얼판", "번역판", "소책자",
];

let globalEditionKeywords = [...defaultEditionKeywords];
let globalEditionKeywordKeys = defaultEditionKeywords.map(normalizeTitleText);
let globalEditionKeywordEntries = defaultEditionKeywords
    .map(keyword => createEditionKeywordEntry(keyword, normalizeTitleText(keyword)))
    .sort((a, b) => b.key.length - a.key.length);

function getDefaultEditionKeywords() {
    return [...defaultEditionKeywords];
}

function normalizeTitleText(value) {
    return (value || '')
        .replace(/[^a-zA-Z0-9가-힣ㄱ-ㅎㅏ-ㅣ\sぁ-んァ-ヶー一-龥]/g, '')
        .toLowerCase()
        .trim()
        .replace(/\s+/g, '');
}

const TRANSLATION_EDITION_KEY = normalizeTitleText('번역판');
const LEADING_TRANSLATION_EDITION_MARKER_REGEX = /^\s*번역\s*\)(?=\s|$)\s*/;
const TRANSLATION_EDITION_TOKEN_KEYS = new Set(['번역', 'ai번역', 'ai', TRANSLATION_EDITION_KEY]);
const TRANSLATION_METADATA_TOKEN_KEYS = new Set([...TRANSLATION_EDITION_TOKEN_KEYS, '워마', '워터마크']);

function isTranslationEditionToken(value, allowCompoundMetadata = false) {
    const normalizedValue = normalizeTitleText(value);
    if (TRANSLATION_EDITION_TOKEN_KEYS.has(normalizedValue)) return true;
    if (!allowCompoundMetadata) return false;

    const tagTokens = String(value || '')
        .split(/[,，、]/)
        .map(token => token.toLowerCase().replace(/\s+/g, '').trim())
        .filter(Boolean);
    return tagTokens.length > 1
        && tagTokens.some(token => TRANSLATION_EDITION_TOKEN_KEYS.has(token))
        && tagTokens.every(token => TRANSLATION_METADATA_TOKEN_KEYS.has(token));
}

function isTranslationEditionBracket(fullMatch, innerText) {
    const openingBracket = String(fullMatch || '').trim().charAt(0);
    if (openingBracket !== '[' && openingBracket !== '(') return false;
    return isTranslationEditionToken(innerText, openingBracket === '[');
}

function isOriginalEditionBracket(fullMatch, innerText) {
    const openingBracket = String(fullMatch || '').trim().charAt(0);
    return (openingBracket === '[' || openingBracket === '(') && normalizeTitleText(innerText) === '원본';
}

function hasTranslationEditionMarker(value) {
    const source = String(value || '');
    if (LEADING_TRANSLATION_EDITION_MARKER_REGEX.test(source)) return true;

    let hasBracketMarker = false;
    replaceParentheticalSegments(source, (fullMatch, innerText) => {
        if (isTranslationEditionBracket(fullMatch, innerText)) hasBracketMarker = true;
        return fullMatch;
    });
    if (hasBracketMarker) return true;
    return /(^|[\s|\/_\-:：·・])번역(?=$|[\s|\/_\-:：·・])/i.test(source);
}

function stripTranslationEditionMarkers(value) {
    const withoutLeadingMarker = String(value || '').replace(LEADING_TRANSLATION_EDITION_MARKER_REGEX, '');
    const withoutBracketMarkers = replaceParentheticalSegments(withoutLeadingMarker, (fullMatch, innerText) => {
        return isTranslationEditionBracket(fullMatch, innerText) ? ' ' : fullMatch;
    });

    return withoutBracketMarkers
        .replace(/(^|[\s|\/_\-:：·・])번역(?=$|[\s|\/_\-:：·・])/gi, '$1')
        .replace(/\s+/g, ' ')
        .trim();
}

function getBookMissingVols(book, missingVolsMap) {
    if (!book) return [];

    const bookId = String(book.id);
    if (missingVolsMap && Object.prototype.hasOwnProperty.call(missingVolsMap, bookId)) {
        const storedVols = missingVolsMap[bookId];
        return Array.isArray(storedVols) ? storedVols : [];
    }

    return Array.isArray(book.missingVols) ? book.missingVols : [];
}

function setEditionKeywords(words) {
    const source = Array.isArray(words) ? [...words, '번역판'] : defaultEditionKeywords;
    const uniqueWords = new Map();

    source.forEach(word => {
        const displayWord = String(word || '').trim();
        const normalizedWord = normalizeTitleText(displayWord);
        if (displayWord && normalizedWord && !uniqueWords.has(normalizedWord)) {
            uniqueWords.set(normalizedWord, displayWord);
        }
    });

    globalEditionKeywords = Array.from(uniqueWords.values());
    globalEditionKeywordKeys = Array.from(uniqueWords.keys());
    globalEditionKeywordEntries = Array.from(uniqueWords.entries())
        .map(([key, keyword]) => createEditionKeywordEntry(keyword, key))
        .sort((a, b) => b.key.length - a.key.length);
}

function getEditionKeywordsSignature() {
    return [...globalEditionKeywordKeys].sort().join('|');
}

function getEditionQualifierInfo(value) {
    const normalizedValue = normalizeTitleText(value);
    if (!normalizedValue) return { type: 'unknown', editionKey: '' };

    for (const entry of globalEditionKeywordEntries) {
        const keywordIndex = normalizedValue.indexOf(entry.key);
        if (keywordIndex < 0) continue;

        const prefix = normalizedValue.slice(0, keywordIndex);
        const suffix = normalizedValue.slice(keywordIndex + entry.key.length);
        const hasNegativePrefix = /(?:아닌|비|非|not)$/.test(prefix);
        const hasNegativeSuffix = /^(?:이?아님|이?아닌|아니|아닙|아니에요|아니오|제외|없음|미포함|비해당|not|x)/.test(suffix);

        if (hasNegativePrefix || hasNegativeSuffix) {
            return { type: 'negative', editionKey: '', negatedEditionKey: entry.key };
        }

        return { type: 'positive', editionKey: entry.key };
    }

    return { type: 'unknown', editionKey: '' };
}

function isEditionQualifier(value) {
    return getEditionQualifierInfo(value).type === 'positive';
}

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function createEditionKeywordEntry(keyword, key) {
    const keywordPattern = keyword
        .trim()
        .split(/\s+/)
        .map(escapeRegExp)
        .join('\\s+');

    return {
        keyword,
        key,
        trailingPattern: new RegExp(`(?:^|[\\s\\-_:：·・])(${keywordPattern})$`, 'i')
    };
}

function getTrailingEditionQualifier(value) {
    const trimmedValue = String(value || '').trim();
    if (!trimmedValue) return null;

    for (const entry of globalEditionKeywordEntries) {
        const match = trimmedValue.match(entry.trailingPattern);
        if (!match) continue;

        const baseTitle = trimmedValue
            .substring(0, match.index)
            .replace(/[\s\-_:：·・]+$/g, '')
            .trim();
        if (!baseTitle) continue;

        return { baseTitle, editionKey: entry.key, displayKeyword: entry.keyword };
    }

    return null;
}

function normalizeTrailingEditionTitle(value) {
    const trailingEdition = getTrailingEditionQualifier(value);
    if (!trailingEdition) return value;
    return `${trailingEdition.baseTitle}(${trailingEdition.displayKeyword})`;
}

function replaceParentheticalSegments(value, replacer) {
    return (value || '').replace(
        /\(([^()]*)\)|\[([^\[\]]*)\]|（([^（）]*)）|【([^【】]*)】|<([^<>]*)>/g,
        (fullMatch, round, square, fullWidthRound, lenticular, angle, offset, sourceText) => {
            const innerText = round ?? square ?? fullWidthRound ?? lenticular ?? angle ?? '';
            return replacer(fullMatch, innerText, { offset, sourceText, lenticular: lenticular !== undefined });
        }
    );
}

function getEditionQualifiers(value) {
    const qualifiers = [];
    const qualifierKeys = new Set();

    replaceParentheticalSegments(value, (fullMatch, innerText) => {
        const displayQualifier = innerText.trim();
        const qualifierInfo = getEditionQualifierInfo(displayQualifier);
        const qualifierKey = qualifierInfo.editionKey;

        if (qualifierInfo.type === 'positive' && qualifierKey && !qualifierKeys.has(qualifierKey)) {
            qualifierKeys.add(qualifierKey);
            qualifiers.push({ key: qualifierKey, display: displayQualifier });
        }

        return fullMatch;
    });

    return qualifiers;
}

function getTitleMatchParts(title) {
    const normalizedTitle = (title || '')
        .replace(/&lt;/gi, '(')
        .replace(/&gt;/gi, ')')
        .replace(/</g, '(')
        .replace(/>/g, ')')
        .replace(/[.\s]+$/, '');
    const editionQualifiers = [];
    let hasNegativeEditionQualifier = false;
    let hasOriginalEditionMarker = false;
    const hasLeadingTranslationEditionMarker = LEADING_TRANSLATION_EDITION_MARKER_REGEX.test(normalizedTitle);
    if (hasLeadingTranslationEditionMarker) editionQualifiers.push(TRANSLATION_EDITION_KEY);

    const titleWithoutLeadingTranslationMarker = normalizedTitle.replace(LEADING_TRANSLATION_EDITION_MARKER_REGEX, ' ');
    let baseTitle = replaceParentheticalSegments(titleWithoutLeadingTranslationMarker, (fullMatch, innerText, segmentInfo) => {
        if (isTranslationEditionBracket(fullMatch, innerText)) {
            editionQualifiers.push(TRANSLATION_EDITION_KEY);
            return ' ';
        }
        if (isOriginalEditionBracket(fullMatch, innerText)) {
            hasOriginalEditionMarker = true;
            return ' ';
        }
        const qualifierInfo = getEditionQualifierInfo(innerText);
        if (qualifierInfo.type === 'positive' && qualifierInfo.editionKey) editionQualifiers.push(qualifierInfo.editionKey);
        else if (qualifierInfo.type === 'negative') hasNegativeEditionQualifier = true;
        else if (segmentInfo.lenticular) {
            const nextText = segmentInfo.sourceText.slice(segmentInfo.offset + fullMatch.length);
            if (/^[의이가은는을를와과로께서]/.test(nextText)) return ` ${innerText} `;
        }
        return ' ';
    });

    baseTitle = baseTitle.replace(/(^|[\s|\/_\-:：·・])번역(?=$|[\s|\/_\-:：·・])/gi, (fullMatch, prefix) => {
        editionQualifiers.push(TRANSLATION_EDITION_KEY);
        return prefix;
    });

    let trailingEdition = getTrailingEditionQualifier(baseTitle);
    while (trailingEdition) {
        editionQualifiers.push(trailingEdition.editionKey);
        baseTitle = trailingEdition.baseTitle;
        trailingEdition = getTrailingEditionQualifier(baseTitle);
    }

    const baseOriginal = (baseTitle || '')
        .replace(/[^a-zA-Z0-9가-힣ㄱ-ㅎㅏ-ㅣ\sぁ-んァ-ヶー一-龥]/g, '')
        .toLowerCase()
        .trim()
        .replace(/\s+/g, ' ');
    const baseNoSpace = baseOriginal.replace(/\s+/g, '');
    const editionKey = Array.from(new Set(editionQualifiers)).sort().join('|');
    const editionState = editionKey ? 'positive' : (hasNegativeEditionQualifier || hasOriginalEditionMarker ? 'standard' : 'unknown');

    return {
        baseOriginal,
        baseNoSpace,
        editionKey,
        editionState,
        translationState: editionQualifiers.includes(TRANSLATION_EDITION_KEY)
            ? 'translated'
            : (hasOriginalEditionMarker ? 'original' : 'unknown'),
        matchKey: editionKey ? `${baseNoSpace}::${editionKey}` : baseNoSpace
    };
}

// 기본 필터와 사용자가 저장한 필터를 모두 불러온 뒤 제목 정제를 시작합니다.
if (typeof chrome !== 'undefined' && chrome.storage) {
    let userCustomFiltersRevision = 0;
    const initialUserCustomFiltersRevision = userCustomFiltersRevision;
    const storedCustomFiltersReady = new Promise(resolve => {
        try {
            chrome.storage.local.get({ filterWords: [], editionKeywords: getDefaultEditionKeywords() }, (data) => {
                const storedData = data || {};
                if (userCustomFiltersRevision === initialUserCustomFiltersRevision) {
                    userCustomFilters = Array.isArray(storedData.filterWords) ? storedData.filterWords : [];
                    rebuildGlobalCustomFilters();
                }
                setEditionKeywords(storedData.editionKeywords);
                resolve();
            });
        } catch (error) {
            console.error('사용자 필터를 불러오지 못했습니다.', error);
            resolve();
        }
    });
    customFiltersReady = Promise.all([defaultCustomFiltersReady, storedCustomFiltersReady]);

    // 옵션창에서 단어가 추가/삭제되면 즉시 캐시를 업데이트합니다.
    chrome.storage.onChanged.addListener((changes, namespace) => {
        if (namespace === 'local' && changes.filterWords) {
            userCustomFiltersRevision++;
            userCustomFilters = Array.isArray(changes.filterWords.newValue) ? changes.filterWords.newValue : [];
            rebuildGlobalCustomFilters();
        }
        if (namespace === 'local' && changes.editionKeywords) {
            setEditionKeywords(changes.editionKeywords.newValue);
        }
    });
}

// [신규 추가] 의미 없는 댓글 판별 키워드 및 함수
const uselessCommentKeywords = [
    "감사합니다", "고맙습니다", "감사", "수고", "잘볼게요", "잘볼께요", 
    "잘보겠습니다", "ㄱㅅ", "ㄳ", "감사요", "감솨", "수고하셨습니다", "수고하세요",
    "잘봤습니다", "잘봤어요", "감사합니당", '소중한 자료 감사합니다', '잘받겟습니다', '잘받았습니다',
    '확인했습니다', '확인', '학인했어요', '잘받앗습니다', '잘받앗어요', '받아갑니다'
];

const USELESS_COMMENT_SIMILARITY_THRESHOLD = 80;
const normalizedUselessCommentKeywords = uselessCommentKeywords
    .map(normalizeCommentText)
    .filter(Boolean);

function normalizeCommentText(text) {
    return (text || '')
        .replace(/<[^>]+>/g, '')
        .replace(/[^가-힣ㄱ-ㅎㅏ-ㅣa-zA-Z0-9]/g, '')
        .toLowerCase();
}

function calculateCommentSimilarity(source, target) {
    if (source === target) return 100;
    if (!source || !target) return 0;

    const maxLength = Math.max(source.length, target.length);
    const minLength = Math.min(source.length, target.length);
    if ((minLength / maxLength) * 100 < USELESS_COMMENT_SIMILARITY_THRESHOLD) return 0;

    let previousRow = new Uint16Array(target.length + 1);
    let currentRow = new Uint16Array(target.length + 1);
    for (let j = 0; j <= target.length; j++) previousRow[j] = j;

    for (let i = 1; i <= source.length; i++) {
        currentRow[0] = i;
        for (let j = 1; j <= target.length; j++) {
            const substitutionCost = source[i - 1] === target[j - 1] ? 0 : 1;
            currentRow[j] = Math.min(
                previousRow[j] + 1,
                currentRow[j - 1] + 1,
                previousRow[j - 1] + substitutionCost
            );
        }
        [previousRow, currentRow] = [currentRow, previousRow];
    }

    return ((maxLength - previousRow[target.length]) / maxLength) * 100;
}

function isUselessComment(text) {
    const cleanText = normalizeCommentText(text);
    if (!cleanText) return false;

    return normalizedUselessCommentKeywords.some(keyword =>
        calculateCommentSimilarity(cleanText, keyword) >= USELESS_COMMENT_SIMILARITY_THRESHOLD
    );
}

// 제목 끝의 보조 권수 표기만 해석합니다. 포함 범위가 없는 괄호 숫자는 최대 권수로만 사용합니다.
function parseBookVolumeSuffix(value) {
    const source = String(value || '')
        .replace(/[\u200B-\u200F\uFEFF\u202A-\u202E\u2060]/g, '')
        .replace(/\\~/g, '~');
    // 인덱스 길이가 같은 전각 메타데이터 문자만 변환하고 제목의 원래 표기는 보존합니다.
    const text = source.replace(/[０-９Ｅｅ（）［］]/g, character => character.normalize('NFKC'));
    if (!/\d\s*E|완외|\(\s*\d+\s*\)/i.test(text)) return null;
    let core = text.trimEnd();
    const metadataPattern = /^(?:완결|미완결|완|미완|\d{3,4}\s*p(?:x)?|\d+(?:[.,]\d+)?\s*(?:KB|MB|GB|TB)|epub|pdf|txt)$/i;
    while (core) {
        const bracket = core.match(/\(([^()]*)\)$|\[([^\[\]]*)\]$|【([^【】]*)】$/);
        if (bracket && (metadataPattern.test((bracket[1] ?? bracket[2] ?? bracket[3]).trim())
            || isEditionQualifier(bracket[1] ?? bracket[2] ?? bracket[3]))) {
            core = core.slice(0, bracket.index).trimEnd();
            continue;
        }
        const token = core.match(/\s+(?:완결|미완결|완|미완|\d{3,4}\s*p(?:x)?|\d+(?:[.,]\d+)?\s*(?:KB|MB|GB|TB)|epub|pdf|txt)$/i);
        if (!token) break;
        core = core.slice(0, token.index).trimEnd();
    }

    const tail = source.slice(core.length);
    const validVolume = number => Number.isSafeInteger(number) && number > 0 && number <= 100000;
    const makeResult = (match, lastVolume, replacement = '') => {
        const prefix = source.slice(0, match.index).trimEnd();
        if (!prefix || !replaceParentheticalSegments(prefix, () => '').trim()) return null;
        return {
            lastVolume,
            title: prefix + tail,
            volumeText: core.slice(0, match.index).trimEnd() + (replacement ? ` ${replacement}` : '') + tail
        };
    };

    const episode = core.match(/\s+(\d+)(?:\s*[~\-～〜〰∼–—ㅡ_]\s*(\d+))?\s*E(?:\s*\(\s*(\d+)(?:\s*[~\-～〜〰∼–—ㅡ_]\s*(\d+))?\s*\))?$/i);
    if (episode) {
        const start = Number(episode[4] ? episode[3] : episode[1]);
        const end = Number(episode[4] || episode[2] || episode[1]);
        if (episode.slice(1).some(number => number !== undefined && !validVolume(Number(number))) || start > end) return null;
        const explicitVolume = /\d+\s*(?:권|화)(?![가-힣a-zA-Z0-9])/.test(core.slice(0, episode.index));
        return makeResult(episode, explicitVolume ? 0 : end,
            explicitVolume ? '' : start === end ? `${end}권` : `${start}~${end}권`);
    }

    const extra = core.match(/\s+완외(?:\s*\(\s*(\d+)\s*\+\s*(\d+)\s*\))?$/);
    if (extra) {
        const mainVolume = Number(extra[1]);
        const extraVolume = Number(extra[2]);
        const lastVolume = validVolume(mainVolume) && Number.isSafeInteger(extraVolume)
            && extraVolume >= 0 && extraVolume <= 100000 ? mainVolume : 0;
        return makeResult(extra, lastVolume);
    }

    const count = core.match(/\(\s*(\d+)\s*\)$/);
    if (!count) return null;
    const number = Number(count[1]);
    // 연령 표시와 연도로 보이는 숫자는 단위 없는 권수로 추정하지 않습니다.
    const lastVolume = validVolume(number) && number !== 15 && number !== 19
        && !(number >= 1000 && number <= 2999) ? number : 0;
    return makeResult(count, lastVolume);
}

function getBookVolume(value, mode = 'site') {
    const text = String(value || '');
    const suffix = parseBookVolumeSuffix(text);
    const volumeText = suffix ? suffix.volumeText : text;
    // 기존 경로별 범위 구분자와 일괄 등록의 '부' 지원을 유지합니다.
    const rangePattern = mode === 'bulk'
        ? /(\d+)\s*(?:권|화|부(?!터))?\s*[~\-ㅡ]\s*(\d+)(?!\d|\s*(?:px|p)\b)/i
        : mode === 'context'
            ? /(\d+)\s*(?:권|화)?\s*[\~\-～〜〰∼–—ㅡ_\/&・·･]\s*(\d+)(?!\d|\s*(?:px|p)\b)/i
            : /(\d+)\s*(?:권|화)?\s*[\~\-～〜〰∼–—ㅡ_,\/&・·･]\s*(\d+)(?!\d|\s*(?:px|p)\b)/i;
    const range = volumeText.match(rangePattern);
    const single = volumeText.match(mode === 'bulk' ? /(\d+)\s*(?:권|완결|화|부(?!터))/ : /(\d+)\s*(?:권|화)/);
    if (range) return Number(range[2]);
    if (single) return Number(single[1]);
    if (suffix) return suffix.lastVolume;
    const trailing = text.match(mode === 'bulk' ? /(\d+)\s*$/ : /(\d+)\s*(?=[\[\(]|$)/);
    return trailing ? Number(trailing[1]) : 0;
}

function cleanSiteTitle(title) {
    if (!title) return "";

    let rawTitle = (title || '')
        .replace(/&lt;/gi, '(')
        .replace(/&gt;/gi, ')')
        .replace(/</g, '(')
        .replace(/>/g, ')')
        .replace(/\\~/g, '~');

    const hasMarkdownLink = /\[[^\]]+\]\((?:https?:\/\/|\/)[^)]+\)/i.test(title);

    // 눈에 보이지 않는 유령 공백(Zero-Width Space) 완전히 분쇄
    let cleaned = rawTitle.replace(/[\u200B-\u200F\uFEFF\u202A-\u202E\u2060]/g, '');

    if (hasMarkdownLink) {
        cleaned = cleaned
            .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]+\)/gi, ' $1 ')
            .replace(/https?:\/\/[^\s"'<>]+/gi, ' ');
    }

    // @, 전각 @, ⓒ 뒤의 저자명과 권수 메타데이터를 함께 제거합니다.
    const authorMarkerMatch = cleaned.match(/[@＠ⓒ]\s*(?=\S)/);
    if (authorMarkerMatch && authorMarkerMatch.index > 0 && cleaned.substring(0, authorMarkerMatch.index).trim()) {
        cleaned = cleaned.substring(0, authorMarkerMatch.index);
    }

    if (globalFilters && globalFilters.length > 0) {
        const sortedFilters = [...globalFilters].sort((a, b) => b.length - a.length);

        sortedFilters.forEach(word => {
            const trimWord = word.trim();
            if (['~', '-', '～', '〜', '〰', '∼', '–', '—', '_', '__'].includes(trimWord)) return;

            const safeWord = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(safeWord, 'gi');
            cleaned = cleaned.replace(regex, ' ');
        });
    }

    // 한번 더 삭제 처리
    if (globalFilters && globalFilters.length > 0) {
        const sortedFilters = [...globalFilters].sort((a, b) => b.length - a.length);

        sortedFilters.forEach(word => {
            const trimWord = word.trim();
            if (['~', '-', '～', '〜', '〰', '∼', '–', '—', '_', '__'].includes(trimWord)) return;

            const safeWord = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(safeWord, 'gi');
            cleaned = cleaned.replace(regex, ' ');
        });
    }

    // 최우선 적용: 사용자가 등록한 금지어를 가장 먼저 삭제합니다.
    if (globalCustomFilters && globalCustomFilters.length > 0) {
        const sortedFilters = [...globalCustomFilters].sort((a, b) => b.length - a.length);

        sortedFilters.forEach(word => {
            const trimWord = word.trim();
            if (['~', '-', '～', '〜', '〰', '∼', '–', '—', '_', '__'].includes(trimWord)) return;

            const safeWord = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(safeWord, 'gi');
            cleaned = cleaned.replace(regex, ' ');
        });
    }

    // 꼬리표 및 찌꺼기 먼저 제거
    cleaned = cleaned
        .replace(/<[!]--[\s\S]*?-->/g, '')
        .replace(/<(?:span|div|i)\s+class="(?:count|comment-badge|fa-comment)[^"]*">[\s\S]*?<\/(?:span|div|i)>/g, '')
        .replace(/댓글\s*[+\d]*개?/gi, '')
        .replace(/\+\s*\d+\s*$/g, '')
        .replace(/\d{4}-\d{2}-\d{2}/g, '')
        .replace(/\d{4}년\s*\d{1,2}월\s*\d{1,2}일/g, '')
        .replace(/업로드\s*$/g, '')
        .replace(/^\s*\[?웹툰\]?\s*/, '');

    // +가 공백을 대신하고 권수 범위 앞에도 사용된 제목만 제한적으로 정규화합니다.
    const plusVolumeSeparatorRegex = /\+\s*(?=\d+\s*(?:권|화)?\s*[\~\-～〜〰∼–—ㅡ_\/&・·･]\s*\d+)/;
    if (plusVolumeSeparatorRegex.test(cleaned)) {
        cleaned = cleaned
            .replace(/([a-zA-Z]\+\+)\+\s*(?=[a-zA-Z0-9가-힣ㄱ-ㅎㅏ-ㅣぁ-んァ-ヶー一-龥])/g, '$1 ')
            .replace(/([가-힣ㄱ-ㅎㅏ-ㅣぁ-んァ-ヶー一-龥])\+\s*(?=[a-zA-Z0-9가-힣ㄱ-ㅎㅏ-ㅣぁ-んァ-ヶー一-龥])/g, '$1 ')
            .replace(plusVolumeSeparatorRegex, ' ');
    }

    cleaned = cleaned.replace(/(?:\s|^)[가-힣a-zA-Z]+\s+(?:그림|글)(?=\s|$)|(?:\s|^)[가-힣a-zA-Z]+\s*(?:원작|지음|작화|번역)(?=\s|$)/g, ' ');

    // 권수나 해상도 뒤에 있는 판본명도 잘라내기 전에 별도로 보존합니다.
    const preservedEditionQualifiers = getEditionQualifiers(cleaned);
    const volumeSuffix = parseBookVolumeSuffix(cleaned);
    if (volumeSuffix) cleaned = volumeSuffix.title;

    // 해상도, 권수 등을 구분자로 삼아 그 뒤를 잘라냄
    // 수정: 정규식에서 쉼표(,)를 제거하여 21,000과 같은 형태에서 제목이 잘리지 않도록 함
    const delimiterRegex = /(\d{3,4}\s*p(?:x)?(?![^\[\]\(\)（）【】<>]*[\]\)）】>])|\d+\s*(?:권|화)?\s*[\~\-～〜〰∼–—ㅡ_\/&・·･]\s*\d+|\(\s*(?:전|총)\s*\d+\s*(?:권|화)\s*\)|\[\s*(?:전|총)\s*\d+\s*(?:권|화)\s*\]|（\s*(?:전|총)\s*\d+\s*(?:권|화)\s*）|【\s*(?:전|총)\s*\d+\s*(?:권|화)\s*】|\s+(?:전|총)\s*\d+\s*(?:권|화)(?![가-힣a-zA-Z0-9])|\d+\s*(?:권|화|화씩)|완결|\s완(\s|$))/i;
    const match = cleaned.match(delimiterRegex);

    if (match && match.index > 0) {
        cleaned = cleaned.substring(0, match.index);
    }

    console.log('cleaned:', cleaned);
    // 나머지 태그 및 불필요한 단어 제거 후 최종 다듬기
    let result = cleaned
        .replace(/\[전/gi, '')
        .replace(/e-?book|e북|完/gi, '')
        .replace(/지원\s사격|지원사격/g, '')
        .replace(/완결은\s무료/g, '')
        .replace(/\s외\s\d+편/g, '')
        .replace(/\(19N\)|\(19 웹툰\)|\(19\+\)|19\+\)|19\)|\(19금\)|19금\)|\(19禁\)|19禁\)|19금|19\+|15\+\)|15\)|15금|15\+|N새글|고화질|저화질|무료|워터마크없음|워터마크|고화질판|저화질판|단권|연재본|화질보정|확인불가/g, '')
        .replace(/(^|\s)\(\s*(?:19|15)\s*(?=\s|$)/g, ' ')
        .replace(/스캔 단면|스캔단면|스캔 양면|스캔양면|스캔본|스캔판/g, '')
        .replace(/단편 만화|단편만화|단편집|단편|단행본/g, '')
        .replace(/권\~/gi, '')
        .replace(/\(([^()]*)\)|\[([^\[\]]*)\]|（([^（）]*)）|【([^【】]*)】|<([^<>]*)>/g, (fullMatch, round, square, fullWidthRound, lenticular, angle, offset, sourceText) => {
            const innerText = round ?? square ?? fullWidthRound ?? lenticular ?? angle ?? '';
            if (isEditionQualifier(innerText)) return ` (${innerText.trim()}) `;
            if (lenticular !== undefined) {
                const nextText = sourceText.slice(offset + fullMatch.length);
                if (/^[의이가은는을를와과로께서]/.test(nextText)) return fullMatch;
            }
            return ' ';
        })
        .replace(/\d{3,4}\s*p(?:x)?/gi, ' ')
        // 수정: 하단 공백 치환 정규식에서도 쉼표(,)를 제거
        .replace(/\d+\s*[\~\-～〜〰∼–—ㅡ_\/&・·･]\s*\d+/g, ' ')
        .replace(/[：:—\-\/～〜〰∼~・·･_]/g, ' ')
        .replace(/\d+\s*(?:권|화)/g, ' ')
        .replace(/완결[!?.~]*/g, ' ')
        .replace(/\<\s\>/g, '')
        .replace(/\s+/g, ' ')
        .replace(/\s+\(/g, '(')
        .replace(/\)\s+/g, ') ')
        .replace(/^\]\s*/, '')
        .replace(/,\s*$/, '')
        .replace(/\(\s*$/, '')
        .replace(/\[\s*$/, '')
        .trim();

    if (hasMarkdownLink) {
        result = result
            .replace(/\s*[\[\(][^\[\]\(\)]*$/g, '')
            .split(/[,，、]/)[0]
            .trim();
    }

    result = normalizeTrailingEditionTitle(result);

    const existingEditionKeys = new Set(getEditionQualifiers(result).map(qualifier => qualifier.key));
    preservedEditionQualifiers.forEach(qualifier => {
        if (!existingEditionKeys.has(qualifier.key)) {
            result += `(${qualifier.display})`;
            existingEditionKeys.add(qualifier.key);
        }
    });

    return result.replace(/<\s*([^<>]+)\s*>/g, '($1)');
}
