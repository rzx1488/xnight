# «Войти через xnight» — привязка аккаунтов Soundlarp ⇄ xnight

Спецификация для разработчика Soundlarp. xnight выступает провайдером входа по
схеме OAuth 2.0 «authorization code» — как «Войти через Google/Telegram».
Soundlarp — клиент.

Результат:

- на Soundlarp можно войти через xnight и привязать аккаунт xnight;
- Soundlarp знает @логин, имя, аватар, цвет ника и статус XNight Premium;
- на профиле xnight появляется плашка «Soundlarp · @ваш_ник»; у xnight есть
  вкладка «Soundlarp» с кнопкой «Привязать аккаунт»;
- отвязать можно с любой стороны.

Базовый адрес xnight: `https://xnight.online` (ниже — `XNIGHT`).

---

## 0. Что нужно получить от xnight

| Что | Значение |
|---|---|
| `client_id` | `soundlarp` |
| `client_secret` | секрет передаётся отдельно (не в этом файле). Храните только на сервере Soundlarp, никогда в браузере или приложении |
| Разрешённые `redirect_uri` | любые пути на `https://soundlarp.online`, `https://www.soundlarp.online`, `https://soundlarp.com`, `https://www.soundlarp.com`; для разработки — `http://localhost:*` и `http://127.0.0.1:*` |
| Страница Soundlarp, начинающая привязку | по умолчанию `https://soundlarp.online/connect/xnight`. Её открывает кнопка «Привязать аккаунт» в xnight. Если адрес другой, сообщите — поменяем в настройках xnight |

---

## 1. Схема

```
Soundlarp (браузер)              xnight                          Soundlarp (сервер)
────────────────────             ─────                          ──────────────────
1. редирект на
   XNIGHT/connect/soundlarp  ──►  2. экран «Разрешить?»
   ?redirect_uri&state            (пользователь вошёл в xnight)
                            ◄──  3. редирект на
                                    redirect_uri?code&state
4. callback получает code ─────────────────────────────────────►  5. POST XNIGHT/api/connect/soundlarp/token
                                                                     { code, client_secret, redirect_uri }
                                                                  ◄── { access_token, user }
                                                                  6. сохранить связку xnight_id ⇄ ваш аккаунт
                                                                  7. POST .../profile — ваш ник и ссылка
```

---

## 2. Шаг 1 — отправить пользователя в xnight

Откройте в браузере (обычным переходом, не во фрейме):

```
XNIGHT/connect/soundlarp?client_id=soundlarp&redirect_uri=<URL-encoded>&state=<случайная строка>
```

| Параметр | Обязателен | Описание |
|---|---|---|
| `redirect_uri` | да | куда xnight вернёт пользователя, например `https://soundlarp.online/auth/xnight/callback`. https-адрес на домене Soundlarp |
| `state` | да | случайная строка 8–200 символов `[A-Za-z0-9._~-]`. Сохраните её в сессии пользователя и сверьте на callback — это защита от CSRF |
| `client_id` | нет | `soundlarp` |

Если пользователь не вошёл в xnight, он войдёт и вернётся на этот экран сам.

## 3. Шаг 2 — callback

xnight перенаправит на `redirect_uri`:

- при согласии — `?code=<код>&state=<ваш state>`
- при отказе — `?error=access_denied&state=<ваш state>`

Сначала **проверьте, что `state` совпадает** с сохранённым. `code`
одноразовый и живёт 5 минут.

## 4. Шаг 3 — обмен кода на токен (только с сервера)

```
POST XNIGHT/api/connect/soundlarp/token
Content-Type: application/json

{
  "code": "<code из callback>",
  "client_id": "soundlarp",
  "client_secret": "<секрет>",
  "redirect_uri": "<тот же redirect_uri, что в шаге 1>"
}
```

Ответ `200`:

```json
{
  "success": true,
  "access_token": "xl_…",
  "token_type": "Bearer",
  "user": {
    "id": "1790645269129",
    "login": "nikita",
    "name": "Nikita",
    "avatar": "https://xnight.online/uploads/public/ab/…png",
    "handleColor": "#ec4899",
    "premium": true,
    "profileUrl": "https://xnight.online/@nikita"
  }
}
```

- **Ключ связки — `user.id`.** Это постоянный id аккаунта xnight. `login` может
  смениться, поэтому по нему не связывайте.
- `access_token` бессрочный, пока связку не отвяжут. Храните его как пароль
  (лучше зашифрованным) — через него Soundlarp обращается к xnight от имени
  этого пользователя.
- Новый обмен для того же аккаунта xnight **заменяет** старый токен: у одного
  аккаунта одна связка.

## 5. Шаг 4 — вызовы с токеном

Все запросы — с заголовком `Authorization: Bearer <access_token>`.

### Профиль xnight

```
GET XNIGHT/api/connect/soundlarp/me
```

→ `{ "success": true, "user": { …как в шаге 3… } }`. Удобно обновлять
аватар, ник и Premium при входе пользователя.

### Сообщить xnight ваш профиль Soundlarp

После привязки и при смене ника на Soundlarp:

```
POST XNIGHT/api/connect/soundlarp/profile
Content-Type: application/json

{
  "id": "<id пользователя в Soundlarp>",
  "username": "artistname",
  "name": "Artist Name",
  "url": "https://soundlarp.online/@artistname",
  "avatar": "https://soundlarp.online/…/avatar.png",
  "artist": true
}
```

- `url` обязателен, https на домене Soundlarp. По этой ссылке ведёт плашка в
  профиле xnight.
- `artist: true` — подпись «Артист в Soundlarp» вместо «Soundlarp».

### Отвязать со стороны Soundlarp

```
POST XNIGHT/api/connect/soundlarp/revoke
```

Токен перестаёт работать, плашка в xnight пропадает.

## 6. Отвязка со стороны xnight

Пользователь может нажать «Отвязать» в xnight. Тогда любой вызов с этим токеном
вернёт `401 { "code": "invalid_token" }`. Получив такой ответ, удалите связку у
себя.

## 7. Ошибки

Ответы с ошибкой: HTTP-код + `{ "error": "<текст>", "code": "<код>" }`.

| code | HTTP | когда |
|---|---|---|
| `invalid_request` | 400 | неверный `redirect_uri` / `state` / тело |
| `invalid_client` | 401 | неверный `client_secret` или `client_id` |
| `invalid_grant` | 400 | код неверный, использован, истёк или `redirect_uri` не совпал |
| `invalid_token` | 401 | токена нет или связку отвязали |
| `banned` | 403 | аккаунт xnight заблокирован |
| `disabled` | 503 | привязка выключена на сервере xnight (не задан секрет) |
| `rate_limited` | 429 | слишком много запросов: обмен кода — до 60 в минуту |

---

## 8. Пример (Node.js + Express)

```js
const crypto = require('crypto');
const XNIGHT = 'https://xnight.online';
const REDIRECT = 'https://soundlarp.online/auth/xnight/callback';

// «Привязать xnight» / «Войти через xnight»
app.get('/connect/xnight', (req, res) => {
  const state = crypto.randomBytes(24).toString('hex');
  req.session.xnightState = state;
  const url = new URL('/connect/soundlarp', XNIGHT);
  url.searchParams.set('client_id', 'soundlarp');
  url.searchParams.set('redirect_uri', REDIRECT);
  url.searchParams.set('state', state);
  res.redirect(url.href);
});

app.get('/auth/xnight/callback', async (req, res) => {
  const { code, state, error } = req.query;
  if (!state || state !== req.session.xnightState) return res.status(400).send('Bad state');
  delete req.session.xnightState;
  if (error) return res.redirect('/settings?xnight=denied');

  const r = await fetch(`${XNIGHT}/api/connect/soundlarp/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code,
      client_id: 'soundlarp',
      client_secret: process.env.XNIGHT_CLIENT_SECRET,
      redirect_uri: REDIRECT,
    }),
  });
  const data = await r.json();
  if (!r.ok) return res.status(400).send(data.error);

  // data.user.id — постоянный id xnight. Найти/создать пользователя Soundlarp,
  // сохранить xnightId = data.user.id и зашифрованный data.access_token.
  const me = await linkOrLoginSoundlarpUser(req, data.user, data.access_token);

  // Сообщить xnight профиль Soundlarp — появится на профиле xnight.
  await fetch(`${XNIGHT}/api/connect/soundlarp/profile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.access_token}` },
    body: JSON.stringify({ id: me.id, username: me.username, name: me.name, url: `https://soundlarp.online/@${me.username}`, avatar: me.avatarUrl, artist: me.isArtist }),
  });

  res.redirect('/settings?xnight=linked');
});
```

---

## 9. Как тестировать при разработке

Боевой xnight принимает `redirect_uri` на `http://localhost:*` и
`http://127.0.0.1:*`. Поэтому локальную версию Soundlarp можно проверять
против `https://xnight.online` с настоящим `client_secret`. Нужен любой аккаунт
xnight.

Быстрая проверка без кода: откройте в браузере

```
https://xnight.online/connect/soundlarp?client_id=soundlarp&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fcallback&state=test_state_123
```

нажмите «Разрешить». Браузер откроет `http://localhost:3000/callback?code=…`.
Этот `code` можно обменять запросом из шага 3, например через `curl`, в течение
5 минут.

## 10. Безопасность, коротко

- `client_secret` и `access_token` — только на сервере Soundlarp.
- Всегда проверяйте `state`.
- Код обменивайте сразу: он одноразовый и живёт 5 минут.
- Связывайте по `user.id`, а не по `login`.
- Сайт xnight в iframe для входа не открывайте — только обычным переходом.

---

## 11. Вход внутри вкладки «Soundlarp» в xnight (embed)

В xnight есть вкладка, где Soundlarp открыт во фрейме (`<iframe>`) на
`https://xnight.online`. Внутри фрейма обычный вход Soundlarp работает плохо:
браузеры режут сторонние куки, окна входа Google/Telegram во фреймах не
открываются. А страницу согласия xnight нельзя открыть во фрейме — она это
запрещает. Поэтому внутри вкладки вход идёт так:

```
xnight (окно)                          Soundlarp (во фрейме)
────────────                          ─────────────────────
кнопка «Войти через xnight»
→ фрейм открывает
  connect/xnight?embed=1          ──►  1. создать state, сохранить его
                                      2. НЕ редиректить, а отправить окну:
                                         parent.postMessage({ type: 'xnight:connect',
                                           redirect_uri, state }, 'https://xnight.online')
3. xnight спрашивает пользователя
   (если аккаунт уже привязан — не спрашивает)
4. фрейм → redirect_uri?code&state ──► 5. обычный callback: проверить state,
                                         обменять code (шаг 3), войти
                                      6. по желанию: parent.postMessage(
                                         { type: 'xnight:linked' }, 'https://xnight.online')
```

Что нужно на стороне Soundlarp:

1. **`/connect/xnight?embed=1`** — та же страница, что в шаге 1. Если есть
   `embed=1`, она не делает редирект, а отдаёт маленькую HTML-страницу:
   ```html
   <script>
     parent.postMessage(
       { type: 'xnight:connect', redirect_uri: '<ваш redirect_uri>', state: '<state>' },
       'https://xnight.online'
     );
   </script>
   ```
   Второй аргумент `postMessage` — строго `'https://xnight.online'`, не `'*'`.
2. **Разрешить открывать Soundlarp во фрейме на xnight.** Не отдавайте
   `X-Frame-Options: DENY/SAMEORIGIN`. Если нужен CSP — укажите
   `frame-ancestors 'self' https://xnight.online`.
3. **Сессия внутри фрейма.**
   - Если Soundlarp хранит вход в куке, выставляйте её с
     `SameSite=None; Secure; Partitioned` — иначе Chrome и Safari её не
     сохранят.
   - Если токен лежит в `localStorage` (как обычно во Flutter web), всё уже
     работает. Хранилище во фрейме отдельное от прямого захода на сайт, поэтому
     во вкладке xnight вход свой.
   - `state` из пункта 1 храните так, чтобы callback во фрейме его прочитал:
     на сервере по короткоживущей записи или в той же куке `Partitioned`.
4. Всё остальное — как в шагах 3–5: обмен кода, `/me`, `/profile`.

xnight принимает сообщения только от фрейма Soundlarp с доменов из раздела 0.
`redirect_uri` проверяется так же, как при обычном входе.

Проверка: во вкладке «Soundlarp» в xnight нажмите «Войти через xnight». Фрейм
откроет `SOUNDLARP_CONNECT_URL` с `?embed=1`, по умолчанию
`https://soundlarp.online/connect/xnight?embed=1`.
