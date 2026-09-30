(() => {
    'use strict';

    const marketState1312 = {
        listings: [],
        self: {
            points: 0,
            aliases: [],
            nfts: [],
            gifts: []
        },
        filter: 'all',
        sort: 'new',
        query: '',
        loading: false
    };


    function esc1312(value) {
        const text = String(
            value == null ? '' : value
        );

        if (
            typeof window.escapeHtml
            === 'function'
        ) {
            return window.escapeHtml(text);
        }

        const node =
            document.createElement('div');

        node.textContent = text;

        return node.innerHTML;
    }


    function points1312(value) {
        const number =
            Number(value) || 0;

        try {
            return number.toLocaleString(
                'ru-RU'
            );
        } catch (_) {
            return String(number);
        }
    }


    function date1312(value) {
        const date =
            new Date(value || 0);

        if (
            Number.isNaN(
                date.getTime()
            )
        ) {
            return '';
        }

        try {
            return date.toLocaleDateString(
                'ru-RU',
                {
                    day: '2-digit',
                    month: '2-digit',
                    year: '2-digit'
                }
            );
        } catch (_) {
            return '';
        }
    }


    function notify1312(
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

        if (
            typeof window.showToast
            === 'function'
        ) {
            window.showToast(text);
        }
    }


    async function request1312(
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
                || 'Ошибка маркета'
            );
        }

        return data;
    }


    async function refreshSelf1312() {
        if (
            typeof window.v1304RefreshSelfFromServer
            === 'function'
        ) {
            try {
                await window
                    .v1304RefreshSelfFromServer();
            } catch (_) {}
        }
    }


    function enhanceMarket1312() {
        const type =
            document.getElementById(
                'marketAssetType'
            );

        if (
            type
            && !type.querySelector(
                'option[value="gift"]'
            )
        ) {
            const option =
                document.createElement(
                    'option'
                );

            option.value = 'gift';
            option.textContent =
                'NFT Подарок';

            type.appendChild(option);
        }


        const nftFilter =
            document.querySelector(
                '#marketFilters [data-market-filter="nft"]'
            );

        if (nftFilter) {
            nftFilter.textContent =
                'NFT Username';
        }


        const filters =
            document.getElementById(
                'marketFilters'
            );

        if (
            filters
            && !filters.querySelector(
                '[data-market-filter="gift"]'
            )
        ) {
            const button =
                document.createElement(
                    'button'
                );

            button.className =
                'market-filter';

            button.dataset.marketFilter =
                'gift';

            button.textContent =
                'NFT Подарки';

            button.onclick = () =>
                window.marketSetFilter(
                    'gift'
                );

            const mine =
                filters.querySelector(
                    '[data-market-filter="mine"]'
                );

            filters.insertBefore(
                button,
                mine || null
            );
        }


        if (
            filters
            && !document.getElementById('marketSortSelect')
        ) {
            const sort = document.createElement('select');
            sort.id = 'marketSortSelect';
            sort.className = 'market-sort';
            sort.setAttribute('aria-label', 'Сортировка');
            sort.innerHTML = '<option value="new">Сначала новые</option><option value="cheap">Сначала дешёвые</option><option value="expensive">Сначала дорогие</option>';
            sort.onchange = () => window.marketSetSort(sort.value);
            filters.insertAdjacentElement('afterend', sort);
        }

        const search =
            document.getElementById(
                'marketSearchInput'
            );

        if (search) {
            search.placeholder =
                'Поиск по маркету...';
        }
    }


    function applySelf1312(self) {
        if (
            !self
            || typeof self !== 'object'
        ) {
            return;
        }

        marketState1312.self = {
            ...marketState1312.self,
            ...self,

            aliases:
                Array.isArray(self.aliases)
                    ? self.aliases
                    : [],

            nfts:
                Array.isArray(self.nfts)
                    ? self.nfts
                    : [],

            gifts:
                Array.isArray(self.gifts)
                    ? self.gifts
                    : []
        };


        const balance =
            document.getElementById(
                'marketBalanceValue'
            );

        if (balance) {
            balance.textContent =
                points1312(
                    marketState1312
                        .self
                        .points
                );
        }
    }


    function giftLabel1312(gift) {
        if (!gift) {
            return 'NFT Подарок';
        }

        const number =
            gift.number != null
                ? ` #${gift.number}`
                : '';

        const model =
            gift.model
            && gift.model.name
                ? ` · ${gift.model.name}`
                : '';

        return (
            String(
                gift.name
                || 'NFT Подарок'
            )
            + number
            + model
        );
    }


    function renderAssetSelect1312() {
        enhanceMarket1312();

        const typeEl =
            document.getElementById(
                'marketAssetType'
            );

        const select =
            document.getElementById(
                'marketAssetSelect'
            );

        const button =
            document.getElementById(
                'marketCreateListingBtn'
            );

        if (
            !typeEl
            || !select
        ) {
            return;
        }

        const type =
            ['alias', 'nft', 'gift']
                .includes(typeEl.value)
                ? typeEl.value
                : 'alias';

        let rows = [];


        if (type === 'alias') {
            rows =
                marketState1312
                    .self
                    .aliases
                    .map(
                        (name) => ({
                            value:
                                String(name),

                            label:
                                '@' + String(name)
                        })
                    );
        }


        if (type === 'nft') {
            rows =
                marketState1312
                    .self
                    .nfts
                    .map(
                        (item) => {
                            const name =
                                item
                                && typeof item
                                    === 'object'
                                    ? item.name
                                    : item;

                            return {
                                value:
                                    String(
                                        name || ''
                                    ),

                                label:
                                    '@'
                                    + String(
                                        name || ''
                                    )
                            };
                        }
                    )
                    .filter(
                        (row) =>
                            row.value
                    );
        }


        if (type === 'gift') {
            rows =
                marketState1312
                    .self
                    .gifts
                    .filter(
                        (gift) =>
                            gift
                            && gift.id
                    )
                    .map(
                        (gift) => ({
                            value:
                                String(
                                    gift.id
                                ),

                            label:
                                giftLabel1312(
                                    gift
                                )
                        })
                    );
        }


        select.innerHTML = '';


        if (!rows.length) {
            const option =
                document.createElement(
                    'option'
                );

            option.value = '';

            if (type === 'gift') {
                option.textContent =
                    'Нет NFT подарков для продажи';
            } else if (type === 'nft') {
                option.textContent =
                    'Нет NFT Username для продажи';
            } else {
                option.textContent =
                    'Нет Alias для продажи';
            }

            select.appendChild(option);

            select.disabled = true;

            if (button) {
                button.disabled = true;
            }

            return;
        }


        select.disabled = false;

        if (button) {
            button.disabled = false;
        }


        for (const row of rows) {
            const option =
                document.createElement(
                    'option'
                );

            option.value = row.value;
            option.textContent =
                row.label;

            select.appendChild(option);
        }
    }


    function sellerAvatar1312(
        listing
    ) {
        const avatar =
            String(
                listing.sellerAvatar
                || ''
            ).trim();

        if (avatar) {
            return `
                <div class="market-seller-avatar">
                    <img
                        src="${esc1312(avatar)}"
                        alt="">
                </div>
            `;
        }

        const letter =
            String(
                listing.sellerName
                || listing.sellerLogin
                || '?'
            )
                .charAt(0)
                .toUpperCase();

        return `
            <div class="market-seller-avatar">
                ${esc1312(letter)}
            </div>
        `;
    }


    function action1312(listing) {
        if (listing.isMine) {
            return `
                <button
                    class="market-action-btn"
                    onclick="marketCancelListing('${esc1312(listing.id)}')">
                    Снять
                </button>
            `;
        }

        const canBuy =
            Number(
                marketState1312
                    .self
                    .points
                || 0
            )
            >=
            Number(
                listing.price
                || 0
            );

        return `
            <button
                class="market-action-btn buy"
                ${canBuy ? '' : 'disabled'}
                onclick="marketBuyListing('${esc1312(listing.id)}')">
                ${canBuy ? 'Купить' : 'Не хватает'}
            </button>
        `;
    }


    function giftVisual1312(gift) {
        const backdrop =
            gift
            && gift.backdrop
                ? gift.backdrop
                : {};

        const center =
            /^#[0-9a-f]{6}$/i.test(
                String(
                    backdrop.centerColor
                    || ''
                )
            )
                ? backdrop.centerColor
                : '#31353d';

        const edge =
            /^#[0-9a-f]{6}$/i.test(
                String(
                    backdrop.edgeColor
                    || ''
                )
            )
                ? backdrop.edgeColor
                : '#17191e';

        const img =
            String(
                gift
                && gift.img
                || ''
            ).trim();

        const patternUrl1313 =
            String(
                gift
                && gift.pattern
                && gift.pattern.symbolUrl
                || ''
            ).trim();

        const patternTiles1313 =
            patternUrl1313
                ? Array.from(
                    { length: 24 },
                    () => `
                        <img
                            class="market-gift-pattern-symbol1313"
                            src="${esc1312(patternUrl1313)}"
                            alt="">
                    `
                  ).join('')
                : '';

        return `
            <div
                class="market-gift-visual"
                style="
                    background:
                    radial-gradient(
                        circle at 50% 38%,
                        ${esc1312(center)},
                        ${esc1312(edge)}
                    );
                ">

                ${
                    patternTiles1313
                        ? `
                            <div class="market-gift-pattern-layer1313">
                                ${patternTiles1313}
                            </div>
                          `
                        : ''
                }

                ${
                    img
                        ? `
                            <img
                                src="${esc1312(img)}"
                                alt=""
                                loading="lazy"
                                decoding="async">
                          `
                        : `
                            <strong class="market-gift-fallback">
                                NFT
                            </strong>
                          `
                }

                ${
                    gift
                    && gift.number != null
                        ? `
                            <span class="market-gift-number">
                                #${esc1312(gift.number)}
                            </span>
                          `
                        : ''
                }
            </div>
        `;
    }


    function usernameCard1312(
        listing
    ) {
        const nft =
            listing.type === 'nft';

        return `
            <article class="market-card market-username-card1314">

                <div class="market-card-top">
                    <span
                        class="market-type-badge ${nft ? 'nft' : 'alias'}">
                        ${nft ? 'NFT Username' : 'Alias'}
                    </span>

                    <span class="market-card-date">
                        ${esc1312(date1312(listing.createdAt))}
                    </span>
                </div>

                <div class="market-username-visual ${nft ? 'is-nft' : 'is-alias'}">
                    <span class="market-username-glyph">@</span>
                    <strong>${esc1312(listing.handle)}</strong>
                    <small>${nft ? 'Коллекционный юзернейм' : 'Дополнительный юзернейм'}</small>
                </div>

                <div class="market-username-body1314">

                    <div class="market-handle">
                        @${esc1312(listing.handle)}
                    </div>

                    <div class="market-seller-row">
                        ${sellerAvatar1312(listing)}

                        <div class="market-seller-text">
                            <strong>
                                ${esc1312(
                                    listing.sellerName
                                    || listing.sellerLogin
                                )}
                            </strong>

                            <span>
                                @${esc1312(
                                    listing.sellerLogin
                                )}
                            </span>
                        </div>
                    </div>

                    <div class="market-card-bottom">
                        <div class="market-price">
                            <span>Цена</span>

                            <strong>
                                ${points1312(listing.price)}
                                nights
                            </strong>
                        </div>

                        ${action1312(listing)}
                    </div>

                </div>
            </article>
        `;
    }


    function giftCard1312(
        listing
    ) {
        const gift =
            listing.gift || {};

        const model =
            gift.model
            && gift.model.name
                ? gift.model.name
                : 'Коллекционный NFT';

        const backdrop =
            gift.backdrop
            && gift.backdrop.name
                ? gift.backdrop.name
                : '';

        return `
            <article
                class="market-card market-gift-card">

                <div class="market-card-top">
                    <span
                        class="market-type-badge gift">
                        NFT Подарок
                    </span>

                    <span class="market-card-date">
                        ${esc1312(date1312(listing.createdAt))}
                    </span>
                </div>

                ${giftVisual1312(gift)}

                <div class="market-gift-title">
                    ${esc1312(
                        gift.name
                        || 'NFT Подарок'
                    )}
                </div>

                <div class="market-gift-meta">
                    <span><i>Модель</i>${esc1312(model)}</span>
                    ${backdrop ? `<span><i>Фон</i>${esc1312(backdrop)}</span>` : ''}
                    ${gift.pattern && gift.pattern.name ? `<span><i>Узор</i>${esc1312(gift.pattern.name)}</span>` : ''}
                </div>

                <div class="market-seller-row">
                    ${sellerAvatar1312(listing)}

                    <div class="market-seller-text">
                        <strong>
                            ${esc1312(
                                listing.sellerName
                                || listing.sellerLogin
                            )}
                        </strong>

                        <span>
                            @${esc1312(
                                listing.sellerLogin
                            )}
                        </span>
                    </div>
                </div>

                <div class="market-card-bottom">
                    <div class="market-price">
                        <span>Цена</span>

                        <strong>
                            ${points1312(listing.price)}
                            nights
                        </strong>
                    </div>

                    ${action1312(listing)}
                </div>

            </article>
        `;
    }


    function filtered1312() {
        const query =
            String(
                marketState1312.query
                || ''
            )
                .trim()
                .toLowerCase()
                .replace(/^@/, '');

        return marketState1312
            .listings
            .filter(
                (listing) => {
                    if (!listing) {
                        return false;
                    }

                    if (
                        marketState1312.filter
                        === 'alias'
                        && listing.type
                        !== 'alias'
                    ) {
                        return false;
                    }

                    if (
                        marketState1312.filter
                        === 'nft'
                        && listing.type
                        !== 'nft'
                    ) {
                        return false;
                    }

                    if (
                        marketState1312.filter
                        === 'gift'
                        && listing.type
                        !== 'gift'
                    ) {
                        return false;
                    }

                    if (
                        marketState1312.filter
                        === 'mine'
                        && !listing.isMine
                    ) {
                        return false;
                    }

                    if (!query) {
                        return true;
                    }

                    if (
                        listing.type === 'gift'
                    ) {
                        const gift =
                            listing.gift || {};

                        const text = [
                            gift.name,
                            gift.number,
                            gift.model
                                && gift.model.name,
                            gift.backdrop
                                && gift.backdrop.name,
                            listing.sellerLogin
                        ]
                            .filter(
                                (value) =>
                                    value != null
                            )
                            .join(' ')
                            .toLowerCase();

                        return text.includes(query);
                    }

                    return (
                        String(
                            listing.handle
                            || ''
                        )
                            .toLowerCase()
                            .includes(query)

                        ||

                        String(
                            listing.sellerLogin
                            || ''
                        )
                            .toLowerCase()
                            .includes(query)
                    );
                }
            );
    }


    // Hero numbers: listings on sale, the cheapest one, the viewer's own.
    function renderStats1312() {
        const box = document.getElementById('marketHeroStats');
        if (!box) return;
        const all = marketState1312.listings.filter(Boolean);
        const prices = all.map((l) => Number(l.price) || 0).filter((n) => n > 0);
        const floor = prices.length ? Math.min.apply(null, prices) : 0;
        box.innerHTML = [
            ['Лотов', points1312(all.length)],
            ['От', floor ? points1312(floor) + ' nights' : '—'],
            ['Мои', points1312(all.filter((l) => l.isMine).length)],
        ].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
    }

    window.marketSetSort = function (value) {
        marketState1312.sort = ['new', 'cheap', 'expensive'].includes(value) ? value : 'new';
        renderListings1312();
    };

    function renderListings1312() {
        enhanceMarket1312();

        const grid =
            document.getElementById(
                'marketListingsGrid'
            );

        if (!grid) return;

        const sorters = {
            new: (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
            cheap: (a, b) => Number(a.price) - Number(b.price),
            expensive: (a, b) => Number(b.price) - Number(a.price),
        };
        const rows =
            filtered1312().slice().sort(sorters[marketState1312.sort] || sorters.new);

        renderStats1312();

        if (!rows.length) {
            grid.innerHTML = `
                <div class="market-empty">
                    <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41 11 3.83A2 2 0 0 0 9.59 3H4a1 1 0 0 0-1 1v5.59A2 2 0 0 0 3.59 11l9.58 9.59a2 2 0 0 0 2.83 0L20.59 16a2 2 0 0 0 0-2.59z"/><circle cx="7.5" cy="7.5" r="1.25"/></svg>
                    <b>Здесь пока пусто</b>
                    <span>Нет подходящих объявлений — попробуйте другой фильтр</span>
                </div>
            `;

            return;
        }

        grid.innerHTML =
            rows
                .map(
                    (listing) =>
                        listing.type
                        === 'gift'
                            ? giftCard1312(
                                listing
                              )
                            : usernameCard1312(
                                listing
                              )
                )
                .join('');
    }


    async function load1312() {
        if (
            marketState1312.loading
        ) {
            return;
        }

        marketState1312.loading =
            true;

        enhanceMarket1312();

        const status =
            document.getElementById(
                'marketStatus'
            );

        if (status) {
            status.style.display =
                'block';

            status.textContent =
                'Загрузка маркета...';
        }

        try {
            const data =
                await request1312(
                    '/api/username-market'
                );

            marketState1312.listings =
                Array.isArray(
                    data.listings
                )
                    ? data.listings
                    : [];

            applySelf1312(
                data.self || {}
            );

            renderAssetSelect1312();
            renderListings1312();

            if (status) {
                status.style.display =
                    'none';

                status.textContent = '';
            }

        } catch (error) {
            if (status) {
                status.style.display =
                    'block';

                status.textContent =
                    error.message
                    || 'Не удалось загрузить маркет';
            }

            notify1312(
                error.message
                || 'Не удалось загрузить маркет',
                true
            );

        } finally {
            marketState1312.loading =
                false;
        }
    }


    window.renderUsernameMarket =
        function () {
            return load1312();
        };


    window.marketAssetTypeChanged =
        function () {
            renderAssetSelect1312();
        };


    window.marketSearchChanged =
        function () {
            const input =
                document.getElementById(
                    'marketSearchInput'
                );

            marketState1312.query =
                input
                    ? input.value
                    : '';

            renderListings1312();
        };


    window.marketSetFilter =
        function (filter) {
            marketState1312.filter =
                [
                    'all',
                    'alias',
                    'nft',
                    'gift',
                    'mine'
                ].includes(filter)
                    ? filter
                    : 'all';

            document
                .querySelectorAll(
                    '#marketFilters .market-filter'
                )
                .forEach(
                    (button) => {
                        button.classList.toggle(
                            'active',

                            button
                                .dataset
                                .marketFilter
                            ===
                            marketState1312
                                .filter
                        );
                    }
                );

            renderListings1312();
        };


    window.marketCreateListing =
        async function () {
            const typeEl =
                document.getElementById(
                    'marketAssetType'
                );

            const assetEl =
                document.getElementById(
                    'marketAssetSelect'
                );

            const priceEl =
                document.getElementById(
                    'marketPriceInput'
                );

            const type =
                typeEl
                    ? typeEl.value
                    : 'alias';

            const asset =
                assetEl
                    ? String(
                        assetEl.value
                        || ''
                    ).trim()
                    : '';

            const price =
                priceEl
                    ? Number(
                        priceEl.value
                    )
                    : 0;


            if (!asset) {
                notify1312(
                    type === 'gift'
                        ? 'Выберите NFT подарок'
                        : 'Выберите юзернейм',
                    true
                );

                return;
            }


            if (
                !Number.isSafeInteger(
                    price
                )
                || price < 1
                || price > 1000000000
            ) {
                notify1312(
                    'Укажите целую цену от 1 до 1 000 000 000 nights',
                    true
                );

                return;
            }


            const payload = {
                type,
                price
            };


            if (type === 'gift') {
                payload.giftId =
                    asset;
            } else {
                payload.handle =
                    asset;
            }


            try {
                await request1312(
                    '/api/username-market/list',
                    {
                        method: 'POST',

                        body:
                            JSON.stringify(
                                payload
                            )
                    }
                );

                if (priceEl) {
                    priceEl.value = '';
                }

                notify1312(
                    type === 'gift'
                        ? 'NFT подарок выставлен на маркет'
                        : `@${asset} выставлен на продажу`
                );

                await refreshSelf1312();
                await load1312();

            } catch (error) {
                notify1312(
                    error.message
                    || 'Не удалось создать объявление',
                    true
                );
            }
        };


    window.marketCancelListing =
        async function (listingId) {
            if (!listingId) return;

            try {
                await request1312(
                    '/api/username-market/cancel',
                    {
                        method: 'POST',

                        body:
                            JSON.stringify({
                                listingId
                            })
                    }
                );

                notify1312(
                    'Объявление снято'
                );

                await refreshSelf1312();
                await load1312();

            } catch (error) {
                notify1312(
                    error.message
                    || 'Не удалось снять объявление',
                    true
                );
            }
        };


    window.marketBuyListing =
        async function (listingId) {
            const listing =
                marketState1312
                    .listings
                    .find(
                        (item) =>
                            String(item.id)
                            === String(listingId)
                    );

            if (!listing) {
                notify1312(
                    'Объявление уже недоступно',
                    true
                );

                return;
            }


            const title =
                listing.type === 'gift'
                    ? giftLabel1312(
                        listing.gift
                      )
                    : '@'
                      + String(
                          listing.handle
                          || ''
                      );


            if (
                !window.confirm(
                    `Купить ${title} за ${points1312(listing.price)} nights?`
                )
            ) {
                return;
            }


            try {
                await request1312(
                    '/api/username-market/buy',
                    {
                        method: 'POST',

                        body:
                            JSON.stringify({
                                listingId
                            })
                    }
                );

                notify1312(
                    listing.type === 'gift'
                        ? 'NFT подарок куплен'
                        : `@${listing.handle} куплен`
                );

                await refreshSelf1312();
                await load1312();

                if (
                    typeof window.updateUserPointsDisplay
                    === 'function'
                ) {
                    try {
                        window
                            .updateUserPointsDisplay();
                    } catch (_) {}
                }

            } catch (error) {
                notify1312(
                    error.message
                    || 'Не удалось купить объявление',
                    true
                );

                await load1312();
            }
        };


    function init1312() {
        enhanceMarket1312();
    }


    if (
        document.readyState
        === 'loading'
    ) {
        document.addEventListener(
            'DOMContentLoaded',
            init1312
        );
    } else {
        setTimeout(
            init1312,
            0
        );
    }

})();
