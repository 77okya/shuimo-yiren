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
var VOL = 0.72, FADE = 620;
var A = {
  title: null, battle: null,
  mode: 'title', enabled: !OFF, unlocked: false,
  embedded: !!(window.__WG_MUSIC_PARENT),
  err: '', timer: 0, listeners: [], tried: 0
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
    on.volume = v0 + (VOL - v0) * k;
    if (k >= 1){ clearInterval(A.timer); A.timer = 0; }
  }, 33);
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
function debug(){
  function info(a){
    if (!a) return null;
    return {
      playing: !a.paused, time: +a.currentTime.toFixed(2),
      duration: isFinite(a.duration) ? +a.duration.toFixed(2) : null,
      volume: +a.volume.toFixed(2), loop: a.loop
    };
  }
  return {
    on: A.enabled, mode: A.mode, unlocked: A.unlocked, embedded: A.embedded,
    err: A.err, tried: A.tried,
    title: info(A.title), battle: info(A.battle)
  };
}
window.WG_MUSIC = {
  boot: boot, play: play, set: set, debug: debug,
  get on(){ return A.enabled; }, get mode(){ return A.mode; }
};
})();
