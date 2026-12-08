/* ==========================================================
   v89 · 《墨染江湖》内嵌音乐播放模块
   标题版 / 战斗循环版均为 base64 内嵌 MP3，离线可用。
   自动播放策略：页面加载即尝试，被浏览器拒绝时等首次交互解锁。
   合并版内嵌战斗层由主壳统一放音乐（__WG_MUSIC_PARENT），避免两层同时出声。
   ========================================================== */
(function(){
'use strict';
var TITLE_B64 = '__WG_TITLE_B64__';
var BATTLE_B64 = '__WG_BATTLE_B64__';
var Q = '';
try { Q = location.search || ''; } catch (_) {}
var OFF = /[?&](bgm|music)=0/.test(Q);
/* v91：v90 的 0.26 仍盖住短促的攻击/受击声。进一步降到 0.11，
   打击时压到 0.018 并延长到 420ms；游戏侧 SFX 总增益同步抬到 1.35。
   若需现场微调：WG_MUSIC.setVolume(0.08)、WG_MUSIC.setDuck(0.01)。 */
var VOL = 0.11, DUCK_VOL = 0.018, DUCK_MS = 420, FADE = 620;
function duckVol(){ return Math.min(VOL, DUCK_VOL); }
var A = {
  title: null, battle: null,
  mode: 'title', enabled: !OFF, unlocked: false,
  embedded: !!(window.__WG_MUSIC_PARENT),
  err: '', timer: 0, duckTimer: 0, duckUntil: 0,
  listeners: [], tried: 0
};

function mk(b64){
  try {
    if (!b64 || b64.length < 100) return null;
    var bin = atob(b64), n = bin.length, arr = new Uint8Array(n);
    for (var i = 0; i < n; i++) arr[i] = bin.charCodeAt(i);
    var url = URL.createObjectURL(new Blob([arr], { type: 'audio/mpeg' }));
    var a = new Audio(url);
    a.loop = true; a.preload = 'auto'; a.volume = 0;
    return a;
  } catch (e) { A.err = String(e); return null; }
}
function cur(){ return A.mode === 'battle' ? A.battle : A.title; }
function tryPlay(a){
  if (!a) return null;
  var p = null;
  try { p = a.play(); } catch (e) { A.err = String(e); return null; }
  if (p && typeof p.then === 'function'){
    p.then(function(){ A.unlocked = true; A.err = ''; }, function(e){
      A.err = String(e && e.name || e); A.unlocked = false;
    });
  }
  return p;
}
function stopAll(){
  try { clearInterval(A.timer); A.timer = 0; } catch (_) {}
  var ks = ['title', 'battle'];
  for (var i = 0; i < ks.length; i++){
    var a = A[ks[i]];
    if (a){ try { a.pause(); } catch (_) {} a.volume = 0; }
  }
}
function apply(instant){
  var active = A.enabled && !A.embedded && A.unlocked;
  var on = cur(), off = A.mode === 'battle' ? A.title : A.battle;
  if (!active){ stopAll(); return; }
  if (off && off !== on){ try { off.pause(); } catch (_) {} off.volume = 0; }
  if (!on) return;
  tryPlay(on);
  if (instant){ on.volume = VOL; return; }
  try { clearInterval(A.timer); } catch (_) {}
  var v0 = on.volume, t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  A.timer = setInterval(function(){
    var now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    var k = Math.min(1, (now - t0) / FADE);
    var target = now < A.duckUntil ? duckVol() : VOL;
    on.volume = v0 + (target - v0) * k;
    if (k >= 1 && now >= A.duckUntil){ clearInterval(A.timer); A.timer = 0; }
  }, 33);
}
/* 打击音效触发时短暂压低 BGM（ducking），让攻击/受击/大招声透出来。
   游戏侧通过 window.WG_MUSIC.duck() 调用；主壳放乐、iframe 静音时主壳无需 duck。 */
function duck(ms){
  if (!A.enabled || A.embedded) return;
  var a = cur(); if (!a) return;
  var now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  A.duckUntil = now + (ms || DUCK_MS);
  try { a.volume = duckVol(); } catch (_) {}
  try { clearTimeout(A.duckTimer); } catch (_) {}
  A.duckTimer = setTimeout(function(){
    var t = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (t >= A.duckUntil){
      try { a.volume = VOL; } catch (_) {}
      A.duckUntil = 0;
    }
  }, (ms || DUCK_MS) + 40);
}
function tryUnlock(){
  if (A.unlocked || !A.enabled || A.embedded) return;
  A.tried++;
  var a = cur();
  if (!a) return;
  /* 必须先在用户手势的同步调用栈里 play()，再置 unlocked 与推音量 */
  var p = tryPlay(a);
  A.unlocked = true;
  apply(true);
  if (p && typeof p.catch === 'function') p.catch(function(){ A.unlocked = false; });
  clearListeners();
}
function clearListeners(){
  for (var i = 0; i < A.listeners.length; i++){
    try { window.removeEventListener(A.listeners[i][0], A.listeners[i][1], true); } catch (_) {}
  }
  A.listeners = [];
}
function boot(){
  A.title = mk(TITLE_B64);
  A.battle = mk(BATTLE_B64);
  if (!A.enabled || A.embedded){ stopAll(); return; }
  var a = cur();
  if (a){ a.volume = VOL; tryPlay(a); }
  /* autoplay 被拒时，首次 pointerdown / keydown / touchstart 解锁 */
  var evs = ['pointerdown', 'keydown', 'touchstart'];
  for (var i = 0; i < evs.length; i++){
    (function(name){
      var fn = function(){ tryUnlock(); };
      A.listeners.push([name, fn]);
      window.addEventListener(name, fn, true);
    })(evs[i]);
  }
  /* 合并版 iframe 收到主壳的 pause/resume 指令时直接停/起 */
  window.addEventListener('message', function(e){
    try {
      var d = e.data;
      if (!d) return;
      if (d.wgCmd === 'pause'){ stopAll(); }
      else if (d.wgCmd === 'resume' && A.enabled && !A.embedded){ A.unlocked = true; apply(true); }
    } catch (_) {}
  });
}
function play(mode){
  mode = (mode === 'battle') ? 'battle' : 'title';
  if (mode === A.mode){ if (A.unlocked && !A.embedded) apply(false); return; }
  A.mode = mode;
  if (A.embedded){ stopAll(); return; }
  apply(false);
}
function set(on){
  /* URL 的 ?bgm=0 是硬开关：设置面板同步时不能把它覆盖回来。 */
  A.enabled = !OFF && !!on;
  if (!A.enabled || A.embedded){ stopAll(); return; }
  if (!A.unlocked){ var a = cur(); if (a){ a.volume = VOL; tryPlay(a); } }
  else apply(false);
}
/* v91：运行期微调，便于在同一会话里试听不同平衡，不必重打包。 */
function setVolume(v){
  if (typeof v !== 'number' || !isFinite(v)) return VOL;
  VOL = Math.max(0, Math.min(1, v));
  var a = cur(), now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  if (a) a.volume = now < A.duckUntil ? duckVol() : VOL;
  if (A.unlocked && A.enabled && !A.embedded) apply(false);
  return VOL;
}
function setDuck(v){
  if (typeof v !== 'number' || !isFinite(v)) return DUCK_VOL;
  DUCK_VOL = Math.max(0, Math.min(1, v));
  if (A.enabled && !A.embedded && (typeof performance !== 'undefined' ? performance.now() : Date.now()) < A.duckUntil){
    var a = cur(); if (a) a.volume = duckVol();
  }
  return DUCK_VOL;
}
/* v90：供游戏在打击音效触发时调用，短时压低 BGM 让出声场。 */
function sfxDuck(kind){
  if (kind === 'ult' || kind === 'ko') duck(DUCK_MS * 2.4);
  else duck(DUCK_MS);
}
function debug(){
  function info(a){
    if (!a) return null;
    return {
      playing: !a.paused, time: +a.currentTime.toFixed(2),
      duration: isFinite(a.duration) ? +a.duration.toFixed(2) : null,
      volume: +a.volume.toFixed(3), loop: a.loop
    };
  }
  var now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  return {
    on: A.enabled, mode: A.mode, unlocked: A.unlocked, embedded: A.embedded,
    err: A.err, tried: A.tried, vol: VOL, duckVol: duckVol(), duckMs: DUCK_MS,
    ducking: now < A.duckUntil, duckLeft: Math.max(0, Math.round(A.duckUntil - now)),
    title: info(A.title), battle: info(A.battle)
  };
}
window.WG_MUSIC = {
  boot: boot, play: play, set: set, duck: duck, sfxDuck: sfxDuck,
  setVolume: setVolume, setDuck: setDuck, debug: debug,
  get on(){ return A.enabled; }, get mode(){ return A.mode; }
};
})();
