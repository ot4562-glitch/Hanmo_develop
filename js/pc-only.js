/* PC 전용 정책: 모바일·태블릿 환경이면 하위 페이지는 PC 이용 안내 페이지로 이동하고,
   메인은 이동 없이 같은 안내를 화면 위에 덮어 보여줍니다. */
(function enforcePcOnly() {
  'use strict';
  const device = window.navigator;
  const ua = String(device.userAgent || '');
  const ipadDesktopMode = /Macintosh/i.test(ua) &&
    device.platform === 'MacIntel' && Number(device.maxTouchPoints) > 1;
  const mobileAgent = /Android|iPhone|iPad|iPod|Windows Phone|IEMobile|BlackBerry|BB10|PlayBook|webOS|Kindle|Silk|Opera Mini|Opera Mobi|Mobi|Tablet/i.test(ua);
  const blocked = device.userAgentData?.mobile === true || mobileAgent || ipadDesktopMode;
  window.HanmoPcOnly = Object.freeze({blocked});
  if (!blocked) return;

  // 안내 페이지는 이 스크립트를 불러오지 않으므로 이동이 반복되지 않습니다.
  const script = document.currentScript;
  const scriptUrl = new URL(script?.src || script?.dataset.hanmoSource || window.location.href, window.location.href);
  const root = new URL('../', scriptUrl);
  const noticeUrl = new URL('html/pc-only.html', root).href;

  // 메인은 이동하지 않고 같은 안내 페이지를 화면 전체에 덮어 보여줍니다.
  // 구글은 스마트폰 기준으로 수집하므로, 이동시키면 메인 대신 noindex 안내 페이지가 수집됩니다.
  const isMain = new URL('./', window.location.href).href === root.href &&
    /(^|\/)(index\.html)?$/i.test(window.location.pathname);
  if (isMain) {
    const style = document.createElement('style');
    style.textContent =
      'html[data-hanmo-pc-only="overlay"], html[data-hanmo-pc-only="overlay"] body { overflow: hidden !important; }' +
      '.hanmoPcOnlyFrame { position: fixed; inset: 0; width: 100%; height: 100%; border: 0;' +
      ' background: #000d18; z-index: 2147483647; }';
    document.head.appendChild(style);
    document.documentElement.setAttribute('data-hanmo-pc-only', 'overlay');
    const showNotice = () => {
      const frame = document.createElement('iframe');
      frame.className = 'hanmoPcOnlyFrame';
      frame.title = 'PC 이용 안내';
      frame.src = noticeUrl;
      document.body.appendChild(frame);
    };
    if (document.body) showNotice();
    else document.addEventListener('DOMContentLoaded', showNotice);
    return;
  }

  document.documentElement.setAttribute('data-hanmo-pc-only', 'blocked');
  // 이동하기 전에 원래 화면이 잠깐 보이거나 조작되지 않도록 숨깁니다.
  const style = document.createElement('style');
  style.textContent = 'html[data-hanmo-pc-only="blocked"] { visibility: hidden !important; }';
  document.head.appendChild(style);
  window.location.replace(noticeUrl);
})();
