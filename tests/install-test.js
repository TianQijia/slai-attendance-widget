const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { unzipSync, zipSync } = require("fflate");
const { deploy } = require("../scripts/update-local");
const { chromium } = require("playwright");
const { swipeData, swipeHtml } = require("./swipe-fixture");
const root = path.resolve(__dirname, "..");

(async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "slai-install-test-"));
  const extension = path.join(temporary, "extension");
  fs.mkdirSync(extension);
  const data = unzipSync(fs.readFileSync(path.join(root, "dist", `slai-attendance-widget-v${require("../package.json").version}.zip`)));
  assert.deepEqual(Object.keys(data).sort(), require("../release-files.json").archive.sort());
  for (const [name, bytes] of Object.entries(data)) {
    assert(!path.isAbsolute(name) && !name.split(/[\\/]/).includes(".."));
    const output = path.resolve(extension, name);
    assert(output.startsWith(extension + path.sep));
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, bytes);
  }
  let context;
  let mode = "auth";
  let testDate;
  const visitedPages = [];
  const securityErrors = [];
  const watched = new WeakMap();
  function watchSecurity(page) {
    if (watched.has(page)) return watched.get(page);
    const relevant = text => /content security policy|javascript.*url.*violat|violat.*script-src/i.test(text);
    page.on("console", message => { if (relevant(message.text())) securityErrors.push({ source: "console", type: message.type() }); });
    const ready = context.newCDPSession(page).then(async session => {
      session.on("Log.entryAdded", ({ entry }) => { if (relevant(entry.text)) securityErrors.push({ source: "cdp", type: entry.level }); });
      await session.send("Log.enable");
    });
    watched.set(page, ready);
    return ready;
  }
  try {
    context = await chromium.launchPersistentContext(path.join(temporary, "profile"), {
      channel: "chromium", headless: true, timezoneId: "Asia/Shanghai", viewport: null,
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: ["--enable-unsafe-extension-debugging",
        "--host-resolver-rules=MAP stu.slai.edu.cn 127.0.0.1, MAP sts.slai.edu.cn 127.0.0.1"]
    });
    context.on("page", page => { watchSecurity(page).catch(() => {}); });
    await context.route("https://stu.slai.edu.cn/**", async route => {
      const url = new URL(route.request().url());
      if (mode === "auth") return route.fulfill({ status: 302, headers: { location: "https://sts.slai.edu.cn/signin" }, body: "" });
      if (url.pathname.endsWith("/swipe/attendList")) return route.fulfill({ contentType: "text/html; charset=utf-8", body:
        `<h1>月度考勤统计汇总（虚构测试）</h1><input value="${testDate.slice(0, 7)}"><p>学号: 000000000</p><table><tr><td>${testDate}</td><td>周一</td><td>工作日</td><td>02:00:00</td><td>否</td></tr></table>` });
      if (url.pathname.endsWith("/swipe/list")) {
        if (mode === "auth-on-swipes") return route.fulfill({ status: 302, headers: { location: "https://sts.slai.edu.cn/signin" }, body: "" });
        const number = Number(url.searchParams.get("pageNo") || 1);
        visitedPages.push(number);
        if (route.request().resourceType() === "document") {
          assert.equal(url.searchParams.get('pageSize'), '90');
          if (mode.startsWith('recent-')) {
            assert.equal(url.searchParams.get('swipeDate'), null);
            assert.equal(url.searchParams.get('userNo'), null);
          }
          const html = swipeHtml(testDate, {
            mode: mode === 'recent-wide' ? 'wide' : mode, pageSizeControl: ['wide', 'recent-wide'].includes(mode),
            emptyCount: false, start: mode.startsWith('recent-') ? '2030-04-01' : testDate,
            end: mode === 'recent-short' ? '2030-04-07' : testDate
          });
          return route.fulfill({ contentType: "text/html; charset=utf-8", body: mode === "script-url" ? html.replaceAll('href="javascript:;"', 'href="javascript:window.PRIVATE_FIXTURE = true"') : html });
        }
        await new Promise(resolve => setTimeout(resolve, 300));
        if (mode === "timeout") return route.fulfill({ status: 503, body: "Simulated page failure" });
        if (['wide', 'recent-wide'].includes(mode)) assert.equal(url.searchParams.get('pageSize'), '90');
        return route.fulfill({ json: swipeData(number, mode === 'recent-wide' ? 'wide' : mode, Number(url.searchParams.get('pageSize') || 10)) });
      }
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: '<a href="/a/edu/acm/swipe/attendList">学生考勤统计查询</a>' + (mode.startsWith('recent-') ? '<a href="/a/edu/acm/swipe/list">学生进出历史记录</a>' : '') });
    });
    await context.route("https://sts.slai.edu.cn/**", (route) => route.fulfill({ contentType: "text/html", body: "<h1>模拟学校登录页</h1>" }));
    // Load after routing is installed, using the browser's extension test API.
    // https://chromedevtools.github.io/devtools-protocol/tot/Extensions/#method-loadUnpacked
    const cdp = await context.browser().newBrowserCDPSession();
    await cdp.send("Extensions.loadUnpacked", { path: extension });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const id = new URL(worker.url()).hostname;
    await worker.evaluate(async () => {
      const deadline = Date.now() + 35000;
      while ((await getState()).status === "loading" && Date.now() < deadline) await delay(50);
      if (refreshPromise) await refreshPromise;
    });
    // Create the simulated login tab through Playwright so its initial navigation
    // is intercepted before Chrome starts a request from an extension-created tab.
    const loginPage = await context.newPage();
    await loginPage.route("**/*", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: "<h1>模拟学校登录页</h1>" }));
    await loginPage.goto("https://sts.slai.edu.cn/signin");
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: "https://sts.slai.edu.cn/signin" });
      await scrapeAttendance({ sourceTabId: tab.id });
    });
    const state = await worker.evaluate(async () => (await chrome.storage.local.get("attendanceState")).attendanceState);
    assert.equal(state.status, "auth");
    assert.equal(state.nextRefreshAt, null);
    assert(!("sourceUrl" in state) && !("studentNumber" in state));
    const page = await context.newPage();
    await page.goto(`chrome-extension://${id}/widget.html`);
    await page.locator("#authCard:not(.hidden)").waitFor();
    assert.match(await page.locator("#nextRefresh").textContent(), /自动刷新已暂停/);
    const version = await worker.evaluate(() => chrome.runtime.getManifest().version);
    assert.equal(version, require("../package.json").version);
    assert.equal(await page.locator('.brand img').evaluate(img => img.complete && img.naturalWidth), 128);
    for (const size of [16, 32, 48, 64, 128, 256]) {
      assert.equal(await page.evaluate(async size => {
        const img = new Image(); img.src = `icons/slai-${size}.png`; await img.decode(); return img.naturalWidth;
      }, size), size, "Installed ZIP must contain every sharp icon size");
    }
    const iconHref = await page.locator('link[rel=icon][sizes="128x128"]').getAttribute("href");
    assert.equal(iconHref, "icons/slai-128.png");
    const popup = await worker.evaluate(async () => {
      const windows = await chrome.windows.getAll({ populate: true });
      const found = windows.find(window => window.type === "popup" && window.tabs.some(tab => tab.url?.endsWith("/widget.html")));
      return found && { width: found.width, height: found.height };
    });
    assert.equal(popup?.width, 410);
    // Headless Chrome can clamp the requested 620px to its virtual screen's
    // 600px height. Do not confuse that with a native-desktop size regression.
    assert(popup.height >= 500 && popup.height <= 620);

    await worker.evaluate(() => {
      const NativeDate = Date;
      const offset = new NativeDate("2030-04-08T12:00:00+08:00").getTime() - NativeDate.now();
      globalThis.Date = class extends NativeDate {
        constructor(...args) { super(...(args.length ? args : [NativeDate.now() + offset])); }
        static now() { return NativeDate.now() + offset; }
      };
    });
    await page.clock.install({ time: new Date("2030-04-08T12:00:00+08:00") });
    mode = "normal";
    testDate = await worker.evaluate(() => localDateKey());
    await worker.evaluate(() => saveState({ status: "loading", days: [] }));
    const school = await context.newPage();
    await watchSecurity(school);
    const summaryUrl = "https://stu.slai.edu.cn/a/edu/acm/swipe/attendList";
    async function refreshFixture(entryUrl = summaryUrl) {
      visitedPages.length = 0;
      await worker.evaluate(async () => saveState({ ...await getState(), status: "loading" }));
      await school.goto(entryUrl);
      return worker.evaluate(async url => {
        const [tab] = await chrome.tabs.query({ url });
        await scrapeAttendance({ sourceTabId: tab.id });
        return getState();
      }, entryUrl);
    }
    const complete = await refreshFixture();
    assert.equal(complete.status, "ok");
    assert.equal(complete.todaySwipes.length, 6);
    assert.deepEqual(visitedPages, [1, 2, 3], "The installed extension must click Layui controls through its isolated reader");
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(securityErrors, [], "Pagination must not emit CSP violations in console or CDP security logs");
    await page.waitForFunction(() => document.querySelector("#todayDuration").textContent === "03:00:00");

    mode = "script-url";
    const unsupported = await refreshFixture();
    assert.equal(unsupported.status, "partial");
    assert.equal(unsupported.diagnostic.code, "SWIPE_SCRIPT_URL");
    assert.equal(unsupported.diagnostic.stage, "advance_swipes");
    assert.equal(unsupported.diagnostic.page, 2);
    assert.equal(unsupported.diagnostic.currentPage, 1);
    assert.equal(unsupported.diagnostic.rowsRead, 10);
    assert.equal(unsupported.diagnostic.expectedTotal, 23);
    assert.equal(unsupported.updatedAt, complete.updatedAt);
    assert.deepEqual(unsupported.lastCompleteToday, complete.lastCompleteToday);
    assert.deepEqual(visitedPages, [1]);
    await page.waitForFunction(() => document.querySelector("#diagnosticReport").textContent.includes("SWIPE_SCRIPT_URL"));
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => { window.copiedDiagnostic = text; } } }));
    await page.locator("#copyDiagnostic").click();
    await page.waitForFunction(() => Boolean(window.copiedDiagnostic));
    const copied = await page.evaluate(() => window.copiedDiagnostic);
    assert.match(copied, /SWIPE_SCRIPT_URL/);
    assert.match(copied, /已读.*10.*条/);
    assert.match(copied, /预期总数.*23.*条/);
    assert(!/PRIVATE_FIXTURE|000000000|javascript:/.test(copied + JSON.stringify(unsupported)));

    mode = "timeout";
    const partial = await refreshFixture();
    assert.equal(partial.status, "partial");
    assert.equal(partial.errorCode, "SWIPE_TIMEOUT");
    assert.equal(partial.diagnostic.stage, "read_swipes");
    assert.equal(partial.diagnostic.page, 2);
    assert.equal(partial.diagnostic.rowsRead, 10);
    assert.equal(partial.diagnostic.expectedTotal, 23);
    assert.equal(partial.diagnostic.timeoutMs, 15000);
    assert.equal(partial.updatedAt, complete.updatedAt);
    assert.equal(partial.days.length, 1);
    assert.deepEqual(partial.todaySwipes, []);
    assert.deepEqual(visitedPages, [1, 2]);
    await page.waitForFunction(() => document.querySelector("#statusText").textContent.includes("学校汇总"));
    assert.equal(await page.locator("#todayDuration").innerText(), "03:00:00");
    assert.match(await page.locator("#updatedAt").textContent(), /汇总更新于/);
    await page.locator("#diagnosticDetails summary").click();
    assert.match(await page.locator("#diagnosticReport").innerText(), /目标页：第 2 页/);
    assert.match(await page.locator("#diagnosticReport").innerText(), /预期总数：23 条/);
    assert.match(await page.locator("#diagnosticReport").innerText(), /等待上限：15 秒/);
    assert.deepEqual(await worker.evaluate(async () => (await chrome.alarms.getAll()).map(alarm => alarm.name).sort()),
      ["slai-attendance-refresh", "slai-local-update"]);

    mode = "changed";
    const changed = await refreshFixture();
    assert.equal(changed.status, "partial");
    assert.equal(changed.errorCode, "SWIPE_CHANGED");
    assert.equal(changed.diagnostic.expectedTotal, 23);
    assert.equal(changed.diagnostic.actualTotal, 24);
    assert.match(changed.message, /23 条变为 24 条/);
    assert.deepEqual(changed.todaySwipes, []);
    assert.deepEqual(visitedPages, [1, 2]);

    mode = 'empty';
    const empty = await refreshFixture();
    assert.equal(empty.status, 'ok'); assert.equal(empty.diagnostic, null);
    assert.deepEqual(empty.todaySwipes, []); assert.deepEqual(empty.lastCompleteToday.swipes, []);
    assert.deepEqual(visitedPages, [1]);
    await page.waitForFunction(() => document.querySelector('#todayDuration').textContent === '00:00:00');
    await page.locator('#diagnosticCard').waitFor({ state: 'hidden' });
    mode = 'wide';
    const wide = await refreshFixture();
    assert.equal(wide.status, 'ok'); assert.equal(wide.todaySwipes.length, 6);
    assert.deepEqual(visitedPages, [1, 1, 2]);
    assert.equal(await school.locator('.layui-laypage-limits select').inputValue(), '90');
    await page.waitForFunction(() => document.querySelector('#todayDuration').textContent === '03:00:00');

    mode = 'recent-short';
    const short = await refreshFixture('https://stu.slai.edu.cn/a');
    assert.equal(short.status, 'partial');
    assert.equal(short.diagnostic.code, 'SWIPE_FILTERED');
    assert.deepEqual(short.lastCompleteToday, wide.lastCompleteToday);
    await page.waitForFunction(() => document.querySelector('#diagnosticReport').textContent.includes('SWIPE_FILTERED'));
    if (!await page.locator('#copyDiagnostic').isVisible()) await page.locator('#diagnosticDetails summary').click();
    await page.locator('#copyDiagnostic').click();
    await page.waitForFunction(() => window.copiedDiagnostic?.includes('SWIPE_FILTERED'));
    const filterReport = await page.evaluate(() => window.copiedDiagnostic);
    assert.match(filterReport, /未覆盖本次考勤/);
    assert.match(filterReport, /需要覆盖：2030-04-08 至 2030-04-08/);
    assert.match(filterReport, /页面结束日期：2030-04-07/);
    assert.match(filterReport, /当前页已识别：10 条/);
    assert(!/PRIVATE_FIXTURE|000000000|https:/.test(filterReport + JSON.stringify(short)));

    mode = 'recent-wide';
    const recent = await refreshFixture('https://stu.slai.edu.cn/a');
    assert.equal(recent.status, 'ok'); assert.equal(recent.todaySwipes.length, 6);
    assert.deepEqual(visitedPages, [1, 1, 2], 'Final ZIP must discover history and resize 93 records to 90 rows/page');
    assert.equal(await school.locator('.layui-laypage-limits select').inputValue(), '90');
    assert.equal(new URL(school.url()).searchParams.get('swipeDate'), null);
    assert.equal(new URL(school.url()).searchParams.get('userNo'), null);
    assert(!JSON.stringify(recent).includes('https:'));
    assert.equal(recent.diagnostic, null);
    assert.deepEqual(recent.lastCompleteToday.history, { start: '2030-04-01', end: '2030-04-08', pages: 2, rows: 93, pageSize: 90 });
    await page.waitForFunction(() => document.querySelector('#dataSource').textContent.includes('已读完 2 页，共 93 条，每页 90 条'));
    await page.locator('#diagnosticCard').waitFor({ state: 'hidden' });

    mode = "auth-on-swipes";
    const expired = await refreshFixture();
    assert.equal(expired.status, "auth");
    assert.equal(expired.errorCode, "AUTH_EXPIRED", "Login redirects must not be mislabeled as page timeouts");
    assert.equal(expired.nextRefreshAt, null);

    mode = "normal";
    const recovered = await refreshFixture();
    assert.equal(recovered.status, "ok");
    assert.equal(recovered.errorCode, "");
    assert.equal(recovered.diagnostic, null);
    assert.equal(recovered.todaySwipes.length, 6);
    assert.deepEqual(visitedPages, [1, 2, 3]);
    assert(!JSON.stringify(recovered).includes("000000000"));
    await page.locator("#diagnosticCard").waitFor({ state: "hidden" });
    assert.deepEqual(securityErrors, []);
    // Only the temporary test copy receives a synthetic next version. Chrome
    // must detect the local replacement, reload itself and retain storage/ID.
    // CDP can initially load a test extension without developer mode, but
    // Chrome disables it on reload in that case. Match an unpacked install
    // in this disposable profile, leaving the user's browser untouched.
    const settings = await context.newPage();
    await settings.goto('chrome://extensions');
    const developerMode = settings.locator('extensions-toolbar #devMode');
    if (!await developerMode.evaluate(toggle => toggle.checked)) await developerMode.click();
    await settings.close();
    const popupPage = context.pages().find(p => p !== page && p.url() === `chrome-extension://${id}/widget.html`);
    assert(popupPage, 'Expected an existing widget before the background update');
    await worker.evaluate(async () => saveState({ ...await getState(), status: 'auth' }));
    const nextVersion = '65000.0.1';
    const next = { ...JSON.parse(Buffer.from(data['manifest.json'])), version: nextVersion };
    const fixtureZip = zipSync({ ...data, 'manifest.json': Buffer.from(JSON.stringify(next)) });
    const names = require('../release-files.json').archive;
    assert.throws(() => deploy(extension, fixtureZip, names.slice(1)), /Unexpected ZIP contents/);
    assert.equal(await worker.evaluate(() => checkLocalUpdate()), false);
    assert.deepEqual(deploy(extension, fixtureZip, names), { from: version, to: nextVersion });
    assert.throws(() => deploy(extension, fixtureZip, names), /Increase the version/);
    const reloaded = context.waitForEvent('serviceworker', { predicate: w => w.url() === worker.url(), timeout: 20000 });
    await worker.evaluate(when => chrome.alarms.create('slai-local-update', { when }), Date.now() + 500);
    const newWorker = await reloaded;
    assert.equal(await newWorker.evaluate(() => chrome.runtime.id), id);
    assert.equal(await newWorker.evaluate(() => chrome.runtime.getManifest().version), nextVersion);
    const restored = await newWorker.evaluate(() => getState());
    assert.equal(restored.status, 'auth');
    assert.deepEqual(restored.lastCompleteToday, recovered.lastCompleteToday);
    assert.equal(await newWorker.evaluate(() => checkLocalUpdate()), false);
    await popupPage.waitForURL(`chrome-extension://${id}/widget.html`);
    await popupPage.waitForFunction(version => {
      try { return chrome.runtime.getManifest().version === version && !!document.querySelector('#authCard:not(.hidden)'); }
      catch { return false; } // Old extension context while the widget reconnects.
    }, nextVersion);
    console.log("Verified local in-place deployment, Chrome alarm reload, same ID, paused login and retained snapshot.");
    console.log("ZIP installation passed: real extension scripting, 23-row Layui pagination, detailed timeout/count diagnostics through storage and UI, login redirects, recovery and auth pause. All school responses were simulated.");
  } finally {
    if (context) await context.close();
    // Only remove this test's verified, freshly-created temporary directory.
    assert(path.dirname(temporary) === path.resolve(os.tmpdir()) && path.basename(temporary).startsWith("slai-install-test-"));
    fs.rmSync(temporary, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
