const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const { swipeHtml, swipeData } = require('./swipe-fixture');
const root = path.resolve(__dirname, '..');
execFileSync(process.execPath, [path.join(root, 'scripts/prepare-android.js')]);

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
  try {
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await phone.addInitScript({ path: path.join(root, 'android/app/src/main/web/android-school-viewport.js') });
    await phone.route('**/*', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
      <style>body{margin:0;width:1280px;height:900px}button{position:absolute;left:1120px;top:100px;width:150px;height:80px}</style>
      <button onclick="this.textContent='Selected'">Date filter</button>
      <script>setTimeout(()=>document.querySelector('meta[name=viewport]').content='width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no',30)</script>` }));
    const portal = await phone.newPage();
    await portal.goto('https://stu.slai.edu.cn/');
    await portal.waitForFunction(() => visualViewport.width >= 1278 && document.querySelector('meta[name=viewport]').content.includes('user-scalable=yes'));
    await portal.getByRole('button', { name: 'Date filter' }).tap();
    assert.equal(await portal.getByRole('button').textContent(), 'Selected', 'The right-hand desktop control can be tapped on a phone');
    await portal.goto('https://sts.slai.edu.cn/signin');
    assert.match(await portal.locator('meta[name=viewport]').getAttribute('content'), /user-scalable=no/, 'The portal layout override must not alter the login provider');
    await phone.close();
    const context = await browser.newContext();
    const school = await context.newPage();
    let mode = 'normal', state = {}, view = 'calendar', collecting = false;
    let attendanceFixtureDay = '2030-04-13', attendanceFixtureWeekday = '星期六';
    const operations = [], schoolRequests = [], writes = [], violations = [];
    await school.route('**/*', async route => {
      const url = new URL(route.request().url());
      schoolRequests.push({ path: url.pathname, date: url.searchParams.get('swipeDate'), hasUserNo: url.searchParams.has('userNo'), page: Number(url.searchParams.get('pageNo') || 1), size: Number(url.searchParams.get('pageSize') || 10) });
      if (url.hostname === 'sts.slai.edu.cn') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>虚构学校登录</h1>' });
      if (mode === 'auth') return route.fulfill({ status: 302, headers: { location: 'https://sts.slai.edu.cn/signin' }, body: '' });
      if (url.pathname.endsWith('/attendList')) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<h1>月度考勤统计汇总</h1><input value="2030-04"><p>学号: 000000000</p><table><tr><td>${mode === 'midnight' ? attendanceFixtureDay : '2030-04-08'}</td><td>${mode === 'midnight' ? attendanceFixtureWeekday.replace('星期', '周') : '周一'}</td><td>工作日</td><td>02:00:00</td></tr></table>` });
      if (url.pathname.endsWith('/list')) {
        const date = url.searchParams.get('swipeDate');
        const fixtureMode = mode === 'recent-wide' ? 'wide' : mode === 'midnight' ? date === attendanceFixtureDay ? 'normal' : 'empty' : mode.startsWith('empty') ? 'empty' : mode === 'resize-error' ? 'wide' : mode;
        const blank = ['empty-blank', 'midnight'].includes(mode);
        const html = swipeHtml(date || undefined, { mode: fixtureMode, pageSizeControl: fixtureMode === 'wide' || mode === 'midnight', emptyCount: !['empty-no-count', 'empty-blank', 'midnight'].includes(mode), emptyLabel: blank ? '' : '暂无数据', emptyPager: !blank, filterDates: mode !== 'recent-wide' });
        if (route.request().resourceType() === 'document') {
          assert.equal(url.searchParams.get('pageSize'), '90');
          return route.fulfill({ contentType: 'text/html; charset=utf-8', body: mode === 'script-url' ? html.replaceAll('href="javascript:;"', 'href="javascript:window.PRIVATE_FIXTURE=true"') : html });
        }
        return route.fulfill({ json: swipeData(Number(url.searchParams.get('pageNo') || 1), fixtureMode, Number(url.searchParams.get('pageSize') || 10)) });
      }
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<a href="/a/edu/acm/swipe/attendList">学生考勤统计查询</a>' + (mode === 'recent-wide' ? '<a href="/a/edu/acm/swipe/list">学生进出历史记录</a>' : '') });
    });
    const ui = await context.newPage({ viewport: { width: 390, height: 844 } });
    await ui.setViewportSize({ width: 390, height: 844 });
    await ui.clock.install({ time: new Date('2030-04-08T12:00:00+08:00') });
    ui.on('pageerror', error => violations.push(error.name));
    ui.on('console', message => { if (/content security policy/i.test(message.text())) violations.push('CSP'); });
    await ui.route('**/*', route => {
      const url = new URL(route.request().url());
      assert.equal(url.origin, 'https://appassets.androidplatform.net');
      const name = path.basename(url.pathname);
      const relative = url.pathname.split('/assets/web/')[1];
      assert(relative && !relative.includes('..'));
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
      return route.fulfill({ contentType: types[path.extname(name)] || 'text/plain', body: fs.readFileSync(path.join(root, 'android/app/build/generated/slaiAssets/web', relative)) });
    });
    await ui.exposeFunction('fixtureNative', async raw => {
      const { id, operation, args } = JSON.parse(raw);
      operations.push(operation);
      const tab = () => ({ id: 1, status: 'complete', url: school.url() });
      try {
        let value;
        switch (operation) {
          case 'state.read': value = structuredClone(state); break;
          case 'state.write': state = structuredClone(args.state); writes.push(state); value = true; break;
          case 'view.read': value = view; break;
          case 'view.write': view = args.view; value = true; break;
          case 'collection.begin': assert(!collecting); collecting = true; value = true; break;
          case 'collection.end': collecting = false; value = true; break;
          case 'school.state': value = tab(); break;
          case 'school.navigate':
            assert(collecting);
            if (mode.startsWith('ANDROID_')) throw { code: mode, details: { httpStatus: 403, message: 'PRIVATE_FIXTURE', sourceUrl: 'PRIVATE_FIXTURE' } };
            await school.goto(args.url); value = tab(); break;
          case 'school.read':
            if (mode === 'resize-error' && args.method === 'setSwipePageSize') throw { code: 'SCRIPT_PERMISSION', details: { message: 'PRIVATE_FIXTURE', sourceUrl: 'PRIVATE_FIXTURE' } };
            await school.addScriptTag({ path: path.join(root, 'extension/page-reader.js') });
            value = await school.evaluate(method => __slaiAttendance[method](), args.method); break;
          case 'school.close': value = true; break;
          case 'school.show': value = true; break;
          case 'school.logout': state = {}; value = true; break;
          default: throw new Error('Unexpected test operation');
        }
        return { id, ok: true, value };
      } catch (error) { return { id, ok: false, code: error.code || 'UNEXPECTED_ERROR', details: error.details || {} }; }
    });
    await ui.addInitScript(() => {
      window.SlaiNative = { postMessage: message => window.fixtureNative(message).then(value => window.SlaiNative.onmessage({ data: JSON.stringify(value) })) };
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied = text; } } });
    });
    await ui.goto('https://appassets.androidplatform.net/assets/web/index.html');
    await ui.locator('#authCard:not(.hidden)').waitFor();
    assert.deepEqual(schoolRequests, [], 'Opening the APK UI must never request school data');
    await ui.locator('#login').click();
    assert(operations.includes('school.show'));
    assert(!operations.includes('collection.begin'), 'Opening the school page must not start collection');
    async function refreshFixture() {
      await ui.locator('#refresh').click();
      await ui.waitForFunction(() => !document.querySelector('#refresh').disabled);
      assert.match(await ui.locator('#nextRefresh').textContent(), /仅手动刷新/);
      return structuredClone(state);
    }
    const complete = await refreshFixture();
    assert.equal(complete.status, 'ok', JSON.stringify({ diagnostic: complete.diagnostic, operations, violations })); assert.equal(complete.todaySwipes.length, 6);
    assert.equal(complete.nextRefreshAt, null);
    assert.equal(await ui.locator('#todayDuration').innerText(), '03:00:00');
    assert.deepEqual(schoolRequests.filter(item => item.path.endsWith('/list')).map(item => item.page), [1, 2, 3]);
    assert.equal(await school.evaluate(() => typeof SlaiNative), 'undefined');
    await ui.locator('#listView').click(); await ui.reload();
    await ui.waitForFunction(() => document.querySelector('#listView').getAttribute('aria-pressed') === 'true');
    assert.equal(await ui.locator('.day-row').count(), 30);
    const before = schoolRequests.length;
    await ui.clock.fastForward(36 * 60 * 1000);
    assert.equal(schoolRequests.length, before, 'No 30-minute Android timer or automatic school fetch');
    assert.match(await ui.locator('#nextRefresh').textContent(), /仅手动刷新/);

    for (mode of ['ANDROID_HTTP_FAILED', 'ANDROID_DNS_FAILED', 'ANDROID_CONNECT_FAILED', 'ANDROID_TLS_FAILED', 'ANDROID_COLLECTION_INTERRUPTED', 'ANDROID_READER_TIMEOUT', 'ANDROID_RENDERER_GONE']) {
      const failed = await refreshFixture();
      assert.equal(failed.diagnostic.code, mode);
      assert.equal(failed.diagnostic.httpStatus, 403);
      assert.deepEqual(failed.lastCompleteToday, complete.lastCompleteToday);
      await ui.locator('#copyDiagnostic').click();
      const copied = await ui.evaluate(() => window.copied);
      assert(copied.includes(mode)); assert.match(copied, /403/);
      assert(!JSON.stringify(failed).includes('PRIVATE_FIXTURE') && !copied.includes('PRIVATE_FIXTURE'));
    }
    mode = 'script-url';
    const unsupported = await refreshFixture();
    assert.equal(unsupported.status, 'partial'); assert.equal(unsupported.diagnostic.code, 'SWIPE_SCRIPT_URL');
    assert.equal(unsupported.diagnostic.rowsRead, 10); assert.equal(unsupported.diagnostic.expectedTotal, 23);
    assert.deepEqual(unsupported.lastCompleteToday, complete.lastCompleteToday);
    mode = 'resize-error';
    const resizeFailed = await refreshFixture();
    assert.equal(resizeFailed.diagnostic.code, 'SCRIPT_PERMISSION');
    assert.equal(resizeFailed.diagnostic.operation, 'set_page_size');
    assert.equal(resizeFailed.diagnostic.readerMethod, 'setSwipePageSize');
    assert.equal(resizeFailed.diagnostic.page, 1);
    assert.deepEqual(resizeFailed.lastCompleteToday, complete.lastCompleteToday);
    await ui.locator('#copyDiagnostic').click();
    assert.match(await ui.evaluate(() => window.copied), /设置每页 90 条/);
    assert(!JSON.stringify(resizeFailed).includes('PRIVATE_FIXTURE') && !(await ui.evaluate(() => window.copied)).includes('PRIVATE_FIXTURE'));
    for (mode of ['empty', 'empty-no-count', 'empty-blank']) {
      const start = schoolRequests.length;
      const empty = await refreshFixture();
      assert.equal(empty.status, 'ok'); assert.equal(empty.diagnostic, null);
      assert.deepEqual(empty.todaySwipes, []); assert.deepEqual(empty.lastCompleteToday.swipes, []);
      assert.equal(await ui.locator('#todayDuration').innerText(), '00:00:00');
      assert.equal(schoolRequests.slice(start).filter(item => item.path.endsWith('/list')).length, 1, 'No next-page or resize request for an empty day');
      await ui.locator('#diagnosticCard').waitFor({ state: 'hidden' });
    }
    mode = 'wide';
    const wideStart = schoolRequests.length;
    const wide = await refreshFixture();
    assert.equal(wide.status, 'ok'); assert.equal(wide.todaySwipes.length, 6);
    assert.equal(await ui.locator('#todayDuration').innerText(), '03:00:00');
    assert.deepEqual(schoolRequests.slice(wideStart).filter(item => item.path.endsWith('/list')).map(({page, size}) => [page, size]), [[1, 90], [1, 90], [2, 90]]);
    assert.equal(await school.locator('.layui-laypage-limits select').inputValue(), '90');
    mode = 'recent-wide';
    const recentStart = schoolRequests.length;
    const recent = await refreshFixture();
    assert.equal(recent.status, 'ok'); assert.equal(recent.diagnostic, null); assert.equal(recent.todaySwipes.length, 6);
    assert.equal(await ui.locator('#todayDuration').innerText(), '03:00:00');
    const recentRequests = schoolRequests.slice(recentStart).filter(item => item.path.endsWith('/list'));
    assert.deepEqual(recentRequests.map(({ page, size }) => [page, size]), [[1, 90], [1, 90], [2, 90]], 'Recent history resizes to 90 and reads the remaining three rows');
    assert(recentRequests.every(item => item.date === null && !item.hasUserNo), 'The current-account history entry needs no civil-date or student-number query');
    assert.equal(await school.locator('.layui-laypage-limits select').inputValue(), '90');
    mode = 'auth';
    const expired = await refreshFixture();
    assert.equal(expired.status, 'auth'); assert.equal(expired.nextRefreshAt, null);
    const afterAuth = schoolRequests.length;
    await ui.clock.fastForward(31 * 60 * 1000);
    assert.equal(schoolRequests.length, afterAuth);
    mode = 'normal';
    const recovered = await refreshFixture();
    assert.equal(recovered.status, 'ok'); assert.equal(recovered.diagnostic, null);
    assert(!JSON.stringify(writes).includes('000000000'));
    await ui.locator('#calendarView').click();
    mode = 'midnight';
    for (const [civilDate, attendanceDay, weekday] of [['2030-04-14', '2030-04-13', '星期六'], ['2030-04-15', '2030-04-14', '星期日']]) {
      attendanceFixtureDay = attendanceDay; attendanceFixtureWeekday = weekday;
      await ui.clock.setSystemTime(new Date(civilDate + 'T00:16:00+08:00'));
      const start = schoolRequests.length;
      const night = await refreshFixture();
      assert.equal(night.status, 'ok'); assert.equal(night.diagnostic, null);
      assert.equal(night.lastCompleteToday.date, attendanceDay);
      assert.equal(night.todaySwipes.length, 6, 'An empty civil date after midnight must not erase the previous day');
      assert.deepEqual(schoolRequests.slice(start).filter(item => item.path.endsWith('/list')).map(({date, page}) => [date, page]), [[attendanceDay, 1], [attendanceDay, 1], [civilDate, 1]]);
      assert((await ui.locator('#todayLabel').innerText()).includes(weekday));
      assert.equal(await ui.locator('.calendar-day[aria-current=date]').getAttribute('data-date'), attendanceDay);
      assert.equal(await ui.locator('#todayDuration').innerText(), '03:00:00');
      assert.equal(await ui.locator('#progressRing').getAttribute('aria-valuenow'), '10800');
      assert.match(await ui.locator('#timelineCanvas').getAttribute('aria-label'), /06:00:00—07:00:00.*08:00:00—09:00:00.*10:00:00—11:00:00/);
      await ui.locator('.calendar-day[aria-current=date]').click();
      assert.equal(await ui.locator('#dayDialogDuration').innerText(), '03:00:00');
      await ui.keyboard.press('Escape');
      await ui.locator('#diagnosticCard').waitFor({ state: 'hidden' });
    }
    await ui.mouse.move(0, 0);
    fs.mkdirSync(path.join(root, 'test-results'), { recursive: true });
    for (const theme of ['light', 'dark']) {
      await ui.emulateMedia({ colorScheme: theme });
      assert(await ui.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await ui.screenshot({ path: path.join(root, `test-results/android-${theme}.png`), fullPage: true });
    }
    await ui.locator('.android-account summary').click();
    await ui.locator('#logout').click();
    await ui.locator('#confirmLogout').click();
    await ui.waitForFunction(() => document.querySelector('#todayDuration').textContent === '--:--:--');
    assert.deepEqual(state, {});
    assert.deepEqual(violations, []);
    console.log('Passed: Android bundled UI, manual-only collection, shared 23-row pagination, cookie-expiry flow, persistent view, safe diagnostic propagation, recovery, logout and light/dark phone layouts. Native WebView behavior is tested separately on Android.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
