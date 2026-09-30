(() => {
    'use strict';

    const state = {
        catalogue: null,
        detailCache: new Map(),
        loadingCatalogue: null
    };


    function notify(
        text,
        error = false
    ) {
        if (
            typeof window.showCustomMessage
            === 'function'
        ) {
            window.showCustomMessage(
                text,
                error
            );

            return;
        }

        if (error) {
            alert(text);
        }
    }


    async function api(
        url,
        options = {}
    ) {
        const response =
            await fetch(
                url,
                {
                    ...options,

                    headers: {
                        'Content-Type':
                            'application/json',

                        ...(options.headers || {})
                    }
                }
            );

        let data = {};

        try {
            data =
                await response.json();
        } catch (_) {}


        if (
            !response.ok
            || data.success === false
        ) {
            throw new Error(
                data.error
                || data.message
                || `HTTP ${response.status}`
            );
        }

        return data;
    }



    function esc1316(value) {
        const div =
            document.createElement('div');

        div.textContent =
            String(
                value == null
                    ? ''
                    : value
            );

        return div.innerHTML;
    }


    function byId1316(
        list,
        id
    ) {
        const target =
            String(id || '');

        return (
            Array.isArray(list)
                ? list.find(
                    item =>
                        String(
                            item
                            && item.id
                            || ''
                        )
                        === target
                  )
                : null
        ) || null;
    }


    function currentDetail1316(
        root
    ) {
        const itemId =
            root
                .querySelector(
                    '.admin-nft-grant-gift1315'
                )
                ?.value
            || '';

        return (
            state.detailCache.get(
                String(itemId)
            )
            || null
        );
    }


    function renderPreview1316(
        root,
        detail = null
    ) {
        const preview =
            root.querySelector(
                '.admin-nft-preview1316'
            );

        if (!preview) {
            return;
        }


        detail =
            detail
            || currentDetail1316(root);


        if (
            !detail
            || !detail.item
        ) {
            preview.innerHTML = `
                <div class="admin-nft-preview-empty1316">
                    Выберите подарок и его параметры —
                    здесь появится предпросмотр NFT.
                </div>
            `;

            return;
        }


        const modelId =
            root
                .querySelector(
                    '.admin-nft-grant-model1315'
                )
                ?.value
            || '';

        const backdropId =
            root
                .querySelector(
                    '.admin-nft-grant-backdrop1315'
                )
                ?.value
            || '';

        const patternId =
            root
                .querySelector(
                    '.admin-nft-grant-pattern1315'
                )
                ?.value
            || '';

        const number =
            Number(
                root
                    .querySelector(
                        '.admin-nft-grant-number1315'
                    )
                    ?.value
            );


        const model =
            byId1316(
                detail.models,
                modelId
            );

        const backdrop =
            byId1316(
                detail.backdrops,
                backdropId
            );

        const pattern =
            byId1316(
                detail.patterns,
                patternId
            );


        if (
            !model
            || !backdrop
            || !pattern
        ) {
            preview.innerHTML = `
                <div class="admin-nft-preview-empty1316">
                    Выберите модель, фон и узор.
                </div>
            `;

            return;
        }


        const center =
            /^#[0-9a-f]{6}$/i.test(
                String(
                    backdrop.centerColor
                    || ''
                )
            )
                ? backdrop.centerColor
                : '#353841';


        const edge =
            /^#[0-9a-f]{6}$/i.test(
                String(
                    backdrop.edgeColor
                    || ''
                )
            )
                ? backdrop.edgeColor
                : '#181a1f';


        const textColor =
            /^#[0-9a-f]{6}$/i.test(
                String(
                    backdrop.textColor
                    || ''
                )
            )
                ? backdrop.textColor
                : '#ffffff';


        const patternColor =
            /^#[0-9a-f]{6}$/i.test(
                String(
                    backdrop.patternColor
                    || ''
                )
            )
                ? backdrop.patternColor
                : textColor;


        const modelImage =
            String(
                model.img
                || detail.item.img
                || ''
            ).trim();


        const symbolUrl =
            String(
                pattern.symbolUrl
                || pattern.symbol
                || ''
            ).trim();


        const patternTiles =
            symbolUrl
                ? Array.from(
                    { length: 30 },
                    () => `
                        <img
                            src="${esc1316(symbolUrl)}"
                            alt=""
                            class="admin-nft-preview-symbol1316">
                    `
                  ).join('')
                : '';


        const safeNumber =
            Number.isSafeInteger(number)
            && number > 0
                ? number
                : '?';


        const title =
            `${detail.item.name || 'NFT Подарок'} #${safeNumber}`;


        preview.innerHTML = `
            <div class="admin-nft-preview-label1316">
                Предпросмотр
            </div>

            <div
                class="admin-nft-preview-card1316"
                style="
                    --preview-center:${esc1316(center)};
                    --preview-edge:${esc1316(edge)};
                    --preview-text:${esc1316(textColor)};
                    --preview-pattern:${esc1316(patternColor)};
                ">

                <div class="admin-nft-preview-art1316">

                    ${
                        patternTiles
                            ? `
                                <div
                                    class="admin-nft-preview-pattern1316">
                                    ${patternTiles}
                                </div>
                              `
                            : ''
                    }

                    ${
                        modelImage
                            ? `
                                <img
                                    class="admin-nft-preview-model1316"
                                    src="${esc1316(modelImage)}"
                                    alt="">
                              `
                            : `
                                <div class="admin-nft-preview-no-model1316">
                                    NFT
                                </div>
                              `
                    }

                    <div class="admin-nft-preview-number1316">
                        #${esc1316(safeNumber)}
                    </div>

                </div>


                <div class="admin-nft-preview-info1316">

                    <div class="admin-nft-preview-title1316">
                        ${esc1316(title)}
                    </div>

                    <div class="admin-nft-preview-attrs1316">

                        <span>
                            <small>Модель</small>
                            ${esc1316(model.name)}
                        </span>

                        <span>
                            <small>Фон</small>
                            ${esc1316(backdrop.name)}
                        </span>

                        <span>
                            <small>Узор</small>
                            ${esc1316(pattern.name)}
                        </span>

                    </div>

                </div>

            </div>
        `;
    }


    function option(
        value,
        label
    ) {
        const node =
            document.createElement(
                'option'
            );

        node.value =
            String(value || '');

        node.textContent =
            String(label || '');

        return node;
    }


    function rarityText(item) {
        if (
            !item
            || item.rarityPercent
                == null
        ) {
            return '';
        }

        return (
            ` · ${item.rarityPercent}%`
        );
    }


    async function catalogue() {
        if (
            Array.isArray(
                state.catalogue
            )
        ) {
            return state.catalogue;
        }

        // Only admins can read the grant catalogue; other accounts used to
        // request it on every load and get 403.
        let viewer = null;
        try {
            viewer = typeof getActiveSession === 'function' ? getActiveSession() : null;
        } catch (_) {}
        if (!viewer || !viewer.isAdmin) {
            return [];
        }


        if (
            state.loadingCatalogue
        ) {
            return state.loadingCatalogue;
        }


        state.loadingCatalogue =
            api(
                '/api/admin/nft_gift_grant/catalog'
            )
                .then(
                    (data) => {
                        state.catalogue =
                            Array.isArray(
                                data.items
                            )
                                ? data.items
                                : [];

                        return state.catalogue;
                    }
                )
                .finally(
                    () => {
                        state.loadingCatalogue =
                            null;
                    }
                );


        return state.loadingCatalogue;
    }


    async function giftDetails(
        itemId,
        force = false
    ) {
        const key =
            String(itemId || '');

        if (!key) return null;


        if (
            !force
            && state.detailCache.has(
                key
            )
        ) {
            return state.detailCache
                .get(key);
        }


        const data =
            await api(
                '/api/admin/nft_gift_grant/catalog'
                + '?itemId='
                + encodeURIComponent(key)
            );


        state.detailCache.set(
            key,
            data
        );


        return data;
    }


    function firstFreeNumber(
        detail
    ) {
        if (!detail) return 1;

        const used =
            new Set(
                Array.isArray(
                    detail.usedNumbers
                )
                    ? detail.usedNumbers
                        .map(Number)
                    : []
            );

        const maximum =
            Number(
                detail.item
                && detail.item.maxSupply
                || 0
            );


        if (maximum > 0) {
            for (
                let n = 1;
                n <= maximum;
                n += 1
            ) {
                if (!used.has(n)) {
                    return n;
                }
            }
        }


        const counter =
            Number(
                detail.counter
                || 0
            );

        return Math.max(
            1,
            counter + 1
        );
    }


    function fillAttributeSelect(
        select,
        items,
        placeholder
    ) {
        select.innerHTML = '';

        if (
            !Array.isArray(items)
            || !items.length
        ) {
            select.appendChild(
                option(
                    '',
                    placeholder
                )
            );

            select.disabled =
                true;

            return;
        }


        select.disabled =
            false;


        for (const item of items) {
            select.appendChild(
                option(
                    item.id,

                    String(
                        item.name
                        || item.id
                    )
                    + rarityText(item)
                )
            );
        }
    }


    function updateSummary(
        root,
        detail
    ) {
        const box =
            root.querySelector(
                '.admin-nft-grant-summary1315'
            );


        if (!box) return;


        if (
            !detail
            || !detail.item
        ) {
            box.textContent =
                'Выберите подарок.';

            return;
        }


        const item =
            detail.item;

        const sold =
            Number(
                item.soldCount
                || 0
            );

        const max =
            Number(
                item.maxSupply
                || 0
            );


        const supply =
            max > 0
                ? `${sold} / ${max}`
                : `${sold} / ∞`;


        const source =
            detail.source
                ? ` · атрибуты: ${detail.source}`
                : '';


        box.textContent =
            `Тираж: ${supply}${source}`;
    }


    async function loadSelectedGift(
        root,
        force = false
    ) {
        const giftSelect =
            root.querySelector(
                '.admin-nft-grant-gift1315'
            );

        const itemId =
            giftSelect
                ? giftSelect.value
                : '';


        const model =
            root.querySelector(
                '.admin-nft-grant-model1315'
            );

        const backdrop =
            root.querySelector(
                '.admin-nft-grant-backdrop1315'
            );

        const pattern =
            root.querySelector(
                '.admin-nft-grant-pattern1315'
            );

        const number =
            root.querySelector(
                '.admin-nft-grant-number1315'
            );


        if (!itemId) {
            fillAttributeSelect(
                model,
                [],
                'Сначала выберите подарок'
            );

            fillAttributeSelect(
                backdrop,
                [],
                'Сначала выберите подарок'
            );

            fillAttributeSelect(
                pattern,
                [],
                'Сначала выберите подарок'
            );

            updateSummary(
                root,
                null
            );

            renderPreview1316(
                root,
                null
            );

            return;
        }


        root.classList.add(
            'is-loading'
        );


        try {
            const detail =
                await giftDetails(
                    itemId,
                    force
                );


            fillAttributeSelect(
                model,
                detail.models,
                'Модели не найдены'
            );

            fillAttributeSelect(
                backdrop,
                detail.backdrops,
                'Фоны не найдены'
            );

            fillAttributeSelect(
                pattern,
                detail.patterns,
                'Узоры не найдены'
            );


            if (number) {
                number.value =
                    firstFreeNumber(
                        detail
                    );

                // Admins may issue any number, also beyond the edition.
                number.removeAttribute('max');
            }


            updateSummary(
                root,
                detail
            );

            renderPreview1316(
                root,
                detail
            );

        } catch (error) {
            notify(
                error.message
                || 'Не удалось загрузить атрибуты NFT',
                true
            );

        } finally {
            root.classList.remove(
                'is-loading'
            );
        }
    }


    async function populateGiftSelect(
        root
    ) {
        const select =
            root.querySelector(
                '.admin-nft-grant-gift1315'
            );

        if (!select) return;


        select.innerHTML = '';

        select.appendChild(
            option(
                '',
                'Выберите NFT подарок'
            )
        );


        try {
            const items =
                await catalogue();


            for (const item of items) {
                const max =
                    Number(
                        item.maxSupply
                        || 0
                    );

                const sold =
                    Number(
                        item.soldCount
                        || 0
                    );

                const supply =
                    max > 0
                        ? `${sold}/${max}`
                        : `${sold}/∞`;


                select.appendChild(
                    option(
                        item.id,

                        `${item.name} · ${supply}`
                    )
                );
            }

        } catch (error) {
            select.innerHTML = '';

            select.appendChild(
                option(
                    '',
                    'Ошибка загрузки подарков'
                )
            );


            notify(
                error.message
                || 'Не удалось загрузить каталог NFT',
                true
            );
        }
    }


    async function submitGrant(
        root
    ) {
        const target =
            String(
                root
                    .querySelector(
                        '.admin-nft-grant-user1315'
                    )
                    ?.value
                || ''
            )
                .trim()
                .replace(/^@/, '');


        const itemId =
            root
                .querySelector(
                    '.admin-nft-grant-gift1315'
                )
                ?.value
            || '';


        const modelId =
            root
                .querySelector(
                    '.admin-nft-grant-model1315'
                )
                ?.value
            || '';


        const backdropId =
            root
                .querySelector(
                    '.admin-nft-grant-backdrop1315'
                )
                ?.value
            || '';


        const patternId =
            root
                .querySelector(
                    '.admin-nft-grant-pattern1315'
                )
                ?.value
            || '';


        const number =
            Number(
                root
                    .querySelector(
                        '.admin-nft-grant-number1315'
                    )
                    ?.value
            );


        if (!target) {
            notify(
                'Укажите пользователя',
                true
            );

            return;
        }


        if (!itemId) {
            notify(
                'Выберите подарок',
                true
            );

            return;
        }


        if (
            !modelId
            || !backdropId
            || !patternId
        ) {
            notify(
                'Выберите модель, фон и узор',
                true
            );

            return;
        }


        if (
            !Number.isSafeInteger(
                number
            )
            || number < 1
        ) {
            notify(
                'Укажите корректный номер NFT',
                true
            );

            return;
        }


        const button =
            root.querySelector(
                '.admin-nft-grant-submit1315'
            );


        if (button) {
            button.disabled =
                true;

            button.textContent =
                'Выдача...';
        }


        try {
            const data =
                await api(
                    '/api/admin/nft_gift_grant',
                    {
                        method: 'POST',

                        body:
                            JSON.stringify({
                                targetLogin:
                                    target,

                                itemId,

                                modelId,

                                backdropId,

                                patternId,

                                number
                            })
                    }
                );


            const gift =
                data.gift || {};


            notify(
                `${gift.title || 'NFT подарок'} выдан @${data.target?.login || target}`
            );


            /*
             * Refresh supply + occupied numbers after the grant.
             */
            state.catalogue =
                null;

            state.detailCache.delete(
                itemId
            );


            await populateGiftSelect(
                root
            );


            const giftSelect =
                root.querySelector(
                    '.admin-nft-grant-gift1315'
                );


            if (giftSelect) {
                giftSelect.value =
                    itemId;
            }


            await loadSelectedGift(
                root,
                true
            );


        } catch (error) {
            notify(
                error.message
                || 'Не удалось выдать NFT подарок',
                true
            );

        } finally {
            if (button) {
                button.disabled =
                    false;

                button.textContent =
                    'Выдать NFT';
            }
        }
    }


    function makeForm() {
        const root =
            document.createElement(
                'section'
            );


        root.className =
            'admin-nft-grant-card1315';


        root.innerHTML = `
            <div class="admin-nft-grant-head1315">
                <div>
                    <div class="admin-nft-grant-kicker1315">
                        ADMIN NFT GRANT
                    </div>

                    <h4>
                        Выдать готовый NFT-подарок
                    </h4>

                    <p>
                        Выберите точную модель, цвет / фон,
                        узор и номер collectible.
                    </p>
                </div>

                <span class="admin-nft-grant-badge1315">
                    v1.31.5
                </span>
            </div>


            <div class="admin-nft-grant-grid1315">

                <label>
                    <span>Пользователь</span>

                    <input
                        class="input admin-nft-grant-user1315"
                        type="text"
                        placeholder="@username"
                        autocomplete="off">
                </label>


                <label>
                    <span>Подарок</span>

                    <select
                        class="input admin-nft-grant-gift1315">
                    </select>
                </label>


                <label>
                    <span>Модель</span>

                    <select
                        class="input admin-nft-grant-model1315"
                        disabled>
                    </select>
                </label>


                <label>
                    <span>Цвет / фон</span>

                    <select
                        class="input admin-nft-grant-backdrop1315"
                        disabled>
                    </select>
                </label>


                <label>
                    <span>Узор</span>

                    <select
                        class="input admin-nft-grant-pattern1315"
                        disabled>
                    </select>
                </label>


                <label>
                    <span>Номер</span>

                    <input
                        class="input admin-nft-grant-number1315"
                        type="number"
                        inputmode="numeric"
                        min="1"
                        step="1"
                        placeholder="1">
                </label>

            </div>


            <div class="admin-nft-preview1316">
                <div class="admin-nft-preview-empty1316">
                    Выберите подарок и его параметры —
                    здесь появится предпросмотр NFT.
                </div>
            </div>


            <div class="admin-nft-grant-footer1315">

                <div class="admin-nft-grant-summary1315">
                    Выберите подарок.
                </div>

                <button
                    type="button"
                    class="admin-nft-grant-submit1315">
                    Выдать NFT
                </button>

            </div>
        `;


        const gift =
            root.querySelector(
                '.admin-nft-grant-gift1315'
            );


        gift.addEventListener(
            'change',
            () => {
                loadSelectedGift(
                    root
                );
            }
        );


        for (
            const selector
            of [
                '.admin-nft-grant-model1315',
                '.admin-nft-grant-backdrop1315',
                '.admin-nft-grant-pattern1315'
            ]
        ) {
            root
                .querySelector(selector)
                ?.addEventListener(
                    'change',
                    () =>
                        renderPreview1316(
                            root
                        )
                );
        }


        root
            .querySelector(
                '.admin-nft-grant-number1315'
            )
            ?.addEventListener(
                'input',
                () =>
                    renderPreview1316(
                        root
                    )
            );


        root
            .querySelector(
                '.admin-nft-grant-submit1315'
            )
            .addEventListener(
                'click',
                () =>
                    submitGrant(
                        root
                    )
            );


        return root;
    }


    async function inject() {
        const panes =
            Array.from(
                document.querySelectorAll(
                    '[id="adminPaneGifts"]'
                )
            );


        for (const pane of panes) {
            if (
                pane.querySelector(
                    '.admin-nft-grant-card1315'
                )
            ) {
                continue;
            }


            const form =
                makeForm();


            pane.insertBefore(
                form,
                pane.firstChild
            );


            await populateGiftSelect(
                form
            );
        }
    }


    function hookAdminTab() {
        const original =
            window.switchAdminTab;


        if (
            typeof original
            !== 'function'
        ) {
            return;
        }


        if (
            original
                .__xnightNftGrant1315
        ) {
            return;
        }


        const wrapped =
            function (
                tab
            ) {
                const result =
                    original.apply(
                        this,
                        arguments
                    );


                if (
                    tab === 'gifts'
                ) {
                    setTimeout(
                        inject,
                        0
                    );
                }


                return result;
            };


        wrapped
            .__xnightNftGrant1315 =
                true;


        window.switchAdminTab =
            wrapped;
    }


    function init() {
        hookAdminTab();
        inject();
    }


    if (
        document.readyState
        === 'loading'
    ) {
        document.addEventListener(
            'DOMContentLoaded',
            init
        );
    } else {
        setTimeout(
            init,
            0
        );
    }


    setTimeout(
        hookAdminTab,
        500
    );

})();
