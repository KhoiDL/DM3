/**
 * Drives the live animated dashboard backdrop on the sign-in landing page.
 * Uses only solid flat colors from the app palette (no gradients).
 * Automatically stops when the user signs in to avoid background CPU work.
 */

let _timerId = null;

const HEAT_COLORS = [
  'var(--bg-subtle)',
  'rgba(0, 113, 227, 0.22)',
  'rgba(0, 113, 227, 0.48)',
  'rgba(0, 155, 119, 0.65)',
  '#0071e3',
  '#009B77',
];

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function initHeatmap() {
  const wrap = document.getElementById('dashHeatmap');
  if (!wrap || wrap.children.length > 0) return;
  for (let i = 0; i < 64; i++) {
    const cell = document.createElement('span');
    cell.className = 'dash-heat-cell';
    cell.style.background = HEAT_COLORS[randInt(0, HEAT_COLORS.length - 1)];
    wrap.appendChild(cell);
  }
}

function tickDashboard() {
  // 1. KPI counters
  const tasksVal = randInt(112, 168);
  const onTimeVal = (89 + Math.random() * 9.5).toFixed(1);
  const velocityVal = randInt(38, 64);
  const lateVal = randInt(1, 7);

  const elTasks = document.getElementById('dashKpiTasks');
  const elOnTime = document.getElementById('dashKpiOnTime');
  const elVelocity = document.getElementById('dashKpiVelocity');
  const elLate = document.getElementById('dashKpiLate');
  const elDeltaTasks = document.getElementById('dashDeltaTasks');
  const elDeltaOnTime = document.getElementById('dashDeltaOnTime');
  const elDeltaLate = document.getElementById('dashDeltaLate');

  if (elTasks) elTasks.textContent = String(tasksVal);
  if (elOnTime) elOnTime.textContent = `${onTimeVal}%`;
  if (elVelocity) elVelocity.textContent = String(velocityVal);
  if (elLate) elLate.textContent = String(lateVal);
  if (elDeltaTasks) elDeltaTasks.textContent = `+${randInt(4, 19)}%`;
  if (elDeltaOnTime) elDeltaOnTime.textContent = `+${(0.8 + Math.random() * 4.2).toFixed(1)}%`;
  if (elDeltaLate) elDeltaLate.textContent = lateVal > 4 ? `+${lateVal - 3}` : `-${randInt(1, 3)}`;

  // 2. KPI progress mini bars
  document.querySelectorAll('.dash-kpi .dash-mini-bar > span').forEach((bar) => {
    bar.style.width = `${randInt(20, 96)}%`;
  });

  // 3. Throughput line chart (2 series)
  const makePoints = (minY, maxY) => {
    const pts = [];
    for (let i = 0; i <= 9; i++) {
      pts.push(`${i * 40},${randInt(minY, maxY)}`);
    }
    return pts.join(' ');
  };
  const lineA = document.getElementById('dashLineA');
  const lineB = document.getElementById('dashLineB');
  if (lineA) lineA.setAttribute('points', makePoints(14, 72));
  if (lineB) lineB.setAttribute('points', makePoints(36, 94));

  // 4. Status distribution donut chart
  const weights = [randInt(24, 38), randInt(12, 22), randInt(18, 30), randInt(10, 20), randInt(4, 10)];
  const totalW = weights.reduce((a, b) => a + b, 0);
  const C = 2 * Math.PI * 44;
  const segIds = ['dashSegDone', 'dashSegMonitor', 'dashSegProg', 'dashSegTodo', 'dashSegLate'];
  const pctIds = ['dashPctDone', 'dashPctMonitor', 'dashPctProg', 'dashPctTodo', 'dashPctLate'];
  let offset = 0;
  weights.forEach((w, i) => {
    const pct = Math.round((w / totalW) * 100);
    const len = (w / totalW) * C;
    const seg = document.getElementById(segIds[i]);
    if (seg) {
      seg.setAttribute('stroke-dasharray', `${len.toFixed(2)} ${C.toFixed(2)}`);
      seg.setAttribute('stroke-dashoffset', `${(-offset).toFixed(2)}`);
    }
    const pctEl = document.getElementById(pctIds[i]);
    if (pctEl) pctEl.textContent = `${pct}%`;
    offset += len;
  });
  const donutTotal = document.getElementById('dashDonutTotal');
  if (donutTotal) donutTotal.textContent = `${tasksVal} items`;

  // 5. Weekly vertical bars
  let barSum = 0;
  document.querySelectorAll('#dashBars .dash-bar-fill').forEach((bar) => {
    const h = randInt(24, 96);
    barSum += Math.round(h * 0.4);
    bar.style.height = `${h}%`;
  });
  const barSumEl = document.getElementById('dashBarSum');
  if (barSumEl) barSumEl.textContent = `${barSum} tasks`;

  // 6. Mini Gantt bars
  document.querySelectorAll('#dashGantt .dash-gantt-bar').forEach((bar) => {
    const left = randInt(2, 54);
    const maxW = Math.max(18, 96 - left);
    const width = randInt(16, Math.min(48, maxW));
    bar.style.left = `${left}%`;
    bar.style.width = `${width}%`;
  });

  // 7. Activity heatmap (update subset of cells smoothly)
  const cells = document.querySelectorAll('#dashHeatmap .dash-heat-cell');
  if (cells.length) {
    for (let i = 0; i < 14; i++) {
      const idx = randInt(0, cells.length - 1);
      cells[idx].style.background = HEAT_COLORS[randInt(0, HEAT_COLORS.length - 1)];
    }
  }

  // 8. Yearly goal gauge
  const goalPct = randInt(58, 96);
  const gC = 2 * Math.PI * 38;
  const gArc = document.getElementById('dashGoalArc');
  const gTxt = document.getElementById('dashGoalPct');
  if (gArc) gArc.setAttribute('stroke-dasharray', `${((goalPct / 100) * gC).toFixed(2)} ${gC.toFixed(2)}`);
  if (gTxt) gTxt.textContent = `${goalPct}%`;

  // 9. Priority horizontal bars
  document.querySelectorAll('#dashPriorityBars .dash-mini-bar > span').forEach((bar) => {
    bar.style.width = `${randInt(20, 94)}%`;
  });
}

export function startAuthDashboardAnim() {
  if (!document.getElementById('authDashBg')) return;
  initHeatmap();
  if (_timerId) return;
  tickDashboard();
  _timerId = setInterval(tickDashboard, 1600);
}

export function stopAuthDashboardAnim() {
  if (_timerId) {
    clearInterval(_timerId);
    _timerId = null;
  }
}
