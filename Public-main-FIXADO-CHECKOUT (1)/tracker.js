/**
 * Analytics Tracker Script (Privacy-First)
 *
 * Based on Umami, adapted for our Collector API.
 * - No cookies
 * - visitorId persisted in localStorage when available
 * - sessionId in memory only (dies with tab)
 * - Respects Do Not Track
 * - Auto-tracks pageviews + SPA navigation
 *
 * Usage:
 * <script defer src="tracker.min.js" data-website-id="UUID" data-host-url="https://collector.example.com"></script>
 */

(function (window) {
  'use strict';

  const screen = window.screen;
  const screenWidth = screen.width;
  const screenHeight = screen.height;
  const navigator = window.navigator;
  const language = navigator.language;
  const doNotTrack = navigator.doNotTrack;
  const location = window.location;
  const document = window.document;
  const history = window.history;

  const hostname = location.hostname;
  const href = location.href;
  const currentScript = document.currentScript;
  const referrer = document.referrer;

  if (!currentScript) return;

  const attr = function (name) {
    return currentScript.getAttribute('data-' + name);
  };

  const websiteId = attr('website-id');
  const hostUrl = attr('host-url') || '';
  const autoTrack = attr('auto-track') !== 'false';
  const respectDnt = attr('do-not-track') === 'true';

  if (!websiteId) {
    console.warn('[Analytics] Missing data-website-id');
    return;
  }

  const endpoint = hostUrl.replace(/\/$/, '') + '/v1/collect';

  const screenRes = screenWidth + 'x' + screenHeight;

  const isDntEnabled = function () {
    const dnt = window.doNotTrack || doNotTrack;
    return dnt === '1' || dnt === 'yes';
  };

  const shouldTrack = function () {
    if (respectDnt && isDntEnabled()) return false;
    return true;
  };

  const generateId = function () {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(
      /[xy]/g,
      function (c) {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
      },
    );
  };

  const visitorStorageKey = 'analytics:visitor_id:' + websiteId;

  const getVisitorId = function () {
    try {
      const storage = window.localStorage;
      if (!storage) {
        return generateId();
      }

      const storedVisitorId = storage.getItem(visitorStorageKey);
      if (storedVisitorId) {
        return storedVisitorId;
      }

      const newVisitorId = generateId();
      storage.setItem(visitorStorageKey, newVisitorId);
      return newVisitorId;
    } catch (e) {
      return generateId();
    }
  };

  const visitorId = getVisitorId();
  const sessionId = generateId();

  let currentUrl = href;
  let currentReferrer = referrer;
  let currentTitle = document.title;
  let pageStartAt = Date.now();
  let pageCount = 0;
  let pageFinalized = false;

  const resolveNextUrl = function (url) {
    try {
      return new URL(url.toString(), location.href).toString();
    } catch (e) {
      return url ? url.toString() : location.href;
    }
  };

  const getPageDurationSeconds = function () {
    const elapsedMs = Date.now() - pageStartAt;
    return Math.max(0, Math.round(elapsedMs / 1000));
  };

  const buildPayload = function (isExit) {
    return {
      public_site_id: websiteId,
      visitor_id: visitorId,
      session_id: sessionId,
      duration: isExit ? getPageDurationSeconds() : 0,
      page_count: pageCount,
      is_exit: !!isExit,
      url: currentUrl,
      referrer: currentReferrer || undefined,
      hostname: hostname,
      title: currentTitle,
      screen: screenRes,
      language: language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      timestamp: Math.floor(pageStartAt / 1000),
    };
  };

  const sendPayload = function (payload, useBeacon) {
    const body = JSON.stringify(payload);

    if (useBeacon && navigator.sendBeacon) {
      try {
        const jsonBlob = new window.Blob([body], {
          type: 'application/json',
        });
        if (navigator.sendBeacon(endpoint, jsonBlob)) {
          return;
        }
      } catch (e) {}
    }

    try {
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
        credentials: 'omit',
        keepalive: true,
      });
    } catch (e) {}
  };

  const sendEvent = function (options) {
    if (!shouldTrack()) return;

    const isExit = !!(options && options.isExit);
    if (options && options.incrementPageCount) {
      pageCount += 1;
    }

    sendPayload(buildPayload(isExit), !!(options && options.useBeacon));
  };

  const finalizeCurrentPage = function (useBeacon) {
    if (pageFinalized) return;
    sendEvent({ isExit: true, useBeacon: !!useBeacon });
    pageFinalized = true;
  };

  const startNextPage = function (nextUrl) {
    currentReferrer = currentUrl;
    currentUrl = nextUrl;
    currentTitle = document.title;
    pageStartAt = Date.now();
    pageFinalized = false;
  };

  const handleNavigation = function (_data, _unused, url) {
    if (!url) return;

    const nextUrl = resolveNextUrl(url);
    if (!nextUrl || nextUrl === currentUrl) return;

    finalizeCurrentPage(false);
    startNextPage(nextUrl);
    sendEvent({ incrementPageCount: true });
  };

  const watchTitle = function () {
    const titleElement = document.querySelector('head > title');
    if (titleElement && window.MutationObserver) {
      const observer = new window.MutationObserver(function () {
        currentTitle = document.title;
      });
      observer.observe(titleElement, {
        subtree: true,
        characterData: true,
        childList: true,
      });
    }
  };

  const patchHistory = function () {
    const pushState = history.pushState;
    const replaceState = history.replaceState;

    history.pushState = function () {
      handleNavigation.apply(null, arguments);
      return pushState.apply(history, arguments);
    };

    history.replaceState = function () {
      handleNavigation.apply(null, arguments);
      return replaceState.apply(history, arguments);
    };
  };

  const init = function () {
    if (!autoTrack) return;

    sendEvent({ incrementPageCount: true });
    patchHistory();
    watchTitle();

    window.addEventListener('popstate', function () {
      const nextUrl = location.href;
      if (!nextUrl || nextUrl === currentUrl) return;

      finalizeCurrentPage(false);
      startNextPage(nextUrl);
      sendEvent({ incrementPageCount: true });
    });

    const finalizeAndSend = function () {
      finalizeCurrentPage(true);
    };

    window.addEventListener('pagehide', finalizeAndSend);
    window.addEventListener('beforeunload', finalizeAndSend);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        finalizeAndSend();
      }
    });
  };

  window.analytics = {
    track: function () {
      sendEvent({ incrementPageCount: true });
    },
  };

  if (document.readyState === 'complete') {
    init();
  } else {
    document.addEventListener('readystatechange', function () {
      if (document.readyState === 'complete') init();
    });
  }
})(window);
