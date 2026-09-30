/**
 * xnight admin — «Premium» tab.
 *
 * XNight Premium plans and prices (title, days, price, on/off), sales switch,
 * granting Premium to anyone for N days or forever, taking it away, the list
 * of members and the recent log. Calls go to /api/admin/premium/*, which
 * checks admin rights server-side.
 */
(() => {
    'use strict';

    const STAR = '<svg viewBox="0 0 100 100" aria-hidden="true"><path fill="currentColor" d="M55.6 9.8L62.3 19.6Q66.0 25.0 72.4 26.2L88.2 29.2Q98.0 31.0 91.4 38.5L79.8 51.6Q75.5 56.5 76.7 62.9L79.6 78.2Q81.5 88.0 72.3 84.1L56.0 77.1Q50.0 74.5 44.0 77.1L28.2 84.0Q19.0 88.0 21.1 78.2L24.3 63.4Q25.0 60.0 28.2 58.5L52.9 46.8Q54.5 46.0 52.8 46.1L21.5 48.2Q17.5 48.5 14.8 45.5L8.6 38.5Q2.0 31.0 11.8 29.2L27.6 26.2Q34.0 25.0 37.7 19.6L44.4 9.8Q50.0 1.5 55.6 9.8Z"/></svg>';
    const state = { data: null, plans: [], dirty: false, days: 30, q: '' };

    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fmt = (n) => new Intl.NumberFormat('ru-RU').format(Math.floor(Number(n) || 0));
    const notify = (t, e) => { if (typeof window.showCustomMessage === 'function') window.showCustomMessage(t, e); };
    const date = (iso) => {
        const t = Date.parse(iso);
        return t ? new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
    };

    async function api(path, body) {
        const res = await fetch('/api/admin/premium' + path, {
            method: body ? 'POST' : 'GET',
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined,
        });
        let d = {};
        try { d = await res.json(); } catch (_) { /* empty */ }
        if (!res.ok) throw new Error(d.error || 'Ошибка ' + res.status);
        return d;
    }

    // ---------------------------------------------------------------------
    // Markup
    // ---------------------------------------------------------------------
    function makePane() {
        const pane = document.createElement('div');
        pane.id = 'adminPanePremium';
        pane.style.display = 'none';
        pane.innerHTML = `
        <div class="aprem">
            <section class="aprem-card is-hero">
                <div class="aprem-hero-star">${STAR}</div>
                <div class="aprem-hero-copy">
                    <div class="aprem-kicker">Подписка</div>
                    <h4>XNight Premium</h4>
                    <p class="aprem-lead">Звезда у ника и вся кастомизация профиля. Настройте тарифы и цены, выдавайте Premium вручную.</p>
                </div>
                <label class="aprem-switch" title="Продажа Premium в магазине">
                    <input type="checkbox" data-a="enabled"><i></i><span>Продажа</span>
                </label>
                <div class="aprem-stats">
                    <div class="aprem-stat"><span>Активных</span><b data-s="active">—</b></div>
                    <div class="aprem-stat"><span>Продано</span><b data-s="sold">—</b></div>
                    <div class="aprem-stat"><span>Выручка</span><b data-s="revenue">—</b></div>
                </div>
            </section>

            <div class="aprem-grid">
                <section class="aprem-card">
                    <div class="aprem-head"><h5>Тарифы и цены</h5><button type="button" class="aprem-btn is-ghost is-sm" data-a="add">+ Тариф</button></div>
                    <div class="aprem-plan-head"><span>Название</span><span>Дней</span><span>Цена, larps</span><span></span></div>
                    <div class="aprem-plans" data-r="plans"></div>
                    <div class="aprem-row-end">
                        <span class="aprem-hint" data-r="dirty"></span>
                        <button type="button" class="aprem-btn" data-a="savePlans">Сохранить тарифы</button>
                    </div>
                </section>

                <section class="aprem-card">
                    <div class="aprem-head"><h5>Выдать Premium</h5></div>
                    <input class="aprem-input" data-a="login" placeholder="@username" autocomplete="off" spellcheck="false">
                    <div class="aprem-chips" data-r="days">
                        ${[7, 30, 90, 365].map((d) => `<button type="button" data-d="${d}">${d === 365 ? '1 год' : d + ' дн.'}</button>`).join('')}
                        <button type="button" data-d="forever">Навсегда</button>
                    </div>
                    <div class="aprem-custom">
                        <span>Или своё число дней</span>
                        <input class="aprem-input is-num" type="number" min="1" max="36500" data-a="customDays" placeholder="30">
                    </div>
                    <button type="button" class="aprem-btn is-accent is-wide" data-a="grant">${STAR}<span>Выдать Premium</span></button>
                    <p class="aprem-hint">Дни добавляются к оставшемуся сроку. Оплата не списывается.</p>
                </section>
            </div>

            <section class="aprem-card">
                <div class="aprem-head">
                    <h5>Участники</h5>
                    <input class="aprem-input is-search" type="search" data-a="q" placeholder="Поиск…">
                </div>
                <div class="aprem-members" data-r="members"><div class="aprem-empty">Загрузка…</div></div>
            </section>

            <section class="aprem-card">
                <div class="aprem-head"><h5>Журнал</h5></div>
                <div class="aprem-log" data-r="log"></div>
            </section>
        </div>`;
        bind(pane);
        return pane;
    }

    // ---------------------------------------------------------------------
    // Render
    // ---------------------------------------------------------------------
    function panes() { return Array.from(document.querySelectorAll('[id="adminPanePremium"]')); }

    function render() {
        const d = state.data;
        if (!d) return;
        panes().forEach((root) => {
            const q = (sel) => root.querySelector(sel);
            q('[data-a="enabled"]').checked = !!d.settings.enabled;
            q('[data-s="active"]').textContent = fmt(d.stats.active);
            q('[data-s="sold"]').textContent = fmt(d.stats.sold);
            q('[data-s="revenue"]').textContent = fmt(d.stats.revenue);
            renderPlans(root);
            renderDays(root);
            renderMembers(root);
            q('[data-r="log"]').innerHTML = d.log.length ? d.log.slice(0, 40).map(logRow).join('') : '<div class="aprem-empty">Пока пусто</div>';
        });
    }

    function renderPlans(root) {
        const box = root.querySelector('[data-r="plans"]');
        if (box.contains(document.activeElement)) return;
        box.innerHTML = state.plans.map((p, i) => `
            <div class="aprem-plan${p.enabled === false ? ' is-off' : ''}" data-i="${i}">
                <input class="aprem-input" data-f="title" value="${esc(p.title)}" maxlength="32">
                <input class="aprem-input is-num" type="number" min="1" max="3650" data-f="days" value="${esc(p.days)}">
                <input class="aprem-input is-num" type="number" min="0" data-f="price" value="${esc(p.price)}">
                <div class="aprem-plan-tools">
                    <label class="aprem-switch is-sm" title="Показывать тариф"><input type="checkbox" data-f="enabled"${p.enabled === false ? '' : ' checked'}><i></i></label>
                    <button type="button" class="aprem-icon" data-a="del" title="Удалить">×</button>
                </div>
            </div>`).join('');
        root.querySelector('[data-r="dirty"]').textContent = state.dirty ? 'Есть несохранённые изменения' : '';
    }

    function renderDays(root) {
        root.querySelectorAll('[data-r="days"] button').forEach((b) => {
            b.classList.toggle('is-on', String(state.days) === b.dataset.d);
        });
    }

    function memberRow(m) {
        const initial = esc(String(m.name || m.login || '?').trim().charAt(0).toUpperCase());
        const ava = m.avatarImg ? `<img src="${esc(m.avatarImg)}" alt="">` : initial;
        const color = /^#[0-9a-f]{3,6}$/i.test(m.handleColor || '') ? m.handleColor : '#55a4df';
        const status = m.forever ? '<span class="aprem-tag is-forever">Навсегда</span>'
            : m.active ? `<span class="aprem-tag is-on">до ${esc(date(m.until))}</span>`
                : `<span class="aprem-tag">истёк ${esc(date(m.until))}</span>`;
        return `<div class="aprem-member${m.active ? '' : ' is-off'}" data-login="${esc(m.login)}">
            <div class="aprem-ava">${ava}</div>
            <div class="aprem-who"><b>${esc(m.name)}<span class="aprem-star" style="color:${esc(color)}">${m.active ? STAR : ''}</span></b><small>@${esc(m.login)}</small></div>
            ${status}
            <div class="aprem-member-tools">
                <button type="button" class="aprem-btn is-ghost is-sm" data-a="plus30">+30 дн.</button>
                ${m.active ? '<button type="button" class="aprem-btn is-danger is-sm" data-a="revoke">Снять</button>' : ''}
            </div>
        </div>`;
    }

    function renderMembers(root) {
        const q = state.q.trim().toLowerCase().replace(/^@/, '');
        const list = state.data.members.filter((m) => !q || String(m.login).toLowerCase().includes(q) || String(m.name).toLowerCase().includes(q));
        root.querySelector('[data-r="members"]').innerHTML = list.length ? list.map(memberRow).join('')
            : `<div class="aprem-empty">${q ? 'Никого не нашли' : 'Пока ни у кого нет Premium'}</div>`;
    }

    function logRow(e) {
        const plan = e.title || ((state.data.settings.plans.find((p) => p.id === e.plan) || {}).title) || e.plan;
        const what = e.kind === 'buy' ? `купил «${esc(plan)}» за ${fmt(e.price)} larps`
            : e.kind === 'grant' ? `получил от @${esc(e.by)} ${e.forever ? 'бессрочный Premium' : esc(e.days) + ' дн.'}`
                : e.kind === 'revoke' ? `лишён Premium (@${esc(e.by)})` : esc(e.kind);
        const t = Date.parse(e.at);
        return `<div class="aprem-log-row"><span class="aprem-dot is-${esc(e.kind)}"></span><span><b>@${esc(e.login)}</b> ${what}</span><time>${t ? new Date(t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}</time></div>`;
    }

    // ---------------------------------------------------------------------
    // Actions
    // ---------------------------------------------------------------------
    async function load() {
        try {
            const d = await api('');
            state.data = d;
            if (!state.dirty) state.plans = d.settings.plans.map((p) => ({ ...p }));
            render();
        } catch (e) {
            panes().forEach((root) => {
                root.querySelector('[data-r="members"]').innerHTML = `<div class="aprem-empty">${esc(e.message)}</div>`;
            });
        }
    }

    function apply(d) {
        state.data = d;
        render();
    }

    async function run(btn, fn) {
        if (btn) btn.disabled = true;
        try { await fn(); } catch (e) { notify(e.message, true); } finally { if (btn) btn.disabled = false; }
    }

    function bind(root) {
        root.addEventListener('input', (e) => {
            const t = e.target;
            if (t.dataset.a === 'q') { state.q = t.value; renderMembers(root); return; }
            if (t.dataset.a === 'customDays') { state.days = t.value ? Number(t.value) : 30; renderDays(root); return; }
            const row = t.closest('.aprem-plan');
            if (row && t.dataset.f) {
                const p = state.plans[Number(row.dataset.i)];
                if (t.dataset.f === 'enabled') { p.enabled = t.checked; row.classList.toggle('is-off', !t.checked); }
                else p[t.dataset.f] = t.dataset.f === 'title' ? t.value : Number(t.value);
                state.dirty = true;
                root.querySelector('[data-r="dirty"]').textContent = 'Есть несохранённые изменения';
            }
        });
        root.addEventListener('change', (e) => {
            if (e.target.dataset.a === 'enabled') {
                const on = e.target.checked;
                run(null, async () => {
                    apply(await api('/settings', { enabled: on }));
                    notify(on ? 'Продажа Premium открыта' : 'Продажа Premium закрыта');
                });
            }
        });
        root.addEventListener('click', (e) => {
            const b = e.target.closest('button');
            if (!b) return;
            if (b.dataset.d) {
                state.days = b.dataset.d === 'forever' ? 'forever' : Number(b.dataset.d);
                const custom = root.querySelector('[data-a="customDays"]');
                if (custom) custom.value = '';
                renderDays(root);
                return;
            }
            const a = b.dataset.a;
            if (a === 'add') {
                state.plans.push({ id: '', title: 'Новый тариф', days: 30, price: 300, enabled: true });
                state.dirty = true;
                renderPlans(root);
            } else if (a === 'del') {
                state.plans.splice(Number(b.closest('.aprem-plan').dataset.i), 1);
                state.dirty = true;
                renderPlans(root);
            } else if (a === 'savePlans') {
                run(b, async () => {
                    const d = await api('/settings', { plans: state.plans });
                    state.dirty = false;
                    state.plans = d.settings.plans.map((p) => ({ ...p }));
                    apply(d);
                    notify('Тарифы сохранены');
                });
            } else if (a === 'grant') {
                const login = root.querySelector('[data-a="login"]').value.trim().replace(/^@/, '');
                if (!login) { notify('Укажите юзернейм', true); return; }
                const body = state.days === 'forever' ? { login, forever: true } : { login, days: Number(state.days) };
                run(b, async () => {
                    apply(await api('/grant', body));
                    root.querySelector('[data-a="login"]').value = '';
                    notify(`@${login} получил XNight Premium`);
                });
            } else if (a === 'revoke' || a === 'plus30') {
                const login = b.closest('[data-login]').dataset.login;
                if (a === 'revoke' && !confirm(`Снять XNight Premium у @${login}?`)) return;
                run(b, async () => {
                    apply(await api(a === 'revoke' ? '/revoke' : '/grant', a === 'revoke' ? { login } : { login, days: 30 }));
                    notify(a === 'revoke' ? `Premium снят у @${login}` : `@${login}: +30 дней Premium`);
                });
            }
        });
    }

    // ---------------------------------------------------------------------
    // Mounting (a tab after «Магазин»/«Подарки» in every copy of the panel)
    // ---------------------------------------------------------------------
    const ICON = '<svg width="16" height="16" viewBox="0 0 100 100"><path fill="currentColor" d="M55.6 9.8L62.3 19.6Q66.0 25.0 72.4 26.2L88.2 29.2Q98.0 31.0 91.4 38.5L79.8 51.6Q75.5 56.5 76.7 62.9L79.6 78.2Q81.5 88.0 72.3 84.1L56.0 77.1Q50.0 74.5 44.0 77.1L28.2 84.0Q19.0 88.0 21.1 78.2L24.3 63.4Q25.0 60.0 28.2 58.5L52.9 46.8Q54.5 46.0 52.8 46.1L21.5 48.2Q17.5 48.5 14.8 45.5L8.6 38.5Q2.0 31.0 11.8 29.2L27.6 26.2Q34.0 25.0 37.7 19.6L44.4 9.8Q50.0 1.5 55.6 9.8Z"/></svg>';

    function inject() {
        document.querySelectorAll('[id="adminTabGiftsBtn"]').forEach((giftsBtn) => {
            const bar = giftsBtn.parentElement;
            if (!bar || bar.querySelector('[id="adminTabPremiumBtn"]')) return;
            const btn = giftsBtn.cloneNode(false);
            btn.id = 'adminTabPremiumBtn';
            btn.classList.remove('active');
            btn.removeAttribute('onclick');
            btn.style.color = 'var(--text-muted)';
            btn.style.borderBottomColor = 'transparent';
            btn.innerHTML = '<span style="display:inline-flex;align-items:center;gap:6px;vertical-align:middle">' + ICON + 'Premium</span>';
            btn.addEventListener('click', () => window.switchAdminTab('premium'));
            const after = bar.querySelector('[id="adminTabShopBtn"]') || giftsBtn;
            after.insertAdjacentElement('afterend', btn);
        });
        document.querySelectorAll('[id="adminPaneGifts"]').forEach((giftsPane) => {
            const parent = giftsPane.parentElement;
            if (!parent || parent.querySelector(':scope > [id="adminPanePremium"]')) return;
            giftsPane.insertAdjacentElement('afterend', makePane());
            if (state.data) render();
        });
    }

    function show(active) {
        document.querySelectorAll('[id="adminTabPremiumBtn"]').forEach((b) => {
            b.style.borderBottomColor = active ? 'var(--text-main)' : 'transparent';
            b.style.color = active ? 'var(--text-main)' : 'var(--text-muted)';
            b.classList.toggle('active', active);
        });
        panes().forEach((p) => { p.style.display = active ? 'block' : 'none'; });
        if (active) load();
    }

    function hook() {
        const original = window.switchAdminTab;
        if (typeof original !== 'function') return false;
        if (original.__xnightPremium) return true;
        const wrapped = function (tab) {
            inject();
            const result = original.apply(this, arguments);
            show(tab === 'premium');
            return result;
        };
        wrapped.__xnightPremium = true;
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
