// Перевіряє зібраний app.asar: усередині лише код програми, і нічого потрібного
// не бракує. Запуск після збірки: node scripts/check-package.js <шлях до app.asar>
const asar = require('@electron/asar');
const path = require('node:path').posix;

const file = process.argv[2];
const all = asar.listPackage(file).map((f) => f.replaceAll('\\', '/').slice(1));
const own = all.filter((f) => f !== 'node_modules' && !f.startsWith('node_modules/'));
const ALLOWED = /^(package\.json|LICENSE|(main|preload|preloadSettings|config|telemetry|telemetry-worker|updater)\.js|lib(\/[\w-]+\.js)?|renderer(\/[\w-]+\.(js|css|html))?|settings(\/[\w-]+\.(js|css|html))?|assets(\/icon\.(ico|png))?)$/;

const errors = own.filter((f) => !ALLOWED.test(f)).map((f) => 'unexpected: ' + f);
const has = new Set(all);
for (const f of own.filter((x) => /\.(js|html)$/.test(x))) {
  const text = asar.extractFile(file, f.split('/').join(require('node:path').sep)).toString();
  const refs = [...text.matchAll(/require\('(\.[^']+)'\)|(?:src|href)="([^"#]+)"/g)].map((m) => m[1] || m[2]);
  for (const ref of refs) {
    const target = path.join(path.dirname(f), ref);
    if (!has.has(target) && !has.has(target + '.js')) errors.push(`missing: ${target} (from ${f})`);
  }
}
for (const f of ['main.js', 'preload.js', 'preloadSettings.js', 'telemetry-worker.js', 'renderer/index.html', 'settings/settings.html', 'assets/icon.ico', 'assets/icon.png']) {
  if (!has.has(f)) errors.push('missing: ' + f);
}

console.log(own.join('\n'));
console.log('+ node_modules:', [...new Set(all.map((f) => f.match(/^node_modules\/((?:@[^/]+\/)?[^/@][^/]*)/)?.[1]).filter(Boolean))].join(', '));
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('package ok');
