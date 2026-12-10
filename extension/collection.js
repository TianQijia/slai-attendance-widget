// Shared school collector. Host provides chrome.tabs/scripting, getState and saveState.
// Session URLs and student numbers live only in this collection call.
let refreshPromise = null;

function isAuthUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.port && !parsed.username && !parsed.password && parsed.hostname.toLowerCase() === "sts.slai.edu.cn";
  } catch {
    return false;
  }
}

function isPortalUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.port && !parsed.username && !parsed.password && parsed.hostname.toLowerCase() === "stu.slai.edu.cn";
  } catch {
    return false;
  }
}

const { localDateKey, attendanceDateKey, attendanceWindow, attendanceQueryDates, timestampMs } = globalThis.__slaiTime;

function waitForTab(tabId, expectedUrlPart = "slai.edu.cn", timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const isExpected = (tab) =>
      tab?.status === "complete" &&
      typeof tab.url === "string" &&
      !tab.pendingUrl && tab.url !== "about:blank" &&
      (!expectedUrlPart || tab.url.includes(expectedUrlPart) || isAuthUrl(tab.url) || !isPortalUrl(tab.url));
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      callback(value);
    };
    const onUpdated = (updatedTabId, changeInfo, tab) => {
      if (updatedTabId === tabId && changeInfo.status === "complete" && isExpected(tab)) finish(resolve, tab);
    };
    const onRemoved = (removedTabId) => {
      if (removedTabId === tabId) finish(reject, readerError("TAB_CLOSED", "采集页已关闭", { operation: "navigate" }));
    };
    const timer = setTimeout(() => finish(reject, readerError("PAGE_TIMEOUT", "学校页面加载超时", { operation: "navigate", timeoutMs })), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    chrome.tabs.get(tabId).then((tab) => {
      if (isExpected(tab)) finish(resolve, tab);
    }).catch((error) => finish(reject, withErrorDetails(error, { operation: "get_tab" })));
  });
}

async function runReader(tabId, method) {
  let operation = "inject_reader";
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["page-reader.js"] });
    operation = method === "advanceSwipePage" ? "advance_page" : method === "setSwipePageSize" ? "set_page_size" : "read_page";
    const result = await chrome.scripting.executeScript({
      target: { tabId },
      func: (methodName) => globalThis.__slaiAttendance?.[methodName]?.() ?? null,
      args: [method]
    });
    return result[0]?.result ?? null;
  } catch (error) {
    throw withErrorDetails(error, { operation, readerMethod: method });
  }
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function readerError(code, message, details = {}) {
  return Object.assign(new Error(message), { code, details });
}

function withErrorDetails(error, details) {
  const wrapped = new Error(typeof error?.message === "string" ? error.message : "Unknown error");
  return Object.assign(wrapped, { name: error?.name || "Error", code: error?.code, details: { ...details, ...error?.details } });
}

function requirePortal(tab, code = "PORTAL_URL") {
  if (isAuthUrl(tab?.url)) throw readerError("AUTH_EXPIRED", "登录已过期");
  if (!isPortalUrl(tab?.url)) throw readerError(code, "学校页面地址无效");
}

async function waitForReader(tabId, method, accept, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  let value = null;
  do {
    requirePortal(await chrome.tabs.get(tabId));
    value = await runReader(tabId, method);
    if (accept(value)) return value;
    await delay(250);
  } while (Date.now() < deadline);
  return value;
}

// A date-only end includes that civil day. Before 05:00 we need both the
// previous date and today. Pin the end to this pass, then re-query at midnight.
function recentRange(observation, details, requiredEndDate) {
  const { filterStartDate: start, filterEndDate: end, hasActiveDateFilter, hasSingleDateFilter } = observation || {};
  if (!hasActiveDateFilter && !hasSingleDateFilter && !start && !end) return '';
  if (hasSingleDateFilter || !Number.isFinite(timestampMs(start + ' 00:00:00')) ||
      !Number.isFinite(timestampMs(end + ' 00:00:00'))) {
    throw readerError('SWIPE_FILTERED', '无法确定历史页的唯一日期范围', { ...details, requiredEndDate, filterIssue: 'unrecognized' });
  }
  if (start > details.queryDate || end < requiredEndDate) {
    throw readerError('SWIPE_FILTERED', '历史页日期未覆盖本次考勤', { ...details, requiredEndDate, filterIssue: 'coverage' });
  }
  return start + '/' + end;
}

async function collectSwipePages(tabId, queryDate, budget = { pages: 0 }, window = attendanceWindow(queryDate), { recent = false, requiredEndDate = localDateKey(), onHistoryRead } = {}) {
  const records = new Map();
  const visited = new Set();
  let previous = null;
  let rowsRead = 0;
  let expectedTotal = null;
  let pageSizeConfigured = false;
  let resizing = null;
  let initialRange;
  for (let index = 0; index < 50; index++) {
    if (budget.pages >= 50) break;
    const deadline = Date.now() + 15000;
    let page = null;
    let lastReaderError = null;
    const details = { stage: "read_swipes", queryDate, page: index + 1, rowsRead, expectedTotal, timeoutMs: 15000 };
    do {
      let tab;
      try {
        tab = await chrome.tabs.get(tabId);
        requirePortal(tab, "SWIPE_URL");
      } catch (error) {
        throw withErrorDetails(error, { ...details, operation: "get_tab" });
      }
      if (tab.status === 'complete') {
        try {
          const candidate = await runReader(tabId, 'extractSwipePage');
          lastReaderError = null;
          if (candidate?.pagination) {
            details.currentPage = candidate.pagination.current;
            details.pageRowCount = candidate.pagination.rowCount;
            details.pageSize = candidate.pagination.pageSize;
          }
          if (candidate?.observation) {
            for (const field of ['tableState', 'filterStartDate', 'filterEndDate']) details[field] = candidate.observation[field];
          }
          if (recent && candidate?.ready) {
            const range = recentRange(candidate.observation, details, requiredEndDate);
            initialRange ??= range;
            if (range !== initialRange) {
              throw readerError('SWIPE_FILTERED', '翻页期间历史页日期范围发生变化', { ...details, requiredEndDate, filterIssue: 'changed' });
            }
          }
          // The selector changes before the asynchronous table response. A ready
          // old 10-row table is not proof that 90-row pagination has taken effect.
          if (resizing && (candidate?.pagination?.pageSize !== 90 ||
              candidate.pagination.signature === resizing.signature ||
              candidate.pagination.rowCount !== Math.min(90, candidate.pagination.total ?? 90))) {
            await delay(250);
            continue;
          }
          if (candidate?.ready && candidate.pagination && (!previous ||
            (candidate.pagination.current === previous.current + 1 && candidate.pagination.signature !== previous.signature))) {
            if (!previous && !pageSizeConfigured && candidate.pagination.canSetPageSize && candidate.pagination.hasNext && budget.pages < 49) {
              pageSizeConfigured = true;
              // Resizing makes another school request, with the same pacing and budget.
              await delay(1500);
              if (await runReader(tabId, 'setSwipePageSize') === true) {
                resizing = { signature: candidate.pagination.signature };
                budget.pages++;
                continue;
              }
            }
            resizing = null;
            page = candidate;
            break;
          }
        } catch (error) {
          // Retry destroyed navigation contexts, but keep the actual exception.
          const diagnostic = diagnoseError(error);
          if (diagnostic.code !== "SCRIPT_CONTEXT_LOST") throw withErrorDetails(error, details);
          lastReaderError = error;
        }
      }
      await delay(250);
    } while (Date.now() < deadline);
    if (!page) throw lastReaderError ? withErrorDetails(lastReaderError, details) : resizing ?
      readerError('SWIPE_SIZE_TIMEOUT', '切换90条后未观察到对应完整表格', { ...details, operation: 'set_page_size', readerMethod: 'setSwipePageSize', expectedPageSize: 90 }) :
      readerError('SWIPE_TIMEOUT', '刷卡分页读取未完成', details);
    const meta = page.pagination;
    budget.pages++;
    const pageDetails = { ...details, currentPage: meta.current, actualTotal: meta.total };
    if (recent && !Number.isSafeInteger(meta.total)) throw readerError('SWIPE_TOTAL_MISSING', '历史记录页未识别到总条数，无法确认完整分页', pageDetails);
    if (visited.has(meta.signature) || (index === 0 && meta.current !== 1)) throw readerError('SWIPE_DUPLICATE', '刷卡分页重复', pageDetails);
    visited.add(meta.signature);
    if (expectedTotal === null) expectedTotal = meta.total;
    if (expectedTotal !== meta.total) throw readerError('SWIPE_CHANGED', '刷卡记录在读取期间变化', pageDetails);
    rowsRead += meta.rowCount;
    for (const record of page.records) {
      const at = timestampMs(record.timestamp);
      if (at >= window.start && at < window.end) records.set(record.timestamp + '|' + record.direction, record);
    }
    if (!meta.hasNext || (expectedTotal !== null && rowsRead >= expectedTotal)) {
      if (expectedTotal !== null && rowsRead !== expectedTotal) throw readerError('SWIPE_INCOMPLETE', '刷卡记录未读取完整', { ...pageDetails, rowsRead, expectedTotal });
      if (recent) onHistoryRead?.({
        start: details.filterStartDate, end: details.filterEndDate,
        pages: meta.current, rows: rowsRead, pageSize: meta.pageSize
      });
      return [...records.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    }
    if (budget.pages >= 50) break;
    previous = meta;
    // Each page is an additional school request, so never fetch pages concurrently.
    await delay(1500);
    try {
      const advanced = await runReader(tabId, 'advanceSwipePage');
      if (advanced?.errorCode === 'SWIPE_SCRIPT_URL') throw readerError('SWIPE_SCRIPT_URL', '分页控件使用未支持的脚本链接');
      if (advanced !== true) throw readerError('SWIPE_NEXT', '无法翻到下一页');
    } catch (error) {
      throw withErrorDetails(error, { stage: "advance_swipes", operation: "advance_page", queryDate, page: meta.current + 1, currentPage: meta.current, rowsRead, expectedTotal });
    }
  }
  throw readerError('SWIPE_LIMIT', '刷卡页数超过安全上限', { stage: "read_swipes", queryDate, page: 50, rowsRead, expectedTotal });
}

async function scrapeAttendance({ sourceTabId = null } = {}) {
  let tab;
  let closeWhenDone = false;
  let attendanceData = null;
  let summaryUpdatedAt = null;
  let stage = "open_portal";
  let swipeQueryDate;

  try {
    if (sourceTabId !== null) {
      tab = await chrome.tabs.get(sourceTabId);
    } else {
      tab = await chrome.tabs.create({ url: PORTAL_URL, active: false });
      closeWhenDone = true;
      tab = await waitForTab(tab.id, "slai.edu.cn");
    }

    requirePortal(tab);

    stage = "find_attendance";
    let attendanceUrl = await runReader(tab.id, "findAttendanceUrl");
    if (!attendanceUrl) {
      await chrome.tabs.update(tab.id, { url: PORTAL_URL });
      tab = await waitForTab(tab.id, "slai.edu.cn");
      requirePortal(tab);
      attendanceUrl = await runReader(tab.id, "findAttendanceUrl");
    }

    if (!attendanceUrl) throw readerError("ATTENDANCE_LINK_MISSING", "没有找到考勤入口");
    if (!isPortalUrl(attendanceUrl)) throw readerError("PORTAL_URL", "考勤地址无效");
    // Discover the exact, logged-in student's history menu before leaving the
    // portal. Never invent an unfiltered route by removing a daily-query ID.
    const recentSwipeUrl = await runReader(tab.id, "findRecentSwipeUrl");
    if (recentSwipeUrl !== null && (typeof recentSwipeUrl !== 'string' || !isPortalUrl(recentSwipeUrl) ||
        !/^\/a(?:;JSESSIONID=[^/;]+)?\/edu\/acm\/swipe\/list$/.test(new URL(recentSwipeUrl).pathname))) {
      throw readerError("SWIPE_URL", "进出历史入口地址无效");
    }
    stage = "open_summary";
    if (tab.url !== attendanceUrl) {
      await chrome.tabs.update(tab.id, { url: attendanceUrl });
      tab = await waitForTab(tab.id, "/edu/acm/swipe/attendList");
    }

    stage = "read_summary";
    const data = await waitForReader(
      tab.id,
      "extractAttendance",
      (value) => value?.ready === true
    );
    if (!data || data.ready !== true || !Array.isArray(data.days)) {
      throw readerError("SUMMARY_MISSING", "考勤页面已打开，但没有识别到每日数据", { timeoutMs: 10000 });
    }

    const { studentNumber, ready, ...summary } = data;
    attendanceData = summary;
    summaryUpdatedAt = new Date().toISOString();
    if (!recentSwipeUrl && !studentNumber) throw readerError("STUDENT_NUMBER_MISSING", "缺少查询明细所需的学号");
    stage = "open_swipes";
    const queryDate = attendanceDateKey();
    const window = attendanceWindow(queryDate);
    const queried = new Set();
    const records = new Map();
    const budget = { pages: 0 };
    let history;
    // A school summary can switch calendar months at midnight, five hours
    // before our attendance month. Keep only a correctly labelled summary.
    if (summary.month === localDateKey().slice(0, 7) && summary.month !== queryDate.slice(0, 7)) {
      const cached = await getState();
      const matching = cached.month === queryDate.slice(0, 7);
      attendanceData = { month: queryDate.slice(0, 7), days: matching ? cached.days : [] };
      summaryUpdatedAt = matching ? cached.summaryUpdatedAt : null;
    }
    if (recentSwipeUrl) {
      const historyUrl = new URL(recentSwipeUrl);
      historyUrl.searchParams.set('pageSize', '90');
      // Read every history page: a dorm-only/old-looking page does not prove
      // that later pages contain no relevant campus records. Sorting is unknown.
      // Re-read if midnight arrived during collection, still sharing the budget.
      let firstQuery = true;
      while (true) {
        if (attendanceDateKey() !== queryDate) throw readerError("ATTENDANCE_DAY_CHANGED", "读取期间已跨过05:00", { stage: "read_swipes" });
        const civilDate = localDateKey();
        swipeQueryDate = queryDate;
        if (budget.pages >= 50) throw readerError("SWIPE_LIMIT", "刷卡页数超过安全上限", { stage: "read_swipes", page: 50 });
        if (!firstQuery) await delay(1500);
        firstQuery = false;
        stage = "open_swipes";
        await chrome.tabs.update(tab.id, { url: historyUrl.href });
        tab = await waitForTab(tab.id, "/edu/acm/swipe/list");
        stage = "read_swipes";
        const latest = await collectSwipePages(tab.id, queryDate, budget, window, {
          recent: true, requiredEndDate: civilDate, onHistoryRead: result => { history = result; }
        });
        records.clear();
        for (const record of latest) records.set(record.timestamp + "|" + record.direction, record);
        if (localDateKey() === civilDate) break;
      }
    } else {
      // Compatibility fallback: re-evaluate civil dates after each daily query.
      // The budget covers BOTH dates, not fifty pages per date.
      while (true) {
        if (attendanceDateKey() !== queryDate) throw readerError("ATTENDANCE_DAY_CHANGED", "读取期间已跨过05:00", { stage: "read_swipes" });
        const civilDate = attendanceQueryDates().find(value => !queried.has(value));
        if (!civilDate) break;
        swipeQueryDate = civilDate;
        if (budget.pages >= 50) throw readerError("SWIPE_LIMIT", "刷卡页数超过安全上限", { stage: "read_swipes", page: 50 });
        if (queried.size) await delay(1500);
        stage = "open_swipes";
        const recordsUrl = attendanceUrl.replace(
          /\/edu\/acm\/swipe\/attendList(?:[?#].*)?$/,
          `/edu/acm/swipe/list?userNo=${encodeURIComponent(studentNumber)}&swipeDate=${civilDate}&pageSize=90`
        );
        if (recordsUrl !== attendanceUrl) {
          await chrome.tabs.update(tab.id, { url: recordsUrl });
          tab = await waitForTab(tab.id, "/edu/acm/swipe/list");
          stage = "read_swipes";
          for (const record of await collectSwipePages(tab.id, civilDate, budget, window)) records.set(record.timestamp + "|" + record.direction, record);
          queried.add(civilDate);
        } else {
          throw readerError("SWIPE_ROUTE_MISSING", "无法确定今日明细地址");
        }
      }
    }

    stage = "save_state";
    const completedAt = new Date().toISOString();
    if (attendanceDateKey(new Date(completedAt)) !== queryDate) throw readerError("ATTENDANCE_DAY_CHANGED", "读取期间已跨过05:00", { stage: "save_state" });
    const todaySwipes = [...records.values()].filter(record => timestampMs(record.timestamp) <= Date.parse(completedAt)).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    await saveState({
      schemaVersion: 5,
      lastCompleteToday: { date: queryDate, swipes: todaySwipes, updatedAt: completedAt, history },
      status: "ok",
      message: "考勤已更新",
      requiredSeconds: REQUIRED_SECONDS,
      ...attendanceData,
      todaySwipes,
      summaryUpdatedAt,
      updatedAt: completedAt
    });
  } catch (error) {
    const diagnostic = diagnoseError(error, { stage, queryDate: swipeQueryDate });
    const cached = await getState();
    const summaryOnly = attendanceData && diagnostic.code !== 'AUTH_EXPIRED';
    await saveState({
      ...cached,
      ...(summaryOnly ? { ...attendanceData, todaySwipes: [], summaryUpdatedAt } : {}),
      status: diagnostic.code === 'AUTH_EXPIRED' ? 'auth' : summaryOnly ? 'partial' : 'error',
      diagnostic
    });
  } finally {
    if (closeWhenDone && tab?.id) chrome.tabs.remove(tab.id).catch(() => {});
  }
}

function refreshAttendance(options = {}) {
  if (!refreshPromise) {
    refreshPromise = scrapeAttendance(options).finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}
