# XNight — приложения (Windows, Mac, Android)

Каркас готов и лежит в репозитории:
- `desktop/` — приложение для Windows и Mac (Electron) с автообновлением.
- `android/` — приложение для Android (нативная обёртка) со встроенным
  обновлением.
- `.github/workflows/apps.yml` — сборка всех трёх в CI.

Это **нативные приложения** (отдельные окна, иконка, устанавливаются как
программы), а не вкладка браузера. Контент грузится с xnight.online, поэтому
правки сайта появляются сразу; обновляется сама «оболочка» приложения.

Важно честно: **собрать и подписать** приложения я за тебя не могу — нужны
платные аккаунты/сертификаты и твои пароли. Ниже — что делаешь ты.

---

## Как устроено автообновление (без магазинов)
- **Desktop:** electron-updater берёт обновления с `https://xnight.online/desktop/`.
  Приложение само проверяет раз в час, качает новую версию и предлагает
  перезапуститься.
- **Android:** приложение при запуске читает
  `https://xnight.online/desktop/android/latest.json` и, если версия новее,
  скачивает APK и запускает установку.

Сервер уже отдаёт папку `/desktop` (в коде есть), и деплой сайта её больше не
затирает (поправил).

---

## 1. Desktop (Windows + Mac)

### Собрать
💻 На Mac (для Mac-сборки) и на ПК с Windows (для Windows-сборки), либо через CI:
```bash
cd desktop
npm install
npm run dist:mac    # на macOS → .dmg + .zip
npm run dist:win    # на Windows → .exe (установщик)
```
Готовые файлы появятся в `desktop/dist/`.

### Выложить обновление
🖥 На сервере загрузи из `desktop/dist/` в `/opt/xnight/desktop-releases/`:
- Windows: `XNight Setup X.Y.Z.exe`, `latest.yml`, `*.blockmap`
- Mac: `XNight-X.Y.Z.dmg`, `XNight-X.Y.Z-mac.zip`, `latest-mac.yml`, `*.blockmap`

Поднимаешь версию в `desktop/package.json`, пересобираешь, заливаешь — у всех
пользователей приложение обновится само.

---

## 2. Android

### Собрать
💻 Нужен Android SDK (проще всего Android Studio) или CI.
```bash
cd android
gradle wrapper          # один раз, создаёт ./gradlew
./gradlew assembleRelease
```
APK: `android/app/build/outputs/apk/release/`.

### Выложить обновление
🖥 На сервере:
1. Залей APK как `/opt/xnight/desktop-releases/android/xnight-latest.apk`.
2. Обнови `/opt/xnight/desktop-releases/android/latest.json`:
   ```json
   { "versionCode": 2, "versionName": "1.1.0",
     "url": "https://xnight.online/desktop/android/xnight-latest.apk",
     "notes": "Что нового" }
   ```
`versionCode` должен расти с каждой версией (и совпадать с `versionCode` в
`android/app/build.gradle`).

---

## 3. Сертификаты — и про «бесплатно»

Коротко: **Android — бесплатно. Mac и Windows бесплатно без предупреждений не
получится.**

### Android — бесплатно ✅
Нужен только свой ключ (keystore), он бесплатный:
```bash
keytool -genkey -v -keystore xnight.keystore -alias xnight \
  -keyalg RSA -keysize 2048 -validity 10000
```
Подпиши им релизный APK (в CI — через секреты `XN_KEYSTORE_BASE64`,
`XN_KEYSTORE_PASS`, `XN_KEY_ALIAS`, `XN_KEY_PASS`). Android не пишет «опасно» на
подписанный APK — пользователь один раз разрешает «установку из этого
источника», и всё. Никаких платных сертификатов.

### Windows — бесплатного способа убрать предупреждение нет
«Windows защитила ваш компьютер / неизвестный издатель» (SmartScreen) убирается
только сертификатом подписи кода:
- **Самоподписанный — НЕ помогает** (Windows ему не доверяет, предупреждение
  останется).
- **Дешевле всего — Azure Trusted Signing** от Microsoft, ~3–10 $/мес, нужна
  проверка личности/ИП. Это не бесплатно, но дёшево и сразу убирает
  предупреждение.
- **OV/EV сертификат** у центров (Sectigo, DigiCert) — 100–400 $/год.
- **SignPath Foundation** — бесплатная подпись, но только для публичных
  open-source проектов.
- Даже с OV-сертификатом SmartScreen какое-то время «набирает репутацию» —
  первые дни может ещё предупреждать, потом перестаёт.

Вывод: для частного приложения бесплатно и без предупреждений на Windows — никак.
Самый дешёвый путь — Azure Trusted Signing.

### macOS — бесплатного способа нет
Чтобы не было «программа повреждена / не удаётся открыть, неизвестный
разработчик», нужны:
- **Apple Developer Program — 99 $/год**,
- **Developer ID сертификат** (бесплатно внутри программы),
- **нотаризация** у Apple (бесплатно внутри программы).

Без этого пользователь может открыть только вручную: правый клик по приложению →
«Открыть» → «Открыть» (один раз). Бесплатной нотаризации у Apple нет.

Настраивается подпись через секреты CI: `CSC_LINK`, `CSC_KEY_PASSWORD`,
`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` — electron-builder сам
подпишет и нотаризует.

---

## Итог по деньгам
| Платформа | Чтобы не было «опасно» | Цена |
|-----------|------------------------|------|
| Android   | свой keystore          | бесплатно |
| Windows   | Azure Trusted Signing  | ~3–10 $/мес |
| macOS     | Apple Developer + нотаризация | 99 $/год |

Скажи, с какой платформы начинаем и готов ли платить за Mac/Windows — дам точные
пошаговые команды под выбранный вариант (ключи, секреты CI, заливка на сервер).
