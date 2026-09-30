(function(){
'use strict';

/* XLARP v1.30 Multi Usernames */
const V130_MAX_USERNAMES = 6;
let v130UsernameTimer = 0;
let v130AdminTarget = '';

function v130NormHandle(value){
    return String(value == null ? '' : value).trim().toLowerCase().replace(/@/g,'');
}

function v130SplitHandles(value){
    const seen = new Set();
    const out = [];
    String(value || '').split(',').forEach((part) => {
        const handle = v130NormHandle(part);
        if(!handle || seen.has(handle)) return;
        seen.add(handle);
        out.push(handle);
    });
    return out;
}

function v130ActiveUser(){
    try{
        if(typeof getFreshActiveUser === 'function'){
            const user = getFreshActiveUser();
            if(user) return user;
        }
    }catch(e){}
    try{
        if(typeof getActiveSession === 'function'){
            const user = getActiveSession();
            if(user) return user;
        }
    }catch(e){}
    return null;
}

function v130Message(text, error){
    if(typeof showCustomMessage === 'function') showCustomMessage(text, !!error);
    else if(error) alert(text);
}

function v130OwnedHandles(user){
    const out = new Set();
    if(!user) return out;
    const login = v130NormHandle(user.login);
    if(login) out.add(login);
    (Array.isArray(user.aliases) ? user.aliases : []).forEach((a) => {
        const h = v130NormHandle(a);
        if(h) out.add(h);
    });
    return out;
}

function v130PrepareProfileField(){
    const input = document.getElementById('pageEditHandle');
    if(!input) return;

    input.removeAttribute('maxlength');
    input.placeholder = 'aeternal, sekairotten, rotten';
    input.autocomplete = 'off';

    const card = input.closest('.form-field-card');
    if(card){
        const label = card.querySelector('.form-label');
        if(label) label.textContent = 'Юзернеймы (@username)';

        let hint = document.getElementById('v130HandleHint');
        if(!hint){
            hint = document.createElement('div');
            hint.id = 'v130HandleHint';
            hint.style.cssText = 'font-size:12.5px;color:var(--text-muted);margin-top:7px;line-height:1.45;';
            hint.textContent = 'Первый юзернейм — основной. Остальные добавляйте через запятую. Обычный аккаунт: до 6 всего.';
            const status = document.getElementById('pageEditHandleStatus');
            if(status) status.insertAdjacentElement('afterend', hint);
            else input.insertAdjacentElement('afterend', hint);
        }
    }
}

async function v130FillProfileField(){
    v130PrepareProfileField();

    const input =
        document.getElementById(
            'pageEditHandle'
        );

    if(!input) return;

    if(
        typeof v1304RefreshSelfFromServer
            === 'function'
    ){
        try{
            await v1304RefreshSelfFromServer();
        }catch(e){}
    }

    const user = v130ActiveUser();

    if(!user) return;

    const primary =
        v130NormHandle(user.login);

    const aliases = (
        Array.isArray(user.aliases)
            ? user.aliases
            : []
    )
        .map(v130NormHandle)
        .filter(
            h =>
                h
                && h !== primary
        );

    const handles = [
        primary,
        ...aliases
    ].filter(Boolean);

    input.value =
        handles.join(', ');

    // Baseline = what was on the server
    // when this editor was actually opened.
    input.dataset.v130Baseline =
        JSON.stringify(handles);

    v130CheckUsernamesLive(
        input,
        'pageEditHandleStatus',
        primary
    );
}

async function v130CheckUsernamesLive(inputEl, statusElId, currentLogin){
    const statusEl = document.getElementById(statusElId);
    if(!statusEl || !inputEl) return;

    const rawParts = String(inputEl.value || '').split(',');
    const handles = v130SplitHandles(inputEl.value);
    const user = v130ActiveUser();
    const isAdmin = Boolean(user && user.isAdmin);

    statusEl.style.display = 'flex';
    statusEl.style.flexDirection = 'column';
    statusEl.style.alignItems = 'flex-start';
    statusEl.style.gap = '4px';

    if(!handles.length){
        inputEl.style.borderColor = 'var(--border-color)';
        statusEl.style.display = 'none';
        statusEl.innerHTML = '';
        return;
    }

    if(!isAdmin && handles.length > V130_MAX_USERNAMES){
        inputEl.style.borderColor = '#ef4444';
        statusEl.style.color = '#ef4444';
        statusEl.innerHTML = `<span>Можно указать максимум ${V130_MAX_USERNAMES} юзернеймов вместе с основным.</span>`;
        return;
    }

    for(const handle of handles){
        if(!/^[a-zA-Z0-9_]{4,8}$/.test(handle)){
            inputEl.style.borderColor = '#ef4444';
            statusEl.style.color = '#ef4444';
            statusEl.innerHTML = `<span>@${typeof escapeHtml === 'function' ? escapeHtml(handle) : handle} — 4-8 символов, только латиница, цифры и _</span>`;
            return;
        }
    }

    if(rawParts.length !== handles.length){
        const nonEmpty = rawParts.map(v130NormHandle).filter(Boolean);
        if(nonEmpty.length !== new Set(nonEmpty).size){
            inputEl.style.borderColor = '#ef4444';
            statusEl.style.color = '#ef4444';
            statusEl.innerHTML = '<span>Один и тот же юзернейм указан несколько раз.</span>';
            return;
        }
    }

    statusEl.style.color = 'var(--text-muted)';
    statusEl.innerHTML = '<span>Проверяем юзернеймы...</span>';

    clearTimeout(v130UsernameTimer);
    v130UsernameTimer = setTimeout(async () => {
        const owned = v130OwnedHandles(user);
        const results = [];

        for(const handle of handles){
            if(owned.has(handle)){
                results.push({handle, ok:true, owned:true, reason:'ваш юзернейм'});
                continue;
            }

            try{
                const res = await fetch('/api/check_username',{
                    method:'POST',
                    headers:{'Content-Type':'application/json'},
                    body:JSON.stringify({
                        username:handle,
                        currentLogin:currentLogin || (user && user.login) || ''
                    })
                });
                const data = await res.json();
                results.push({
                    handle,
                    ok:Boolean(data && data.available),
                    reason:(data && data.reason) || 'Ошибка проверки'
                });
            }catch(e){
                results.push({handle, ok:false, reason:'Ошибка проверки'});
            }
        }

        const allOk = results.every((r) => r.ok);
        inputEl.style.borderColor = allOk ? '#10b981' : '#ef4444';
        statusEl.style.color = allOk ? '#10b981' : '#ef4444';
        statusEl.innerHTML = results.map((r) => {
            const safe = typeof escapeHtml === 'function' ? escapeHtml(r.handle) : r.handle;
            const reason = typeof escapeHtml === 'function' ? escapeHtml(r.reason) : r.reason;
            return `<span>${r.ok ? '✓' : '✕'} @${safe} — ${reason}</span>`;
        }).join('');
    },250);
}


async function v1305ReconcileAliasFieldBeforeSave(){
    const input =
        document.getElementById(
            'pageEditHandle'
        );

    if(!input) return true;

    let baseline = [];

    try{
        baseline =
            JSON.parse(
                input.dataset.v130Baseline
                || '[]'
            );

        if(!Array.isArray(baseline)){
            baseline = [];
        }
    }catch(e){
        baseline = [];
    }

    baseline =
        baseline
            .map(v130NormHandle)
            .filter(Boolean);

    const current =
        v130SplitHandles(
            input.value
        );

    const edited =
        JSON.stringify(current)
        !== JSON.stringify(baseline);

    const user =
        v130ActiveUser();

    if(!user) return false;

    const freshPrimary =
        v130NormHandle(
            user.login
        );

    const freshAliases = (
        Array.isArray(user.aliases)
            ? user.aliases
            : []
    )
        .map(v130NormHandle)
        .filter(
            h =>
                h
                && h !== freshPrimary
        );

    const fresh = [
        freshPrimary,
        ...freshAliases
    ].filter(Boolean);

    if(!edited){
        // User edited some other profile field.
        // Never send stale usernames from this browser.
        input.value =
            fresh.join(', ');

        input.dataset.v130Baseline =
            JSON.stringify(fresh);

        return true;
    }

    // User intentionally edited usernames.
    // But if the PRIMARY changed on another device while
    // this editor was open, abort instead of guessing.
    if(
        baseline.length
        && fresh.length
        && baseline[0] !== fresh[0]
    ){
        v130Message(
            'Основной юзернейм изменился на другом устройстве. Закройте редактор и откройте его снова.',
            true
        );

        return false;
    }

    return true;
}

window.v1305ReconcileAliasFieldBeforeSave =
    v1305ReconcileAliasFieldBeforeSave;

function v130ValidateBeforeSave(){
    const input = document.getElementById('pageEditHandle');
    const user = v130ActiveUser();
    if(!input || !user) return null;

    const handles = v130SplitHandles(input.value);
    if(!handles.length){
        v130Message('Укажите хотя бы один юзернейм.', true);
        return null;
    }

    if(!user.isAdmin && handles.length > V130_MAX_USERNAMES){
        v130Message(`Можно использовать максимум ${V130_MAX_USERNAMES} юзернеймов вместе с основным.`, true);
        return null;
    }

    for(const handle of handles){
        if(!/^[a-zA-Z0-9_]{4,8}$/.test(handle)){
            v130Message(`Некорректный юзернейм @${handle}. Нужно 4-8 символов: латиница, цифры и _.`, true);
            return null;
        }
    }

    const raw = String(input.value || '').split(',').map(v130NormHandle).filter(Boolean);
    if(raw.length !== new Set(raw).size){
        v130Message('Уберите повторяющиеся юзернеймы.', true);
        return null;
    }

    return {input, user, primary:handles[0], aliases:handles.slice(1)};
}

function v130RenderAliases(){
    const box = document.getElementById('profileAliasHandles');
    if(box) box.remove();
}

function v130EnsureAdminSection(){
    if(document.getElementById('v130AdminAliasesSection')) return;

    const nftInput = document.getElementById('grantNftUsernameInput');
    if(!nftInput) return;

    const nftOuter = nftInput.parentElement && nftInput.parentElement.parentElement;
    if(!nftOuter) return;

    const section = document.createElement('div');
    section.id = 'v130AdminAliasesSection';
    section.style.cssText = 'padding:14px 16px;background:var(--card-bg);border:1px solid var(--border-color);border-radius:16px;margin-bottom:12px;';
    section.innerHTML = `
        <div style="font-weight:700;font-size:14.5px;color:var(--text-main);margin-bottom:6px;">Обычные юзернеймы</div>
        <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:10px;">Через запятую. Для администратора лимита количества нет. Основной логин сюда добавлять не нужно.</div>
        <textarea id="v130AdminAliasesInput" rows="3" placeholder="sekairotten, rotten, sekai" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:12px;border:1px solid var(--border-color);background:var(--input-bg);color:var(--text-main);font:inherit;resize:vertical;"></textarea>
        <div id="v130AdminAliasesStatus" style="font-size:12.5px;color:var(--text-muted);margin-top:7px;"></div>
        <button type="button" id="v130AdminAliasesSave" style="margin-top:10px;padding:10px 16px;border-radius:12px;border:none;background:#1d9bf0;color:white;font-weight:700;cursor:pointer;">Сохранить юзернеймы</button>
    `;
    nftOuter.insertAdjacentElement('beforebegin', section);

    section.querySelector('#v130AdminAliasesSave').addEventListener('click', v130SaveAdminAliases);
}

async function v130LoadAdminAliases(targetHandle){
    v130EnsureAdminSection();
    const input = document.getElementById('v130AdminAliasesInput');
    const status = document.getElementById('v130AdminAliasesStatus');
    if(!input) return;

    v130AdminTarget = v130NormHandle(targetHandle);
    if(status) status.textContent = 'Загрузка...';

    try{
        const res = await fetch(`/api/users/${encodeURIComponent(v130AdminTarget)}`);
        const data = await res.json();
        const user = data && data.user;
        const aliases = Array.isArray(user && user.aliases) ? user.aliases.map(v130NormHandle).filter(Boolean) : [];
        input.value = aliases.join(', ');
        if(status) status.textContent = aliases.length ? `Назначено: ${aliases.length}` : 'Дополнительных юзернеймов нет';
    }catch(e){
        if(status) status.textContent = 'Не удалось загрузить юзернеймы';
    }
}

async function v130SaveAdminAliases(){
    const input = document.getElementById('v130AdminAliasesInput');
    const status = document.getElementById('v130AdminAliasesStatus');
    if(!input || !v130AdminTarget) return;

    const aliases = v130SplitHandles(input.value);
    for(const handle of aliases){
        if(!/^[a-zA-Z0-9_]{4,8}$/.test(handle)){
            if(status) status.textContent = `Некорректный @${handle}`;
            return;
        }
    }

    if(status) status.textContent = 'Сохранение...';

    try{
        if(typeof adminProfileGrantAction !== 'function') throw new Error('admin action unavailable');
        const data = await adminProfileGrantAction(v130AdminTarget, 'set_aliases', {aliases});
        if(!data) throw new Error('save failed');
        if(status) status.textContent = `Сохранено: ${aliases.length}`;
        v130Message('Юзернеймы пользователя обновлены.', false);
    }catch(e){
        if(status) status.textContent = 'Не удалось сохранить юзернеймы';
    }
}

function v130InstallHooks(){
    const oldCheck = window.checkUsernameLive;
    window.checkUsernameLive = function(inputEl, statusElId, currentLogin, currentPublicId){
        if(inputEl && inputEl.id === 'pageEditHandle'){
            return v130CheckUsernamesLive(inputEl, statusElId, currentLogin);
        }
        if(typeof oldCheck === 'function') return oldCheck(inputEl, statusElId, currentLogin, currentPublicId);
    };

    if(window.ProfileHooks && typeof window.ProfileHooks.useLegacy === 'function'){
        window.ProfileHooks.useLegacy('openFullEditProfilePage','v130-aliases-open',function(original){
            if(typeof original !== 'function') return original;
            return function(){
                const result = original.apply(this, arguments);
                setTimeout(v130FillProfileField, 0);
                return result;
            };
        },{priority:850});

        window.ProfileHooks.useLegacy('renderProfileView','v130-aliases-render',function(original){
            if(typeof original !== 'function') return original;
            return function(){
                const result = original.apply(this, arguments);
                setTimeout(v130RenderAliases, 0);
                return result;
            };
        },{priority:850});
    }

    const oldGrant = window.openGrantBadgesModal;
    if(typeof oldGrant === 'function' && !oldGrant.__v130AliasesWrapped){
        const wrapped = function(targetHandle){
            const result = oldGrant.apply(this, arguments);
            setTimeout(() => v130LoadAdminAliases(targetHandle), 0);
            return result;
        };
        wrapped.__v130AliasesWrapped = true;
        window.openGrantBadgesModal = wrapped;
    }

    v130PrepareProfileField();
    v130EnsureAdminSection();
}

if(document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', v130InstallHooks, {once:true});
}else{
    v130InstallHooks();
}

window.v130CheckUsernamesLive = v130CheckUsernamesLive;
window.v130LoadAdminAliases = v130LoadAdminAliases;
window.v130SaveAdminAliases = v130SaveAdminAliases;
})();
