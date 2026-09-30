# Обновление сервера до v2.3

Архив содержит только код. В нём **нет** `.env`, `database.json` с копиями,
`uploads/` и `node_modules`, поэтому при распаковке поверх текущей папки
данные не затрутся.

Пути ниже — как в `deploy/larpspace.service` (`/root/LarpSpace`). Если у тебя
другая папка, поменяй её везде.

## 1. Бэкап

```bash
cd /root/LarpSpace
cp database.json /root/database.json.pre-v2.3.$(date +%F-%H%M)
tar czf /root/code.pre-v2.3.$(date +%F-%H%M).tgz --exclude=node_modules --exclude=uploads --exclude='database.json*' .
```

## 2. Залить код

Загрузи архив на сервер, например в `/root/xlarp-casino-v2.3.zip`, затем:

```bash
cd /root
rm -rf /root/xlarp-v2.3 && mkdir /root/xlarp-v2.3
unzip -q xlarp-casino-v2.3-*.zip -d /root/xlarp-v2.3
rsync -a /root/xlarp-v2.3/xlarp-casino/ /root/LarpSpace/
```

`rsync` без `--delete`: `.env`, база и `uploads/` остаются на месте.

## 3. Зависимости и `.env`

```bash
cd /root/LarpSpace
npm ci --omit=dev
grep -E '^(EXPOSE_EMAIL_CODES|CORS_ALLOW_ALL|TRUST_PROXY|BODY_LIMIT)=' .env
```

- `EXPOSE_EMAIL_CODES` должен быть `false` (или строки нет).
- `CORS_ALLOW_ALL` в проде — `false`.
- `TRUST_PROXY` можно не задавать: по умолчанию `loopback`, это правильно для
  nginx на этом же сервере.
- `BODY_LIMIT` по умолчанию `25mb`, у nginx `client_max_body_size 55m` — ок.
- **Связка с Soundlarp:** добавь в `.env` секрет и передай этот же секрет
  разработчику Soundlarp (не в чат, лично/зашифрованно):
  ```bash
  echo "SOUNDLARP_CLIENT_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")" >> .env
  ```
  Если страница привязки на Soundlarp не `https://soundlarp.online/connect/xlarp`,
  задай `SOUNDLARP_CONNECT_URL=...`. Пока секрета нет, привязка просто
  выключена, остальное работает.

## 4. Перезапуск

```bash
systemctl restart larpspace
systemctl status larpspace --no-pager
tail -n 50 /var/log/larpspace/server.log
```

В логе при первом старте может быть строка
`sanitize: cleaned N stored field(s)` — это разовая чистка небезопасных данных,
так и должно быть.

## 5. Проверка

```bash
curl -s -o /dev/null -w '%{http_code} %{size_download}\n' -H 'Accept-Encoding: br' https://xlarp.online/app
curl -s -o /dev/null -w '%{http_code}\n' https://xlarp.online/api/premium
curl -s -o /dev/null -w '%{http_code}\n' https://xlarp.online/database.json
```

Ожидается: `200` и примерно `186000` байт; `200`; `404`.

В браузере проверь:
- вход;
- левое меню: «Larp Premium», «Soundlarp», «Казино»;
- «Паблики → Все»;
- `/casino`;
- у админа — «Админка казино» и вкладки «Магазин», «Premium», «Номера +888» в
  админке xlarp.

## Откат

```bash
systemctl stop larpspace
cd /root/LarpSpace && tar xzf /root/code.pre-v2.3.*.tgz
cp /root/database.json.pre-v2.3.* /root/LarpSpace/database.json
npm ci --omit=dev && systemctl start larpspace
```

Базу откатывай, только если после обновления что-то сломалось в данных: всё,
что пользователи сделали после обновления, при откате базы пропадёт.
