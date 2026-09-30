/**
 * xnight admin — "Номера +888" tab.
 *
 * Adds a tab next to "Подарки" in every copy of the admin panel (desktop and
 * mobile): store settings, granting any number (any country code) with a live
 * preview of the number card, and the list of issued numbers with edit and
 * revoke. Everything goes through /api/numbers/admin, which checks admin
 * rights on every request.
 */
(() => {
    'use strict';

    const PHONE = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.1 9.9a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.9.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';
    const CODES = ['+888', '+7', '+1', '+44', '+380', '+49', '+971', '+90'];

    const state = { data: null, filter: '' };

    function esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }
    const fmt = (n) => new Intl.NumberFormat('ru-RU').format(Math.floor(Number(n) || 0));
    const when = (iso) => {
        const d = new Date(iso);
        return isNaN(d) ? '' : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
    };

    function notify(text, error) {
        if (typeof window.showCustomMessage === 'function') window.showCustomMessage(text, error);
    }

    async function api(path, body) {
        const res = await fetch('/api/numbers/admin' + path, {
            method: body ? 'POST' : 'GET',
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined,
        });
        let data = {};
        try { data = await res.json(); } catch (_) { /* empty */ }
        if (!res.ok) throw new Error(data.error || 'Ошибка ' + res.status);
        return data;
    }

    // ---------------------------------------------------------------------
    // Markup
    // ---------------------------------------------------------------------
    function makePane() {
        const pane = document.createElement('div');
        pane.id = 'adminPaneNumbers';
        pane.style.display = 'none';
        pane.innerHTML = `
        <div class="anum">
            <section class="anum-card is-hero">
                <div class="anum-kicker">Анонимные номера</div>
                <h4>Номера +888</h4>
                <p class="anum-lead" style="margin:0">Пользователи покупают только случайные +888 в магазине. Здесь можно выдать любой номер с любым кодом страны, поменять или забрать его.</p>
                <div class="anum-stats">
                    <div class="anum-stat"><span>Выдано всего</span><b data-s="total">—</b></div>
                    <div class="anum-stat"><span>Продано</span><b data-s="sold">—</b></div>
                    <div class="anum-stat"><span>В стоке</span><b data-s="stock">—</b></div>
                    <div class="anum-stat"><span>Красивых</span><b data-s="pretty">—</b></div>
                </div>
            </section>

            <section class="anum-card">
                <div class="anum-kicker">Магазин</div>
                <h4>Продажа в магазине</h4>
                <p class="anum-lead">Как пользователи покупают номера: цена, сколько осталось и шанс выпадения красивого номера.</p>
                <label class="anum-switch" style="margin-bottom:16px"><input type="checkbox" data-f="enabled"><i></i><span>Продажа открыта</span></label>
                <div class="anum-grid">
                    <label class="anum-field"><span>Цена, Larpton</span><input class="num" type="number" min="0" data-f="price"></label>
                    <label class="anum-field"><span>Доплата за красивый, Larpton</span><input class="num" type="number" min="0" data-f="prettyPrice"></label>
                    <label class="anum-field"><span>Сток (−1 — без лимита)</span><input class="num" type="number" min="-1" data-f="stock"></label>
                    <label class="anum-field"><span>Номеров на человека (0 — без лимита)</span><input class="num" type="number" min="0" data-f="maxPerUser"></label>
                    <label class="anum-field"><span>Площадка в карточке номера</span><input type="text" maxlength="32" data-f="marketName" placeholder="XNight"></label>
                    <label class="anum-field"><span>Шанс красивого номера</span><div class="anum-range"><input type="range" min="0" max="100" step="0.5" data-f="prettyChance"><b data-chance>0%</b></div></label>
                </div>
                <div class="anum-row"><span style="font-size:12.5px;color:var(--text-muted)">Красивые: 8888 8888, 1234 5678, 1212 1212, 1234 4321, 1122 3344, 8888 xxxx…</span><button type="button" class="anum-btn" data-a="save">Сохранить</button></div>
            </section>

            <section class="anum-card">
                <div class="anum-kicker">Выдача</div>
                <h4>Выдать номер</h4>
                <p class="anum-lead">Любой номер с любым кодом страны. Оставьте номер пустым — будет выдан случайный +888.</p>
                <div class="anum-grant">
                    <div>
                        <div class="anum-grid">
                            <label class="anum-field"><span>Пользователь</span><input type="text" placeholder="@username" autocomplete="off" data-g="login"></label>
                            <label class="anum-field"><span>Цена в карточке, Larpton (0 — «выдан»)</span><input class="num" type="number" min="0" value="0" data-g="price"></label>
                        </div>
                        <label class="anum-field" style="margin-top:12px"><span>Номер</span><input class="num" type="text" placeholder="+888 0000 0001 или +7 999 123-45-67" autocomplete="off" data-g="number"></label>
                        <div class="anum-chips" style="margin-top:10px">${CODES.map((c) => `<button type="button" class="anum-chip" data-code="${c}">${c}</button>`).join('')}</div>
                        <div class="anum-row" style="justify-content:flex-start">
                            <button type="button" class="anum-btn is-ghost is-sm" data-a="random">Случайный +888</button>
                            <button type="button" class="anum-btn is-ghost is-sm" data-a="pretty">★ Красивый +888</button>
                        </div>
                    </div>
                    <div>
                        <div class="anum-preview" data-preview></div>
                        <button type="button" class="anum-btn" data-a="grant" style="width:100%;margin-top:12px">Выдать номер</button>
                    </div>
                </div>
            </section>

            <section class="anum-card">
                <div class="anum-kicker">Реестр</div>
                <h4>Все номера</h4>
                <label class="anum-field" style="max-width:420px;margin-top:10px"><span>Поиск по номеру или логину</span><input type="text" placeholder="888, 7999 или @username" autocomplete="off" data-a="filter"></label>
                <div class="anum-list" data-list></div>
            </section>
        </div>`;
        wire(pane);
        return pane;
    }

    // ---------------------------------------------------------------------
    // Behaviour
    // ---------------------------------------------------------------------
    const q = (root, sel) => root.querySelector(sel);

    function renderAll(root) {
        const d = state.data;
        if (!d) return;
        const c = d.settings;
        q(root, '[data-s="total"]').textContent = fmt(d.numbers.length);
        q(root, '[data-s="sold"]').textContent = fmt(d.sold);
        q(root, '[data-s="stock"]').textContent = c.stock < 0 ? '∞' : fmt(c.stock);
        q(root, '[data-s="pretty"]').textContent = fmt(d.numbers.filter((n) => n.pretty).length);
        const f = (k) => q(root, `[data-f="${k}"]`);
        if (!root.__settingsFilled) {
            f('enabled').checked = Boolean(c.enabled);
            f('price').value = c.price;
            f('prettyPrice').value = c.prettyPrice;
            f('stock').value = c.stock;
            f('maxPerUser').value = c.maxPerUser;
            f('marketName').value = c.marketName;
            f('prettyChance').value = Math.round(c.prettyChance * 1000) / 10;
            q(root, '[data-chance]').textContent = f('prettyChance').value + '%';
            root.__settingsFilled = true;
        }
        renderList(root);
    }

    function renderList(root) {
        const d = state.data;
        const needle = state.filter.trim().toLowerCase().replace(/^@/, '');
        const digits = needle.replace(/\D/g, '');
        const list = d.numbers.filter((n) => !needle
            || String(n.login).toLowerCase().includes(needle)
            || String(n.name).toLowerCase().includes(needle)
            || (digits && n.number.includes(digits)));
        q(root, '[data-list]').innerHTML = list.length ? list.map((n) => `
            <div class="anum-item">
                <div class="ico">${PHONE}</div>
                <div class="main">
                    <div class="n">${esc(n.display)}${n.pretty ? '<span class="anum-badge pretty">★ красивый</span>' : ''}${n.source === 'admin' ? '<span class="anum-badge admin">выдан</span>' : ''}</div>
                    <div class="meta">${esc(n.name)} · @${esc(n.login)} · ${when(n.acquiredAt)}${n.price ? ' · ' + fmt(n.price) + ' Larpton' : ''} · ${esc(n.market || '')}</div>
                </div>
                <div class="acts">
                    <button type="button" class="anum-btn is-ghost is-sm" data-edit="${esc(n.number)}">Изменить</button>
                    <button type="button" class="anum-btn is-danger is-sm" data-revoke="${esc(n.number)}">Забрать</button>
                </div>
            </div>`).join('') : '<div class="anum-empty">Номеров пока нет.</div>';
    }

    function previewHtml(p) {
        if (!p) return `<div class="ico">${PHONE}</div><div class="big">+888 •••• ••••</div><div class="sub">Введите номер или сгенерируйте случайный</div>`;
        if (!p.valid) return `<div class="ico">${PHONE}</div><div class="big">—</div><div class="warn">Номер: от 5 до 15 цифр вместе с кодом страны</div>`;
        const kind = p.number.indexOf('888') === 0 ? 'анонимный номер' : 'номер';
        return `<div class="ico">${PHONE}</div>
            <div class="big">${esc(p.display)}${p.pretty ? ' <span class="star">★</span>' : ''}</div>
            <div class="sub">${kind}${p.pretty ? ' · красивый' : ''}</div>
            ${p.owner ? `<div class="warn">Уже принадлежит ${esc(p.owner.name)} (@${esc(p.owner.login)})</div>` : '<div class="ok">Свободен</div>'}`;
    }

    let checkTimer = null;
    function updatePreview(root) {
        const input = q(root, '[data-g="number"]');
        const box = q(root, '[data-preview]');
        const raw = input.value.trim();
        root.querySelectorAll('[data-code]').forEach((b) => b.classList.toggle('is-on', raw.replace(/\s/g, '').startsWith(b.dataset.code)));
        clearTimeout(checkTimer);
        if (!raw) { box.innerHTML = previewHtml(null); return; }
        checkTimer = setTimeout(async () => {
            try {
                const d = await api('/check?number=' + encodeURIComponent(raw));
                if (input.value.trim() === raw) box.innerHTML = previewHtml(d.check);
            } catch (e) { box.innerHTML = previewHtml({ valid: false }); }
        }, 200);
    }

    async function load(root) {
        try {
            state.data = await api('/');
            renderAll(root);
        } catch (e) { notify(e.message, true); }
    }

    function reloadAll() {
        document.querySelectorAll('#adminPaneNumbers').forEach((p) => load(p));
    }

    function openEdit(n) {
        const m = document.createElement('div');
        m.className = 'anum-modal';
        m.innerHTML = `<div class="box">
            <h5>Изменить ${esc(n.display)}</h5>
            <label class="anum-field"><span>Номер (можно с другим кодом страны)</span><input class="num" type="text" value="${esc(n.display)}" data-e="number"></label>
            <div class="anum-grid" style="margin-top:12px">
                <label class="anum-field"><span>Цена в карточке, Larpton</span><input class="num" type="number" min="0" value="${n.price || 0}" data-e="price"></label>
                <label class="anum-field"><span>Площадка</span><input type="text" maxlength="32" value="${esc(n.market || '')}" data-e="market"></label>
            </div>
            <div class="anum-row"><button type="button" class="anum-btn is-ghost" data-e="cancel">Отмена</button><button type="button" class="anum-btn" data-e="save">Сохранить</button></div>
        </div>`;
        m.addEventListener('click', (e) => { if (e.target === m) m.remove(); });
        m.querySelector('[data-e="cancel"]').onclick = () => m.remove();
        m.querySelector('[data-e="save"]').onclick = async () => {
            const next = m.querySelector('[data-e="number"]').value.trim();
            try {
                const d = await api('/edit', { number: n.number, patch: {
                    number: next && next !== n.display ? next : null,
                    price: m.querySelector('[data-e="price"]').value,
                    market: m.querySelector('[data-e="market"]').value,
                } });
                notify('Сохранено: ' + d.number.display);
                m.remove();
                reloadAll();
            } catch (e) { notify(e.message, true); }
        };
        document.body.appendChild(m);
    }

    function wire(root) {
        const chance = q(root, '[data-f="prettyChance"]');
        chance.addEventListener('input', () => { q(root, '[data-chance]').textContent = chance.value + '%'; });

        q(root, '[data-a="save"]').onclick = async () => {
            const f = (k) => q(root, `[data-f="${k}"]`);
            try {
                await api('/settings', {
                    enabled: f('enabled').checked,
                    price: f('price').value,
                    prettyPrice: f('prettyPrice').value,
                    stock: f('stock').value,
                    maxPerUser: f('maxPerUser').value,
                    marketName: f('marketName').value,
                    prettyChance: Number(f('prettyChance').value) / 100,
                });
                notify('Настройки номеров сохранены');
                document.querySelectorAll('#adminPaneNumbers').forEach((p) => { p.__settingsFilled = false; });
                reloadAll();
            } catch (e) { notify(e.message, true); }
        };

        const numberInput = q(root, '[data-g="number"]');
        numberInput.addEventListener('input', () => updatePreview(root));
        root.querySelectorAll('[data-code]').forEach((b) => {
            b.onclick = () => {
                const rest = numberInput.value.replace(/^\+?\d{0,3}\s?/, '');
                numberInput.value = b.dataset.code + ' ' + (numberInput.value.trim().startsWith(b.dataset.code) ? rest : '');
                numberInput.focus();
                updatePreview(root);
            };
        });
        const suggest = async (pretty) => {
            try {
                const d = await api('/suggest?pretty=' + (pretty ? '1' : '0'));
                numberInput.value = d.suggestion.display;
                updatePreview(root);
            } catch (e) { notify(e.message, true); }
        };
        q(root, '[data-a="random"]').onclick = () => suggest(false);
        q(root, '[data-a="pretty"]').onclick = () => suggest(true);

        q(root, '[data-a="grant"]').onclick = async (ev) => {
            const btn = ev.currentTarget;
            const login = q(root, '[data-g="login"]').value.trim().replace(/^@/, '');
            if (!login) { notify('Укажите пользователя', true); return; }
            btn.disabled = true;
            try {
                const d = await api('/grant', { login, number: numberInput.value.trim() || null, price: q(root, '[data-g="price"]').value });
                notify('Выдан номер ' + d.number.display + ' → @' + login);
                numberInput.value = '';
                updatePreview(root);
                reloadAll();
            } catch (e) { notify(e.message, true); } finally { btn.disabled = false; }
        };

        q(root, '[data-a="filter"]').addEventListener('input', (e) => { state.filter = e.target.value; renderList(root); });
        q(root, '[data-list]').addEventListener('click', async (e) => {
            const ed = e.target.closest('[data-edit]');
            const rv = e.target.closest('[data-revoke]');
            if (ed) openEdit(state.data.numbers.find((n) => n.number === ed.dataset.edit));
            if (rv) {
                const n = state.data.numbers.find((x) => x.number === rv.dataset.revoke);
                if (!window.confirm(`Забрать ${n.display} у @${n.login}?`)) return;
                try { await api('/revoke', { number: n.number }); notify('Номер забран'); reloadAll(); } catch (err) { notify(err.message, true); }
            }
        });

        q(root, '[data-preview]').innerHTML = previewHtml(null);
    }

    // ---------------------------------------------------------------------
    // Mounting: a tab button after "Подарки" and a pane after its pane, in
    // every copy of the admin panel.
    // ---------------------------------------------------------------------
    function inject() {
        document.querySelectorAll('[id="adminTabGiftsBtn"]').forEach((giftsBtn) => {
            const bar = giftsBtn.parentElement;
            if (!bar || bar.querySelector('[id="adminTabNumbersBtn"]')) return;
            const btn = giftsBtn.cloneNode(false);
            btn.id = 'adminTabNumbersBtn';
            btn.classList.remove('active');
            btn.removeAttribute('onclick');
            btn.style.color = 'var(--text-muted)';
            btn.style.borderBottomColor = 'transparent';
            btn.innerHTML = '<span style="display:inline-flex;align-items:center;gap:6px;vertical-align:middle">' + PHONE.replace('width="22" height="22"', 'width="16" height="16"') + 'Номера +888</span>';
            btn.addEventListener('click', () => window.switchAdminTab('numbers'));
            giftsBtn.insertAdjacentElement('afterend', btn);
        });
        document.querySelectorAll('[id="adminPaneGifts"]').forEach((giftsPane) => {
            const parent = giftsPane.parentElement;
            if (!parent || parent.querySelector(':scope > [id="adminPaneNumbers"]')) return;
            giftsPane.insertAdjacentElement('afterend', makePane());
        });
    }

    function showNumbers(active) {
        document.querySelectorAll('[id="adminTabNumbersBtn"]').forEach((b) => {
            b.style.borderBottomColor = active ? 'var(--text-main)' : 'transparent';
            b.style.color = active ? 'var(--text-main)' : 'var(--text-muted)';
        });
        document.querySelectorAll('[id="adminPaneNumbers"]').forEach((p) => {
            p.style.display = active ? 'block' : 'none';
            if (active) load(p);
        });
    }

    function hook() {
        const original = window.switchAdminTab;
        if (typeof original !== 'function') return false;
        if (original.__xnightNumbers) return true;
        const wrapped = function (tab) {
            inject();
            const result = original.apply(this, arguments);
            showNumbers(tab === 'numbers');
            return result;
        };
        wrapped.__xnightNumbers = true;
        window.switchAdminTab = wrapped;
        inject();
        return true;
    }

    if (!hook()) {
        let tries = 0;
        const t = setInterval(() => { if (hook() || ++tries > 60) clearInterval(t); }, 250);
    }
})();
