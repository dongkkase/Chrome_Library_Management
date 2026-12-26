import { constants, copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv.length !== 3 || !process.argv[2].trim() || process.argv[2].startsWith('-')) {
    throw new Error('사용법: node scripts/build-help-pages.mjs <새 출력 디렉터리>');
}

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.resolve(process.argv[2]);
const files = new Set([
    'LICENSE', 'icon.png', 'help.html', 'help.css', 'help.js', 'help-navigation.js',
    'common.js', 'category-ui.js', 'category-ui.css', 'book-ui.js', 'book-ui.css',
    'library-motion.js', 'site-rules.js', 'vendor/motion.js', 'vendor/anime.umd.min.js',
    'vendor/README.md', 'vendor/motion-LICENSE.md', 'vendor/animejs-LICENSE.md',
    'images/QUICK-MENU-ASSETS.md', 'images/FONT-AWESOME-LICENSE.txt'
]);

// 사용방법에 실제로 참조된 예시 화면과 동적 메뉴 아이콘만 게시한다.
const html = readFileSync(path.join(root, 'help.html'), 'utf8');
for (const [, file] of html.matchAll(/src=["'](images\/help-site-[\w-]+\.png)["']/g)) files.add(file);
for (const script of ['help.js', 'book-ui.js', 'category-ui.js']) {
    const code = readFileSync(path.join(root, script), 'utf8');
    for (const [, icon] of code.matchAll(/["'](?:images\/)?((?:quick|logo|caret)-[\w-]+\.svg)["']/g)) {
        files.add(`images/${icon}`);
    }
}

for (const file of files) {
    if (!lstatSync(path.join(root, file)).isFile()) throw new Error(`일반 파일이 필요합니다: ${file}`);
}
mkdirSync(path.dirname(output), { recursive: true });
mkdirSync(output);
for (const file of files) {
    const dest = path.join(output, file);
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(path.join(root, file), dest, constants.COPYFILE_EXCL);
}
copyFileSync(path.join(output, 'help.html'), path.join(output, 'index.html'), constants.COPYFILE_EXCL);
writeFileSync(path.join(output, '.nojekyll'), '', { flag: 'wx' });
console.log(`사용방법 배포 파일 ${files.size + 2}개를 생성했습니다. ${output}`);
