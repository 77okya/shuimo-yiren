/* v81 专项：删除花迹随风 / 水彩改油画 / 接地影常开 */
const { spawn } = require('child_process');
const fs = require('fs');
const OUT = 'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/.tmp';
const ROOT = 'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/outputs/';
const GAME = ROOT + '水墨异人_群侠传_v3.0.html';
const MERGE = ROOT + '水墨异人_体素江湖_合并版.html';
const LAB = ROOT + '水墨异人_画风与着色器实验室.html';
const PORT = 9961, sleep = ms => new Promise(r => setTimeout(r, ms));
const wsOpen = u => new Promise((res, rej) => { const w = new WebSocket(u); w.onopen = () => res(w); w.onerror = rej; });
function mk(ws) { let id = 0; const p = {}; ws.addEventListener('message', e => { const o = JSON.parse(e.data); if (o.id && p[o.id]) { p[o.id](o); delete p[o.id]; } }); return (m, x = {}) => new Promise(r => { const i = ++id; p[i] = r; ws.send(JSON.stringify({ id: i, method: m, params: x })); }); }

(async () => {
  const errs = [];
  const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
    '--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + OUT + '/edge_v81',
    '--window-size=1440,810', '--hide-scrollbars', '--mute-audio', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader', '--no-first-run', 'about:blank'
  ], { stdio: 'ignore' });
  let v = null;
  for (let i = 0; i < 60; i++) { try { v = await fetch('http://127.0.0.1:' + PORT + '/json/version').then(r => r.json()); if (v) break; } catch (_) {} await sleep(300); }
  const bws = await wsOpen(v.webSocketDebuggerUrl), bs = mk(bws);
  async function page(url, waitFight) {
    const label = url.split('/').pop().slice(0, 24);
    const ct = await bs('Target.createTarget', { url: 'about:blank' }), tid = ct.result.targetId;
    const list = await fetch('http://127.0.0.1:' + PORT + '/json/list').then(x => x.json());
    const ws = await wsOpen(list.find(x => x.id === tid).webSocketDebuggerUrl), S = mk(ws);
    await S('Page.enable'); await S('Runtime.enable');
    ws.addEventListener('message', e => {
      const o = JSON.parse(e.data);
      if (o.method === 'Runtime.consoleAPICalled' && o.params.type === 'error') errs.push('[' + label + '] console: ' + o.params.args.map(a => a.value || a.description).join(' ').slice(0, 300));
      if (o.method === 'Runtime.exceptionThrown') {
        const d = o.params.exceptionDetails;
        errs.push('[' + label + '] exception: ' + (d.text || '') + ' ' + ((d.exception && (d.exception.description || d.exception.value)) || '').slice(0, 240));
      }
    });
    await S('Page.navigate', { url });
    const ev = async x => { const r = await S('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 600)); return r.result && r.result.result ? r.result.result.value : null; };
    if (waitFight) {
      for (let i = 0; i < 150; i++) { const p = await ev('(function(){try{if(window.__DBG&&window.__DBG.S){__DBG.skipIntro();return __DBG.S.phase;}}catch(e){}return null;})()'); if (p === 'fight') break; await sleep(300); }
    }
    return { ws, S, ev, tid };
  }
  const shot = async (pg, name) => {
    const r = await pg.S('Page.captureScreenshot', { format: 'png' });
    const p = ROOT + name;
    fs.writeFileSync(p, Buffer.from(r.result.data, 'base64'));
    console.log('SHOT ' + p);
  };

  let pass = 0, fail = 0;
  const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? ' ' + x : '')); ok ? pass++ : fail++; };

  /* ---------- 格斗成品 ---------- */
  const pg = await page('file:///' + GAME.replace(/\\/g, '/') + '?auto=1&shader=1&style=0', true);
  const ev = pg.ev;
  await sleep(900);

  const meta = await ev('JSON.stringify({names:window.__WG_POST.names,keys:window.__WG_POST.keys,style:window.__WG_POST.style})');
  const M = JSON.parse(meta);
  check('画风数=6 且已无「花迹随风」', M.names.length === 6 && !M.names.includes('花迹随风'), JSON.stringify(M.names));
  check('第四款为油画厚涂', M.names[4] === '油画厚涂', M.names[4]);
  check('key 用 oil，已无 petal / water', M.keys.includes('oil') && !M.keys.includes('petal') && !M.keys.includes('water'), JSON.stringify(M.keys));

  const clamp = await ev('(function(){try{__WG_POST.setStyle(6,true);const a=__WG_POST.style;__WG_POST.setStyle(4,true);return JSON.stringify({a:a,b:__WG_POST.style});}catch(e){return "ERR "+e;}})()');
  const C = JSON.parse(clamp);
  check('style=6 已越界回退为原画风', C.a === -1, 'a=' + C.a);
  check('切到油画画风生效', C.b === 4, 'b=' + C.b);
  await sleep(900);
  const oil = await ev('(function(){try{const r=__DBG.WORLD.rdr.getContext();return JSON.stringify({gl:r.getError(),on:__DBG.WORLD.post&&__DBG.WORLD.post.enabled,fs:r.getShaderPrecisionFormat?1:0});}catch(e){return "ERR "+e;}})()');
  const O = JSON.parse(oil);
  check('油画画风编译渲染 glError=0', O.gl === 0 && O.on === true, JSON.stringify(O));
  await shot(pg, '水墨异人_v81_油画画风实拍.png');

  const line = await ev('(function(){try{__WG_POST.setStyle(5,true);return __WG_POST.style;}catch(e){return "ERR "+e;}})()');
  await sleep(600);
  const gl2 = await ev('__DBG.WORLD.rdr.getContext().getError()');
  check('线稿仍可用且 glError=0', line === 5 && gl2 === 0, 'style=' + line + ' gl=' + gl2);

  const sh = await ev('JSON.stringify({on:window.__WG_SHADOW.on,dbg:window.__WG_SHADOW.debug()})');
  const S1 = JSON.parse(sh);
  const vis = Object.keys(S1.dbg.av || {}).map(k => S1.dbg.av[k].visible);
  check('接地影默认常开', S1.on === true && vis.length > 0 && vis.every(x => x === true), JSON.stringify(S1.dbg.av));
  const shBtn = await ev('(function(){const b=document.getElementById("shadowDockBtn");return b?b.classList.contains("on"):null;})()');
  check('面板「影」按钮高亮', shBtn === true, String(shBtn));
  const dock = await ev('JSON.stringify({s:document.getElementById("sdList").children.length,f:document.getElementById("fxDockList").children.length})');
  const D = JSON.parse(dock);
  check('画风面板 6 款 + 原 = 7 枚；特效 4 + 影 = 5 枚', D.s === 7 && D.f === 5, JSON.stringify(D));
  await ev('__WG_POST.setStyle(0,true)');
  await sleep(500);
  await shot(pg, '水墨异人_v81_接地影常开实拍.png');

  let bad = 0;
  for (let i = 0; i < 6; i++) {
    const s = await ev('(function(){try{__WG_SKILL_STYLE.ult();return __WG_POST.style;}catch(e){return 99;}})()');
    if (s > 5 || s < -1) bad++;
    await sleep(260);
  }
  check('技能/大招随机画风不会抽到已删除的第 7 款', bad === 0, 'bad=' + bad);

  /* ---------- 别名与回退 ---------- */
  const p2 = await page('file:///' + GAME.replace(/\\/g, '/') + '?auto=1&shader=1&style=water', true);
  const s2 = await p2.ev('window.__WG_POST.style');
  check('?style=water 兼容别名 → 油画(4)', s2 === 4, 'style=' + s2);
  const p3 = await page('file:///' + GAME.replace(/\\/g, '/') + '?auto=1&style=petal', true);
  const s3 = await p3.ev('window.__WG_POST.style');
  check('?style=petal 已失效 → 原画风(-1)', s3 === -1, 'style=' + s3);

  /* ---------- 体素合并版外壳 ---------- */
  const p4 = await page('file:///' + MERGE.replace(/\\/g, '/') + '#nointro', false);
  await sleep(2500);
  let V = null;
  for (let i = 0; i < 40; i++) {
    const raw = await p4.ev('JSON.stringify({names:window.__WG_VOX_STYLE&&window.__WG_VOX_STYLE.names,sh:window.__WG_VOX_SHADOW&&window.__WG_VOX_SHADOW.debug(),btns:document.querySelectorAll("#voxStyleDock button").length})');
    V = JSON.parse(raw);
    if (V.btns > 0) break;
    await sleep(400);
  }
  check('主壳画风 6 款、无花迹随风', V.names && V.names.length === 6 && !V.names.includes('花迹随风'), JSON.stringify(V.names));
  check('主壳接地影默认开', V.sh && V.sh.on === true && V.sh.cast === true, JSON.stringify(V.sh));
  check('主壳面板 原+6+影 = 8 枚', V.btns === 8, 'btns=' + V.btns);
  const voxStyle = await p4.ev('(function(){try{__WG_VOX_STYLE.setStyle(4,true);return JSON.stringify(__WG_VOX_SHADOW.debug());}catch(e){return "ERR "+e;}})()');
  const VS = JSON.parse(voxStyle);
  check('切到油画后主壳接地影仍常开', VS.on === true && VS.cast === true && VS.style === 4, JSON.stringify(VS));
  await sleep(1200);
  await shot(p4, '水墨异人_v81_主壳油画与接地影实拍.png');

  /* ---------- 实验室 ---------- */
  const p5 = await page('file:///' + LAB.replace(/\\/g, '/'), false);
  await sleep(1500);
  const lab = await p5.ev('JSON.stringify({n:(typeof WG_STYLE_NAMES!=="undefined")?WG_STYLE_NAMES.length:-1,names:(typeof WG_STYLE_NAMES!=="undefined")?WG_STYLE_NAMES:null,err:!!document.querySelector(".err"),tabs:document.getElementById("tabs")?document.getElementById("tabs").children.length:-1})');
  const L = JSON.parse(lab);
  check('实验室六画风且着色器编译通过', L.n === 6 && L.err === false && L.tabs === 11, JSON.stringify({ n: L.n, err: L.err, tabs: L.tabs }));

  check('运行期无 console error', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log('RESULT pass=' + pass + ' fail=' + fail);
  try { await bs('Browser.close'); } catch (_) {}
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('PROBE_ERR', e); process.exit(2); });
