'use strict';

const KioDownload = (() => {
    const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';
    const invalidData = 'Kiosk 파일 정보를 확인할 수 없습니다.';
    class KioError extends Error {}

    // 공유 주소와 파일 주소는 같은 문자표로 리틀 엔디언 UUID를 표현한다.
    function decodeId(text) {
        let value = 0n;
        for (const char of text) value = (value << 6n) | BigInt(alphabet.indexOf(char));
        return Uint8Array.from({ length: 16 }, (_, index) => Number((value >> BigInt(index * 8)) & 255n));
    }

    function encodeId(bytes) {
        if (!(bytes instanceof Uint8Array) || bytes.length !== 16) throw new KioError(invalidData);
        let value = bytes.reduceRight((result, byte) => (result << 8n) | BigInt(byte), 0n);
        let text = '';
        for (let i = 0; i < 22; i++) {
            text = alphabet[Number(value & 63n)] + text;
            value >>= 6n;
        }
        return text;
    }

    // Kiosk의 컬렉션·폴더 응답에 쓰이는 길이가 정해진 CBOR 값만 읽는다.
    function readMetadata(buffer) {
        const bytes = new Uint8Array(buffer);
        const decoder = new TextDecoder('utf-8', { fatal: true });
        let offset = 0;
        function read(depth) {
            if (depth > 32 || offset >= bytes.length) throw new KioError(invalidData);
            const header = bytes[offset++];
            if (header === 0xf6) return null;
            if (header === 0xf4 || header === 0xf5) return header === 0xf5;
            const type = header >> 5;
            let length = header & 31;
            if (length >= 24) {
                const width = 2 ** (length - 24);
                if (width > 8 || offset + width > bytes.length) throw new KioError(invalidData);
                length = 0;
                for (let i = 0; i < width; i++) length = length * 256 + bytes[offset++];
            }
            if (type === 0) return length;
            if (length > bytes.length - offset) throw new KioError(invalidData);
            if (type === 2 || type === 3) {
                const slice = bytes.subarray(offset, offset + length);
                offset += length;
                return type === 2 ? slice : decoder.decode(slice);
            }
            if (type === 4) return Array.from({ length }, () => read(depth + 1));
            if (type === 5) {
                const map = Object.create(null);
                for (let i = 0; i < length; i++) {
                    const key = read(depth + 1);
                    if (typeof key !== 'string' || Object.hasOwn(map, key)) throw new KioError(invalidData);
                    map[key] = read(depth + 1);
                }
                return map;
            }
            throw new KioError(invalidData);
        }
        const result = read(0);
        if (offset !== bytes.length || !result) throw new KioError(invalidData);
        return result;
    }

    async function requestMetadata(id, token, signal) {
        if (!(id instanceof Uint8Array) || id.length !== 16) throw new KioError(invalidData);
        const path = token ? 'directory/get' : 'get';
        const key = new TextEncoder().encode(token ? 'id' : 'uuid');
        const headers = { 'Content-Type': 'application/cbor', Accept: 'application/cbor' };
        if (token) headers['Kiosk-CAT'] = token;
        const response = await fetch('https://api.kio.ac/v0/collection/' + path, {
            method: 'POST',
            headers,
            // CBOR 맵 한 항목에 문자열 키와 16바이트 UUID를 담는다.
            body: Uint8Array.of(0xa1, 0x60 + key.length, ...key, 0x50, ...id),
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-store',
            signal
        });
        if (response.status === 429) throw new KioError('Kiosk 요청이 많습니다. 잠시 후 다시 시도해주세요.');
        if (response.headers.get('cf-mitigated') === 'challenge') return { code: 'verification-required' };
        if (!response.headers.get('content-type')?.startsWith('application/cbor')) throw new KioError(invalidData);
        const data = readMetadata(await response.arrayBuffer());
        if (data.code === 'collection:not_found' || data.code === 'collection:deactivated') {
            throw new KioError('Kiosk 공유가 만료되었거나 삭제되었습니다.');
        }
        if (data.code === 'collection:protector_not_provided') return data;
        if (!response.ok || data.code) throw new KioError(invalidData);
        return data;
    }

    async function resolve(rawUrl) {
        const pageUrl = normalizeKioShareUrl(rawUrl);
        if (!pageUrl) throw new KioError('올바른 Kiosk 공유 링크가 아닙니다.');
        const signal = AbortSignal.timeout(20000);
        try {
            const id = decodeId(pageUrl.split('/').pop());
            const collection = await requestMetadata(id, null, signal);
            if (collection.code) return { pageUrl, reason: 'Kiosk 공유 페이지에서 확인 절차를 완료해주세요.' };
            const { token, root } = collection;
            if (typeof token !== 'string' || !/^[A-Za-z0-9._-]+$/.test(token)) throw new KioError(invalidData);
            const directory = await requestMetadata(root, token, signal);
            if (directory.code) return { pageUrl, reason: 'Kiosk 공유 페이지에서 확인 절차를 완료해주세요.' };
            if (encodeId(directory.id) !== encodeId(root)) throw new KioError(invalidData);
            const files = directory.files ?? [];
            const children = directory.children ?? [];
            if (!Array.isArray(files) || !Array.isArray(children)) throw new KioError(invalidData);
            if (files.length > 1 || children.length) {
                return { pageUrl, reason: 'Kiosk 공유 페이지에서 다운로드할 파일이나 폴더를 선택해주세요.' };
            }
            if (!files.length) throw new KioError('Kiosk 공유에 다운로드할 파일이 없습니다.');
            const url = new URL('https://alef.mittere.io/edge/v4/downloadFile');
            url.searchParams.set('id', encodeId(files[0]?.id));
            url.searchParams.set('cat', token);
            return { url: url.href };
        } catch (error) {
            if (signal.aborted) throw new KioError('Kiosk 응답 시간이 초과되었습니다. 다시 시도해주세요.');
            if (error instanceof KioError) throw error;
            throw new KioError('Kiosk 파일 정보를 가져오지 못했습니다. 잠시 후 다시 시도해주세요.');
        }
    }

    return { resolve, KioError };
})();
