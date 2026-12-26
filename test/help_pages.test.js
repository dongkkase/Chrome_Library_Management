const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const script = path.join(root, 'scripts', 'build-help-pages.mjs');

function fixture(t) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'help-pages-'));
    t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
    const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
    return { run, output: path.join(cwd, 'pages') };
}

test('GitHub Pages에는 사용방법과 참조 자원, 라이선스만 원본 그대로 포함한다', t => {
    const { run, output } = fixture(t);
    const result = run('pages');
    assert.equal(result.status, 0, result.stderr);
    const read = file => fs.readFileSync(path.join(root, file), 'utf8');
    const expected = new Set([
        'help.html', 'LICENSE', 'vendor/README.md', 'vendor/motion-LICENSE.md',
        'vendor/animejs-LICENSE.md', 'images/QUICK-MENU-ASSETS.md', 'images/FONT-AWESOME-LICENSE.txt'
    ]);
    for (const [, file] of read('help.html').matchAll(/<(?:img|link|script)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/g)) {
        expected.add(file);
    }
    for (const file of expected) {
        if (!file.endsWith('.js') || file.startsWith('vendor/')) continue;
        for (const [, icon] of read(file).matchAll(/["'](?:images\/)?([\w-]+\.svg)["']/g)) {
            expected.add(`images/${icon}`);
        }
    }
    for (const file of expected) {
        assert.deepEqual(fs.readFileSync(path.join(output, file)), fs.readFileSync(path.join(root, file)), file);
    }
    assert.equal(fs.readFileSync(path.join(output, 'index.html'), 'utf8'), read('help.html'));
    assert.equal(fs.readFileSync(path.join(output, '.nojekyll'), 'utf8'), '');
    const entries = fs.readdirSync(output, { recursive: true }).map(file => file.split(path.sep).join('/'));
    assert.deepEqual(new Set(entries), new Set([...expected, 'images', 'vendor', 'index.html', '.nojekyll']));
});

test('출력 경로가 없거나 이미 사용 중이면 파일을 쓰지 않는다', t => {
    const { run, output } = fixture(t);
    assert.notEqual(run().status, 0);
    fs.mkdirSync(output);
    fs.writeFileSync(path.join(output, 'index.html'), '기존 페이지');
    assert.notEqual(run('pages').status, 0);
    assert.deepEqual(fs.readdirSync(output), ['index.html']);
    assert.equal(fs.readFileSync(path.join(output, 'index.html'), 'utf8'), '기존 페이지');
});
