/**
 * xnight admin — «Магазин» tab.
 *
 * Every catalogue gift as an editable card: shown/hidden in the shop, price,
 * upgrade price, sold count and edition size. Fields save on change. Bulk
 * actions for selected cards, import of all gifts from api.changes.tg.
 *
 * Cards render in pages of PAGE and show still images only, so the tab stays
 * fast with hundreds of gifts. All calls go to /api/admin/shop/*, which checks
 * admin rights server-side.
 */
(() => {
    'use strict';

    const PAGE = 48;
    const state = { items: [], filter: 'all', q: '', sort: 'price', limit: PAGE, sel: new Set() };

    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fmt = (n) => new Intl.NumberFormat('ru-RU').format(Math.floor(Number(n) || 0));
    const notify = (t, e) => { if (typeof window.showCustomMessage === 'function') window.showCustomMessage(t, e); };

    async function api(path, body) {
        const res = await fetch('/api/admin/shop' + path, {
            method: body ? 'POST' : 'GET',
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined,
        });
        let d = {};
        try { d = await res.json(); } catch (_) { /* empty */ }
        if (!res.ok) throw new Error(d.error || 'Ошибка ' + res.status);
        return d;
    }

    const soldOut = (i) => i.maxSupply > 0 && i.soldCount >= i.maxSupply;

    function visible() {
        const q = state.q.trim().toLowerCase();
        let list = state.items.filter((i) => {
            if (state.filter === 'shown' && (i.hidden || soldOut(i))) return false;
            if (state.filter === 'hidden' && !i.hidden) return false;
            if (state.filter === 'soldout' && !soldOut(i)) return false;
            return !q || String(i.name).toLowerCase().includes(q) || String(i.giftKey || '').toLowerCase().includes(q);
        });
        const by = {
            price: (a, b) => a.price - b.price,
            priceDesc: (a, b) => b.price - a.price,
            sold: (a, b) => b.soldCount - a.soldCount,
            name: (a, b) => String(a.name).localeCompare(String(b.name), 'ru'),
        }[state.sort];
        list = list.slice().sort(by);
        return list;
    }

    // ---------------------------------------------------------------------
    // Markup
    // ---------------------------------------------------------------------
    function makePane() {
        const pane = document.createElement('div');
        pane.id = 'adminPaneShop';
        pane.style.display = 'none';
        pane.innerHTML = `
        <div class="ashop">
            <section class="ashop-card is-hero">
                <div class="ashop-kicker">Магазин xnight</div>
                <h4>Подарки в магазине</h4>
                <p class="ashop-lead">Скрывайте подарки, меняйте цену, цену улучшения, тираж и продажи. Изменения сохраняются сразу и видны пользователям в магазине.</p>
                <div class="ashop-stats">
                    <div class="ashop-stat" data-go="all"><span>Всего</span><b data-s="all">—</b></div>
                    <div class="ashop-stat" data-go="shown"><span>В продаже</span><b data-s="shown">—</b></div>
                    <div class="ashop-stat" data-go="hidden"><span>Скрыто</span><b data-s="hidden">—</b></div>
                    <div class="ashop-stat" data-go="soldout"><span>Распродано</span><b data-s="soldout">—</b></div>
                </div>
            </section>

            <div class="ashop-toolbar">
                <input class="ashop-search" type="search" placeholder="Поиск подарка…" data-a="q">
                <div class="ashop-seg" data-a="filter">
                    <button type="button" data-v="all" class="is-on">Все</button>
                    <button type="button" data-v="shown">В продаже</button>
                    <button type="button" data-v="hidden">Скрытые</button>
                    <button type="button" data-v="soldout">Распроданные</button>
                </div>
                <select class="ashop-select" data-a="sort">
                    <option value="price">Цена ↑</option>
                    <option value="priceDesc">Цена ↓</option>
                    <option value="sold">По продажам</option>
                    <option value="name">По названию</option>
                </select>
                <button type="button" class="ashop-btn is-ghost is-sm" data-a="selectAll">Выбрать видимые</button>
                <button type="button" class="ashop-btn is-accent is-sm" data-a="import">Импорт из api.changes.tg</button>
            </div>

            <div class="ashop-bulk" data-a="bulk">
                <b data-a="selCount">0</b> выбрано
                <button type="button" class="ashop-btn is-sm" data-bulk="show">Показать</button>
                <button type="button" class="ashop-btn is-ghost is-sm" data-bulk="hide">Скрыть</button>
                <input type="number" min="1" placeholder="цена" data-bulk-in="price"><button type="button" class="ashop-btn is-ghost is-sm" data-bulk="price">Задать цену</button>
                <input type="number" min="0" placeholder="тираж" data-bulk-in="maxSupply"><button type="button" class="ashop-btn is-ghost is-sm" data-bulk="maxSupply">Задать тираж</button>
                <button type="button" class="ashop-btn is-ghost is-sm" data-bulk="clear">Снять выбор</button>
            </div>

            <div class="ashop-grid" data-a="grid"></div>
            <div class="ashop-more"><button type="button" class="ashop-btn is-ghost" data-a="more" hidden>Показать ещё</button></div>
        </div>`;
        wire(pane);
        return pane;
    }

    function cardHtml(i) {
        const sold = soldOut(i);
        const pct = i.maxSupply > 0 ? Math.min(100, Math.round((i.soldCount / i.maxSupply) * 100)) : 0;
        return `
        <div class="ashop-item${i.hidden ? ' is-hidden' : ''}${state.sel.has(i.id) ? ' is-sel' : ''}" data-id="${esc(i.id)}">
            <input type="checkbox" class="ashop-check" data-sel ${state.sel.has(i.id) ? 'checked' : ''} aria-label="Выбрать">
            <div class="ashop-top">
                <div class="ashop-art">${i.img ? `<img src="${esc(i.img)}" alt="" loading="lazy" decoding="async">` : ''}</div>
                <div class="ashop-name"><b title="${esc(i.name)}">${esc(i.name)}</b>
                    <div class="ashop-chips">
                        ${i.hidden ? '<span class="ashop-chip hidden">Скрыт</span>' : ''}
                        ${sold ? '<span class="ashop-chip sold">Распродан</span>' : ''}
                        ${i.category === 'nft_gift' ? '<span class="ashop-chip nft">NFT</span>' : ''}
                        ${i.upgradable ? '' : '<span class="ashop-chip">Не улучшается</span>'}
                        ${i.adminEdited ? '<span class="ashop-chip edited">Изменён</span>' : ''}
                        ${i.source === 'api.changes.tg' ? '<span class="ashop-chip">Импорт</span>' : ''}
                    </div>
                </div>
            </div>
            <div class="ashop-fields">
                <label class="ashop-f"><span>Цена</span><input type="number" min="1" value="${i.price}" data-f="price"></label>
                <label class="ashop-f"><span>Улучшение</span><input type="number" min="1" value="${i.upgradePrice}" data-f="upgradePrice"${i.upgradable ? '' : ' disabled'}></label>
                <label class="ashop-f"><span>Продано</span><input type="number" min="0" value="${i.soldCount}" data-f="soldCount"></label>
                <label class="ashop-f"><span>Тираж (0 — ∞)</span><input type="number" min="0" value="${i.maxSupply}" data-f="maxSupply"></label>
            </div>
            ${i.maxSupply > 0 ? `<div class="ashop-supply"><i style="width:${pct}%"></i></div>` : ''}
            <div class="ashop-foot">
                <label class="ashop-switch"><input type="checkbox" data-f="shown" ${i.hidden ? '' : 'checked'}><i></i><span>В магазине</span></label>
                <span class="ashop-sub">${i.maxSupply > 0 ? fmt(i.soldCount) + ' / ' + fmt(i.maxSupply) : fmt(i.soldCount) + ' / ∞'}</span>
            </div>
        </div>`;
    }

    // ---------------------------------------------------------------------
    // Rendering
    // ---------------------------------------------------------------------
    const q = (root, sel) => root.querySelector(sel);

    function renderStats(root) {
        const n = (f) => state.items.filter(f).length;
        q(root, '[data-s="all"]').textContent = fmt(state.items.length);
        q(root, '[data-s="shown"]').textContent = fmt(n((i) => !i.hidden && !soldOut(i)));
        q(root, '[data-s="hidden"]').textContent = fmt(n((i) => i.hidden));
        q(root, '[data-s="soldout"]').textContent = fmt(n(soldOut));
    }

    function renderGrid(root) {
        const list = visible();
        const grid = q(root, '[data-a="grid"]');
        grid.innerHTML = list.length ? list.slice(0, state.limit).map(cardHtml).join('') : '<div class="ashop-empty">Ничего не найдено.</div>';
        const more = q(root, '[data-a="more"]');
        more.hidden = list.length <= state.limit;
        more.textContent = `Показать ещё (${fmt(list.length - state.limit)})`;
        renderBulk(root);
    }

    function renderBulk(root) {
        q(root, '[data-a="bulk"]').classList.toggle('is-on', state.sel.size > 0);
        q(root, '[data-a="selCount"]').textContent = state.sel.size;
    }

    function renderAll() {
        document.querySelectorAll('#adminPaneShop').forEach((root) => { renderStats(root); renderGrid(root); });
    }

    async function load() {
        try {
            const d = await api('/items');
            state.items = d.items;
            renderAll();
        } catch (e) { notify(e.message, true); }
    }

    function applyItems(items) {
        state.items = items;
        document.querySelectorAll('#adminPaneShop').forEach((root) => renderStats(root));
    }

    // ---------------------------------------------------------------------
    // Behaviour
    // ---------------------------------------------------------------------
    async function saveField(root, card, field, input) {
        const id = card.dataset.id;
        const patch = {};
        if (field === 'shown') patch.hidden = !input.checked;
        else patch[field] = input.value;
        try {
            const d = await api('/items/update', { ids: [id], patch });
            applyItems(d.items);
            const item = d.items.find((i) => i.id === id);
            if (field === 'shown' || field === 'maxSupply' || field === 'soldCount') {
                card.outerHTML = cardHtml(item);
            } else {
                input.classList.remove('is-err');
                input.classList.add('is-saved');
                setTimeout(() => input.classList.remove('is-saved'), 1200);
            }
        } catch (e) {
            input.classList.add('is-err');
            notify(e.message, true);
        }
    }

    async function bulk(root, action) {
        const ids = [...state.sel];
        if (!ids.length) return;
        let patch = null;
        if (action === 'show') patch = { hidden: false };
        if (action === 'hide') patch = { hidden: true };
        if (action === 'price' || action === 'maxSupply') {
            const v = q(root, `[data-bulk-in="${action}"]`).value;
            if (v === '') { notify('Введите значение', true); return; }
            patch = { [action]: v };
        }
        if (action === 'clear') { state.sel.clear(); renderGrid(root); return; }
        try {
            const d = await api('/items/update', { ids, patch });
            state.items = d.items;
            notify(`Изменено подарков: ${d.updated}`);
            renderAll();
        } catch (e) { notify(e.message, true); }
    }

    function openImport() {
        const m = document.createElement('div');
        m.className = 'ashop-modal';
        m.innerHTML = `<div class="box">
            <h5>Импорт из api.changes.tg</h5>
            <p>Добавит все подарки, которых ещё нет в магазине. Цен в API нет — новые получат цены ниже и будут скрыты, если не отметить «Сразу показывать».</p>
            <div class="ashop-fields">
                <label class="ashop-f"><span>Цена</span><input type="number" min="1" value="1000" data-i="price"></label>
                <label class="ashop-f"><span>Улучшение</span><input type="number" min="1" value="250" data-i="upgradePrice"></label>
                <label class="ashop-f"><span>Тираж (0 — ∞)</span><input type="number" min="0" value="0" data-i="maxSupply"></label>
            </div>
            <label class="ashop-switch" style="margin-top:14px"><input type="checkbox" data-i="show"><i></i><span>Сразу показывать в магазине</span></label>
            <div class="row"><button type="button" class="ashop-btn is-ghost" data-i="cancel">Отмена</button><button type="button" class="ashop-btn is-accent" data-i="go">Импортировать</button></div>
        </div>`;
        m.addEventListener('click', (e) => { if (e.target === m) m.remove(); });
        m.querySelector('[data-i="cancel"]').onclick = () => m.remove();
        m.querySelector('[data-i="go"]').onclick = async (e) => {
            const b = e.currentTarget;
            b.disabled = true;
            try {
                const d = await api('/items/import', {
                    price: m.querySelector('[data-i="price"]').value,
                    upgradePrice: m.querySelector('[data-i="upgradePrice"]').value,
                    maxSupply: m.querySelector('[data-i="maxSupply"]').value,
                    hidden: !m.querySelector('[data-i="show"]').checked,
                });
                state.items = d.items;
                renderAll();
                notify(d.added ? `Импортировано: ${d.added} из ${d.total}` : 'Все подарки уже есть в магазине');
                m.remove();
            } catch (err) { notify(err.message, true); b.disabled = false; }
        };
        document.body.appendChild(m);
    }

    function wire(root) {
        let searchT = null;
        q(root, '[data-a="q"]').addEventListener('input', (e) => {
            clearTimeout(searchT);
            searchT = setTimeout(() => { state.q = e.target.value; state.limit = PAGE; renderGrid(root); }, 150);
        });
        const seg = q(root, '[data-a="filter"]');
        const setFilter = (v) => {
            state.filter = v;
            state.limit = PAGE;
            seg.querySelectorAll('button').forEach((b) => b.classList.toggle('is-on', b.dataset.v === v));
            renderGrid(root);
        };
        seg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setFilter(b.dataset.v); });
        root.querySelectorAll('[data-go]').forEach((s) => { s.onclick = () => setFilter(s.dataset.go); });
        q(root, '[data-a="sort"]').addEventListener('change', (e) => { state.sort = e.target.value; renderGrid(root); });
        q(root, '[data-a="more"]').onclick = () => { state.limit += PAGE; renderGrid(root); };
        q(root, '[data-a="selectAll"]').onclick = () => {
            visible().slice(0, state.limit).forEach((i) => state.sel.add(i.id));
            renderGrid(root);
        };
        q(root, '[data-a="import"]').onclick = openImport;
        q(root, '[data-a="bulk"]').addEventListener('click', (e) => { const b = e.target.closest('[data-bulk]'); if (b) bulk(root, b.dataset.bulk); });

        const grid = q(root, '[data-a="grid"]');
        grid.addEventListener('change', (e) => {
            const card = e.target.closest('.ashop-item');
            if (!card) return;
            if (e.target.matches('[data-sel]')) {
                if (e.target.checked) state.sel.add(card.dataset.id); else state.sel.delete(card.dataset.id);
                card.classList.toggle('is-sel', e.target.checked);
                renderBulk(root);
                return;
            }
            const field = e.target.dataset.f;
            if (field) saveField(root, card, field, e.target);
        });
    }

    // ---------------------------------------------------------------------
    // Mounting (a tab after «Подарки» in every copy of the admin panel)
    // ---------------------------------------------------------------------
    const ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18M16 10a4 4 0 0 1-8 0"/></svg>';

    function inject() {
        document.querySelectorAll('[id="adminTabGiftsBtn"]').forEach((giftsBtn) => {
            const bar = giftsBtn.parentElement;
            if (!bar || bar.querySelector('[id="adminTabShopBtn"]')) return;
            const btn = giftsBtn.cloneNode(false);
            btn.id = 'adminTabShopBtn';
            btn.classList.remove('active');
            btn.removeAttribute('onclick');
            btn.style.color = 'var(--text-muted)';
            btn.style.borderBottomColor = 'transparent';
            btn.innerHTML = '<span style="display:inline-flex;align-items:center;gap:6px;vertical-align:middle">' + ICON + 'Магазин</span>';
            btn.addEventListener('click', () => window.switchAdminTab('shop'));
            giftsBtn.insertAdjacentElement('afterend', btn);
        });
        document.querySelectorAll('[id="adminPaneGifts"]').forEach((giftsPane) => {
            const parent = giftsPane.parentElement;
            if (!parent || parent.querySelector(':scope > [id="adminPaneShop"]')) return;
            giftsPane.insertAdjacentElement('afterend', makePane());
        });
    }

    function show(active) {
        document.querySelectorAll('[id="adminTabShopBtn"]').forEach((b) => {
            b.style.borderBottomColor = active ? 'var(--text-main)' : 'transparent';
            b.style.color = active ? 'var(--text-main)' : 'var(--text-muted)';
        });
        document.querySelectorAll('[id="adminPaneShop"]').forEach((p) => { p.style.display = active ? 'block' : 'none'; });
        if (active) load();
    }

    function hook() {
        const original = window.switchAdminTab;
        if (typeof original !== 'function') return false;
        if (original.__xnightShop) return true;
        const wrapped = function (tab) {
            inject();
            const result = original.apply(this, arguments);
            show(tab === 'shop');
            return result;
        };
        wrapped.__xnightShop = true;
        Object.keys(original).forEach((k) => { wrapped[k] = original[k]; });
        window.switchAdminTab = wrapped;
        inject();
        return true;
    }

    if (!hook()) {
        let tries = 0;
        const t = setInterval(() => { if (hook() || ++tries > 60) clearInterval(t); }, 250);
    }
})();
