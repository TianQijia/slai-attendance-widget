const REQUIRED_SECONDS = 6 * 60 * 60;
let currentState = null;
let lastRenderedDate = null;
let viewNow = () => Date.now();
let forceFreeze = () => false;
let mobileView = false;

const $ = (id) => document.getElementById(id);
const { attendanceDateKey, secondsFromDuration, attendanceSeconds } = globalThis.__slaiTime;
const { sanitizeState } = globalThis.__slaiState;
const { diagnoseError, describeDiagnostic, diagnosticReport } = globalThis.__slaiErrors;
const { setReportText, copyReport } = globalThis.__slaiReports;

function shortDuration(seconds, empty = "0 分钟") {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (!hours && !minutes) return empty;
  if (!hours) return `${minutes} 分钟`;
  return minutes ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`;
}

function fullClockDuration(seconds) {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remainder = safe % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatUpdated(state) {
  const summaryOnly = state.summaryUpdatedAt && (!state.updatedAt || Date.parse(state.summaryUpdatedAt) > Date.parse(state.updatedAt));
  const value = summaryOnly ? state.summaryUpdatedAt : state.updatedAt;
  if (!value) return "尚未更新";
  return `${summaryOnly ? "汇总更新于" : "更新于"} ${new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit" }).format(new Date(value))}`;
}

function formatMonth(value) {
  const match = /^(\d{4})-(\d{2})$/.exec(value || "");
  return match ? `${match[1]} 年 ${Number(match[2])} 月` : "本月";
}

function displayMonth(state) {
  return state.month || attendanceDateKey(new Date(viewNow())).slice(0, 7);
}

function swipeClock(timestamp) {
  return timestamp?.match(/\s(\d{2}:\d{2}:\d{2})$/)?.[1] || "";
}

function monthModel(state) {
  const today = attendanceDateKey(new Date(viewNow()));
  const month = displayMonth(state);
  const lastDay = new Date(`${month}-01T00:00:00Z`);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  const summaries = new Map((state.days || []).map(day => [day.date, day]));
  const weekday = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", weekday: "short" });
  const days = Array.from({ length: lastDay.getUTCDate() }, (_, index) => {
    const date = `${month}-${String(index + 1).padStart(2, "0")}`;
    const summary = summaries.get(date);
    return summary ? { ...summary, hasSummary: true } : { date, weekday: weekday.format(new Date(`${date}T00:00:00+08:00`)), type: "", hasSummary: false };
  });

  const workdays = days.filter((day) => day.hasSummary && day.type === "工作日" && day.date < today);
  const qualified = workdays.filter((day) => {
    const seconds = day.date === today ? attendanceSeconds(state, viewNow(), { forceFreeze: forceFreeze() }).seconds : secondsFromDuration(day.duration);
    return seconds >= REQUIRED_SECONDS;
  }).length;
  return { today, month, days, summary: `${qualified} / ${workdays.length} 天达标 · 历史` };
}

function dayPresentation(day, state) {
  const today = attendanceDateKey(new Date(viewNow()));
  const attendance = day.date === today ? attendanceSeconds(state, viewNow(), { forceFreeze: forceFreeze() }) : null;
  const seconds = attendance ? attendance.seconds : secondsFromDuration(day.duration);
  const isFuture = day.date > today;
  return {
    seconds, isFuture, isToday: day.date === today,
    tone: day.type !== "工作日" || isFuture ? "off" : seconds >= REQUIRED_SECONDS ? "good" : "short",
    type: day.date === today ? "今日估算" : day.hasSummary ? day.type || "未分类" : isFuture ? "未到日期" : "待同步",
    duration: attendance ? (attendance.available ? fullClockDuration(seconds) : "--:--:--") : !day.hasSummary ? "--:--:--" : (day.duration === "0" ? "0:00:00" : day.duration)
  };
}

function renderDays(state) {
  const list = $("dayList");
  const { today, month, days, summary } = monthModel(state);
  if ($("monthLabel")) $("monthLabel").textContent = month === today.slice(0, 7) ? "本月记录" : "历史记录 · 本月待同步";
  $("monthSummary").textContent = summary;
  if (globalThis.__slaiDesktop) { globalThis.__slaiDesktop.renderMonth({ today, month, days }, state); return; }

  list.innerHTML = days.map((day) => {
    const { tone, type, duration } = dayPresentation(day, state);
    const dateParts = day.date.split("-");
    const label = `${Number(dateParts[1])}/${Number(dateParts[2])}`;
    return `
      <div class="day-row ${day.date === today ? "today" : ""}">
        <div class="day-date"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(day.weekday || "")}</span></div>
        <span class="day-type">${escapeHtml(type)}</span>
        <span class="day-time ${tone}" ${day.date === today ? 'id="todayRowDuration"' : ""}>${escapeHtml(duration)}</span>
      </div>`;
  }).join("");

  const todayRow = list.querySelector(".today");
  // Center within the history list without moving the phone's whole page.
  if (todayRow) list.scrollTop = todayRow.offsetTop - (list.clientHeight - todayRow.clientHeight) / 2;
}

function renderToday(state) {
  const attendance = attendanceSeconds(state, viewNow(), { forceFreeze: forceFreeze() });
  const latestSwipe = attendance.lastEffectiveSwipe;
  const seconds = attendance.seconds;
  const remaining = Math.max(0, (state.requiredSeconds || REQUIRED_SECONDS) - seconds);
  const complete = attendance.available && remaining === 0;
  const progress = Math.min(1, seconds / (state.requiredSeconds || REQUIRED_SECONDS));

  $("todayDuration").textContent = attendance.available ? fullClockDuration(seconds) : "--:--:--";
  const todayRowDuration = $("todayRowDuration");
  if (todayRowDuration) todayRowDuration.textContent = $("todayDuration").textContent;
  $("remainingLabel").textContent = complete ? "今日状态" : "距离完成";
  $("remaining").textContent = !attendance.available ? "--" : complete ? "已达标" : shortDuration(remaining);
  $("remaining").parentElement.classList.toggle("done", complete);
  $("progressRing").style.setProperty("--progress", `${progress * 360}deg`);
  $("monthTitle").textContent = formatMonth(displayMonth(state));
  $("updatedAt").textContent = formatUpdated(state);
  if ($("summaryUpdatedAt")) $("summaryUpdatedAt").textContent = "学校汇总更新于 " + formatInstant(state.summaryUpdatedAt);

  const statusDot = $("statusDot");
  statusDot.className = "status-dot";
  if (state.status === "ok" && !attendance.frozen) statusDot.classList.add("ok");
  if (state.status === "error") statusDot.classList.add("error");
  const source = $("dataSource");
  if (source) {
    source.textContent = attendance.available ? (attendance.frozen ? "上次完整结果 · " : "今日按进出明细估算 · ") + "同步于 " + formatInstant(attendance.updatedAt) : "暂无可靠数据";
    const history = state.lastCompleteToday?.history;
    if (attendance.available && history) {
      const range = history.start ? `（${history.start} 至 ${history.end}）` : "";
      const size = history.pageSize ? `，每页 ${history.pageSize} 条` : "";
      source.textContent += `。学生进出历史记录${range}已读完 ${history.pages} 页，共 ${history.rows} 条${size}。条数按筛选校园闸机前计算。`;
    }
  }
  if (!attendance.available) {
    $("statusText").textContent = ["partial", "auth", "error"].includes(state.status) ? state.message : "暂无可靠数据";
  } else if (attendance.frozen) {
    $("statusText").textContent = state.status === "ok" ? "估算已暂停 · 上次完整结果" : state.message;
  } else if (attendance.onCampus) {
    $("statusText").textContent = `当前在校 · ${swipeClock(latestSwipe?.timestamp)} 起实时计时`;
  } else if (state.status === "ok" && latestSwipe?.direction === "出门") {
    $("statusText").textContent = `当前离校 · ${swipeClock(latestSwipe.timestamp)} 起暂停`;
  } else {
    $("statusText").textContent = "今日完整明细暂无校园进出记录";
  }
  globalThis.__slaiDesktop?.renderToday(attendance, state);
}

function formatInstant(value) {
  if (!value) return "尚未更新";
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(value));
}
function render(state) {
  state = sanitizeState(state);
  currentState = state;
  lastRenderedDate = attendanceDateKey(new Date(viewNow()));
  $("todayLabel").textContent = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "long", day: "numeric", weekday: "long" }).format(new Date(lastRenderedDate + "T12:00:00+08:00")) + " · 考勤日";
  renderToday(state);
  $("monthTitle").textContent = formatMonth(displayMonth(state));
  $("updatedAt").textContent = formatUpdated(state);
  if ($("summaryUpdatedAt")) $("summaryUpdatedAt").textContent = "学校汇总更新于 " + formatInstant(state.summaryUpdatedAt);
  $("authCard").classList.toggle("hidden", mobileView || state.status !== "auth");
  renderDays(state);
  renderDiagnostic(state);
  updateNextRefresh();
}

function renderDiagnostic(state) {
  $("diagnosticCard").classList.toggle("hidden", !state.diagnostic);
  if (!state.diagnostic) {
    setReportText($("diagnosticReport"), "", $("copyStatus"));
    return;
  }
  let version = "";
  try { version = chrome.runtime.getManifest?.().version || ""; } catch { /* Old window after extension reload. */ }
  $("diagnosticAction").textContent = describeDiagnostic(state.diagnostic).action;
  setReportText($("diagnosticReport"), diagnosticReport(state.diagnostic, { version, status: state.status }), $("copyStatus"));
}

async function copyDiagnostic() {
  await copyReport($("diagnosticReport"), $("copyStatus"), "已复制排错信息");
}

function updateNextRefresh() {
  if (currentState && lastRenderedDate !== attendanceDateKey(new Date(viewNow()))) { render(currentState); return; }
  if (mobileView) { if (currentState) renderToday(currentState); return; }
  if (currentState) renderToday(currentState);
  if (!currentState?.nextRefreshAt) {
    $("nextRefresh").textContent = currentState?.status === "auth" ? "等待登录 · 自动刷新已暂停" : "每 30 分钟自动刷新";
    return;
  }
  const seconds = Math.max(0, Math.ceil((new Date(currentState.nextRefreshAt).getTime() - Date.now()) / 1000));
  const minutes = Math.ceil(seconds / 60);
  $("nextRefresh").textContent = seconds ? `${minutes} 分钟后自动刷新` : "即将自动刷新";
}


$("copyDiagnostic").addEventListener("click", copyDiagnostic);
