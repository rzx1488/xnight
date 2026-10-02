/**
 * Admin → «Роли» and the restricted panel for moderators/admins.
 *
 * Roles (lib/roles.js): owner > lead > admin > moderator. Leads and owners
 * get the full panel; admins and moderators only see «Поддержка», «Жалобы»
 * and (admins) «Роли». Server: GET /api/admin/me, /staff_users,
 * POST /api/admin/set_role.
 */
(function () {
    'use strict';

    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ROLE_NAMES = { owner: 'Владелец', lead: 'Руководитель', admin: 'Админ', moderator: 'Модератор' };
    const LIMITED_TABS = ['reports', 'support', 'roles'];
    const ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6z"/><path d="M9 12l2 2 4-4"/></svg>';
    let staff = null; // GET /api/admin/me

    const toast = (msg, err) => { if (typeof window.showCustomMessage === 'function') window.showCustomMessage(msg, err); };

    async function api(path, body) {
        const res = await fetch('/api/admin' + path, {
            method: body ? 'POST' : 'GET',
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined,
        });
        let d = {};
        try { d = await res.json(); } catch (_) { /* empty */ }
        if (!res.ok) throw new Error(d.error || 'Ошибка ' + res.status);
        return d;
    }

    const limited = () => staff && staff.rank < 3;
    const canRoles = () => staff && staff.assignable && staff.assignable.length > 0;

    function inject() {
        document.querySelectorAll('[id="adminTabUsersBtn"]').forEach((usersBtn) => {
            const bar = usersBtn.parentElement;
            if (!bar) return;
            if (canRoles() && !bar.querySelector('[id="adminTabRolesBtn"]')) {
                const btn = usersBtn.cloneNode(false);
                btn.id = 'adminTabRolesBtn';
                btn.classList.remove('active', 'is-active');
                btn.removeAttribute('onclick');
                btn.removeAttribute('data-adm-decorated');
                btn.innerHTML = `<span style="display:inline-flex;align-items:center;gap:6px">${ICON}Роли</span>`;
                btn.addEventListener('click', () => window.switchAdminTab('roles'));
                bar.appendChild(btn);
            }
            if (limited()) {
                bar.querySelectorAll('[id^="adminTab"][id$="Btn"]').forEach((b) => {
                    const tab = b.id.slice(8, -3).toLowerCase();
                    if (!LIMITED_TABS.includes(tab)) b.classList.add('xn-tab-hidden');
                });
            }
        });
        const usersPane = document.getElementById('adminPaneUsers');
        if (usersPane && canRoles() && !document.getElementById('adminPaneRoles')) {
            const pane = document.createElement('div');
            pane.id = 'adminPaneRoles';
            pane.className = 'adm-pane';
            pane.style.display = 'none';
            pane.innerHTML = '<div class="xn-roles" data-r="root"><div class="adm-empty">Загрузка…</div></div>';
            usersPane.insertAdjacentElement('afterend', pane);
        }
    }

    function roleOptions(selected) {
        return ['<option value="">Без роли</option>']
            .concat(staff.assignable.map((r) => `<option value="${r}"${r === selected ? ' selected' : ''}>${ROLE_NAMES[r]}</option>`))
            .join('');
    }

    async function render() {
        const root = document.querySelector('#adminPaneRoles [data-r="root"]');
        if (!root) return;
        let users = [];
        try { users = (await api('/staff_users')).users || []; } catch (e) { root.innerHTML = `<div class="adm-empty">${esc(e.message)}</div>`; return; }
        const rows = users.filter((u) => u.role).map((u) => {
            const editable = u.role !== 'owner' && staff.assignable.includes(u.role);
            return `
                <div class="xn-role-row">
                    <img src="${esc(u.avatarImg || '/assets/default-avatar.png')}" alt="" onerror="this.style.visibility='hidden'">
                    <div class="xn-role-who"><b>${esc(u.name || u.login)}</b><small>@${esc(u.login)}</small></div>
                    <span class="xn-role-chip is-${esc(u.role)}">${esc(ROLE_NAMES[u.role] || u.role)}</span>
                    ${editable ? `<button type="button" class="adm-act" data-r="revoke" data-login="${esc(u.login)}">Снять</button>` : ''}
                </div>`;
        }).join('');
        root.innerHTML = `
            <form class="xn-role-form" data-r="form">
                <input class="input" data-r="login" placeholder="Логин, например @user" autocomplete="off" required>
                <select class="input" data-r="role">${roleOptions(staff.assignable[staff.assignable.length - 1])}</select>
                <button type="submit" class="tweet-post-btn">Назначить</button>
            </form>
            <p class="xn-role-hint">Вы — ${esc(staff.roleName)}. Можно выдавать: ${staff.assignable.map((r) => ROLE_NAMES[r]).join(', ')}.</p>
            <div class="xn-role-list">${rows || '<div class="adm-empty">Сотрудников пока нет</div>'}</div>`;

        const form = root.querySelector('[data-r="form"]');
        form.onsubmit = async (e) => {
            e.preventDefault();
            const login = root.querySelector('[data-r="login"]').value.trim().replace(/^@/, '');
            const role = root.querySelector('[data-r="role"]').value;
            if (login) await setRole(login, role);
        };
        root.querySelectorAll('[data-r="revoke"]').forEach((b) => {
            b.onclick = () => setRole(b.dataset.login, '');
        });
    }

    async function setRole(login, role) {
        try {
            await api('/set_role', { login, role });
            toast(role ? `@${login}: ${ROLE_NAMES[role]}` : `@${login}: роль снята`);
            render();
        } catch (e) {
            toast(e.message, true);
        }
    }

    function show(tab) {
        document.querySelectorAll('[id="adminTabRolesBtn"]').forEach((b) => {
            const on = tab === 'roles';
            b.classList.toggle('is-active', on);
            b.style.borderBottomColor = on ? 'var(--text-main)' : 'transparent';
            b.style.color = on ? 'var(--text-main)' : 'var(--text-muted)';
        });
        const p = document.getElementById('adminPaneRoles');
        if (p) p.style.display = tab === 'roles' ? 'block' : 'none';
        if (tab === 'roles') render();
    }

    function hook() {
        const original = window.switchAdminTab;
        const dock = window.switchDockTab;
        if (typeof original !== 'function' || typeof dock !== 'function') return false;
        if (!original.__xnightRoles) {
            const wrapped = function (tab) {
                inject();
                if (limited() && !LIMITED_TABS.includes(tab)) tab = 'support';
                const result = original.call(this, tab);
                show(tab);
                return result;
            };
            wrapped.__xnightRoles = true;
            Object.keys(original).forEach((k) => { wrapped[k] = original[k]; });
            window.switchAdminTab = wrapped;
        }
        if (!dock.__xnightRoles) {
            const wrappedDock = function (tab) {
                const result = dock.apply(this, arguments);
                if (tab === 'admin' && limited()) window.switchAdminTab('support');
                return result;
            };
            wrappedDock.__xnightRoles = true;
            Object.keys(dock).forEach((k) => { wrappedDock[k] = dock[k]; });
            window.switchDockTab = wrappedDock;
        }
        inject();
        return true;
    }

    async function start() {
        let me = null;
        try { me = typeof window.getActiveSession === 'function' ? window.getActiveSession() : null; } catch (_) { /* ignore */ }
        if (!me || typeof window.isStaffUser !== 'function' || !window.isStaffUser(me)) return;
        try { staff = await api('/me'); } catch (_) { return; }
        window.xnStaff = staff;
        // User cards show a role picker once we know what this viewer may grant.
        try { if (staff.can && staff.can.full && typeof window.renderAdminUsers === 'function') window.renderAdminUsers(); } catch (_) { /* not mounted yet */ }
        if (!hook()) {
            let tries = 0;
            const t = setInterval(() => { if (hook() || ++tries > 60) clearInterval(t); }, 250);
        }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
