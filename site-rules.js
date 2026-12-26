const SiteRules = (() => {
    const version = 1;
    const builtins = Object.freeze(['tcafe21.com', 'lamu.club', 'ridibooks.com', 'chating.wiki', 'hellkaiv.net', 'amazon.co.jp']);
    const selectors = {
        selector: '목록 제목',
        hideSelector: '게시물',
        detailSelector: '상세 제목',
        thumbSelector: '썸네일',
        excludeSelector: '제외 영역',
        hiddenSelector: '요소 숨기기',
        linkSelector: '링크'
    };
    const fields = ['url', 'pattern', 'enabled', ...Object.keys(selectors), 'hiddenModes'];
    const viewLabels = Object.freeze({ list: '목록', gallery: '갤러리', tile: '타일' });
    const views = Object.keys(viewLabels);
    const localStyles = ['customCss', 'themeCss'];

    function host(value) {
        if (typeof value !== 'string') return '';
        const text = value.trim();
        if (!text || /[\\\s]/.test(text) || /^(?:https?:\/\/)?\//i.test(text)) return '';
        try {
            const url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text);
            if (url.username || url.password) return '';
            const name = url.hostname.toLowerCase().replace(/\.$/, '');
            if (name === 'localhost' || name.startsWith('[')) return name;
            if (name.length > 253 || !name.includes('.')) return '';
            return name.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? name : '';
        } catch (error) {
            return '';
        }
    }

    function matchesHost(hostname, domain) {
        const name = host(hostname);
        const suffix = host(domain);
        return !!suffix && (name === suffix || name.endsWith('.' + suffix));
    }

    function validSelector(css) {
        // 서비스 워커에는 DOM이 없다. 편집과 가져오기는 브라우저의 CSS 파서로 확인한다.
        if (!css || typeof document === 'undefined') return true;
        try {
            document.createDocumentFragment().querySelector(css);
            return true;
        } catch (error) {
            return false;
        }
    }

    // 저장 형식은 CSS 선택자 목록 그대로 유지한다. 함수, 속성, 문자열 안의 쉼표는 항목 구분자가 아니다.
    function splitSelectors(css = '') {
        if (typeof css !== 'string' || !css) return [];
        const parts = [];
        let start = 0;
        let depth = 0;
        let quote = '';
        for (let i = 0; i < css.length; i++) {
            const ch = css[i];
            if (ch === '\\') {
                i++;
            } else if (quote) {
                if (ch === quote) quote = '';
            } else if (ch === '/' && css[i + 1] === '*') {
                const end = css.indexOf('*/', i + 2);
                if (end === -1) break;
                i = end + 1;
            } else if (ch === '"' || ch === "'") {
                quote = ch;
            } else if (ch === '(' || ch === '[') {
                depth++;
            } else if (ch === ')' || ch === ']') {
                depth--;
            } else if (ch === ',' && depth === 0) {
                parts.push(css.slice(start, i).trim());
                start = i + 1;
            }
        }
        parts.push(css.slice(start).trim());
        return [...new Set(parts.filter(Boolean))];
    }

    function joinSelectors(parts) {
        return [...new Set(parts.map(part => part.trim()).filter(Boolean))].join(', ');
    }

    // 기존 숨김 규칙과 모든 보기를 선택한 항목은 별도 범위 없이 그대로 사용한다.
    function hiddenModesFor(rule, css) {
        const modes = rule.hiddenModes?.[css];
        return Array.isArray(modes) ? views.filter(view => modes.includes(view)) : [...views];
    }

    function setHiddenModes(rule, css, modes) {
        const selected = views.filter(view => modes.includes(view));
        if (selected.length !== views.length) {
            rule.hiddenModes = { ...rule.hiddenModes, [css]: selected };
            return;
        }
        const next = { ...rule.hiddenModes };
        delete next[css];
        if (Object.keys(next).length) rule.hiddenModes = next;
        else delete rule.hiddenModes;
    }

    function visibilitySelectors(rule, view) {
        if (!rule.hiddenModes) return { hidden: rule.hiddenSelector || '', shown: '' };
        const hidden = [];
        const shown = [];
        for (const css of splitSelectors(rule.hiddenSelector)) {
            const group = hiddenModesFor(rule, css).includes(view) ? hidden : shown;
            group.push(css);
        }
        return { hidden: joinSelectors(hidden), shown: joinSelectors(shown) };
    }

    function readHiddenModes(rule, overrides, strict) {
        if (overrides === undefined) return;
        if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
            if (strict) throw new Error('요소별 숨김 설정 형식이 올바르지 않습니다.');
            return;
        }
        const entries = [];
        const registered = new Set(splitSelectors(rule.hiddenSelector));
        for (const [css, modes] of Object.entries(overrides)) {
            if (!Array.isArray(modes) || modes.some(view => !views.includes(view))) {
                if (strict) throw new Error('숨길 보기는 목록, 갤러리, 타일 중에서만 선택해 주세요.');
                continue;
            }
            const selected = views.filter(view => modes.includes(view));
            if (registered.has(css) && selected.length !== views.length) entries.push([css, selected]);
        }
        if (entries.length) rule.hiddenModes = Object.fromEntries(entries);
    }

    function readRule(value, strict) {
        const raw = typeof value === 'string' ? { url: value } : value;
        const url = host(raw?.url);
        if (!url) throw new Error('올바른 사이트 도메인이나 HTTP(S) 주소를 입력해 주세요.');
        if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
            throw new Error('규칙 사용 여부는 true 또는 false로 지정해 주세요.');
        }
        if (raw.pattern !== undefined && typeof raw.pattern !== 'string') {
            throw new Error('주소 패턴을 문자열로 입력해 주세요.');
        }
        const pattern = (raw.pattern || '').trim();
        if (pattern && (!/^[/*]/.test(pattern) || /[#\r\n]/.test(pattern))) {
            throw new Error('주소 패턴은 / 또는 *로 시작하고 경로와 쿼리만 포함해야 합니다.');
        }
        const rule = { url, pattern, enabled: raw.enabled ?? true };
        for (const [key, label] of Object.entries(selectors)) {
            if (strict && raw[key] !== undefined && typeof raw[key] !== 'string') {
                throw new Error(`${label} 선택자를 문자열로 입력해 주세요.`);
            }
            const css = typeof raw[key] === 'string' ? raw[key].trim() : '';
            if (strict && !validSelector(css)) throw new Error(`${label} CSS 선택자가 올바르지 않습니다.`);
            rule[key] = css;
        }
        readHiddenModes(rule, raw.hiddenModes, strict);
        for (const key of localStyles) {
            if (typeof raw[key] === 'string') rule[key] = raw[key];
        }
        return rule;
    }

    function validate(value) {
        return readRule(value, true);
    }

    // 잘못된 기존 CSS도 편집할 수 있게 보존한다. 실제 조회 시 SiteTargets가 유효성을 확인한다.
    function normalize(raw) {
        try {
            return readRule(raw, false);
        } catch (error) {
            return null;
        }
    }

    // 별표만 와일드카드로 취급하고 쿼리의 ?, +, . 등은 문자 그대로 비교한다.
    function matchesPath(pattern, path) {
        if (!pattern) return true;
        const parts = pattern.split('*');
        if (parts.length === 1) return pattern === path;
        if (!path.startsWith(parts[0]) || !path.endsWith(parts.at(-1))) return false;
        let offset = parts[0].length;
        for (const part of parts.slice(1, -1)) {
            const index = path.indexOf(part, offset);
            if (index < 0) return false;
            offset = index + part.length;
        }
        return offset <= path.length - parts.at(-1).length;
    }

    function resolve(sites, href) {
        if (!Array.isArray(sites) || !URL.canParse(href)) return null;
        const url = new URL(href);
        if (!['http:', 'https:'].includes(url.protocol)) return null;
        const path = url.pathname + url.search;
        let decoded = path;
        try { decoded = decodeURI(path); } catch (error) {}
        let selected = null;
        let specificity = -1;
        for (const raw of sites) {
            const rule = normalize(raw);
            if (!rule || !matchesHost(url.hostname, rule.url)) continue;
            if (!matchesPath(rule.pattern, path) && !matchesPath(rule.pattern, decoded)) continue;
            // 하위 도메인, 패턴의 고정 문자 수, 정확히 일치하는 경로 순으로 우선한다.
            const score = rule.pattern.replaceAll('*', '').length * 2 + Number(!rule.pattern.includes('*'));
            if (!selected || rule.url.length > selected.url.length ||
                (rule.url.length === selected.url.length && score > specificity)) {
                selected = rule;
                specificity = score;
            }
        }
        return selected;
    }

    function sameKey(first, second) {
        return first && second && first.url === second.url && first.pattern === second.pattern;
    }

    function upsert(sites, value, previousRule = null) {
        const rule = validate(value);
        const previous = normalize(previousRule) || rule;
        const result = Array.isArray(sites) ? sites.slice() : [];
        const index = result.findIndex(raw => sameKey(normalize(raw), previous));
        if (!sameKey(previous, rule) && result.some(raw => sameKey(normalize(raw), rule))) {
            throw new Error('같은 도메인과 주소 패턴의 규칙이 이미 있습니다.');
        }
        if (index < 0) result.push(rule);
        else {
            result[index] = { ...(typeof result[index] === 'object' ? result[index] : {}), ...rule };
            if (!rule.hiddenModes) delete result[index].hiddenModes;
        }
        return result;
    }

    function remove(sites, value) {
        const rule = normalize(value);
        return Array.isArray(sites) ? sites.filter(raw => !sameKey(normalize(raw), rule)) : [];
    }

    function exportJSON(sites) {
        const rules = sites.map(validate).map(rule =>
            Object.fromEntries(fields.filter(key => key !== 'hiddenSelector' || rule[key]).map(key => [key, rule[key]])));
        return JSON.stringify({ version, rules }, null, 4);
    }

    function importJSON(text) {
        let data;
        try {
            data = JSON.parse(text);
        } catch (error) {
            throw new Error('올바른 JSON 파일이 아닙니다.');
        }
        if (data?.version !== version || !Array.isArray(data.rules) ||
            Object.keys(data).some(key => !['version', 'rules'].includes(key))) {
            throw new Error('지원하지 않는 사이트 규칙 파일 형식입니다.');
        }
        return data.rules.map((raw, index) => {
            if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
                Object.keys(raw).some(key => !fields.includes(key))) {
                throw new Error(`${index + 1}번째 규칙에 허용되지 않은 항목이 있습니다.`);
            }
            try {
                return validate(raw);
            } catch (error) {
                throw new Error(`${index + 1}번째 규칙의 ${error.message}`);
            }
        });
    }

    function migrate(sites) {
        if (!Array.isArray(sites)) return [];
        return sites.map(raw => {
            const rule = normalize(raw);
            if (!rule) return raw;
            return typeof raw === 'string' ? rule : { ...rule, ...raw, url: rule.url, pattern: rule.pattern };
        });
    }

    async function migrateStorage() {
        const storage = chrome.storage.local;
        const data = await storage.get({ siteRulesVersion: 0, allowedSites: [], allowedSitesBackupV1: null });
        if (data.siteRulesVersion >= version || !Array.isArray(data.allowedSites)) return false;
        const patch = { siteRulesVersion: version };
        if (data.allowedSites.length) {
            if (data.allowedSitesBackupV1 === null) patch.allowedSitesBackupV1 = data.allowedSites;
            patch.allowedSites = migrate(data.allowedSites);
        }
        await storage.set(patch);
        return true;
    }

    return {
        host, matchesHost, builtins, normalize, validate, resolve, upsert, remove, splitSelectors, joinSelectors,
        viewLabels, hiddenModesFor, setHiddenModes, visibilitySelectors, exportJSON, importJSON, migrate, migrateStorage
    };
})();
