/**
 * Copyright (c) WebDeviAnt Studios.
 *
 * This source file is subject to the Academic Free License 3.0 (AFL-3.0)
 * that is bundled with this package in the file LICENSE.
 * It is also available through the world-wide-web at
 * https://opensource.org/licenses/AFL-3.0
 */

/*
 * Stand the theme's own search suggestions down once ours are up.
 *
 * Inlined into <head> by nitrosearch.php (suppressNativeSearchMarkup), which
 * explains the timing rule: nothing is touched until our panel has
 * demonstrably mounted, so a shop whose search bundle fails to arrive keeps
 * its own suggestions. It lives in a file so tests/js can run it. Plain ES5,
 * because it runs on every storefront page of every theme.
 *
 * Two theme families, two mechanisms:
 *
 * - CLASSIC (and the 1.7/8.x themes built on it). ps_searchbar binds a jQuery
 *   UI autocomplete to the search input, and it has a `destroy` call.
 *
 * - HUMMINGBIRD (PrestaShop 9's default). The theme replaces ps_searchbar's
 *   script with its own: listeners on the same input we use, which POST every
 *   query to the shop's search controller and fill `.js-search-dropdown`.
 *   They are anonymous, so they cannot be removed, and swallowing the input
 *   event would silence our listeners on the same element as well. So while
 *   our panel is mounted, that one request (a POST to the search bar's own
 *   URL, carrying `resultsPerPage`) is answered here with no products, and
 *   the theme hides its own list. It never reaches the shop. Every other
 *   request passes through untouched, and so does this one when our panel is
 *   absent.
 */
(function (w, d) {
    'use strict';

    function ours() {
        return d.querySelector('.nitrosearch-host');
    }

    function absolute(url) {
        var a = d.createElement('a');
        a.href = url;
        return a.href;
    }

    function themeSuggestUrl() {
        var widget = d.querySelector('.js-search-widget[data-search-controller-url]');
        return widget ? absolute(widget.getAttribute('data-search-controller-url')) : null;
    }

    function isThemeSuggestion(resource, init) {
        if (!init || String(init.method || '').toUpperCase() !== 'POST') {
            return false;
        }
        if (typeof w.FormData !== 'function' || !(init.body instanceof w.FormData) || !init.body.has('resultsPerPage')) {
            return false;
        }
        var target = themeSuggestUrl();
        if (!target) {
            return false;
        }
        var url = typeof resource === 'string' ? resource : (resource && resource.url) || String(resource || '');
        return absolute(url) === target;
    }

    var nativeFetch = w.fetch;
    if (typeof nativeFetch === 'function' && typeof w.Response === 'function') {
        w.fetch = function (resource, init) {
            try {
                if (ours() && isThemeSuggestion(resource, init)) {
                    return Promise.resolve(new w.Response('{"products":[]}', {
                        status: 200,
                        headers: { 'Content-Type': 'application/json' }
                    }));
                }
            } catch (e) {
                // On any doubt the request goes out exactly as the page made it.
            }
            return nativeFetch.apply(w, arguments);
        };
    }

    function standDownClassic() {
        var $ = w.jQuery;
        if (!$) {
            return;
        }
        var box = $('#search_widget input[type=text]');
        if (!box.length) {
            return;
        }
        try { box.psBlockSearchAutocomplete('destroy'); return; } catch (e) {}
        try { box.autocomplete('destroy'); } catch (e) {}
    }

    // Anything Hummingbird fetched before our panel mounted is still in its
    // list, and its focus handler re-opens the list whenever that list is
    // non-empty. Empty it as well as hiding it.
    function standDownHummingbird() {
        var i;
        var results = d.querySelectorAll('.js-search-widget .js-search-results');
        for (i = 0; i < results.length; i++) {
            results[i].innerHTML = '';
        }
        var dropdowns = d.querySelectorAll('.js-search-widget .js-search-dropdown');
        for (i = 0; i < dropdowns.length; i++) {
            dropdowns[i].classList.add('d-none');
        }
    }

    function standDown() {
        standDownClassic();
        standDownHummingbird();
    }

    var tries = 0;
    function poll() {
        if (ours()) {
            standDown();
            return;
        }
        if (++tries > 50) {
            return; // ~5s, then give up and leave the theme alone
        }
        setTimeout(poll, 100);
    }

    d.addEventListener('focusin', function (e) {
        var t = e.target;
        if (t && t.closest && t.closest('#search_widget, .js-search-widget')) {
            tries = 0;
            poll();
        }
    }, true);
    d.addEventListener('DOMContentLoaded', function () {
        if (ours()) {
            standDown();
        }
    });
})(window, document);
