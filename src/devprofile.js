'use strict';
// Замер скорости запуска — только для разработки (npm start с LISER_PROFILE=<файл>[, LISER_TRACE=<файл>]).
// В установленный Liser этот модуль не загружается.
const fs = require('fs');

const MARKS = ['boot-start', 'boot-loaded', 'boot-applied', 'boot-sidebar', 'nav-start', 'nav-loaded', 'nav-mounted', 'liser-ready', 'liser-painted'];
let trace = null;

// Трасса как во вкладке Performance DevTools — с самого начала загрузки окна
exports.startTrace = (win) => {
  if (!process.env.LISER_TRACE) return;
  const dbg = win.webContents.debugger;
  trace = [];
  dbg.attach('1.3');
  dbg.on('message', (_e, method, params) => { if (method === 'Tracing.dataCollected') trace.push(...params.value); });
  dbg.sendCommand('Tracing.start', {
    categories: 'devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.stack,v8.execute,blink.user_timing' + (process.env.LISER_CPU ? ',disabled-by-default-v8.cpu_profiler' : ''),
    transferMode: 'ReportEvents',
  }).catch(() => {});
};

exports.endTrace = async (win) => {
  if (!trace) return;
  const dbg = win.webContents.debugger;
  const done = new Promise((r) => dbg.on('message', (_e, method) => { if (method === 'Tracing.tracingComplete') r(); }));
  await dbg.sendCommand('Tracing.end');
  await done;
  fs.writeFileSync(process.env.LISER_TRACE, JSON.stringify(trace));
};

// Через 4 с после старта забирает метки времени из окна, пишет их в LISER_PROFILE и закрывает приложение
exports.profileStartup = (getWin, quit) => setTimeout(async () => {
  const win = getWin();
  try {
    const marks = await win.webContents.executeJavaScript(`(() => {
      const m = (x) => Math.round(performance.getEntriesByName(x)[0]?.startTime ?? -1);
      return Object.fromEntries(${JSON.stringify(MARKS)}.map((x) => [x, m(x)]));
    })()`);
    fs.writeFileSync(process.env.LISER_PROFILE, JSON.stringify(marks));
  } catch (err) { fs.writeFileSync(process.env.LISER_PROFILE, String(err)); }
  await exports.endTrace(win);
  quit();
}, 4000);
