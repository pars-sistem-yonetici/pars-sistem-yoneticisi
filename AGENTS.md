# YazilimYoneticisiTS — proje kuralları

Aktif kaynak proje. Node 20+, TypeScript 5.7, Electron 34, React 19, Vite 6, electron-builder 25. Sürüm `1.7.0`.

## Yapı

- `src/main/` — Electron ana süreç, IPC, servisler, PowerShell/winget komutları.
- `src/renderer/` — React arayüzü; Node API'sine doğrudan erişmez, `window.api` kullanır.
- `src/shared/` — tipler, i18n, uygulama kataloğu, platform yetenekleri.
- `BrowserWindow`: `contextIsolation: true`, `nodeIntegration: false`. Köprü `contextBridge.exposeInMainWorld('api', api)`.
- Platform kararı merkezî: `detectPlatform()` + `getCapabilities()`. macOS/Linux'ta `allowWriteActions: false`, `allowSelfUpdate: false`.

## Komutlar

```powershell
npm install
npm run dev                        # Vite
npm run build                      # tsc (renderer) + tsc (main) + vite build
npm run dist                       # build + electron-builder
npm run dist:portable
npm run dist:linux
npm run smoke:posix                # POSIX IPC smoke testi
npm run bump -- 1.4.0
node scripts/bump-version.js 1.4.0 --check
npm run publish -- --notes-file release-notes.txt
npm run build:blogger
```

`lint`, `test`, `format` script'i yok; doğrulama `npm run build` ve (POSIX'te) `npm run smoke:posix` ile yapılır. TypeScript strict + `noUnusedLocals` + `noUnusedParameters` açık.

## IPC ve güvenlik

Yeni IPC kanalı eklerken **dört yeri birlikte** güncelle:

1. `src/main/main.ts` — `registerIpc` içinde handler.
2. `src/main/preload.ts` — `ipcRenderer.invoke(...)` / event aboneliği.
3. `src/shared/types.ts` — `AppApi` tipi.
4. `src/main/ipc-guard.ts` — argümanlı kanallar için `IPC_SCHEMAS` doğrulayıcısı (`str`, `bool`, `num`, `oneOf`, `arr`, `shape`).

Ayrıca POSIX'te yazma kanalıysa `UNSUPPORTED_ON_POSIX` listesine ekle ve smoke testinde reddedildiğini kanıtla. Log akışı `emit(scope, line)` → `webContents.send('log', ...)`; servisler `logger(scope)` ile `LogFn` alır.

- `shell:open-path`: yalnızca izinli kökler (uygulama klasörleri, downloads, temp, dialog ile seçilenler); sistem kökleri reddedilir.
- `shell:open-external`: yalnızca HTTPS + allowlist (`github.com`, `buymeacoffee.com`, `pars-sistem-yonetici.github.io`).
- `update:install`: yalnızca `updaterService.updateFolder()` dosyasını kabul eder.
- Komut çalıştırma: `.cmd`/`.bat` için `spawn('cmd.exe', ['/d','/s','/c',...])`, diğerleri doğrudan `spawn`; `windowsHide: true`; stdout/stderr ayrı; UTF-8 `StringDecoder`; timeout 15 dk; iptal `AbortSignal`. PowerShell değişkenlerini `psLiteral` olmadan gömme.
- Yedeksiz registry / firewall / sürücü / sistem değişikliği yapma; korumalı yollara ve sembolik bağlantılara dokunma.

## i18n

Kaynak metin Türkçe; İngilizce `Record<string, string>` sözlüklerinde. `translate()` önce kullanıcı sözlüğüne, sonra `EN` sözlüğüne bakar, yoksa Türkçeyi döndürür. Yeni görünür metin eklenirse `src/shared/i18n.ts` ve gerekiyorsa `src/shared/catalogI18n.ts` güncellenmelidir. Placeholder biçimi `{alan}` (`mf` / `translateFormat`).

## Sürüm ve yayın

- `npm run bump -- <x.y.z>` şu dosyaları günceller: `package.json`, `package-lock.json` (ilk iki version), `src/shared/i18n.ts`, `src/renderer/App.tsx`, `README.md`, `RELEASE_NOTES.md`, `RELEASE_NOTES_MACOS.md`. `build/updates/latest.json` yayın çıktısıdır; bump yalnızca iç tutarlılığını denetler, yeni özetler gerçek exe üretildikten sonra `npm run publish -- --embed` ile yazılır. `website/` ve `docs/` üretim çıktısıdır, elle düzenlenmez.
- `scripts/publish-update.js` yerel manifest üretir (`publish/updates/latest.json`); `--embed` gömülü manifesti, `--website` site dosyalarını yazar. Web'e yükleme yapmaz.
- `scripts/ci-release.js` sürüm eşleşmesini zorunlu kılar, site dosyalarını `docs/` içine kopyalar ve URL/SHA/size yer tutucularını doldurur.
- Workflow: `npx electron-builder --publish never` zorunlu; Release yalnızca `softprops/action-gh-release@v2` ile oluşturulur; tag `x.y.z`; `make_latest: true`.
- Platform sürümleri farklıdır: Windows `1.7.0`, macOS `1.5.0`, Linux `1.6.0` kaynak derlemeleri; `1.7.0` birleşik dağıtım etiketidir.
- Türkçe release notu için `--notes "..."` yerine `--notes-file` kullan.

## Adlandırma

Servis dosyaları kebab-case, servisler namespace import ile (`import * as wingetService from './services/winget'`). Tipler PascalCase, sabitler BÜYÜK_HARF, fonksiyonlar camelCase.

## Yapma

- `../YazilimYoneticisi/` (legacy Python) klasörüne dokunma.
- Renderer'dan Node API çağırma veya `window.api` dışına çıkma.
- Doğrulanmamış IPC kanalı ekleme.
- macOS/Linux'ta yazma işlemlerini veya self-update'i açma.
- `website/` / `docs/` içindeki üretilmiş manifest, SHA ve Blogger dosyalarını elle düzenleme.
- Tag'e `v` ekleme, release'i prerelease yapma, electron-builder ile publish etme.
- Exe'leri depoya koyma.
