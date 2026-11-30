// Compila o app web (packages/web) e copia o resultado para packages/mobile/www,
// que é o "webDir" que o Capacitor empacota dentro do app Android.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const src = path.join(repoRoot, 'packages', 'web', 'dist');
const dest = path.resolve(__dirname, '..', 'www');

console.log('[mobile] compilando packages/web ...');
// Lê versionName do build.gradle → injeta como VITE_APP_VERSION (APP_VERSION sempre sincronizado com o APK)
const gradle = fs.readFileSync(path.join(repoRoot, 'packages/mobile/android/app/build.gradle'), 'utf8');
const appVersion = (gradle.match(/versionName\s+"([^"]+)"/) || [])[1] || '1.0.0';

// base RELATIVA ('./') — imune ao path-mangling do MSYS/Git-Bash ('/' vira '/Program Files/Git/'),
// que corrompia o <script src> do index.html e deixava o WebView do Capacitor em TELA BRANCA
// (o JS nunca carregava: 404 em https://localhost/Program Files/Git/assets/...). Base relativa
// funciona em qualquer origem (https://localhost do Capacitor) e o app só tem rotas de 1 nível.
//
// NODE_ENV=production SEMPRE (26/11/26): o Vite respeita um NODE_ENV que já exista no ambiente. Terminais de
// agente/IDE rodam com NODE_ENV=development, e os AABs montados deles saíam com o React de DESENVOLVIMENTO
// (chunk principal de 1,9 MB com 4.176 `jsxDEV`, contra 1,45 MB do site) — mais pesado, mais lento e com as
// checagens de dev ligadas. O site é montado no CI, sem essa variável, e por isso saía certo.
const r = spawnSync(
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['run', 'build', '--workspace', 'packages/web'],
  { cwd: repoRoot, stdio: 'inherit', shell: true, env: { ...process.env, NODE_ENV: 'production', MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*', VITE_BASE: './', VITE_PUSH_ENABLED: 'true', VITE_APP_VERSION: appVersion } },
);
if (r.status !== 0) {
  console.error('[mobile] build do web falhou');
  process.exit(r.status ?? 1);
}

console.log('[mobile] copiando dist -> www ...');
if (!fs.existsSync(dest)) {
  fs.mkdirSync(dest, { recursive: true });
} else {
  // Limpa o conteúdo de dest sem remover a pasta raiz (evita EBUSY no Windows)
  for (const file of fs.readdirSync(dest)) {
    try {
      fs.rmSync(path.join(dest, file), { recursive: true, force: true });
    } catch (e) {
      console.warn('[mobile] aviso ao limpar:', file, e.message);
    }
  }
}

for (const entry of fs.readdirSync(src)) {
  fs.cpSync(path.join(src, entry), path.join(dest, entry), { recursive: true });
}

// GUARDA ANTI-ARQUIVO-VELHO (30/11/26, incidente AAB 648): a limpeza acima avisa e segue quando o Windows
// trava um arquivo (EBUSY/EPERM) — e o `www` fica com DOIS jogos de chunks (o 648 saiu com 368 arquivos e
// 12,85 MB de JS contra 256 e 7,55 MB). Aqui `dist` é a única verdade: tudo em `www` que não está em
// `dist` é resto de build anterior e é removido. Se ainda sobrar algo, o build FALHA (um pacote sujo é pior
// do que um build que não termina).
const distFiles = new Set();
(function collect(dir, rel) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) collect(path.join(dir, e.name), r);
    else distFiles.add(r);
  }
})(src, '');
const stale = [];
(function sweep(dir, rel) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) sweep(path.join(dir, e.name), r);
    else if (!distFiles.has(r)) stale.push(path.join(dir, e.name));
  }
})(dest, '');
let left = [];
for (let attempt = 1; attempt <= 3 && stale.length; attempt++) {
  left = [];
  for (const f of stale) {
    try {
      fs.rmSync(f, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    } catch (e) {
      left.push(f);
    }
  }
  if (left.length) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);
}
if (left.length) {
  console.error('[mobile] ERRO CRÍTICO: arquivos de build anterior não saíram de www/ (arquivo travado?):');
  for (const f of left.slice(0, 12)) console.error('  -', path.relative(dest, f));
  process.exit(1);
}
if (stale.length) console.log(`[mobile] ${stale.length} arquivo(s) de build anterior removido(s) de www/`);

if (!fs.existsSync(path.join(dest, 'index.html'))) {
  console.error('[mobile] ERRO CRÍTICO: www/index.html não foi encontrado!');
  process.exit(1);
}

console.log('[mobile] pronto: www/ atualizado com sucesso a partir de packages/web/dist');
