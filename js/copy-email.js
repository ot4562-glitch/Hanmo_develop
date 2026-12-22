// data-copy-email 링크를 누르면 메일 앱을 여는 동시에 주소를 복사하고, 누른 링크 바로 위에 짧은 알림을 띄웁니다.
(function () {
  function showToast(message, anchor) {
    var toast = document.querySelector('.hanmo-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'hanmo-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    var rect = anchor.getBoundingClientRect();
    var half = toast.offsetWidth / 2;
    var center = rect.left + rect.width / 2;
    center = Math.min(Math.max(center, half + 8), window.innerWidth - half - 8);
    toast.style.left = center + 'px';
    toast.style.top = (rect.top - 8) + 'px';
    toast.classList.add('is-visible');
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(function () { toast.classList.remove('is-visible'); }, 2200);
  }

  function fallbackCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(area);
    return ok;
  }

  document.addEventListener('click', function (event) {
    var link = event.target.closest('a[data-copy-email]');
    if (!link) return;
    var email = link.getAttribute('data-copy-email');
    var done = function () { showToast('메일 주소(' + email + ')를 복사했어요.', link); };
    var fail = function () {
      if (fallbackCopy(email)) done();
      else showToast('복사하지 못했어요. 주소: ' + email, link);
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(email).then(done, fail);
    } else {
      fail();
    }
  });
})();
