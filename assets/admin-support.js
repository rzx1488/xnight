/**
 * Admin → «Поддержка»: conversations users started with @support; admins
 * read them and answer as @support. Server: /api/admin/support/*.
 */
(function () {
    'use strict';

    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const when = (ts) => (ts ? new Date(ts).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
    const state = { threads: [], open: null, timer: null };
    const ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 14v-3a9 9 0 0 1 18 0v3"/><path d="M21 15a2 2 0 0 1-2 2h-1v-6h1a2 2 0 0 1 2 2zM3 15a2 2 0 0 0 2 2h1v-6H5a2 2 0 0 0-2 2z"/></svg>';

    async function api(path, body) {
        const res = await fetch('/api/admin/support' + path, {
            method: body ? 'POST' : 'GET',
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined,
        });
        let d = {};
        try { d = await res.json(); } catch (_) { /* empty */ }
        if (!res.ok) throw new Error(d.error || 'Ошибка ' + res.status);
        return d;
    }

    function makePane() {
        const pane = document.createElement('div');
        pane.id = 'adminPaneSupport';
        pane.className = 'adm-pane';
        pane.style.display = 'none';
        pane.innerHTML = `
            <div class="sup-wrap">
                <div class="sup-list" data-s="list"><div class="adm-empty">Загрузка…</div></div>
                <div class="sup-thread" data-s="thread"><div class="adm-empty">Выберите обращение слева</div></div>
            </div>`;
        return pane;
    }
    const pane = () => document.getElementById('adminPaneSupport');
    const q = (k) => pane() && pane().querySelector(`[data-s="${k}"]`);

    function inject() {
        document.querySelectorAll('[id="adminTabUsersBtn"]').forEach((usersBtn) => {
            const bar = usersBtn.parentElement;
            if (!bar || bar.querySelector('[id="adminTabSupportBtn"]')) return;
            const btn = usersBtn.cloneNode(false);
            btn.id = 'adminTabSupportBtn';
            btn.classList.remove('active', 'is-active');
            btn.removeAttribute('onclick');
            btn.removeAttribute('data-adm-decorated');
            btn.innerHTML = `<span style="display:inline-flex;align-items:center;gap:6px">${ICON}Поддержка<b class="sup-badge" data-s="badge" style="display:none"></b></span>`;
            btn.addEventListener('click', () => window.switchAdminTab('support'));
            usersBtn.insertAdjacentElement('afterend', btn);
        });
        const usersPane = document.getElementById('adminPaneUsers');
        if (usersPane && !document.getElementById('adminPaneSupport')) usersPane.insertAdjacentElement('afterend', makePane());
    }

    function setBadge(n) {
        document.querySelectorAll('#adminTabSupportBtn .sup-badge').forEach((b) => {
            b.textContent = n > 99 ? '99+' : String(n);
            b.style.display = n > 0 ? 'inline-flex' : 'none';
        });
    }

    async function loadThreads() {
        try {
            const d = await api('/threads');
            state.threads = d.threads || [];
        } catch (e) {
            const l = q('list'); if (l) l.innerHTML = `<div class="adm-empty">${esc(e.message)}</div>`;
            return;
        }
        setBadge(state.threads.reduce((s, t) => s + (t.unread || 0), 0));
        const list = q('list');
        if (!list) return;
        list.innerHTML = state.threads.length ? state.threads.map((t) => `
            <button type="button" class="sup-item${state.open === t.login ? ' is-open' : ''}${t.unread ? ' is-unread' : ''}${t.status === 'closed' ? ' is-closed' : ''}" data-login="${esc(t.login)}">
                <span class="sup-item-top"><b>${esc(t.name)}</b><small>${esc(when(t.lastAt))}</small></span>
                <span class="sup-item-sub">@${esc(t.login)}${t.status === 'closed' ? ' · <em class="sup-closed-tag">закрыт</em>' : ''}${t.unread ? ` · <em>${t.unread} новых</em>` : ''}</span>
                <span class="sup-item-text">${t.lastFromUser ? '' : 'Вы: '}${esc(t.lastText)}</span>
            </button>`).join('')
            : '<div class="adm-empty">Обращений пока нет</div>';
        list.querySelectorAll('.sup-item').forEach((b) => { b.onclick = () => openThread(b.dataset.login); });
    }

    async function openThread(login) {
        state.open = login;
        const box = q('thread');
        if (!box) return;
        box.innerHTML = '<div class="adm-empty">Загрузка…</div>';
        let d;
        try { d = await api('/thread?login=' + encodeURIComponent(login)); } catch (e) { box.innerHTML = `<div class="adm-empty">${esc(e.message)}</div>`; return; }
        const msgs = (d.messages || []).map((m) => {
            const mine = String(m.sender).toLowerCase() === 'support';
            const img = m.image ? `<img src="${esc(m.image)}" alt="" style="max-width:220px;border-radius:12px;display:block;margin-top:6px">` : '';
            return `<div class="sup-msg${mine ? ' is-mine' : ''}"><div class="sup-bubble">${esc(m.text)}${img}</div><small>${esc(when(m.timestamp))}</small></div>`;
        }).join('');
        const closed = d.status === 'closed';
        box.innerHTML = `
            <div class="sup-head"><b>${esc(d.user.name)}</b><small>@${esc(d.user.login)}${d.user.email ? ' · ' + esc(d.user.email) : ''}${closed ? ' · <span class="sup-closed-tag">закрыт</span>' : ''}</small>
                <span class="sup-head-actions">
                <button type="button" class="adm-act${closed ? ' is-good' : ' is-warn'}" data-s="toggle">${closed ? 'Открыть заново' : 'Завершить'}</button>
                <button type="button" class="adm-act" data-s="profile">Профиль</button></span></div>
            <div class="sup-msgs" data-s="msgs">${msgs || '<div class="adm-empty">Сообщений нет</div>'}</div>
            <form class="sup-reply" data-s="form">
                <textarea class="input" data-s="text" rows="2" maxlength="4000" placeholder="Ответ от имени @support…"></textarea>
                <button type="submit" class="tweet-post-btn">Отправить</button>
            </form>`;
        const msgsBox = q('msgs'); if (msgsBox) msgsBox.scrollTop = msgsBox.scrollHeight;
        q('profile').onclick = () => { if (typeof window.openUserProfileDirectly === 'function') window.openUserProfileDirectly(login); };
        const toggleBtn = pane().querySelector('[data-s="toggle"]');
        if (toggleBtn) toggleBtn.onclick = async () => {
            toggleBtn.disabled = true;
            try {
                await api(closed ? '/reopen' : '/close', { login });
                if (typeof window.showCustomMessage === 'function') window.showCustomMessage(closed ? 'Обращение открыто заново' : 'Обращение завершено');
                await openThread(login);
                loadThreads();
            } catch (e) {
                toggleBtn.disabled = false;
                if (typeof window.showCustomMessage === 'function') window.showCustomMessage(e.message, true);
            }
        };
        const form = q('form');
        const ta = q('text');
        ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit(); });
        form.onsubmit = async (e) => {
            e.preventDefault();
            const text = ta.value.trim();
            if (!text) return;
            const btn = form.querySelector('button');
            btn.disabled = true;
            try {
                await api('/reply', { login, text });
                ta.value = '';
                await openThread(login);
            } catch (err) {
                if (typeof window.showCustomMessage === 'function') window.showCustomMessage(err.message, true);
            } finally {
                btn.disabled = false;
            }
        };
        loadThreads();
    }

    function show(active) {
        document.querySelectorAll('[id="adminTabSupportBtn"]').forEach((b) => {
            b.classList.toggle('is-active', active);
            b.style.borderBottomColor = active ? 'var(--text-main)' : 'transparent';
            b.style.color = active ? 'var(--text-main)' : 'var(--text-muted)';
        });
        const p = pane();
        if (p) p.style.display = active ? 'block' : 'none';
        clearInterval(state.timer);
        if (active) {
            loadThreads();
            state.timer = setInterval(() => {
                if (document.visibilityState !== 'visible') return;
                loadThreads();
                if (state.open && !document.activeElement?.matches?.('#adminPaneSupport textarea')) openThread(state.open);
            }, 15000);
        }
    }

    function hook() {
        const original = window.switchAdminTab;
        if (typeof original !== 'function') return false;
        if (original.__xnightSupport) return true;
        const wrapped = function (tab) {
            inject();
            const result = original.apply(this, arguments);
            show(tab === 'support');
            return result;
        };
        wrapped.__xnightSupport = true;
        Object.keys(original).forEach((k) => { wrapped[k] = original[k]; });
        window.switchAdminTab = wrapped;
        inject();
        // Unread counter on the tab even before it is opened.
        api('/threads').then((d) => setBadge((d.threads || []).reduce((s, t) => s + (t.unread || 0), 0))).catch(() => {});
        return true;
    }

    const start = () => {
        let me = null;
        try { me = typeof window.getActiveSession === 'function' ? window.getActiveSession() : null; } catch (_) { /* ignore */ }
        if (!me || typeof window.isStaffUser !== 'function' || !window.isStaffUser(me)) return;
        if (!hook()) {
            let tries = 0;
            const t = setInterval(() => { if (hook() || ++tries > 60) clearInterval(t); }, 250);
        }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
