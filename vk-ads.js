(() => {
  'use strict';

  // These intervals belong to the game. The VK client decides which ads it can serve.
  const firstBreakAfter = 120_000;
  const betweenBreaks = 180_000;
  const probeTimeout = 2_000;
  const sessionPrefix = 'turtles.beach.ads.';

  function sessionTime(key, fallback) {
    try {
      const value = Number(sessionStorage.getItem(sessionPrefix + key));
      if (value > 0 && value <= Date.now()) return value;
      sessionStorage.setItem(sessionPrefix + key, String(fallback));
    } catch { /* Storage is optional, including in embedded browsers. */ }
    return fallback;
  }

  function probe(operation) {
    let timer;
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(false), probeTimeout); });
    return Promise.race([operation().catch(() => false), timeout]).finally(() => clearTimeout(timer));
  }

  window.createTurtleAds = function (bridge, { visible, onFullscreen }) {
    const started = sessionTime('started', Date.now());
    let lastFullscreen = sessionTime('lastFullscreen', 0);
    let fullscreen = false, menuOpen = false, menuVisit = 0;
    let bannerRequested = false, closedByPlayer = false;
    let abandon = null, waitUntil = 0;
    try { closedByPlayer = sessionStorage.getItem(sessionPrefix + 'bannerClosed') === '1'; } catch {}

    function recordBreak() {
      lastFullscreen = Date.now();
      try { sessionStorage.setItem(sessionPrefix + 'lastFullscreen', String(lastFullscreen)); } catch {}
    }

    function breakDue() {
      const now = Date.now();
      return now - started >= firstBreakAfter && now - lastFullscreen >= betweenBreaks;
    }

    function eligible(format) {
      return !fullscreen && Date.now() >= waitUntil && visible() &&
        (format === 'reward' || (format === 'interstitial' && breakDue()));
    }

    function available(format) {
      if (!eligible(format)) return Promise.resolve(false);
      return probe(async () => {
        if (!await bridge.supportsAsync('VKWebAppCheckNativeAds') ||
            !await bridge.supportsAsync('VKWebAppShowNativeAds') || !eligible(format)) return false;
        const response = await bridge.send('VKWebAppCheckNativeAds', { ad_format: format });
        return response?.result === true;
      });
    }

    // Only the resolved show request can confirm a reward. A view restore is not a receipt.
    async function present(format) {
      if (!eligible(format)) return false;
      fullscreen = true;
      onFullscreen(true);
      recordBreak();
      // A silent client must not hold the game on the result screen. Only the player
      // leaving this result cancels the wait, so a long legitimate video can still finish.
      const abandoned = new Promise(resolve => {
        abandon = () => { waitUntil = Date.now() + betweenBreaks; resolve(null); };
      });
      try {
        const response = await Promise.race([bridge.send('VKWebAppShowNativeAds', { ad_format: format }), abandoned]);
        return response?.result === true;
      } catch {
        return false;
      } finally {
        abandon = null;
        recordBreak();
        fullscreen = false;
        onFullscreen(false);
        if (menuOpen) tryBanner(menuVisit);
      }
    }

    async function hideBanner() {
      try { await bridge.send('VKWebAppHideBannerAd'); } catch { /* The client can already have closed it. */ }
    }

    async function tryBanner(visit) {
      if (closedByPlayer || fullscreen || Date.now() < waitUntil || bannerRequested || !visible()) return;
      const supported = await probe(async () =>
        await bridge.supportsAsync('VKWebAppShowBannerAd') && await bridge.supportsAsync('VKWebAppHideBannerAd'));
      if (!supported || visit !== menuVisit || !menuOpen || closedByPlayer || bannerRequested || fullscreen || !visible()) return;
      bannerRequested = true;
      try {
        const response = await bridge.send('VKWebAppShowBannerAd', {
          banner_location: 'bottom', layout_type: 'resize', height_type: 'compact', can_close: true
        });
        if (visit === menuVisit) bannerRequested = response?.result === true && !closedByPlayer;
        else if (response?.result === true && !menuOpen && !closedByPlayer) hideBanner();
      } catch {
        if (visit === menuVisit) bannerRequested = false;
      }
    }

    function setMenu(open) {
      if (menuOpen === open) return;
      menuOpen = open;
      menuVisit++;
      if (open) tryBanner(menuVisit);
      else if (bannerRequested) {
        bannerRequested = false;
        hideBanner();
      }
    }

    function bannerClosed() {
      closedByPlayer = true;
      bannerRequested = false;
      try { sessionStorage.setItem(sessionPrefix + 'bannerClosed', '1'); } catch {}
    }

    return { available, present, setMenu, bannerClosed, abandon: () => abandon?.() };
  };
})();
