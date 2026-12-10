(() => {
  const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
  const absoluteUrl = (value) => {
    try {
      return new URL(value, location.href).href;
    } catch {
      return null;
    }
  };

  function findAttendanceUrl() {
    const bodyText = clean(document.body?.innerText);
    if (bodyText.includes("月度考勤统计汇总") && document.querySelector("table")) {
      return location.href;
    }

    const attendanceFrame = document.querySelector('iframe[src*="/edu/acm/swipe/attendList"]');
    if (attendanceFrame) return absoluteUrl(attendanceFrame.getAttribute("src"));

    const links = Array.from(document.querySelectorAll("a[href]"));
    const exact = links.find((link) => clean(link.textContent) === "学生考勤统计查询");
    const fuzzy = links.find((link) => clean(link.textContent).includes("考勤统计查询"));
    const link = exact || fuzzy || Array.from(document.querySelectorAll("a")).find((item) =>
      clean(item.textContent).includes("考勤统计查询")
    );
    const href = link?.getAttribute("href");
    if (href && href !== "#" && !href.startsWith("javascript:")) return absoluteUrl(href);

    const onclick = link?.getAttribute("onclick") || "";
    const route = onclick.match(/url\s*:\s*['\"]([^'\"]+)/)?.[1];
    if (!route) return null;

    const mainFrame = document.querySelector('iframe[src*="/sys/user/main"]');
    const sessionPath = mainFrame?.getAttribute("src")?.match(/^(\/a(?:;JSESSIONID=[^/]+)?)/)?.[1];
    return absoluteUrl(`${sessionPath || "/a"}${route.startsWith("/") ? route : `/${route}`}`);
  }

  function findRecentSwipeUrl() {
    const current = new URL(location.href);
    const safe = url => url.protocol === 'https:' && url.hostname.toLowerCase() === 'stu.slai.edu.cn' &&
      !url.port && url.origin === current.origin && !url.username && !url.password;
    if (!safe(current)) return null;
    const resolve = value => {
      try { const url = new URL(value, current.href); return safe(url) ? url : null; }
      catch { return null; }
    };
    const frames = Array.from(document.querySelectorAll('iframe[src]'));
    const mainPrefix = frames.map(frame => resolve(frame.getAttribute('src')))
      .find(url => url && /^\/a(?:;JSESSIONID=[^/;]+)?\/sys\/user\/main$/.test(url.pathname))
      ?.pathname.match(/^(\/a(?:;JSESSIONID=[^/;]+)?)/)?.[1];
    const sessionPrefix = mainPrefix || current.pathname.match(/^(\/a(?:;JSESSIONID=[^/;]+)?)(?:\/|$)/)?.[1] || '/a';
    const filters = ['swipeDate', 'startTime', 'endTime', 'pageNo', 'page', 'pageSize'];
    const recentUrl = value => {
      let url = resolve(value);
      if (!url) return null;
      // Only the observed student-history route may be rebased onto the portal prefix.
      if (url.pathname === '/edu/acm/swipe/list') url.pathname = sessionPrefix + url.pathname;
      if (!/^\/a(?:;JSESSIONID=[^/;]+)?\/edu\/acm\/swipe\/list$/.test(url.pathname)) return null;
      // Unknown parameters can narrow the history; retain only the known identity parameter.
      if (Array.from(url.searchParams.keys()).some(name => name !== 'userNo' && !filters.includes(name))) return null;
      for (const name of filters) url.searchParams.delete(name);
      url.hash = '';
      return url.href;
    };
    const links = Array.from(document.querySelectorAll('a')).filter(link => clean(link.textContent) === '学生进出历史记录');
    for (const link of links) {
      const href = link.getAttribute('href');
      if (href && href !== '#' && !/^javascript:/i.test(href.trim())) {
        const url = recentUrl(href);
        if (url) return url;
      }
      const route = (link.getAttribute('onclick') || '').match(/\burl\s*:\s*['\"]([^'\"]+)['\"]/)?.[1];
      if (route) { const url = recentUrl(route); if (url) return url; }
    }
    for (const frame of frames) {
      const url = recentUrl(frame.getAttribute('src'));
      if (url) return url;
    }
    return null;
  }

  function extractAttendance() {
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    const durationPattern = /^(?:\d{1,3}:[0-5]\d:[0-5]\d|0)$/;
    const monthPattern = /^\d{4}-\d{2}$/;
    const daysByDate = new Map();

    for (const row of document.querySelectorAll("tr")) {
      const cells = Array.from(row.querySelectorAll("th,td")).map((cell) => clean(cell.innerText));
      const dateIndex = cells.findIndex((cell) => datePattern.test(cell));
      if (dateIndex < 0) continue;

      const durationIndex = cells.findIndex((cell, index) => index > dateIndex && durationPattern.test(cell));
      if (durationIndex < 0) continue;

      const type = cells.find((cell) => /^(?:工作日|法定节假日|休息日|调休日)$/.test(cell)) || "";
      const weekday = cells.find((cell) => /^周[一二三四五六日天]$/.test(cell)) || "";
      const qualifiedCell = cells.slice(durationIndex + 1).find((cell) => /^(?:是|否)$/.test(cell));
      const record = {
        date: cells[dateIndex],
        weekday,
        type,
        duration: cells[durationIndex],
        qualified: qualifiedCell === "是"
      };

      const previous = daysByDate.get(record.date);
      if (!previous || cells.length > previous.cellCount) {
        daysByDate.set(record.date, { ...record, cellCount: cells.length });
      }
    }

    const monthValues = Array.from(document.querySelectorAll("input,select"))
      .map((element) => clean(element.value))
      .filter((value) => monthPattern.test(value));
    const sortedDays = Array.from(daysByDate.values())
      .map(({ cellCount, ...day }) => day)
      .sort((a, b) => a.date.localeCompare(b.date));
    const inferredMonth = sortedDays.find((day) => day.date)?.date.slice(0, 7) || "";
    const month = monthValues[0] || inferredMonth;
    const days = month ? sortedDays.filter((day) => day.date.startsWith(month)) : sortedDays;

    const pageText = clean(document.body?.innerText);
    const studentNumber = pageText.match(/学号[：:]?\s*(\d{6,})/)?.[1] || "";
    // An explicitly empty, loaded monthly table is valid at the start of a month.
    const busy = Array.from(document.querySelectorAll(".layui-table-loading, [aria-busy=\"true\"]")).some(element => getComputedStyle(element).display !== "none");
    const emptyReady = !busy && !!month && !!document.querySelector("table") && pageText.includes("月度考勤统计汇总") && /暂无数据|暂无记录|无记录|无数据/.test(pageText);
    return {
      ready: days.length > 0 || emptyReady,
      month,
      days,
      studentNumber
    };
  }

  function swipeRows() {
    // Layui also renders fixed-column copies. Count only its main table.
    const main = document.querySelector('.layui-table-main');
    return Array.from((main || document).querySelectorAll('tr'));
  }

  function extractSwipeRecords() {
    const timePattern = /^\d{4}-\d{2}-\d{2} [0-2]\d:[0-5]\d:[0-5]\d$/;
    const records = [];

    for (const row of swipeRows()) {
      const cells = Array.from(row.querySelectorAll("td")).map((cell) => clean(cell.innerText));
      // 校园闸机名称可能带楼层等前缀；宿舍闸机仍不计入考勤。
      const campusGate = cells.find((cell) => cell.includes("闸机") && !cell.includes("宿舍"));
      const timestamp = cells.find((cell) => timePattern.test(cell));
      const direction = cells.find((cell) => /^(?:进门|出门)$/.test(cell));
      if (!campusGate || !timestamp || !direction) continue;
      records.push({
        direction,
        timestamp
      });
    }

    return records.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }

  function extractSwipePage() {
    const records = extractSwipeRecords();
    const pageText = clean(document.body?.innerText);
    const pager = document.querySelector('.layui-laypage, .pagination, .pager, [aria-label="分页"]');
    const current = Number(clean(pager?.querySelector('.layui-laypage-curr, .active, [aria-current="page"]')?.textContent)) ||
      Number(document.querySelector('[name="pageNo"]')?.value) ||
      Number(new URL(location.href).searchParams.get('pageNo')) || 1;
    const countText = [clean(pager?.querySelector('.layui-laypage-count')?.textContent), clean(pager?.textContent), pageText]
      .find((text) => /共\s*\d+\s*条/.test(text)) || '';
    const total = Number(countText.match(/共\s*(\d+)\s*条/)?.[1]);
    const rowTimes = swipeRows().map((row) =>
      clean(row.textContent).match(/\d{4}-\d{2}-\d{2} [0-2]\d:[0-5]\d:[0-5]\d/)?.[0]
    ).filter(Boolean);
    const next = nextSwipeControl(current);
    const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const loading = Array.from(document.querySelectorAll('.layui-table-init, .layui-table-loading, [aria-busy="true"]')).some(visible);
    const emptyText = /^(?:暂无|没有|无)(?:相关)?(?:数据|记录)[。.!！]?$/;
    const main = document.querySelector('.layui-table-main');
    const emptyMarker = Array.from((main || document).querySelectorAll('.layui-none, table td'))
      .some(el => visible(el) && (emptyText.test(clean(el.innerText)) ||
        // The school's loaded empty table renders a blank .layui-none and no
        // pager. Only accept that marker inside the rendered main table.
        (el.matches('.layui-table-view .layui-table-main > .layui-none') &&
          !clean(el.textContent) && el.children.length === 0)));
    const hasDataCells = swipeRows().some(row => Array.from(row.querySelectorAll('td'))
      .some(cell => clean(cell.innerText) && !emptyText.test(clean(cell.innerText))));
    // Empty Layui tables can omit the pager or leave an inert next button.
    // A bare/hidden/loading table or a positive total is not proof of no data.
    const empty = !hasDataCells && rowTimes.length === 0 && (total === 0 || (!Number.isFinite(total) && emptyMarker));
    const sizeControl = swipePageSizeControl();
    const sizeValue = Number(document.querySelector('.layui-laypage-limits select, .pagination select[name="pageSize"], .pager select[name="pageSize"]')?.value);
    // A hidden second control or a URL parameter can narrow an otherwise
    // plausible range. Report only ISO-shaped dates and flags to the collector.
    const params = new URL(location.href).searchParams;
    const values = name => [...new Set([
      ...Array.from(document.querySelectorAll(`[name="${name}"]`), el => el.value),
      ...params.getAll(name)
    ].filter(value => typeof value === 'string' && value.length > 0))];
    const starts = values('startTime'), ends = values('endTime'), singles = values('swipeDate');
    const singleDate = values => values.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(values[0]) ? values[0] : undefined;
    return {
      ready: !loading && (rowTimes.length > 0 || total > 0 || empty),
      records,
      observation: {
        tableState: loading ? 'loading' : empty ? 'empty' : rowTimes.length ? 'rows' :
          main || document.querySelector('table') ? 'unrecognized' : 'missing',
        filterStartDate: singleDate(starts), filterEndDate: singleDate(ends),
        hasActiveDateFilter: starts.length + ends.length + singles.length > 0,
        hasSingleDateFilter: singles.length > 0
      },
      pagination: {
        current, total: Number.isFinite(total) ? total : empty ? 0 : null,
        rowCount: rowTimes.length, signature: JSON.stringify(rowTimes),
        pageSize: Number.isSafeInteger(sizeValue) && sizeValue > 0 ? sizeValue : null,
        hasNext: !empty && Boolean(next),
        canSetPageSize: !empty && !!sizeControl && sizeControl.value !== '90'
      }
    };
  }

  function swipePageSizeControl() {
    return Array.from(document.querySelectorAll('.layui-laypage-limits select, .pagination select[name="pageSize"], .pager select[name="pageSize"]'))
      .find(select => !select.disabled && Array.from(select.options).some(option => option.value === '90' && !option.disabled)) || null;
  }

  function setSwipePageSize() {
    const page = extractSwipePage();
    const select = swipePageSizeControl();
    if (!page.ready || page.pagination.current !== 1 || !page.pagination.canSetPageSize || !select) return false;
    select.value = '90';
    // Use the portal's change handler so its Ajax limit and filters agree.
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function nextSwipeControl(current) {
    const controls = Array.from(document.querySelectorAll('.layui-laypage a, .pagination a, .pagination button, .pager a, .pager button, a[rel="next"], [aria-label="分页"] a, [aria-label="分页"] button'));
    const enabled = controls.filter((el) => !el.closest('.layui-disabled, .disabled, [aria-disabled="true"]') && !el.disabled);
    const next = enabled.find((el) => el.classList.contains('layui-laypage-next') || el.rel === 'next' || /^(?:下一页|下页)\s*[›»>]*$/.test(clean(el.textContent)) ||
      /^(?:下一页|下页)$/.test(el.getAttribute('title') || el.getAttribute('aria-label') || ''));
    if (next) return next;
    // Numbered links are useful when the portal renders only numeric navigation.
    return enabled.find((el) => clean(el.textContent) === String(current + 1)) || null;
  }

  function advanceSwipePage() {
    const page = extractSwipePage();
    if (!page.ready || !page.pagination.hasNext) return false;
    const next = nextSwipeControl(page.pagination.current);
    if (!next) return false;
    // Use the portal's own control, preserving its form filters and session.
    const href = next.getAttribute('href');
    let cancelDefault = false;
    if (href && next.tagName === 'A') {
      let target;
      try { target = new URL(href, location.href); } catch { return false; }
      if (target.protocol === 'javascript:') {
        // Only recognize literal no-ops. Never evaluate or rewrite script URLs.
        const script = target.href.slice('javascript:'.length);
        if (!/^(?:\s*;)*\s*$/.test(script) && !/^\s*void\s*(?:\(\s*0\s*\)|\s+0)\s*;?\s*$/.test(script)) {
          return { errorCode: 'SWIPE_SCRIPT_URL' };
        }
        cancelDefault = true;
      } else if (target.origin !== location.origin || target.pathname !== location.pathname || target.username || target.password) return false;
    }
    // Cancel only the no-op default navigation, without stopping the portal's
    // target or delegated click handlers. Always remove our temporary listener.
    const preventDefault = event => event.preventDefault();
    if (cancelDefault) next.addEventListener('click', preventDefault);
    try { next.click(); }
    finally { if (cancelDefault) next.removeEventListener('click', preventDefault); }
    return true;
  }

  globalThis.__slaiAttendance = { findAttendanceUrl, findRecentSwipeUrl, extractAttendance, extractSwipeRecords, extractSwipePage, setSwipePageSize, advanceSwipePage };
})();
