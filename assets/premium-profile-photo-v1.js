(function () {
    'use strict';

    const CARD_ID =
        'xlarpPremiumHeaderPhotoCard';

    function me() {
        try {
            if (typeof getFreshActiveUser === 'function') {
                const u = getFreshActiveUser();
                if (u) return u;
            }
        } catch (_) {}

        try {
            if (typeof getActiveSession === 'function') {
                return getActiveSession();
            }
        } catch (_) {}

        return null;
    }

    function premiumOn() {
        try {
            const u = me();

            return !!(
                u &&
                window.LarpPremium &&
                typeof window.LarpPremium.isActive === 'function' &&
                window.LarpPremium.isActive(u)
            );
        } catch (_) {
            return false;
        }
    }

    function notify(text, error) {
        if (typeof showCustomMessage === 'function') {
            showCustomMessage(text, !!error);
        }
    }

    function originalValue(id, fallback) {
        const el = document.getElementById(id);
        return el ? el.value : fallback;
    }

    function syncCard() {
        const card =
            document.getElementById(CARD_ID);

        if (!card) return;

        const status =
            card.querySelector(
                '[data-xlarp-photo-status]'
            );

        const mode =
            originalValue(
                'v25SurfaceMode',
                'theme'
            );

        if (status) {
            status.textContent =
                mode === 'image'
                    ? 'Фото выбрано'
                    : 'Фото не установлено';
        }

        card.querySelectorAll(
            '[data-xlarp-effect]'
        ).forEach(function (btn) {
            const current =
                originalValue(
                    'v26SurfacePhotoEffect',
                    'none'
                );

            btn.classList.toggle(
                'active',
                btn.dataset.xlarpEffect === current
            );
        });
    }

    function createCard() {
        if (!premiumOn()) {
            const old =
                document.getElementById(CARD_ID);

            if (old) old.remove();

            return;
        }

        const body =
            document.getElementById(
                'lpEditorBody'
            );

        if (!body) return;

        let card =
            document.getElementById(CARD_ID);

        if (!card) {
            card =
                document.createElement('div');

            card.id = CARD_ID;
            card.className = 'form-field-card';

            card.style.marginTop = '10px';

            card.innerHTML = `
                <div class="form-label">
                    Фото шапки профиля
                </div>

                <div
                    style="
                        font-size:12px;
                        color:var(--text-muted);
                        margin-bottom:12px;
                        line-height:1.4;
                    "
                >
                    Premium-фон шапки профиля.
                    Фото сохраняется в аккаунте.
                </div>

                <button
                    type="button"
                    class="submit-button"
                    data-xlarp-photo-pick
                    style="
                        margin-top:0;
                        width:100%;
                    "
                >
                    Выбрать фото
                </button>

                <input
                    type="file"
                    accept="image/*"
                    data-xlarp-photo-input
                    hidden
                >

                <div
                    data-xlarp-photo-status
                    style="
                        margin-top:8px;
                        font-size:11px;
                        color:var(--text-muted);
                    "
                >
                    Фото не установлено
                </div>

                <div
                    style="
                        margin-top:14px;
                        padding-top:12px;
                        border-top:1px solid var(--border-color);
                    "
                >
                    <div
                        style="
                            font-size:12px;
                            font-weight:800;
                            margin-bottom:8px;
                        "
                    >
                        Эффект фото
                    </div>

                    <div class="v26-photo-effect-row">
                        <button
                            type="button"
                            class="v26-photo-effect-btn"
                            data-xlarp-effect="none"
                        >
                            Без эффекта
                        </button>

                        <button
                            type="button"
                            class="v26-photo-effect-btn"
                            data-xlarp-effect="blur"
                        >
                            Blur
                        </button>

                        <button
                            type="button"
                            class="v26-photo-effect-btn"
                            data-xlarp-effect="grain"
                        >
                            Grain
                        </button>

                        <button
                            type="button"
                            class="v26-photo-effect-btn"
                            data-xlarp-effect="vignette"
                        >
                            Vignette
                        </button>

                        <button
                            type="button"
                            class="v26-photo-effect-btn"
                            data-xlarp-effect="cinematic"
                        >
                            Cinematic
                        </button>
                    </div>
                </div>

                <button
                    type="button"
                    data-xlarp-photo-remove
                    style="
                        margin-top:12px;
                        border:1px solid var(--border-color);
                        background:var(--input-bg);
                        color:var(--text-main);
                        border-radius:10px;
                        padding:9px 12px;
                        font-weight:700;
                        cursor:pointer;
                        width:100%;
                    "
                >
                    Удалить фото
                </button>
            `;

            const theme =
                document.getElementById(
                    'lpCardTheme'
                );

            if (
                theme &&
                theme.parentElement === body
            ) {
                theme.insertAdjacentElement(
                    'afterend',
                    card
                );
            } else {
                body.appendChild(card);
            }

            const input =
                card.querySelector(
                    '[data-xlarp-photo-input]'
                );

            card.querySelector(
                '[data-xlarp-photo-pick]'
            ).addEventListener(
                'click',
                function () {
                    input.value = '';
                    input.click();
                }
            );

            input.addEventListener(
                'change',
                async function () {
                    if (
                        !input.files ||
                        !input.files[0]
                    ) {
                        return;
                    }

                    if (
                        typeof window
                            .v25HandleSurfacePhoto
                        !== 'function'
                    ) {
                        notify(
                            'Модуль фото профиля не загружен.',
                            true
                        );
                        return;
                    }

                    await window
                        .v25HandleSurfacePhoto({
                            target: input
                        });

                    syncCard();
                }
            );

            card.querySelector(
                '[data-xlarp-photo-remove]'
            ).addEventListener(
                'click',
                function () {
                    if (
                        typeof window
                            .v25RemoveSurfacePhoto
                        === 'function'
                    ) {
                        window
                            .v25RemoveSurfacePhoto();

                        syncCard();
                    }
                }
            );

            card.querySelectorAll(
                '[data-xlarp-effect]'
            ).forEach(function (btn) {
                btn.addEventListener(
                    'click',
                    function () {
                        if (
                            typeof window
                                .setV26SurfacePhotoEffect
                            === 'function'
                        ) {
                            window
                                .setV26SurfacePhotoEffect(
                                    btn.dataset
                                        .xlarpEffect
                                );
                        }

                        syncCard();
                    }
                );
            });
        }

        syncCard();
    }

    let queued = false;

    function schedule() {
        if (queued) return;

        queued = true;

        requestAnimationFrame(function () {
            queued = false;
            createCard();
        });
    }

    const observer =
        new MutationObserver(schedule);

    function init() {
        schedule();

        observer.observe(
            document.body,
            {
                childList: true,
                subtree: true
            }
        );

        try {
            if (
                window.ProfileHooks &&
                typeof window.ProfileHooks.on === 'function'
            ) {
                window.ProfileHooks.on(
                    'editorOpen',
                    'xlarp-premium-photo-v3',
                    function () {
                        schedule();

                        setTimeout(
                            schedule,
                            80
                        );

                        setTimeout(
                            schedule,
                            300
                        );
                    },
                    {
                        priority: 990
                    }
                );
            }
        } catch (_) {}

        setTimeout(schedule, 200);
        setTimeout(schedule, 700);
    }

    if (
        document.readyState === 'loading'
    ) {
        document.addEventListener(
            'DOMContentLoaded',
            init,
            {
                once: true
            }
        );
    } else {
        init();
    }

    window.xlarpSyncPremiumHeaderPhoto =
        schedule;
})();
