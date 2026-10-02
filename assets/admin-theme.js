/**
 * xnight admin — one look for the whole panel.
 *
 * Styles live in admin-theme.css; this module adds what CSS cannot:
 *   - an `is-active` class on the current tab (the core only sets colours)
 *     and icons on the tabs that had none;
 *   - the header title;
 *   - new renderers for users (stats, filters, cards with the same actions),
 *     reports and the audit log.
 * The «Номера +888» tab content is left as it is (assets/admin-numbers.*).
 */
(() => {
    'use strict';

    const esc = (v) => (typeof window.escapeHtml === 'function'
        ? window.escapeHtml(String(v == null ? '' : v))
        : String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const fmt = (n) => new Intl.NumberFormat('ru-RU').format(Math.floor(Number(n) || 0));
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    const svg = (d, w) => `<svg viewBox="0 0 24 24" width="${w || 16}" height="${w || 16}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

    const ICONS = {
        users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
        publics: '<path d="M3 11l18-8-8 18-2-8-8-2z"/>',
        badges: '<circle cx="12" cy="8" r="6"/><path d="M15.5 13.5 17 22l-5-3-5 3 1.5-8.5"/>',
        reports: '<path d="M4 22V4a1 1 0 0 1 1-1h11l-1.5 4L16 11H5"/>',
        feed: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
        audit: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
        ws: '<path d="M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="20" r="1"/>',
    };
    const LABELS = { reports: 'Жалобы', publics: 'Паблики', ws: 'WebSocket' };
    const SHIELD = svg('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>', 20);

    // ---------------------------------------------------------------------
    // Tabs and header
    // ---------------------------------------------------------------------
    function decorate() {
        document.querySelectorAll('[id="adminTabUsersBtn"]').forEach((usersBtn) => {
            const bar = usersBtn.parentElement;
            if (bar) bar.classList.add('adm-tabs');
        });
        Object.keys(ICONS).forEach((tab) => {
            document.querySelectorAll(`[id="adminTab${cap(tab)}Btn"]`).forEach((btn) => {
                if (btn.dataset.admDecorated) return;
                btn.dataset.admDecorated = '1';
                const label = LABELS[tab] || btn.textContent.trim();
                if (!btn.querySelector('svg')) btn.innerHTML = svg(ICONS[tab]) + '<span>' + esc(label) + '</span>';
                else if (LABELS[tab]) btn.lastChild.textContent = LABELS[tab];
            });
        });
        const page = document.getElementById('adminTabContent');
        const brand = page && page.querySelector('.twitter-brand-name');
        if (brand && !brand.dataset.admDecorated) {
            brand.dataset.admDecorated = '1';
            brand.classList.add('adm-title');
            brand.removeAttribute('style');
            brand.innerHTML = '<span class="adm-title-ico">' + SHIELD + '</span><span>Панель управления<small>XNight</small></span>';
            const logo = brand.previousElementSibling;
            if (logo && logo.tagName === 'IMG') logo.style.display = 'none';
        }
        document.querySelectorAll('#adminPaneFeed, #adminPaneWs, #adminPaneAudit, #adminPaneReports, #adminPaneUsers').forEach((p) => p.classList.add('adm-pane'));
    }

    function markActive(tab) {
        document.querySelectorAll('.adm-tabs').forEach((bar) => {
            bar.querySelectorAll('button[id^="adminTab"]').forEach((b) => {
                const on = b.id === `adminTab${cap(String(tab || ''))}Btn`;
                b.classList.toggle('is-active', on);
                if (on && bar.scrollWidth > bar.clientWidth) {
                    const left = b.offsetLeft - (bar.clientWidth - b.offsetWidth) / 2;
                    bar.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
                }
            });
        });
    }

    // ---------------------------------------------------------------------
    // Users
    // ---------------------------------------------------------------------
    const view = { filter: 'all' };
    const OWNER = 'xnight';

    function userList() {
        let base = [];
        try {
            // adminUsersListCache is a top-level `let` in app.html, visible here by name.
            // eslint-disable-next-line no-undef
            base = (typeof adminUsersListCache !== 'undefined' && adminUsersListCache && adminUsersListCache.length) ? adminUsersListCache : window.getUsers();
        } catch (_) {
            base = typeof window.getUsers === 'function' ? window.getUsers() : [];
        }
        return Array.isArray(base) ? base : [];
    }

    const isPremium = (u) => !!(window.XNightPremium && window.XNightPremium.isActive(u));
    const isOnline = (u) => { try { return typeof window.isUserOnline === 'function' && window.isUserOnline(u); } catch (_) { return false; } };

    function ensureUsersChrome() {
        const pane = document.getElementById('adminPaneUsers');
        const list = document.getElementById('adminUserList');
        if (!pane || !list || pane.querySelector('.adm-users-head')) return;
        const head = document.createElement('div');
        head.className = 'adm-users-head';
        head.innerHTML = `
            <div class="adm-stats" data-r="stats"></div>
            <div class="adm-filter" data-r="filter">
                <button type="button" data-f="all">Все</button>
                <button type="button" data-f="admins">Персонал</button>
                <button type="button" data-f="premium">Premium</button>
                <button type="button" data-f="online">В сети</button>
                <button type="button" data-f="banned">Бан</button>
            </div>`;
        head.addEventListener('click', (e) => {
            const b = e.target.closest('[data-f]');
            if (!b) return;
            view.filter = b.dataset.f;
            window.renderAdminUsers();
        });
        list.parentElement.insertBefore(head, list);
        const search = document.getElementById('adminUserSearch');
        if (search) search.classList.add('adm-search');
    }

    // Staff roles (lib/roles.js). The picker offers only what the viewer may
    // grant (GET /api/admin/me → assignable, loaded by admin-roles.js).
    const ROLES = { owner: 'Владелец', lead: 'Руководитель', admin: 'Админ', moderator: 'Модератор' };
    const roleOf = (u) => (u && ROLES[u.role] ? u.role : (u && u.isAdmin ? 'lead' : ''));

    function roleControl(u, safe) {
        const staff = window.xnStaff;
        const role = roleOf(u);
        const mine = staff && String(u.login || '').toLowerCase() === String((window.getActiveSession && window.getActiveSession() || {}).login || '').toLowerCase();
        const can = staff && !mine && role !== 'owner' && (!role || staff.assignable.includes(role)) && staff.assignable.length;
        if (!can) return role ? `<span class="adm-act is-locked">` + svg('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>', 14) + ROLES[role] + '</span>' : '';
        const opts = ['<option value="">Без роли</option>']
            .concat(staff.assignable.map((r) => `<option value="${r}"${r === role ? ' selected' : ''}>${ROLES[r]}</option>`));
        return `<label class="adm-act adm-role-pick${role ? '' : ' is-accent'}" title="Роль">${svg('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>', 14)}<select onchange="admSetRole('${safe}', this)" data-was="${role}">${opts.join('')}</select></label>`;
    }

    window.admSetRole = async function (login, sel) {
        const role = sel.value;
        const was = sel.dataset.was || '';
        const text = role ? `Назначить @${login} роль «${ROLES[role]}»?` : `Снять роль с @${login}?`;
        if (!confirm(text)) { sel.value = was; return; }
        sel.disabled = true;
        try {
            const res = await fetch('/api/admin/set_role', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login, role }) });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(d.error || 'Ошибка ' + res.status);
            if (typeof window.showCustomMessage === 'function') window.showCustomMessage(role ? `@${login}: ${ROLES[role]}` : `@${login}: роль снята`);
            if (typeof window.fetchAdminUsers === 'function') await window.fetchAdminUsers();
            else window.renderAdminUsers();
        } catch (e) {
            sel.value = was;
            sel.disabled = false;
            if (typeof window.showCustomMessage === 'function') window.showCustomMessage(e.message, true);
        }
    };

    function userCard(u) {
        const login = String(u.login || '');
        const safe = esc(login).replace(/'/g, '&#39;');
        const owner = login.toLowerCase() === OWNER;
        const chips = [
            roleOf(u) ? `<span class="adm-chip is-role-${roleOf(u)}">${ROLES[roleOf(u)]}</span>` : '',
            isPremium(u) ? '<span class="adm-chip is-premium">Premium</span>' : '',
            u.isBanned ? '<span class="adm-chip is-banned">Бан</span>' : '',
            isOnline(u) ? '<span class="adm-chip is-online">в сети</span>' : '',
        ].join('');
        const avatar = typeof window.getUserAvatarHtml === 'function' ? window.getUserAvatarHtml(u, 44) : '';
        const name = typeof window.getUserDisplayNameHtml === 'function' ? window.getUserDisplayNameHtml(login, u.name, u) : esc(u.name || login);
        const badge = typeof window.getVerifiedBadgeHtml === 'function' ? window.getVerifiedBadgeHtml(login, u) : '';
        const act = (a) => `adminUserAction('${safe}', '${a}')`;
        return `<div class="adm-user${u.isBanned ? ' is-banned' : ''}">
            <div class="adm-user-main">
                <div class="adm-user-ava">${avatar}</div>
                <div class="adm-user-who">
                    <div class="adm-user-name">${name}${badge}${chips}</div>
                    <div class="adm-user-sub"><span>@${esc(login)}</span>${u.email ? `<span>${esc(u.email)}</span>` : ''}<span class="adm-points">${fmt(u.points)} nights</span>${u.lastLogin ? `<span class="adm-last-login" title="${esc(u.lastLogin.ip || '')}">вход ${esc(loginWhen(u.lastLogin.at))} · ${esc(loginMethod(u.lastLogin.method))}</span>` : ''}</div>
                </div>
            </div>
            <div class="adm-user-actions">
                <button type="button" class="adm-act" onclick="adminAddPointsPrompt('${safe}')">${svg('<path d="M12 5v14M5 12h14"/>', 14)}Nights</button>
                <button type="button" class="adm-act" onclick="openGrantBadgesModal('${safe}')">${svg('<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>', 14)}Значки</button>
                <button type="button" class="adm-act" onclick="admOpenLogins('${safe}')">${svg('<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/>', 14)}Входы</button>
                <button type="button" class="adm-act" onclick="admOpenPremium('${safe}')">${svg('<path d="M12 3l2.4 5.6L20 9.3l-4.3 3.9 1.2 5.8L12 16l-4.9 3 1.2-5.8L4 9.3l5.6-.7z"/>', 14)}Premium</button>
                ${roleControl(u, safe)}
                ${owner ? '<span class="adm-act is-locked">Защищён</span>'
                    : `<button type="button" class="adm-act ${u.isBanned ? 'is-good' : 'is-warn'}" onclick="${act('toggle_ban')}">${svg('<circle cx="12" cy="12" r="9"/><path d="M5.7 5.7l12.6 12.6"/>', 14)}${u.isBanned ? 'Разбанить' : 'Забанить'}</button>
                       <button type="button" class="adm-act is-danger" onclick="${act('delete_user')}" title="Удалить аккаунт">${svg('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>', 14)}</button>`}
            </div>
        </div>`;
    }

    // Sign-in history ------------------------------------------------------
    const METHODS = {
        password: 'пароль', register: 'регистрация', 'password+totp': 'пароль + код',
        'password+questions': 'пароль + вопросы', magic_link: 'ссылка', qr: 'QR-код',
    };
    function loginMethod(m) { return METHODS[m] || m || 'пароль'; }
    function loginWhen(ts) {
        if (!ts) return '—';
        const d = new Date(ts);
        return d.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    }
    const device = (ua) => (typeof window.describeUserAgent === 'function' ? window.describeUserAgent(ua) : String(ua || '—'));

    window.admOpenLogins = async function (login) {
        let box = document.getElementById('admLoginsModal');
        if (!box) {
            box = document.createElement('div');
            box.id = 'admLoginsModal';
            box.className = 'modal-overlay';
            box.style.cssText = 'display:none;z-index:1000000;align-items:center;justify-content:center;';
            box.innerHTML = '<div class="modal-card" style="max-width:560px;width:94%;max-height:85vh;display:flex;flex-direction:column;padding:20px;">'
                + '<button class="modal-close" type="button" data-l="close">&times;</button>'
                + '<h2 style="font-size:19px;font-weight:800;margin:0 0 12px;color:var(--text-main)" data-l="title"></h2>'
                + '<div style="overflow-y:auto" data-l="body"></div></div>';
            document.body.appendChild(box);
            const close = () => { box.classList.remove('show'); setTimeout(() => { box.style.display = 'none'; }, 200); };
            box.querySelector('[data-l="close"]').onclick = close;
            box.addEventListener('click', (e) => { if (e.target === box) close(); });
        }
        const body = box.querySelector('[data-l="body"]');
        box.querySelector('[data-l="title"]').textContent = 'Входы @' + login;
        body.innerHTML = '<div class="adm-empty">Загрузка…</div>';
        box.style.display = 'flex';
        requestAnimationFrame(() => box.classList.add('show'));
        try {
            const res = await fetch('/api/admin/user_logins?login=' + encodeURIComponent(login));
            const d = await res.json();
            if (!res.ok) throw new Error(d.error || 'Ошибка');
            const row = (a, b, c) => `<div class="adm-login-row"><div><b>${a}</b><small>${b}</small></div><span>${c}</span></div>`;
            const hist = (d.history || []).map((h) => row(esc(device(h.userAgent)), esc(loginMethod(h.method)) + ' · ' + esc(h.ip || 'IP скрыт'), esc(loginWhen(h.at))));
            const sess = (d.sessions || []).map((x) => row(esc(device(x.userAgent)), esc(x.ip || 'IP скрыт') + ' · вход ' + esc(loginWhen(x.createdAt)), 'активна ' + esc(loginWhen(x.lastSeenAt))));
            body.innerHTML = '<div class="adm-login-h">Активные сессии · ' + sess.length + '</div>'
                + (sess.join('') || '<div class="adm-empty">Нет активных сессий</div>')
                + '<div class="adm-login-h">История входов · ' + hist.length + '</div>'
                + (hist.join('') || '<div class="adm-empty">Входов пока не было (история ведётся с этого обновления)</div>');
        } catch (e) {
            body.innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>';
        }
    };

    // «Premium» on a user card: open the Premium tab with the login filled in.
    window.admOpenPremium = function (login) {
        window.switchAdminTab('premium');
        setTimeout(() => {
            document.querySelectorAll('#adminPanePremium [data-a="login"]').forEach((i) => { i.value = login; });
            const pane = Array.from(document.querySelectorAll('#adminPanePremium')).find((p) => p.offsetParent);
            const field = pane && pane.querySelector('[data-a="login"]');
            if (field) { field.scrollIntoView({ behavior: 'smooth', block: 'center' }); field.focus(); }
        }, 120);
    };

    function renderUsers() {
        const container = document.getElementById('adminUserList');
        if (!container) return;
        ensureUsersChrome();
        const all = userList();
        const q = (document.getElementById('adminUserSearch')?.value || '').toLowerCase().trim().replace(/^@/, '');
        const tests = {
            all: () => true,
            admins: (u) => !!roleOf(u),
            premium: isPremium,
            online: isOnline,
            banned: (u) => u.isBanned,
        };
        const list = all.filter((u) => u && tests[view.filter](u)).filter((u) => !q
            || String(u.name || '').toLowerCase().includes(q)
            || String(u.login || '').toLowerCase().includes(q)
            || String(u.email || '').toLowerCase().includes(q)
            || String(u.id || '') === q);

        const stats = document.querySelector('#adminPaneUsers [data-r="stats"]');
        if (stats) {
            const n = (fn) => all.filter((u) => u && fn(u)).length;
            stats.innerHTML = [
                ['Всего', all.length],
                ['В сети', n(isOnline)],
                ['Персонал', n((u) => !!roleOf(u))],
                ['Premium', n(isPremium)],
                ['Бан', n((u) => u.isBanned)],
            ].map(([k, v]) => `<div class="adm-stat"><span>${k}</span><b>${fmt(v)}</b></div>`).join('');
        }
        document.querySelectorAll('#adminPaneUsers [data-f]').forEach((b) => b.classList.toggle('is-on', b.dataset.f === view.filter));

        container.classList.add('adm-user-list');
        container.innerHTML = list.length ? list.map(userCard).join('')
            : '<div class="adm-empty">Пользователи не найдены</div>';
    }

    // ---------------------------------------------------------------------
    // Reports and audit log
    // ---------------------------------------------------------------------
    function when(ts) {
        const t = Date.parse(ts);
        return t ? new Date(t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : esc(ts || '');
    }

    function renderReports(reports) {
        const container = document.getElementById('adminReportList');
        if (!container) return;
        container.classList.add('adm-report-list');
        if (!reports || !reports.length) {
            container.innerHTML = '<div class="adm-empty">' + svg('<path d="M20 6 9 17l-5-5"/>', 28) + '<b>Очередь жалоб пуста</b><span>Новые жалобы появятся здесь</span></div>';
            return;
        }
        container.innerHTML = reports.map((r) => {
            const pending = r.status === 'pending';
            return `<div class="adm-report${pending ? ' is-pending' : ''}">
                <div class="adm-report-ico">${svg(ICONS.reports, 18)}</div>
                <div class="adm-report-copy">
                    <b>Жалоба на ${esc(String(r.targetType || '').toUpperCase())} #${esc(r.targetId)}</b>
                    <span>от @${esc(r.reporter)} · ${esc(r.reason)} · ${when(r.timestamp)}</span>
                </div>
                <span class="adm-chip ${pending ? 'is-warn' : 'is-good'}">${pending ? 'Ждёт' : 'Решено'}</span>
                ${pending ? `<div class="adm-report-actions">
                    <button type="button" class="adm-act" onclick="adminReportAction(${Number(r.id)}, 'dismiss')">Отклонить</button>
                    <button type="button" class="adm-act is-danger-fill" onclick="adminReportAction(${Number(r.id)}, 'delete_content')">Удалить контент</button>
                </div>` : ''}
            </div>`;
        }).join('');
    }

    function actionTone(a) {
        a = String(a || '');
        if (/ban|delete|revoke|remove|freeze/.test(a)) return 'is-bad';
        if (/grant|buy|give|add|create|points/.test(a)) return 'is-good';
        return '';
    }

    function renderAudit(logs) {
        const container = document.getElementById('adminAuditLogList');
        if (!container) return;
        container.classList.add('adm-audit');
        if (!logs || !logs.length) {
            container.innerHTML = '<div class="adm-empty">Журнал аудита пуст</div>';
            return;
        }
        container.innerHTML = logs.slice().reverse().slice(0, 500).map((l) => `
            <div class="adm-audit-row">
                <time>${when(l.timestamp)}</time>
                <span class="adm-audit-who">@${esc(l.admin)}</span>
                <span class="adm-audit-act ${actionTone(l.action)}">${esc(l.action)}</span>
                <span class="adm-audit-target">${esc(l.target)}</span>
                ${l.details ? `<span class="adm-audit-details" title="${esc(l.details)}">${esc(l.details)}</span>` : ''}
            </div>`).join('');
    }

    // ---------------------------------------------------------------------
    // Hooks
    // ---------------------------------------------------------------------
    // Swap in the new renderers as early as possible and redraw anything the
    // old ones already painted, so the legacy panel never shows.
    function installRenderers() {
        if (typeof window.renderAdminUsers !== 'function') return false;
        if (window.renderAdminUsers !== renderUsers) {
            window.renderAdminUsers = renderUsers;
            window.renderAdminReports = renderReports;
            window.renderAdminAuditLogs = renderAudit;
        }
        decorate();
        const list = document.getElementById('adminUserList');
        if (list && !list.classList.contains('adm-user-list')) {
            try { renderUsers(); } catch (_) { /* data not loaded yet; next render uses the new view */ }
        }
        return true;
    }

    function hook() {
        installRenderers();
        const original = window.switchAdminTab;
        if (typeof original !== 'function' || typeof window.renderAdminUsers !== 'function') return false;
        if (!original.__xnightTheme) {
            const wrapped = function (tab) {
                decorate();
                const result = original.apply(this, arguments);
                decorate();
                markActive(tab);
                return result;
            };
            wrapped.__xnightTheme = true;
            Object.keys(original).forEach((k) => { wrapped[k] = original[k]; });
            window.switchAdminTab = wrapped;
        }
        window.renderAdminUsers = renderUsers;
        window.renderAdminReports = renderReports;
        window.renderAdminAuditLogs = renderAudit;
        decorate();
        markActive('users');
        return true;
    }

    // The other admin tabs wrap switchAdminTab too; wrap last so the active
    // mark is set after all of them.
    const start = () => {
        installRenderers();
        let tries = 0;
        const t = setInterval(() => { if ((tries > 4 && hook()) || ++tries > 80) clearInterval(t); }, 250);
    };
    installRenderers();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
