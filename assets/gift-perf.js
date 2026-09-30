/**
 * Gift animation budget.
 *
 * Gift stickers are Lottie animations; chats, the profile and the gift modals
 * mount them as looping players. Nothing used to stop a player that scrolled
 * out of view or sat in a background tab, so a chat with dozens of gifts kept
 * dozens of animations running at once — the lag people saw "everywhere".
 *
 * This watches every <lottie-player> on the page: a player that is off screen
 * (or the whole tab is hidden) is paused, and resumed once it is visible again.
 * Only players this module paused are resumed, so hover-driven and one-shot
 * animations keep their own behaviour.
 */
(() => {
    'use strict';

    if (!('IntersectionObserver' in window)) return;

    const playing = (p) => {
        try { return p.currentState === 'playing'; } catch (_) { return false; }
    };

    function pause(p) {
        if (!playing(p)) return;
        p.__giftPerfPaused = true;
        try { p.pause(); } catch (_) { /* not a player yet */ }
    }

    function resume(p) {
        if (!p.__giftPerfPaused) return;
        p.__giftPerfPaused = false;
        try { p.play(); } catch (_) { /* removed meanwhile */ }
    }

    const io = new IntersectionObserver((entries) => {
        for (const e of entries) {
            const p = e.target;
            p.__giftPerfVisible = e.isIntersecting;
            if (e.isIntersecting && document.visibilityState === 'visible') resume(p);
            else pause(p);
        }
    }, { rootMargin: '120px' });

    function watch(p) {
        if (p.__giftPerfWatched) return;
        p.__giftPerfWatched = true;
        // An autoplay player starts after it was first observed; catch that
        // moment too, so an animation mounted off screen never runs.
        const onStart = () => {
            setTimeout(() => {
                if (p.__giftPerfVisible === false || document.visibilityState !== 'visible') pause(p);
            }, 0);
        };
        ['play', 'ready', 'load'].forEach((ev) => p.addEventListener(ev, onStart));
        io.observe(p);
    }

    function scan(node) {
        if (!node || node.nodeType !== 1) return;
        if (node.tagName === 'LOTTIE-PLAYER') { watch(node); return; }
        if (node.firstElementChild) node.querySelectorAll('lottie-player').forEach(watch);
    }

    document.querySelectorAll('lottie-player').forEach(watch);
    new MutationObserver((records) => {
        for (const r of records) for (const n of r.addedNodes) scan(n);
    }).observe(document.documentElement, { childList: true, subtree: true });

    document.addEventListener('visibilitychange', () => {
        const hidden = document.visibilityState !== 'visible';
        document.querySelectorAll('lottie-player').forEach((p) => {
            if (hidden) pause(p);
            else if (p.__giftPerfVisible) resume(p);
        });
    });
})();
