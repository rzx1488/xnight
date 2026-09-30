(() => {
    'use strict';

    let openGiftContext1313 = null;
    let originalOpenGiftDetails1313 = null;


    function currentGift1313(
        giftId
    ) {
        let me = null;

        try {
            me =
                typeof getFreshActiveUser
                === 'function'
                    ? getFreshActiveUser()
                    : (
                        typeof getActiveSession
                        === 'function'
                            ? getActiveSession()
                            : null
                      );
        } catch (_) {}


        if (
            !me
            || !Array.isArray(
                me.receivedGifts
            )
        ) {
            return null;
        }


        return (
            me.receivedGifts.find(
                (gift) =>
                    String(
                        gift
                        && gift.id
                        || ''
                    )
                    ===
                    String(
                        giftId
                        || ''
                    )
            )
            || null
        );
    }


    function ensureSellModal1313() {
        let modal =
            document.getElementById(
                'marketGiftSellModal1313'
            );

        if (modal) {
            return modal;
        }


        modal =
            document.createElement(
                'div'
            );

        modal.id =
            'marketGiftSellModal1313';

        modal.className =
            'market-gift-sell-overlay1313';


        modal.innerHTML = `
            <div
                class="market-gift-sell-card1313"
                role="dialog"
                aria-modal="true"
                aria-labelledby="marketGiftSellTitle1313">

                <button
                    type="button"
                    class="market-gift-sell-close1313"
                    id="marketGiftSellClose1313"
                    aria-label="Закрыть">
                    ×
                </button>

                <div
                    class="market-gift-sell-kicker1313">
                    NFT Подарок
                </div>

                <div
                    class="market-gift-sell-title1313"
                    id="marketGiftSellTitle1313">
                    Выставить на маркет
                </div>

                <div
                    class="market-gift-sell-name1313"
                    id="marketGiftSellName1313">
                </div>

                <label
                    class="market-gift-sell-label1313"
                    for="marketGiftSellPrice1313">
                    Цена продажи
                </label>

                <div
                    class="market-gift-sell-price-wrap1313">

                    <input
                        id="marketGiftSellPrice1313"
                        type="number"
                        inputmode="numeric"
                        min="1"
                        max="1000000000"
                        step="1"
                        placeholder="100">

                    <span>
                        nights
                    </span>
                </div>

                <div
                    class="market-gift-sell-actions1313">

                    <button
                        type="button"
                        class="market-gift-sell-secondary1313"
                        id="marketGiftSellCancel1313">
                        Отмена
                    </button>

                    <button
                        type="button"
                        class="market-gift-sell-primary1313"
                        id="marketGiftSellSubmit1313">
                        Выставить
                    </button>
                </div>

            </div>
        `;


        document.body.appendChild(
            modal
        );


        const close =
            () => {
                modal.classList.remove(
                    'show'
                );

                setTimeout(
                    () => {
                        if (
                            !modal.classList
                                .contains('show')
                        ) {
                            modal.style.display =
                                'none';
                        }
                    },
                    160
                );
            };


        document
            .getElementById(
                'marketGiftSellClose1313'
            )
            .onclick =
                close;


        document
            .getElementById(
                'marketGiftSellCancel1313'
            )
            .onclick =
                close;


        modal.addEventListener(
            'click',
            (event) => {
                if (
                    event.target === modal
                ) {
                    close();
                }
            }
        );


        document
            .getElementById(
                'marketGiftSellSubmit1313'
            )
            .onclick =
                async () => {
                    const ctx =
                        openGiftContext1313;

                    if (
                        !ctx
                        || !ctx.giftId
                    ) {
                        return;
                    }


                    const input =
                        document
                            .getElementById(
                                'marketGiftSellPrice1313'
                            );

                    const price =
                        Number(
                            input
                            && input.value
                        );


                    if (
                        !Number.isSafeInteger(
                            price
                        )
                        || price < 1
                        || price > 1000000000
                    ) {
                        if (
                            typeof showCustomMessage
                            === 'function'
                        ) {
                            showCustomMessage(
                                'Укажите целую цену от 1 до 1 000 000 000 nights',
                                true
                            );
                        }

                        return;
                    }


                    const submit =
                        document
                            .getElementById(
                                'marketGiftSellSubmit1313'
                            );

                    if (submit) {
                        submit.disabled =
                            true;
                    }


                    try {
                        const response =
                            await fetch(
                                '/api/username-market/list',
                                {
                                    method:
                                        'POST',

                                    headers: {
                                        'Content-Type':
                                            'application/json'
                                    },

                                    body:
                                        JSON.stringify({
                                            type:
                                                'gift',

                                            giftId:
                                                ctx.giftId,

                                            price
                                        })
                                }
                            );


                        let data = {};

                        try {
                            data =
                                await response
                                    .json();
                        } catch (_) {}


                        if (
                            !response.ok
                            || !data.success
                        ) {
                            throw new Error(
                                data.error
                                || data.message
                                || `Ошибка сервера (${response.status})`
                            );
                        }


                        close();


                        if (
                            ctx.sourceModal
                        ) {
                            ctx.sourceModal
                                .classList
                                .remove('show');

                            ctx.sourceModal
                                .style
                                .display =
                                    'none';
                        }


                        if (
                            typeof window
                                .v1304RefreshSelfFromServer
                            === 'function'
                        ) {
                            try {
                                await window
                                    .v1304RefreshSelfFromServer();
                            } catch (_) {}
                        }


                        if (
                            typeof renderProfileView
                            === 'function'
                        ) {
                            try {
                                renderProfileView();
                            } catch (_) {}
                        }


                        if (
                            typeof showCustomMessage
                            === 'function'
                        ) {
                            showCustomMessage(
                                'NFT подарок выставлен на маркет'
                            );
                        }

                    } catch (error) {
                        if (
                            typeof showCustomMessage
                            === 'function'
                        ) {
                            showCustomMessage(
                                error.message
                                || 'Не удалось выставить NFT подарок',
                                true
                            );
                        }

                    } finally {
                        if (submit) {
                            submit.disabled =
                                false;
                        }
                    }
                };


        return modal;
    }


    function openSellModal1313(
        ctx
    ) {
        const gift =
            currentGift1313(
                ctx
                && ctx.giftId
            );


        /*
         * Sell from profile only for
         * upgraded / collectible NFT gifts.
         */
        if (
            !gift
            || !gift.upgrade
        ) {
            return;
        }


        openGiftContext1313 = {
            ...ctx,
            gift
        };


        const modal =
            ensureSellModal1313();


        let title =
            String(
                gift.upgrade.title
                || gift.name
                || 'NFT Подарок'
            );


        const number =
            gift.upgrade.number;


        if (
            number != null
            && !title.includes(
                `#${number}`
            )
        ) {
            title +=
                ` #${number}`;
        }


        if (
            gift.upgrade.model
            && gift.upgrade.model.name
        ) {
            title +=
                ` · ${gift.upgrade.model.name}`;
        }


        const name =
            document.getElementById(
                'marketGiftSellName1313'
            );

        if (name) {
            name.textContent =
                title;
        }


        const input =
            document.getElementById(
                'marketGiftSellPrice1313'
            );

        if (input) {
            input.value = '';

            setTimeout(
                () => input.focus(),
                30
            );
        }


        modal.style.display =
            'flex';


        requestAnimationFrame(
            () =>
                modal.classList.add(
                    'show'
                )
        );
    }


    function findVisibleGiftModal1313() {
        const candidates =
            Array.from(
                document.querySelectorAll(
                    '.modal-overlay, [class*="modal"]'
                )
            );


        return (
            candidates.find(
                (element) => {
                    if (
                        !element
                        || element.id
                        ===
                        'marketGiftSellModal1313'
                    ) {
                        return false;
                    }


                    const style =
                        getComputedStyle(
                            element
                        );


                    if (
                        style.display
                        === 'none'
                        || style.visibility
                        === 'hidden'
                    ) {
                        return false;
                    }


                    return Array.from(
                        element.querySelectorAll(
                            'button, [onclick], [role="button"]'
                        )
                    ).some(
                        (node) =>
                            String(
                                node.textContent
                                || ''
                            ).trim()
                            === 'Продать'
                    );
                }
            )
            || null
        );
    }


    function wireCurrentGiftSell1313(
        giftId
    ) {
        const gift =
            currentGift1313(
                giftId
            );


        if (
            !gift
            || !gift.upgrade
        ) {
            return;
        }


        const modal =
            findVisibleGiftModal1313();


        if (!modal) {
            return;
        }


        const sellControl =
            Array.from(
                modal.querySelectorAll(
                    'button, [onclick], [role="button"]'
                )
            ).find(
                (node) =>
                    String(
                        node.textContent
                        || ''
                    ).trim()
                    === 'Продать'
            );


        if (
            !sellControl
            || sellControl
                .dataset
                .xnightMarketSell1313
                === '1'
        ) {
            return;
        }


        sellControl
            .dataset
            .xnightMarketSell1313 =
                '1';


        sellControl.addEventListener(
            'click',
            (event) => {
                event.preventDefault();

                event.stopPropagation();

                event.stopImmediatePropagation();


                openSellModal1313({
                    giftId,

                    sourceModal:
                        modal
                });
            },
            true
        );
    }


    function installOpenWrapper1313() {
        if (
            typeof window
                .openGiftDetailsModal
            !== 'function'
        ) {
            return;
        }


        if (
            window
                .openGiftDetailsModal
                .__xnightMarketSell1313
        ) {
            return;
        }


        originalOpenGiftDetails1313 =
            window.openGiftDetailsModal;


        const wrapped =
            function (
                giftId
            ) {
                const result =
                    originalOpenGiftDetails1313
                        .apply(
                            this,
                            arguments
                        );


                setTimeout(
                    () =>
                        wireCurrentGiftSell1313(
                            giftId
                        ),
                    0
                );


                setTimeout(
                    () =>
                        wireCurrentGiftSell1313(
                            giftId
                        ),
                    80
                );


                setTimeout(
                    () =>
                        wireCurrentGiftSell1313(
                            giftId
                        ),
                    250
                );


                return result;
            };


        wrapped.__xnightMarketSell1313 =
            true;


        window.openGiftDetailsModal =
            wrapped;
    }


    installOpenWrapper1313();

    setTimeout(
        installOpenWrapper1313,
        0
    );

    setTimeout(
        installOpenWrapper1313,
        500
    );

})();
