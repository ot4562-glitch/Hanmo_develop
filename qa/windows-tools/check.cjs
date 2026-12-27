// PC 도구 세 화면의 자동 점검(임시 브랜치 전용). 합성 입력만 사용하며 제품 코드를 바꾸지 않습니다.
// 사용: node qa/windows-tools/check.cjs <chrome|msedge|chromium> <d|r|s|c> [기준 주소]
const {chromium} = require('playwright');
const {spawn} = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const [channel, group, base = 'https://ot4562-glitch.github.io/Hanmo_develop/'] = process.argv.slice(2);
const launch = {headless: process.env.QA_HEADLESS === '1', ...(channel === 'chromium' ? {} : {channel})};
const URLS = {d: base + 'html/readiness.html', r: base + 'html/reaction-test.html', s: base + 'html/strategy-lab.html'};
const wait = ms => new Promise(r => setTimeout(r, ms));
const results = [], extra = {};
let browser;
const need = (ok, message) => { if (!ok) throw new Error(message); };
const text = (p, id) => p.textContent('#' + id);

/** 항목마다 새 프로필을 쓰고 페이지 오류를 함께 기록합니다. */
async function check(id, run, {profile = false, viewport = {width: 1440, height: 900}, scale} = {}) {
  const context = await browser.newContext({viewport, ...(scale ? {deviceScaleFactor: scale} : {})});
  if (profile) await context.addInitScript(() => localStorage.getItem('hanmo.reaction.profile.v1') ||
    localStorage.setItem('hanmo.reaction.profile.v1', JSON.stringify({version: 1, medianMs: 250, p90Ms: 300, variationMs: 50, count: 8, measuredAt: Date.now() - 1000})));
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(45000);
  try {
    const detail = await run(page, context);
    need(!errors.length, '페이지 오류: ' + errors.join(' / '));
    results.push({id, ok: true, detail});
  } catch (e) { results.push({id, ok: false, detail: String(e.message).slice(0, 600)}); }
  await context.close();
}
const shown = (p, id) => p.waitForSelector('#' + id + ':not([hidden])');
async function diagnose(p) { await p.click('#readiness-start'); await shown(p, 'readiness-result'); }
async function go(p) { await p.waitForSelector('#reaction-target[data-phase=go]', {timeout: 8000}); await wait(120); }
/** 한 번의 입력이 정확히 한 표본으로만 집계되는지 확인하며 n회 측정합니다. */
async function react(p, act, n = 8, start = () => p.click('#reaction-start')) {
  await start();
  for (let i = 0; i < n; i++) {
    await go(p);
    need(await text(p, 'reaction-count') === (i + 1) + ' / 8', '횟수 표시 ' + await text(p, 'reaction-count'));
    await act();
    await p.waitForSelector('#reaction-target[data-phase=break]', {timeout: 3000});
    need((await text(p, 'reaction-status')).endsWith('남은 횟수 ' + (7 - i)), '남은 횟수: ' + await text(p, 'reaction-status'));
  }
  if (n === 8) await shown(p, 'reaction-result');
}
const report = async p => { const t = await text(p, 'reaction-report'); need(/^저장된 사용자님의 반응속도는 중앙값 \d+ms예요\.$/.test(t), t); return t; };
async function strategyRun(p) { await p.click('#strategy-run'); await shown(p, 'strategy-result'); }
const cell = (p, id, name, value) => p.fill(`[aria-label="${id} ${name}"]`, String(value));
async function heavy(p) {
  while (!await p.isDisabled('#strategy-add')) await p.click('#strategy-add');
  for (const x of 'ABCDEFGH') { await cell(p, x, '정원', 100); await cell(p, x, '경쟁자', 200); }
}

/** Playwright의 상시 활성 탭 모사 없이 실제 탭 전환을 확인하기 위한 최소 CDP 연결입니다. */
async function realTabs(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-tab-')), port = 9300 + Math.floor(Math.random() * 600);
  const exe = channel === 'chromium' ? chromium.executablePath() : {
    chrome: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    msedge: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}[channel];
  const child = spawn(exe, ['--remote-debugging-port=' + port, '--user-data-dir=' + dir, '--no-first-run', '--no-default-browser-check',
    ...(launch.headless ? ['--headless=new'] : []), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], {stdio: 'ignore'});
  const api = (route, method = 'GET') => fetch(`http://127.0.0.1:${port}/json/${route}`, {method});
  try {
    for (let i = 0; ; i++) { try { await api('version'); break; } catch (e) { if (i > 60) throw e; await wait(500); } }
    const open = async url => {
      const target = await (await api('new?' + encodeURIComponent(url), 'PUT')).json();
      const ws = new WebSocket(target.webSocketDebuggerUrl); let id = 0; const pending = new Map();
      ws.onmessage = m => { const r = JSON.parse(m.data); pending.get(r.id)?.(r); };
      await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
      const js = async expression => {
        const r = await new Promise(ok => { pending.set(++id, ok); ws.send(JSON.stringify({id, method: 'Runtime.evaluate', params: {expression, userGesture: true}})); });
        if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
        return r.result?.result?.value;
      };
      const until = async (expression, ms = 15000) => { const end = Date.now() + ms; while (!await js(expression)) { if (Date.now() > end) throw new Error('시간 초과: ' + expression); await wait(30); } };
      return {js, until, activate: () => api('activate/' + target.id), close: () => ws.close()};
    };
    return await run(open);
  } finally {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {stdio: 'ignore'}); else child.kill('SIGKILL');
  }
}
async function rawCheck(id, run) {
  try { results.push({id, ok: true, detail: await realTabs(run)}); }
  catch (e) { results.push({id, ok: false, detail: String(e.message).slice(0, 600)}); }
}
const T = id => `document.getElementById('${id}').textContent`;

/** 보이는 조작 요소를 모두 스크롤해 가운데 지점이 다른 요소에 가려지지 않는지 봅니다. */
const reachable = p => p.evaluate(() => {
  const bad = [];
  for (const e of document.querySelectorAll('main button,main input,main summary,main a,main tbody tr:last-child td')) {
    if (e.disabled || !e.checkVisibility({checkVisibilityCSS: true, checkOpacity: true})) continue;
    e.scrollIntoView({block: 'center', inline: 'center'});
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
    if (!hit || !(e.contains(hit) || hit.contains(e))) bad.push((e.id || e.getAttribute('aria-label') || e.textContent.trim().slice(0, 20)) + ' ← ' + (hit ? hit.tagName + '.' + hit.className : '화면 밖'));
  }
  const over = document.documentElement.scrollWidth - innerWidth;
  if (over > 1) bad.push('가로 넘침 ' + over + 'px');
  return bad;
});
async function layouts(p) {
  const bad = [], look = async name => { for (const b of await reachable(p)) bad.push(name + ': ' + b); };
  await p.goto(URLS.d); await look('진단 입력'); await diagnose(p); await look('진단 결과');
  await p.click('#readiness-grade-criteria summary'); await look('등급 기준');
  await p.goto(URLS.r); await look('반응 화면'); await p.click('#reaction-start'); await look('반응 측정 중');
  await p.goto(URLS.s); await look('전략 입력'); await heavy(p); await look('전략 입력 8과목');
  await strategyRun(p); await look('전략 결과');
  await p.click('#strategy-assumptions summary'); await look('가정 보기');
  await p.click('#strategy-formulas summary'); await look('수식 보기');
  need(!bad.length, bad.join(' | '));
}
async function tabTo(p, selector, limit = 80) {
  for (let i = 0; i < limit; i++) {
    await p.keyboard.press('Tab');
    const at = await p.evaluate(q => {
      const e = document.activeElement, s = getComputedStyle(e);
      return {hit: e.matches(q), name: e.id || e.textContent.trim().slice(0, 20), ring: (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'};
    }, selector);
    if (at.hit) { need(at.ring, '포커스 표시 없음: ' + at.name); return; }
  }
  throw new Error('Tab으로 도달하지 못함: ' + selector);
}

const groups = {
  async d() {
    await check('d1', async p => {
      await p.goto(URLS.d); await diagnose(p);
      const grades = await p.$$eval('[data-metric-grade]', a => a.map(x => x.dataset.metricGrade + ':' + x.textContent));
      need(grades.length === 10 && grades.every(g => /:[ABCDF—]$/.test(g)), grades.join());
      const failed = await text(p, 'readiness-error-value'); need(failed.startsWith('0/7회 실패'), failed);
      extra.fps = await text(p, 'readiness-frame-value');
      return grades.join(' ') + ' · ' + extra.fps + ' · 응답 ' + await text(p, 'readiness-latency-value') + ' · 다운로드 ' + await text(p, 'readiness-speed-value') + ' · ' + failed;
    });
    await check('d2', async p => {
      const all = []; p.on('request', r => all.push([r.method(), new URL(r.url())]));
      await p.goto(URLS.d); await diagnose(p);
      const probes = all.filter(([, u]) => u.searchParams.has('probe')), count = m => probes.filter(x => x[0] === m).length;
      need(count('HEAD') === 5 && count('GET') === 2 && probes.length === 7, 'HEAD ' + count('HEAD') + ', GET ' + count('GET'));
      const hosts = [...new Set(all.map(([, u]) => u.host))];
      need(hosts.length === 1 && hosts[0] === new URL(base).host, '요청 호스트: ' + hosts.join());
      return 'HEAD 5, GET 2 · 전체 요청 호스트 ' + hosts.join();
    });
    await check('d3', async p => {
      let probes = 0; p.on('request', r => { if (r.url().includes('probe=')) probes++; });
      await p.goto(URLS.d); await p.uncheck('#readiness-network'); await diagnose(p);
      const v = await Promise.all(['latency', 'jitter', 'speed', 'error'].map(k => text(p, 'readiness-' + k + '-value')));
      need(v.every(x => x.trim() === '미측정') && probes === 0, v.join() + ' / 요청 ' + probes); return '네 항목 미측정, 요청 0개';
    });
    await check('d4', async p => {
      await p.goto(URLS.d); await p.click('#readiness-start'); await wait(700); await p.click('#readiness-cancel'); await wait(200);
      const s = await text(p, 'readiness-status'); need(s === '사용자가 진단을 취소했어요.', s);
      need(await p.isHidden('#readiness-result'), '취소 뒤 결과 표시'); await diagnose(p); return s + ' 다시 시작 가능';
    });
    await rawCheck('d5', async open => {
      const a = await open(URLS.d); await a.until(`location.href===${JSON.stringify(URLS.d)}&&document.readyState==='complete'`); await wait(500);
      await a.js(`document.getElementById('readiness-start').click()`); await wait(1000);
      const b = await open('about:blank'); await b.activate(); await a.until('document.hidden', 5000); await wait(500); await a.activate(); await wait(5000);
      const s = await a.js(T('readiness-status')); need(s === '탭이 숨겨져 측정이 중단되었어요.', s);
      need(await a.js(`document.getElementById('readiness-result').hidden`), '결과가 표시됨'); return s;
    });
    await check('d6', async (p, c) => {
      await p.goto(URLS.d); await c.setOffline(true); await diagnose(p);
      const s = await text(p, 'readiness-error-value'), g = await p.textContent('[data-metric-grade=error]');
      need(s.startsWith('7/7회 실패') && g === 'F', s + ' ' + g);
      await c.setOffline(false); await p.click('#readiness-back'); await diagnose(p);
      const again = await text(p, 'readiness-error-value'); need(again.startsWith('0/7'), '복구 뒤 ' + again); return s + ', F · 복구 뒤 ' + again;
    });
  },
  async r() {
    await check('r1', async p => { await p.goto(URLS.r); await react(p, () => p.click('#reaction-target')); return report(p); });
    await check('r2', async p => { await p.goto(URLS.r); const y = await p.evaluate(() => scrollY); await react(p, () => p.keyboard.press('Space')); need(await p.evaluate(() => scrollY) === y, '화면이 스크롤됨'); return report(p); });
    await check('r3+r8', async p => {
      await p.goto(URLS.r); await react(p, () => p.keyboard.press('Enter')); await wait(1500);
      need(await p.getAttribute('#reaction-target', 'data-phase') === 'idle', '끝난 뒤 저절로 시작됨');
      const before = await report(p); await p.reload(); need(await report(p) === before, '새로고침 뒤 값이 다름'); return before + ' 새로고침 뒤 유지';
    });
    await check('r4', async p => {
      await p.goto(URLS.r); await react(p, () => p.keyboard.press('Space'), 2); await p.waitForSelector('#reaction-target[data-phase=waiting]'); await p.keyboard.press('Space');
      const s = await text(p, 'reaction-status'), n = await text(p, 'reaction-count'); need(s === '너무 빨리 눌렀어요. 다시 시작하세요.' && n === '0 / 8', s + n); return s + ' ' + n;
    });
    await rawCheck('r5', async open => {
      const a = await open(URLS.r); await a.until(`location.href===${JSON.stringify(URLS.r)}&&document.readyState==='complete'`); await wait(500);
      await a.js(`document.getElementById('reaction-start').click()`);
      for (let i = 0; i < 2; i++) { await a.until(`document.getElementById('reaction-target').dataset.phase==='go'`); await wait(150); await a.js(`document.getElementById('reaction-target').click()`); await wait(100); }
      need((await a.js(T('reaction-status'))).endsWith('남은 횟수 6'), await a.js(T('reaction-status')));
      const b = await open('about:blank'); await b.activate(); await a.until('document.hidden', 5000); await wait(500); await a.activate(); await wait(500);
      const s = await a.js(T('reaction-status')), n = await a.js(T('reaction-count')); need(s === '탭이 숨겨져 결과를 폐기했어요. 다시 측정하세요.' && n === '0 / 8', s + n); return s + ' ' + n;
    });
    await check('r6', async p => {
      await p.goto(URLS.r); await p.click('#reaction-start'); await go(p); await wait(3100); await p.keyboard.press('Space');
      const s = await text(p, 'reaction-status'); need(s.startsWith('반응시간이 유효 범위를 벗어났어요.'), s); return s;
    });
    await check('r7', async p => {
      await p.goto(URLS.r); await p.click('#reaction-start'); await go(p); await p.click('#reaction-target', {button: 'right'}); await wait(200);
      need(await p.getAttribute('#reaction-target', 'data-phase') === 'go', '오른쪽 클릭이 집계됨');
      await p.keyboard.press('Escape'); await p.click('#reaction-reset'); const s = await text(p, 'reaction-status'); need(s === '테스트가 취소되었어요.', s); return s;
    });
    // 브라우저 설정으로 사이트 저장을 차단한 별도 프로필
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-block-')); fs.mkdirSync(path.join(dir, 'Default'));
    fs.writeFileSync(path.join(dir, 'Default', 'Preferences'), JSON.stringify({profile: {default_content_setting_values: {cookies: 2}}}));
    const c = await chromium.launchPersistentContext(dir, launch);
    try {
      const p = c.pages()[0] || await c.newPage(), errors = []; p.on('pageerror', e => errors.push(e.message)); await p.goto(URLS.r);
      const blocked = await p.evaluate(() => { try { localStorage.length; return false; } catch { return true; } });
      if (!blocked) results.push({id: 'r9', ok: null, detail: '이 환경에서 저장 차단을 적용하지 못함'});
      else {
        await react(p, () => p.keyboard.press('Space')); const s = await text(p, 'reaction-status');
        results.push({id: 'r9', ok: s === '브라우저에 이번 반응속도 결과를 저장하지 못했어요.' && !errors.length, detail: s + ' / ' + await text(p, 'reaction-report') + ' / 페이지 오류 ' + (errors.join(' / ') || '없음')});
      }
    } catch (e) { results.push({id: 'r9', ok: false, detail: e.message.slice(0, 600)}); }
    await c.close();
  },
  async s() {
    await check('s1', async p => { await p.goto(URLS.s); await p.click('#strategy-run'); const s = await text(p, 'strategy-status'); need(s === '반응속도 테스트를 먼저 완료해야 전략을 계산할 수 있어요.', s); return s; });
    await check('s2', async p => {
      await p.goto(URLS.s); await strategyRun(p); const info = await text(p, 'strategy-run-info'), n = await p.$$eval('#strategy-order li', a => a.length);
      need(n === 3 && info.includes('1,000회') && info.includes('실제 수강신청 예측 아님'), n + info); return '전체 ' + await text(p, 'strategy-overall-value') + ' · ' + info;
    }, {profile: true});
    await check('s3', async p => {
      await p.goto(URLS.s); for (const x of 'ABC') await cell(p, x, '정원', 51); await strategyRun(p);
      const v = await text(p, 'strategy-overall-value') + ' ' + await text(p, 'strategy-sampling'); need(v === '100% 모든 과목의 정원이 경쟁자보다 많음', v); return v;
    }, {profile: true});
    await check('s4', async p => {
      await p.goto(URLS.s); await cell(p, 'B', '중요 순위', 1); await p.click('#strategy-run'); const s = await text(p, 'strategy-status'); need(s.includes('중복 없이'), s);
      await cell(p, 'B', '중요 순위', 2); await cell(p, 'A', '정원', 301); await p.click('#strategy-run'); await wait(500);
      const m = await p.$eval('[aria-label="A 정원"]', e => e.validity.rangeOverflow && e.validationMessage); need(m, '301이 거부되지 않음'); need(await p.isHidden('#strategy-result'), '계산됨'); return s + ' / ' + m;
    }, {profile: true});
    await check('s5', async p => {
      await p.goto(URLS.s); await heavy(p); const n = await p.$$eval('#strategy-courses tr', a => a.length); need(n === 8, '최대 ' + n);
      for (let i = 0; i < 6; i++) await p.click('#strategy-courses tr:last-child button'); need(await p.$$eval('#strategy-courses button', a => a.length === 2 && a.every(b => b.disabled)), '2개에서 삭제 가능'); return '8개에서 추가 꺼짐, 2개에서 삭제 꺼짐';
    }, {profile: true});
    await check('s6', async p => {
      await p.goto(URLS.s); await heavy(p); await p.click('#strategy-run'); await wait(200); await p.click('#strategy-cancel'); await wait(300);
      const s = await text(p, 'strategy-status'), kept = await p.$$eval('[data-field=capacity]', a => a.length === 8 && a.every(x => x.value === '100')); need(s === '계산을 취소했어요.' && kept, s + kept); return s + ' 입력 유지';
    }, {profile: true});
    await check('s7', async p => {
      await p.goto(URLS.s); await heavy(p);
      await p.evaluate(() => { window.qaGap = 0; let last = performance.now(); setInterval(() => { const n = performance.now(); window.qaGap = Math.max(window.qaGap, n - last); last = n; }, 20); });
      const t = Date.now(); await strategyRun(p); const sec = ((Date.now() - t) / 1000).toFixed(1), gap = Math.round(await p.evaluate(() => window.qaGap)); need(gap < 500, '화면 멈춤 ' + gap + 'ms'); return sec + '초, 화면 최대 멈춤 ' + gap + 'ms';
    }, {profile: true});
    await check('s8', async p => {
      await p.goto(URLS.s); await strategyRun(p); await p.click('#strategy-formulas summary'); const out = [];
      for (const w of [400, 800, 1200]) {
        await p.setViewportSize({width: w, height: 900}); await wait(300);
        const r = await p.$$eval('.strategy-math-line math', a => ({n: a.length, cut: a.map((m, i) => { const box = m.closest('.strategy-formula-body').getBoundingClientRect(); return [i + 1, Math.round(m.getBoundingClientRect().right - box.right)]; }).filter(x => x[1] > 1)}));
        need(r.n === 39, '수식 ' + r.n + '개'); if (r.cut.length) out.push(w + 'px: ' + r.cut.map(x => x[0] + '번 ' + x[1] + 'px').join(', '));
      }
      need(!out.length, '잘림 ' + out.join(' | ')); return '39개, 400·800·1200px에서 잘림 없음';
    }, {profile: true});
    await check('s9', async (p, c) => {
      await p.goto(URLS.s); const before = await text(p, 'strategy-reaction'); const q = await c.newPage(); await q.goto(URLS.r);
      await react(q, async () => { await wait(200); await q.keyboard.press('Space'); }); const ms = (await report(q)).match(/(\d+)ms/)[1]; await p.bringToFront(); await wait(300);
      const after = await text(p, 'strategy-reaction'); need(after.includes(ms + 'ms') && after !== before, before + ' → ' + after); return before + ' → ' + after;
    }, {profile: true});
  },
  async c() {
    await check('c1-1280x720', async p => { await layouts(p); return '가림·가로 넘침 없음'; }, {profile: true, viewport: {width: 1280, height: 720}});
    await check('c1-1440x900', async p => { await layouts(p); return '가림·가로 넘침 없음'; }, {profile: true});
    // 1920×1080 화면을 200%로 확대했을 때의 배치 폭과 픽셀 비율입니다.
    await check('c2', async p => { await layouts(p); return '960×540, 배율 2에서 가림·가로 넘침 없음'; }, {profile: true, viewport: {width: 960, height: 540}, scale: 2});
    await check('c3', async p => {
      await p.goto(URLS.d); await tabTo(p, '#readiness-start'); await p.keyboard.press('Enter'); await shown(p, 'readiness-result'); await tabTo(p, '#readiness-back'); await p.keyboard.press('Space'); await shown(p, 'readiness-input');
      await p.goto(URLS.r); await react(p, () => p.keyboard.press('Space'), 8, async () => { await tabTo(p, '#reaction-start'); await p.keyboard.press('Enter'); });
      await p.goto(URLS.s); await tabTo(p, '#strategy-run'); await p.keyboard.press('Enter'); await shown(p, 'strategy-result'); await tabTo(p, '#strategy-formulas summary'); await p.keyboard.press('Enter');
      need(await p.$eval('#strategy-formulas', e => e.open), '수식이 열리지 않음'); await tabTo(p, '#strategy-back'); await p.keyboard.press('Enter'); await shown(p, 'strategy-input'); return '세 도구 완료, 포커스 표시 있음';
    });
  },
};
(async () => {
  browser = await chromium.launch(launch);
  // 배포본이 이 커밋의 코드와 같은지 확인합니다(줄바꿈 차이는 무시).
  const same = [];
  for (const f of ['js/readiness.mjs', 'js/reaction-page.mjs', 'js/reaction-profile.mjs', 'js/strategy-engine.mjs', 'js/strategy-page.mjs', 'css/hanmo-labs.css']) {
    const live = await (await fetch(base + f)).text(), lf = s => s.replace(/\r\n/g, '\n'); same.push(lf(live) === lf(fs.readFileSync(path.join(__dirname, '../..', f), 'utf8')));
  }
  await groups[group](); const version = browser.version(); await browser.close();
  const head = {channel, version, group, os: os.version() + ' ' + os.release(), cpu: os.cpus()[0].model + ' x' + os.cpus().length, liveMatchesCommit: same.every(Boolean), ...extra};
  console.log(JSON.stringify(head)); for (const r of results) console.log((r.ok === null ? 'SKIP' : r.ok ? 'PASS' : 'FAIL') + ' ' + r.id + ' ' + r.detail);
  // 로그 없이도 결과를 읽을 수 있도록 알림 한 개에 담습니다.
  if (process.env.GITHUB_ACTIONS) console.log('::notice title=QA ' + channel + ' ' + group + '::' + JSON.stringify({head, results}).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A'));
  process.exit(results.some(r => r.ok === false) ? 1 : 0);
})().catch(e => { console.log('::error::' + e.message.replace(/\n/g, '%0A')); process.exit(2); });
