// Synthetic collector responses only; no school requests or personal records.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const swipe = (timestamp, direction = '进门') => ({ timestamp, direction });
function harness({ instant = '2030-04-09T04:30:00+08:00', pages = [], cached = null, onRead = () => {}, resize = false, staleResize = false, initialPageSize = 10 }) {
  let now = Date.parse(instant), page = 0, query = 0, resized = false, stale = staleResize;
  let url = 'https://stu.slai.edu.cn/a';
  const queries = [], reads = [], delays = [], store = { attendanceState: cached };
  const event = { addListener() {}, removeListener() {} };
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  const context = vm.createContext({ Date: Clock, URL, setTimeout, clearTimeout, console, chrome: {
    storage: { local: { get: async key => ({ [key]: structuredClone(store[key]) }), set: async value => Object.assign(store, structuredClone(value)) } },
    runtime: { onInstalled: event, onStartup: event, onMessage: event, sendMessage: async () => {} },
    alarms: { onAlarm: event, create: async () => {}, clear: async () => {} },
    action: { onClicked: event }, windows: { onRemoved: event },
    tabs: { onUpdated: event, onRemoved: event, get: async () => ({ id: 1, url, status: 'complete' }), update: async (_id, value) => {
      url = value.url;
      if (new URL(url).pathname.endsWith('/list')) {
        assert.equal(new URL(url).searchParams.get('pageSize'), '90');
        assert.equal(new URL(url).searchParams.get('swipeDate'), null);
        assert.equal(new URL(url).searchParams.get('userNo'), null);
        queries.push(url); page = 0; query++; resized = false;
      }
    } }
  } });
  context.importScripts = (...names) => names.forEach(name => vm.runInContext(fs.readFileSync(path.join(root, 'extension', name), 'utf8'), context));
  vm.runInContext(fs.readFileSync(path.join(root, 'extension/background.js'), 'utf8'), context);
  context.delay = async ms => { delays.push(ms); now += ms; };
  context.runReader = async (_id, method) => {
    if (method === 'findAttendanceUrl') return 'https://stu.slai.edu.cn/a/edu/acm/swipe/attendList';
    if (method === 'findRecentSwipeUrl') return 'https://stu.slai.edu.cn/a/edu/acm/swipe/list';
    if (method === 'extractAttendance') return { ready: true, month: '2030-04', days: [], studentNumber: '' };
    if (method === 'advanceSwipePage') { page++; return true; }
    if (method === 'setSwipePageSize') { resized = true; return true; }
    assert.equal(method, 'extractSwipePage');
    let item = pages[page] || { records: [], rowCount: 0 };
    const total = pages.reduce((count, value) => count + (value.rowCount ?? value.records.length), 0);
    let rowCount = item.rowCount ?? item.records.length;
    if (resize && page === 0 && (!resized || stale)) {
      rowCount = initialPageSize;
      if (resized) stale = false;
    }
    const result = { ready: true, records: item.records, observation: { tableState: rowCount ? 'rows' : 'empty' }, pagination: {
      current: page + 1, total, rowCount, signature: `${page}:${rowCount}`,
      pageSize: resized || !resize ? 90 : initialPageSize, canSetPageSize: resize && !resized,
      hasNext: page < pages.length - 1
    } };
    reads.push({ query, page, rowCount });
    onRead({ query, page, result, setTime: value => { now = Date.parse(value); } });
    return result;
  };
  return { context, queries, reads, delays, store, run: () => vm.runInContext('scrapeAttendance({ sourceTabId: 1 })', context) };
}
(async () => {
  const pages = [
    { records: [swipe('2030-04-07 15:00:00'), swipe('2030-04-08 04:59:59')], rowCount: 90 },
    { records: [], rowCount: 90 }, // All dorm rows must not stop pagination.
    { records: [swipe('2030-04-08 22:00:00'), swipe('2030-04-09 01:00:00', '出门'), swipe('2030-04-09 05:00:00', '出门')], rowCount: 21 }
  ];
  const normal = harness({ pages }); await normal.run();
  const complete = normal.store.attendanceState;
  assert.equal(complete.status, 'ok'); assert.equal(complete.lastCompleteToday.date, '2030-04-08');
  assert.equal(complete.todaySwipes.length, 2);
  assert.equal(normal.queries.length, 1); assert.equal(normal.reads.length, 3);
  assert.deepEqual(normal.delays, [1500, 1500]);
  assert.equal(vm.runInContext('globalThis.__slaiTime.attendanceSeconds', normal.context)(complete, Date.parse('2030-04-09T04:30:00+08:00')).seconds, 10800);
  assert(!/https:|userNo|studentNumber/.test(JSON.stringify(complete)), 'No discovered history URL or identifier may enter storage');

  const range = (start, end) => ({ hasActiveDateFilter: true, filterStartDate: start, filterEndDate: end });
  const daytime = harness({ instant: '2030-04-08T19:30:00+08:00',
    pages: [{ records: [], rowCount: 10 }, { records: [swipe('2030-04-08 08:00:00')], rowCount: 1 }],
    onRead: ({ result }) => Object.assign(result.observation, range('2030-04-01', '2030-04-08')) });
  await daytime.run();
  assert.equal(daytime.store.attendanceState.status, 'ok');
  assert.equal(daytime.store.attendanceState.todaySwipes.length, 1);
  assert.equal(daytime.reads.length, 2);
  const monthStart = harness({ instant: '2030-05-01T04:59:00+08:00',
    pages: [{ records: [swipe('2030-04-30 22:00:00'), swipe('2030-05-01 01:00:00', '出门')] }],
    onRead: ({ result }) => Object.assign(result.observation, range('2030-04-30', '2030-05-01')) });
  await monthStart.run();
  assert.equal(monthStart.store.attendanceState.lastCompleteToday.date, '2030-04-30');
  assert.equal(monthStart.store.attendanceState.todaySwipes.length, 2);

  const midnight = harness({ instant: '2030-04-08T23:59:59+08:00', pages: [{ records: [] }],
    onRead: ({ query, result, setTime }) => {
      Object.assign(result.observation, range('2030-04-02', query === 1 ? '2030-04-08' : '2030-04-09'));
      if (query === 1) setTime('2030-04-09T00:00:01+08:00');
      else { result.records = [swipe('2030-04-08 22:00:00'), swipe('2030-04-09 00:00:00', '出门')]; result.pagination.rowCount = result.pagination.total = 2; }
    } });
  await midnight.run(); assert.equal(midnight.queries.length, 2); assert.deepEqual(midnight.delays, [1500]);
  assert.equal(midnight.store.attendanceState.status, 'ok'); assert.equal(midnight.store.attendanceState.todaySwipes.length, 2);

  const crossing = harness({ cached: complete, onRead: ({ setTime }) => setTime('2030-04-09T05:00:00+08:00') });
  await crossing.run(); assert.equal(crossing.store.attendanceState.diagnostic.code, 'ATTENDANCE_DAY_CHANGED');
  assert.deepEqual(crossing.store.attendanceState.lastCompleteToday, complete.lastCompleteToday);

  const filtered = harness({ cached: complete, onRead: ({ result }) => { result.observation.hasActiveDateFilter = true; result.observation.filterStartDate = '2030-04-09'; } });
  await filtered.run(); const failed = filtered.store.attendanceState;
  assert.equal(failed.status, 'partial'); assert.equal(failed.diagnostic.code, 'SWIPE_FILTERED');
  assert.equal(failed.diagnostic.filterStartDate, '2030-04-09');
  assert.deepEqual(failed.lastCompleteToday, complete.lastCompleteToday);
  assert.match(vm.runInContext('globalThis.__slaiErrors.diagnosticReport', filtered.context)(failed.diagnostic), /SWIPE_FILTERED.*|日期筛选/);

  for (const [observation, issue] of [
    [range('2030-04-09', '2030-04-09'), 'coverage'], // Missing the previous evening.
    [range('2030-04-02', '2030-04-08'), 'coverage'], // Missing the hours after midnight.
    [range('2030-02-30', '2030-04-09'), 'unrecognized'],
    [range('PRIVATE_FIXTURE', '2030-04-09'), 'unrecognized'],
    [{ ...range('2030-04-02', '2030-04-09'), hasSingleDateFilter: true }, 'unrecognized'],
    [range('2030-04-03', '2030-04-09'), 'changed'],
    [{ hasActiveDateFilter: false }, 'changed']
  ]) {
    const limited = harness({ cached: complete, pages, onRead: ({ page, result }) =>
      Object.assign(result.observation, page ? observation : range('2030-04-02', '2030-04-09')) });
    await limited.run();
    const state = limited.store.attendanceState;
    assert.equal(state.status, 'partial');
    assert.equal(state.diagnostic.code, 'SWIPE_FILTERED');
    assert.equal(state.diagnostic.filterIssue, issue);
    assert.deepEqual(state.lastCompleteToday, complete.lastCompleteToday);
    const report = vm.runInContext('globalThis.__slaiErrors.diagnosticReport', limited.context)(state.diagnostic);
    assert.match(report, /需要覆盖：2030-04-08 至 2030-04-09/);
    assert.match(report, /目标页：第 2 页/);
    assert.match(report, /已读取：90 条/);
    assert(!/PRIVATE_FIXTURE/.test(report + JSON.stringify(state)));
  }

  const unknownTotal = harness({ cached: complete, pages: [{ records: [swipe('2030-04-08 22:00:00')] }],
    onRead: ({ result }) => { result.pagination.total = null; result.pagination.hasNext = false; } });
  await unknownTotal.run(); assert.equal(unknownTotal.store.attendanceState.status, 'partial');
  assert.equal(unknownTotal.store.attendanceState.diagnostic.code, 'SWIPE_TOTAL_MISSING');
  assert.deepEqual(unknownTotal.store.attendanceState.lastCompleteToday, complete.lastCompleteToday);
  assert.match(vm.runInContext('globalThis.__slaiErrors.diagnosticReport', unknownTotal.context)(unknownTotal.store.attendanceState.diagnostic), /未识别到总条数/);

  const changing = harness({ pages, cached: complete, onRead: ({ page, result }) => { if (page === 1) result.pagination.total++; } });
  await changing.run(); assert.equal(changing.store.attendanceState.diagnostic.code, 'SWIPE_CHANGED');
  assert.deepEqual(changing.store.attendanceState.lastCompleteToday, complete.lastCompleteToday);
  const many = harness({ pages: Array.from({ length: 51 }, () => ({ records: [], rowCount: 90 })) });
  await many.run(); assert.equal(many.reads.length, 50); assert.equal(many.store.attendanceState.diagnostic.code, 'SWIPE_LIMIT');

  const wide = harness({ pages: [{ records: [], rowCount: 90 }, { records: [swipe('2030-04-08 22:00:00')], rowCount: 3 }], resize: true, staleResize: true });
  await wide.run(); assert.equal(wide.store.attendanceState.status, 'ok');
  assert.deepEqual(wide.reads.map(read => read.rowCount), [10, 10, 90, 3], 'Selector changed to 90 but old ready rows must not be consumed');
  assert.deepEqual(wide.delays, [1500, 250, 1500]);
  const shrinking = harness({ pages: [{ records: [], rowCount: 90 }, { records: [], rowCount: 90 }, { records: [], rowCount: 13 }], resize: true, initialPageSize: 100 });
  await shrinking.run(); assert.equal(shrinking.store.attendanceState.status, 'ok');
  assert.deepEqual(shrinking.reads.map(read => read.rowCount), [100, 90, 90, 13], 'A larger native page size may also safely change to 90');
  const noResponse = harness({ pages: [{ records: [], rowCount: 10 }, { records: [], rowCount: 1 }], resize: true, cached: complete });
  await noResponse.run(); assert.equal(noResponse.store.attendanceState.diagnostic.code, 'SWIPE_SIZE_TIMEOUT');
  const sizeDiagnostic = noResponse.store.attendanceState.diagnostic;
  assert.equal(sizeDiagnostic.operation, 'set_page_size'); assert.equal(sizeDiagnostic.readerMethod, 'setSwipePageSize');
  assert.equal(sizeDiagnostic.pageSize, 90); assert.equal(sizeDiagnostic.expectedPageSize, 90); assert.equal(sizeDiagnostic.pageRowCount, 10);
  assert.match(vm.runInContext('globalThis.__slaiErrors.diagnosticReport', noResponse.context)(sizeDiagnostic), /目标每页条数：90/);
  assert.deepEqual(noResponse.store.attendanceState.lastCompleteToday, complete.lastCompleteToday);

  const year = harness({ instant: '2031-01-01T04:00:00+08:00', pages: [{ records: [swipe('2030-12-31 23:00:00'), swipe('2031-01-01 02:00:00', '出门')] }] });
  await year.run(); assert.equal(year.store.attendanceState.lastCompleteToday.date, '2030-12-31');
  assert.equal(year.store.attendanceState.todaySwipes.length, 2);
  console.log('Passed: recent-history completeness, dorm/old pages, 90-row stale resize, midnight/05:00/year boundaries, filtered/failed snapshot freeze and shared 50-request cap.');
})().catch(error => { console.error(error); process.exitCode = 1; });
