
import * as THREE from 'three';
import { WG_STYLE_FRAG, WG_STYLE_VERT } from './wg_style_frag.mjs';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
/* v46 体素水墨 shader：水面墨线 + 天气淡彩，?vfx=0 回退。 */
const WG_V46_VFX = (()=>{ try { return !/[?&]vfx=0/.test(location.search); } catch(_){ return true; } })();

(function () {
'use strict';

/* ============================================================
   0. 基础
   ============================================================ */
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
/* 深色渐变背景（程序生成，仿芥子沙盘；随天色/天气变化） */
const bgCanvas = document.createElement('canvas');
bgCanvas.width = 256; bgCanvas.height = 256;
const bgCtx = bgCanvas.getContext('2d');
const bgTex = new THREE.CanvasTexture(bgCanvas);
bgTex.colorSpace = THREE.SRGBColorSpace;
scene.background = bgTex;
const _bgA = new THREE.Color(), _bgB = new THREE.Color(), _bgC = new THREE.Color();
let bgKey = '';
function updateBg(col) {
  const key = col.getHexString();
  if (key === bgKey) return;
  bgKey = key;
  _bgA.copy(col).multiplyScalar(0.46);
  _bgB.copy(col).multiplyScalar(0.20);
  _bgC.copy(col).multiplyScalar(0.035);
  const rg = bgCtx.createRadialGradient(132, 88, 6, 128, 128, 205);
  rg.addColorStop(0, '#' + _bgA.getHexString());
  rg.addColorStop(0.38, '#' + _bgB.getHexString());
  rg.addColorStop(1, '#' + _bgC.getHexString());
  bgCtx.fillStyle = rg;
  bgCtx.fillRect(0, 0, 256, 256);
  bgTex.needsUpdate = true;
}
scene.fog = new THREE.FogExp2(0x6d787e, 0.14);

const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.02, 26);

/* ---------- 后期：宣纸墨调（移轴虚化 · 暗角 · 纸纹 · 墨色 · 闪电） ---------- */
const InkShader = {
  uniforms: {
    tDiffuse:  { value: null },
    uTexel:    { value: new THREE.Vector2(1 / 1024, 1 / 1024) },
    uFocus:    { value: 0.52 },   // 焦带中心（屏幕纵向）
    uBand:     { value: 0.16 },   // 清晰带半宽
    uAmount:   { value: 6.0 },    // 虚化强度
    uVig:      { value: 0.42 },   // 暗角
    uGrain:    { value: 0.055 },  // 纸纹颗粒
    uDesat:    { value: 0.10 },   // 去饱和（水墨淡彩）
    uTint:     { value: new THREE.Color(1, 1, 1) },
    uTintAmt:  { value: 0.0 },
    uFlash:    { value: 0.0 },    // 闪电
    uTime:     { value: 0.0 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexel;
    uniform float uFocus, uBand, uAmount, uVig, uGrain, uDesat, uTintAmt, uFlash, uTime;
    uniform vec3 uTint;
    varying vec2 vUv;

    vec3 tap(vec2 uv){ return texture2D(tDiffuse, clamp(uv, vec2(0.001), vec2(0.999))).rgb; }
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

    void main(){
      // 移轴虚化：远离焦带越远越糊
      float d = abs(vUv.y - uFocus);
      float k = smoothstep(uBand, uBand + 0.42, d);
      k *= k;
      vec2 r = uTexel * uAmount * k;

      vec3 c = tap(vUv) * 0.26;
      c += (tap(vUv + vec2(r.x, 0.0)) + tap(vUv - vec2(r.x, 0.0))) * 0.18;
      c += (tap(vUv + vec2(0.0, r.y)) + tap(vUv - vec2(0.0, r.y))) * 0.18;
      c += (tap(vUv + vec2( r.x*0.7,  r.y*0.7)) + tap(vUv - vec2( r.x*0.7,  r.y*0.7))) * 0.1275;
      c += (tap(vUv + vec2( r.x*0.7, -r.y*0.7)) + tap(vUv - vec2( r.x*0.7, -r.y*0.7))) * 0.1275;
      c += (tap(vUv + vec2( r.x*1.9, 0.0)) + tap(vUv - vec2( r.x*1.9, 0.0))) * 0.0625;
      c += (tap(vUv + vec2(0.0,  r.y*1.9)) + tap(vUv - vec2(0.0,  r.y*1.9))) * 0.0625;

      // 天气染色（沙尘土黄 / 雪青灰 / 雨冷蓝）
      c = mix(c, c * uTint, uTintAmt);

      // 闪电：整屏提亮
      c += vec3(0.85, 0.92, 1.0) * uFlash;

      // 暗角
      vec2 q = (vUv - 0.5) * vec2(1.05, 1.0);
      c *= 1.0 - uVig * pow(clamp(length(q) * 1.45, 0.0, 1.0), 2.2);

      // 去饱和，贴近水墨淡彩
      float lum = dot(c, vec3(0.299, 0.587, 0.114));
      c = mix(c, vec3(lum), uDesat);

      // 宣纸颗粒：纸张纤维是静态的，不能随时间换种子（否则全屏"沙沙"闪）
      float g = hash(floor(vUv / uTexel * 0.5)) - 0.5;
      c += g * uGrain;

      gl_FragColor = vec4(c, 1.0);
    }
  `
};
/* v50：体素江湖主壳画风切换，与格斗版共用 .tmp/style_shader.js 的同一份 GLSL。 */
const WG_VOX_STYLE_NAMES = ['国风水墨','日式卡通','浮世绘版画','像素体素','油画厚涂','黑白线稿'];
const WG_VOX_STYLE_SHORT = ['墨','漫','版','素','油','线'];
const WG_VOX_STYLE_KEYS  = ['ink','anime','ukiyoe','pixel','oil','line'];
const WG_VOX_STYLE_ON = (()=>{ try { return !/[?&]style=off/.test(location.search); } catch(_){ return true; } })();
const WG_VOX_STYLE_INIT = (()=>{
  try {
    const m = /[?&]style=([a-z0-9]+)/i.exec(location.search);
    if (!m) return -1;   /* v50b：默认保留体素江湖原始观感 */
    const k = m[1].toLowerCase();
    if (/^[0-5]$/.test(k)) return parseInt(k, 10);
    /* v81：water 旧名保留为油画别名；petal 已删除，未知值回退原色 */
    const i = WG_VOX_STYLE_KEYS.indexOf(k === 'water' ? 'oil' : k);
    return i >= 0 ? i : -1;
  } catch(_){ return -1; }
})();
const stylePass = new ShaderPass({
  uniforms: {
    tDiffuse:{ value:null },
    uTexel:{ value:new THREE.Vector2() }, uRes:{ value:new THREE.Vector2() },
    uStyleA:{ value:WG_VOX_STYLE_INIT }, uStyleB:{ value:WG_VOX_STYLE_INIT },
    uMix:{ value:0 }, uSplit:{ value:-1 },
    uLine:{ value:0.62 }, uGrade:{ value:4.0 }, uPaper:{ value:0.085 },
    uSat:{ value:1.0 }, uBleed:{ value:0.45 }, uWgInk:{ value:1 },
    uWgTime:{ value:0 }, uWgRain:{ value:0 }, uWgWind:{ value:new THREE.Vector2(0.62,0.12) }
  },
  vertexShader: WG_STYLE_VERT, fragmentShader: WG_STYLE_FRAG
});
stylePass.enabled = WG_VOX_STYLE_ON && WG_VOX_STYLE_INIT >= 0;
let wgVoxStyleCur = WG_VOX_STYLE_INIT;
let wgVoxStyleTrans = 0;
const WG_VOX_STYLE_ORIGINAL = -1;
/* v54：主壳接地影总开关。?shadow=0 关闭；画风面板「影」按钮、
   设置面板「投影」勾选框、__WG_VOX_SHADOW 钩子三处双向同步。
   v81：接地影改为常开 —— 不再因为切到 shader 画风就自动关影
   （?shadow=style 恢复旧的「非原色画风自动关影」行为）。 */
let WG_VOX_SHADOW_READY = false;
let WG_VOX_SHADOW_ON = (()=>{ try { return !/[?&]shadow=0/.test(location.search); } catch(_){ return true; } })();
let WG_VOX_SHADOW_USER = WG_VOX_SHADOW_ON;
let WG_VOX_SHADOW_TOUCHED = false;   // v56：用户是否显式改过「影」，决定进战斗是否同步
const WG_VOX_SHADOW_FORCED = (()=>{ try { return /[?&]shadow=(1|style)/.test(location.search); } catch(_){ return false; } })();
function wgVoxShadowOnStyle(i){
  if (!WG_VOX_SHADOW_READY) return;
  /* v81：默认常开；只有显式 ?shadow=style 才保留旧的「画风下自动关影」 */
  if (i >= 0 && WG_VOX_SHADOW_FORCED) wgVoxShadowApply(false, false);
  else wgVoxShadowApply(WG_VOX_SHADOW_USER, false);
}

function wgVoxSetStyle(i, instant){
  const n = WG_VOX_STYLE_NAMES.length;
  i = i === WG_VOX_STYLE_ORIGINAL ? -1 : ((Math.round(i) % n) + n) % n;
  stylePass.enabled = i >= 0;
  const u = stylePass.uniforms;
  if (instant || !stylePass.enabled){
    u.uStyleA.value = i; u.uStyleB.value = i; u.uMix.value = 0; wgVoxStyleTrans = 0;
  } else {
    u.uStyleA.value = Math.round(u.uStyleA.value); u.uStyleB.value = i;
    u.uMix.value = 0; wgVoxStyleTrans = performance.now();
  }
  wgVoxStyleCur = i;
  wgVoxShadowOnStyle(i);
  try { window.__WG_VOX_STYLE.style = i; } catch(e){}
  try { window.dispatchEvent(new CustomEvent('wgvoxstylechange', { detail:{ idx:i } })); } catch(e){}
  const lab = document.getElementById('voxStyleLabel');
  if (lab) lab.textContent = i < 0 ? '原色 · 体素江湖' : WG_VOX_STYLE_NAMES[i];
}
window.__WG_VOX_STYLE = {
  on: WG_VOX_STYLE_ON, style: wgVoxStyleCur, names: WG_VOX_STYLE_NAMES,
  setStyle: wgVoxSetStyle,
  setMix: function(v){ stylePass.uniforms.uMix.value = Math.max(0, Math.min(1, v)); wgVoxStyleTrans = 0; },
  get mix(){ return stylePass.uniforms.uMix.value; }
};
function wgVoxStyleDock(){
  try {
    if (document.getElementById('voxStyleDock')) return;
    const d = document.createElement('div');
    d.id = 'voxStyleDock';
    d.style.cssText = 'position:fixed;left:16px;top:118px;z-index:60;padding:7px 6px 8px;'+
      'background:rgba(235,227,209,.90);border:1px solid rgba(80,70,50,.42);'+
      'box-shadow:0 3px 14px rgba(0,0,0,.25);display:flex;flex-direction:column;'+
      'align-items:center;gap:4px;font:12px/1.2 "Songti SC",serif;color:#3a352c;';
    const hd = document.createElement('div');
    hd.textContent = '画 风';
    hd.style.cssText = 'cursor:pointer;user-select:none;letter-spacing:2px;'+
      'border-bottom:1px dashed rgba(80,70,50,.42);padding-bottom:4px;';
    d.appendChild(hd);
    const lab = document.createElement('div');
    lab.id = 'voxStyleLabel';
    lab.textContent = wgVoxStyleCur < 0 ? '原色 · 体素江湖' : WG_VOX_STYLE_NAMES[wgVoxStyleCur];
    lab.style.cssText = 'font-size:10px;opacity:.78;white-space:nowrap;';
    d.appendChild(lab);
    const list = document.createElement('div');
    list.style.cssText = 'display:flex;flex-direction:column;gap:3px;';
    d.appendChild(list);
    const btns = [];
    ['原'].concat(WG_VOX_STYLE_SHORT).forEach(function(name, k){
      const i = k === 0 ? -1 : k - 1;
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = name;
      b.title = i < 0 ? '原色 · 体素江湖（保留原始观感）' : WG_VOX_STYLE_NAMES[i] + '（' + (i+1) + '）';
      b.style.cssText = 'width:30px;height:23px;border:1px solid rgba(80,70,50,.42);'+
        'background:rgba(255,255,255,.30);color:#3a352c;font:700 12px/1 "Songti SC",serif;cursor:pointer;';
      b.addEventListener('click', function(e){ e.stopPropagation(); wgVoxSetStyle(i); });
      list.appendChild(b); btns.push(b);
    });
    /* v54：独立的一枚「影」按钮管接地影，与六枚画风按钮分开。 */
    const shb = document.createElement('button');
    shb.type = 'button'; shb.id = 'voxShadowBtn'; shb.textContent = '影';
    shb.style.cssText = 'width:30px;height:23px;border:1px solid rgba(80,70,50,.42);'+
      'background:rgba(255,255,255,.30);color:#3a352c;font:700 12px/1 "Songti SC",serif;cursor:pointer;'+
      'margin-top:3px;border-top:1px dashed rgba(80,70,50,.42);';
    shb.addEventListener('click', function(e){ e.stopPropagation(); wgVoxShadowSet(!WG_VOX_SHADOW_ON); });
    list.appendChild(shb);
    wgVoxShadowApply(WG_VOX_SHADOW_ON, false);
    function sync(i){
      btns.forEach(function(b, k){
        const on = (k === 0 && i < 0) || (k > 0 && k - 1 === i);
        b.style.background = on ? '#a8382a' : 'rgba(255,255,255,.30)';
        b.style.color = on ? '#f5ebd8' : '#3a352c';
        b.style.borderColor = on ? '#8d2b20' : 'rgba(80,70,50,.42)';
      });
    }
    window.__wgVoxStyleSync = sync;
    sync(wgVoxStyleCur);
    window.addEventListener('wgvoxstylechange', function(e){ try { sync(e.detail.idx); } catch(e){} });
    hd.addEventListener('click', function(){
      const hid = list.style.display === 'none';
      list.style.display = hid ? '' : 'none';
      lab.style.display = hid ? '' : 'none';
    });
    document.body.appendChild(d);
    wgVoxShadowApply(WG_VOX_SHADOW_ON, false);   // v54：入文档后再刷一次「影」按钮高亮
  } catch(e){}
}
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const inkPass = new ShaderPass(InkShader);
composer.addPass(inkPass);
composer.addPass(stylePass);
composer.addPass(new OutputPass());
function updateComposerSize() {
  const w = window.innerWidth, h = window.innerHeight;
  const pr = renderer.getPixelRatio();
  composer.setSize(w * pr, h * pr);
  inkPass.uniforms.uTexel.value.set(1 / (w * pr), 1 / (h * pr));
  inkPass.uniforms.uAmount.value = 6.0 * pr;
  stylePass.uniforms.uTexel.value.set(1 / (w * pr), 1 / (h * pr));
  stylePass.uniforms.uRes.value.set(w * pr, h * pr);
}
updateComposerSize();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wgVoxStyleDock); else wgVoxStyleDock();

/* 尺寸：案面 y=0.75，沙盘块 1.66 x 1.10，厚 0.09 */
const DESK_Y = 0.75;
const BOARD = { w: 1.66, d: 1.10, t: 0.09 };
const GY = DESK_Y + BOARD.t;            // 台面 0.840
const BASE_BOTTOM = DESK_Y + 0.002;
const WATER_Y = GY - 0.032;             // 水面 0.808
const CH = 0.062;                       // 水深（河床 0.778）
const SITE = { x0: -0.80, x1: 0.80, z0: -0.52, z1: 0.52 };

/* —— 统一人体尺度 ——
   建筑是按"真尺"起的：一层 0.040（≈2.8m）、门洞 0.024（≈1.7m）、
   主街 0.054（≈3.8m）、城门 0.038（≈2.7m）。
   反推 1 单位 ≈ 70m，人高 1.70m ≈ 0.0242。
   此前人物按 0.054 建（≈3.8m 高的巨人），与房屋邻居必然打架：
   化身比屋檐还高、进不去门、卡在巷子里。此处统一按 1.70m 定标，
   村民与化身同用 PPL_H，场景相对角色即"放大"了一倍有余。 */
const PPL_H = 0.0242;                    // 人身高（1.70m）
const PPL_H0 = 0.0538;                   // 原人物模型高（不含斗笠）
const PPL_S = PPL_H / PPL_H0;            // 缩放比 ≈0.45

const RND = (() => { let s = 20261022; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; })();
const rr = (a, b) => a + (b - a) * RND();
const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const sstep = (t) => smooth(clamp(t, 0, 1));
const hash2 = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };

/* ============================================================
   1. 材质 / 色
   ============================================================ */
const _mc = new Map();
function m(color, rough, metal) {
  const k = color + '|' + rough + '|' + metal;
  if (!_mc.has(k)) _mc.set(k, new THREE.MeshStandardMaterial({
    color, roughness: rough === undefined ? 0.92 : rough, metalness: metal === undefined ? 0.02 : metal
  }));
  return _mc.get(k);
}

const C = {
  earth: 0x8a8767, dirt: 0x9d8b6d, stone: 0x9d9a92, stoneD: 0x7d7a73,
  sand: 0xb6a886, silt: 0x5d6a63, moss: 0x6f7f58, rock: 0x8b8d8a,
  wood: 0x6b4c33, woodD: 0x4a3423, woodL: 0x8a6845, post: 0x5f4630,
  plaster: 0xdcd6c6, plasterD: 0xc6bfad, rammed: 0x9a8163, rammedD: 0x8a7256,
  tile: 0x4b5156, tileD: 0x3a3f44, tileL: 0x5a6166,
  ink: 0x2b2b28, bamboo: 0x6f8a54, bambooL: 0x8aa06a, bambooD: 0x556b3f,
  tea: 0x5e7c4a, crop: 0x6f7f4e, cropL: 0x869a5f,
  ochre: 0xa8663a, indigo: 0x3f6b7a, gamboge: 0xd9a441, vermilion: 0xb03a2e,
  paper: 0xe9e3d3, paperD: 0xd8d0bc, thatch: 0x8a7a55, thatchD: 0x726444,
  brass: 0xa8905c, bronze: 0x8a7448, celadon: 0x8fa8a0
};

const PALE = new THREE.Color(0xb4bcb6);
const airF = (z) => sstep((-z - 0.10) / 0.44) * 0.30;

/* 跨模块共享的登记表 */
const INTERACT = [];      // 案上可点器物
const SMOKE_SRC = [];     // 烟源
const FORGE = { x: 0, y: 0, z: 0 };
const INN_DOCK = new THREE.Vector3();

/* ============================================================
   2. 体素池
   ============================================================ */
const POOL = [], GLOW = [];
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _sc = new THREE.Vector3(), _UP = new THREE.Vector3(0, 1, 0);
function vox(x, y, z, w, h, d, color, ry) {
  // 深度抖动：给每个体素一个确定性的亚像素微扰，错开分件之间的严格共面，
  // 消除转动视角时墙面/柱面互相争夺深度造成的"一闪一闪"（幅度 < 0.02 屏幕像素）
  const seq = POOL.length;
  const jx = (((seq * 37) % 97) / 97 - 0.5) * 0.00030;
  const jy = (((seq * 61) % 89) / 89 - 0.5) * 0.00030;
  const jz = (((seq * 83) % 101) / 101 - 0.5) * 0.00030;
  _v.set(x + jx, y + jy, z + jz);
  _q.setFromAxisAngle(_UP, ry || 0);
  _sc.set(w, h, d);
  const col = new THREE.Color(color).lerp(PALE, airF(z));
  POOL.push({ m: new THREE.Matrix4().compose(_v, _q, _sc), c: col });
}
function voxBox(x, y, z, w, h, d, color, ry) { vox(x, y + h / 2, z, w, h, d, color, ry); }
function glowBox(x, y, z, w, h, d, color, ry) {
  const seq = GLOW.length;
  _v.set(x + (((seq * 41) % 89) / 89 - 0.5) * 0.00009,
    y + h / 2 + (((seq * 67) % 101) / 101 - 0.5) * 0.00009,
    z + (((seq * 53) % 97) / 97 - 0.5) * 0.00030);
  _q.setFromAxisAngle(_UP, ry || 0);
  _sc.set(w, h, d);
  GLOW.push({ m: new THREE.Matrix4().compose(_v, _q, _sc), c: new THREE.Color(color) });
}

/* —— 纯装饰实例层：草、碎石、叶簇等小件不进碰撞池，避免拖慢第一人称 —— */
const DET_BOX = [], DET_BLOB = [], DET_CYL = [];
const _dv = new THREE.Vector3(), _dq = new THREE.Quaternion(), _ds = new THREE.Vector3();
const _de = new THREE.Euler();
function dPut(list, x, y, z, w, h, d, color, rx, ry, rz) {
  _de.set(rx || 0, ry || 0, rz || 0);
  _dq.setFromEuler(_de);
  _v.set(x, y, z); _sc.set(w, h, d);
  list.push({
    m: new THREE.Matrix4().compose(_dv.set(x, y, z), _dq, _ds.set(w, h, d)),
    c: new THREE.Color(color).lerp(PALE, airF(z))
  });
}
function dBox(x, y, z, w, h, d, color, rx, ry, rz) { dPut(DET_BOX, x, y, z, w, h, d, color, rx, ry, rz); }
function dBx(x, y0, z, w, h, d, color, rx, ry, rz) { dBox(x, y0 + h / 2, z, w, h, d, color, rx, ry, rz); }
function dBlob(x, y, z, w, h, d, color, rx, ry, rz) { dPut(DET_BLOB, x, y, z, w, h, d, color, rx, ry, rz); }
function dCyl(x, y, z, w, h, d, color, rx, ry, rz) { dPut(DET_CYL, x, y, z, w, h, d, color, rx, ry, rz); }
function buildDetails() {
  const defs = [
    [DET_BOX, new THREE.BoxGeometry(1, 1, 1)],
    [DET_BLOB, new THREE.IcosahedronGeometry(0.5, 0)],
    [DET_CYL, new THREE.CylinderGeometry(0.5, 0.5, 1, 10)]
  ];
  defs.forEach(([list, geo]) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.94, metalness: 0.02 }), list.length);
    list.forEach((o, i) => { im.setMatrixAt(i, o.m); im.setColorAt(i, o.c); });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.receiveShadow = true;
    im.name = 'detail';
    scene.add(im);
  });
}
function instancedIn(parent, geo, items, shadow) {
  if (!items.length) return null;
  const im = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.93, metalness: 0 }), items.length);
  items.forEach((o, i) => { im.setMatrixAt(i, o.m); im.setColorAt(i, o.c); });
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.castShadow = !!shadow; im.receiveShadow = true;
  parent.add(im);
  return im;
}
/* 摆进 swayGroup 的实例项：坐标按世界坐标给，内部减去支点 */
function itemBox(arr, ox, oy, oz, x, y0, z, w, h, d, color, rx, ry, rz) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0));
  arr.push({
    m: new THREE.Matrix4().compose(new THREE.Vector3(x - ox, y0 + h / 2 - oy, z - oz), q, new THREE.Vector3(w, h, d)),
    c: new THREE.Color(color).lerp(PALE, airF(z))
  });
}
function itemBlob(arr, ox, oy, oz, x, y, z, w, h, d, color, rx, ry, rz) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0));
  arr.push({
    m: new THREE.Matrix4().compose(new THREE.Vector3(x - ox, y - oy, z - oz), q, new THREE.Vector3(w, h, d)),
    c: new THREE.Color(color).lerp(PALE, airF(z))
  });
}
function itemCyl(arr, ox, oy, oz, x, y0, z, w, h, d, color, rx, ry, rz) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0));
  arr.push({
    m: new THREE.Matrix4().compose(new THREE.Vector3(x - ox, y0 + h / 2 - oy, z - oz), q, new THREE.Vector3(w, h, d)),
    c: new THREE.Color(color).lerp(PALE, airF(z))
  });
}

/* ============================================================
   精细构件库：每件物品都由墙片 / 柱梁 / 板条 / 箍圈拼成，
   不再用「一个大方块」代替房屋、器皿和构筑物。
   ============================================================ */
/* 带门窗洞的墙片。axis='x' 沿 x 延伸，axis='z' 沿 z 延伸。
   holes: [{ x: 洞口中心(横向世界坐标), w, y: 相对 y0 的高度, h }] */
function wallRun(axis, cx, cz, y0, len, h, thick, col, holes) {
  const c0 = axis === 'x' ? cx : cz;
  const lo = c0 - len / 2, hi = c0 + len / 2;
  const ys = [y0, y0 + h];
  (holes || []).forEach(o => {
    const a = clamp(y0 + (o.y || 0), y0, y0 + h);
    ys.push(a, clamp(a + (o.h || h), y0, y0 + h));
  });
  ys.sort((a, b) => a - b);
  const bands = ys.filter((v, i) => i === 0 || v - ys[i - 1] > 1e-7);
  for (let j = 0; j < bands.length - 1; j++) {
    const yb = bands[j], yt = bands[j + 1];
    if (yt - yb < 1e-7) continue;
    const active = (holes || []).map(o => {
      const a = y0 + (o.y || 0);
      return { a: Math.max(lo, o.x - o.w / 2), b: Math.min(hi, o.x + o.w / 2), lo: a, hi: a + (o.h || h) };
    }).filter(o => o.a < o.b && o.lo <= yb + 1e-7 && o.hi >= yt - 1e-7).sort((a, b) => a.a - b.a);
    let cur = lo;
    const put = (a, b) => {
      if (b - a < 0.0007) return;
      const mid = (a + b) / 2;
      if (axis === 'x') voxBox(mid, yb, cz, b - a, yt - yb, thick, col);
      else voxBox(cx, yb, mid, thick, yt - yb, b - a, col);
    };
    active.forEach(o => { put(cur, o.a); cur = Math.max(cur, o.b); });
    put(cur, hi);
  }
}
/* 基础：两皮错缝条石 + 四角 corner stone */
function stoneBase(cx, cz, y0, w, d, h) {
  voxBox(cx, y0, cz, w + 0.004, h * 0.45, d + 0.004, C.stoneD);
  voxBox(cx, y0 + h * 0.45, cz, w, h * 0.55, d, C.stone);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    voxBox(cx + sx * (w / 2 - 0.003), y0, cz + sz * (d / 2 - 0.003),
      0.007, h + 0.0008, 0.007, C.stone);   // 角石顶面略出头，避免与上层石皮共面
  });
}
/* 木构骨架：角柱、地栿、腰串、额枋、间柱 */
function timberFrame(cx, cz, y0, w, d, h, opt) {
  opt = opt || {};
  const t = opt.t || 0.0035, col = opt.col || C.woodD;
  const e = 0.0009;   // 木构比粉墙略凸出，柱头出头：避免与墙片严格共面闪烁
  const zF = cz + d / 2 - t / 2 + e, zB = cz - d / 2 + t / 2 - e;
  const xL = cx - w / 2 + t / 2 - e, xR = cx + w / 2 - t / 2 + e;
  [[xL, zF], [xR, zF], [xL, zB], [xR, zB]].forEach(([x, z]) => voxBox(x, y0 - e, z, t, h + 2 * e, t, col));
  [0, opt.mid || h * 0.52, h - t].forEach(y => {
    if (y < -1e-6 || y > h) return;
    voxBox(cx, y0 + y, zF, w + 2 * e, t, t, col); voxBox(cx, y0 + y, zB, w + 2 * e, t, t, col);
    voxBox(xL, y0 + y, cz, t, t, d + 2 * e, col); voxBox(xR, y0 + y, cz, t, t, d + 2 * e, col);
  });
  (opt.frontPosts || []).forEach(x => voxBox(x, y0 - e, zF, t, h + 2 * e, t, col));
  (opt.backPosts || []).forEach(x => voxBox(x, y0 - e, zB, t, h + 2 * e, t, col));
}
/* 木板墙 / 栅栏板：一圈竖板，留门洞 */
function plankWall(cx, cz, y0, w, d, h, col, doorW) {
  const n = Math.max(6, Math.round(w / 0.006));
  for (let i = 0; i < n; i++) {
    const x = cx - w / 2 + (i + 0.5) * w / n;
    if (doorW && Math.abs(x - cx) < doorW / 2) continue;
    const shade = (i % 3 === 0) ? C.woodD : col;
    voxBox(x, y0, cz + d / 2 - 0.002, w / n * 0.86, h, 0.004, shade, 0);
    voxBox(x, y0, cz - d / 2 + 0.002, w / n * 0.86, h, 0.004, shade, 0);
  }
  const m = Math.max(4, Math.round(d / 0.007));
  for (let i = 0; i < m; i++) {
    const z = cz - d / 2 + (i + 0.5) * d / m;
    voxBox(cx - w / 2 + 0.002, y0, z, 0.004, h, d / m * 0.86, i % 3 ? col : C.woodD);
    voxBox(cx + w / 2 - 0.002, y0, z, 0.004, h, d / m * 0.86, i % 3 ? col : C.woodD);
  }
  voxBox(cx, y0 + h * 0.26, cz + d / 2 - 0.002, w, 0.003, 0.004, C.wood);
  voxBox(cx, y0 + h * 0.74, cz + d / 2 - 0.002, w, 0.003, 0.004, C.wood);
}
/* 八角圆器：桶 / 缸 / 盆 / 篮。八片桶板 + 底 + 口沿 + 铁箍，可带水面 */
function octVessel(x, y, z, r, h, col, opt) {
  opt = opt || {};
  const segs = 8, chord = 2 * r * Math.sin(Math.PI / segs) * 1.06;
  for (let k = 0; k < segs; k++) {
    const a = (k + 0.5) / segs * Math.PI * 2;
    const rr2 = r * (opt.belly ? (0.86 + 0.16 * Math.sin(Math.PI * ((k % 2) * 0.5 + 0.25))) : 0.92);
    voxBox(x + Math.cos(a) * rr2, y, z + Math.sin(a) * rr2,
      chord, h, r * 0.34, (k % 3 === 0 && opt.staves !== false) ? opt.shade || col : col, -a - Math.PI / 2);
    // 竖板缝
    if (opt.staves !== false) {
      const aEdge = k / segs * Math.PI * 2;
      voxBox(x + Math.cos(aEdge) * r * 0.95, y + h * 0.08, z + Math.sin(aEdge) * r * 0.95,
        0.0013, h * 0.84, 0.0013, opt.seam || 0x4a3423);
    }
  }
  voxBox(x, y, z, r * 1.62, 0.003, r * 1.62, opt.bottom || col);
  [0.16, 0.72].forEach(t => {
    for (let k = 0; k < segs; k++) {
      const a = (k + 0.5) / segs * Math.PI * 2;
      voxBox(x + Math.cos(a) * r * 0.97, y + h * t, z + Math.sin(a) * r * 0.97,
        chord * 1.03, 0.0025, r * 0.36, opt.hoop || 0x5b5146, -a - Math.PI / 2);
    }
  });
  if (opt.rim !== false) {
    for (let k = 0; k < segs; k++) {
      const a = (k + 0.5) / segs * Math.PI * 2;
      voxBox(x + Math.cos(a) * r * 0.98, y + h, z + Math.sin(a) * r * 0.98,
        chord * 1.05, 0.003, r * 0.40, opt.rimCol || col, -a - Math.PI / 2);
    }
  }
  if (opt.water) voxBox(x, y + h * 0.74, z, r * 1.55, 0.0018, r * 1.55, opt.water);
}
/* 灯笼：八角纸罩 + 竹骨 + 上下盖 + 吊杆 + 流苏 + 内焰 */
function lantern(x, y, z, r, h, col) {
  const layers = 4, segs = 8;
  for (let j = 0; j < layers; j++) {
    const t = (j + 0.5) / layers;
    const rad = r * (0.58 + 0.42 * Math.sin(Math.PI * t));
    const ch = 2 * rad * Math.sin(Math.PI / segs) * 1.10;
    for (let k = 0; k < segs; k++) {
      const a = (k + 0.5) / segs * Math.PI * 2;
      voxBox(x + Math.cos(a) * rad * 0.93, y + j * h / layers, z + Math.sin(a) * rad * 0.93,
        ch, h / layers, rad * 0.34, (k % 2 && j % 2) ? (col || C.vermilion) : (col || C.vermilion), -a - Math.PI / 2);
      const ae = k / segs * Math.PI * 2;
      voxBox(x + Math.cos(ae) * rad * 0.98, y + j * h / layers, z + Math.sin(ae) * rad * 0.98,
        0.0012, h / layers, 0.0012, 0x5b3026);
    }
  }
  voxBox(x, y - 0.0015, z, r * 1.5, 0.002, r * 1.5, C.woodD);
  voxBox(x, y + h, z, r * 1.5, 0.002, r * 1.5, C.woodD);
  voxBox(x, y + h + 0.005, z, 0.0016, 0.010, 0.0016, C.ink);
  for (let k = -1; k <= 1; k++) voxBox(x + k * 0.0015, y - 0.006, z, 0.0012, 0.006, 0.0012, col || C.vermilion);
  glowBox(x, y + h * 0.45, z, r * 0.9, h * 0.5, r * 0.9, 0xffb060);
}
/* 石井：八角井圈 + 井水 + 木架 + 吊桶 */
function stoneWell(x, y, z, r, h) {
  for (let k = 0; k < 8; k++) {
    const a = (k + 0.5) / 8 * Math.PI * 2, ch = 2 * r * Math.sin(Math.PI / 8) * 1.08;
    voxBox(x + Math.cos(a) * r * 0.93, y, z + Math.sin(a) * r * 0.93, ch, h, r * 0.38, k % 2 ? C.stone : C.stoneD, -a - Math.PI / 2);
    voxBox(x + Math.cos(a) * r * 0.95, y + h * 0.52, z + Math.sin(a) * r * 0.95, ch * 1.02, 0.0025, r * 0.40, C.stoneD, -a - Math.PI / 2);
  }
  voxBox(x, y + h * 0.76, z, r * 1.58, 0.0018, r * 1.58, 0x2b3c40);
  [-1, 1].forEach(s => voxBox(x + s * r * 0.90, y + h, z, 0.005, 0.036, 0.005, C.woodD));
  voxBox(x, y + h + 0.036, z, r * 2.3, 0.005, 0.005, C.wood);
  voxBox(x, y + h + 0.024, z, 0.0016, 0.012, 0.0016, 0x6b6258);
  octVessel(x, y + h + 0.010, z, 0.005, 0.009, C.wood, { hoop: C.woodD, staves: false });
}
/* ============================================================
   真正坡面瓦顶：双坡(gable)/四坡攒尖(hip)，一条条瓦垄沿坡铺到檐口，
   加脊筒、垂脊、翘角、瓦当。整顶合成一个 Mesh，不进碰撞池。
   ============================================================ */
const ROOF_GEOS = [];
function roofMesh(cx, cy, cz, w, d, h, col, ridge, kind) {
  const P = [], N = [], C = [];
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const base = new THREE.Color(col), rcol = new THREE.Color(ridge || col);
  const air = airF(cz);
  const tint = c => c.clone().lerp(PALE, air);
  const tri = (a, b, c, cr) => {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
    [a, b, c].forEach(p => { P.push(p.x, p.y, p.z); N.push(n.x, n.y, n.z); C.push(cr.r, cr.g, cr.b); });
  };
  const quad = (a, b, c, d4, cr) => { tri(a, b, c, cr); tri(a, c, d4, cr); };
  // 一条瓦垄：从脊端 a 到檐端 b，梯形截面（底宽顶窄），带侧面明暗
  const strip = (a, b, bw, bh, cr) => {
    const dir = new THREE.Vector3().subVectors(b, a).normalize();
    const side = V(-dir.z, 0, dir.x).normalize(), up = V(0, 1, 0);
    const s = [side.clone().multiplyScalar(-bw / 2), side.clone().multiplyScalar(bw / 2),
      side.clone().multiplyScalar(bw * 0.30).add(up.clone().multiplyScalar(bh)),
      side.clone().multiplyScalar(-bw * 0.30).add(up.clone().multiplyScalar(bh))];
    const A = s.map(o => a.clone().add(o)), B = s.map(o => b.clone().add(o));
    quad(A[0], B[0], B[1], A[1], cr.clone().multiplyScalar(0.74));
    quad(A[1], B[1], B[2], A[2], cr.clone().multiplyScalar(0.88));
    quad(A[2], B[2], B[3], A[3], cr);
    quad(A[3], B[3], B[0], A[0], cr.clone().multiplyScalar(0.80));
    tri(A[0], A[2], A[1], cr); tri(A[0], A[3], A[2], cr);
    tri(B[1], B[2], B[0], cr); tri(B[2], B[3], B[0], cr);
  };
  const cuboid = (x, y, z, sx, sy, sz, cr, ry) => {
    const co = Math.cos(ry || 0), si = Math.sin(ry || 0), q = [];
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([i, j]) => {
      const px = i * sx / 2, pz = j * sz / 2;
      q.push(V(x + px * co - pz * si, y - sy / 2, z + px * si + pz * co));
      q.push(V(x + px * co - pz * si, y + sy / 2, z + px * si + pz * co));
    });
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) % 4;
      quad(q[k * 2], q[k2 * 2], q[k2 * 2 + 1], q[k * 2 + 1], cr);
    }
    quad(q[1], q[3], q[7], q[5], cr); quad(q[0], q[4], q[6], q[2], cr.clone().multiplyScalar(0.8));
  };
  const hw = w / 2, hd = d / 2;
  const strong = tint(base.clone().multiplyScalar(1.05)), shade = tint(base.clone().multiplyScalar(0.78));
  if (kind === 'hip') {
    // 攒尖：四面瓦垄汇聚到宝顶，脊从四角斜上
    const dirs = [[0, 1], [1, 0], [0, -1], [-1, 0]];
    dirs.forEach(([ux, uz]) => {
      const ex = cx + ux * hw, ez = cz + uz * hd;
      const tx = -uz, tz = ux, len = ux ? d : w;
      // 底衬：整面三角，堵住瓦垄之间的缝
      const c1 = V(cx - tx * len / 2 + ux * 0.002, cy, cz - tz * len / 2 + uz * 0.002);
      const c2 = V(cx + tx * len / 2 + ux * 0.002, cy, cz + tz * len / 2 + uz * 0.002);
      tri(c1, c2, V(cx, cy + h, cz), shade);
      const n = Math.max(4, Math.round(len / 0.0085));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n - 0.5;
        const bx = ex + tx * t * len, bz = ez + tz * t * len;
        strip(V(cx + ux * 0.003, cy + h, cz + uz * 0.003), V(bx, cy, bz),
          len / n * 0.94, 0.0022, tint(base.clone().multiplyScalar(0.92 + hash2(i, ux * 3 + uz) * 0.20)));
        // 瓦当
        cuboid(bx, cy - 0.001, bz, len / n * 0.5, 0.0018, 0.0035, rcol, Math.atan2(tx, tz));
      }
      // 垂脊
      strip(V(cx, cy + h, cz), V(ex, cy + 0.001, ez), 0.0035, 0.0030, rcol);
    });
    cuboid(cx, cy + h + 0.002, cz, 0.007, 0.005, 0.007, rcol);
  } else {
    // 双坡：瓦脊沿 x，两坡向 ±z
    const n = Math.max(6, Math.round(w / 0.0085));
    for (let sd of [-1, 1]) {
      // 底衬整面坡：堵住瓦垄间的缝，山墙不再透黑
      quad(V(cx - hw, cy, cz + sd * hd), V(cx + hw, cy, cz + sd * hd),
        V(cx + hw, cy + h, cz), V(cx - hw, cy + h, cz), shade);
      for (let i = 0; i < n; i++) {
        const x = cx - hw + (i + 0.5) * w / n;
        strip(V(x, cy + h, cz), V(x, cy, cz + sd * hd), w / n * 0.94, 0.0024,
          tint(base.clone().multiplyScalar(0.92 + hash2(i, sd + 2) * 0.20)));
        cuboid(x, cy - 0.001, cz + sd * hd, w / n * 0.5, 0.0018, 0.0035, rcol);
      }
    }
    // 两端山墙：三角形白灰墙 + 木博风板
    for (let sx of [-1, 1]) {
      const ex = cx + sx * hw;
      tri(V(ex, cy, cz - hd), V(ex, cy, cz + hd), V(ex, cy + h, cz), tint(new THREE.Color(C.plasterD)));
      strip(V(ex + sx * 0.0015, cy, cz - hd), V(ex + sx * 0.0015, cy + h, cz), 0.0025, 0.0022, rcol);
      strip(V(ex + sx * 0.0015, cy, cz + hd), V(ex + sx * 0.0015, cy + h, cz), 0.0025, 0.0022, rcol);
    }
    // 正脊 + 脊筒
    cuboid(cx, cy + h + 0.001, cz, w * 0.99, 0.004, 0.007, rcol);
    for (let i = 0; i <= Math.round(w / 0.014); i++) {
      cuboid(cx - hw + i * w / Math.round(w / 0.014), cy + h + 0.004, cz, 0.0025, 0.002, 0.005, shade);
    }
    // 垂脊 + 翘角
    for (let sx of [-1, 1]) for (let sz of [-1, 1]) {
      strip(V(cx + sx * hw, cy + h, cz), V(cx + sx * hw, cy, cz + sz * hd), 0.0032, 0.0028, rcol);
      cuboid(cx + sx * (hw + 0.002), cy + 0.004, cz + sz * (hd + 0.002), 0.008, 0.008, 0.008, strong, sx * sz * 0.5);
    }
  }
  // 檐口：封檐板 + 椽头
  for (let sd of [-1, 1]) {
    cuboid(cx, cy - 0.0015, cz + sd * hd, w, 0.003, 0.004, tint(base.clone().multiplyScalar(0.72)));
    for (let i = 0; i <= Math.round(w / 0.013); i++) {
      cuboid(cx - hw + i * w / Math.round(w / 0.013), cy - 0.004, cz + sd * (hd + 0.001), 0.003, 0.003, 0.006, tint(rcol));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.03, side: THREE.DoubleSide }));
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.position.set(0, 0, 0);
  scene.add(mesh); ROOF_GEOS.push(mesh);
  return mesh;
}
/* 小鳞瓦 / 茅草顶：用真正的攒尖坡面，不再叠方块 */
function shingleRoof(cx, cy, cz, w, d, rows, col, dark) {
  return roofMesh(cx, cy, cz, w, d, 0.0045 * rows + 0.003, col, dark || col, 'hip');
}

function buildPools() {
  const g = new THREE.BoxGeometry(1, 1, 1);
  const sm = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ roughness: 0.93, metalness: 0.02 }), POOL.length);
  POOL.forEach((o, i) => { sm.setMatrixAt(i, o.m); sm.setColorAt(i, o.c); });
  sm.castShadow = true; sm.receiveShadow = true;
  sm.instanceMatrix.needsUpdate = true;
  if (sm.instanceColor) sm.instanceColor.needsUpdate = true;
  sm.name = 'voxels';
  scene.add(sm);

  const gm = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff }), Math.max(1, GLOW.length));
  GLOW.forEach((o, i) => { gm.setMatrixAt(i, o.m); gm.setColorAt(i, o.c); });
  gm.instanceMatrix.needsUpdate = true;
  if (gm.instanceColor) gm.instanceColor.needsUpdate = true;
  gm.name = 'glowlits';
  scene.add(gm);
  window.__glowMesh = gm;
}

/* ============================================================
   3. 灯光
   ============================================================ */
const hemi = new THREE.HemisphereLight(0xb9c6c8, 0x3a3630, 0.55);
scene.add(hemi);
const amb = new THREE.AmbientLight(0xffffff, 0.26);
scene.add(amb);

const sun = new THREE.DirectionalLight(0xfff6e2, 2.2);
sun.position.set(1.7, 2.7, 1.1);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = -1.05; sc.right = 1.05; sc.top = 0.95; sc.bottom = -0.95; sc.near = 0.4; sc.far = 6.5;
sun.shadow.bias = -0.0007;
sun.shadow.normalBias = 0.007;
scene.add(sun); scene.add(sun.target);
sun.target.position.set(0, GY, 0);

/* v54 shadow：真实开关实现（此时 sun 已存在）。 */
function wgVoxShadowApply(on, manual){
  WG_VOX_SHADOW_ON = !!on;
  if (manual) WG_VOX_SHADOW_USER = WG_VOX_SHADOW_ON;
  try { sun.castShadow = WG_VOX_SHADOW_ON; } catch(e){}
  try { const c = document.getElementById('cShadow'); if (c) c.checked = WG_VOX_SHADOW_ON; } catch(e){}
  try {
    const btn = document.getElementById('voxShadowBtn');
    if (btn){
      btn.style.background = WG_VOX_SHADOW_ON ? '#a8382a' : 'rgba(255,255,255,.30)';
      btn.style.color = WG_VOX_SHADOW_ON ? '#f5ebd8' : '#3a352c';
      btn.style.borderColor = WG_VOX_SHADOW_ON ? '#8d2b20' : 'rgba(80,70,50,.42)';
      btn.title = WG_VOX_SHADOW_ON ? '接地影：开（点击关闭）' : '接地影：关（点击开启）';
    }
  } catch(e){}
  try { if (window.__WG_VOX_SHADOW) window.__WG_VOX_SHADOW.on = WG_VOX_SHADOW_ON; } catch(e){}
  try { window.dispatchEvent(new CustomEvent('wgvoxshadowchange', { detail:{ on:WG_VOX_SHADOW_ON } })); } catch(e){}
}
function wgVoxShadowSet(on){ WG_VOX_SHADOW_TOUCHED = true; wgVoxShadowApply(on, true); }
window.__WG_VOX_SHADOW = {
  on: WG_VOX_SHADOW_ON,
  get touched(){ return WG_VOX_SHADOW_TOUCHED; },
  set: function(on){ wgVoxShadowSet(on); },
  toggle: function(){ wgVoxShadowSet(!WG_VOX_SHADOW_ON); },
  debug: function(){ return { on:WG_VOX_SHADOW_ON, user:WG_VOX_SHADOW_USER,
    touched:WG_VOX_SHADOW_TOUCHED, cast:!!sun.castShadow, style:wgVoxStyleCur }; }
};
WG_VOX_SHADOW_READY = true;
wgVoxShadowApply(WG_VOX_SHADOW_ON, false);
wgVoxShadowOnStyle(wgVoxStyleCur);

const fillLight = new THREE.DirectionalLight(0xffeedd, 0.55);
fillLight.position.set(1.6, 1.5, 2.2);
scene.add(fillLight);

const roomLamp = new THREE.PointLight(0xffe6c2, 2.2, 5.2, 1.7);
roomLamp.position.set(0.1, 1.55, 0.6);
scene.add(roomLamp);

/* 夜灯：城内 / 客栈 两盏聚光 */
const lampCity = new THREE.SpotLight(0xffd08a, 0, 2.4, 0.9, 0.6, 1.6);
lampCity.position.set(0.42, GY + 0.24, -0.06);
lampCity.target.position.set(0.38, GY, -0.14);
scene.add(lampCity, lampCity.target);

const lampInn = new THREE.SpotLight(0xffc98a, 0, 2.0, 0.95, 0.62, 1.6);
lampInn.position.set(0.16, GY + 0.20, 0.16);
lampInn.target.position.set(0.14, GY, 0.20);
scene.add(lampInn, lampInn.target);

/* ============================================================
   4. 程序纹理
   ============================================================ */
function woodTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 320;
  const g = c.getContext('2d');
  g.fillStyle = '#3a2418'; g.fillRect(0, 0, 512, 320);
  for (let i = 0; i < 260; i++) {
    const y = RND() * 320, a = 0.05 + RND() * 0.14;
    g.strokeStyle = 'rgba(' + (30 + RND() * 40 | 0) + ',' + (16 + RND() * 24 | 0) + ',10,' + a + ')';
    g.lineWidth = 0.6 + RND() * 2.2;
    g.beginPath();
    g.moveTo(-10, y);
    for (let x = 0; x <= 522; x += 36) g.lineTo(x, y + Math.sin(x * 0.02 + i) * (2 + RND() * 4));
    g.stroke();
  }
  for (let i = 0; i < 7; i++) {
    const x = RND() * 512, y = RND() * 320, r = 3 + RND() * 9;
    const gr = g.createRadialGradient(x, y, 0, x, y, r * 3);
    gr.addColorStop(0, 'rgba(20,10,5,.6)'); gr.addColorStop(1, 'rgba(20,10,5,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r * 3, 0, 7); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function paperTexture() {
  const c = document.createElement('canvas'); c.width = 640; c.height = 420;
  const g = c.getContext('2d');
  g.fillStyle = '#e2dbc9'; g.fillRect(0, 0, 640, 420);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = 'rgba(' + (150 + RND() * 60 | 0) + ',' + (140 + RND() * 55 | 0) + ',' + (115 + RND() * 50 | 0) + ',' + (RND() * 0.16) + ')';
    g.fillRect(RND() * 640, RND() * 420, 1 + RND() * 3, 1);
  }
  // 淡墨晕
  for (let i = 0; i < 5; i++) {
    const x = RND() * 640, y = RND() * 420, r = 40 + RND() * 90;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(120,110,88,.10)'); gr.addColorStop(1, 'rgba(120,110,88,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  }
  // 山水写意（几笔）
  g.strokeStyle = 'rgba(46,54,52,.55)'; g.lineWidth = 2.4; g.lineCap = 'round';
  g.beginPath(); g.moveTo(30, 300); g.bezierCurveTo(90, 210, 130, 250, 178, 196);
  g.bezierCurveTo(214, 152, 250, 214, 292, 300); g.stroke();
  g.strokeStyle = 'rgba(46,54,52,.35)'; g.lineWidth = 1.8;
  g.beginPath(); g.moveTo(240, 300); g.bezierCurveTo(300, 246, 340, 262, 386, 220); g.stroke();
  g.strokeStyle = 'rgba(60,70,66,.28)'; g.lineWidth = 6;
  g.beginPath(); g.moveTo(60, 340); g.bezierCurveTo(200, 322, 380, 352, 560, 330); g.stroke();
  // 落款
  g.fillStyle = 'rgba(40,40,38,.6)'; g.font = '20px "Songti SC",serif';
  g.fillText('武', 520, 372); g.fillText('墨', 520, 396);
  g.fillStyle = 'rgba(176,58,46,.85)'; g.fillRect(556, 356, 22, 22);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function softDot() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.42, 'rgba(255,255,255,.55)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const DOT = softDot();

/* ============================================================
   5. 桌与案头陈设
   ============================================================ */
(function desk() {
  const wood = woodTexture();
  const topMats = [
    m(C.woodD, 0.7), m(C.woodD, 0.7),
    new THREE.MeshStandardMaterial({ map: wood, roughness: 0.56, metalness: 0.04 }),
    m(C.woodD, 0.8), m(C.woodD, 0.7), m(C.woodD, 0.7)
  ];
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.62, 0.055, 1.48), topMats);
  top.position.set(0, DESK_Y - 0.0275, 0);
  top.castShadow = true; top.receiveShadow = true;
  scene.add(top);

  const skirt = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.05, 1.44), m(C.woodD, 0.82));
  skirt.position.set(0, DESK_Y - 0.078, 0);
  skirt.castShadow = true;
  scene.add(skirt);

  [[-1.18, 0.62], [1.18, 0.62], [-1.18, -0.62], [1.18, -0.62]].forEach(([x, z]) => {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.075, DESK_Y - 0.10, 0.075), m(C.woodD, 0.85));
    leg.position.set(x, (DESK_Y - 0.10) / 2, z);
    leg.castShadow = true;
    scene.add(leg);
  });
})();

/* 沙盘底座（木托） */
(function plinth() {
  const woodMat = m(0x4a3325, 0.74);
  const pl = new THREE.Mesh(new THREE.BoxGeometry(BOARD.w + 0.06, 0.02, BOARD.d + 0.06), woodMat);
  pl.position.set(0, DESK_Y + 0.01, 0);
  pl.castShadow = true; pl.receiveShadow = true;
  scene.add(pl);
})();

/* --- 案头小物 --- */
function tube(r1, r2, h, seg, mat) {
  return new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg || 12), mat);
}
(function props() {
  const paperMat = new THREE.MeshStandardMaterial({ map: paperTexture(), roughness: 0.9, metalness: 0 });
  const paperSide = m(C.paperD, 0.92);

  // 摊开的画稿（右侧）
  const sheet = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.0022, 0.46),
    [paperSide, paperSide, paperMat, paperSide, paperSide, paperSide]);
  sheet.position.set(1.06, DESK_Y + 0.0016, 0.06);
  sheet.rotation.y = -0.16;
  sheet.castShadow = true; sheet.receiveShadow = true;
  scene.add(sheet);
  // 压画的木尺
  const ruler = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.008, 0.34), m(C.woodL, 0.7));
  ruler.position.set(0.905, DESK_Y + 0.012, 0.06);
  ruler.rotation.y = -0.16;
  scene.add(ruler);

  // 砚台
  const ink = new THREE.Group();
  const slab = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.022, 0.085), m(0x3b3a36, 0.55, 0.12));
  slab.castShadow = true; ink.add(slab);
  const pool = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.011, 0.06), m(0x121314, 0.3, 0.35));
  pool.position.y = 0.012; ink.add(pool);
  ink.position.set(0.99, DESK_Y + 0.011, -0.42);
  ink.rotation.y = 0.32;
  scene.add(ink);

  // 笔架 + 两支笔
  const rack = new THREE.Group();
  const rb = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.012, 0.026), m(C.woodD, 0.7));
  rack.add(rb);
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.026, 0.008), m(C.woodD, 0.7));
    p.position.set(-0.03 + i * 0.03, 0.016, 0); rack.add(p);
  }
  const brush = (x, rot) => {
    const g = new THREE.Group();
    const shaft = tube(0.0035, 0.0045, 0.185, 8, m(0xb99a63, 0.6));
    shaft.rotation.z = Math.PI / 2; g.add(shaft);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.005, 0.032, 8), m(0x24252a, 0.85));
    tip.position.x = -0.108; tip.rotation.z = Math.PI / 2; g.add(tip);
    const cap = tube(0.005, 0.005, 0.012, 8, m(C.bronze, 0.4, 0.7));
    cap.rotation.z = Math.PI / 2; cap.position.x = 0.092; g.add(cap);
    g.position.set(x, 0.026, 0); g.rotation.y = rot;
    return g;
  };
  rack.add(brush(-0.012, 0.24), brush(0.016, -0.16));
  rack.position.set(1.14, DESK_Y + 0.006, -0.24);
  rack.rotation.y = 0.2;
  scene.add(rack);

  // 线装书
  const books = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.15 + rr(-0.006, 0.006), 0.011, 0.20 + rr(-0.008, 0.008)),
      m([0x6d5f4a, 0x7a6a52, 0x5c5445, 0x8a7a5c][i], 0.92));
    b.position.set(rr(-0.006, 0.006), 0.006 + i * 0.0115, rr(-0.006, 0.006));
    b.rotation.y = rr(-0.05, 0.05);
    b.castShadow = true; books.add(b);
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.0115, 0.19), m(0xd8ccae, 0.9));
    line.position.set(-0.076, 0.006 + i * 0.0115, 0); books.add(line);
  }
  books.position.set(-0.98, DESK_Y + 0.002, -0.34);
  books.rotation.y = 0.14;
  scene.add(books);

  // 茶盏
  const cup = new THREE.Group();
  const body = tube(0.024, 0.017, 0.026, 14, m(0x9fb0a4, 0.28, 0.05));
  body.position.y = 0.013; body.castShadow = true; cup.add(body);
  const lid = tube(0.026, 0.022, 0.008, 14, m(0xaebdb1, 0.26));
  lid.position.y = 0.030; cup.add(lid);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.005, 8, 6), m(0xaebdb1, 0.26));
  knob.position.y = 0.037; cup.add(knob);
  const sau = tube(0.036, 0.032, 0.006, 16, m(0x8f9a92, 0.4));
  sau.position.y = 0.003; cup.add(sau);
  cup.position.set(-1.06, DESK_Y, 0.14);
  scene.add(cup);

  /* —— 三件可点器物 —— */
  INTERACT.length = 0;

  // 镇纸（黄铜兽钮）
  const zp = new THREE.Group();
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.016, 0.03), m(C.brass, 0.36, 0.72));
  bar.position.y = 0.010; bar.castShadow = true; zp.add(bar);
  const beast = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.022, 0.024), m(0x9c8450, 0.34, 0.78));
  beast.position.set(0, 0.029, 0); beast.castShadow = true; zp.add(beast);
  const bhead = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.014, 0.018), m(0x9c8450, 0.34, 0.78));
  bhead.position.set(0.014, 0.040, 0); zp.add(bhead);
  zp.position.set(-0.420, DESK_Y, 0.648);
  zp.rotation.y = 0.14;
  scene.add(zp);
  INTERACT.push({ g: zp, kind: 'speed', label: '镇纸' });

  // 香炉
  const xl = new THREE.Group();
  const bowl = tube(0.030, 0.022, 0.026, 12, m(C.bronze, 0.42, 0.6));
  bowl.position.y = 0.024; bowl.castShadow = true; xl.add(bowl);
  const rim = tube(0.033, 0.030, 0.006, 12, m(0x9a8452, 0.4, 0.65));
  rim.position.y = 0.040; xl.add(rim);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), m(0x9a8452, 0.4, 0.65));
  dome.position.y = 0.042; xl.add(dome);
  const knob2 = new THREE.Mesh(new THREE.SphereGeometry(0.006, 8, 6), m(C.brass, 0.35, 0.7));
  knob2.position.y = 0.068; xl.add(knob2);
  for (let i = 0; i < 3; i++) {
    const a = i / 3 * Math.PI * 2;
    const f = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.016, 0.008), m(0x8a7448, 0.5, 0.55));
    f.position.set(Math.cos(a) * 0.019, 0.008, Math.sin(a) * 0.019); xl.add(f);
  }
  xl.position.set(-0.075, DESK_Y, 0.658);
  scene.add(xl);
  INTERACT.push({ g: xl, kind: 'day', label: '香炉' });
  SMOKE_SRC.push(new THREE.Vector3(-0.075, DESK_Y + 0.072, 0.658));

  // 笔洗（青瓷）
  const bx2 = new THREE.Group();
  const b1 = tube(0.040, 0.032, 0.024, 16, m(C.celadon, 0.22, 0.08));
  b1.position.y = 0.012; b1.castShadow = true; bx2.add(b1);
  const b2 = tube(0.036, 0.036, 0.004, 16, m(0x7d968e, 0.2, 0.1));
  b2.position.y = 0.024; bx2.add(b2);
  const wat = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.002, 16), m(0x445a58, 0.1, 0.3));
  wat.position.y = 0.021; bx2.add(wat);
  bx2.position.set(0.268, DESK_Y, 0.646);
  scene.add(bx2);
  INTERACT.push({ g: bx2, kind: 'weather', label: '笔洗' });
})();

/* ============================================================
   6. 地形（山 / 河 / 溪 / 湖 / 洲 / 岛）
   ============================================================ */
const CELL = 0.02;
const NX = Math.round((SITE.x1 - SITE.x0) / CELL);
const NZ = Math.round((SITE.z1 - SITE.z0) / CELL);

const HILLS = [
  { x: -0.66, z: -0.46, r: 0.26, h: 0.200 },
  { x: -0.28, z: -0.48, r: 0.21, h: 0.100 },
  { x: 0.16, z: -0.52, r: 0.24, h: 0.072 },
  { x: 0.62, z: -0.48, r: 0.24, h: 0.105 }
];
const PADS = [
  { x0: 0.17, x1: 0.65, z0: -0.35, z1: -0.01, h: 0.016, r: 0.028 },  // 城
  { x0: 0.04, x1: 0.26, z0: 0.05, z1: 0.19, h: 0.008, r: 0.022 },    // 客栈
  { x0: -0.62, x1: -0.22, z0: -0.26, z1: 0.12, h: 0.002, r: 0.030 }, // 竹林
  { x0: -0.40, x1: -0.23, z0: -0.49, z1: -0.36, h: 0.070, r: 0.024 },// 古寺
  { x0: 0.54, x1: 0.72, z0: -0.50, z1: -0.38, h: 0.062, r: 0.024 },  // 山寨
  { x0: -0.60, x1: -0.42, z0: 0.42, z1: 0.51, h: 0.004, r: 0.022 }   // 村
];
const STREAM = [[-0.697, -0.300], [-0.735, -0.180], [-0.738, -0.040], [-0.715, 0.060], [-0.680, 0.130], [-0.662, 0.169]];

function riverZ(x) { return 0.235 + 0.075 * Math.sin(x * 2.4 + 0.5); }
function riverHW(x) { return 0.050 + 0.012 * Math.sin(x * 1.6 + 1.0); }

function rectSD(x, z, p) {
  const dx = Math.max(p.x0 - x, x - p.x1), dz = Math.max(p.z0 - z, z - p.z1);
  return Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0);
}
function ellipseSD(x, z, cx, cz, rx, rz) {
  const dx = (x - cx) / rx, dz = (z - cz) / rz;
  return (Math.hypot(dx, dz) - 1) * Math.min(rx, rz);
}
function distSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz;
  let t = L > 0 ? ((px - ax) * dx + (pz - az) * dz) / L : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}
function distPoly(x, z, pts) {
  let d = 1e9;
  for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, distSeg(x, z, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
  return d;
}

function gridH(x, z) {
  let h = 0;
  for (let i = 0; i < HILLS.length; i++) {
    const p = HILLS[i];
    const dx = (x - p.x) / p.r, dz = (z - p.z) / (p.r * 0.88);
    h += p.h * Math.exp(-(dx * dx + dz * dz) * 1.8);
  }
  for (let i = 0; i < PADS.length; i++) {
    const p = PADS[i], s = rectSD(x, z, p);
    if (s < p.r) h = lerp(h, p.h, 1 - sstep(s / p.r));
  }
  // 水体
  let k = 0;
  k = Math.max(k, 1 - sstep((Math.abs(z - riverZ(x)) - riverHW(x)) / 0.040));
  k = Math.max(k, 1 - sstep((distPoly(x, z, STREAM) - 0.020) / 0.034));
  k = Math.max(k, 1 - sstep(ellipseSD(x, z, -0.685, -0.295, 0.078, 0.064) / 0.036));
  k = Math.max(k, 1 - sstep(ellipseSD(x, z, 0.615, 0.300, 0.115, 0.098) / 0.040));
  if (k > 0) h = lerp(h, -CH, k);

  // 沙洲 / 湖心岛
  const kb = 1 - sstep(ellipseSD(x, z, -0.400, 0.190, 0.058, 0.024) / 0.012);
  if (kb > 0) h = lerp(h, -0.006, kb);
  const ki = 1 - sstep(ellipseSD(x, z, 0.615, 0.300, 0.045, 0.036) / 0.014);
  if (ki > 0) h = lerp(h, 0.006, ki);

  return GY + h;
}
const gY = (x, z) => gridH(x, z);

/* 从陆地出发，沿 z 方向找水岸 */
function shoreZ(x, zStart, dir) {
  let z = zStart;
  for (let i = 0; i < 160; i++) {
    const z2 = z + dir * 0.004;
    if (gridH(x, z2) < WATER_Y + 0.0015) return z;
    z = z2;
  }
  return z;
}

const ROADS = [
  [[0.36, -0.02], [0.36, 0.02], [-0.10, 0.02], [-0.10, 0.15]],
  [[-0.10, 0.34], [-0.12, 0.39], [-0.34, 0.39], [-0.62, 0.39], [-0.74, 0.36]],
  [[-0.30, 0.39], [-0.31, 0.33], [-0.30, 0.29]],
  [[-0.16, 0.02], [-0.26, -0.02], [-0.40, -0.05]]
];
const ZC = {
  0: [0x676a4c, 0x606446, 0x707453],
  1: [0x8b7c62, 0x93856b, 0x83745a],
  2: [0x8a877e, 0x928f86],
  3: [0xa2947a, 0xab9d84],
  4: [0x3c4a45, 0x36433f],
  5: [0x646b45, 0x5b633d],
  6: [0x586940, 0x516139],
  7: [0x6a706a, 0x757b73, 0x636963]
};
const MOSS = new THREE.Color(0x55684b);
const ROCK_SOIL = new THREE.Color(0x7c7b71), WET_SOIL = new THREE.Color(0x5f5c4b);
const SAND = new THREE.Color(0xa89c7e);
function zoneOf(x, z, h) {
  const rel = h - GY;
  if (rel < -0.020) return 4;
  if (rel < -0.004) return 3;
  if (rel > 0.030) return 7;
  for (let i = 0; i < ROADS.length; i++) if (distPoly(x, z, ROADS[i]) < 0.023) return 1;
  if (x > 0.17 && x < 0.65 && z > -0.35 && z < -0.01) return 2;
  if (x > -0.60 && x < -0.42 && z > 0.42 && z < 0.51) return 2;
  if (x > -0.34 && x < -0.16 && z > 0.44 && z < 0.51) return 6;
  if (x > -0.62 && x < -0.22 && z > -0.26 && z < 0.12) return 5;
  return 0;
}

function buildTerrain() {
  const pos = [], col = [], idx = [];
  const c = new THREE.Color(), c2 = new THREE.Color();
  const NW = NX + 1;
  const cache = new Float32Array(NW * (NZ + 1));
  for (let j = 0; j <= NZ; j++) {
    for (let i = 0; i <= NX; i++) cache[j * NW + i] = gridH(SITE.x0 + i * CELL, SITE.z0 + j * CELL);
  }
  const hAt = (i, j) => cache[j * NW + i];

  // 连续噪声（hash2 双线性插值）：颜色按格点取值再在三角形内插值，
  // 相邻格共用同一顶点色，消除逐格跳变造成的纯色多边形拼贴
  const snoise = (x, z) => {
    const i = Math.floor(x), j = Math.floor(z);
    let fx = x - i, fz = z - j;
    fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
    return lerp(lerp(hash2(i, j), hash2(i + 1, j), fx),
      lerp(hash2(i, j + 1), hash2(i + 1, j + 1), fx), fz);
  };
  const vcol = new Float32Array(NW * (NZ + 1) * 3);
  const cv = new THREE.Color(), cv2 = new THREE.Color();
  for (let j = 0; j <= NZ; j++) {
    for (let i = 0; i <= NX; i++) {
      const x = SITE.x0 + i * CELL, z = SITE.z0 + j * CELL, h = hAt(i, j);
      const zone = zoneOf(x, z, h);
      const slope = Math.abs(hAt(Math.min(NX, i + 1), j) - h) + Math.abs(hAt(Math.max(0, i - 1), j) - h)
        + Math.abs(hAt(i, Math.min(NZ, j + 1)) - h) + Math.abs(hAt(i, Math.max(0, j - 1)) - h);
      if (zone === 7) {
        const band = Math.floor((h - GY) / 0.014);
        cv.setHex(band % 2 ? 0x646a64 : 0x727870);
        if (slope < 0.010) cv.lerp(MOSS, 0.62);
      } else {
        const pal = ZC[zone];
        const f = snoise(i * 0.48 + zone * 3, j * 0.48 - zone * 5) * pal.length;
        const k0 = Math.floor(f) % pal.length, k1 = (k0 + 1) % pal.length;
        cv.setHex(pal[k0]).lerp(cv2.setHex(pal[k1]), (f - Math.floor(f)) * 0.85);
      }
      const n1 = snoise(i * 0.31 + 7, j * 0.37 + 3), n2 = snoise(i * 0.12 + 13, j * 0.11 + 9);
      cv.offsetHSL((n2 - 0.5) * 0.007, (n1 - 0.5) * 0.024, (n1 - 0.5) * 0.022 + (n2 - 0.5) * 0.014);
      if (slope > 0.016) cv.lerp(ROCK_SOIL, clamp((slope - 0.016) / 0.030, 0, 0.34));
      const wet = clamp((WATER_Y + 0.014 - h) / 0.024, 0, 1);
      if (wet > 0) {
        cv.lerp(WET_SOIL, wet * 0.34);
        const sand = clamp(1 - Math.abs(wet - 0.55) * 2.6, 0, 1);
        cv.lerp(SAND, sand * 0.32);
      }
      if (h - GY < -0.010 && zone !== 4) cv.multiplyScalar(0.86);
      cv2.copy(cv).lerp(PALE, airF(z));
      const o = (j * NW + i) * 3;
      vcol[o] = cv2.r; vcol[o + 1] = cv2.g; vcol[o + 2] = cv2.b;
    }
  }

  // 顶面：按格点高度生成连续曲面，颜色取预计算的共享顶点色
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      const x0 = SITE.x0 + i * CELL, x1 = x0 + CELL;
      const z0 = SITE.z0 + j * CELL, z1 = z0 + CELL;
      const h00 = hAt(i, j), h10 = hAt(i + 1, j), h11 = hAt(i + 1, j + 1), h01 = hAt(i, j + 1);
      const b0 = pos.length / 3;
      pos.push(x0, h00, z0, x1, h10, z0, x1, h11, z1, x0, h01, z1);
      [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].forEach(([a, b]) => {
        const o = (b * NW + a) * 3;
        col.push(vcol[o], vcol[o + 1], vcol[o + 2]);
      });
      idx.push(b0, b0 + 2, b0 + 1, b0, b0 + 3, b0 + 2);
    }
  }

  // 外侧裙边：土层断面
  const addSkirt = (ax, ay, az, bx2, by, bz2) => {
    const b0 = pos.length / 3;
    pos.push(ax, ay, az, bx2, by, bz2, bx2, BASE_BOTTOM, bz2, ax, BASE_BOTTOM, az);
    for (let q = 0; q < 4; q++) col.push(0.118, 0.085, 0.055);
    idx.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
  };
  for (let i = 0; i < NX; i++) {
    const x0 = SITE.x0 + i * CELL, x1 = x0 + CELL;
    addSkirt(x0, hAt(i, 0), SITE.z0, x1, hAt(i + 1, 0), SITE.z0);
    addSkirt(x1, hAt(i + 1, NZ), SITE.z1, x0, hAt(i, NZ), SITE.z1);
  }
  for (let j = 0; j < NZ; j++) {
    const z0 = SITE.z0 + j * CELL, z1 = z0 + CELL;
    addSkirt(SITE.x0, hAt(0, j + 1), z1, SITE.x0, hAt(0, j), z0);
    addSkirt(SITE.x1, hAt(NX, j), z0, SITE.x1, hAt(NX, j + 1), z1);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true });
  /* 世界坐标多尺度噪声：土粒 / 草屑 / 细斑 / 粗糙度变化。
     纯顶点色在 2cm 网格上会看成大块纯色拼贴，这层在像素级补细节，
     不影响几何与碰撞，天气对 mat.color 的调制照常生效。 */
  mat.onBeforeCompile = sh => {
    if (typeof location !== 'undefined' && location.hash.indexOf('noshader') >= 0) return;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerrW;')
      .replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvTerrW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vTerrW;
/* 无 sin 廉价哈希：SwiftShader / 集显也能跑满速 */
float thash21(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float tvalnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = thash21(i), b = thash21(i + vec2(1.0, 0.0));
  float c = thash21(i + vec2(0.0, 1.0)), d = thash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}`)
      .replace('#include <color_fragment>', `float tGrain;
#include <color_fragment>
{
  vec2 Tp = vTerrW.xz;
  float fine = tvalnoise(Tp * 430.0 + vec2(3.1, 7.7));
  float mid  = tvalnoise(Tp * 135.0 - vec2(11.3, 5.9));
  float speck = step(0.955, thash21(floor(Tp * 760.0))) * 0.14;
  tGrain = fine * 0.55 + mid * 0.45;
  diffuseColor.rgb *= 1.0 + (tGrain - 0.5) * 0.28 + speck;
  diffuseColor.r += (mid - 0.5) * 0.024;
  diffuseColor.b -= (mid - 0.5) * 0.018;
}`)
      .replace('#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n  roughnessFactor *= 0.90 + 0.16 * tGrain;');
  };
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  scene.add(mesh);
  return mat;
}
const terrainMat = buildTerrain();

/* ============================================================
   6b. 水面：真实波浪系统
   风浪（多层定向波，逐顶点位移 + 解析法线）
   + 涟漪（点击 / 雨滴 / 船尾 / 水车，环形扩散波包）
   + 岸线浅滩渐变、浪花泡沫、高频细波法线
   ============================================================ */
const RIPN = 28;                       // 同时存活的涟漪数
const WSEG_X = 184, WSEG_Z = 120;      // 水面网格细分

/* 河床深度图（0=岸 / 1=深），供着色器做浅滩与泡沫 */
const DEPN = 256;
const depData = new Uint8Array(DEPN * DEPN * 4);
(function buildDepthMap() {
  const w = SITE.x1 - SITE.x0, d = SITE.z1 - SITE.z0;
  for (let j = 0; j < DEPN; j++) {
    const z = SITE.z0 + (j + 0.5) / DEPN * d;
    for (let i = 0; i < DEPN; i++) {
      const x = SITE.x0 + (i + 0.5) / DEPN * w;
      const dep = clamp((WATER_Y - gridH(x, z)) / 0.040, 0, 1);
      const k = (j * DEPN + i) * 4, v = Math.round(dep * 255);
      depData[k] = v; depData[k + 1] = v; depData[k + 2] = v; depData[k + 3] = 255;
    }
  }
})();
const depTex = new THREE.DataTexture(depData, DEPN, DEPN, THREE.RGBAFormat);
depTex.minFilter = THREE.LinearFilter;
depTex.magFilter = THREE.LinearFilter;
depTex.wrapS = depTex.wrapT = THREE.ClampToEdgeWrapping;
depTex.needsUpdate = true;

const WU = {
  uTime: { value: 0 },
  uAmp: { value: 0.0006 },
  uWind: { value: new THREE.Vector2(0.85, 0.53) },
  uRip: { value: (() => { const a = []; for (let i = 0; i < RIPN; i++) a.push(new THREE.Vector4(0, 0, -99, 0)); return a; })() },
  uRipSpeed: { value: 0.118 },
  uDepTex: { value: depTex },
  uSiteMin: { value: new THREE.Vector2(SITE.x0, SITE.z0) },
  uSiteSize: { value: new THREE.Vector2(SITE.x1 - SITE.x0, SITE.z1 - SITE.z0) },
  uDetail: { value: 0.0006 },
  uFoam: { value: 0.5 },
  uRain: { value: 0 }
};

const WATER_COMMON = `
const float WG_V46_VFX_GLSL = ${WG_V46_VFX ? '1.0' : '0.0'};
uniform float uTime;
uniform float uAmp;
uniform vec2  uWind;
uniform vec4  uRip[${RIPN}];
uniform float uRipSpeed;
uniform sampler2D uDepTex;
uniform vec2  uSiteMin;
uniform vec2  uSiteSize;
uniform float uDetail;
uniform float uFoam;
uniform float uRain;
varying vec2  vWXZ;
varying float vWH;
float depAt(vec2 p){
  return texture2D(uDepTex, (p - uSiteMin) / uSiteSize).r;
}
float windWaves(vec2 p){
  float h = 0.0, a = uAmp, f = 9.0;
  vec2 d0 = normalize(uWind + vec2(0.0001, 0.0001));
  for (int i = 0; i < 4; i++) {
    float ang = float(i) * 1.9;
    float ca = cos(ang), sa = sin(ang);
    vec2 d = vec2(d0.x * ca - d0.y * sa, d0.x * sa + d0.y * ca);
    h += a * sin(dot(p, d) * f * 3.0 + uTime * (1.10 + float(i) * 0.37) + float(i) * 1.7);
    a *= 0.62; f *= 1.90;
  }
  return h;
}
float ripWaves(vec2 p){
  float h = 0.0;
  for (int i = 0; i < ${RIPN}; i++) {
    vec4 r = uRip[i];
    float age = max(uTime - r.z, 0.0);
    float rad = age * uRipSpeed;
    float w = length(p - r.xy) - rad;
    float env = exp(-min(age * 1.05, 40.0)) / (1.0 + rad * 5.0);
    h += r.w * env * exp(-min(w * w * 380.0, 60.0)) * cos(w * 95.0 - 0.4);
  }
  return h;
}
float waterH(vec2 p){
  return (windWaves(p) + ripWaves(p)) * smoothstep(0.015, 0.30, depAt(p));
}
vec3 wDetailN(vec2 p, float t){
  vec2 g = vec2(0.0);
  float f = 118.0, a = 1.0;
  for (int i = 0; i < 3; i++) {
    float ang = 0.55 + float(i) * 1.18;
    vec2 d = vec2(cos(ang), sin(ang));
    g += d * cos(dot(p, d) * f + t * (2.4 + float(i) * 1.35)) * a * f;
    f *= 2.05; a *= 0.55;
  }
  return vec3(-g.x, 0.0, -g.y);
}
float wHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
`;

/* 江面起伏倍率（面板「江 波 起 伏」） */
let waveScale = 0.5;

const waterMat = new THREE.MeshStandardMaterial({
  color: 0x556f72, roughness: 0.13, metalness: 0.13,
  transparent: true, opacity: 0.88,
  side: THREE.DoubleSide          // 化身游鱼：水下也能看见水面的波光
});
waterMat.onBeforeCompile = function (shader) {
  Object.assign(shader.uniforms, WU);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + WATER_COMMON)
    .replace('#include <beginnormal_vertex>', `
vec2 wXZ = (modelMatrix * vec4(position, 1.0)).xz;
float wH = waterH(wXZ);
float wE = 0.0032;
float wHx = waterH(wXZ + vec2(wE, 0.0));
float wHz = waterH(wXZ + vec2(0.0, wE));
vec3 objectNormal = normalize(vec3(-(wHx - wH) / wE, 1.0, -(wHz - wH) / wE));
vWXZ = wXZ; vWH = wH;
#ifdef USE_TANGENT
  vec3 objectTangent = vec3( tangent.xyz );
#endif
`)
    .replace('#include <begin_vertex>', `
vec3 transformed = vec3( position );
transformed.y += wH;
`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + WATER_COMMON)
    .replace('#include <map_fragment>', `
#include <map_fragment>
float wDep = texture2D(uDepTex, (vWXZ - uSiteMin) / uSiteSize).r;
diffuseColor.rgb *= 1.22;
vec3 wShallow = diffuseColor.rgb * 1.26 + vec3(0.055, 0.050, 0.028);
diffuseColor.rgb = mix(wShallow, diffuseColor.rgb, smoothstep(0.02, 0.40, wDep));
float wCrest = clamp(vWH * 300.0, 0.0, 1.0);
float wShore = smoothstep(0.34, 0.035, wDep);
float wLap = 0.55 + 0.45 * sin(dot(vWXZ, vec2(26.0, 21.0)) + uTime * 1.55 + wHash(floor(vWXZ * 90.0)) * 6.283);
float wF = clamp(wShore * wLap * uFoam + wCrest * wCrest * (0.26 + uRain * 0.24) * uFoam, 0.0, 0.92);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.90, 0.945, 0.925), wF * 0.80);
if (WG_V46_VFX_GLSL > 0.5) {
  // 波峰墨线：按波高的等高线勾淡墨，越靠岸越明显，给水面毛笔笔触感
  float wc = vWH * 240.0;
  float band = abs(fract(wc) - 0.5);
  float crestInk = smoothstep(0.075, 0.0, band) * smoothstep(0.10, 0.55, wShore + wCrest);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.155, 0.14), crestInk * 0.34 * (1.0 - wF));
}
diffuseColor.a *= mix(0.40, 1.0, smoothstep(0.0, 0.24, wDep));
`)
    .replace('#include <roughnessmap_fragment>', `
#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.62, wF);
`)
    .replace('#include <normal_fragment_begin>', `
#include <normal_fragment_begin>
normal = normalize(normal + wDetailN(vWXZ, uTime) * uDetail * smoothstep(0.02, 0.35, texture2D(uDepTex, (vWXZ - uSiteMin) / uSiteSize).r));
`);
};

const waterGeo = new THREE.PlaneGeometry(SITE.x1 - SITE.x0 - 0.006, SITE.z1 - SITE.z0 - 0.006, WSEG_X, WSEG_Z);
waterGeo.rotateX(-Math.PI / 2);
const water = new THREE.Mesh(waterGeo, waterMat);
water.position.set(0, WATER_Y, 0);
water.name = 'water';
scene.add(water);

/* —— 涟漪池：写入 uRip（JS 侧镜像同款波形，供船 / 浮萍取高度） —— */
function spawnRipple(x, z, amp, delay) {
  const arr = WU.uRip.value;
  let idx = 0, oldest = Infinity;
  for (let i = 0; i < RIPN; i++) {
    const v = arr[i];
    if (v.w <= 0) { idx = i; break; }
    if (v.z < oldest) { oldest = v.z; idx = i; }
  }
  arr[idx].set(x, z, WU.uTime.value + (delay || 0), amp);
}
function windHJ(x, z, t) {
  let h = 0, a = WU.uAmp.value, f = 9.0;
  const w = WU.uWind.value, l = Math.hypot(w.x, w.y) || 1;
  const dx0 = w.x / l, dz0 = w.y / l;
  for (let i = 0; i < 4; i++) {
    const ang = i * 1.9, ca = Math.cos(ang), sa = Math.sin(ang);
    const dx = dx0 * ca - dz0 * sa, dz = dx0 * sa + dz0 * ca;
    h += a * Math.sin((x * dx + z * dz) * f * 3.0 + t * (1.10 + i * 0.37) + i * 1.7);
    a *= 0.62; f *= 1.90;
  }
  return h;
}
function ripHJ(x, z, t) {
  let h = 0;
  const arr = WU.uRip.value;
  for (let i = 0; i < RIPN; i++) {
    const r = arr[i];
    if (r.w <= 0) continue;
    const age = t - r.z;
    if (age < 0 || age > 6.5) continue;
    const rad = age * WU.uRipSpeed.value;
    const w = Math.hypot(x - r.x, z - r.y) - rad;
    const env = Math.exp(-Math.min(age * 1.05, 40)) / (1 + rad * 5);
    h += r.w * env * Math.exp(-Math.min(w * w * 380, 60)) * Math.cos(w * 95 - 0.4);
  }
  return h;
}
function waveHeightAt(x, z, damp) {
  const dp = damp === undefined ? sstep(((WATER_Y - gridH(x, z)) / 0.040 - 0.015) / 0.285) : damp;
  return (windHJ(x, z, WU.uTime.value) + ripHJ(x, z, WU.uTime.value)) * dp;
}
/* 一次性水面扰动：投石 —— 主波 + 两道尾波 */
function splash(x, z, amp) {
  const a = amp === undefined ? 0.0028 : amp;
  spawnRipple(x, z, a, 0);
  spawnRipple(x, z, a * 0.62, 0.10);
  spawnRipple(x, z, a * 0.34, 0.22);
}

/* —— 浮萍 / 荷叶：随波起伏 —— */
const FLOATERS = [];
(function floaters() {
  const leafM = [0x5f7048, 0x6d7f4e, 0x53643f].map(c => new THREE.MeshStandardMaterial({
    color: c, roughness: 0.62, metalness: 0.05, side: THREE.DoubleSide
  }));
  const petalM = new THREE.MeshStandardMaterial({ color: 0xd8b7bd, roughness: 0.72, metalness: 0 });
  for (let i = 0; i < 22; i++) {
    let x = 0, z = 0, ok = false;
    for (let k = 0; k < 60; k++) {
      x = rr(SITE.x0 + 0.05, SITE.x1 - 0.05);
      z = rr(SITE.z0 + 0.05, SITE.z1 - 0.05);
      if (gridH(x, z) < WATER_Y - 0.016) { ok = true; break; }
    }
    if (!ok) continue;
    const g = new THREE.Group();
    const r = rr(0.0055, 0.0105);
    const leaf = new THREE.Mesh(new THREE.CircleGeometry(r, 7), leafM[(RND() * 3) | 0]);
    leaf.rotation.x = -Math.PI / 2;
    leaf.position.y = 0.0004;
    leaf.castShadow = true;
    g.add(leaf);
    if (RND() > 0.72) {                       // 小荷
      const bud = new THREE.Mesh(new THREE.ConeGeometry(r * 0.34, r * 0.9, 6), petalM);
      bud.position.set(rr(-0.003, 0.003), 0.0004 + r * 0.45, rr(-0.003, 0.003));
      bud.castShadow = true;
      g.add(bud);
    }
    g.position.set(x, WATER_Y + 0.0006, z);
    scene.add(g);
    FLOATERS.push({ g: g, x: x, z: z, ph: RND() * 6.28, sp: rr(-0.06, 0.06) });
  }
})();

/* ============================================================
   7. 静态体素：建筑与景观
   ============================================================ */
const UNIT = new THREE.BoxGeometry(1, 1, 1);
const FOL_GEO = new THREE.IcosahedronGeometry(0.5, 0);
const CYL_GEO = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);

/* —— 可摆动体素：独立 Mesh（不进 InstancedMesh），用于竹 / 树 / 旗 —— */
const SWAYS = [];                 // { g, ph, k, pulse, baseX, baseZ }
const _matCache = new Map();
function matAt(color, z) {
  const a = Math.round(airF(z) * 5) / 5;
  const k = color + '|' + a;
  if (!_matCache.has(k)) {
    _matCache.set(k, new THREE.MeshStandardMaterial({
      color: new THREE.Color(color).lerp(PALE, a), roughness: 0.94, metalness: 0.02
    }));
  }
  return _matCache.get(k);
}
/* 以 parent.position 为支点，按世界坐标摆放一个体素 */
function vx(parent, x, y, z, w, h, d, color, ry) {
  const mesh = new THREE.Mesh(UNIT, matAt(color, z));
  mesh.position.set(x - parent.position.x, y + h / 2 - parent.position.y, z - parent.position.z);
  mesh.scale.set(w, h, d);
  if (ry) mesh.rotation.y = ry;
  mesh.castShadow = true; mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
/* 注册一个可摆动组（支点落在 (px,py,pz)） */
function swayGroup(px, py, pz, k) {
  const g = new THREE.Group();
  g.position.set(px, py, pz);
  scene.add(g);
  SWAYS.push({ g: g, ph: RND() * 6.28, k: k === undefined ? 1 : k, pulse: 0 });
  return g;
}
function bx(parent, x, y, z, w, h, d, mat, ry) {
  const mm = new THREE.Mesh(UNIT, mat);
  mm.position.set(x, y, z); mm.scale.set(w, h, d);
  if (ry) mm.rotation.y = ry;
  mm.castShadow = true; mm.receiveShadow = true;
  parent.add(mm);
  return mm;
}

/* —— 中式瓦顶：真正双坡曲面瓦垄（原先是逐层缩进的方块金字塔） —— */
function tileRoof(cx, cy, cz, w, d, tiers, col, ridge) {
  return roofMesh(cx, cy, cz, w, d, 0.0055 * tiers + 0.006, col, ridge || col, 'gable');
}

/* —— 松树：弯曲树干 + 分叉横枝 + 簇状针叶（不再三层方块） —— */
function pineTree(x, z, s, sway) {
  const y = gridH(x, z) - 0.004;
  const g = sway ? swayGroup(x, y, z, 0.5) : null;
  const put = (px, py, pz, w, h, d, col, ry) => {
    if (g) vx(g, x + px, y + py, z + pz, w, h, d, col, ry);
    else voxBox(x + px, y + py, z + pz, w, h, d, col, ry);
  };
  const H = 0.052 * s;
  const bend = rr(-0.006, 0.006) * s;
  // 树干：三段渐细、微弯
  let px = 0;
  for (let i = 0; i < 3; i++) {
    const nx = bend * ((i + 1) / 3);
    put((px + nx) / 2, H * i / 3, 0, (0.007 - i * 0.0014) * s, H / 3 + 0.001, (0.007 - i * 0.0014) * s, 0x4a3c2c);
    px = nx;
  }
  // 五层横枝：每层 4~5 根，向上斜出，末端针叶簇
  for (let L = 0; L < 5; L++) {
    const t = L / 4, yy = H * (0.34 + t * 0.56), reach = (0.030 - t * 0.021) * s;
    const nb = 3 + (L % 2);
    for (let k = 0; k < nb; k++) {
      const a = k / nb * Math.PI * 2 + L * 0.6 + rr(-0.15, 0.15);
      const bx = px + Math.cos(a) * reach * 0.55, bz = Math.sin(a) * reach * 0.55;
      put(px + Math.cos(a) * reach * 0.28, yy - 0.001, Math.sin(a) * reach * 0.28,
        0.003 * s, 0.0025 * s, 0.003 * s, 0x53412f, -a);
      put(bx, yy + 0.002, bz, 0.002 * s, 0.002 * s, 0.002 * s, 0x5b4634, -a);
      // 针叶簇：三片交叠的扁叶
      for (let j = 0; j < 3; j++) {
        const f = 0.7 + j * 0.22;
        const lx = px + Math.cos(a) * reach * f, lz = Math.sin(a) * reach * f;
        put(lx, yy + 0.003 + j * 0.002, lz,
          (0.015 - j * 0.003) * s, 0.0028 * s, (0.011 - j * 0.002) * s,
          j % 2 ? 0x3d4f36 : 0x46583c, a + rr(-0.2, 0.2));
      }
    }
  }
  // 顶芽
  put(px, H + 0.001, 0, 0.006 * s, 0.007 * s, 0.006 * s, 0x4a5c3e);
}

/* —— 远山细节：松、石 —— */
(function mountainDetail() {
  const pine = (x, z, s) => pineTree(x, z, s, false);
  pine(-0.74, -0.43, 1.1); pine(-0.58, -0.47, 0.9); pine(-0.47, -0.462, 0.8);
  pine(0.06, -0.485, 0.9); pine(0.26, -0.50, 1.0); pine(0.48, -0.49, 0.85); pine(0.74, -0.44, 1.0);
  pine(0.20, -0.40, 0.7); pine(-0.16, -0.455, 0.75);

  const rock = (x, z, s) => {
    const y = gridH(x, z), ry0 = rr(0, 3);
    // 母岩：三层错位旋转石片，模拟风化棱面
    voxBox(x, y - 0.005, z, 0.034 * s, 0.010 * s, 0.030 * s, 0x777d75, ry0);
    voxBox(x + 0.006 * s, y + 0.003, z - 0.003 * s, 0.026 * s, 0.011 * s, 0.024 * s, 0x82837e, ry0 + 0.3);
    voxBox(x - 0.004 * s, y + 0.011, z + 0.004 * s, 0.018 * s, 0.009 * s, 0.017 * s, 0x8d8e88, ry0 - 0.4);
    // 裂缝与苔斑
    voxBox(x + 0.011 * s, y + 0.008, z + 0.005 * s, 0.002 * s, 0.007 * s, 0.002 * s, 0x5c615b, ry0);
    voxBox(x - 0.009 * s, y + 0.013, z - 0.006 * s, 0.008 * s, 0.003 * s, 0.007 * s, 0x5f6d4c, ry0 + 0.8);
  };
  rock(-0.72, -0.36, 1.2); rock(-0.60, -0.345, 1.0); rock(-0.50, -0.355, 0.8);
  rock(-0.20, -0.37, 0.9); rock(0.34, -0.40, 1.1); rock(0.70, -0.36, 0.9);
  rock(0.60, -0.30, 0.7); rock(-0.14, -0.368, 0.7); rock(0.06, -0.34, 0.8);
  // 苔点
  for (let i = 0; i < 150; i++) {
    const x = rr(SITE.x0 + 0.03, SITE.x1 - 0.03), z = rr(SITE.z0 + 0.02, -0.22);
    const y = gridH(x, z);
    if (y - GY < 0.028) continue;
    voxBox(x, y - 0.002, z, rr(0.010, 0.020), 0.004, rr(0.010, 0.018), RND() > 0.5 ? 0x55684a : 0x647652, rr(0, 3));
  }
  // 山石（碎块，成组）
  for (let g = 0; g < 22; g++) {
    const x = rr(SITE.x0 + 0.05, SITE.x1 - 0.05), z = rr(SITE.z0 + 0.03, -0.24);
    const y = gridH(x, z);
    if (y - GY < 0.02) continue;
    const n = 2 + Math.floor(RND() * 3);
    for (let i = 0; i < n; i++) {
      const ox = rr(-0.014, 0.014), oz = rr(-0.012, 0.012);
      voxBox(x + ox, y - 0.003, z + oz, rr(0.010, 0.022), rr(0.008, 0.018), rr(0.010, 0.020),
        RND() > 0.5 ? 0x777d75 : 0x6a706a, rr(0, 3));
    }
  }
  // 草簇（平缓地）
  for (let i = 0; i < 260; i++) {
    const x = rr(SITE.x0 + 0.04, SITE.x1 - 0.04), z = rr(SITE.z0 + 0.04, SITE.z1 - 0.04);
    const y = gridH(x, z);
    if (y - GY > 0.012 || y - GY < 0.001) continue;
    if (zoneOf(x, z, y) > 2) continue;
    voxBox(x, y - 0.001, z, 0.004, rr(0.005, 0.010), 0.004, RND() > 0.5 ? 0x5f6c40 : 0x6e7a4a);
    if (RND() > 0.6) voxBox(x + rr(-0.004, 0.004), y + 0.001, z + rr(-0.004, 0.004), 0.003, 0.006, 0.003, 0x74814e);
  }
})();

/* —— 瀑布 / 崖壁 / 栈道 —— */
let fallTex = null;
(function waterfall() {
  // 崖口岩层：错落的沉积岩片 + 层间裂隙 + 垂挂藤蔓
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const x = -0.712 + t * 0.120;
    const yy = GY + 0.138 + Math.sin(t * 7.3) * 0.004 + (i % 3) * 0.003;
    voxBox(x, yy, -0.364 + rr(-0.003, 0.003), rr(0.008, 0.014), rr(0.006, 0.011), 0.020,
      i % 3 ? 0x6f7268 : 0x7c8079, rr(-0.15, 0.15));
    if (i % 3 === 1) voxBox(x, yy - 0.004, -0.353, 0.008, 0.002, 0.003, 0x545951, rr(-0.2, 0.2));
  }
  voxBox(-0.665, GY + 0.122, -0.366, 0.036, 0.020, 0.014, 0x757a70);
  // 崖顶灌木与垂藤
  for (let i = 0; i < 5; i++) {
    const x = -0.700 + i * 0.018;
    voxBox(x, GY + 0.156, -0.368, 0.006, 0.006, 0.006, 0x5d6b48);
    voxBox(x + rr(-0.002, 0.002), GY + 0.141 - rr(0, 0.010), -0.354,
      0.0018, 0.012 + rr(0, 0.008), 0.0018, 0x67794d);
  }
  // 水帘（滚动纹理）
  const c = document.createElement('canvas'); c.width = 48; c.height = 160;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 48, 160);
  for (let i = 0; i < 46; i++) {
    const x = RND() * 48, w = 1 + RND() * 2.6, a = 0.25 + RND() * 0.55;
    g.fillStyle = 'rgba(246,250,248,' + a + ')';
    g.fillRect(x, RND() * 160, w, 18 + RND() * 60);
  }
  for (let i = 0; i < 8; i++) {
    g.fillStyle = 'rgba(210,228,226,' + (0.1 + RND() * 0.16) + ')';
    g.fillRect(RND() * 48, RND() * 160, 3 + RND() * 6, 30 + RND() * 70);
  }
  fallTex = new THREE.CanvasTexture(c);
  fallTex.colorSpace = THREE.SRGBColorSpace;
  fallTex.wrapS = THREE.RepeatWrapping; fallTex.wrapT = THREE.RepeatWrapping;
  fallTex.repeat.set(1, 1.6);
  const fm = new THREE.MeshBasicMaterial({
    map: fallTex, transparent: true, opacity: 0.92, depthWrite: false,
    side: THREE.DoubleSide, color: 0xeaf2ef
  });
  const fall = new THREE.Mesh(new THREE.PlaneGeometry(0.040, 0.176), fm);
  fall.position.set(-0.665, GY + 0.056, -0.359);
  fall.name = 'fall';
  scene.add(fall);

  // 落水处白沫
  for (let i = 0; i < 26; i++) {
    voxBox(-0.665 + rr(-0.030, 0.030), WATER_Y - 0.004, -0.295 + rr(-0.030, 0.030),
      0.012, 0.006, 0.012, RND() > 0.45 ? 0xdfe8e4 : 0xc3d2cf);
  }
  // 潭边石
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    const x = -0.685 + Math.cos(a) * 0.082, z = -0.295 + Math.sin(a) * 0.070;
    voxBox(x, gridH(x, z) - 0.002, z, 0.020, 0.014, 0.018, 0x82837c, rr(-0.5, 0.5));
  }
  // 栈道（崖壁木栈）
  for (let i = 0; i < 9; i++) {
    const x = -0.56 + i * 0.019;
    voxBox(x, GY + 0.062, -0.372, 0.018, 0.006, 0.030, i % 2 ? C.wood : C.woodL);
    voxBox(x, gridH(x, -0.372), -0.372, 0.006, 0.062, 0.006, C.post);
  }
  for (let i = 0; i < 9; i++) {
    const x = -0.56 + i * 0.019;
    voxBox(x, GY + 0.070, -0.386, 0.005, 0.018, 0.005, C.woodD);
  }
  voxBox(-0.47, GY + 0.086, -0.386, 0.155, 0.005, 0.005, C.woodD);
})();

/* —— 古寺 + 塔 —— */
(function temple() {
  const baseY = GY + 0.070, cx = -0.315, cz = -0.435;
  // 台基
  voxBox(cx, baseY - 0.010, cz, 0.125, 0.012, 0.105, C.stone);
  voxBox(cx, baseY, cz, 0.112, 0.006, 0.092, C.stoneD);
  // 山门（南侧）
  const gz = cz + 0.055;
  voxBox(cx - 0.020, baseY + 0.006, gz, 0.008, 0.030, 0.008, C.vermilion);
  voxBox(cx + 0.020, baseY + 0.006, gz, 0.008, 0.030, 0.008, C.vermilion);
  voxBox(cx, baseY + 0.036, gz, 0.050, 0.006, 0.014, C.tileD);
  voxBox(cx, baseY + 0.030, gz, 0.036, 0.008, 0.004, C.ink);
  // 大殿：台基上的四面墙片 + 槛框格扇 + 朱柱（原为一整块）
  const hy = baseY + 0.006, hz = cz - 0.012, hw = 0.078, hd = 0.056, hh = 0.026;
  wallRun('x', cx, hz + hd / 2 - 0.0025, hy, hw, hh, 0.005, C.plaster,
    [{ x: cx, w: 0.020, y: 0.004, h: 0.020 },
     { x: cx - 0.027, w: 0.012, y: 0.010, h: 0.011 },
     { x: cx + 0.027, w: 0.012, y: 0.010, h: 0.011 }]);
  wallRun('x', cx, hz - hd / 2 + 0.0025, hy, hw, hh, 0.005, C.plasterD, []);
  wallRun('z', cx - hw / 2 + 0.0025, hz, hy, hd, hh, 0.005, C.plasterD, []);
  wallRun('z', cx + hw / 2 - 0.0025, hz, hy, hd, hh, 0.005, C.plasterD, []);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    voxBox(cx + sx * 0.036, hy, hz + sz * 0.025, 0.007, hh, 0.007, C.vermilion);
    voxBox(cx + sx * 0.036, hy + hh - 0.003, hz + sz * 0.025, 0.009, 0.003, 0.009, C.woodD);
  });
  voxBox(cx, hy + 0.004, hz + hd / 2 + 0.001, 0.020, 0.020, 0.003, C.woodD);
  [-0.010, 0, 0.010].forEach(dx => voxBox(cx + dx, hy + 0.013, hz + hd / 2 + 0.003, 0.0014, 0.013, 0.0012, C.brass));
  [-1, 1].forEach(s => {
    glowBox(cx + s * 0.027, hy + 0.013, hz + hd / 2 - 0.005, 0.010, 0.009, 0.0012, 0xffc98a);
    lattice(cx + s * 0.027, hy + 0.010, hz + hd / 2 + 0.0015, 0.012, 0.011);
  });
  tiltRoof(cx, baseY + 0.034, hz, 0.098, 0.072, 4, C.tile, C.tileD);
  // 塔（三层）：每层四面墙片 + 壶门 + 平座栏杆 + 檐
  let ty = baseY + 0.006;
  for (let i = 0; i < 3; i++) {
    const w = 0.040 - i * 0.008, th = 0.026 - i * 0.003;
    const tx = cx - 0.056, tz = cz - 0.020, col = i % 2 ? C.plasterD : C.plaster;
    wallRun('x', tx, tz + w / 2 - 0.002, ty, w, th, 0.004, col,
      [{ x: tx, w: 0.009, y: 0.004, h: th * 0.62 }]);
    wallRun('x', tx, tz - w / 2 + 0.002, ty, w, th, 0.004, col, []);
    wallRun('z', tx - w / 2 + 0.002, tz, ty, w, th, 0.004, col,
      [{ x: tz, w: 0.008, y: 0.006, h: th * 0.52 }]);
    wallRun('z', tx + w / 2 - 0.002, tz, ty, w, th, 0.004, col, []);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      voxBox(tx + sx * (w / 2 - 0.002), ty, tz + sz * (w / 2 - 0.002), 0.003, th, 0.003, C.vermilion);
    });
    glowBox(tx, ty + th * 0.34, tz + w / 2 - 0.004, 0.006, 0.008, 0.0012, 0xffca86);
    // 平座栏板
    for (let k = -1; k <= 1; k++) voxBox(tx + k * w * 0.32, ty + th - 0.002, tz + w / 2 + 0.003, w * 0.21, 0.003, 0.003, C.woodD);
    tiltRoof(tx, ty + th, tz, w + 0.018, w + 0.018, 2, C.tile, C.tileD);
    ty += th + 0.008;
  }
  voxBox(cx - 0.056, ty, cz - 0.020, 0.006, 0.020, 0.006, C.tileD);
  // 石阶（向南下到茶田）
  for (let i = 0; i < 7; i++) {
    const z = cz + 0.060 + i * 0.013;
    voxBox(cx, baseY - 0.012 - i * 0.012, z, 0.040, 0.012, 0.014, i % 2 ? C.stone : C.stoneD);
  }
  // 香炉 + 灯笼
  // 寺前香炉：八角炉身 + 三足 + 炉灰 + 插香
  octVessel(cx + 0.040, baseY + 0.006, cz + 0.040, 0.007, 0.012, C.bronze, { hoop: C.brass, rimCol: C.brass, water: 0x555049 });
  [0, 1, 2].forEach(i => {
    const a = i / 3 * Math.PI * 2;
    voxBox(cx + 0.040 + Math.cos(a) * 0.005, baseY + 0.002, cz + 0.040 + Math.sin(a) * 0.005, 0.0025, 0.005, 0.0025, C.bronze);
  });
  for (let i = 0; i < 3; i++) voxBox(cx + 0.040 + rr(-0.004, 0.004), baseY + 0.018, cz + 0.040 + rr(-0.004, 0.004), 0.0012, 0.012, 0.0012, 0x8a6a44);
  lantern(cx - 0.020, baseY + 0.024, gz + 0.004, 0.004, 0.009, C.vermilion);
  lantern(cx + 0.020, baseY + 0.024, gz + 0.004, 0.004, 0.009, C.vermilion);
})();

/* 屋顶（与 tileRoof 同名冲突规避的别名，写法一致） */
function tiltRoof(cx, cy, cz, w, d, tiers, col, ridge) { tileRoof(cx, cy, cz, w, d, tiers, col, ridge); }

/* —— 山寨 —— */
(function stockade() {
  const baseY = GY + 0.062, cx = 0.630, cz = -0.440;
  // 木栅（圆环）：削尖木桩 + 双道横档 + 绑扎绳结
  const PA = 30;
  for (let i = 0; i < PA; i++) {
    const a = i / PA * Math.PI * 2;
    const x = cx + Math.cos(a) * 0.070, z = cz + Math.sin(a) * 0.055;
    const hh = 0.030 + (i % 4 === 0 ? 0.003 : 0);
    voxBox(x, baseY, z, 0.006, hh, 0.006, i % 3 ? C.wood : C.woodD, a);
    // 削尖的桩头
    voxBox(x, baseY + hh, z, 0.004, 0.004, 0.004, C.woodL, a);
    // 顶端斜切面
    voxBox(x + Math.cos(a + 1.6) * 0.001, baseY + hh + 0.003, z + Math.sin(a + 1.6) * 0.001,
      0.002, 0.0015, 0.002, C.woodD, a);
  }
  for (let ring = 0; ring < 2; ring++) {
    const ry = baseY + 0.010 + ring * 0.013;
    for (let i = 0; i < PA; i++) {
      const a0 = i / PA * Math.PI * 2, a1 = (i + 1) / PA * Math.PI * 2;
      const x0 = cx + Math.cos(a0) * 0.070, z0 = cz + Math.sin(a0) * 0.055;
      const x1 = cx + Math.cos(a1) * 0.070, z1 = cz + Math.sin(a1) * 0.055;
      const len = Math.hypot(x1 - x0, z1 - z0);
      voxBox((x0 + x1) / 2, ry, (z0 + z1) / 2, 0.0028, 0.0028, len * 1.02,
        ring ? C.woodL : C.woodD, -Math.atan2(z1 - z0, x1 - x0));
      if (i % 3 === 0) voxBox(x0, ry, z0, 0.0035, 0.0035, 0.0035, 0x6b6258, a0);
    }
  }
  // 寨门缺口（南面留通道）：两根加粗门柱 + 门楣
  [-1, 1].forEach(s => {
    const gx = cx + s * 0.014, gz = cz + 0.055;
    voxBox(gx, baseY, gz, 0.008, 0.040, 0.008, C.post);
    voxBox(gx, baseY + 0.040, gz, 0.010, 0.004, 0.010, C.woodD);
  });
  voxBox(cx, baseY + 0.038, cz + 0.055, 0.038, 0.005, 0.006, C.wood);
  // 望楼：四柱 + 木板墙 + 中层平台 + 栏杆 + 分皮草顶（原为一个实心方柱）
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    voxBox(cx + sx * 0.015, baseY, cz + sz * 0.015, 0.004, 0.054, 0.004, C.woodD);
  });
  plankWall(cx, cz, baseY, 0.034, 0.034, 0.028, C.wood, 0.010);
  voxBox(cx, baseY + 0.030, cz, 0.040, 0.004, 0.040, C.wood);
  // 上层四面栏杆（留缺口当箭窗）
  for (let k = -1; k <= 1; k++) {
    voxBox(cx + k * 0.012, baseY + 0.034, cz + 0.016, 0.004, 0.020, 0.004, C.woodD);
    voxBox(cx + k * 0.012, baseY + 0.034, cz - 0.016, 0.004, 0.020, 0.004, C.woodD);
    voxBox(cx - 0.016, baseY + 0.034, cz + k * 0.012, 0.004, 0.020, 0.004, C.woodD);
    voxBox(cx + 0.016, baseY + 0.034, cz + k * 0.012, 0.004, 0.020, 0.004, C.woodD);
  }
  [0.040, 0.050].forEach(y => {
    voxBox(cx, baseY + y, cz + 0.016, 0.034, 0.003, 0.003, C.woodL);
    voxBox(cx, baseY + y, cz - 0.016, 0.034, 0.003, 0.003, C.woodL);
    voxBox(cx - 0.016, baseY + y, cz, 0.003, 0.003, 0.034, C.woodL);
    voxBox(cx + 0.016, baseY + y, cz, 0.003, 0.003, 0.034, C.woodL);
  });
  shingleRoof(cx, baseY + 0.054, cz, 0.046, 0.046, 4, C.thatch, C.thatchD);
  // 火把：铁杆 + 火盆 + 分瓣火焰 + 内焰光
  [[1, 1], [-1, -1]].forEach(([sx, sz]) => {
    const tx = cx + sx * 0.032, tz = cz + sz * 0.020;
    voxBox(tx, baseY + 0.018, tz, 0.003, 0.026, 0.003, 0x3d4044);          // 铁杆
    voxBox(tx, baseY + 0.017, tz, 0.009, 0.002, 0.009, 0x4a4e52);          // 固定箍
    voxBox(tx, baseY + 0.044, tz, 0.012, 0.004, 0.012, 0x5a5146);          // 火盆
    voxBox(tx, baseY + 0.048, tz, 0.010, 0.002, 0.010, 0x6b5c46);          // 炭
    for (let k = 0; k < 5; k++) {
      const a = k / 5 * Math.PI * 2;
      voxBox(tx + Math.cos(a) * 0.003, baseY + 0.053 + (k % 2) * 0.003, tz + Math.sin(a) * 0.003,
        0.003, 0.009 + (k % 2) * 0.004, 0.003, k % 2 ? 0xd4622e : 0xe8913c, a);
    }
    glowBox(tx, baseY + 0.052, tz, 0.006, 0.014, 0.006, 0xff8a3c);
  });
  // 寨内小屋：木墙板 + 门洞 + 草顶
  {
    const hx = cx + 0.014, hz = cz + 0.024;
    plankWall(hx, hz, baseY, 0.034, 0.026, 0.020, C.wood, 0.009);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      voxBox(hx + sx * 0.017, baseY, hz + sz * 0.013, 0.003, 0.020, 0.003, C.woodD);
    });
    shingleRoof(hx, baseY + 0.020, hz, 0.042, 0.034, 3, C.thatchD, C.thatch);
    voxBox(hx + 0.006, baseY + 0.002, hz + 0.014, 0.009, 0.012, 0.002, C.woodD); // 门板
  }
})();

/* —— 城 —— */
(function city() {
  const baseY = GY + 0.016;
  const X0 = 0.17, X1 = 0.65, Z0 = -0.35, Z1 = -0.01;
  const wh = 0.052, wt = 0.017;
  const wallSeg = (x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const ry = -Math.atan2(z1 - z0, x1 - x0);
    const cxm = (x0 + x1) / 2, czm = (z0 + z1) / 2;
    voxBox(cxm, baseY, czm, len, wh, wt, C.rammed, ry);
    // 夯土分层：三道夹砂层 + 小段色差，避免整面墙像一块素方盒
    [0.18, 0.38, 0.62, 0.84].forEach((t, i) => {
      voxBox(cxm, baseY + wh * t, czm, len, 0.0015, wt + 0.0016, i % 2 ? C.rammedD : 0xa98e6e, ry);
    });
    voxBox(cxm, baseY + wh * 0.55, czm, len, 0.006, wt + 0.002, C.rammedD, ry);
    // 每隔一段设墙墩与箭孔
    const nb = Math.max(2, Math.round(len / 0.055));
    const ux = (x1 - x0) / len, uz = (z1 - z0) / len;
    const px = -uz, pz = ux;
    for (let i = 0; i <= nb; i++) {
      const t = i / nb, x = lerp(x0, x1, t), z = lerp(z0, z1, t);
      voxBox(x, baseY, z, 0.006, wh * 0.94, wt + 0.006, C.rammedD, ry);
      if (i < nb) {
        const mx = lerp(x0, x1, (i + 0.5) / nb), mz = lerp(z0, z1, (i + 0.5) / nb);
        [-1, 1].forEach(s => voxBox(mx + px * s * (wt / 2 + 0.002), baseY + wh * 0.42,
          mz + pz * s * (wt / 2 + 0.002), 0.0022, 0.008, 0.002, C.ink, ry));
      }
    }
    // 垛口
    const n = Math.max(2, Math.round(len / 0.030));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      voxBox(lerp(x0, x1, t), baseY + wh, lerp(z0, z1, t), 0.016, 0.012, wt * 0.7, C.rammedD, ry);
    }
    // 压顶
    voxBox(cxm, baseY + wh - 0.004, czm, len, 0.004, wt + 0.006, C.stoneD, ry);
  };
  wallSeg(X0, Z1, 0.335, Z1);          // 南墙西段（留城门）
  wallSeg(0.385, Z1, X1, Z1);          // 南墙东段
  wallSeg(X1, Z1, X1, Z0);
  wallSeg(X1, Z0, X0, Z0);
  wallSeg(X0, Z0, X0, Z1);

  // 城门踏跺：城外地面 → 城内台面（16mm 高差），分三级石阶，人可从容走上去
  voxBox(0.360, GY + 0.001, 0.026, 0.044, 0.005, 0.016, C.stoneD);
  voxBox(0.360, GY + 0.001, 0.012, 0.044, 0.010, 0.016, C.stone);
  voxBox(0.360, GY + 0.001, -0.002, 0.044, 0.015, 0.016, C.stone);

  // 城门洞
  voxBox(0.360, baseY + 0.038, Z1, 0.056, 0.016, wt + 0.004, C.rammedD);
  voxBox(0.335, baseY, Z1, 0.008, 0.040, wt + 0.002, C.rammedD);
  voxBox(0.385, baseY, Z1, 0.008, 0.040, wt + 0.002, C.rammedD);
  // 门扇（敞开，贴在门洞两侧，中间留出可通行的门道）
  voxBox(0.338, baseY + 0.002, Z1 - 0.015, 0.030, 0.034, 0.004, C.vermilion, 1.38);
  voxBox(0.378, baseY + 0.002, Z1 - 0.015, 0.030, 0.034, 0.004, C.vermilion, -1.38);
  // 匾额
  voxBox(0.360, baseY + 0.031, Z1 + 0.010, 0.040, 0.011, 0.003, C.ink);
  voxBox(0.360, baseY + 0.031, Z1 + 0.012, 0.034, 0.006, 0.002, C.gamboge);
  glowBox(0.330, baseY + 0.020, Z1 + 0.011, 0.008, 0.011, 0.008, 0xffb066);
  glowBox(0.390, baseY + 0.020, Z1 + 0.011, 0.008, 0.011, 0.008, 0xffb066);

  // 城楼
  const ty = baseY + wh;
  voxBox(0.360, ty, Z1, 0.090, 0.006, 0.030, C.wood);
  {
    const gy = ty + 0.006, gw = 0.062, gd = 0.022, gh = 0.026;
    wallRun('x', 0.360, Z1 + gd / 2 - 0.002, gy, gw, gh, 0.004, C.vermilion,
      [{ x: 0.348, w: 0.015, y: 0.006, h: 0.013 }, { x: 0.374, w: 0.015, y: 0.006, h: 0.013 }]);
    wallRun('x', 0.360, Z1 - gd / 2 + 0.002, gy, gw, gh, 0.004, C.vermilion, []);
    wallRun('z', 0.360 - gw / 2 + 0.002, Z1, gy, gd, gh, 0.004, C.vermilion, []);
    wallRun('z', 0.360 + gw / 2 - 0.002, Z1, gy, gd, gh, 0.004, C.vermilion, []);
    timberFrame(0.360, Z1, gy, gw, gd, gh, { t: 0.003 });
    glowBox(0.348, gy + 0.011, Z1 + gd / 2 - 0.005, 0.013, 0.010, 0.0012, 0xffca86);
    glowBox(0.374, gy + 0.011, Z1 + gd / 2 - 0.005, 0.013, 0.010, 0.0012, 0xffca86);
  }
  for (let i = 0; i < 5; i++) voxBox(0.334 + i * 0.013, ty + 0.006, Z1 + 0.012, 0.005, 0.026, 0.005, C.woodD);
  tileRoof(0.360, ty + 0.032, Z1, 0.098, 0.048, 4, C.tile, C.tileD);
  // 旗
  voxBox(0.400, ty + 0.030, Z1 - 0.004, 0.005, 0.048, 0.005, C.woodD);
  voxBox(0.416, ty + 0.062, Z1 - 0.004, 0.028, 0.016, 0.002, C.indigo);
  voxBox(0.428, ty + 0.058, Z1 - 0.002, 0.008, 0.008, 0.002, C.paper);

  // 城内主街
  for (let z = Z1 - 0.020; z > Z0 + 0.020; z -= 0.020) {
    for (let k = -1; k <= 1; k++) {
      voxBox(0.360 + k * 0.018, baseY + 0.002, z, 0.017, 0.004, 0.019, k === 0 ? C.stone : C.stoneD);
    }
  }
  // 侧巷
  for (let x = 0.24; x < 0.60; x += 0.020) {
    if (x > 0.33 && x < 0.39) continue;
    voxBox(x, baseY + 0.002, -0.190, 0.019, 0.004, 0.032, C.stoneD);
  }

  // 民居：台基 + 四面带洞墙片 + 木柱梁 + 门窗 + 瓦顶（不是一整块白方盒）
  const house = (cx, cz, w, d, floors, roofCol) => {
    const hh = 0.031, H = hh * floors;
    const zb = cz + d / 2, zr = cz - d / 2;
    stoneBase(cx, cz, baseY, w, d, 0.005);
    const wy = baseY + 0.005, wh = H - 0.005;
    const winY = 0.003, winH = 0.0138;
    const holesF = [{ x: cx, w: 0.017, y: -0.005, h: 0.019 },
      { x: cx - w * 0.30, w: 0.014, y: winY, h: winH },
      { x: cx + w * 0.30, w: 0.014, y: winY, h: winH }];
    if (floors > 1) holesF.push({ x: cx - w * 0.26, w: 0.015, y: hh + 0.003, h: 0.012 },
      { x: cx + w * 0.26, w: 0.015, y: hh + 0.003, h: 0.012 });
    wallRun('x', cx, zb - 0.0025, wy, w, wh, 0.005, C.plaster, holesF);
    wallRun('z', cx - w / 2 + 0.0025, cz, wy, d, wh, 0.005, C.plasterD, []);
    wallRun('z', cx + w / 2 - 0.0025, cz, wy, d, wh, 0.005, C.plaster, []);
    // 后窗：灯影 + 窗棂（避免成为黑洞）
    glowBox(cx - w * 0.26, wy + 0.012, zr + 0.004, 0.010, 0.008, 0.0012, 0xffc078);
    lattice(cx - w * 0.26, wy + 0.010, zr - 0.001, 0.012, 0.010, Math.PI);
    // 粉墙下部的石裙与斑驳灰缝
    for (let i = 0; i < 4; i++) {
      const x = cx - w / 2 + (i + 0.5) * w / 4;
      voxBox(x, baseY + 0.002, zb + 0.0008, w / 4 * 0.88, 0.004, 0.0014, i % 2 ? C.stoneD : C.stone);
    }
    voxBox(cx, wy + wh * 0.52, zb + 0.0006, w * 0.94, 0.0012, 0.0012, C.plasterD);
    // 木构
    timberFrame(cx, cz, wy, w, d, wh, { t: 0.0032, mid: hh, frontPosts: [cx - w * 0.17, cx + w * 0.17] });
    // 门（带门框、门钉与门楣）
    voxBox(cx, baseY, zb - 0.0015, 0.016, 0.019, 0.0035, C.woodD);
    voxBox(cx - 0.0085, baseY, zb + 0.0008, 0.002, 0.021, 0.003, C.wood);
    voxBox(cx + 0.0085, baseY, zb + 0.0008, 0.002, 0.021, 0.003, C.wood);
    voxBox(cx, baseY + 0.019, zb + 0.0008, 0.020, 0.002, 0.003, C.wood);
    for (let k = -1; k <= 1; k++) voxBox(cx + k * 0.005, baseY + 0.011, zb + 0.0012, 0.0014, 0.0014, 0.0012, C.brass);
    // 窗内灯火与窗台
    [-1, 1].forEach(s => {
      glowBox(cx + s * w * 0.30, wy + winY + 0.002, zb - 0.004, 0.012, 0.010, 0.0012, 0xffc078);
      voxBox(cx + s * w * 0.30, wy + winY - 0.002, zb + 0.001, 0.017, 0.0025, 0.006, C.stoneD);
    });
    if (floors > 1) [-1, 1].forEach(s => {
      glowBox(cx + s * w * 0.26, baseY + hh + 0.010, zb - 0.004, 0.013, 0.009, 0.0012, 0xffcf8a);
      voxBox(cx, baseY + hh, zb + 0.003, w + 0.006, 0.003, 0.007, C.wood);
    });
    tileRoof(cx, baseY + H + 0.004, cz, w + 0.016, d + 0.014, 3, roofCol || C.tile, C.tileD);
  };
  house(0.245, -0.310, 0.070, 0.052, 1);
  house(0.245, -0.230, 0.070, 0.048, 2);
  house(0.245, -0.120, 0.066, 0.050, 1);
  house(0.462, -0.320, 0.062, 0.048, 2);
  house(0.560, -0.320, 0.058, 0.046, 1);
  house(0.470, -0.120, 0.062, 0.048, 1);
  house(0.575, -0.140, 0.058, 0.046, 2);

  // 铁匠铺：四面木墙 + 敞开的炉口 + 风箱 / 工具架（原为一整块木盒）
  {
    const fx = 0.250, fz = -0.060, fw = 0.062, fd = 0.046, fh = 0.024;
    wallRun('x', fx, fz + fd / 2 - 0.002, baseY, fw, fh, 0.004, C.woodD,
      [{ x: 0.250, w: 0.026, y: 0, h: fh }]);
    wallRun('x', fx, fz - fd / 2 + 0.002, baseY, fw, fh, 0.004, C.woodD, []);
    wallRun('z', fx - fw / 2 + 0.002, fz, baseY, fd, fh, 0.004, C.woodD, []);
    wallRun('z', fx + fw / 2 - 0.002, fz, baseY, fd, fh, 0.004, C.wood, []);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      voxBox(fx + sx * (fw / 2 - 0.002 + 0.0008), baseY, fz + sz * (fd / 2 - 0.002 + 0.0008),
        0.004, fh + 0.0008, 0.004, C.post);
    });
    voxBox(0.250, baseY + fh - 0.003, fz + fd / 2, fw, 0.003, 0.005, C.wood);
    // 风箱、铁钳、墙上挂具
    voxBox(0.236, baseY + 0.003, -0.070, 0.014, 0.009, 0.012, 0x7a6244);
    voxBox(0.238, baseY + 0.012, -0.070, 0.003, 0.012, 0.003, C.woodD);
    voxBox(0.262, baseY + 0.014, -0.076, 0.0016, 0.014, 0.0016, 0x4a4e52);
    voxBox(0.266, baseY + 0.014, -0.076, 0.0016, 0.014, 0.0016, 0x4a4e52);
  }
  tileRoof(0.250, baseY + 0.024, -0.060, 0.076, 0.058, 2, C.tileD, C.tile);
  voxBox(0.256, baseY + 0.004, -0.070, 0.020, 0.012, 0.016, C.stoneD);   // 炉
  glowBox(0.256, baseY + 0.010, -0.068, 0.010, 0.008, 0.010, 0xff7a30);
  voxBox(0.268, baseY + 0.004, -0.048, 0.014, 0.010, 0.010, C.ink);      // 铁砧
  voxBox(0.268, baseY + 0.014, -0.048, 0.009, 0.004, 0.007, 0x555a60);
  FORGE.x = 0.268; FORGE.y = baseY + 0.014; FORGE.z = -0.048;

  // 集市摊（布篷）
  const stall = (cx, cz, col) => {
    // 摊桌：四条腿 + 三块板面
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      voxBox(cx + sx * 0.012, baseY, cz + sz * 0.008, 0.003, 0.012, 0.003, C.woodD);
    });
    for (let i = 0; i < 3; i++) voxBox(cx, baseY + 0.012, cz - 0.007 + i * 0.007, 0.032, 0.002, 0.006, i === 1 ? C.woodL : C.wood);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      voxBox(cx + sx * 0.014, baseY, cz + sz * 0.010, 0.003, 0.030, 0.003, C.woodD);
    });
    // 布篷：五条篷板 + 前檐弧边 + 横檩
    for (let i = 0; i < 5; i++) voxBox(cx, baseY + 0.030, cz - 0.011 + i * 0.0055, 0.038, 0.0018, 0.0048, i % 2 ? col : C.paperD);
    voxBox(cx, baseY + 0.027, cz + 0.013, 0.040, 0.003, 0.003, C.woodD);
    for (let i = 0; i < 7; i++) voxBox(cx - 0.018 + i * 0.006, baseY + 0.025, cz + 0.014, 0.0035, 0.004, 0.0035, col);
    // 货：竹篮、布卷、陶罐
    octVessel(cx - 0.009, baseY + 0.014, cz, 0.0045, 0.007, 0xb19a6a, { hoop: C.woodD, water: 0x9a7a4a });
    octVessel(cx + 0.009, baseY + 0.014, cz + 0.003, 0.004, 0.008, 0x8a6a52, { hoop: C.woodD, staves: false });
    for (let i = 0; i < 3; i++) voxBox(cx - 0.003 + i * 0.003, baseY + 0.014, cz - 0.007, 0.0025, 0.007, 0.008, i % 2 ? C.indigo : C.gamboge);
  };
  stall(0.320, -0.140, C.gamboge);
  stall(0.404, -0.150, C.indigo);
  stall(0.320, -0.260, C.indigo);
  // 幌子
  voxBox(0.412, baseY, -0.230, 0.004, 0.048, 0.004, C.woodD);
  voxBox(0.424, baseY + 0.032, -0.230, 0.020, 0.016, 0.002, C.gamboge);
  voxBox(0.318, baseY, -0.100, 0.004, 0.046, 0.004, C.woodD);
  voxBox(0.330, baseY + 0.030, -0.100, 0.018, 0.014, 0.002, C.vermilion);
  // 街口灯笼串
  for (let i = 0; i < 5; i++) {
    const z = -0.060 - i * 0.030;
    voxBox(0.336, baseY + 0.060, z, 0.0018, 0.010, 0.0018, C.ink);
    lantern(0.336, baseY + 0.031, z, 0.0055, 0.012, C.vermilion);
  }
  // 酒肆布幔
  voxBox(0.398, baseY, -0.246, 0.004, 0.040, 0.004, C.woodD);
  voxBox(0.410, baseY + 0.024, -0.246, 0.020, 0.018, 0.002, C.indigo);
  voxBox(0.410, baseY + 0.022, -0.246, 0.020, 0.004, 0.003, 0xd8d0bc);
  // 井：八角井圈 + 辘轳 + 吊桶
  stoneWell(0.520, baseY, -0.070, 0.013, 0.010);
})();

/* —— 临河客栈 —— */
(function inn() {
  const baseY = GY + 0.008;
  const cx = 0.145, cz = 0.120, w = 0.178, d = 0.112;
  // 台基
  voxBox(cx, baseY - 0.006, cz, w + 0.012, 0.008, d + 0.012, C.stoneD);
  // 一层：石裙 + 带门窗洞的四面墙 + 木构（不再是整块白盒）
  const h1 = 0.040, h2 = 0.030;
  const zF = cz + d / 2, zB = cz - d / 2;
  stoneBase(cx, cz, baseY, w, d, 0.006);
  const wy = baseY + 0.006;
  const winXs = [-0.020, 0.012, 0.044, 0.076];
  wallRun('x', cx, zF - 0.0025, wy, w, h1 - 0.006, 0.005, C.plaster,
    [{ x: cx - 0.048, w: 0.026, y: -0.006, h: 0.024 }]
      .concat(winXs.map(dx => ({ x: cx + dx, w: 0.019, y: 0.006, h: 0.016 }))));
  wallRun('x', cx, zB + 0.0025, wy, w, h1 - 0.006, 0.005, C.plasterD,
    [-0.050, 0.030].map(dx => ({ x: cx + dx, w: 0.014, y: 0.010, h: 0.014 })));
  wallRun('z', cx - w / 2 + 0.0025, cz, wy, d, h1 - 0.006, 0.005, C.plasterD,
    [{ x: cz - 0.020, w: 0.016, y: 0.006, h: 0.014 }]);
  wallRun('z', cx + w / 2 - 0.0025, cz, wy, d, h1 - 0.006, 0.005, C.plaster,
    [{ x: cz + 0.012, w: 0.014, y: 0.010, h: 0.012 }]);
  // 木柱
  for (let i = 0; i <= 4; i++) {
    const x = cx - w / 2 + 0.006 + i * (w - 0.012) / 4;
    voxBox(x, baseY, cz + d / 2 - 0.005, 0.007, h1, 0.007, C.wood);
    voxBox(x, baseY, cz - d / 2 + 0.005, 0.007, h1, 0.007, C.wood);
  }
  // 一层门窗
  voxBox(cx - 0.048, baseY, zF - 0.002, 0.026, 0.024, 0.004, C.woodD);
  voxBox(cx - 0.048, baseY + 0.024, zF + 0.001, 0.032, 0.003, 0.006, C.wood);
  [-0.061, -0.035].forEach(dx => voxBox(cx + dx, baseY, zF + 0.001, 0.002, 0.026, 0.004, C.wood));
  for (let i = 0; i < 4; i++) {
    glowBox(cx + winXs[i], baseY + 0.014, zF - 0.005, 0.017, 0.014, 0.0012, 0xffc078);
    voxBox(cx + winXs[i], baseY + 0.004, zF + 0.001, 0.022, 0.0025, 0.006, C.stoneD);
  }
  // 腰檐
  voxBox(cx, baseY + h1, cz, w + 0.030, 0.006, d + 0.030, C.tile);
  voxBox(cx, baseY + h1 + 0.006, cz, w + 0.024, 0.004, d + 0.024, C.tileD);
  // 二层：四面墙片 + 五扇格窗（原为一整块）
  const y2 = baseY + h1 + 0.010, w2 = w - 0.014, d2 = d - 0.014;
  const upXs = [-0.079, -0.0395, 0, 0.0395, 0.079];
  wallRun('x', cx, cz + d2 / 2 - 0.0025, y2, w2, h2, 0.005, C.plasterD,
    upXs.map(dx => ({ x: cx + dx, w: 0.016, y: 0.008, h: 0.014 })));
  wallRun('x', cx, cz - d2 / 2 + 0.0025, y2, w2, h2, 0.005, C.plasterD,
    [-0.050, 0.046].map(dx => ({ x: cx + dx, w: 0.013, y: 0.010, h: 0.012 })));
  wallRun('z', cx - w2 / 2 + 0.0025, cz, y2, d2, h2, 0.005, C.plasterD, []);
  wallRun('z', cx + w2 / 2 - 0.0025, cz, y2, d2, h2, 0.005, C.plasterD, []);
  timberFrame(cx, cz, y2, w2, d2, h2, { t: 0.003, mid: h2 * 0.55 });
  for (let i = 0; i < 5; i++) {
    const x = cx + upXs[i];
    glowBox(x, y2 + 0.016, cz + d2 / 2 - 0.005, 0.014, 0.012, 0.0012, 0xffd9a0);
    voxBox(x, y2 + 0.006, cz + d2 / 2 + 0.001, 0.019, 0.0025, 0.006, C.woodL);
    [-0.005, 0, 0.005].forEach(dx => voxBox(x + dx, y2 + 0.008, cz + d2 / 2 + 0.0005, 0.0014, 0.012, 0.0015, C.woodD));
  }
  // 二层栏杆（回廊）
  voxBox(cx, baseY + h1 + 0.010, cz + d / 2 + 0.006, w, 0.004, 0.014, C.woodL);
  for (let i = 0; i < 9; i++) {
    const x = cx - w / 2 + i * w / 8;
    voxBox(x, baseY + h1 + 0.014, cz + d / 2 + 0.011, 0.004, 0.014, 0.004, C.woodD);
  }
  voxBox(cx, baseY + h1 + 0.028, cz + d / 2 + 0.011, w, 0.004, 0.005, C.woodL);
  // 屋顶
  tileRoof(cx, baseY + h1 + 0.010 + h2, cz, w + 0.034, d + 0.030, 4, C.tile, C.tileD);
  // 酒旗
  voxBox(cx - w / 2 - 0.014, baseY, cz + 0.020, 0.005, 0.098, 0.005, C.woodD);
  voxBox(cx - w / 2 - 0.002, baseY + 0.070, cz + 0.020, 0.026, 0.030, 0.002, C.gamboge);
  voxBox(cx - w / 2 - 0.002, baseY + 0.070, cz + 0.020, 0.026, 0.008, 0.003, C.vermilion);
  // 灯笼（三只）
  [[-0.055, 0.070], [0.000, 0.072], [0.055, 0.070]].forEach(([dx]) => {
    lantern(cx + dx, baseY + h1 - 0.014, cz + d / 2 + 0.014, 0.0075, 0.015, C.vermilion);
  });
  // 拴马桩
  voxBox(cx + w / 2 + 0.020, baseY, cz + 0.020, 0.008, 0.032, 0.008, C.woodD);
  voxBox(cx + w / 2 + 0.020, baseY + 0.032, cz + 0.020, 0.014, 0.006, 0.014, C.woodD);
  // 拴在桩边的马：躯干 / 颈 / 头 / 耳 / 四腿 / 尾，分件拼装
  {
    const hx = cx + w / 2 + 0.040, hz = cz + 0.014, hy = gY(hx, hz);
    const coat = 0x6b533c, dark = 0x4d3b2b;
    voxBox(hx, hy + 0.011, hz, 0.025, 0.012, 0.012, coat);
    voxBox(hx + 0.008, hy + 0.018, hz, 0.008, 0.012, 0.009, coat);
    voxBox(hx + 0.012, hy + 0.027, hz, 0.010, 0.007, 0.007, dark);
    voxBox(hx + 0.011, hy + 0.033, hz - 0.002, 0.002, 0.004, 0.002, dark);
    voxBox(hx + 0.015, hy + 0.033, hz + 0.002, 0.002, 0.004, 0.002, dark);
    [-0.009, 0.009].forEach(dx => [-0.004, 0.004].forEach(dz => {
      voxBox(hx + dx, hy, hz + dz, 0.0035, 0.012, 0.0035, dark);
      voxBox(hx + dx + 0.001, hy, hz + dz, 0.005, 0.0025, 0.0045, 0x2b2722);
    }));
    voxBox(hx - 0.013, hy + 0.016, hz, 0.004, 0.010, 0.004, dark);
    voxBox(hx - 0.016, hy + 0.010, hz, 0.009, 0.003, 0.003, dark);
    voxBox(hx - 0.008, hy + 0.020, hz, 0.016, 0.002, 0.014, 0x8a6f4a); // 鞍
  }

  // 木栈台（伸向水面，木桩支承）
  const shZ = shoreZ(0.140, 0.196, 1);       // 岸线
  const deckZ = shZ - 0.008;                  // 台面中心，略入水
  voxBox(0.140, GY + 0.014, deckZ, 0.092, 0.006, 0.050, C.woodL);
  voxBox(0.140, GY + 0.007, deckZ, 0.084, 0.006, 0.044, C.woodD);
  [[-0.038, -0.016], [0.038, -0.016], [-0.038, 0.018], [0.038, 0.018]].forEach(([ox, oz]) => {
    voxBox(0.140 + ox, WATER_Y - 0.028, deckZ + oz, 0.007, 0.046, 0.007, C.post);
  });
  // 系船柱
  voxBox(0.106, GY + 0.020, deckZ - 0.018, 0.008, 0.011, 0.008, C.woodD);
  voxBox(0.174, GY + 0.020, deckZ - 0.018, 0.008, 0.011, 0.008, C.woodD);
  // 岸到台面的踏板（两级，人可走上去）
  voxBox(0.140, GY + 0.008, shZ + 0.028, 0.050, 0.005, 0.022, C.woodL);
  voxBox(0.140, GY + 0.001, shZ + 0.046, 0.050, 0.006, 0.014, C.woodL);
  // 台上：木盆与酒坛（八角分件）
  octVessel(0.118, GY + 0.026, deckZ + 0.010, 0.008, 0.010, C.woodL, { hoop: C.woodD, water: 0x6a7b78 });
  octVessel(0.160, GY + 0.024, deckZ + 0.008, 0.007, 0.014, 0x6b5a44, { belly: true, staves: false, rimCol: 0x8a7052 });
  octVessel(0.160, GY + 0.038, deckZ + 0.008, 0.004, 0.004, 0x574735, { staves: false, rimCol: 0x8a7052 });
  INN_DOCK.set(0.145, WATER_Y, deckZ);
})();

/* —— 竹林与切磋空地（分 6 丛，可随风摇曳） —— */
const BAMBOO = [];
(function bamboo() {
  const clearX = -0.420, clearZ = -0.055;
  const clumps = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
    const px = -0.575 + i * 0.178, pz = -0.205 + j * 0.205;
    clumps.push(swayGroup(px, gridH(px, pz), pz, 1.0));
    BAMBOO.push(clumps[clumps.length - 1]);
  }
  let placed = 0, guard = 0;
  while (placed < 62 && guard < 900) {
    guard++;
    const x = rr(-0.615, -0.225), z = rr(-0.255, 0.115);
    const d = Math.hypot((x - clearX) * 1.0, (z - clearZ) * 1.15);
    if (d < 0.095) continue;                       // 空地留白
    if (d > 0.175 && RND() > 0.35) continue;
    const y = gridH(x, z) - 0.002;
    if (y - GY < -0.004) continue;                 // 不落水
    // 归到最近的丛
    let G = clumps[0], bd = 9;
    clumps.forEach(g => { const dd = Math.hypot(x - g.position.x, z - g.position.z); if (dd < bd) { bd = dd; G = g; } });
    const h = rr(0.048, 0.092);
    const lean = rr(-0.06, 0.06);
    vx(G, x, y, z, 0.0055, h, 0.0055, RND() > 0.5 ? C.bambooD : C.bamboo, lean);
    const nodes = 3 + Math.floor(RND() * 3);
    for (let k = 0; k < nodes; k++) {
      const yy = y + h * (0.22 + k * 0.24);
      vx(G, x, yy, z, 0.0075, 0.0025, 0.0075, C.bambooL, lean);
    }
    // 竹枝：上部三节各抽一根细枝
    const top = y + h;
    for (let k = 0; k < 3; k++) {
      const a = rr(0, Math.PI * 2), by = y + h * (0.68 + k * 0.14), reach = 0.018 - k * 0.003;
      vx(G, x + Math.cos(a) * reach * 0.5, by, z + Math.sin(a) * reach * 0.5,
        0.0018, 0.0018, 0.0018, C.bambooD, -a);
      // 每枝 4~5 片披针叶，扇形排开
      for (let j = 0; j < 5; j++) {
        const t = (j + 1) / 5, la = a + rr(-0.45, 0.45);
        const lx = x + Math.cos(a) * reach * t + Math.cos(la) * 0.006;
        const lz = z + Math.sin(a) * reach * t + Math.sin(la) * 0.006;
        vx(G, lx, by + 0.001 + rr(-0.002, 0.003), lz,
          0.012 - j * 0.001, 0.0015, 0.0035,
          (j + k) % 2 ? 0x6f8a54 : 0x87a065, la + 0.3);
      }
    }
    // 笋尖箨叶
    if (RND() > 0.6) vx(G, x, top, z, 0.003, 0.006, 0.003, C.bambooL);
    placed++;
  }
  // 竹笋
  for (let i = 0; i < 10; i++) {
    const x = rr(-0.60, -0.24), z = rr(-0.24, 0.10);
    if (Math.hypot(x - clearX, z - clearZ) < 0.10) continue;
    const y = gridH(x, z);
    voxBox(x, y - 0.002, z, 0.008, 0.010, 0.008, 0x8a7a52);
    voxBox(x, y + 0.008, z, 0.005, 0.006, 0.005, 0x9c8a5c);
  }
  // 空地：踏痕 + 三根练功木桩 + 落叶
  for (let i = 0; i < 40; i++) {
    const a = RND() * Math.PI * 2, r = Math.sqrt(RND()) * 0.085;
    const x = clearX + Math.cos(a) * r, z = clearZ + Math.sin(a) * r;
    voxBox(x, gridH(x, z) + 0.001, z, rr(0.014, 0.030), 0.002, rr(0.012, 0.026), 0x9a8a68, rr(0, 3));
  }
  [[0.030, 0.020], [-0.026, 0.034], [0.010, -0.030]].forEach(([dx, dz]) => {
    const x = clearX + dx, z = clearZ + dz;
    const y = gridH(x, z);
    voxBox(x, y, z, 0.012, 0.040, 0.012, C.woodD);
    voxBox(x, y + 0.040, z, 0.016, 0.005, 0.016, C.wood);
    voxBox(x, y + 0.020, z, 0.014, 0.005, 0.014, C.wood);
  });
  // 石凳
  voxBox(clearX - 0.080, gridH(clearX - 0.08, clearZ + 0.05), clearZ + 0.05, 0.034, 0.010, 0.016, C.stone);
  voxBox(clearX + 0.075, gridH(clearX + 0.075, clearZ - 0.06), clearZ - 0.06, 0.030, 0.009, 0.014, C.stoneD);
})();

/* —— 石拱桥 ——
   桥面是连续坡道，不是楼梯：分 66 段（段距 3.3mm、最大段高差 3mm），
   人（迈步 7.3mm）、牛（6.2mm）都能直接走上走下。
   桥板 / 栏板 / 拱券全部按段切薄，长条box在斜坡上会一头戳出路面，所以不用长条。 */
const BR = { cx: -0.100, z0: 0.254, span: 0.100, half: 1.10, w: 0.026, rise: 0.042, base: 0.010, seg: 140 };
function bridgeY(z) {
  const t = clamp((z - BR.z0) / BR.span, -BR.half, BR.half);
  return GY + BR.base + BR.rise * (1 - t * t);
}
/* 桥面顶高度（解析值，供第一人称落脚用）；不在桥宽内返回 -Infinity */
function bridgeTop(x, z) {
  if (x < BR.cx - BR.w || x > BR.cx + BR.w) return -Infinity;
  const t = (z - BR.z0) / BR.span;
  if (Math.abs(t) > BR.half) return -Infinity;
  return GY + BR.base + BR.rise * (1 - t * t);
}
(function bridge() {
  const cx = BR.cx, N = BR.seg;
  const zStep = 2 * BR.half * BR.span / N;          // 每片桥板的进深（≈3.3mm）
  const postEvery = Math.max(3, Math.round(0.055 / zStep));   // 望柱 55mm 一根
  for (let i = 0; i <= N; i++) {
    const t = -BR.half + i * (2 * BR.half / N);
    const z = BR.z0 + t * BR.span;
    const y = bridgeY(z);
    const dz = zStep * 1.7;
    voxBox(cx - 0.026, y, z, 0.006, 0.014, dz, C.stoneD);                     // 栏板
    voxBox(cx + 0.026, y, z, 0.006, 0.014, dz, C.stoneD);
    if (Math.abs(t) < 0.94) voxBox(cx, y - 0.018, z, 0.046, 0.008, dz, 0x8f8d84);  // 拱券（藏进桥腹）
    if (i % postEvery === 0) {                                                // 望柱
      voxBox(cx - 0.026, y + 0.012, z, 0.010, 0.010, 0.012, C.stone);
      voxBox(cx + 0.026, y + 0.012, z, 0.010, 0.010, 0.012, C.stone);
    }
  }
  // 桥心石（龙门石）：嵌在两侧栏板外皮，不占桥面
  [-1, 1].forEach(s => {
    voxBox(cx + s * 0.0295, GY + 0.030, BR.z0, 0.005, 0.014, 0.014, C.stone);
    voxBox(cx + s * 0.026, bridgeY(BR.z0), BR.z0, 0.007, 0.005, 0.016, C.stone);
  });
  // 两端石阶：桥面末端与岸面之间若有高差，用三步垫平成缓坡
  [-1, 1].forEach(s => {
    const z1 = BR.z0 + s * BR.half * BR.span;
    const yEnd = bridgeY(z1);
    const gBank = gridH(cx, z1 + s * 0.036);
    const top = Math.max(yEnd, gBank), n = 3;
    for (let k = 1; k <= n; k++) {
      const y = yEnd + (top - yEnd) * (k / n);
      voxBox(cx, y - 0.006, z1 + s * 0.010 * k, 0.054, 0.006, 0.011, k % 2 ? C.stoneD : C.stone);
    }
  });
})();
/* 桥面本体：连续曲面（若用一叠方块，42° 的坡在眼前永远像楼梯） */
(function bridgeDeck() {
  const N = 96, w = BR.w, thick = 0.009;
  const pos = [], col = [], idx = [];
  const c = new THREE.Color(0x6f6c65), c2 = new THREE.Color();   // 比栏板略深，避免顺光下泛白
  const st = [];
  for (let i = 0; i <= N; i++) {
    const t = -BR.half + i * (2 * BR.half / N);
    const z = BR.z0 + t * BR.span;
    st.push({ z, y: bridgeY(z) });
  }
  const push = (x, y, z, k) => { pos.push(x, y, z); c2.copy(c).multiplyScalar(k); col.push(c2.r, c2.g, c2.b); };
  for (let i = 0; i < N; i++) {
    const a = st[i], b = st[i + 1];
    const shade = (i % 6 === 0 ? 0.90 : 1) * (1 + (hash2(i, 5) - 0.5) * 0.04);   // 每 6 片一道石缝
    let b0 = pos.length / 3;                                   // 路面
    push(BR.cx - w, a.y, a.z, shade); push(BR.cx + w, a.y, a.z, shade);
    push(BR.cx + w, b.y, b.z, shade); push(BR.cx - w, b.y, b.z, shade);
    idx.push(b0, b0 + 2, b0 + 1, b0, b0 + 3, b0 + 2);
    [-1, 1].forEach(s => {                                     // 两侧边梁
      b0 = pos.length / 3;
      const x = BR.cx + s * w;
      push(x, a.y, a.z, 0.86); push(x, b.y, b.z, 0.86);
      push(x, b.y - thick, b.z, 0.72); push(x, a.y - thick, a.z, 0.72);
      idx.push(b0, b0 + 2, b0 + 1, b0, b0 + 3, b0 + 2);
    });
  }
  [0, N].forEach(i => {                                        // 两端封头
    const a = st[i], b0 = pos.length / 3;
    push(BR.cx - w, a.y, a.z, 0.8); push(BR.cx + w, a.y, a.z, 0.8);
    push(BR.cx + w, a.y - thick, a.z, 0.7); push(BR.cx - w, a.y - thick, a.z, 0.7);
    idx.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true, side: THREE.DoubleSide
  }));
  m.name = 'bridgedeck'; m.castShadow = true; m.receiveShadow = true;
  scene.add(m);
})();
/* 第一人称的"脚下地面"：桥上取桥面（解析坡道），桥外取地形 */
function fpGround(x, z) {
  const g = gY(x, z), b = bridgeTop(x, z);
  return b > g ? b : g;
}

/* —— 渡口 / 沙洲 —— */
(function ferry() {
  const dx = -0.290, dz = shoreZ(dx, 0.34, -1) + 0.018;
  // 码头平台（退到岸上）
  voxBox(dx, GY + 0.006, dz, 0.090, 0.006, 0.046, C.wood);
  voxBox(dx, GY + 0.012, dz + 0.016, 0.090, 0.004, 0.006, C.woodD);
  for (let i = 0; i < 4; i++) {
    voxBox(dx - 0.036 + i * 0.024, WATER_Y - 0.020, dz + 0.018, 0.007, 0.048, 0.007, C.post);
    voxBox(dx - 0.036 + i * 0.024, WATER_Y - 0.026, dz - 0.014, 0.007, 0.042, 0.007, C.post);
  }
  // 跳板向水面外伸
  voxBox(dx, GY + 0.004, dz - 0.034, 0.036, 0.005, 0.026, C.woodL, 0.03);
  // 缆桩
  [[-0.032, 0.028], [0.030, 0.030]].forEach(([ax, az]) => {
    voxBox(dx + ax, GY + 0.012, dz + az, 0.010, 0.014, 0.010, C.woodD);
  });
  // 木桶、渔网、蓑衣
  octVessel(dx + 0.044, GY + 0.012, dz - 0.010, 0.008, 0.015, C.wood, { hoop: C.woodD });
  octVessel(dx + 0.044, GY + 0.028, dz - 0.010, 0.006, 0.004, C.woodD, { staves: false });
  for (let i = 0; i < 3; i++) voxBox(dx + 0.040 + i * 0.006, GY + 0.012, dz + 0.006, 0.006, 0.014, 0.006, 0xd8d0b8);
  // 沙洲细节：卵石与芦苇
  for (let i = 0; i < 26; i++) {
    const a = RND() * Math.PI * 2, r = Math.sqrt(RND()) * 0.050;
    const x = -0.400 + Math.cos(a) * r * 1.1, z = 0.190 + Math.sin(a) * r * 0.50;
    voxBox(x, gridH(x, z) + 0.001, z, rr(0.008, 0.018), 0.004, rr(0.008, 0.016), RND() > 0.5 ? 0xb0a686 : 0x9c937a, rr(0, 3));
  }
  for (let i = 0; i < 7; i++) {
    const x = -0.400 + rr(-0.042, 0.042), z = 0.190 + rr(-0.016, 0.016);
    const y = gridH(x, z);
    voxBox(x, y, z, 0.003, rr(0.016, 0.026), 0.003, 0x8a7d52);
    voxBox(x, y + 0.020, z, 0.005, 0.008, 0.005, 0xb8a878);
  }
})();

/* —— 村落 + 农田 —— */
(function village() {
  const thatchHouse = (cx, cz, w, d) => {
    const y = gridH(cx, cz);
    voxBox(cx, y - 0.004, cz, w + 0.010, 0.008, d + 0.010, C.rammedD);
    voxBox(cx, y + 0.004, cz, w, 0.026, d, C.rammed);
    // 门
    voxBox(cx, y + 0.004, cz + d / 2 + 0.001, 0.016, 0.020, 0.003, C.woodD);
    // 窗
    glowBox(cx - w * 0.30, y + 0.012, cz + d / 2 + 0.001, 0.012, 0.010, 0.002, 0xffc078);
    // 茅草攒尖顶（真正坡面，不再是层叠方块）
    shingleRoof(cx, y + 0.030, cz, w + 0.026, d + 0.022, 4, C.thatch, 0xa89870);
    // 檐下垂草（参差）
    for (let i = 0; i < 14; i++) {
      const px = cx - w / 2 + i * w / 13;
      voxBox(px, y + 0.026 - RND() * 0.003, cz + d / 2 + 0.011, 0.003, 0.004 + RND() * 0.005, 0.003, C.thatchD);
    }
    SMOKE_SRC.push(new THREE.Vector3(cx, y + 0.062, cz));
    return { x: cx, z: cz, y: y };
  };
  thatchHouse(-0.520, 0.455, 0.082, 0.062);
  thatchHouse(-0.660, 0.470, 0.066, 0.054);
  // 篱笆
  const fence = (x0, z0, x1, z1) => {
    const n = Math.max(2, Math.round(Math.hypot(x1 - x0, z1 - z0) / 0.016));
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = lerp(x0, x1, t), z = lerp(z0, z1, t);
      const y = gridH(x, z);
      voxBox(x, y, z, 0.004, 0.018, 0.004, C.woodD);
    }
    const cxm = (x0 + x1) / 2, czm = (z0 + z1) / 2;
    const ry = -Math.atan2(z1 - z0, x1 - x0);
    voxBox(cxm, gridH(cxm, czm) + 0.012, czm, Math.hypot(x1 - x0, z1 - z0), 0.003, 0.003, C.woodD, ry);
  };
  fence(-0.478, 0.492, -0.404, 0.492);
  fence(-0.404, 0.492, -0.404, 0.432);
  fence(-0.706, 0.436, -0.618, 0.436);
  // 晒谷架
  const y1 = gridH(-0.430, 0.432);
  for (let i = 0; i < 3; i++) voxBox(-0.446 + i * 0.022, y1, 0.432, 0.005, 0.030, 0.005, C.woodD);
  voxBox(-0.430, y1 + 0.028, 0.432, 0.056, 0.004, 0.004, C.wood);
  for (let i = 0; i < 6; i++) voxBox(-0.454 + i * 0.010, y1 + 0.020, 0.432, 0.006, 0.010, 0.002, 0xd8c08a);
  // 井
  stoneWell(-0.586, gridH(-0.586, 0.402) - 0.002, 0.402, 0.011, 0.010);
  // 柴堆
  for (let i = 0; i < 8; i++) {
    voxBox(-0.706, gridH(-0.706, 0.502) + i * 0.005, 0.502, 0.026, 0.005, 0.012, i % 2 ? C.wood : C.woodD, rr(-0.1, 0.1));
  }
})();

/* —— 农田 —— */
(function fields() {
  const X0 = -0.340, X1 = -0.160, Z0 = 0.442, Z1 = 0.512;
  // 田埂
  for (let z = Z0; z <= Z1 + 0.001; z += 0.024) {
    const pts = [];
    for (let x = X0; x <= X1; x += 0.020) pts.push([x, z]);
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bxx, bzz] = pts[i + 1];
      const y = gridH((ax + bxx) / 2, (az + bzz) / 2);
      voxBox((ax + bxx) / 2, y - 0.002, (az + bzz) / 2, 0.020, 0.006, 0.007, C.rammedD);
    }
  }
  // 秧苗
  for (let z = Z0 + 0.013; z < Z1; z += 0.024) {
    for (let x = X0 + 0.010; x < X1; x += 0.014) {
      const y = gridH(x, z);
      voxBox(x, y - 0.001, z, 0.008, 0.008, 0.008, RND() > 0.5 ? C.crop : C.cropL);
    }
  }
  // 田间小路
  for (let x = X0 - 0.010; x < X1 + 0.010; x += 0.016) {
    voxBox(x, gridH(x, 0.425), 0.425, 0.016, 0.003, 0.014, 0x9d8b6d);
  }
})();

/* —— 茶田（顺坡） —— */
(function tea() {
  for (let z = -0.352; z < -0.212; z += 0.026) {
    for (let x = -0.300; x < -0.030; x += 0.018) {
      const y = gridH(x, z);
      if (y - GY < 0.012) continue;
      voxBox(x, y - 0.002, z, 0.016, 0.005, 0.008, C.rammedD);
      voxBox(x, y + 0.003, z, 0.014, 0.009, 0.009, RND() > 0.5 ? C.tea : 0x6d8a52);
    }
  }
})();

/* —— 田间与场地零碎 —— */
(function fieldProps() {
  // 稻草人
  const scare = (x, z) => {
    const y = gridH(x, z);
    voxBox(x, y, z, 0.004, 0.030, 0.004, C.woodD);
    voxBox(x, y + 0.020, z, 0.026, 0.003, 0.004, C.woodD);
    voxBox(x, y + 0.023, z, 0.018, 0.010, 0.008, 0xa89a70);
    voxBox(x, y + 0.030, z, 0.012, 0.010, 0.010, 0x9a8a62);
    voxBox(x, y + 0.038, z, 0.014, 0.004, 0.014, 0xb8a878);
  };
  scare(-0.300, 0.492); scare(-0.196, 0.452);
  // 水缸
  const vat = (x, z) => {
    const y = gridH(x, z);
    octVessel(x, y, z, 0.010, 0.018, 0x6a6258, { hoop: 0x4f4942, water: 0x2c3438 });
  };
  vat(-0.478, 0.402); vat(0.052, 0.196); vat(0.224, 0.352);
  // 石磨：上下两片圆磨盘 + 磨心 + 推杆
  const y0 = gridH(-0.612, 0.482);
  octVessel(-0.612, y0, 0.482, 0.013, 0.006, C.stone, { staves: false, hoop: C.stoneD, rim: false });
  octVessel(-0.612, y0 + 0.006, 0.482, 0.011, 0.006, C.stoneD, { staves: false, hoop: C.stone, rim: false });
  for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2;
    voxBox(-0.612 + Math.cos(a) * 0.006, y0 + 0.012, 0.482 + Math.sin(a) * 0.006, 0.0014, 0.0018, 0.0014, 0x6e6b64);
  }
  voxBox(-0.612, y0 + 0.013, 0.482, 0.004, 0.008, 0.004, C.woodD);
  voxBox(-0.604, y0 + 0.018, 0.482, 0.018, 0.003, 0.003, C.wood);
  // 柴垛
  for (let i = 0; i < 6; i++) {
    const y = gridH(-0.700, 0.442) + (i % 2) * 0.005;
    voxBox(-0.700 + rr(-0.004, 0.004), y, 0.442, 0.030, 0.005, 0.010, i % 2 ? C.wood : C.woodD, rr(-0.15, 0.15));
  }
  // 晒衣竹竿
  const sy = gridH(-0.352, 0.402);
  voxBox(-0.380, sy, 0.402, 0.004, 0.036, 0.004, C.woodD);
  voxBox(-0.316, sy, 0.402, 0.004, 0.036, 0.004, C.woodD);
  voxBox(-0.348, sy + 0.034, 0.402, 0.070, 0.003, 0.003, C.woodD);
  [[-0.372, 0xd8d0bc], [-0.348, 0x5d7b86], [-0.324, 0xc8b48c]].forEach(([x, col]) => {
    voxBox(x, sy + 0.014, 0.402, 0.018, 0.020, 0.002, col);
  });
  // 鸡犬
  const dog = (x, z) => {
    const y = gridH(x, z);
    voxBox(x, y + 0.006, z, 0.012, 0.008, 0.006, 0x9a7a52);
    voxBox(x + 0.008, y + 0.012, z, 0.006, 0.006, 0.006, 0x8a6a44);
    voxBox(x - 0.006, y, z + 0.002, 0.004, 0.008, 0.004, 0x8a6a44);
  };
  dog(-0.436, 0.470); dog(-0.086, 0.412);
})();

/* —— 白鹭 · 水牛 —— */
(function creatures() {
  // 白鹭（沙洲）
  const egret = (x, z, ry) => {
    const y = gridH(x, z);
    const W = 0xe4e6de, Wd = 0xcfd3c9;
    voxBox(x, y, z + 0.004, 0.002, 0.014, 0.002, 0xb0a888);
    voxBox(x + 0.005, y, z - 0.002, 0.002, 0.014, 0.002, 0xb0a888);
    voxBox(x + 0.002, y + 0.014, z, 0.008, 0.008, 0.014, W, ry);
    voxBox(x + 0.002, y + 0.022, z - 0.006, 0.003, 0.010, 0.003, W, ry);
    voxBox(x + 0.002, y + 0.032, z - 0.007, 0.005, 0.004, 0.008, Wd, ry);
    voxBox(x + 0.002, y + 0.035, z - 0.012, 0.002, 0.002, 0.006, 0xd8a13a, ry);
    voxBox(x + 0.002, y + 0.018, z + 0.010, 0.006, 0.006, 0.010, Wd, ry);
  };
  egret(-0.418, 0.178, 0.4); egret(-0.382, 0.198, -1.2);
  // 水牛
  const buffalo = (x, z, ry) => {
    const y = gridH(x, z);
    voxBox(x, y + 0.010, z, 0.030, 0.014, 0.014, 0x4a4a46, ry);
    voxBox(x + 0.018, y + 0.016, z, 0.012, 0.010, 0.011, 0x3e3e3a, ry);
    voxBox(x + 0.026, y + 0.020, z - 0.008, 0.007, 0.003, 0.003, 0x8a8468, ry);
    voxBox(x + 0.026, y + 0.020, z + 0.008, 0.007, 0.003, 0.003, 0x8a8468, ry);
    [[-0.010, -0.006], [-0.010, 0.006], [0.010, -0.006], [0.010, 0.006]].forEach(([dx, dz]) => {
      voxBox(x + dx, y, z + dz, 0.004, 0.011, 0.004, 0x3e3e3a);
    });
    voxBox(x - 0.016, y + 0.014, z, 0.003, 0.012, 0.003, 0x3e3e3a);
  };
  buffalo(-0.486, 0.502, 0.5);
})();

/* —— 城下菜园与石阶 —— */
(function gardenSE() {
  const X0 = 0.440, X1 = 0.612, Z0 = 0.055, Z1 = 0.150;
  // 竹篱
  const fence = (x0, z0, x1, z1) => {
    const n = Math.max(2, Math.round(Math.hypot(x1 - x0, z1 - z0) / 0.014));
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = lerp(x0, x1, t), z = lerp(z0, z1, t);
      voxBox(x, gridH(x, z), z, 0.0035, 0.017, 0.0035, C.woodD);
    }
    const cx2 = (x0 + x1) / 2, cz2 = (z0 + z1) / 2;
    voxBox(cx2, gridH(cx2, cz2) + 0.011, cz2, Math.hypot(x1 - x0, z1 - z0), 0.003, 0.003, 0x8a7a52,
      -Math.atan2(z1 - z0, x1 - x0));
  };
  fence(X0, Z0, X1, Z0);
  fence(X0, Z1, X1, Z1);
  fence(X0, Z0, X0, Z1);
  // 菜畦
  for (let z = Z0 + 0.014; z < Z1 - 0.006; z += 0.022) {
    for (let x = X0 + 0.010; x < X1 - 0.006; x += 0.017) {
      const y = gridH(x, z);
      voxBox(x, y - 0.001, z, 0.014, 0.004, 0.010, 0x6b5738);
      voxBox(x, y + 0.003, z, 0.012, 0.008, 0.008, RND() > 0.5 ? 0x62763f : 0x74884c);
    }
  }
  // 通往水车与埠头的石阶
  for (let i = 0; i < 5; i++) {
    const z = 0.196 + i * 0.010;
    voxBox(0.268, gridH(0.268, z) - 0.002, z, 0.034, 0.008, 0.011, i % 2 ? C.stone : C.stoneD);
  }
  // 洗菜石台
  voxBox(0.196, gridH(0.196, 0.228) - 0.002, 0.228, 0.028, 0.008, 0.020, C.stone);
  voxBox(0.196, gridH(0.196, 0.228) + 0.006, 0.228, 0.020, 0.003, 0.014, 0x3e4c50);
  // 晾晒的渔网架
  voxBox(0.352, gridH(0.352, 0.196), 0.196, 0.004, 0.030, 0.004, C.woodD);
  voxBox(0.352, gridH(0.352, 0.196) + 0.028, 0.196, 0.026, 0.003, 0.003, C.woodD);
  for (let i = 0; i < 4; i++) voxBox(0.352 + i * 0.006, gridH(0.352, 0.196) + 0.012, 0.196, 0.005, 0.016, 0.0015, 0xd8d0bc);
})();

/* —— 湖心岛 + 亭 —— */
(function island() {
  const cx = 0.615, cz = 0.300, y = GY + 0.006;
  // 岛石
  for (let i = 0; i < 14; i++) {
    const a = RND() * Math.PI * 2, r = RND() * 0.036;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r * 0.80;
    voxBox(x, gridH(x, z) - 0.002, z, rr(0.010, 0.022), 0.006, rr(0.010, 0.020), RND() > 0.5 ? 0x8d8e88 : 0x9c9d95, rr(0, 3));
  }
  // 亭：台基 + 四柱 + 攒尖顶
  voxBox(cx, y, cz, 0.058, 0.006, 0.054, C.stoneD);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    voxBox(cx + sx * 0.021, y + 0.006, cz + sz * 0.019, 0.005, 0.028, 0.005, C.vermilion);
  });
  // 攒尖顶：出檐 + 瓦垄 + 三重收分 + 宝顶（原为四块叠方）
  tileRoof(cx, y + 0.032, cz, 0.058, 0.054, 3, C.tile, C.tileD);
  voxBox(cx, y + 0.052, cz, 0.006, 0.008, 0.006, C.gamboge);
  // 石灯：基座 + 柱身 + 四面灯室 + 檐盖 + 宝珠
  {
    const lx = cx - 0.032, lz = cz - 0.014;
    voxBox(lx, y, lz, 0.010, 0.003, 0.010, C.stoneD);
    voxBox(lx, y + 0.003, lz, 0.005, 0.011, 0.005, C.stone);
    voxBox(lx, y + 0.014, lz, 0.009, 0.002, 0.009, C.stoneD);
    [-1, 1].forEach(s => {
      voxBox(lx + s * 0.004, y + 0.016, lz, 0.0016, 0.008, 0.009, C.stone);
      voxBox(lx, y + 0.016, lz + s * 0.004, 0.009, 0.008, 0.0016, C.stone);
    });
    glowBox(lx, y + 0.018, lz, 0.005, 0.005, 0.005, 0xffb466);
    voxBox(lx, y + 0.024, lz, 0.012, 0.002, 0.012, C.stoneD);
    voxBox(lx, y + 0.026, lz, 0.004, 0.004, 0.004, C.stone);
  }
  // 柳
  voxBox(cx + 0.030, y, cz + 0.012, 0.006, 0.040, 0.006, C.woodD);
  for (let i = 0; i < 7; i++) {
    const a = RND() * Math.PI * 2;
    voxBox(cx + 0.030 + Math.cos(a) * 0.012, y + 0.038 + rr(-0.004, 0.004), cz + 0.012 + Math.sin(a) * 0.012,
      0.012, 0.002, 0.006, 0x6f8a54, a);
  }
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    voxBox(cx + 0.030 + Math.cos(a) * 0.014, y + 0.020, cz + 0.012 + Math.sin(a) * 0.014, 0.002, 0.018, 0.002, 0x7f9a5f);
  }
})();

/* —— 芦苇与滩地 —— */
(function reeds() {
  const clumps = [];
  let guard = 0;
  while (clumps.length < 13 && guard < 6000) {
    guard++;
    const x = rr(-0.16, 0.74), z = rr(0.14, 0.46);
    const h = gridH(x, z) - GY;
    if (h > 0.003 || h < -0.016) continue;      // 只取水陆交界
    if (Math.hypot(x + 0.29, z - 0.26) < 0.075) continue;  // 让开码头
    clumps.push([x, z]);
  }
  clumps.forEach(([cx, cz]) => {
    for (let i = 0; i < 9; i++) {
      const x = cx + rr(-0.018, 0.018), z = cz + rr(-0.014, 0.014);
      const y = gridH(x, z);
      if (y - GY > 0.006) continue;
      const hh = rr(0.024, 0.042), y0 = Math.max(y, WATER_Y - 0.004);
      const lean = rr(-0.005, 0.005);
      voxBox(x, y0, z, 0.0022, hh, 0.0022, RND() > 0.5 ? 0x8a7d52 : 0x9c8f60, lean);
      // 两片细长叶
      for (let k = 0; k < 2; k++) {
        const a = RND() * Math.PI * 2;
        voxBox(x + Math.cos(a) * 0.006, y0 + hh * (0.5 + k * 0.2), z + Math.sin(a) * 0.006,
          0.010, 0.0018, 0.003, 0x8f9a62, a);
      }
      // 芦花穗：三段渐细的绒穗
      const tx = x + lean * hh * 1.6;
      voxBox(tx, y0 + hh, z, 0.0035, 0.006, 0.0035, 0xb8a878);
      voxBox(tx + lean * 0.002, y0 + hh + 0.005, z, 0.0028, 0.006, 0.0028, 0xc9b98c);
      voxBox(tx + lean * 0.004, y0 + hh + 0.010, z, 0.0016, 0.005, 0.0016, 0xd9cba0);
    }
  });
  // 石滩
  for (let i = 0; i < 18; i++) {
    const x = rr(0.30, 0.42), z = rr(0.455, 0.512);
    voxBox(x, gridH(x, z) - 0.002, z, rr(0.010, 0.020), 0.006, rr(0.010, 0.018), RND() > 0.5 ? 0xa8a49a : 0x94908a, rr(0, 3));
  }
})();

/* —— 官道铺石与车辙 —— */
(function roadDetail() {
  ROADS.forEach((rd, ri) => {
    for (let i = 0; i < rd.length - 1; i++) {
      const [ax, az] = rd[i], [bx2, bz2] = rd[i + 1];
      const len = Math.hypot(bx2 - ax, bz2 - az);
      const n = Math.max(1, Math.round(len / 0.020));
      const ry = -Math.atan2(bz2 - az, bx2 - ax);
      const th = Math.atan2(bz2 - az, bx2 - ax);
      const px = -Math.sin(th), pz = Math.cos(th);
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        const x = lerp(ax, bx2, t) + rr(-0.0012, 0.0012), z = lerp(az, bz2, t) + rr(-0.0012, 0.0012);
        const y = gridH(x, z);
        const tone = [0x8a795e, 0x978565, 0x867459, 0xa08d6e][Math.floor(RND() * 4)];
        voxBox(x, y - 0.001, z, 0.019 + rr(0, 0.002), 0.0028, 0.036 + rr(0, 0.007), tone, ry + rr(-0.025, 0.025));
        // 石板缝与两道车辙
        if (k % 3 === 1) dBox(x, y + 0.0008, z, 0.0016, 0.0010, 0.039, 0x5f5743, 0, ry);
        [-1, 1].forEach(s => {
          const rx = x + px * s * 0.013, rz = z + pz * s * 0.013;
          dBox(rx, y + 0.0013, rz, 0.017, 0.0007, 0.0024, 0x6b624c, 0, ry);
        });
        // 路肩碎石与杂草
        if (RND() > 0.45) {
          const s = RND() > 0.5 ? 1 : -1, gx = x + px * s * 0.023, gz = z + pz * s * 0.023;
          const gy2 = gridH(gx, gz);
          if (gy2 > WATER_Y + 0.003) {
            dBlob(gx, gy2 + 0.0012, gz, 0.0026, 0.0016, 0.0022, 0x8e8a7e);
            for (let q = 0; q < 3; q++) dBx(gx + rr(-0.004, 0.004), gy2, gz + rr(-0.004, 0.004),
              0.0007, rr(0.003, 0.006), 0.0007, q % 2 ? 0x77854c : 0x8b9658, rr(-0.2, 0.2), 0, rr(-0.2, 0.2));
          }
        }
      }
    }
  });
})();

/* —— 地表散件：草丛 / 碎石 / 落叶 / 野花 / 岸线卵石（纯装饰，不进碰撞） —— */
(function groundDetail() {
  const grassCols = [0x6d7c49, 0x77864f, 0x5f7042, 0x8a9555, 0x66774a];
  const leafCols = [0xa88345, 0x946e3b, 0x8a7a45, 0xb08f4a];
  const stoneCols = [0x8b8980, 0x77766f, 0x9a968c, 0x6f7369];
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      const x = SITE.x0 + (i + 0.5) * CELL, z = SITE.z0 + (j + 0.5) * CELL;
      const y = gridH(x, z), zone = zoneOf(x, z, y);
      if (zone === 3 || zone === 4 || y < WATER_Y + 0.003) continue;
      const r = RND();
      if (zone === 7) {                                   // 山地：碎石为主，草稀疏
        if (r > 0.42) {
          const k = 1 + Math.floor(RND() * 2);
          for (let q = 0; q < k; q++) {
            const sx = x + rr(-0.009, 0.009), sz = z + rr(-0.009, 0.009), sy = gridH(sx, sz);
            dBlob(sx, sy + 0.0014, sz, rr(0.003, 0.007), rr(0.0018, 0.004), rr(0.003, 0.006),
              stoneCols[Math.floor(RND() * stoneCols.length)], rr(-0.2, 0.2), rr(0, 6.28), rr(-0.2, 0.2));
          }
        }
        if (r < 0.20) for (let q = 0; q < 5; q++) {
          const sx = x + rr(-0.005, 0.005), sz = z + rr(-0.005, 0.005), sy = gridH(sx, sz);
          dBx(sx, sy - 0.0003, sz, 0.0007, rr(0.0020, 0.0042), 0.0007,
            grassCols[Math.floor(RND() * grassCols.length)], rr(-0.45, 0.45), RND() * 6.28, rr(-0.45, 0.45));
        }
        continue;
      }
      if (r < 0.31 && zone !== 1) {                       // 草丛：同一根部长出 5~8 根短草
        const cx0 = x + rr(-0.006, 0.006), cz0 = z + rr(-0.006, 0.006), cy0 = gridH(cx0, cz0);
        const k = 5 + Math.floor(RND() * 4);
        for (let q = 0; q < k; q++) {
          const sx = cx0 + rr(-0.0035, 0.0035), sz = cz0 + rr(-0.0035, 0.0035), sy = gridH(sx, sz);
          const h = rr(0.0022, 0.0050);
          dBx(sx, sy - 0.0004, sz, 0.0007, h, 0.0007, grassCols[Math.floor(RND() * grassCols.length)],
            rr(-0.52, 0.52), RND() * 6.28, rr(-0.52, 0.52));
          if (RND() > 0.88) dBx(sx, sy + h * 0.70, sz, 0.0010, 0.0014, 0.0010, 0xc0ad70); // 草穗
        }
      } else if (r < 0.43) {                              // 碎石
        for (let q = 0; q < 2; q++) {
          const sx = x + rr(-0.008, 0.008), sz = z + rr(-0.008, 0.008), sy = gridH(sx, sz);
          dBlob(sx, sy + 0.0012, sz, rr(0.0016, 0.0038), rr(0.0010, 0.0022), rr(0.0016, 0.0034),
            stoneCols[Math.floor(RND() * stoneCols.length)], rr(-0.2, 0.2), RND() * 6.28, rr(-0.2, 0.2));
        }
      } else if (r < 0.50 && zone !== 1) {                // 落叶 / 花瓣
        const sx = x + rr(-0.009, 0.009), sz = z + rr(-0.009, 0.009), sy = gridH(sx, sz);
        dBox(sx, sy + 0.0007, sz, rr(0.0020, 0.0034), 0.0006, rr(0.0010, 0.0018),
          leafCols[Math.floor(RND() * leafCols.length)], 0, RND() * 6.28, 0);
      } else if (r < 0.53 && zone !== 1) {                // 野花
        const sx = x + rr(-0.007, 0.007), sz = z + rr(-0.007, 0.007), sy = gridH(sx, sz);
        dBx(sx, sy, sz, 0.0007, 0.004, 0.0007, 0x6f8045);
        dBlob(sx, sy + 0.0046, sz, 0.0022, 0.0018, 0.0022,
          [0xd8cf95, 0xd9a8a0, 0xb9c4d8][Math.floor(RND() * 3)]);
      }
    }
  }
  // 岸线卵石：沿江两岸与溪岸铺一圈，让水陆交界不再是光秃秃一条线
  for (let x = SITE.x0 + 0.02; x < SITE.x1 - 0.02; x += 0.010) {
    [[1, 0.0], [-1, SITE.z1 - 0.02]].forEach(([s, z0]) => {
      const zb = shoreZ(x, z0, s);
      const z = zb + s * rr(0.001, 0.010);
      if (z < SITE.z0 + 0.01 || z > SITE.z1 - 0.01) return;
      const y = gridH(x, z);
      if (y < WATER_Y - 0.002 || y > GY + 0.060) return;
      const k = 1 + Math.floor(RND() * 3);
      for (let q = 0; q < k; q++) {
        const sx = x + rr(-0.006, 0.006), sz = z + rr(-0.004, 0.004), sy = gridH(sx, sz);
        dBlob(sx, sy + 0.0010, sz, rr(0.0018, 0.0044), rr(0.0012, 0.0026), rr(0.0018, 0.0040),
          stoneCols[Math.floor(RND() * stoneCols.length)], 0, RND() * 6.28, 0);
      }
    });
  }
})();

/* —— 微观地表层：有机斑块、宽叶草、细碎落叶、路石磨损 ——
   独立确定性随机，不消耗全局 RND，避免改动既有树木/道具布点。 */
(function microGround() {
  let ms = 1;
  const mr = () => { ms = (Math.imul(ms, 1664525) + 1013904223) >>> 0; return ms / 4294967296; };
  const mrr = (a, b) => a + (b - a) * mr();
  const pick = arr => arr[Math.floor(mr() * arr.length) % arr.length];
  const moss = [0x586947, 0x637352, 0x6d7c58, 0x4f6142];
  const soil = [0x776a51, 0x837357, 0x6d6049, 0x8b7c5d];
  const leaf = [0x9b7d43, 0x8a6f3d, 0xa8904e, 0x7d7143, 0xb29455];
  const grit = [0x8d8a80, 0x79776f, 0x9e9a90, 0x6f7369];
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      ms = ((Math.imul(i + 1, 73856093) ^ Math.imul(j + 1, 19349663)) >>> 0) || 1;
      const bx = SITE.x0 + (i + 0.5) * CELL, bz = SITE.z0 + (j + 0.5) * CELL;
      for (let s = 0; s < 2; s++) {
        const x = bx + mrr(-0.009, 0.009), z = bz + mrr(-0.009, 0.009);
        const y = gridH(x, z), zone = zoneOf(x, z, y);
        if (zone === 3 || zone === 4 || y < WATER_Y + 0.004) continue;
        const r = mr();
        if (zone === 7) {                                    // 山地：地衣斑 + 碎石屑
          if (r < 0.30) {
            for (let q = 0; q < 3; q++) {
              const ax = x + mrr(-0.006, 0.006), az = z + mrr(-0.006, 0.006);
              dBlob(ax, gridH(ax, az) + 0.0006, az, mrr(0.0020, 0.0048), 0.0008, mrr(0.0020, 0.0044),
                pick(mr() > 0.45 ? moss : grit), 0, mr() * 6.28, 0);
            }
          }
          continue;
        }
        if (zone === 1) continue;                            // 路面交给下面的路石磨损
        if (r < 0.22) {                                      // 扁平苔/土斑：打散纯色地面
          const px = x + mrr(-0.004, 0.004), pz = z + mrr(-0.004, 0.004);
          const col = pick(mr() > 0.52 ? moss : soil);
          for (let q = 0; q < 3; q++) {
            const ax = px + mrr(-0.005, 0.005), az = pz + mrr(-0.005, 0.005);
            dBlob(ax, gridH(ax, az) + 0.0006, az, mrr(0.0024, 0.0056), 0.0008, mrr(0.0022, 0.0050),
              col, 0, mr() * 6.28, 0);
          }
        } else if (r < 0.42) {                               // 宽叶草：细杆 + 扁平披针叶
          const cx0 = x + mrr(-0.004, 0.004), cz0 = z + mrr(-0.004, 0.004);
          const k = 3 + Math.floor(mr() * 3);
          for (let q = 0; q < k; q++) {
            const ax = cx0 + mrr(-0.003, 0.003), az = cz0 + mrr(-0.003, 0.003);
            const ay = gridH(ax, az), h = mrr(0.0032, 0.0072), a = mr() * 6.28;
            dBx(ax, ay - 0.0004, az, 0.0006, h, 0.0006, pick(moss), 0, a, mrr(-0.4, 0.4));
            dBlob(ax + Math.cos(a) * 0.0018, ay + h * 0.62, az + Math.sin(a) * 0.0018,
              0.0026, 0.0007, 0.0011, pick(moss), 0, a, mrr(-0.25, 0.25));
          }
        } else if (r < 0.58) {                               // 细碎石屑
          for (let q = 0; q < 3; q++) {
            const ax = x + mrr(-0.007, 0.007), az = z + mrr(-0.007, 0.007);
            dBlob(ax, gridH(ax, az) + 0.0009, az, mrr(0.0012, 0.0028), mrr(0.0007, 0.0016),
              mrr(0.0012, 0.0026), pick(grit), mrr(-0.2, 0.2), mr() * 6.28, mrr(-0.2, 0.2));
          }
        } else if (r < 0.66) {                               // 落叶堆：几片错落叠放
          for (let q = 0; q < 3; q++) {
            const ax = x + mrr(-0.006, 0.006), az = z + mrr(-0.006, 0.006);
            dBox(ax, gridH(ax, az) + 0.0007 + q * 0.0002, az, mrr(0.0022, 0.0036), 0.0006,
              mrr(0.0011, 0.0019), pick(leaf), 0, mr() * 6.28, 0);
          }
        } else if (r < 0.73) {                               // 落枝
          const a = mr() * 6.28, ax = x + mrr(-0.004, 0.004), az = z + mrr(-0.004, 0.004);
          dBox(ax, gridH(ax, az) + 0.0008, az, mrr(0.005, 0.010), 0.0008, 0.0009,
            pick([0x574633, 0x66513a, 0x4b3c2c]), 0, a, 0);
        } else if (r < 0.78) {                               // 小花簇
          const ax = x + mrr(-0.004, 0.004), az = z + mrr(-0.004, 0.004), ay = gridH(ax, az);
          for (let q = 0; q < 3; q++) {
            dBx(ax + mrr(-0.002, 0.002), ay, az + mrr(-0.002, 0.002), 0.0005, mrr(0.0025, 0.0042),
              0.0005, 0x6e8048, 0, 0, 0);
          }
          dBlob(ax, ay + 0.0048, az, 0.0020, 0.0016, 0.0020,
            pick([0xd8cf95, 0xd9a8a0, 0xb9c4d8, 0xe2d3a2]));
        }
      }
    }
  }
  // 官道：不规则小石与磨损斑，压在原有石板之上，不新增碰撞
  ROADS.forEach(rd => {
    for (let i = 0; i < rd.length - 1; i++) {
      const [ax, az] = rd[i], [bx, bz] = rd[i + 1];
      const L = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.round(L / 0.012));
      const th = Math.atan2(bz - az, bx - ax), px = -Math.sin(th), pz = Math.cos(th);
      for (let k = 0; k < n; k++) {
        ms = ((Math.imul(i + 17, 2246822519) ^ Math.imul(k + 3, 3266489917)) >>> 0) || 1;
        const t = (k + 0.5) / n, cx = lerp(ax, bx, t), cz = lerp(az, bz, t);
        // 不规则碎石板：压在大石板之上，打散瓷砖般整齐的观感
        const nc = 2 + Math.floor(mr() * 2);
        for (let q = 0; q < nc; q++) {
          const off = (mr() - 0.5) * 0.030, along = mrr(-0.010, 0.010);
          const sx = cx + px * off + Math.cos(th) * along;
          const sz = cz + pz * off + Math.sin(th) * along;
          dBox(sx, gridH(sx, sz) + 0.0024, sz, mrr(0.006, 0.012), 0.0009, mrr(0.008, 0.016),
            pick([0xb5a483, 0xa99879, 0x9e8e71, 0xc0ae8c, 0x8f836b]), 0, th + mrr(-0.18, 0.18), 0);
        }
        if (mr() > 0.55) {
          const sx = cx + px * mrr(-0.018, 0.018), sz = cz + pz * mrr(-0.018, 0.018);
          dBox(sx, gridH(sx, sz) + 0.0031, sz, mrr(0.003, 0.006), 0.0005, mrr(0.004, 0.009),
            pick([0x84765c, 0x766a53, 0x93836a]), 0, mr() * 6.28, 0);
        }
      }
    }
  });
})();

/* —— 杂树、垂柳、秋色点缀 —— */
(function trees() {
  const trunk = 0x5a4630;
  const TREES = [];
  const shade = (c, dl) => new THREE.Color(c).offsetHSL(0, 0, dl).getHex();
  const broad = (x, z, s, col, col2) => {
    const y = gridH(x, z) - 0.002;
    const G = swayGroup(x, y, z, 0.55);
    TREES.push(G);
    const wood = [], leaf = [];
    const lean = rr(-0.003, 0.003) * s, leanZ = rr(-0.003, 0.003) * s;
    // 树干：三段渐细，微斜
    for (let i = 0; i < 3; i++) {
      const t = i / 3, tw = (0.008 - i * 0.0016) * s;
      itemCyl(wood, x, y, z, x + lean * t, y + 0.010 * s * i, z + leanZ * t,
        tw, 0.011 * s, tw, i === 2 ? 0x634c32 : trunk, 0, 0, rr(-0.04, 0.04));
    }
    const topX = x + lean, topZ = z + leanZ, crownY = y + 0.030 * s;
    // 主枝：三根斜出的叉枝
    for (let k = 0; k < 3; k++) {
      const a = k / 3 * Math.PI * 2 + rr(-0.3, 0.3), len = (0.012 + rr(0, 0.005)) * s;
      const mx = topX + Math.cos(a) * len * 0.5, mz = topZ + Math.sin(a) * len * 0.5;
      itemCyl(wood, x, y, z, mx, crownY - 0.002 * s, mz, 0.0032 * s, len, 0.0032 * s,
        0x604a31, 0, a, -0.42);
    }
    // 树冠：四层、每层 7~9 团互相叠压的近球叶簇，不再是六边形薄片
    itemBlob(leaf, x, y, z, topX, crownY + 0.012 * s, topZ,
      0.021 * s, 0.016 * s, 0.020 * s, shade(col, 0.012));
    for (let L = 0; L < 4; L++) {
      const n = 8 - L, r = (0.017 - L * 0.0035) * s, yy = crownY + (0.001 + L * 0.006) * s;
      for (let k = 0; k < n; k++) {
        const a = k / n * Math.PI * 2 + L * 0.7 + rr(-0.10, 0.10);
        const bx = topX + Math.cos(a) * r, bz = topZ + Math.sin(a) * r;
        const w = (0.0125 - L * 0.0012 + rr(-0.0015, 0.0015)) * s;
        itemBlob(leaf, x, y, z, bx, yy + rr(-0.002, 0.002), bz, w, w * 0.84, w * 0.94,
          shade(k % 2 ? col : col2, rr(-0.028, 0.028)));
      }
    }
    // 外缘叶片碎点，打散球团轮廓
    for (let k = 0; k < 20; k++) {
      const a = rr(0, Math.PI * 2), r = rr(0.013, 0.022) * s;
      itemBox(leaf, x, y, z, topX + Math.cos(a) * r, crownY + rr(0.000, 0.020) * s, topZ + Math.sin(a) * r,
        0.0030 * s, 0.0012 * s, 0.0022 * s, shade(k % 2 ? col : col2, rr(-0.035, 0.035)),
        rr(-0.5, 0.5), a, rr(-0.5, 0.5));
    }
    instancedIn(G, CYL_GEO, wood, true);
    instancedIn(G, FOL_GEO, leaf, true);
  };
  broad(-0.640, 0.330, 1.2, 0x6e7c4c, 0x7d8a58);
  broad(0.020, 0.392, 1.0, 0x7d7a3e, 0x8f8a4a);
  broad(-0.240, 0.330, 0.9, 0x6a7848, 0x788454);
  broad(0.470, 0.470, 1.1, 0x8a6b34, 0x9c7c40);
  broad(0.720, 0.180, 0.9, 0x6e7c4c, 0x7d8a58);
  broad(0.150, -0.170, 0.85, 0x6a7848, 0x788454);
  broad(-0.020, -0.330, 0.8, 0x7a6a3a, 0x8a7a44);
  broad(0.760, -0.120, 1.0, 0x6a7848, 0x788454);
  broad(-0.760, 0.230, 0.95, 0x75683a, 0x857744);

  // 垂柳（河边）
  const willow = (x, z, s) => {
    const y = gridH(x, z) - 0.002;
    const G = swayGroup(x, y, z, 1.45);        // 柳条最软
    TREES.push(G);
    const wood = [], leaf = [], trunkArr = [];
    const lean = rr(-0.004, 0.004) * s;
    for (let i = 0; i < 3; i++) {
      itemCyl(trunkArr, x, y, z, x + lean * i / 3, y + 0.012 * s * i, z,
        (0.008 - i * 0.0015) * s, 0.013 * s, (0.008 - i * 0.0015) * s, trunk, 0, 0, rr(-0.05, 0.05));
    }
    const topX = x + lean, crownY = y + 0.036 * s;
    // 伞状树冠：中心 + 一圈扁平叶团
    itemBlob(leaf, x, y, z, topX, crownY, z, 0.018 * s, 0.006 * s, 0.018 * s, 0x6f8a54);
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * Math.PI * 2, r = (0.011 + (i % 2) * 0.004) * s;
      itemBlob(leaf, x, y, z, topX + Math.cos(a) * r, crownY - 0.001 * s, z + Math.sin(a) * r,
        0.012 * s, 0.0045 * s, 0.011 * s, i % 2 ? 0x7f9a5f : 0x6f8a54);
      itemBox(wood, x, y, z, topX + Math.cos(a) * r * 0.6, crownY - 0.003 * s, z + Math.sin(a) * r * 0.6,
        0.0022 * s, 0.007 * s, 0.0022 * s, 0x5f4a30, 0, a, -0.5);
    }
    // 垂条：每根分四节、微微外卷，间生柳叶
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * Math.PI * 2 + rr(-0.12, 0.12);
      const r = (0.010 + rr(0, 0.007)) * s, len = (0.020 + rr(0, 0.010)) * s;
      const seg = 4;
      for (let k = 0; k < seg; k++) {
        const t = (k + 0.5) / seg;
        const rr2 = r + t * t * 0.005 * s;
        const sx = topX + Math.cos(a) * rr2, sz = z + Math.sin(a) * rr2;
        const sy = crownY - len * t;
        itemBox(wood, x, y, z, sx, sy, sz, 0.0011 * s, len / seg * 1.08, 0.0011 * s,
          k % 2 ? 0x8a9a58 : 0x9aa864, 0, a, 0);
        if (k % 2 === 0) {
          itemBox(leaf, x, y, z, sx + Math.cos(a) * 0.002, sy, sz + Math.sin(a) * 0.002,
            0.0032 * s, 0.0010 * s, 0.0016 * s, k % 4 ? 0x9eb46c : 0x8aa468, rr(-0.3, 0.3), a, rr(-0.4, 0.4));
        }
      }
    }
    instancedIn(G, CYL_GEO, trunkArr, true);
    instancedIn(G, UNIT, wood, false);
    instancedIn(G, FOL_GEO, leaf, true);
  };
  willow(-0.180, 0.196, 1.0);
  willow(-0.020, 0.176, 0.9);
  willow(0.330, 0.170, 0.85);   // 挪开水车正面，避免柳条挡住水斗
  willow(-0.470, 0.300, 0.8);
  willow(0.560, 0.400, 0.85);
})();

/* —— 旗幡（点色） —— */
(function banners() {
  const cols = [C.gamboge, C.indigo, C.vermilion, C.gamboge, C.indigo];
  const FLAGS = [];
  const put = (x, z, h, col, ry) => {
    const y = gridH(x, z);
    voxBox(x, y, z, 0.004, h, 0.004, C.woodD);          // 杆固定
    const G = swayGroup(x + 0.006, y + h - 0.008, z, 2.1);
    FLAGS.push(G);
    for (let i = 0; i < 4; i++) {
      vx(G, x + 0.008 + i * 0.009 * (ry ? -1 : 1), y + h - 0.004 - i * 0.0015, z,
        0.009, 0.010, 0.0015, col, ry || 0);
    }
  };
  put(0.238, 0.096, 0.052, cols[0]);
  put(0.300, 0.108, 0.048, cols[1], 0.3);
  put(0.640, 0.036, 0.050, cols[2]);
  put(-0.142, 0.262, 0.046, cols[3], 0.5);
  put(-0.058, 0.268, 0.044, cols[4]);
  put(0.420, 0.226, 0.042, cols[1]);
})();

/* —— 建筑细部：须弥座 / 柱础 / 格窗 / 斗拱 / 吻兽 —— */
function plinthM(cx, cz, y, w, d) {
  voxBox(cx, y, cz, w + 0.016, 0.005, d + 0.016, C.stoneD);           // 下枋
  voxBox(cx, y + 0.005, cz, w + 0.010, 0.004, d + 0.010, C.stone);    // 束腰
  voxBox(cx, y + 0.009, cz, w + 0.013, 0.003, d + 0.013, C.stoneD);   // 上枋
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {        // 角石
    voxBox(cx + sx * (w / 2 + 0.005), y + 0.001, cz + sz * (d / 2 + 0.005), 0.006, 0.011, 0.006, C.stone);
  });
}
function colBase(x, z, y) {
  voxBox(x, y, z, 0.011, 0.005, 0.011, C.stoneD);
  voxBox(x, y + 0.005, z, 0.008, 0.003, 0.008, C.stone);
}
function lattice(cx, cy, cz, w, h, ry) {
  const n = Math.max(3, Math.round(w / 0.007));
  for (let i = 0; i <= n; i++) {                                       // 竖棂
    voxBox(lerp(cx - w / 2, cx + w / 2, i / n), cy, cz, 0.0016, h, 0.0016, C.woodD, ry);
  }
  voxBox(cx, cy + h, cz, w, 0.0026, 0.0032, C.woodD, ry);              // 上枋
  voxBox(cx, cy - 0.0013, cz, w, 0.0026, 0.0032, C.woodD, ry);         // 下枋
  voxBox(cx, cy + h * 0.5, cz, w, 0.0016, 0.0022, C.woodD, ry);        // 腰棂
}
function dougong(x, y, z, ry) {
  voxBox(x, y, z, 0.013, 0.0035, 0.013, C.woodD, ry);                  // 栌斗
  voxBox(x, y + 0.0035, z, 0.022, 0.0026, 0.006, C.wood, ry);          // 华拱
  voxBox(x, y + 0.006, z, 0.007, 0.0026, 0.020, C.wood, ry);           // 横拱
  voxBox(x, y + 0.009, z, 0.015, 0.0030, 0.015, C.woodD, ry);          // 散斗
}
function beast(x, y, z, ry) {
  voxBox(x, y, z, 0.0045, 0.0070, 0.0045, C.tileD, ry);
  voxBox(x, y + 0.007, z - 0.002, 0.0030, 0.0045, 0.0060, C.tileL, ry);
  voxBox(x, y + 0.010, z - 0.004, 0.0020, 0.0030, 0.0030, C.tileL, ry);
}

/* —— 细部补件：给已建成的楼阁加斗拱 / 格窗 / 吻兽 —— */
(function refine() {
  /* 民居：柱础 + 格窗 + 檐下斗拱 */
  const houseRefine = (cx, cz, w, d, floors, baseY) => {
    const hh = 0.031, top = baseY + hh * floors;
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      colBase(cx + sx * (w / 2 - 0.004), cz + sz * (d / 2 - 0.004), baseY - 0.004);
    });
    lattice(cx - w * 0.30, baseY + 0.008, cz + d / 2 + 0.002, 0.014, 0.014);
    lattice(cx + w * 0.30, baseY + 0.008, cz + d / 2 + 0.002, 0.014, 0.014);
    dougong(cx - w * 0.30, top - 0.010, cz + d / 2 + 0.004);
    dougong(cx + w * 0.30, top - 0.010, cz + d / 2 + 0.004);
    beast(cx - w * 0.42, top + 0.020, cz);
    beast(cx + w * 0.42, top + 0.020, cz, Math.PI);
  };
  const CY0 = GY + 0.016;
  houseRefine(0.245, -0.310, 0.070, 0.052, 1, CY0);
  houseRefine(0.245, -0.230, 0.070, 0.048, 2, CY0);
  houseRefine(0.245, -0.120, 0.066, 0.050, 1, CY0);
  houseRefine(0.462, -0.320, 0.062, 0.048, 2, CY0);
  houseRefine(0.560, -0.320, 0.058, 0.046, 1, CY0);
  houseRefine(0.470, -0.120, 0.062, 0.048, 1, CY0);
  houseRefine(0.575, -0.140, 0.058, 0.046, 2, CY0);
  // 铁匠铺
  dougong(0.232, CY0 + 0.014, -0.036);
  dougong(0.268, CY0 + 0.014, -0.036);

  /* 城楼：须弥座 + 斗拱 + 格窗 + 吻兽 */
  const ty = CY0 + 0.052;
  plinthM(0.360, -0.010, ty - 0.012, 0.086, 0.026);
  for (let i = 0; i < 3; i++) dougong(0.336 + i * 0.024, ty + 0.026, -0.010 + 0.013);
  lattice(0.348, ty + 0.010, -0.010 + 0.012, 0.016, 0.014);
  beast(0.322, ty + 0.058, -0.010);
  beast(0.398, ty + 0.058, -0.010, Math.PI);

  /* 客栈：柱础 + 格窗 + 腰檐斗拱 + 吻兽 */
  {
    const cx = 0.145, cz = 0.120, w = 0.178, d = 0.112, by = GY + 0.008;
    const h1 = 0.040, h2 = 0.030;
    for (let i = 0; i <= 4; i++) {
      const x = cx - w / 2 + 0.006 + i * (w - 0.012) / 4;
      colBase(x, cz + d / 2 - 0.005, by - 0.004);
      colBase(x, cz - d / 2 + 0.005, by - 0.004);
    }
    lattice(cx + 0.056, by + 0.014, cz + d / 2 + 0.002, 0.030, 0.016);
    lattice(cx - w / 2 - 0.001, by + 0.012, cz - 0.020, 0.016, 0.014, Math.PI / 2);
    for (let i = 0; i < 4; i++) dougong(cx - 0.060 + i * 0.040, by + h1 - 0.011, cz + d / 2 + 0.014);
    const ry2 = by + h1 + 0.010 + h2;
    for (let i = 0; i < 4; i++) dougong(cx - 0.060 + i * 0.040, ry2 - 0.011, cz + d / 2 + 0.012);
    beast(cx - w * 0.42, ry2 + 0.026, cz);
    beast(cx + w * 0.42, ry2 + 0.026, cz, Math.PI);
  }

  /* 古寺：须弥座 + 柱础 + 斗拱 + 吻兽（大殿与塔） */
  {
    const cx = -0.315, cz = -0.435, by = GY + 0.070;
    plinthM(cx, cz - 0.012, by - 0.010, 0.078, 0.056);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      colBase(cx + sx * 0.036, cz - 0.012 + sz * 0.025, by + 0.002);
    });
    for (let i = 0; i < 3; i++) dougong(cx - 0.024 + i * 0.024, by + 0.026, cz - 0.012 + 0.030);
    beast(cx - 0.042, by + 0.058, cz - 0.012);
    beast(cx + 0.042, by + 0.058, cz - 0.012, Math.PI);
    // 塔：每层檐下斗拱
    let ty2 = by + 0.006;
    for (let i = 0; i < 3; i++) {
      const w = 0.040 - i * 0.008, hh = 0.026 - i * 0.003;
      dougong(cx - 0.056 - w * 0.28, ty2 + hh - 0.011, cz - 0.020 + w * 0.42);
      dougong(cx - 0.056 + w * 0.28, ty2 + hh - 0.011, cz - 0.020 + w * 0.42);
      ty2 += hh + 0.008;
    }
  }

  /* 山寨望楼：斗拱 + 吻兽 */
  {
    const cx = 0.630, cz = -0.440, by = GY + 0.062;
    dougong(cx - 0.016, by + 0.052, cz + 0.022);
    dougong(cx + 0.016, by + 0.052, cz + 0.022);
    beast(cx - 0.020, by + 0.074, cz);
    beast(cx + 0.020, by + 0.074, cz, Math.PI);
  }

  /* 湖心亭：柱础 + 斗拱 + 宝顶 */
  {
    const cx = 0.615, cz = 0.300, y = GY + 0.006;
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      colBase(cx + sx * 0.021, cz + sz * 0.019, y + 0.004);
    });
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2;
      dougong(cx + Math.cos(a) * 0.021, y + 0.028, cz + Math.sin(a) * 0.019, a);
    }
    // 宝顶：莲座 + 宝珠
    voxBox(cx, y + 0.065, cz, 0.010, 0.004, 0.010, C.gamboge);
    voxBox(cx, y + 0.069, cz, 0.005, 0.006, 0.005, C.brass);
  }
})();

buildPools();

/* ============================================================
   8. 光晕与灯
   ============================================================ */
const glowTex = DOT;
const HALOS = [];
function halo(x, y, z, size, color, op) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: color || 0xffc078, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0
  }));
  sp.position.set(x, y, z);
  sp.scale.set(size, size, 1);
  sp.frustumCulled = false;
  sp.userData.baseOp = op === undefined ? 0.85 : op;
  scene.add(sp);
  HALOS.push(sp);
  return sp;
}
halo(0.360, GY + 0.078, 0.005, 0.10, 0xffb874);       // 城门
halo(0.145, GY + 0.055, 0.185, 0.13, 0xffb874);       // 客栈
halo(0.145, GY + 0.058, 0.190, 0.07, 0xffd6a0);
halo(0.250, GY + 0.045, -0.060, 0.08, 0xff8a44);      // 铁匠炉
halo(0.615, GY + 0.070, 0.300, 0.07, 0xffc98a);       // 湖心亭
halo(0.630, GY + 0.108, -0.440, 0.07, 0xff9a4a);      // 山寨火把
halo(-0.315, GY + 0.130, -0.380, 0.06, 0xffc98a);     // 古寺
halo(-0.075, DESK_Y + 0.10, 0.658, 0.06, 0xffcca0);   // 香炉（案上）

/* ============================================================
   9. 动态：船 / 水车 / 风车 / 锻锤 / 索道
   ============================================================ */
const WATER_Y0 = WATER_Y;
function makeBoat(len, wid, canopyCol) {
  const g = new THREE.Group();
  const woodM = m(0x6b4c33, 0.86), woodD = m(0x4a3423, 0.9);
  const canopyM = m(canopyCol || 0x30333a, 0.92);
  // 船体：分段收窄
  const segs = 7;
  for (let i = 0; i < segs; i++) {
    const t = i / (segs - 1);
    const taper = Math.sin(Math.PI * (0.12 + 0.76 * t));
    const w = wid * (0.42 + 0.58 * taper);
    const y = -0.002 + 0.001 * Math.sin(t * Math.PI);
    bx(g, (t - 0.5) * len, y, 0, len / segs * 1.02, 0.010, w, woodM);
    bx(g, (t - 0.5) * len, y + 0.007, wid * 0.72 * taper, len / segs * 1.02, 0.006, wid * taper * 1.05, woodD);
  }
  // 船舷
  for (let s = -1; s <= 1; s += 2) {
    bx(g, 0, 0.014, s * wid * 0.42, len * 0.86, 0.006, 0.004, woodD);
  }
  // 船板缝（横向钉线）+ 舷侧护木
  for (let i = 1; i < segs; i++) {
    const x = (i / segs - 0.5) * len;
    bx(g, x, 0.006, 0, 0.0012, 0.001, wid * 0.9, woodD);
  }
  [-1, 1].forEach(s => {
    bx(g, 0, 0.012, s * wid * 0.44, len * 0.9, 0.002, 0.003, m(0x8a6845, 0.88));
  });
  // 乌篷：竹篾分格 + 拱肋
  bx(g, -len * 0.06, 0.020, 0, len * 0.42, 0.014, wid * 0.78, canopyM);
  bx(g, -len * 0.06, 0.030, 0, len * 0.34, 0.010, wid * 0.62, canopyM);
  bx(g, -len * 0.06, 0.037, 0, len * 0.22, 0.006, wid * 0.44, canopyM);
  const matM = m(0x4a4538, 0.94);
  for (let i = 0; i < 7; i++) {
    const x = -len * 0.06 - len * 0.20 + i * len * 0.067;
    bx(g, x, 0.026, 0, 0.0016, 0.014, wid * 0.72, matM);
  }
  // 缆绳与竹篙
  bx(g, len * 0.44, 0.012, 0, 0.010, 0.003, 0.003, m(0x6b6258, 0.95));
  const pole = new THREE.Group();
  pole.position.set(len * 0.30, 0.020, -wid * 0.34);
  pole.rotation.z = -0.35;
  bx(pole, 0, 0.012, 0, 0.0028, 0.085, 0.0028, m(0x8a9a5c, 0.9));
  g.add(pole);
  // 橹
  const oar = new THREE.Group();
  oar.position.set(len * 0.40, 0.016, wid * 0.30);
  const oarM = m(0x7a5c3c, 0.8);
  bx(oar, 0, 0, 0, 0.006, 0.005, 0.075, oarM);
  bx(oar, 0, -0.006, 0, 0.003, 0.008, 0.070, 0x2f3338);
  g.add(oar);
  g.userData.oar = oar;
  return g;
}

/* 船 A：渡口 ↔ 湖心岛 */
const boatPathA = [
  [-0.290, 0.245], [-0.190, 0.252], [-0.060, 0.262], [0.080, 0.284],
  [0.230, 0.290], [0.400, 0.294], [0.498, 0.294]
];
const boatA = makeBoat(0.082, 0.030, 0x2e3238);
boatA.position.set(-0.290, WATER_Y, 0.245);
scene.add(boatA);
let boatAU = 0;
const boatPathB = [[0.150, 0.320], [0.240, 0.329], [0.330, 0.335], [0.400, 0.337]];
const boatB = makeBoat(0.064, 0.026, 0x3a3f45);
boatB.position.set(0.150, WATER_Y, 0.320);
boatB.rotation.y = 1.2;
scene.add(boatB);
let boatBU = 0.35;

/* 水车：双轮缘 / 辐条斜撑 / 铁箍 / 带侧壁水斗 / 轴承木架 / 引水槽 */
const wheelGroup = new THREE.Group();
const wheelStatic = new THREE.Group();
(function waterwheel() {
  const cx = 0.200, cz = 0.226, cy = GY - 0.002;
  wheelGroup.position.set(cx, cy, cz);
  const MW = {
    wood: m(C.woodL, 0.88), mid: m(C.wood, 0.9), dark: m(C.woodD, 0.92),
    post: m(C.post, 0.9), iron: m(0x4b4a46, 0.62), brass: m(0x8a7448, 0.6),
    stone: m(0x8a8880, 0.96), moss: m(0x5f7048, 0.95)
  };
  const R = 0.038, HW = 0.013, rimN = 28, spokeN = 8, bucketN = 12;
  // 双轮缘：每段按切线摆放，外侧加铁箍与铆钉
  [-1, 1].forEach(sx => {
    for (let i = 0; i < rimN; i++) {
      const a = i / rimN * Math.PI * 2;
      const segLen = 2 * Math.PI * R / rimN * 1.10;
      const seg = bx(wheelGroup, sx * HW, Math.cos(a) * R, Math.sin(a) * R,
        0.005, 0.0075, segLen, i % 4 === 0 ? MW.mid : MW.wood);
      seg.rotation.x = a;
      if (i % 4 === 0) {
        const strap = bx(wheelGroup, sx * HW, Math.cos(a) * (R + 0.0032), Math.sin(a) * (R + 0.0032),
          0.0058, 0.0022, segLen * 0.42, MW.iron);
        strap.rotation.x = a;
        const rivet = bx(wheelGroup, sx * (HW + 0.0032), Math.cos(a) * (R + 0.001), Math.sin(a) * (R + 0.001),
          0.0016, 0.0016, 0.0016, MW.brass);
        rivet.rotation.x = a;
      }
      if (i % 7 === 3) {
        // 轮缘上的青苔斑，打破整圈同色
        const moss = bx(wheelGroup, sx * (HW + 0.0026), Math.cos(a) * R, Math.sin(a) * R,
          0.0012, 0.003, segLen * 0.55, MW.moss);
        moss.rotation.x = a;
      }
    }
    // 辐条与斜撑
    for (let k = 0; k < spokeN; k++) {
      const a = k / spokeN * Math.PI * 2;
      const sp = bx(wheelGroup, sx * (HW - 0.001), Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5,
        0.0034, R * 0.96, 0.0034, MW.dark);
      sp.rotation.x = a;
      const a2 = a + Math.PI / spokeN;
      const brace = bx(wheelGroup, sx * (HW - 0.002), Math.cos(a2) * R * 0.62, Math.sin(a2) * R * 0.62,
        0.0024, R * 0.70, 0.0024, MW.mid);
      brace.rotation.x = a2;
    }
  });
  // 两轮之间的横撑
  for (let k = 0; k < spokeN; k++) {
    const a = k / spokeN * Math.PI * 2 + Math.PI / spokeN;
    const cross = bx(wheelGroup, 0, Math.cos(a) * R * 0.90, Math.sin(a) * R * 0.90,
      HW * 2 + 0.004, 0.0028, 0.0028, MW.dark);
    cross.rotation.x = a;
  }
  // 轮毂：木芯 + 两端铁箍 + 通轴
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, HW * 2 + 0.010, 12), MW.dark);
  hub.rotation.z = Math.PI / 2; hub.castShadow = true; wheelGroup.add(hub);
  [-1, 1].forEach(s => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.009, 0.0014, 6, 14), MW.iron);
    ring.rotation.y = Math.PI / 2; ring.position.x = s * (HW + 0.004); wheelGroup.add(ring);
  });
  bx(wheelGroup, 0, 0, 0, 0.086, 0.005, 0.005, MW.iron);
  // 水斗：底板 + 两侧板 + 前后挡板 + 铁钉，开口朝转来的方向
  for (let i = 0; i < bucketN; i++) {
    const a = i / bucketN * Math.PI * 2;
    const b = new THREE.Group();
    b.position.set(0, Math.cos(a) * R * 0.90, Math.sin(a) * R * 0.90);
    b.rotation.x = a;
    wheelGroup.add(b);
    bx(b, 0, 0, 0, HW * 2 + 0.004, 0.0022, 0.012, MW.mid);
    bx(b, 0, 0.005, -0.0055, HW * 2 + 0.004, 0.010, 0.002, MW.dark);
    bx(b, 0, 0.003, 0.0055, HW * 2 + 0.004, 0.006, 0.0018, MW.wood);
    [-1, 1].forEach(s => {
      bx(b, s * (HW + 0.001), 0.004, 0, 0.002, 0.009, 0.012, MW.dark);
      bx(b, s * (HW + 0.0022), 0.007, -0.004, 0.0012, 0.0012, 0.0012, MW.brass);
    });
  }
  scene.add(wheelGroup);

  // —— 静态部分：石基、A 字木架、轴承、引水槽、岸边小平台 ——
  wheelStatic.position.set(cx, cy, cz);
  const S = wheelStatic;
  [-1, 1].forEach(s => {
    const sx = s * 0.032;
    bx(S, sx, -0.006, 0, 0.016, 0.010, 0.022, MW.stone);          // 石础
    bx(S, sx, 0.003, 0, 0.013, 0.004, 0.018, m(0x76746d, 0.95));
    bx(S, sx, 0.014, 0, 0.009, 0.040, 0.009, MW.post);            // 立柱
    // 斜撑：从柱脚向轮心方向
    const brace = bx(S, sx - s * 0.004, 0.006, 0, 0.003, 0.028, 0.003, MW.dark);
    brace.rotation.z = s * 0.38;
    bx(S, sx - s * 0.002, 0.000, 0, 0.013, 0.010, 0.014, MW.dark); // 轴承座
    const cap = bx(S, sx, 0.005, 0, 0.012, 0.003, 0.012, MW.iron);
    cap.rotation.z = s * 0.04;
    // 柱头小帽，防雨
    bx(S, sx, 0.035, 0, 0.013, 0.0025, 0.013, MW.mid);
  });
  // 两架之间的横梁
  bx(S, 0, 0.024, -0.004, 0.074, 0.004, 0.005, MW.dark);
  bx(S, 0, 0.012, -0.004, 0.074, 0.003, 0.004, MW.mid);
  // 引水木槽：从岸上斜伸到轮顶，底板 + 两侧板 + 支腿 + 水位线
  const chuteY = 0.040, chuteZ = -0.038;
  for (let k = 0; k < 6; k++) {
    const z = chuteZ + k * 0.009;
    const y = chuteY - k * 0.0025;
    bx(S, 0, y, z, 0.020, 0.0022, 0.0105, MW.wood);
    [-1, 1].forEach(s => bx(S, s * 0.0105, y + 0.004, z, 0.002, 0.008, 0.0105, MW.dark));
    if (k % 2 === 0) {
      [-1, 1].forEach(s => {
        const leg = bx(S, s * 0.010, y - 0.014, z, 0.003, 0.028, 0.003, MW.post);
        leg.rotation.x = -0.16;
      });
    }
  }
  // 槽内一线流水（薄蓝片，随波由水面材质反射）
  const flow = new THREE.Mesh(new THREE.PlaneGeometry(0.017, 0.055),
    new THREE.MeshStandardMaterial({ color: 0x8fb0b6, roughness: 0.22, metalness: 0.12, transparent: true, opacity: 0.72 }));
  flow.rotation.x = -Math.PI / 2 + 0.16;
  flow.position.set(0, chuteY + 0.001, chuteZ + 0.024);
  S.add(flow);
  // 岸边平台：几块铺板 + 矮栏
  for (let k = 0; k < 4; k++) bx(S, 0, 0.030, -0.058 - k * 0.009, 0.034, 0.0025, 0.0085, k % 2 ? MW.wood : MW.mid);
  [-1, 1].forEach(s => {
    bx(S, s * 0.017, 0.037, -0.066, 0.003, 0.014, 0.003, MW.post);
    bx(S, s * 0.017, 0.043, -0.076, 0.003, 0.010, 0.022, MW.dark);
  });
  scene.add(S);
})();

/* 风车（磨坊） */
const millRotor = new THREE.Group();
(function windmill() {
  const cx = -0.700, cz = 0.492, base = gridH(cx, cz);
  // 磨坊塔：逐皮收分的八角夯土墙 + 门洞 + 窗 + 茅草攒尖顶（原为一个大方盒）
  const courses = 8, ch = 0.006;
  for (let c = 0; c < courses; c++) {
    const r = lerp(0.020, 0.0145, c / (courses - 1));
    const chord = 2 * r * Math.sin(Math.PI / 8) * 1.10;
    for (let k = 0; k < 8; k++) {
      const a = (k + 0.5) / 8 * Math.PI * 2;
      voxBox(cx + Math.cos(a) * r * 0.93, base + c * ch, cz + Math.sin(a) * r * 0.93,
        chord, ch, r * 0.40, (c + k) % 5 === 0 ? C.rammedD : C.rammed, -a - Math.PI / 2);
    }
    if (c % 3 === 1) {
      for (let k = 0; k < 8; k++) {
        const a = (k + 0.5) / 8 * Math.PI * 2;
        voxBox(cx + Math.cos(a) * r * 0.97, base + c * ch, cz + Math.sin(a) * r * 0.97,
          chord, 0.0015, r * 0.42, 0x8b7355, -a - Math.PI / 2);
      }
    }
  }
  voxBox(cx, base, cz + 0.018, 0.010, 0.016, 0.004, C.woodD);
  voxBox(cx - 0.0055, base, cz + 0.020, 0.0018, 0.018, 0.003, C.post);
  voxBox(cx + 0.0055, base, cz + 0.020, 0.0018, 0.018, 0.003, C.post);
  voxBox(cx + 0.016, base + 0.028, cz, 0.003, 0.008, 0.010, C.ink);
  glowBox(cx + 0.018, base + 0.029, cz, 0.0012, 0.006, 0.008, 0xffc47a);
  shingleRoof(cx, base + courses * ch, cz, 0.042, 0.042, 4, C.thatchD, C.thatch);
  millRotor.position.set(cx, base + 0.054, cz + 0.020);
  const hub = new THREE.Mesh(UNIT, m(C.woodD, 0.9));
  hub.scale.set(0.010, 0.010, 0.010); millRotor.add(hub);
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = i * Math.PI / 2 + 0.4;
    // 木框：中轴 + 上下横档 + 帆布分格（不再一整块白板）
    const spar = new THREE.Mesh(UNIT, m(C.woodD, 0.9));
    spar.position.set(0, 0.035, -0.002);
    spar.scale.set(0.0035, 0.074, 0.004);
    arm.add(spar);
    for (let j = 0; j < 7; j++) {
      const yy = 0.010 + j * 0.009;
      const cross = new THREE.Mesh(UNIT, m(C.wood, 0.9));
      cross.position.set(0, yy, -0.001);
      cross.scale.set(0.021 - j * 0.0005, 0.0018, 0.003);
      arm.add(cross);
      if (j < 6) {
        const sail = new THREE.Mesh(UNIT, m(j % 2 ? 0xd8cfb4 : 0xc9bfa2, 0.95));
        sail.position.set(0, yy + 0.0042, 0);
        sail.scale.set(0.019 - j * 0.0005, 0.0072, 0.0018);
        sail.castShadow = true;
        arm.add(sail);
      }
    }
    // 两侧纵梁
    [-1, 1].forEach(s => {
      const rail = new THREE.Mesh(UNIT, m(C.woodD, 0.9));
      rail.position.set(s * 0.010, 0.036, -0.001);
      rail.scale.set(0.002, 0.062, 0.003);
      arm.add(rail);
    });
    // 叶尖配重
    const tip = new THREE.Mesh(UNIT, m(0x8a7448, 0.7, 0.3));
    tip.position.set(0, 0.073, 0); tip.scale.set(0.006, 0.004, 0.006);
    arm.add(tip);
    millRotor.add(arm);
  }
  scene.add(millRotor);
})();

/* 锻锤 */
const hammerPivot = new THREE.Group();
(function forge() {
  hammerPivot.position.set(0.256, FORGE.y + 0.020, -0.052);
  hammerPivot.rotation.z = 0.5;
  const haft = new THREE.Mesh(UNIT, m(C.woodD, 0.85));
  haft.position.set(0, -0.012, 0);
  haft.scale.set(0.004, 0.024, 0.004);
  hammerPivot.add(haft);
  const head = new THREE.Mesh(UNIT, m(0x51555c, 0.5, 0.7));
  head.position.set(0, -0.024, 0);
  head.scale.set(0.012, 0.008, 0.008);
  head.castShadow = true;
  hammerPivot.add(head);
  scene.add(hammerPivot);
})();

/* 索道 */
const cableBasket = new THREE.Group();
(function cableway() {
  const A = new THREE.Vector3(-0.620, GY + 0.190, -0.386);
  const B = new THREE.Vector3(-0.372, GY + 0.140, -0.398);
  const pts = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const p = A.clone().lerp(B, t);
    p.y -= Math.sin(t * Math.PI) * 0.012;
    pts.push(p);
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x2f3338 }));
  scene.add(line);
  // 两端支架
  [A, B].forEach((p, i) => {
    const post = new THREE.Mesh(UNIT, m(C.woodD, 0.9));
    post.position.set(p.x, gridH(p.x, p.z) + (p.y - gridH(p.x, p.z)) / 2, p.z);
    post.scale.set(0.008, p.y - gridH(p.x, p.z), 0.008);
    post.castShadow = true; scene.add(post);
    const arm = new THREE.Mesh(UNIT, m(C.woodD, 0.9));
    arm.position.set(p.x, p.y, p.z);
    arm.scale.set(0.016, 0.004, 0.004);
    scene.add(arm);
  });
  // 吊篮：底板条 + 四壁条板 + 吊环（原为一个实心盒）
  const bm = m(0x8a6a44, 0.9), bd = m(0x6a4c33, 0.9);
  for (let i = 0; i < 4; i++) bx(cableBasket, -0.006 + i * 0.004, -0.006, 0, 0.0036, 0.0016, 0.014, bm);
  [-1, 1].forEach(s => {
    bx(cableBasket, 0, 0, s * 0.0068, 0.016, 0.010, 0.0016, s > 0 ? bm : bd);
    bx(cableBasket, s * 0.0078, 0, 0, 0.0016, 0.010, 0.014, bd);
    bx(cableBasket, 0, 0.005, s * 0.0068, 0.016, 0.0016, 0.0016, bd);
  });
  const rope = new THREE.Mesh(UNIT, m(0x2f3338, 0.9));
  rope.position.y = 0.014; rope.scale.set(0.0016, 0.016, 0.0016);
  cableBasket.add(rope);
  const hook = new THREE.Mesh(new THREE.TorusGeometry(0.003, 0.0008, 5, 10), m(0x4a4e52, 0.5, 0.6));
  hook.position.y = 0.008; hook.rotation.y = Math.PI / 2;
  cableBasket.add(hook);
  cableBasket.userData.A = A; cableBasket.userData.B = B;
  scene.add(cableBasket);
})();

/* 岸边芦苇（随风摇曳） */
(function reeds() {
  let n = 0;
  for (let i = 0; i < 260 && n < 52; i++) {
    const x = rr(SITE.x0 + 0.05, SITE.x1 - 0.05);
    const s = RND() > 0.5 ? 1 : -1;
    const z = riverZ(x) + s * (riverHW(x) + rr(0.004, 0.032));
    if (z < SITE.z0 + 0.03 || z > SITE.z1 - 0.03) continue;
    const y0 = gridH(x, z);
    if (y0 < WATER_Y + 0.004 || y0 > GY + 0.080) continue;
    if (Math.abs(x - 0.200) < 0.055 && Math.abs(z - 0.226) < 0.065) continue; // 让开水车
    const g = swayGroup(x, y0 - 0.001, z, 1.5);
    const h = rr(0.022, 0.042);
    vx(g, x, y0 - 0.001, z, 0.0018, h, 0.0018, 0x6e7a4a);
    vx(g, x, y0 - 0.001, z, 0.0014, h * 0.44, 0.0014, 0x8d9760);
    if (RND() > 0.5) vx(g, x + rr(-0.003, 0.003), y0 - 0.001, z + rr(-0.003, 0.003), 0.0016, h * 0.78, 0.0016, 0x74814e);
    n++;
  }
})();

/* 一次性提交所有纯装饰小件（草、碎石、落叶、苔斑等） */
buildDetails();

/* 水面涟漪（船尾/水车） */
const RINGS = [];
function addRing(x, z, s, maxLife, op) {
  const g = new THREE.RingGeometry(0.85, 1.0, 20);
  const mm = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
    color: 0xdfeae6, transparent: true, opacity: 0.0, side: THREE.DoubleSide,
    depthWrite: false, blending: THREE.AdditiveBlending
  }));
  mm.rotation.x = -Math.PI / 2;
  mm.position.set(x, WATER_Y + waveHeightAt(x, z) + 0.0009, z);
  mm.scale.setScalar(s);
  mm.userData = { life: 0, max: maxLife || 1.6, s0: s, op: op || 0.42 };
  scene.add(mm);
  RINGS.push(mm);
  return mm;
}

/* ============================================================
   10. 人物
   ============================================================ */
const GEO = {
  leg: (() => { const g = new THREE.CylinderGeometry(0.0034, 0.0040, 0.021, 6); g.translate(0, -0.0105, 0); return g; })(),
  arm: (() => { const g = new THREE.CylinderGeometry(0.0027, 0.0032, 0.017, 6); g.translate(0, -0.0085, 0); return g; })(),
  torso: (() => { const g = new THREE.CylinderGeometry(0.0105, 0.0088, 0.021, 8); g.scale(1, 1, 0.62); return g; })(),
  head: new THREE.SphereGeometry(0.0063, 8, 6),
  hat: new THREE.ConeGeometry(0.018, 0.009, 8),
  blade: new THREE.BoxGeometry(0.003, 0.030, 0.004),
  staff: new THREE.BoxGeometry(0.0025, 0.052, 0.0025),
  belt: new THREE.BoxGeometry(0.0198, 0.0024, 0.0118),
  collar: new THREE.BoxGeometry(0.0135, 0.0022, 0.0122),
  shoe: new THREE.BoxGeometry(0.0082, 0.0032, 0.011),
  cuff: new THREE.BoxGeometry(0.0072, 0.0032, 0.0072),
  bucket: new THREE.CylinderGeometry(0.0072, 0.0056, 0.014, 8),
  bucketHoop: new THREE.TorusGeometry(0.0064, 0.0007, 4, 10),
  hem: (() => { const g = new THREE.CylinderGeometry(0.0092, 0.0115, 0.006, 8); g.scale(1, 1, 0.68); return g; })()
};
function makePerson(o) {
  o = o || {};
  const g = new THREE.Group();
  g.name = 'person';                       // 第一人称碰撞时跳过（别被路人挡住）
  const robe = m(o.robe === undefined ? 0x4a5a63 : o.robe, 0.93);
  const robeD = m(o.robeD === undefined ? 0x333e45 : o.robeD, 0.93);
  const skin = m(o.skin === undefined ? 0xd6bfa2 : o.skin, 0.9);

  const legL = new THREE.Mesh(GEO.leg, robeD), legR = new THREE.Mesh(GEO.leg, robeD);
  legL.position.set(0.0048, 0.021, 0); legR.position.set(-0.0048, 0.021, 0);
  legL.castShadow = true; legR.castShadow = true;
  g.add(legL, legR);

  const torso = new THREE.Mesh(GEO.torso, robe);
  torso.position.y = 0.0315; torso.castShadow = true;
  g.add(torso);

  const armL = new THREE.Mesh(GEO.arm, robe), armR = new THREE.Mesh(GEO.arm, robe);
  armL.position.set(0.0125, 0.0405, 0); armR.position.set(-0.0125, 0.0405, 0);
  armL.castShadow = true; armR.castShadow = true;
  g.add(armL, armR);

  // 衣饰：腰带、交领、袖口、布鞋——让人物近看也有分件
  const belt = new THREE.Mesh(GEO.belt, m(0x3c3228, 0.92));
  belt.position.y = 0.0255; g.add(belt);
  const buckle = new THREE.Mesh(UNIT, m(C.brass, 0.4, 0.65));
  buckle.position.set(0, 0.0255, 0.0062); buckle.scale.set(0.003, 0.002, 0.0012); g.add(buckle);
  const collar = new THREE.Mesh(GEO.collar, m(0xe2dccb, 0.94));
  collar.position.y = 0.0417; g.add(collar);
  [legL, legR].forEach(l => {
    const shoe = new THREE.Mesh(GEO.shoe, m(0x2f2b26, 0.95));
    shoe.position.set(l.position.x, 0.0018, 0.0018); g.add(shoe);
  });
  [armL, armR].forEach(a => {
    const cuff = new THREE.Mesh(GEO.cuff, m(robeD, 0.94));
    cuff.position.set(a.position.x, 0.033, 0); g.add(cuff);
  });
  const head = new THREE.Mesh(GEO.head, skin);
  head.position.y = 0.0478; head.castShadow = true;
  g.add(head);
  const hair = new THREE.Mesh(UNIT, m(0x24231f, 0.95));
  hair.position.set(0, 0.0535, -0.001); hair.scale.set(0.0128, 0.0022, 0.0118); g.add(hair);
  // 面部：发际、眉、眼、鼻、须——近看可辨五官
  const faceZ = 0.0056;
  const brow = m(0x2b2620, 0.95), eyeM = m(0x1d1a18, 0.8);
  [-1, 1].forEach(s => {
    const bx = new THREE.Mesh(UNIT, brow);
    bx.position.set(s * 0.0027, 0.0496, faceZ - 0.0005);
    bx.scale.set(0.0026, 0.0007, 0.0008); bx.rotation.z = s * 0.22; g.add(bx);
    const eye = new THREE.Mesh(UNIT, eyeM);
    eye.position.set(s * 0.0026, 0.0485, faceZ); eye.scale.set(0.0014, 0.0008, 0.0006); g.add(eye);
  });
  const nose = new THREE.Mesh(UNIT, skin);
  nose.position.set(0, 0.0474, faceZ + 0.0005); nose.scale.set(0.0013, 0.0018, 0.0012); g.add(nose);
  const mouth = new THREE.Mesh(UNIT, m(0x8a5a52, 0.9));
  mouth.position.set(0, 0.0456, faceZ); mouth.scale.set(0.0020, 0.0006, 0.0006); g.add(mouth);
  // 髻 + 发辫（垂在脑后）
  const bun = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 6, 5), m(0x24231f, 0.95));
  bun.position.set(0, 0.0568, -0.001); g.add(bun);
  for (let k = 0; k < 3; k++) {
    const braid = new THREE.Mesh(UNIT, m(0x24231f, 0.95));
    braid.position.set(0, 0.053 - k * 0.004, -0.006 - k * 0.001);
    braid.scale.set(0.0024 - k * 0.0004, 0.004, 0.0024 - k * 0.0004); g.add(braid);
  }
  // 衣褶：袍身正面三道竖褶 + 下摆
  [-0.006, 0, 0.006].forEach((dx, i) => {
    const fold = new THREE.Mesh(UNIT, m(robeD, 0.95));
    fold.position.set(dx, 0.030 - i * 0.001, 0.0068);
    fold.scale.set(0.0009, 0.009 - i * 0.001, 0.0011); g.add(fold);
  });
  const hem = new THREE.Mesh(GEO.hem, m(robeD, 0.95));
  hem.position.y = 0.0215; g.add(hem);
  // 腰带垂绦
  [-0.005, 0.005].forEach(dx => {
    const tassel = new THREE.Mesh(UNIT, m(0x8a6a48, 0.92));
    tassel.position.set(dx, 0.0215, 0.0065);
    tassel.scale.set(0.0012, 0.007, 0.0012); g.add(tassel);
  });

  if (o.hat === 'dou') {
    const hat = new THREE.Mesh(GEO.hat, m(0xb8a878, 0.9));
    hat.position.y = 0.0562; g.add(hat);
  } else if (o.hat === 'cap') {
    const cap = new THREE.Mesh(UNIT, m(0x2b3036, 0.9));
    cap.position.y = 0.0552; cap.scale.set(0.0135, 0.005, 0.0125);
    g.add(cap);
  }
  if (o.blade) {
    const bl = new THREE.Mesh(GEO.blade, m(0x8a929a, 0.4, 0.7));
    bl.position.set(-0.010, 0.038, -0.008);
    bl.rotation.x = 0.28; bl.rotation.z = 0.24;
    g.add(bl);
    const hilt = new THREE.Mesh(UNIT, m(C.woodD, 0.85));
    hilt.position.set(-0.004, 0.022, -0.014); hilt.scale.set(0.003, 0.010, 0.003);
    g.add(hilt);
  }
  if (o.staff) {
    const st = new THREE.Mesh(GEO.staff, m(0x8a7a52, 0.9));
    st.position.set(0.013, 0.026, 0.004);
    st.rotation.z = 0.06;
    g.add(st);
  }
  if (o.carry) {
    // 扁担：左右横担在双肩（x 轴），木桶挂在左右两端
    const bar = new THREE.Mesh(UNIT, m(C.woodD, 0.9));
    bar.position.set(0, 0.044, 0); bar.scale.set(0.044, 0.003, 0.004);
    g.add(bar);
    [-1, 1].forEach(s => {
      const x = s * 0.021;                 // 扁担两端（左右）
      const rope = new THREE.Mesh(UNIT, m(0x6b6258, 0.9));
      rope.position.set(x, 0.040, 0); rope.scale.set(0.002, 0.011, 0.002);
      g.add(rope);                          // 吊绳
      const b = new THREE.Mesh(GEO.bucket, m(0x9a7a4a, 0.9));
      b.position.set(x, 0.029, 0); g.add(b);                  // 八角木桶
      [-0.004, 0.004].forEach(dy => {
        const hp = new THREE.Mesh(GEO.bucketHoop, m(0x6b6258, 0.7, 0.35));
        hp.position.set(x, 0.029 + dy, 0); hp.rotation.x = Math.PI / 2; g.add(hp);
      });
    });
  }
  g.scale.setScalar(PPL_S);               // 统一到 1.70m 人体尺度（与门洞、街宽相符）
  g.userData = { legL, legR, armL, armR, head, torso };
  return g;
}

const PEOPLE = [];   // 站立
const WALKERS = [];  // 行走
const FIGHTERS = [];

function stand(x, z, ry, opt) {
  const p = makePerson(opt);
  p.position.set(x, gY(x, z), z);
  p.rotation.y = ry;
  p.userData.rot0 = ry;
  scene.add(p);
  PEOPLE.push(p);
  return p;
}
function walk(pts, sp, opt, yf) {
  const cum = [0]; let L = 0;
  for (let i = 1; i < pts.length; i++) { L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(L); }
  const p = makePerson(opt);
  scene.add(p);
  const w = { g: p, pts, cum, L, sp, u: RND(), yf };
  WALKERS.push(w);
  return w;
}
function pathAt(w, u) {
  const d = u * w.L;
  let i = 1;
  while (i < w.cum.length - 1 && w.cum[i] < d) i++;
  const a = w.pts[i - 1], b = w.pts[i];
  const seg = (w.cum[i] - w.cum[i - 1]) || 1e-4;
  const t = (d - w.cum[i - 1]) / seg;
  return { x: lerp(a[0], b[0], t), z: lerp(a[1], b[1], t), dx: b[0] - a[0], dz: b[1] - a[1] };
}

/* 人物布点 */
(function castActors() {
  // 竹林：切磋二人 + 旁观一人
  const f1 = makePerson({ robe: 0x3f5a6b, robeD: 0x2b3d48, blade: true });
  const f2 = makePerson({ robe: 0x7a4a3a, robeD: 0x543228, blade: true });
  f1.position.set(-0.440, gY(-0.440, -0.060), -0.060);
  f2.position.set(-0.400, gY(-0.400, -0.050), -0.050);
  f1.rotation.y = 1.9; f2.rotation.y = -1.2;
  scene.add(f1, f2);
  FIGHTERS.push({ g: f1, ph: 0, base: f1.position.clone(), rot: 1.9 });
  FIGHTERS.push({ g: f2, ph: Math.PI, base: f2.position.clone(), rot: -1.2 });
  stand(-0.478, 0.005, -0.7, { robe: 0x55636e, robeD: 0x3a444c });          // 旁观
  stand(-0.360, -0.108, 0.9, { robe: 0x6b6250, robeD: 0x4c4539, staff: true }); // 老者

  // 客栈
  stand(0.108, 0.196, -0.2, { robe: 0x6a5a6e, robeD: 0x4a3f4c });          // 酒客
  stand(0.178, 0.205, 0.4, { robe: 0x4e5b4a, robeD: 0x384236 });           // 酒客
  stand(0.052, 0.198, 1.1, { robe: 0x7a6a4a, robeD: 0x584c36 });           // 店小二

  // 渡口
  stand(-0.318, 0.348, 2.6, { robe: 0x53645e, robeD: 0x3a4642, hat: 'dou' }); // 渔夫
  stand(-0.262, 0.356, -0.9, { robe: 0x6e5c46, robeD: 0x4e4132, carry: true }); // 挑夫

  // 城
  stand(0.330, 0.052, 3.0, { robe: 0x4a5560, robeD: 0x333c45 });           // 守城兵（门下）
  stand(0.398, 0.048, 2.6, { robe: 0x4a5560, robeD: 0x333c45, staff: true });
  stand(0.318, -0.176, 0.6, { robe: 0x6b5a6a, robeD: 0x4a3f4a });          // 摊主
  stand(0.402, -0.196, -1.4, { robe: 0x5a6a5e, robeD: 0x3d4a40 });
  stand(0.268, -0.030, 2.2, { robe: 0x4a4038, robeD: 0x322b25 });          // 铁匠

  // 古寺
  stand(-0.300, -0.372, 0.2, { robe: 0x9a8a72, robeD: 0x7a6c58 });         // 扫阶僧

  // 湖心岛
  stand(0.600, 0.306, 2.2, { robe: 0x5e6672, robeD: 0x414852 });

  // 山寨
  stand(0.616, -0.452, 0.9, { robe: 0x4a3f36, robeD: 0x332a23, blade: true });

  // 茶田 / 农田
  stand(-0.216, -0.268, 1.6, { robe: 0x6a7452, robeD: 0x4a5238, hat: 'dou' }); // 采茶人
  stand(-0.300, 0.430, 1.2, { robe: 0x6a6448, robeD: 0x4a4632, hat: 'dou' });  // 农夫
  stand(-0.196, 0.492, 2.4, { robe: 0x5e6a4c, robeD: 0x424c34, hat: 'dou' });
  stand(-0.548, 0.492, 0.4, { robe: 0x7a5a5a, robeD: 0x563f3f });              // 浣衣妇（村口）

  // 行人
  walk([[0.360, -0.024], [0.360, -0.300]], 0.09, { robe: 0x5e4a3a, robeD: 0x42332a, carry: true });  // 货郎
  walk([[-0.128, 0.372], [-0.320, 0.386], [-0.540, 0.386]], 0.055, { robe: 0x6a5a42, robeD: 0x4c4030, hat: 'dou' }); // 樵夫
  walk([[-0.100, 0.150], [-0.100, 0.352]], 0.05, { robe: 0x5a5a66, robeD: 0x3e3e48, carry: true }, (x, z) => bridgeY(z)); // 过桥人
  walk([[-0.330, 0.470], [-0.172, 0.470]], 0.035, { robe: 0x7a6a4a, robeD: 0x584c36, hat: 'dou' });  // 田间老者
  walk([[0.250, 0.196], [0.302, 0.196], [0.302, 0.162]], 0.06, { robe: 0x8a5a4a, robeD: 0x633f34 }); // 孩童
  walk([[-0.520, 0.432], [-0.640, 0.432]], 0.05, { robe: 0x8a5a4a, robeD: 0x633f34 });               // 孩童
})();

/* 船夫上船 */
(function boatmen() {
  const man = makePerson({ robe: 0x5a5a4a, robeD: 0x3e3e32, hat: 'dou' });
  man.position.set(-0.030, 0.014, 0.006);
  boatA.add(man);
  const man2 = makePerson({ robe: 0x4a5a5a, robeD: 0x333f3f, hat: 'dou' });
  man2.position.set(-0.024, 0.012, 0.005);
  boatB.add(man2);
})();

/* 飞鸟 */
const BIRDS = [];
(function birds() {
  const bodyM = m(0x2f3338, 0.9), featherM = m(0x424750, 0.92), beakM = m(0xc2a45a, 0.7);
  for (let i = 0; i < 6; i++) {
    const g = new THREE.Group();
    // 身体：锥形躯干 + 头 + 喙 + 分叉尾羽
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.0038, 0.014, 6), bodyM);
    body.rotation.x = Math.PI / 2; body.position.z = -0.001; g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 6, 5), bodyM);
    head.position.z = 0.007; g.add(head);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.0012, 0.004, 5), beakM);
    beak.rotation.x = Math.PI / 2; beak.position.z = 0.0105; g.add(beak);
    for (let k = -1; k <= 1; k++) {
      const tf = new THREE.Mesh(UNIT, featherM);
      tf.position.set(k * 0.0016, 0, -0.009); tf.scale.set(0.0013, 0.0009, 0.006); g.add(tf);
    }
    // 翅膀：骨架 + 三根初级飞羽（整组扇动）
    const wing = (s) => {
      const w = new THREE.Group();
      const arm = new THREE.Mesh(UNIT, bodyM);
      arm.position.set(s * 0.006, 0, 0); arm.scale.set(0.012, 0.0016, 0.003); w.add(arm);
      for (let k = 0; k < 3; k++) {
        const f = new THREE.Mesh(UNIT, k === 1 ? bodyM : featherM);
        f.position.set(s * (0.011 + k * 0.002), -0.0004, -0.0015 - k * 0.001);
        f.scale.set(0.006 - k * 0.001, 0.001, 0.0035); w.add(f);
      }
      g.add(w); return w;
    };
    const wl = wing(1), wr = wing(-1);
    scene.add(g);
    BIRDS.push({ g, wl, wr, ph: i * 0.9, r: 0.20 + (i % 3) * 0.05, h: 0.26 + (i % 4) * 0.03, sp: 0.16 + (i % 3) * 0.03 });
  }
})();

/* ============================================================
   11. 粒子：雾 / 落花 / 雨 / 火星 / 烟
   ============================================================ */
const MIST_N = 620;
const mistGeo = new THREE.BufferGeometry();
const mistPos = new Float32Array(MIST_N * 3);
const mistSeed = new Float32Array(MIST_N * 3);
for (let i = 0; i < MIST_N; i++) {
  const x = rr(SITE.x0, SITE.x1), z = rr(SITE.z0, SITE.z1);
  mistPos[i * 3] = x;
  mistPos[i * 3 + 1] = gY(x, z) + rr(0.005, 0.075);
  mistPos[i * 3 + 2] = z;
  mistSeed[i * 3] = rr(0.2, 1.0);
  mistSeed[i * 3 + 1] = rr(0, 6.28);
  mistSeed[i * 3 + 2] = rr(0.004, 0.012);
}
mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPos, 3));
const mistMat = new THREE.PointsMaterial({
  map: DOT, size: 0.085, transparent: true, opacity: 0.07,
  depthWrite: false, color: 0xdbe4de, sizeAttenuation: true
});
const mist = new THREE.Points(mistGeo, mistMat);
mist.frustumCulled = false;
scene.add(mist);

/* 落花 */
const PET_N = 240;
const petGeo = new THREE.BufferGeometry();
const petPos = new Float32Array(PET_N * 3);
const petVel = [];
for (let i = 0; i < PET_N; i++) {
  const x = rr(SITE.x0 + 0.05, SITE.x1 - 0.05), z = rr(SITE.z0 + 0.05, SITE.z1 - 0.05);
  petPos[i * 3] = x; petPos[i * 3 + 1] = gY(x, z) + rr(0.04, 0.22); petPos[i * 3 + 2] = z;
  petVel.push({ vy: rr(0.012, 0.030), ph: rr(0, 6.28), sw: rr(0.4, 1.2) });
}
petGeo.setAttribute('position', new THREE.BufferAttribute(petPos, 3));
const petMat = new THREE.PointsMaterial({
  map: DOT, size: 0.0038, transparent: true, opacity: 0.75,
  depthWrite: false, color: 0xf0dfc8
});
const petals = new THREE.Points(petGeo, petMat);
petals.frustumCulled = false;
scene.add(petals);

/* 雨 */
const RAIN_N = 1500;
const rainGeo = new THREE.BufferGeometry();
const rainPos = new Float32Array(RAIN_N * 6);
const rainV = [];
for (let i = 0; i < RAIN_N; i++) {
  const x = rr(SITE.x0, SITE.x1), z = rr(SITE.z0, SITE.z1), y = rr(GY, GY + 0.30);
  rainPos[i * 6] = x; rainPos[i * 6 + 1] = y; rainPos[i * 6 + 2] = z;
  rainPos[i * 6 + 3] = x; rainPos[i * 6 + 4] = y - 0.032; rainPos[i * 6 + 5] = z;
  rainV.push({ sp: rr(0.72, 1.40), len: rr(0.75, 1.35) });   // 每滴有快慢长短
}
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rainMat = new THREE.LineBasicMaterial({ color: WG_V46_VFX ? 0x9fb8c4 : 0xc6dae4, transparent: true, opacity: 0.0, depthWrite: false });
const rainLines = new THREE.LineSegments(rainGeo, rainMat);
rainLines.frustumCulled = false;
rainLines.visible = false;
scene.add(rainLines);

/* ============================================================
   11b. 天气：状态机 + 雪 / 沙尘 / 雷电
   ============================================================ */
const WX = { rain: 0, snow: 0, wind: 0.12, dust: 0, fog: 0.55, thunder: 0, mode: 'clear' };
const WX_TARGET = { rain: 0, snow: 0, wind: 0.12, dust: 0, fog: 0.55 };
const WX_PRESET = {
  clear:  { rain: 0,    snow: 0, dust: 0, fog: 0.55, thunder: 0, label: '晴' },
  cloudy: { rain: 0,    snow: 0, dust: 0, fog: 0.95, thunder: 0, label: '阴' },
  mist:   { rain: 0,    snow: 0, dust: 0, fog: 2.40, thunder: 0, label: '雾' },
  rain1:  { rain: 0.34, snow: 0, dust: 0, fog: 1.20, thunder: 0, label: '小雨' },
  rain2:  { rain: 0.68, snow: 0, dust: 0, fog: 1.55, thunder: 0, label: '中雨' },
  rain3:  { rain: 1.00, snow: 0, dust: 0, fog: 1.95, thunder: 0, label: '大雨' },
  storm:  { rain: 1.00, snow: 0, dust: 0, fog: 2.05, thunder: 1, label: '雷雨' },
  snow:   { rain: 0,    snow: 1, dust: 0, fog: 1.35, thunder: 0, label: '雪' },
  dust:   { rain: 0,    snow: 0, dust: 1, fog: 2.70, thunder: 0, label: '沙尘暴' }
};
let wxMode = 'clear';
function setWeather(key, silent) {
  const P = WX_PRESET[key]; if (!P) return;
  wxMode = key;
  WX_TARGET.rain = P.rain; WX_TARGET.snow = P.snow; WX_TARGET.dust = P.dust;
  WX_TARGET.fog = P.fog;
  WX.thunder = P.thunder;
  // 极端天气自带强风
  if (key === 'dust') WX_TARGET.wind = 0.85;
  else if (key === 'storm') WX_TARGET.wind = 0.65;
  else if (key === 'rain3') WX_TARGET.wind = 0.45;
  else if (key === 'snow') WX_TARGET.wind = 0.28;
  else if (key === 'rain2') WX_TARGET.wind = 0.25;
  else if (key === 'clear' || key === 'cloudy' || key === 'mist') WX_TARGET.wind = 0.12;
  syncWeatherUI();
  if (!silent) showTip('天 气 · ' + P.label);
}

/* 雪 */
const SNOW_N = 1100;
const snowGeo = new THREE.BufferGeometry();
const snowPos = new Float32Array(SNOW_N * 3);
const snowV = [];
for (let i = 0; i < SNOW_N; i++) {
  const x = rr(SITE.x0, SITE.x1), z = rr(SITE.z0, SITE.z1);
  snowPos[i * 3] = x; snowPos[i * 3 + 1] = GY + rr(0, 0.34); snowPos[i * 3 + 2] = z;
  snowV.push({ vy: rr(0.020, 0.055), ph: rr(0, 6.28), sw: rr(0.35, 1.0), r: rr(0.008, 0.018) });
}
snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
const snowMat = new THREE.PointsMaterial({
  map: DOT, size: 0.0060, transparent: true, opacity: 0.0,
  depthWrite: false, color: WG_V46_VFX ? 0xe8ece4 : 0xf4f8fa, sizeAttenuation: true, fog: false
});
const snowFall = new THREE.Points(snowGeo, snowMat);
snowFall.frustumCulled = false; snowFall.visible = false;
scene.add(snowFall);

/* 沙尘 */
const DUST_N = 820;
const dustGeo = new THREE.BufferGeometry();
const dustPos = new Float32Array(DUST_N * 3);
const dustV = [];
for (let i = 0; i < DUST_N; i++) {
  dustPos[i * 3] = rr(SITE.x0, SITE.x1);
  dustPos[i * 3 + 1] = GY + rr(0.004, 0.20);
  dustPos[i * 3 + 2] = rr(SITE.z0, SITE.z1);
  dustV.push({ sp: rr(0.30, 0.85), ph: rr(0, 6.28), am: rr(0.004, 0.020) });
}
dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
const dustMat = new THREE.PointsMaterial({
  map: DOT, size: 0.0140, transparent: true, opacity: 0.0,
  depthWrite: false, color: WG_V46_VFX ? 0xa99878 : 0xbe9a63, sizeAttenuation: true, fog: false
});
const dustStorm = new THREE.Points(dustGeo, dustMat);
dustStorm.frustumCulled = false; dustStorm.visible = false;
scene.add(dustStorm);

/* —— 雨滴溅射：落地 / 落水的水花 —— */
const SPL_N = 180;
const splGeo = new THREE.BufferGeometry();
const splPos = new Float32Array(SPL_N * 3);
const splV = [];
for (let i = 0; i < SPL_N; i++) { splPos[i * 3 + 1] = -9; splV.push({ vx: 0, vy: 0, vz: 0, life: 0 }); }
splGeo.setAttribute('position', new THREE.BufferAttribute(splPos, 3));
const splMat = new THREE.PointsMaterial({
  map: DOT, size: 0.0032, transparent: true, opacity: 0.0,
  depthWrite: false, color: 0xe4f0f4, sizeAttenuation: true, fog: false
});
const splashes = new THREE.Points(splGeo, splMat);
splashes.frustumCulled = false; splashes.visible = false;
scene.add(splashes);
let splCur = 0;
function spawnSplash(x, y, z, soft) {
  for (let k = 0; k < 14; k++) {
    const i = (splCur + k) % SPL_N;
    if (splV[i].life > 0) continue;
    splCur = (i + 1) % SPL_N;
    const a = RND() * 6.283, r = rr(0.020, 0.075) * (soft ? 0.65 : 1);
    splV[i].vx = Math.cos(a) * r; splV[i].vz = Math.sin(a) * r;
    splV[i].vy = rr(0.05, 0.15) * (soft ? 0.55 : 1);
    splV[i].life = soft ? rr(0.20, 0.38) : rr(0.26, 0.50);
    splPos[i * 3] = x; splPos[i * 3 + 1] = y + 0.002; splPos[i * 3 + 2] = z;
    return;
  }
}
function updateSplash(dt) {
  const sp = splGeo.attributes.position.array;
  let any = false;
  for (let i = 0; i < SPL_N; i++) {
    const v = splV[i];
    if (v.life <= 0) continue;
    v.life -= dt; any = true;
    if (v.life <= 0) { sp[i * 3 + 1] = -9; continue; }
    v.vy -= 0.55 * dt;
    sp[i * 3] += v.vx * dt; sp[i * 3 + 1] += v.vy * dt; sp[i * 3 + 2] += v.vz * dt;
  }
  splashes.visible = any;
  splMat.opacity = any ? 0.55 : 0;
  if (any) splGeo.attributes.position.needsUpdate = true;
}

/* —— 镜头前的雨丝 / 雪片 / 沙粒（挂在相机上，只在第一人称出现）—— */
const NR_N = 220;
const nrGeo = new THREE.BufferGeometry();
const nrPos = new Float32Array(NR_N * 6);
const nrV = [];
for (let i = 0; i < NR_N; i++) {
  const x = rr(-0.05, 0.05), y = rr(-0.045, 0.05), z = rr(-0.16, -0.012);
  nrPos[i * 6] = x; nrPos[i * 6 + 1] = y; nrPos[i * 6 + 2] = z;
  nrPos[i * 6 + 3] = x; nrPos[i * 6 + 4] = y - 0.006; nrPos[i * 6 + 5] = z;
  nrV.push({ sp: rr(0.7, 1.4) });
}
nrGeo.setAttribute('position', new THREE.BufferAttribute(nrPos, 3));
const nrMat = new THREE.LineBasicMaterial({
  color: 0xd8e8f0, transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false
});
const nearRain = new THREE.LineSegments(nrGeo, nrMat);
nearRain.frustumCulled = false; nearRain.visible = false;
camera.add(nearRain);

const NS_N = 200;
const nsGeo = new THREE.BufferGeometry();
const nsPos = new Float32Array(NS_N * 3);
const nsV = [];
for (let i = 0; i < NS_N; i++) {
  nsPos[i * 3] = rr(-0.06, 0.06); nsPos[i * 3 + 1] = rr(-0.05, 0.055); nsPos[i * 3 + 2] = rr(-0.20, -0.012);
  nsV.push({ vy: rr(0.04, 0.11), ph: rr(0, 6.28), sw: rr(0.4, 1.2) });
}
nsGeo.setAttribute('position', new THREE.BufferAttribute(nsPos, 3));
const nsMat = new THREE.PointsMaterial({
  map: DOT, size: 0.008, transparent: true, opacity: 0, depthWrite: false, depthTest: false,
  color: 0xf6fafc, sizeAttenuation: true, fog: false
});
const nearSoft = new THREE.Points(nsGeo, nsMat);
nearSoft.frustumCulled = false; nearSoft.visible = false;
camera.add(nearSoft);
scene.add(camera);                    // 相机入场景，其上的近景层才会被渲染

/* —— 沙尘暴：翻滚的沙幕 —— */
function veilTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  for (let i = 0; i < 90; i++) {
    const x = RND() * 256, y = RND() * 128, r = 18 + RND() * 54;
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(216,184,130,' + (0.05 + RND() * 0.15) + ')');
    rg.addColorStop(1, 'rgba(216,184,130,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const DUST_VEILS = [];
(function () {
  const tex = veilTexture();
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.55),
      new THREE.MeshBasicMaterial({
        map: tex, transparent: true, opacity: 0, depthWrite: false,
        color: 0xcaa46c, side: THREE.DoubleSide, fog: false
      }));
    m.name = 'veil';
    m.rotation.y = Math.PI / 2;                 // 沙沿 +x 推进
    m.position.set(SITE.x0 + i * 0.62, GY + 0.18, 0);
    m.userData = { sp: 0.55 + i * 0.22, op: 0.17 + i * 0.05 };
    m.visible = false;
    scene.add(m);
    DUST_VEILS.push(m);
  }
})();
function updateVeils(t, dt) {
  const a = WX.dust;
  DUST_VEILS.forEach((m, i) => {
    m.visible = a > 0.04;
    if (!m.visible) return;
    m.material.opacity = a * m.userData.op * (0.7 + 0.3 * Math.sin(t * 0.6 + i));
    m.position.x += m.userData.sp * (0.35 + a * 0.9) * dt * (1 + globalSpeed * 0.2);
    if (m.position.x > SITE.x1 + 0.55) m.position.x = SITE.x0 - 0.55;
    m.position.y = GY + 0.16 + Math.sin(t * 0.5 + i * 2) * 0.02;
  });
}
/* 镜头前的雨丝 / 雪片 / 沙粒 */
function updateNear(t, dt) {
  const rain = WX.rain, snow = WX.snow, dust = WX.dust;
  nrMat.opacity = rain * 0.40;
  nearRain.visible = FP.on && rain > 0.03;
  if (nearRain.visible) {
    const np = nrGeo.attributes.position.array;
    const fall = (0.55 + rain * 0.5) * dt * 6;
    const slant = WX.wind * 0.05;
    for (let i = 0; i < NR_N; i++) {
      let y = np[i * 6 + 1] - fall * nrV[i].sp;
      let x = np[i * 6] + slant * dt * 2;
      if (y < -0.05) { y = 0.05 + RND() * 0.012; x = rr(-0.05, 0.05); }
      np[i * 6] = x; np[i * 6 + 1] = y;
      np[i * 6 + 3] = x - slant * 0.5;
      np[i * 6 + 4] = y - (0.005 + rain * 0.006) * nrV[i].sp;
      np[i * 6 + 5] = np[i * 6 + 2];
    }
    nrGeo.attributes.position.needsUpdate = true;
  }
  const soft = Math.max(snow, dust);
  nsMat.opacity = soft * 0.72;
  nearSoft.visible = FP.on && soft > 0.03;
  if (nearSoft.visible) {
    const isDust = dust >= snow;
    nsMat.color.setHex(isDust ? 0xd8b478 : 0xf8fbfd);
    nsMat.size = isDust ? 0.0018 : 0.0034;
    const np = nsGeo.attributes.position.array;
    const vx = isDust ? (0.55 + dust * 0.9) : WX.wind * 0.10;
    for (let i = 0; i < NS_N; i++) {
      const v = nsV[i];
      np[i * 3 + 1] -= (isDust ? v.vy * 0.25 : v.vy) * dt * (1 + globalSpeed * 0.2);
      np[i * 3] += (isDust ? vx : Math.sin(t * 1.1 + v.ph) * v.sw * 0.05 + vx) * dt;
      if (np[i * 3] > 0.065) np[i * 3] = -0.065;
      if (np[i * 3 + 1] < -0.055) { np[i * 3 + 1] = 0.055; np[i * 3] = rr(-0.06, 0.06); }
    }
    nsGeo.attributes.position.needsUpdate = true;
  }
}

/* 雷电 */
let boltTimer = 2 + RND() * 5, boltA = 0;
function updateThunder(dt) {
  if (WX.thunder > 0.5 && WX.rain > 0.12) {
    boltTimer -= dt;
    if (boltTimer <= 0) { boltTimer = 2.6 + RND() * 6.5; boltA = 1.0; }
  } else boltTimer = 2 + RND() * 4;
  boltA = Math.max(0, boltA - dt * 3.4);
  return boltA * boltA;
}

/* 火星 */
const SPARK_N = 80;
const sparkGeo = new THREE.BufferGeometry();
const sparkPos = new Float32Array(SPARK_N * 3);
const sparkVel = [];
for (let i = 0; i < SPARK_N; i++) {
  sparkPos[i * 3] = FORGE.x; sparkPos[i * 3 + 1] = FORGE.y; sparkPos[i * 3 + 2] = FORGE.z;
  sparkVel.push({ x: rr(-0.05, 0.05), y: rr(0.02, 0.09), z: rr(-0.05, 0.05), life: RND() });
}
sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
const sparkMat = new THREE.PointsMaterial({
  map: DOT, size: 0.007, transparent: true, opacity: 0.9, depthWrite: false,
  color: 0xffa84a, blending: THREE.AdditiveBlending
});
const sparks = new THREE.Points(sparkGeo, sparkMat);
sparks.frustumCulled = false;
scene.add(sparks);

/* 炊烟 / 香炉烟 */
const SMOKE_N = 150;
const smokeGeo = new THREE.BufferGeometry();
const smokePos = new Float32Array(SMOKE_N * 3);
const smokeP = [];
for (let i = 0; i < SMOKE_N; i++) {
  const s = SMOKE_SRC[i % SMOKE_SRC.length];
  smokeP.push({ i, src: s, u: RND(), sp: rr(0.22, 0.42), ph: rr(0, 6.28) });
  smokePos[i * 3] = s.x; smokePos[i * 3 + 1] = s.y; smokePos[i * 3 + 2] = s.z;
}
smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePos, 3));
const smokeMat = new THREE.PointsMaterial({
  map: DOT, size: 0.030, transparent: true, opacity: 0.10, depthWrite: false,
  color: 0xcfd2c6
});
const smoke = new THREE.Points(smokeGeo, smokeMat);
smoke.frustumCulled = false;
scene.add(smoke);

/* ============================================================
   12. 昼夜
   ============================================================ */
const SKY = {
  dawn: { fog: 0x7f8681, sun: 0xf7e0c4, si: 1.70, amb: 0.23, hemi: 0.48, gnd: 0x3a3630, exp: 1.22 },
  noon: { fog: 0x9a9e96, sun: 0xfff4e0, si: 2.85, amb: 0.30, hemi: 0.64, gnd: 0x5a5344, exp: 1.20 },
  dusk: { fog: 0x7d685c, sun: 0xffa870, si: 1.55, amb: 0.21, hemi: 0.42, gnd: 0x3d2f28, exp: 1.16 },
  night: { fog: 0x151a21, sun: 0x9db6dd, si: 0.10, amb: 0.07, hemi: 0.15, gnd: 0x10151a, exp: 1.10 }
};
let dayTime = 0.10;
let dayCycleOn = true;
const DAY_LEN = 120;

function palette(t) {
  const keys = [
    { p: 0.00, k: 'dawn' }, { p: 0.15, k: 'noon' }, { p: 0.34, k: 'noon' },
    { p: 0.50, k: 'dusk' }, { p: 0.62, k: 'night' }, { p: 0.90, k: 'night' },
    { p: 1.00, k: 'dawn' }
  ];
  let a = keys[0], b = keys[1];
  for (let i = 0; i < keys.length - 1; i++) {
    if (t >= keys[i].p && t <= keys[i + 1].p) { a = keys[i]; b = keys[i + 1]; break; }
  }
  const f = smooth(clamp((t - a.p) / Math.max(1e-4, b.p - a.p), 0, 1));
  const A = SKY[a.k], B = SKY[b.k];
  return {
    fog: new THREE.Color(A.fog).lerp(new THREE.Color(B.fog), f),
    sun: new THREE.Color(A.sun).lerp(new THREE.Color(B.sun), f),
    si: lerp(A.si, B.si, f), amb: lerp(A.amb, B.amb, f),
    hemi: lerp(A.hemi, B.hemi, f),
    gnd: new THREE.Color(A.gnd).lerp(new THREE.Color(B.gnd), f),
    exp: lerp(A.exp, B.exp, f)
  };
}
const lampCurve = (x) => {
  if (x < 0.06) return 1 - smooth(clamp(x / 0.06, 0, 1));
  if (x < 0.40) return 0;
  if (x < 0.60) return smooth((x - 0.40) / 0.20);
  if (x < 0.92) return 1;
  return 1 - smooth(clamp((x - 0.92) / 0.08, 0, 1));
};
let lampW = 0;

/* ---- 天气 / 光照：工具 ---- */
const FOG_DUST = new THREE.Color(0x9a7845);
const FOG_SNOW = new THREE.Color(0xa7b2b9);
const FOG_RAIN = new THREE.Color(0x69747e);
const _cA = new THREE.Color(), _cB = new THREE.Color();
const TINT_DUST = new THREE.Color(1.30, 1.03, 0.68);
const TINT_SNOW = new THREE.Color(0.93, 0.98, 1.10);
const TINT_RAIN = new THREE.Color(0.86, 0.94, 1.06);
const DUST_GROUND = new THREE.Color(1.16, 0.97, 0.72);
let boltNow = 0, windNow = 0.12;

/* 色温 → RGB（黑体近似） */
function kelvinColor(k) {
  const t = clamp(k, 1000, 40000) / 100;
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(Math.max(t, 1)) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.70 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255; }
  return _cB.setRGB(clamp(r, 0, 255) / 255, clamp(g, 0, 255) / 255, clamp(b, 0, 255) / 255);
}

/* 手动光照 */
const L = { manual: false, az: 135, el: 52, intensity: 2.60, temp: 5400, amb: 0.26, hemi: 0.55, color: new THREE.Color(1, 1, 1) };
kelvinColor(L.temp); L.color.copy(_cB);

/* 云量（由天气推出） */
function wxOvercast() {
  return clamp(Math.max(WX.rain * 0.95, WX.snow * 0.80, WX.dust * 0.72, (WX.fog - 0.55) * 0.34), 0, 1);
}

/* 天气状态平滑推进 */
function applyWeather(dt) {
  const k = 1 - Math.pow(0.06, dt);
  WX.rain = lerp(WX.rain, WX_TARGET.rain, k);
  WX.snow = lerp(WX.snow, WX_TARGET.snow, k);
  WX.dust = lerp(WX.dust, WX_TARGET.dust, k);
  WX.wind = lerp(WX.wind, WX_TARGET.wind, k);
  WX.fog = lerp(WX.fog, WX_TARGET.fog, k);
  if (WX.rain < 0.004) WX.rain = 0;
  if (WX.snow < 0.004) WX.snow = 0;
  if (WX.dust < 0.004) WX.dust = 0;
  windNow = WX.wind;
  rainTarget = WX.rain;
  rainOn = WX.rain > 0.02;
  rainLines.visible = rainOn || rainAmt > 0.02;
  mistLevel = 0.55 + WX.fog * 0.75;
}

function applyDay(t) {
  const P = palette(t);
  lampW = lampCurve(t);
  const ov = wxOvercast();

  // 雾 / 背景随天气
  scene.fog.color.copy(P.fog);
  if (WX.dust > 0.01) scene.fog.color.lerp(FOG_DUST, clamp(WX.dust * 0.9, 0, 1));
  if (WX.snow > 0.01) scene.fog.color.lerp(FOG_SNOW, clamp(WX.snow * 0.6, 0, 1));
  if (WX.rain > 0.01) scene.fog.color.lerp(FOG_RAIN, clamp(WX.rain * 0.5, 0, 1));
  scene.fog.density = (0.10 + 0.09 * lampW) * (0.5 + WX.fog * 0.8);
  // 沙尘暴：能见度骤降，几步之外只剩昏黄
  if (WX.dust > 0.01) scene.fog.density = Math.max(scene.fog.density, 0.34 + WX.dust * 0.52);
  updateBg(scene.fog.color);

  // 太阳
  if (L.manual) {
    sun.color.copy(L.color);
    const az = L.az * Math.PI / 180, el = L.el * Math.PI / 180;
    sun.position.set(Math.sin(az) * Math.cos(el) * 2.4, GY + Math.sin(el) * 2.4, Math.cos(az) * Math.cos(el) * 2.4);
    sun.intensity = L.intensity * (1 - ov * 0.22) + boltNow * 3.0;
    amb.intensity = L.amb + (WX.dust * 0.10 + WX.snow * 0.06 + WX.rain * 0.04) + boltNow * 0.26;
    hemi.intensity = L.hemi * (1 - ov * 0.15) + (WX.dust * 0.18 + WX.snow * 0.14 + WX.rain * 0.08);
  } else {
    sun.color.copy(P.sun);
    const ang = t * Math.PI * 2 - Math.PI / 2;
    const elev = Math.cos(ang);
    sun.position.set(Math.sin(ang) * 2.0, GY + 0.55 + Math.max(-0.25, elev) * 2.3, Math.cos(ang) * 1.6);
    sun.intensity = P.si * (1 - ov * 0.66) * (1 - WX.rain * 0.20) * (1 - WX.dust * 0.28) + boltNow * 3.0;
    amb.intensity = P.amb + (WX.rain * 0.05 + WX.dust * 0.12 + WX.snow * 0.08) + boltNow * 0.26;
    hemi.intensity = P.hemi * 0.92 + (WX.rain * 0.10 + WX.snow * 0.16 + WX.dust * 0.20);
  }
  hemi.color.copy(scene.fog.color).lerp(_cA.setHex(0xfff2e0), 0.70);
  hemi.groundColor.copy(P.gnd);
  if (WX.snow > 0.01) hemi.groundColor.lerp(_cA.setHex(0xb9c3c8), WX.snow * 0.6);
  if (WX.dust > 0.01) hemi.groundColor.lerp(_cA.setHex(0x7a6440), WX.dust * 0.6);
  roomLamp.intensity = lerp(0.55, 0.42, lampW);
  fillLight.intensity = lerp(0.58, 0.05, lampW) * (1 - ov * 0.55);
  renderer.toneMappingExposure = P.exp * (1 - ov * 0.10) * (1 - WX.dust * 0.06);

  const boost = lampW * (rainOn ? 1.35 : 1) * (lampsOn ? 1 : 0);
  lampCity.intensity = boost * 2.4;
  lampInn.intensity = boost * 2.2;
  HALOS.forEach(h => {
    h.material.opacity = boost * h.userData.baseOp * 0.9;
    h.visible = boost > 0.02;
  });
  if (window.__glowMesh) {
    window.__glowMesh.visible = true;
    const v = 0.34 + boost * 0.95;
    window.__glowMesh.material.color.setRGB(v * 1.0, v * 0.95, v * 0.86);
  }
  // 水面：雨更亮更滑，雪更沉，沙更浊
  waterMat.color.setHex(0x556f72).multiplyScalar(lerp(1.0, 0.62, lampW));
  if (WX.snow > 0.01) waterMat.color.lerp(_cB.setHex(0x4a5c68), WX.snow * 0.55);
  if (WX.dust > 0.01) waterMat.color.lerp(_cB.setHex(0x6d6144), WX.dust * 0.70);
  waterMat.roughness = lerp(0.14, 0.05, WX.rain);
  waterMat.metalness = lerp(0.12, 0.26, WX.rain);
  waterMat.opacity = lerp(0.90, 0.97, WX.rain);

  // 地面：雨湿反光 / 积雪泛白 / 沙土黄
  const wet = clamp(Math.max(WX.rain, WX.snow * 0.30), 0, 1);
  terrainMat.roughness = lerp(lerp(0.94, 0.38, WX.rain), 0.86, WX.snow);
  terrainMat.metalness = WX.rain * 0.18;
  const dark = 1 - WX.rain * 0.17;
  terrainMat.color.setRGB(
    lerp(dark, 1.34, WX.snow), lerp(dark, 1.38, WX.snow), lerp(dark, 1.44, WX.snow));
  if (WX.dust > 0.01) terrainMat.color.lerp(DUST_GROUND, WX.dust * 0.55);

  // 后期染色 + 闪电
  const U = inkPass.uniforms;
  U.uTintAmt.value = clamp(Math.max(WX.dust * 0.80, WX.snow * 0.42, WX.rain * 0.34, (WX.fog - 0.55) * 0.10), 0, 0.9);
  if (WX.dust >= WX.snow && WX.dust >= WX.rain) U.uTint.value.copy(TINT_DUST);
  else if (WX.snow >= WX.rain) U.uTint.value.copy(TINT_SNOW);
  else U.uTint.value.copy(TINT_RAIN);
  U.uFlash.value = boltNow * 0.60;
}

/* ============================================================
   12b. 控制面板
   ============================================================ */
const tipEl = document.getElementById('tip');
let tipH = 0;
function showTip(msg) {
  tipEl.textContent = msg;
  tipEl.style.opacity = '1';
  clearTimeout(tipH);
  tipH = setTimeout(() => { tipEl.style.opacity = '0'; }, 1900);
}
const NM_HOUR = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
function phaseName(t) {
  const h = Math.floor((t * 24 + 6) % 24);
  return NM_HOUR[Math.floor(((h + 1) % 24) / 2)] + '时';
}

const wxBtns = document.getElementById('wxBtns');
Object.keys(WX_PRESET).forEach(k => {
  const b = document.createElement('b');
  b.textContent = WX_PRESET[k].label;
  b.dataset.k = k;
  b.addEventListener('click', () => setWeather(k));
  wxBtns.appendChild(b);
});
function syncWeatherUI() {
  Array.prototype.forEach.call(wxBtns.children, b => b.classList.toggle('on', b.dataset.k === wxMode));
  const set = (id, vid, val, txt) => {
    const el = document.getElementById(id); if (el) el.value = val;
    const v = document.getElementById(vid); if (v) v.textContent = (txt === undefined ? Math.round(val) : txt);
  };
  set('sRain', 'vRain', WX_TARGET.rain * 100);
  set('sSnow', 'vSnow', WX_TARGET.snow * 100);
  set('sWind', 'vWind', WX_TARGET.wind * 100);
  set('sDust', 'vDust', WX_TARGET.dust * 100);
  set('sFog', 'vFog', Math.round(WX_TARGET.fog / 3.0 * 100));
  const ct = document.getElementById('cThunder'); if (ct) ct.checked = WX.thunder > 0.5;
}
function bindRange(id, vid, fn, fmt) {
  const el = document.getElementById(id), v = document.getElementById(vid);
  const up = () => {
    const x = parseFloat(el.value);
    if (v) v.textContent = fmt ? fmt(x) : Math.round(x);
    fn(x);
  };
  el.addEventListener('input', up);
  up();
  return el;
}
const goManual = () => { if (!L.manual) { L.manual = true; const c = document.getElementById('cManual'); if (c) c.checked = true; showTip('手 动 控 光'); } };

bindRange('sRain', 'vRain', x => { WX_TARGET.rain = x / 100; wxMode = 'custom'; syncWeatherUI(); });
bindRange('sSnow', 'vSnow', x => { WX_TARGET.snow = x / 100; wxMode = 'custom'; syncWeatherUI(); });
bindRange('sWind', 'vWind', x => { WX_TARGET.wind = x / 100; });
bindRange('sDust', 'vDust', x => { WX_TARGET.dust = x / 100; wxMode = 'custom'; syncWeatherUI(); });
bindRange('sFog', 'vFog', x => { WX_TARGET.fog = x / 100 * 3.0; });
document.getElementById('cThunder').addEventListener('change', e => {
  WX.thunder = e.target.checked ? 1 : 0;
  showTip(e.target.checked ? '雷 电 · 起' : '雷 电 · 息');
});

bindRange('sTime', 'vTime', x => {
  if (!document.getElementById('cCycle').checked) { dayTime = x / 1000; dayCycleOn = false; }
}, x => phaseName(x / 1000));
document.getElementById('cCycle').addEventListener('change', e => { dayCycleOn = e.target.checked; });

bindRange('sAz', 'vAz', x => { L.az = x; goManual(); }, x => Math.round(x) + '°');
bindRange('sEl', 'vEl', x => { L.el = x; goManual(); }, x => Math.round(x) + '°');
bindRange('sInt', 'vInt', x => { L.intensity = x / 100 * 2.6; goManual(); }, x => (x / 100).toFixed(2) + '×');
bindRange('sTemp', 'vTemp', x => { L.temp = x; L.color.copy(kelvinColor(x)); goManual(); }, x => Math.round(x) + 'K');
bindRange('sAmb', 'vAmb', x => { L.amb = x / 100; goManual(); }, x => (x / 100).toFixed(2));
bindRange('sHemi', 'vHemi', x => { L.hemi = x / 100; goManual(); }, x => (x / 100).toFixed(2));
document.getElementById('cManual').addEventListener('change', e => {
  L.manual = e.target.checked;
  showTip(e.target.checked ? '手 动 控 光' : '光 随 昼 夜');
});
document.getElementById('cShadow').addEventListener('change', e => { wgVoxShadowSet(e.target.checked); });

bindRange('sBlur', 'vBlur', x => { inkPass.uniforms.uAmount.value = x / 10 * renderer.getPixelRatio(); });
bindRange('sVig', 'vVig', x => { inkPass.uniforms.uVig.value = x / 100; });
bindRange('sGrain', 'vGrain', x => { inkPass.uniforms.uGrain.value = x / 1000; });
bindRange('sDesat', 'vDesat', x => { inkPass.uniforms.uDesat.value = x / 100; });
bindRange('sWave', 'vWave', x => { waveScale = x / 100; }, x => Math.round(x) + '%');

document.getElementById('uiHd').addEventListener('click', () => {
  const u = document.getElementById('ui');
  u.classList.toggle('fold');
  document.getElementById('uiFold').textContent = u.classList.contains('fold') ? '+' : '\u2212';
});
setWeather('clear', true);

/* ============================================================
   13. 交互
   ============================================================ */
const camTarget = new THREE.Vector3(0, GY + 0.01, 0.02);
let camAz = 0.60, camEl = 0.42, camDist = 1.82;
let azT = camAz, elT = camEl, distT = camDist;
let dragging = false, lastX = 0, lastY = 0, idle = 0;

/* ============================================================
   13a. 化身 · 第一人称漫游（行人 / 飞鸟 / 游鱼 / 水牛）
   ============================================================ */
const FP_KINDS = {
  man:  { label: '行 人', mode: 'walk', eye: 0.0223, sp: 0.030, fov: 62, r: 0.0032, h: 0.0242, info: '身 高 1.70m',
          hint: 'W A S D 行走 · 鼠标转向 · Shift 疾行 · 滚轮调速 · Esc 离开' },
  ox:   { label: '水 牛', mode: 'walk', eye: 0.0182, sp: 0.022, fov: 58, r: 0.0046, h: 0.0207, info: '肩 高 1.45m',
          hint: 'W A S D 缓行 · 鼠标转向 · Esc 离开' },
  bird: { label: '飞 鸟', mode: 'fly',  eye: 0,      sp: 0.120, fov: 74, r: 0.0016, h: 0.0030, info: '翼 展 0.32m',
          hint: 'W A S D 飞翔 · 抬头爬升 低头俯冲 · 空格 / Ctrl 升降 · Esc 离开' },
  fish: { label: '游 鱼', mode: 'swim', eye: 0,      sp: 0.020, fov: 72, r: 0.0016, h: 0.0040, info: '体 长 0.40m',
          hint: 'W A S D 游动 · 空格 / Ctrl 沉浮 · Esc 离开' }
};
const FP_ORDER = ['man', 'bird', 'fish', 'ox'];
const FP = { on: false, kind: 'man', pos: new THREE.Vector3(0, GY, 0.30),
             yaw: 0.6, pitch: -0.04, roll: 0, bob: 0, climb: 0, spd: 1, esc: 0, lock: false, save: null };
const FKEY = {};
const fpBtns = document.getElementById('fpBtns');
const fpHud = document.getElementById('fphud');
const fpDot = document.getElementById('fpdot');
let FP_SOLID = null;                       // 楼阁 AABB：行走时阻挡

function syncFPUI() {
  Array.prototype.forEach.call(fpBtns.children, b => {
    if (b.dataset.k) b.classList.toggle('on', FP.on && b.dataset.k === FP.kind);
  });
}
Object.keys(FP_KINDS).forEach(k => {
  const b = document.createElement('b');
  b.textContent = FP_KINDS[k].label; b.dataset.k = k;
  b.addEventListener('click', () => { (FP.on && FP.kind === k) ? exitFP() : enterFP(k, false, FP.on); });
  fpBtns.appendChild(b);
});
(function () {
  const b = document.createElement('b'); b.textContent = '离 开';
  b.addEventListener('click', exitFP); fpBtns.appendChild(b);
})();
syncFPUI();

function fpSpawn(k) {
  const K = FP_KINDS[k];
  if (K.mode === 'fly')  return new THREE.Vector3(0.020, GY + 0.120, 0.160);
  if (K.mode === 'swim') return new THREE.Vector3(-0.020, WATER_Y - 0.010, riverZ(-0.020));
  if (k === 'ox')        return new THREE.Vector3(-0.300, gY(-0.300, 0.450) + K.eye, 0.450);
  return new THREE.Vector3(0.360, gY(0.360, 0.110) + K.eye, 0.110);    // 城门外大道，正对城门
}
function enterFP(k, silent, keep) {
  const K = FP_KINDS[k]; if (!K) return;
  const prev = FP.on ? { x: FP.pos.x, z: FP.pos.z, yaw: FP.yaw } : null;
  if (!FP.on) {
    FP.save = { az: azT, el: elT, dist: distT, fov: camera.fov,
                amt: inkPass.uniforms.uAmount.value, vig: inkPass.uniforms.uVig.value,
                grain: inkPass.uniforms.uGrain.value };
    camera.rotation.order = 'YXZ';
  }
  if (!FP_BOXES) fpBuild();
  FP.on = true; FP.kind = k;
  FP_STEP = K.h * 0.30;                     // 可迈的台阶高：人 7.3mm≈0.5m，牛 6mm
  FP.roll = 0; FP.climb = 0; FP.spd = 1; FP.bob = 0; FP.esc = 0;

  // 换身子时优先留在原地（只要新身子在此处站得住 / 游得动），否则另找安全落点
  let px, pz, yaw;
  if (keep && prev && fpFree(prev.x, prev.z, K)) { px = prev.x; pz = prev.z; yaw = prev.yaw; }
  else {
    const s = fpSpawn(k);
    const f = fpSafe(s.x, s.z, K);
    px = f.x; pz = f.z;
    yaw = k === 'man' ? 0 : Math.atan2(px, pz);   // 行人面朝城门，其余面向沙盘中心
  }
  FP.pos.set(px, 0, pz);
  FP.yaw = fpFaceOpen(yaw);
  FP.pitch = K.mode === 'fly' ? -0.16 : -0.04;
  const gh0 = fpGround(px, pz);
  FP.pos.y = K.mode === 'fly' ? GY + 0.120
    : (K.mode === 'swim'
      ? Math.max(gh0 + 0.002, WATER_Y - 0.012)      // 水体很浅，按河床落水，别埋进泥里
      : fpStand(px, pz, K.r, gh0) + K.eye);
  camera.fov = K.fov;
  camera.near = 0.0012; camera.updateProjectionMatrix();   // 贴墙、贴水面看也不穿帮
  // 第一人称：减弱移轴虚化与暗角，画面更"临场"
  inkPass.uniforms.uAmount.value = FP.save.amt * 0.30;
  inkPass.uniforms.uVig.value = FP.save.vig * 0.55;
  fpHud.innerHTML = '<em>化 身 · ' + K.label + '</em> · ' + K.info + ' ｜ ' + K.hint;
  fpHud.classList.add('on'); fpDot.classList.add('on');
  syncFPUI();
  if (!silent) {
    showTip('化 身 · ' + K.label + ' · 第 一 视 角');
    FP.lock = false;
    try {
      const r = renderer.domElement.requestPointerLock();
      if (r && r.then) r.then(() => { FP.lock = true; }).catch(() => { });
      else FP.lock = true;
    } catch (e) { }
  }
}
function exitFP() {
  if (!FP.on) return;
  FP.on = false;
  if (FP.save) {
    azT = FP.save.az; elT = FP.save.el; distT = FP.save.dist;
    camera.fov = FP.save.fov;
    camera.near = 0.02; camera.updateProjectionMatrix();
    inkPass.uniforms.uAmount.value = FP.save.amt;
    inkPass.uniforms.uVig.value = FP.save.vig;
    inkPass.uniforms.uGrain.value = FP.save.grain;
  }
  camera.rotation.order = 'XYZ';
  fpHud.classList.remove('on'); fpDot.classList.remove('on');
  syncFPUI();
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) { } }
  showTip('回 到 沙 盘');
}
/* —— 碰撞：沙盘内所有实体（楼阁 / 竹树 / 桥栏 / 山石）建空间哈希 —— */
const FP_CELL = 0.020;                     // 网格细化到与人体同量级（人肩宽约 6mm）
let FP_STEP = 0.0060;                      // 可迈上的台阶高（≈0.42m，随体型切换）
let FP_BOXES = null, FP_HASH = null;
function fpIsPerson(o) {
  let p = o;
  while (p) { if (p.name === 'person' || p.name === 'boat') return true; p = p.parent; }
  return false;
}
function fpAdd(b) {
  FP_BOXES.push(b);
  const cx0 = Math.floor((b.x0 - 0.02) / FP_CELL), cx1 = Math.floor((b.x1 + 0.02) / FP_CELL);
  const cz0 = Math.floor((b.z0 - 0.02) / FP_CELL), cz1 = Math.floor((b.z1 + 0.02) / FP_CELL);
  for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
    const k = cx + ',' + cz;
    let a = FP_HASH.get(k); if (!a) { a = []; FP_HASH.set(k, a); }
    a.push(FP_BOXES.length - 1);
  }
}
function fpBuild() {
  FP_BOXES = []; FP_HASH = new Map();
  const YLO = GY - 0.03, YHI = GY + 0.14;              // 只关心"人/兽活动层"
  // 1) 静态体素：整场体素是一个 InstancedMesh，逐实例取出每个方块
  const vm = scene.getObjectByName('voxels');
  if (vm && vm.isInstancedMesh) {
    const m4 = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    for (let i = 0; i < vm.count; i++) {
      vm.getMatrixAt(i, m4); m4.decompose(p, q, s);
      const hh = Math.abs(s.y) * 0.5;
      if (p.y + hh < YLO || p.y - hh > YHI) continue;   // 不在活动层（河床 / 高屋顶）
      const sx = Math.abs(s.x) * 0.5, sz = Math.abs(s.z) * 0.5;
      if (Math.min(sx, sz) < 0.0011) continue;          // 草叶、瓦棱之类不算障碍
      // 按"绕 Y 旋转后的实际投影"取半宽——原先用 max(sx,sz) 一律当正方形，
      // 把 165mm 长、17mm 厚的城墙虚胖成 165mm 厚，整条门道都被堵死。
      const ca = Math.abs(q.w * q.w - q.y * q.y);        // |cosθ|
      const sa = Math.sqrt(Math.max(0, 1 - ca * ca));    // |sinθ|
      const hx = sx * ca + sz * sa + 0.0005;
      const hz = sx * sa + sz * ca + 0.0005;
      fpAdd({ x0: p.x - hx, x1: p.x + hx, z0: p.z - hz, z1: p.z + hz, y0: p.y - hh, y1: p.y + hh });
    }
  }
  // 2) 独立 Mesh：竹 / 树 / 旗 / 桥等
  const box = new THREE.Box3();
  scene.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh) return;
    if (!o.visible) return;
    const nm = o.name || '';
    if (nm === 'terrain' || nm === 'water' || nm === 'fall' || nm === 'veil') return;
    if (nm === 'bridgedeck') return;                               // 桥面走解析坡道，不加盒
    if (o === water) return;
    if (o.material && o.material.colorWrite === false) return;     // 拾取代理盒
    if (fpIsPerson(o)) return;                                     // 人物 / 船不挡路
    box.setFromObject(o);
    if (!isFinite(box.min.x)) return;
    if (box.max.y < YLO || box.min.y > YHI) return;
    if (box.min.x > SITE.x1 || box.max.x < SITE.x0) return;
    if (box.min.z > SITE.z1 || box.max.z < SITE.z0) return;
    if (box.max.x - box.min.x > 0.34 || box.max.z - box.min.z > 0.34) return;
    fpAdd({ x0: box.min.x, x1: box.max.x, z0: box.min.z, z1: box.max.z, y0: box.min.y, y1: box.max.y,
            nm: (o.name || (o.parent && o.parent.name) || '') + '/' + (o.geometry ? o.geometry.type : '') });
  });
  return FP_BOXES.length;
}
function fpEach(x, z, cb) {
  const cx = Math.floor(x / FP_CELL), cz = Math.floor(z / FP_CELL);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const a = FP_HASH.get((cx + i) + ',' + (cz + j));
    if (!a) continue;
    for (let k = 0; k < a.length; k++) if (cb(FP_BOXES[a[k]]) === false) return;
  }
}
/* 圆（半径 r）与实体是否相撞 —— 只算与身体高度重叠的实体 */
function fpHit(x, z, r, yLo, yHi) {
  let hit = false;
  fpEach(x, z, b => {
    if (b.y1 < yLo + FP_STEP || b.y0 > yHi) return true;   // 低于脚面（可踩）或高过头顶：不挡
    const dx = Math.max(b.x0 - x, 0, x - b.x1);
    const dz = Math.max(b.z0 - z, 0, z - b.z1);
    if (dx * dx + dz * dz < r * r) { hit = true; return false; }
    return true;
  });
  return hit;
}
/* 与身体相撞的实体中最高的顶面（飞鸟陷入时据此抬升） */
function fpTop(x, z, r, yLo, yHi) {
  let top = null;
  fpEach(x, z, b => {
    if (b.y1 < yLo + FP_STEP || b.y0 > yHi) return true;
    const dx = Math.max(b.x0 - x, 0, x - b.x1);
    const dz = Math.max(b.z0 - z, 0, z - b.z1);
    if (dx * dx + dz * dz < r * r && (top === null || b.y1 > top)) top = b.y1;
    return true;
  });
  return top;
}
/* 可站立面：脚下的桥面 / 台阶 / 台基，取最高的那个 */
function fpStand(x, z, r, base) {
  let h = base;
  fpEach(x, z, b => {
    if (b.y1 <= h || b.y1 > h + FP_STEP) return true;      // 太高踩不上去
    const dx = Math.max(b.x0 - x, 0, x - b.x1);
    const dz = Math.max(b.z0 - z, 0, z - b.z1);
    if (dx * dx + dz * dz < r * r) h = b.y1;
    return true;
  });
  return h;
}
/* 该点能否落脚 / 游水 */
function fpFree(x, z, K) {
  const gh = fpGround(x, z);
  if (K.mode === 'walk') {
    if (gh < WATER_Y - 0.006) return false;              // 深水不可涉（>0.4m）
    const st = fpStand(x, z, K.r, gh);
    return !fpHit(x, z, K.r, st, st + K.h);
  }
  if (K.mode === 'swim') {
    if (gY(x, z) >= WATER_Y - 0.004) return false;
    return !fpHit(x, z, K.r, WATER_Y - 0.032, WATER_Y);   // 别钻进桥墩 / 石埠
  }
  return true;                                           // 飞行
}
/* 安全落点：从给定点螺旋外扩找最近合法点（行人不落在浅水里） */
function fpSafe(x, z, K) {
  const ok = (a, b) => fpFree(a, b, K) && (K.mode !== 'walk' || fpGround(a, b) > WATER_Y - 0.001);
  if (ok(x, z)) return { x: x, z: z };
  for (let ring = 1; ring <= 24; ring++) {
    const R = ring * 0.006;
    for (let a = 0; a < 16; a++) {
      const nx = clamp(x + Math.cos(a / 16 * 6.283) * R, SITE.x0 + 0.02, SITE.x1 - 0.02);
      const nz = clamp(z + Math.sin(a / 16 * 6.283) * R, SITE.z0 + 0.02, SITE.z1 - 0.02);
      if (ok(nx, nz)) return { x: nx, z: nz };
    }
  }
  return { x: x, z: z };
}
/* 进入时朝着"能走的方向"站定，免得一落地就面壁 / 面水 */
function fpFaceOpen(yaw0) {
  const K = FP_KINDS[FP.kind];
  if (K.mode !== 'walk') return yaw0;
  for (let i = 0; i < 12; i++) {
    const a = yaw0 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 6);
    const fx = -Math.sin(a), fz = -Math.cos(a);
    const nx = FP.pos.x + fx * 0.040, nz = FP.pos.z + fz * 0.040;
    if (fpGround(nx, nz) > WATER_Y - 0.001 && fpFree(nx, nz, K)) return a;
  }
  return yaw0;
}
/* 位置修正：身体若与实体重叠，沿"最小穿透方向"推出——取代过去那个
   0.55 秒无视碰撞的脱困窗口（那个窗口本身就是穿模的来源）。 */
function fpPush(x, z, r, yLo, yHi) {
  let px = x, pz = z;
  for (let it = 0; it < 3; it++) {
    let hit = null;
    fpEach(px, pz, b => {
      if (b.y1 < yLo + FP_STEP || b.y0 > yHi) return true;
      const cx = clamp(px, b.x0, b.x1), cz = clamp(pz, b.z0, b.z1);
      const dx = px - cx, dz = pz - cz;
      if (dx * dx + dz * dz >= r * r) return true;
      hit = b; return false;
    });
    if (!hit) break;
    const b = hit;
    if (px > b.x0 && px < b.x1 && pz > b.z0 && pz < b.z1) {
      // 圆心已在盒内：朝最近的一条边推出
      const dl = px - b.x0, drr = b.x1 - px, db = pz - b.z0, dtp = b.z1 - pz;
      const mn = Math.min(dl, drr, db, dtp);
      if (mn === dl) px = b.x0 - r; else if (mn === drr) px = b.x1 + r;
      else if (mn === db) pz = b.z0 - r; else pz = b.z1 + r;
    } else {
      const cx = clamp(px, b.x0, b.x1), cz = clamp(pz, b.z0, b.z1);
      const dx = px - cx, dz = pz - cz;
      const d = Math.hypot(dx, dz) || 1e-6;
      px = cx + dx / d * r; pz = cz + dz / d * r;
    }
  }
  return { x: px, z: pz };
}
function fpBlocked(x, z) {
  if (!FP_BOXES) return false;
  const K = FP_KINDS[FP.kind];
  return fpHit(x, z, K.r, GY - 0.02, GY + K.h);
}
function updateFP(t, dt) {
  const K = FP_KINDS[FP.kind];
  const sy = Math.sin(FP.yaw), cy = Math.cos(FP.yaw);
  let fx = 0, fz = 0;
  if (FKEY['KeyW'] || FKEY['ArrowUp'])    { fx += -sy; fz += -cy; }
  if (FKEY['KeyS'] || FKEY['ArrowDown'])  { fx +=  sy; fz +=  cy; }
  if (FKEY['KeyA'] || FKEY['ArrowLeft'])  { fx += -cy; fz +=  sy; }
  if (FKEY['KeyD'] || FKEY['ArrowRight']) { fx +=  cy; fz += -sy; }
  const m = Math.hypot(fx, fz);
  const sp = K.sp * ((FKEY['ShiftLeft'] || FKEY['ShiftRight']) ? 1.9 : 1) * FP.spd;
  let moving = false;

  // 先把身体从实体里"挤"出来（起步 / 换身子 / 极端挤压时都靠这一步）
  if (K.mode !== 'fly') {
    const y0 = K.mode === 'swim' ? WATER_Y - 0.032 : fpStand(FP.pos.x, FP.pos.z, K.r, fpGround(FP.pos.x, FP.pos.z));
    const q = fpPush(FP.pos.x, FP.pos.z, K.r, y0, y0 + K.h);
    if ((q.x !== FP.pos.x || q.z !== FP.pos.z)
      && (K.mode === 'swim' ? gY(q.x, q.z) < WATER_Y - 0.004 : fpGround(q.x, q.z) >= WATER_Y - 0.006)) {
      FP.pos.x = q.x; FP.pos.z = q.z;
    }
  }

  if (m > 0.001) {
    const step = sp * dt, ux = fx / m, uz = fz / m;
    const lo = K.mode === 'swim' ? SITE.x0 + 0.01 : SITE.x0 + 0.02;
    const hi = K.mode === 'swim' ? SITE.x1 - 0.01 : SITE.x1 - 0.02;
    const loz = K.mode === 'swim' ? SITE.z0 + 0.01 : SITE.z0 + 0.02;
    const hiz = K.mode === 'swim' ? SITE.z1 - 0.01 : SITE.z1 - 0.02;
    let px = FP.pos.x, pz = FP.pos.z;
    if (K.mode === 'walk') {
      // 分轴推进：撞墙沿墙滑行（贴墙走不会顶死）
      const tryX = clamp(px + ux * step, lo, hi);
      if (fpFree(tryX, pz, K)) px = tryX;
      const tryZ = clamp(pz + uz * step, loz, hiz);
      if (fpFree(px, tryZ, K)) pz = tryZ;
      if (px !== FP.pos.x || pz !== FP.pos.z) { FP.pos.x = px; FP.pos.z = pz; moving = true; }
    } else if (K.mode === 'swim') {
      // 游鱼：只沿水域滑行，绝不冲上岸
      const tryX = clamp(px + ux * step, lo, hi);
      if (fpFree(tryX, pz, K)) px = tryX;
      const tryZ = clamp(pz + uz * step, loz, hiz);
      if (fpFree(px, tryZ, K)) pz = tryZ;
      if (px !== FP.pos.x || pz !== FP.pos.z) { FP.pos.x = px; FP.pos.z = pz; moving = true; }
    } else {
      // 飞行：楼阁 / 山体会挡住，但飞高即可越过
      const tryX = clamp(px + ux * step, lo, hi);
      if (!fpHit(tryX, pz, K.r, FP.pos.y, FP.pos.y + K.h)) px = tryX;
      const tryZ = clamp(pz + uz * step, loz, hiz);
      if (!fpHit(px, tryZ, K.r, FP.pos.y, FP.pos.y + K.h)) pz = tryZ;
      if (px !== FP.pos.x || pz !== FP.pos.z) { FP.pos.x = px; FP.pos.z = pz; moving = true; }
    }
  }
  // 垂直：飞行 / 潜浮
  let up = 0;
  if (FKEY['Space'] || FKEY['KeyE']) up += 1;
  if (FKEY['KeyC'] || FKEY['KeyQ'] || FKEY['ControlLeft']) up -= 1;
  if (K.mode === 'fly') {
    FP.climb = lerp(FP.climb, up * 0.055, 0.10);
    FP.pos.y = clamp(FP.pos.y + (FP.climb + Math.sin(FP.pitch) * sp) * dt,
      Math.max(gY(FP.pos.x, FP.pos.z) + 0.012, WATER_Y + 0.010), GY + 0.30);
    // 若一头扎进楼阁/山体，自动抬到它顶上，避免穿模
    const top = fpTop(FP.pos.x, FP.pos.z, K.r * 0.9, FP.pos.y, FP.pos.y + K.h);
    if (top !== null && FP.pos.y < top + 0.004) FP.pos.y = top + 0.004;
  } else if (K.mode === 'swim') {
    FP.climb = lerp(FP.climb, up * 0.018, 0.10);
    // 下限受河床约束（不沉进泥里），上限贴近水面
    const bed = Math.max(gY(FP.pos.x, FP.pos.z) + 0.002, WATER_Y - 0.026);
    FP.pos.y = clamp(FP.pos.y + (FP.climb + Math.sin(FP.pitch) * sp * 0.6) * dt,
      bed, WATER_Y - 0.0015);
  } else {
    // 落地：脚下的地形 / 桥面 / 台基取最高者，平滑过渡避免陡坡抖动
    const st = fpStand(FP.pos.x, FP.pos.z, K.r, fpGround(FP.pos.x, FP.pos.z));
    const want = st + K.eye;
    FP.pos.y = Math.abs(want - FP.pos.y) > 0.02 ? want : lerp(FP.pos.y, want, 0.32);
  }
  // 呼吸 / 振翅 / 摆尾（幅度随体型缩小）
  const amp = K.mode === 'fly' ? 0.0011 : (K.mode === 'swim' ? 0.0005 : (FP.kind === 'ox' ? 0.0008 : 0.0006));
  const frq = K.mode === 'fly' ? 2.6 : (K.mode === 'swim' ? 2.0 : (FP.kind === 'ox' ? 5.0 : 9.5));
  const tgt = moving ? Math.sin(t * frq * Math.PI) * amp : Math.sin(t * 1.4) * amp * 0.30;
  FP.bob = lerp(FP.bob, tgt, 0.18);
  const rollT = K.mode === 'fly' ? Math.sin(t * 1.9) * 0.035
    : (K.mode === 'swim' ? Math.sin(t * 1.3) * 0.05
      : (moving ? Math.sin(t * frq * Math.PI + 1) * 0.012 : 0));
  FP.roll = lerp(FP.roll, rollT, 0.10);

  camera.position.set(FP.pos.x, FP.pos.y + FP.bob, FP.pos.z);
  camera.rotation.set(FP.pitch, FP.yaw, FP.roll);
}
/* 水下视效：青绿染色 + 加浓水雾（每帧在 applyDay 之后施加） */
function fpUnderwater() {
  if (!FP.on || FP.kind !== 'fish') return;
  inkPass.uniforms.uTint.value.setRGB(0.62, 0.89, 0.84);
  inkPass.uniforms.uTintAmt.value = Math.max(inkPass.uniforms.uTintAmt.value, 0.40);
  scene.fog.density = Math.max(scene.fog.density, 0.10);   // 河水只有 3cm 深，别糊成一片
  inkPass.uniforms.uGrain.value = Math.min(inkPass.uniforms.uGrain.value, 0.014);  // 暗部颗粒噪点太重
}

let SNAP_REQ = false;                      // 页内抓帧（用于无头验证）
function doSnap() {
  const src = renderer.domElement;
  const c = document.createElement('canvas');
  c.width = 720; c.height = Math.round(720 * src.height / src.width);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  let d = document.getElementById('snapout');
  if (!d) { d = document.createElement('div'); d.id = 'snapout'; d.style.display = 'none'; document.body.appendChild(d); }
  d.textContent = c.toDataURL('image/jpeg', 0.72).split(',')[1];
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  dragging = true; lastX = e.clientX; lastY = e.clientY; idle = 0;
  renderer.domElement.setPointerCapture(e.pointerId);
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  if (FP.on) return;                 // 第一人称：转向交给 mousemove
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  lastX = e.clientX; lastY = e.clientY;
  azT -= dx * 0.0052;
  elT = clamp(elT + dy * 0.0040, 0.05, 1.05);
  idle = 0;
});
window.addEventListener('mousemove', (e) => {
  if (!FP.on) return;
  if (document.pointerLockElement === renderer.domElement) {
    FP.yaw -= e.movementX * 0.0022;
    FP.pitch = clamp(FP.pitch - e.movementY * 0.0022, -1.25, 1.25);
  } else if (dragging) {
    FP.yaw -= (e.clientX - lastX) * 0.0042;
    FP.pitch = clamp(FP.pitch - (e.clientY - lastY) * 0.0042, -1.25, 1.25);
    lastX = e.clientX; lastY = e.clientY;
  }
});
document.addEventListener('pointerlockchange', () => {
  if (FP.on && FP.lock && document.pointerLockElement !== renderer.domElement) exitFP();
});
window.addEventListener('pointerup', () => { dragging = false; });
renderer.domElement.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (FP.on) { FP.spd = clamp(FP.spd * (1 + e.deltaY * 0.0012), 0.35, 3.0); return; }
  distT = clamp(distT * (1 + e.deltaY * 0.0011), 1.10, 3.30);
  idle = 0;
}, { passive: false });

/* 状态 */
let globalSpeed = 1.0;
let rainOn = false, rainTarget = 0, rainAmt = 0;
let mistLevel = 1.0, mistTarget = 1.0;
const stEl = document.getElementById('state');
let speedIdx = 1, weatherIdx = 0;
const SPEEDS = [0.5, 1.0, 1.75];
const SPEED_NAME = ['缓', '常', '急'];
const WEATHER_NAME = ['晴', '薄雾', '骤雨'];
const PHASE_T = [0.02, 0.16, 0.50, 0.66];
const PHASE_NAME = ['黎明', '正午', '黄昏', '夜'];

function refreshState() {
  const phase = PHASE_NAME[nearestPhase()];
  const wname = WX_PRESET[wxMode] ? WX_PRESET[wxMode].label : '自定';
  stEl.textContent = '缓急 ' + SPEED_NAME[speedIdx] + ' · 天色 ' + phase + ' ' + phaseName(dayTime) + ' · 天气 ' + wname;
}
function nearestPhase() {
  let bi = 0, bd = 9;
  PHASE_T.forEach((p, i) => { const d = Math.min(Math.abs(dayTime - p), 1 - Math.abs(dayTime - p)); if (d < bd) { bd = d; bi = i; } });
  return bi;
}

/* 点击交互 */
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let downPos = { x: 0, y: 0 };
renderer.domElement.addEventListener('pointerdown', (e) => { downPos.x = e.clientX; downPos.y = e.clientY; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (FP.on) return;                 // 第一人称下不做物件拾取
  if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
  ndc.x = (e.clientX / window.innerWidth) * 2 - 1;
  ndc.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(ndc, camera);
  const targets = INTERACT.map(o => o.g);
  const hits = raycaster.intersectObjects(targets, true);
  if (!hits.length) {
    // 场景物件
    const pH = raycaster.intersectObjects(PICK.map(o => o.obj), true);
    if (!pH.length) return;
    let o2 = pH[0].object;
    while (o2 && !PICK.find(o => o.obj === o2)) o2 = o2.parent;
    const hit2 = PICK.find(o => o.obj === o2);
    if (hit2) { onPickWorld(hit2, pH[0].point); }
    return;
  }
  let obj = hits[0].object;
  while (obj && !INTERACT.find(o => o.g === obj)) obj = obj.parent;
  const hit = INTERACT.find(o => o.g === obj);
  if (!hit) return;
  if (hit.kind === 'speed') {
    speedIdx = (speedIdx + 1) % 3;
    globalSpeed = SPEEDS[speedIdx];
  } else if (hit.kind === 'day') {
    const n = (nearestPhase() + 1) % 4;
    dayTime = PHASE_T[n];
    dayCycleOn = true;
  } else if (hit.kind === 'weather') {
    weatherIdx = (weatherIdx + 1) % 3;
    setWeather(['clear', 'mist', 'rain2'][weatherIdx]);
  }
  refreshState();
});

window.addEventListener('keydown', (e) => {
  if (window.__battleActive) {
    if (e.code === 'Escape') { e.preventDefault(); window.__exitBattle(); }
    return;
  }
  if (e.code === 'KeyB' && !introActive) { e.preventDefault(); window.__enterBattle(); return; }
  if (introActive) {                            // 开场中：任意跳过键
    if (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape') { e.preventDefault(); finishIntro(true); }
    return;
  }
  FKEY[e.code] = true;
  if (FP.on) {
    if (e.code === 'Escape') { exitFP(); return; }
    if (e.code === 'KeyV') {                  // 化身中再按 V：换一个身子（留在原地）
      const i = FP_ORDER.indexOf(FP.kind);
      enterFP(FP_ORDER[(i + 1) % FP_ORDER.length], false, true);
      return;
    }
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown'
      || e.code === 'ArrowLeft' || e.code === 'ArrowRight') e.preventDefault();
    return;
  }
  if (e.code === 'KeyV') {                      // V：依次化身
    const i = FP_ORDER.indexOf(FP.kind);
    enterFP(FP_ORDER[(i + 1) % FP_ORDER.length]);
    return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    setWeather(wxMode === 'rain3' ? 'clear' : 'rain3');
    refreshState();
  }
});
window.addEventListener('keyup', (e) => { FKEY[e.code] = false; });
window.addEventListener('blur', () => { for (const k in FKEY) FKEY[k] = false; });

/* ============================================================
   13b. 场景物件拾取 · 风致摇曳
   ============================================================ */
const PICK = [];
const PICK_MAT = new THREE.MeshBasicMaterial({
  transparent: true, opacity: 0, depthWrite: false, colorWrite: false
});
function pickBox(x, y, z, w, h, d, kind, label) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), PICK_MAT);
  mesh.position.set(x, y, z);
  scene.add(mesh);
  PICK.push({ obj: mesh, kind: kind, label: label });
  return mesh;
}
function pickObj(obj, kind, label) { PICK.push({ obj: obj, kind: kind, label: label }); return obj; }

/* 水面 */
pickObj(water, 'water', '江 河');
/* 竹林 / 树 / 旗 */
BAMBOO.forEach(g => pickObj(g, 'bamboo', '竹 林'));
SWAYS.forEach(o => { if (o.g.userData.kind === undefined && !PICK.find(pp => pp.obj === o.g)) pickObj(o.g, 'plant', '花 木'); });
/* 船 · 机械 */
pickObj(boatA, 'boat', '乌 篷 船');
pickObj(boatB, 'boat', '小 舟');
pickObj(wheelGroup, 'wheel', '水 车');
pickObj(millRotor, 'mill', '风 车');
/* 人物 */
PEOPLE.forEach(p => pickObj(p, 'person', '行 人'));
WALKERS.forEach(w => pickObj(w.g, 'person', '行 人'));
/* 建筑（不可见代理） */
pickBox(0.410, GY + 0.045, -0.180, 0.480, 0.115, 0.340, 'bldg', '夯 土 城 · 街 市');
pickBox(0.360, GY + 0.055, 0.005, 0.100, 0.100, 0.090, 'lamp', '城 门 灯');
pickBox(0.145, GY + 0.032, 0.145, 0.200, 0.095, 0.170, 'bldg', '临 河 客 栈');
pickBox(0.145, GY + 0.055, 0.190, 0.100, 0.060, 0.070, 'lamp', '客 栈 灯 笼');
pickBox(-0.315, GY + 0.098, -0.435, 0.150, 0.130, 0.150, 'bldg', '半 山 古 寺');
pickBox(0.630, GY + 0.090, -0.440, 0.170, 0.135, 0.150, 'bldg', '山 寨');
pickBox(0.615, GY + 0.040, 0.300, 0.110, 0.090, 0.110, 'bldg', '湖 心 亭');
pickBox(-0.100, GY + 0.035, 0.254, 0.080, 0.070, 0.240, 'bldg', '石 拱 桥');
pickBox(-0.700, GY + 0.035, 0.492, 0.090, 0.110, 0.090, 'bldg', '磨 坊');
pickBox(-0.290, GY + 0.014, 0.222, 0.130, 0.055, 0.080, 'bldg', '渡 口');
pickBox(-0.480, GY + 0.020, 0.470, 0.300, 0.055, 0.150, 'bldg', '村 落 农 田');

/* 交互状态 */
let boatAGo = true, boatBGo = true, wheelRun = true, millRun = true, lampsOn = true;
const BOW = new Map();          // 人物 → 作揖进度

function onPickWorld(hit, point) {
  switch (hit.kind) {
    case 'water': {
      const dep = clamp((WATER_Y - gridH(point.x, point.z)) / 0.040, 0, 1);
      if (dep > 0.03) {
        splash(point.x, point.z, 0.0026 + dep * 0.0012);
        addRing(point.x, point.z, 0.012, 0.55, 0.36);
        addRing(point.x, point.z, 0.020, 0.95, 0.20);
        showTip('投 石 入 水 · 波 生 涟 漪');
      } else {
        addRing(point.x, point.z, 0.010, 0.6, 0.22);
        showTip('浅 滩 无 波');
      }
      break;
    }
    case 'bamboo': {
      BAMBOO.forEach(g => {
        const o = SWAYS.find(x => x.g === g);
        if (o) o.pulse = 1.0;
      });
      showTip('风 过 竹 林 · 簌 簌 有 声');
      break;
    }
    case 'plant': {
      const o = SWAYS.find(x => x.g === hit.obj);
      if (o) o.pulse = 1.0;
      showTip('枝 叶 摇 动');
      break;
    }
    case 'boat': {
      if (hit.obj === boatA) { boatAGo = !boatAGo; showTip(boatAGo ? '乌 篷 船 · 解 缆 起 行' : '乌 篷 船 · 泊 岸'); }
      else { boatBGo = !boatBGo; showTip(boatBGo ? '小 舟 · 撑 篙 而 去' : '小 舟 · 系 于 埠 头'); }
      break;
    }
    case 'wheel': {
      wheelRun = !wheelRun;
      showTip(wheelRun ? '水 车 · 吱 呀 复 转' : '水 车 · 停');
      break;
    }
    case 'mill': {
      millRun = !millRun;
      showTip(millRun ? '风 车 · 迎 风 而 转' : '风 车 · 停');
      break;
    }
    case 'lamp': {
      lampsOn = !lampsOn;
      showTip(lampsOn ? '万 家 灯 火 · 明' : '万 家 灯 火 · 灭');
      break;
    }
    case 'person': {
      BOW.set(hit.obj, 1.0);
      showTip('行 人 作 揖');
      break;
    }
    default:
      showTip(hit.label || '—');
  }
}

/* 风：驱动所有可摆动组 */
function updateSway(t, dt) {
  const w = WX.wind;
  for (let i = 0; i < SWAYS.length; i++) {
    const s = SWAYS[i], g = s.g;
    if (s.pulse > 0) s.pulse = Math.max(0, s.pulse - dt * 1.5);
    const amp = (0.006 + w * 0.085) * s.k;
    const gust = 0.60 + 0.40 * Math.sin(t * 0.85 + s.ph) * Math.sin(t * 0.29 + s.ph * 1.7);
    const a = amp * gust + s.pulse * 0.11 * s.k;
    g.rotation.z = Math.sin(t * 1.65 + s.ph) * a + s.pulse * 0.05 * Math.sin(t * 11 + s.ph);
    g.rotation.x = Math.cos(t * 1.35 + s.ph * 1.3) * a * 0.65;
  }
}

/* ============================================================
   14. 动画
   ============================================================ */
/* 等距路径取点（预计算段长，避免每帧重算） */
function prepPath(pts) {
  const segs = []; let L = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    segs.push(d); L += d;
  }
  return { pts, segs, L };
}
function posOnPath(pp, u) {
  let d = clamp(u, 0, 1) * pp.L, i = 0;
  while (i < pp.segs.length - 1 && d > pp.segs[i]) { d -= pp.segs[i]; i++; }
  const t = pp.segs[i] ? d / pp.segs[i] : 0;
  const a = pp.pts[i], b = pp.pts[i + 1];
  return { x: lerp(a[0], b[0], t), z: lerp(a[1], b[1], t), dx: b[0] - a[0], dz: b[1] - a[1] };
}
const PPA = prepPath(boatPathA), PPB = prepPath(boatPathB);

/* ============================================================
   水面驱动：风浪强度 / 涟漪生成 / 浮萍起伏
   ============================================================ */
let rainRipT = 0, wheelRipT = 0, fallRipT = 0;
function updateWater(t, dt) {
  WU.uTime.value = t;
  const wind = WX.wind, rain = WX.rain;
  // 风向缓慢偏转
  const wa = 0.45 + Math.sin(t * 0.043) * 0.70 + wind * 0.25;
  WU.uWind.value.set(Math.cos(wa), Math.sin(wa));
  WU.uAmp.value = 0.0015 * waveScale * (0.50 + wind * 1.80 + rain * 0.60);
  WU.uDetail.value = (0.00030 + wind * 0.00060 + rain * 0.00030) * (0.40 + waveScale * 0.90);
  WU.uFoam.value = 0.40 + wind * 0.34 + rain * 0.22;
  WU.uRain.value = rain;
  WU.uRipSpeed.value = 0.118 + wind * 0.020;

  // 过期涟漪回收
  const arr = WU.uRip.value;
  for (let i = 0; i < RIPN; i++) if (arr[i].w > 0 && t - arr[i].z > 6.5) arr[i].w = 0;

  // 雨打江面
  if (rain > 0.04) {
    rainRipT += dt * (5 + rain * 22) * (0.6 + globalSpeed * 0.4);
    let guard = 0;
    while (rainRipT >= 1 && guard++ < 6) {
      rainRipT -= 1;
      const x = rr(SITE.x0, SITE.x1), z = rr(SITE.z0, SITE.z1);
      if (gridH(x, z) < WATER_Y - 0.006) spawnRipple(x, z, 0.0007 + rain * 0.0010, 0);
    }
  } else rainRipT = 0;

  // 水车拨水
  if (wheelRun) {
    wheelRipT += dt * (0.6 + globalSpeed * 0.5);
    if (wheelRipT > 0.85) { wheelRipT = 0; spawnRipple(0.208 + rr(-0.01, 0.01), 0.212, 0.0013, 0); }
  }
  // 瀑布落潭
  fallRipT += dt;
  if (fallRipT > 1.25) { fallRipT = 0; spawnRipple(-0.665 + rr(-0.022, 0.022), -0.295 + rr(-0.022, 0.022), 0.0016, 0); }

  // 浮萍 / 荷叶随波起伏
  for (let i = 0; i < FLOATERS.length; i++) {
    const f = FLOATERS[i];
    const h = waveHeightAt(f.x, f.z);
    f.g.position.set(f.x, WATER_Y + h + 0.0006, f.z);
    const hx = waveHeightAt(f.x + 0.010, f.z), hz = waveHeightAt(f.x, f.z + 0.010);
    f.g.rotation.x = -(hz - h) * 3.0;
    f.g.rotation.z = -(hx - h) * 3.0;
    f.g.rotation.y += f.sp * dt + Math.sin(t * 0.7 + f.ph) * dt * 0.10;
  }
}

function updateBoats(t, dt) {
  const sp = globalSpeed * (1 + windNow * 0.55);
  // 船 A：渡口 ↔ 湖心岛（到岸缓停）
  boatAU += dt * 0.30 * sp * (boatAGo ? 1 : 0);
  const uA = 0.5 - 0.5 * Math.cos(boatAU);
  const a = posOnPath(PPA, uA);
  const wA = waveHeightAt(a.x, a.z);
  boatA.position.set(a.x, WATER_Y + wA + 0.0008, a.z);
  const headA = Math.atan2(a.dx, a.dz);
  boatA.rotation.y = lerp(boatA.rotation.y, headA, 0.06);
  // 随浪起伏：前后 / 左右取样定倾角
  {
    const sx = Math.sin(headA), cx = Math.cos(headA);
    const hf = waveHeightAt(a.x + sx * 0.034, a.z + cx * 0.034);
    const hb = waveHeightAt(a.x - sx * 0.034, a.z - cx * 0.034);
    const hl = waveHeightAt(a.x + cx * 0.014, a.z - sx * 0.014);
    const hr = waveHeightAt(a.x - cx * 0.014, a.z + sx * 0.014);
    boatA.rotation.x = (hb - hf) * 2.6 + Math.sin(t * 1.05) * 0.012;
    boatA.rotation.z = (hr - hl) * 3.2 + Math.sin(t * 1.3) * 0.020;
  }
  boatA.userData.oar.rotation.y = Math.sin(t * 2.6) * 0.38;

  // 船 B：客栈埠头附近摆渡
  boatBU += dt * 0.46 * sp * (boatBGo ? 1 : 0);
  const uB = 0.5 - 0.5 * Math.cos(boatBU);
  const b = posOnPath(PPB, uB);
  const wB = waveHeightAt(b.x, b.z);
  boatB.position.set(b.x, WATER_Y + wB + 0.0006, b.z);
  const headB = Math.atan2(b.dx, b.dz);
  boatB.rotation.y = lerp(boatB.rotation.y, headB, 0.06);
  {
    const sx = Math.sin(headB), cx = Math.cos(headB);
    const hf = waveHeightAt(b.x + sx * 0.026, b.z + cx * 0.026);
    const hb = waveHeightAt(b.x - sx * 0.026, b.z - cx * 0.026);
    const hl = waveHeightAt(b.x + cx * 0.012, b.z - sx * 0.012);
    const hr = waveHeightAt(b.x - cx * 0.012, b.z + sx * 0.012);
    boatB.rotation.x = (hb - hf) * 2.4 + Math.sin(t * 1.35 + 0.4) * 0.014;
    boatB.rotation.z = (hr - hl) * 3.0 + Math.sin(t * 1.7 + 0.5) * 0.024;
  }
  boatB.userData.oar.rotation.y = Math.sin(t * 3.1 + 0.7) * 0.30;

  // 尾迹：泡沫圈 + 真实尾波
  boatA.userData.ringT = (boatA.userData.ringT || 0) + dt;
  if (boatA.userData.ringT > 0.75 && boatAGo) {
    boatA.userData.ringT = 0;
    const wx = boatA.position.x - Math.sin(boatA.rotation.y) * 0.042;
    const wz = boatA.position.z - Math.cos(boatA.rotation.y) * 0.042;
    addRing(wx, wz, 0.013, 1.5, 0.26);
    spawnRipple(wx, wz, 0.0011 + windNow * 0.0008, 0);
  }
  boatB.userData.ringT = (boatB.userData.ringT || 0) + dt;
  if (boatB.userData.ringT > 1.1 && boatBGo) {
    boatB.userData.ringT = 0;
    const wx2 = boatB.position.x - Math.sin(boatB.rotation.y) * 0.032;
    const wz2 = boatB.position.z - Math.cos(boatB.rotation.y) * 0.032;
    addRing(wx2, wz2, 0.011, 1.5, 0.22);
    spawnRipple(wx2, wz2, 0.0009 + windNow * 0.0006, 0);
  }
  // 涟漪衰减
  for (let i = RINGS.length - 1; i >= 0; i--) {
    const r = RINGS[i];
    r.userData.life += dt;
    const k = r.userData.life / r.userData.max;
    r.scale.setScalar(r.userData.s0 * (1 + k * 5.5));
    r.material.opacity = Math.max(0, r.userData.op * (1 - k));
    r.position.y = WATER_Y + waveHeightAt(r.position.x, r.position.z) + 0.0009;
    if (k >= 1) { scene.remove(r); r.geometry.dispose(); r.material.dispose(); RINGS.splice(i, 1); }
  }
}

function updateWheel(t, dt) {
  if (wheelRun) {
    wheelGroup.rotation.x += dt * 0.012 * 60 * globalSpeed * (1 + windNow * 0.30) * (1 + WX.rain * 0.35);
    wheelGroup.userData.splash = (wheelGroup.userData.splash || 0) + dt * 0.6 * globalSpeed;
  }
}

function updatePeople(t, dt) {
  WALKERS.forEach((w, i) => {
    w.u += dt * w.sp * globalSpeed;
    let u = w.u % 2; const back = u > 1; u = back ? 2 - u : u;
    const p = pathAt(w, u);
    const x = p.x, z = p.z;
    const y = w.yf ? w.yf(x, z) : gY(x, z);
    w.g.position.set(x, y, z);
    const head = Math.atan2(p.dx, p.dz) + (back ? Math.PI : 0);
    w.g.rotation.y = lerp(w.g.rotation.y, head, 0.15);
    const ph = t * 7.5 + i;
    const sw = Math.sin(ph);
    const ud = w.g.userData;
    ud.legL.rotation.x = sw * 0.55;
    ud.legR.rotation.x = -sw * 0.55;
    ud.armL.rotation.x = -sw * 0.42;
    ud.armR.rotation.x = sw * 0.42;
    w.g.position.y = y + Math.abs(Math.cos(ph)) * 0.0007;
  });
  // 切磋
  FIGHTERS.forEach((f) => {
    const ph = t * 0.9 + f.ph;
    const s = Math.sin(ph);
    f.g.position.set(f.base.x + Math.cos(ph) * 0.005, f.base.y, f.base.z + Math.sin(ph) * 0.004);
    f.g.userData.armL.rotation.x = -0.5 - s * 0.7;
    f.g.userData.armR.rotation.x = -0.35 + s * 0.9;
    f.g.userData.torso.rotation.y = s * 0.12;
    f.g.rotation.y = f.rot + s * 0.15;
  });
  // 站立微动
  PEOPLE.forEach((p, i) => {
    p.rotation.y = p.userData.rot0 + Math.sin(t * 0.6 + i) * 0.05;
    p.userData.armL.rotation.x = Math.sin(t * 0.9 + i * 0.7) * 0.08;
  });
  // 作揖（点击触发）
  if (BOW.size) {
    BOW.forEach((v, g) => {
      const nv = v - dt * 0.55;
      if (nv <= 0) {
        BOW.delete(g);
        if (g.userData.torso) g.userData.torso.rotation.x = 0;
        if (g.userData.armL) g.userData.armL.rotation.x = 0;
        if (g.userData.armR) g.userData.armR.rotation.x = 0;
        return;
      }
      BOW.set(g, nv);
      const k = Math.sin(clamp(nv, 0, 1) * Math.PI) * 0.9;
      if (g.userData.torso) g.userData.torso.rotation.x = k * 0.55;
      if (g.userData.armL) g.userData.armL.rotation.x = -k * 0.9;
      if (g.userData.armR) g.userData.armR.rotation.x = -k * 0.9;
    });
  }
}

function updateParticles(t, dt, rainOn) {
  // 雾
  const mp = mistGeo.attributes.position.array;
  for (let i = 0; i < MIST_N; i++) {
    mp[i * 3] += Math.sin(t * 0.30 + mistSeed[i * 3 + 1]) * mistSeed[i * 3 + 2] * dt * 3.0;
    mp[i * 3 + 2] += Math.cos(t * 0.24 + mistSeed[i * 3 + 1] * 1.7) * mistSeed[i * 3 + 2] * dt * 2.4;
    if (mp[i * 3] > SITE.x1) mp[i * 3] = SITE.x0;
    if (mp[i * 3] < SITE.x0) mp[i * 3] = SITE.x1;
    if (mp[i * 3 + 2] > SITE.z1) mp[i * 3 + 2] = SITE.z0;
    if (mp[i * 3 + 2] < SITE.z0) mp[i * 3 + 2] = SITE.z1;
  }
  mistGeo.attributes.position.needsUpdate = true;
  mistMat.opacity = lerp(mistMat.opacity, (0.050 + 0.035 * lampW) * mistLevel * (rainOn ? 1.4 : 1), 0.03);
  mistMat.size = 0.080 + mistLevel * 0.02;

  // 落花
  const pp = petGeo.attributes.position.array;
  for (let i = 0; i < PET_N; i++) {
    const v = petVel[i];
    pp[i * 3 + 1] -= v.vy * dt * (1 + globalSpeed * 0.2);
    pp[i * 3] += Math.sin(t * 1.4 + v.ph) * v.sw * dt * 0.012;
    pp[i * 3 + 2] += Math.cos(t * 1.1 + v.ph) * v.sw * dt * 0.010;
    const g0 = gY(pp[i * 3], pp[i * 3 + 2]);
    if (pp[i * 3 + 1] < g0) {
      const x = rr(SITE.x0 + 0.05, SITE.x1 - 0.05), z = rr(SITE.z0 + 0.05, SITE.z1 - 0.05);
      pp[i * 3] = x; pp[i * 3 + 1] = gY(x, z) + rr(0.10, 0.22); pp[i * 3 + 2] = z;
    }
  }
  petGeo.attributes.position.needsUpdate = true;

  // 火星
  const sp2 = sparkGeo.attributes.position.array;
  for (let i = 0; i < SPARK_N; i++) {
    const v = sparkVel[i];
    v.life += dt * 1.6;
    if (v.life > 1) {
      v.life = 0;
      sp2[i * 3] = FORGE.x; sp2[i * 3 + 1] = FORGE.y; sp2[i * 3 + 2] = FORGE.z;
      v.x = rr(-0.05, 0.05); v.y = rr(0.02, 0.09); v.z = rr(-0.05, 0.05);
    }
    sp2[i * 3] += v.x * dt * 0.12;
    sp2[i * 3 + 1] += v.y * dt * 0.35;
    sp2[i * 3 + 2] += v.z * dt * 0.12;
  }
  sparkGeo.attributes.position.needsUpdate = true;

  // 烟
  const sk = smokeGeo.attributes.position.array;
  for (let k = 0; k < smokeP.length; k++) {
    const o = smokeP[k];
    o.u += dt * o.sp * 0.35;
    if (o.u > 1) o.u = 0;
    const h = o.u * 0.075;
    sk[k * 3] = o.src.x + Math.sin(t * 0.8 + o.ph) * o.u * 0.014 + o.u * 0.014;
    sk[k * 3 + 1] = o.src.y + h;
    sk[k * 3 + 2] = o.src.z + Math.cos(t * 0.6 + o.ph) * o.u * 0.010;
  }
  smokeGeo.attributes.position.needsUpdate = true;
  smokeMat.opacity = (0.05 + 0.05 * lampW) * mistLevel;

  // 雨（强度决定条数与斜度）
  rainAmt = lerp(rainAmt, rainTarget, 1 - Math.pow(0.0015, dt));
  rainMat.opacity = rainAmt * 0.46;
  if (rainAmt < 0.008) {
    rainLines.visible = false;
  } else {
    rainLines.visible = true;
    rainGeo.setDrawRange(0, Math.floor(RAIN_N * (0.18 + rainAmt * 0.82)) * 2);
    const rp = rainGeo.attributes.position.array;
    const fall = (0.42 + rainAmt * 0.55) * dt * (1 + globalSpeed * 0.15);
    const slant = WX.wind * 0.075;                 // 风把雨吹斜
    const len = 0.022 + rainAmt * 0.030;           // 雨越大线越长
    const n = Math.floor(RAIN_N * (0.18 + rainAmt * 0.82));
    let splBudget = 5;                         // 每帧最多几朵水花
    for (let i = 0; i < n; i++) {
      const v = rainV[i];
      let y = rp[i * 6 + 1] - fall * v.sp;
      let x = rp[i * 6] + slant * dt * 8;
      if (x > SITE.x1) x = SITE.x0;
      const g0 = gY(x, rp[i * 6 + 2]);         // 按真实地形/水面落地
      if (y < g0) {
        if (splBudget > 0 && RND() < 0.30) {
          splBudget--;
          // 落在水里 → 水花开在水面；落在地上 → 开在地面
          spawnSplash(x, g0 < WATER_Y ? WATER_Y : g0, rp[i * 6 + 2], g0 < WATER_Y - 0.002);
        }
        y = GY + rr(0.20, 0.32);
        const nx = rr(SITE.x0, SITE.x1), nz = rr(SITE.z0, SITE.z1);
        rp[i * 6] = nx; rp[i * 6 + 2] = nz; x = nx;
      }
      rp[i * 6] = x;
      rp[i * 6 + 1] = y;
      rp[i * 6 + 3] = x - slant;
      rp[i * 6 + 4] = y - len * v.len;
      rp[i * 6 + 5] = rp[i * 6 + 2];
    }
    rainGeo.attributes.position.needsUpdate = true;
  }
}

/* 雪 */
function updateSnow(t, dt) {
  const a = WX.snow;
  snowMat.opacity = lerp(snowMat.opacity, a * 0.95, 0.04);
  snowFall.visible = a > 0.02;
  if (!snowFall.visible) return;
  snowGeo.setDrawRange(0, Math.floor(SNOW_N * (0.15 + a * 0.85)));
  const sp = snowGeo.attributes.position.array;
  const n = Math.floor(SNOW_N * (0.15 + a * 0.85));
  const drift = WX.wind * 0.16;                // 风把雪卷着走
  for (let i = 0; i < n; i++) {
    const v = snowV[i];
    sp[i * 3 + 1] -= v.vy * dt * (0.55 + a * 0.75) * (1 + globalSpeed * 0.2);
    sp[i * 3] += Math.sin(t * 0.9 + v.ph) * v.sw * dt * 0.032 + drift * dt;
    sp[i * 3 + 2] += Math.cos(t * 0.7 + v.ph) * v.sw * dt * 0.022;
    if (sp[i * 3] > SITE.x1) sp[i * 3] = SITE.x0;
    const g0 = gY(sp[i * 3], sp[i * 3 + 2]);
    if (sp[i * 3 + 1] < g0) {
      const x = rr(SITE.x0, SITE.x1), z = rr(SITE.z0, SITE.z1);
      sp[i * 3] = x; sp[i * 3 + 1] = GY + rr(0.22, 0.34); sp[i * 3 + 2] = z;
    }
  }
  snowGeo.attributes.position.needsUpdate = true;
}

/* 沙尘暴 */
function updateDust(t, dt) {
  const a = WX.dust;
  dustMat.opacity = lerp(dustMat.opacity, a * 0.55, 0.05);
  dustStorm.visible = a > 0.02;
  if (!dustStorm.visible) return;
  dustGeo.setDrawRange(0, Math.floor(DUST_N * (0.2 + a * 0.8)));
  const dp = dustGeo.attributes.position.array;
  const n = Math.floor(DUST_N * (0.2 + a * 0.8));
  const adv = (0.22 + WX.wind * 0.9) * dt * (1 + globalSpeed * 0.2);
  for (let i = 0; i < n; i++) {
    const v = dustV[i];
    dp[i * 3] += v.sp * adv * 2.4;
    dp[i * 3 + 1] += Math.sin(t * 2.2 + v.ph) * v.am * dt * 6;
    dp[i * 3 + 2] += Math.cos(t * 1.5 + v.ph) * v.am * dt * 3.2;
    if (dp[i * 3] > SITE.x1) {
      dp[i * 3] = SITE.x0;
      dp[i * 3 + 2] = rr(SITE.z0, SITE.z1);
      dp[i * 3 + 1] = GY + rr(0.004, 0.20);
    }
    const gy0 = gY(dp[i * 3], dp[i * 3 + 2]);
    if (dp[i * 3 + 1] < gy0 + 0.004) dp[i * 3 + 1] = gy0 + rr(0.004, 0.10);
    if (dp[i * 3 + 1] > GY + 0.26) dp[i * 3 + 1] = GY + 0.26;
  }
  dustGeo.attributes.position.needsUpdate = true;
}

/* 主循环 */
const fpsEl = document.getElementById('fps');
let last = performance.now(), acc = 0, frames = 0, tt = 0;
let renderFrames = 0;                       // 累计渲染帧数（供抓帧/诊断用）

function animate() {
  requestAnimationFrame(animate);
  if (window.__battleActive) { last = performance.now(); return; }
  const now = performance.now();
  let dt = (now - last) / 1000;
  last = now;
  dt = Math.min(dt, 0.05);
  tt += dt;

  boltNow = updateThunder(dt);
  applyWeather(dt);
  if (dayCycleOn) dayTime = (dayTime + dt / DAY_LEN) % 1;
  applyDay(dayTime);

  updateWater(tt, dt);
  updateBoats(tt, dt);
  updateWheel(tt, dt);
  updatePeople(tt, dt);
  updateParticles(tt, dt, rainOn);
  updateSnow(tt, dt);
  updateDust(tt, dt);
  updateSplash(dt);
  updateVeils(tt, dt);
  updateNear(tt, dt);
  updateSway(tt, dt);
  updateIntro(dt);

  if (frames % 30 === 0) refreshState();
  // 自动流转时同步时刻滑块
  if (dayCycleOn && (frames % 12 === 0)) {
    const el = document.getElementById('sTime'), v = document.getElementById('vTime');
    if (el && document.activeElement !== el) { el.value = Math.round(dayTime * 1000); if (v) v.textContent = phaseName(dayTime); }
  }

  // 飞鸟
  BIRDS.forEach((b, i) => {
    const a = tt * b.sp + b.ph;
    b.g.position.set(-0.10 + Math.cos(a) * b.r, GY + b.h + Math.sin(tt * 0.9 + b.ph) * 0.012, -0.30 + Math.sin(a) * b.r * 0.7);
    b.g.rotation.y = -a + Math.PI / 2;
    const f = Math.sin(tt * 6.5 + b.ph) * 0.55;
    b.wl.rotation.z = f; b.wr.rotation.z = -f;
  });
  // 风车
  if (millRun) millRotor.rotation.z -= dt * 0.55 * globalSpeed * (1 + windNow * 1.8) * (rainOn ? 1.4 : 1);
  // 锻锤
  const ha = Math.sin(tt * 3.4 * globalSpeed);
  hammerPivot.rotation.z = 0.55 + Math.max(0, ha) * 0.95;
  // 索道吊篮
  {
    const A = cableBasket.userData.A, B = cableBasket.userData.B;
    const k = 0.5 - 0.5 * Math.cos(tt * 0.55 * globalSpeed);
    const p = A.clone().lerp(B, k);
    p.y -= Math.sin(k * Math.PI) * 0.012;
    cableBasket.position.set(p.x, p.y - 0.012, p.z);
    cableBasket.rotation.y = Math.atan2(B.x - A.x, B.z - A.z);
  }
  // 瀑布纹理滚动（offset.y 递增 → 图案下移 → 水从上往下流）
  if (fallTex) fallTex.offset.y += dt * 0.9;
  // 水车溅光
  wheelGroup.rotation.x += 0.0;

  // 相机
  if (FP.on) {
    try {
      updateFP(tt, dt);
      fpUnderwater();                        // 水下：青绿染色 + 浓雾
    } catch (err) {                      // 异常自保护：退回沙盘视角
      FP.on = false; FP.lock = false;
      fpHud.classList.remove('on'); fpDot.classList.remove('on');
      camera.rotation.order = 'XYZ';
      if (FP.save) { camera.fov = FP.save.fov; camera.updateProjectionMatrix(); }
      if (window.console) console.warn('FP error', err);
    }
  } else {
    idle += dt;
    if (!dragging && idle > 6.0) azT += dt * 0.045;
    camAz = lerp(camAz, azT, 0.10);
    camEl = lerp(camEl, elT, 0.10);
    camDist = lerp(camDist, distT, 0.10);
    camera.position.set(
      camTarget.x + Math.sin(camAz) * Math.cos(camEl) * camDist,
      camTarget.y + Math.sin(camEl) * camDist,
      camTarget.z + Math.cos(camAz) * Math.cos(camEl) * camDist
    );
    camera.lookAt(camTarget);
  }

  inkPass.uniforms.uTime.value = tt;
  /* v81：花迹随风已删除，这两个 uniform 仅为兼容占位（着色器不再声明） */
  stylePass.uniforms.uWgTime.value = tt;
  stylePass.uniforms.uWgRain.value = WX.rain;
  stylePass.uniforms.uWgWind.value.set(WX.wind, WX.wind * 0.42);
  if (wgVoxStyleTrans){
    const k = Math.min(1, (performance.now() - wgVoxStyleTrans) / 520);
    stylePass.uniforms.uMix.value = k;
    if (k >= 1){
      stylePass.uniforms.uStyleA.value = stylePass.uniforms.uStyleB.value;
      stylePass.uniforms.uMix.value = 0; wgVoxStyleTrans = 0;
    }
  }
  composer.render();
  renderFrames++;
  if (window.__snapTag && !window.__snapped) {
    if (renderFrames <= 3 || renderFrames % 10 === 0) {
      try { fetch('http://127.0.0.1:8765/r', { method: 'POST', body: 'RF=' + renderFrames + ' tt=' + tt.toFixed(2) }).catch(() => { }); } catch (e) { }
    }
    if (renderFrames >= 3) { window.__snapped = true; SNAP_REQ = 'post'; }
  }
  if (SNAP_REQ) {
    const mode = SNAP_REQ; SNAP_REQ = false;
    const src = renderer.domElement;
    const c = document.createElement('canvas');
    c.width = 720; c.height = Math.round(720 * src.height / src.width);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/png');
    if (mode === 'post') {
      const rp = m => { try { fetch('http://127.0.0.1:8765/r', { method: 'POST', body: m }).catch(() => { }); } catch (e) { } };
      fetch('http://127.0.0.1:8765/shot?tag=' + (window.__snapTag || 'snap'), { method: 'POST', body: url })
        .then(() => rp('SHOT_OK len=' + url.length)).catch(e => rp('SHOT_FAIL ' + e.message + ' len=' + url.length));
    } else {
      let d = document.getElementById('snapout');
      if (!d) { d = document.createElement('div'); d.id = 'snapout'; d.style.display = 'none'; document.body.appendChild(d); }
      d.textContent = url.split(',')[1];
    }
  }

  frames++; acc += dt;
  if (acc > 0.5) { fpsEl.textContent = Math.round(frames / acc) + ' FPS'; frames = 0; acc = 0; }
}
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  updateComposerSize();
});

/* 闪烁诊断：同一相机位置连续两帧的像素差异（定位 z-fighting / 纸纹 / 阴影） */
if (location.hash.indexOf('flickchk') >= 0) {
  setTimeout(() => {
    const rp = m => { try { fetch('http://127.0.0.1:8765/r', { method: 'POST', body: m }).catch(() => { }); } catch (e) { } };
    try {
      const gl = renderer.getContext();
      const w = renderer.domElement.width, h = renderer.domElement.height;
      const grab = () => {
        composer.render();
        const p = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, p);
        return p;
      };
      const cmp = (a, b) => {
        let n = 0, mx = 0, sum = 0;
        for (let i = 0; i < a.length; i += 4) {
          const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
          if (d > 12) n++;
          if (d > mx) mx = d;
          sum += d;
        }
        return 'diffPx=' + n + '/' + (a.length / 4) + ' max=' + mx + ' avg=' + (sum / (a.length / 4)).toFixed(3);
      };
      const out = [];
      inkPass.uniforms.uTime.value = 0;
      let a = grab(), b = grab();
      out.push('FLICK base ' + cmp(a, b) + ' size=' + w + 'x' + h);
      const gs = inkPass.uniforms.uGrain.value;
      inkPass.uniforms.uGrain.value = 0;
      a = grab(); b = grab();
      out.push('FLICK nograin ' + cmp(a, b));
      const cs = sun.castShadow; sun.castShadow = false;
      a = grab(); b = grab();
      out.push('FLICK noshadow ' + cmp(a, b));
      sun.castShadow = cs; inkPass.uniforms.uGrain.value = gs;
      // 时间推进（纸纹换种）：反映纸纹颗粒闪烁幅度
      inkPass.uniforms.uTime.value = 0; a = grab();
      inkPass.uniforms.uTime.value = 0.13; b = grab();
      out.push('FLICK timeShift ' + cmp(a, b));
      // 相机微移 0.05mm：视差几乎为零，若仍有跳变像素则是深度冲突
      inkPass.uniforms.uTime.value = 0;
      const cp = camera.position.clone(), ct = camTarget.clone();
      a = grab();
      camera.position.x += 0.00005; camTarget.x += 0.00005; camera.lookAt(camTarget); camera.updateMatrixWorld(true);
      b = grab();
      out.push('FLICK camShift ' + cmp(a, b));
      camera.position.copy(cp); camTarget.copy(ct); camera.lookAt(camTarget); camera.updateMatrixWorld(true);
      sun.castShadow = false;
      a = grab();
      camera.position.x += 0.00005; camTarget.x += 0.00005; camera.lookAt(camTarget); camera.updateMatrixWorld(true);
      b = grab();
      out.push('FLICK camShiftNoShadow ' + cmp(a, b));
      camera.position.copy(cp); camTarget.copy(ct); camera.lookAt(camTarget); camera.updateMatrixWorld(true);
      sun.castShadow = cs;
      rp(out.join(' | '));
    } catch (e) { rp('FLICK ERR ' + (e.message || e)); }
  }, 300);
}

/* 深度冲突诊断：列出所有共面重叠的体素面对 */
if (location.hash.indexOf('zdiag') >= 0) {
  setTimeout(() => {
    const rp = m => { try { fetch('http://127.0.0.1:8765/r', { method: 'POST', body: m }).catch(() => { }); } catch (e) { } };
    try {
      const vm = scene.getObjectByName('voxels');
      const mt = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      const B = [];
      for (let i = 0; i < vm.count; i++) {
        vm.getMatrixAt(i, mt); mt.decompose(p, q, s);
        const yaw = 2 * Math.atan2(q.y, q.w), co = Math.abs(Math.cos(yaw)), si = Math.abs(Math.sin(yaw));
        const hx = (s.x * co + s.z * si) / 2, hz = (s.x * si + s.z * co) / 2;
        B.push({ i, x0: p.x - hx, x1: p.x + hx, y0: p.y - s.y / 2, y1: p.y + s.y / 2, z0: p.z - hz, z1: p.z + hz });
      }
      const CELL = 0.01, HASH = new Map();
      B.forEach((b, idx) => {
        for (let ix = Math.floor(b.x0 / CELL); ix <= Math.floor(b.x1 / CELL); ix++)
          for (let iz = Math.floor(b.z0 / CELL); iz <= Math.floor(b.z1 / CELL); iz++) {
            const k = ix + ',' + iz; let a = HASH.get(k); if (!a) { a = []; HASH.set(k, a); } a.push(idx);
          }
      });
      const seen = new Set(), pairs = []; let total = 0; const EPS = 0.00008, clusterAll = {};
      HASH.forEach(idxs => {
        for (let a = 0; a < idxs.length; a++) for (let b = a + 1; b < idxs.length; b++) {
          const i = idxs[a], j = idxs[b], key = i < j ? i + '_' + j : j + '_' + i;
          if (seen.has(key)) continue; seen.add(key);
          const A = B[i], C = B[j];
          if (Math.min(A.x1, C.x1) - Math.max(A.x0, C.x0) < 0.0004) continue;
          if (Math.min(A.y1, C.y1) - Math.max(A.y0, C.y0) < 0.0004) continue;
          if (Math.min(A.z1, C.z1) - Math.max(A.z0, C.z0) < 0.0004) continue;
          for (const ax of ['x', 'y', 'z']) {
            const others = ['x', 'y', 'z'].filter(k => k !== ax);
            const ov = others.every(k => Math.min(A[k + '1'], C[k + '1']) - Math.max(A[k + '0'], C[k + '0']) > 0.0004);
            if (!ov) continue;
            for (const sd of ['0', '1']) if (Math.abs(A[ax + sd] - C[ax + sd]) < EPS) {
              total++;
              const mx = (A.x0 + A.x1) / 2, mz = (A.z0 + A.z1) / 2;
              const ck = Math.round(mx * 50) / 50 + ',' + Math.round(mz * 50) / 50;
              clusterAll[ck] = (clusterAll[ck] || 0) + 1;
              if (pairs.length < 60) pairs.push({ ax, sd, v: A[ax + sd], x: mx, y: (A.y0 + A.y1) / 2, z: mz, i, j });
              break;
            }
          }
        }
      });
      const cluster = {}; pairs.forEach(o => { const k = Math.round(o.x * 50) / 50 + ',' + Math.round(o.z * 50) / 50; cluster[k] = (cluster[k] || 0) + 1; });
      const out = ['ZDIAG instances=' + vm.count + ' cofacePairs=' + total + ' sample=' + pairs.length];
      pairs.slice(0, 46).forEach(o => out.push('  ' + o.ax + o.sd + ' v=' + o.v.toFixed(5) + ' @x=' + o.x.toFixed(3) + ' y=' + o.y.toFixed(4) + ' z=' + o.z.toFixed(3) + ' ids=' + o.i + '/' + o.j));
      out.push('clusters(sample) ' + JSON.stringify(cluster));
      const top = Object.keys(clusterAll).sort((a, b) => clusterAll[b] - clusterAll[a]).slice(0, 30);
      out.push('ALL_TOP ' + top.map(k => k + ':' + clusterAll[k]).join(' '));
      rp(out.join('\n'));
    } catch (e) { rp('ZDIAG ERR ' + (e.message || e)); }
  }, 250);
}

/* hash 调试 */
['clear','cloudy','mist','rain1','rain2','rain3','storm','snow','dust'].forEach(k => {
  if (location.hash.indexOf(k) >= 0) {
    setWeather(k, true);
    WX.rain = WX_TARGET.rain; WX.snow = WX_TARGET.snow; WX.dust = WX_TARGET.dust;
    WX.fog = WX_TARGET.fog; WX.wind = WX_TARGET.wind;
  }
});
if (location.hash.indexOf('night') >= 0) { dayTime = 0.68; dayCycleOn = false; }
if (location.hash.indexOf('dusk') >= 0) { dayTime = 0.50; dayCycleOn = false; }
if (location.hash.indexOf('dawn') >= 0) { dayTime = 0.02; dayCycleOn = false; }
if (location.hash.indexOf('noon') >= 0) { dayTime = 0.22; dayCycleOn = false; }
if (location.hash.indexOf('wide') >= 0) { camDist = distT = 2.9; }
if (location.hash.indexOf('inn') >= 0) { camTarget.set(0.150, GY + 0.020, 0.225); camDist = distT = 0.30; camEl = elT = 0.42; camAz = azT = 1.62; }
if (location.hash.indexOf('lake') >= 0) { camTarget.set(0.60, GY + 0.02, 0.29); camDist = distT = 0.62; camEl = elT = 0.62; camAz = azT = 1.2; }
if (location.hash.indexOf('river') >= 0) { camTarget.set(-0.05, GY + 0.02, 0.25); camDist = distT = 0.70; camEl = elT = 0.72; camAz = azT = 0.1; }
if (location.hash.indexOf('top') >= 0) { camEl = elT = 1.44; camDist = distT = 2.6; }
if (location.hash.indexOf('fallview') >= 0) { camTarget.set(-0.665, GY + 0.085, -0.350); camDist = distT = 0.42; camEl = elT = 0.30; camAz = azT = 0.35; }
if (location.hash.indexOf('porter') >= 0) { camTarget.set(-0.262, GY + 0.026, 0.356); camDist = distT = 0.13; camEl = elT = 0.18; camAz = azT = 0; }
if (location.hash.indexOf('bridgeview') >= 0) { camTarget.set(-0.100, GY + 0.024, 0.254); camDist = distT = 0.40; camEl = elT = 0.14; camAz = azT = 1.36; }
if (location.hash.indexOf('detailcity') >= 0) { camTarget.set(0.300, GY + 0.028, -0.190); camDist = distT = 0.24; camEl = elT = 0.34; camAz = azT = 0.65; }
if (location.hash.indexOf('detailold') >= 0) { camTarget.set(-0.320, GY + 0.085, -0.420); camDist = distT = 0.32; camEl = elT = 0.30; camAz = azT = 0.85; }
if (location.hash.indexOf('detailsouth') >= 0) { camTarget.set(0.625, GY + 0.078, -0.435); camDist = distT = 0.30; camEl = elT = 0.32; camAz = azT = 2.35; }
if (location.hash.indexOf('detailmill') >= 0) { camTarget.set(-0.700, GY + 0.040, 0.492); camDist = distT = 0.28; camEl = elT = 0.28; camAz = azT = 2.10; }
if (location.hash.indexOf('detailwheel') >= 0) { camTarget.set(0.200, GY + 0.010, 0.208); camDist = distT = 0.17; camEl = elT = 0.30; camAz = azT = 1.45; }
if (location.hash.indexOf('detailground') >= 0) { camTarget.set(0.480, GY + 0.004, 0.410); camDist = distT = 0.20; camEl = elT = 0.50; camAz = azT = 0.30; }
if (location.hash.indexOf('fpman') >= 0) enterFP('man', true);
if (location.hash.indexOf('street') >= 0) { enterFP('man', true); FP.pos.set(0.360, gY(0.360, -0.150) + FP_KINDS.man.eye, -0.150); FP.yaw = 0; }
if (location.hash.indexOf('fpbird') >= 0) enterFP('bird', true);
if (location.hash.indexOf('fpfish') >= 0) enterFP('fish', true);
if (location.hash.indexOf('fpox') >= 0) enterFP('ox', true);
if (location.hash.indexOf('fponbridge') >= 0) {
  enterFP('man', true);
  FP.pos.set(BR.cx, 0, 0.126);
  FP.pos.y = fpGround(BR.cx, 0.126) + FP_KINDS.man.eye;
  FP.yaw = Math.PI; FP.pitch = -0.10;
}
/* ============================================================
   14. 开场动画 · 墨开卷起（首次进入：高空俯瞰 → 街巷 → 石桥 → 归位）
   ============================================================ */
const introEl   = document.getElementById('intro');
const introIbs  = introEl.querySelectorAll('.ib');
const introRule = introEl.querySelector('.rule');
const introEye  = introEl.querySelector('.eyebrow');
const introTtl  = introEl.querySelector('.ttl');
const introSub  = introEl.querySelector('.sub');
const introSeal = introEl.querySelector('.seal');
const introBar  = introEl.querySelector('.bar');
const introFill = introEl.querySelector('.bar i');
const introHint = introEl.querySelector('.hint');
const INTRO_DUR = 7.4;
let introActive = false, introT = 0, introRet = null;
const introRest = { az: 0, el: 0, dist: 0, tx: 0, ty: 0, tz: 0 };
const INTRO_KEYS = [
  { t:0.00, az:0.10, el:1.34, dist:3.30, tx:0.000, ty:0.010, tz: 0.020 },
  { t:0.20, az:1.05, el:0.78, dist:2.15, tx:0.000, ty:0.010, tz: 0.020 },
  { t:0.42, az:0.72, el:0.44, dist:0.92, tx:0.050, ty:0.020, tz: 0.020 },
  { t:0.58, az:0.65, el:0.34, dist:0.28, tx:0.300, ty:0.028, tz:-0.190 },
  { t:0.70, az:0.42, el:0.56, dist:0.72, tx:0.000, ty:0.020, tz: 0.100 },
  { t:0.82, az:1.36, el:0.14, dist:0.40, tx:-0.100, ty:0.024, tz: 0.254 }
];
const iClamp = x => x < 0 ? 0 : (x > 1 ? 1 : x);
const iSeg = (p, a, b) => iClamp((p - a) / (b - a));
const iSmooth = x => x * x * (3 - 2 * x);
const iMix = (a, b, k) => a + (b - a) * k;
function introSample(p) {
  let i = 0;
  while (i < INTRO_KEYS.length - 1 && p >= INTRO_KEYS[i + 1].t) i++;
  const a = INTRO_KEYS[i];
  const b = i + 1 < INTRO_KEYS.length ? INTRO_KEYS[i + 1] : {
    t:1, az:introRest.az, el:introRest.el, dist:introRest.dist,
    tx:introRest.tx, ty:introRest.ty - GY, tz:introRest.tz
  };
  const k = iSmooth(iSeg(p, a.t, b.t));
  return {
    az: iMix(a.az, b.az, k), el: iMix(a.el, b.el, k), dist: iMix(a.dist, b.dist, k),
    tx: iMix(a.tx, b.tx, k), ty: GY + iMix(a.ty, b.ty, k), tz: iMix(a.tz, b.tz, k)
  };
}
function startIntro() {
  if (FP.on) exitFP();
  introRest.az = azT; introRest.el = elT; introRest.dist = distT;
  introRest.tx = camTarget.x; introRest.ty = camTarget.y; introRest.tz = camTarget.z;
  introT = 0; introRet = null; introActive = true; idle = 0;
  introEl.style.display = 'flex';
  introEl.style.opacity = '1';
  introEl.style.pointerEvents = 'auto';
}
function finishIntro(skipped) {
  if (!introActive) return;
  introActive = false;
  introRet = { t:0, dur: skipped ? 0.85 : 0.01, az:camAz, el:camEl, dist:camDist,
               tx:camTarget.x, ty:camTarget.y, tz:camTarget.z };
  introEl.style.display = 'none';
  introEl.style.pointerEvents = 'none';
  idle = 0;
}
function updateIntro(dt) {
  if (introActive) {
    introT += dt;
    const p = iClamp(introT / INTRO_DUR), s = introSample(p);
    azT = camAz = s.az; elT = camEl = s.el; distT = camDist = s.dist;
    camTarget.set(s.tx, s.ty, s.tz);
    idle = 0;
    // 墨迹晕开
    const w1 = iSeg(p, 0.02, 0.30), w2 = iSeg(p, 0.06, 0.40), w3 = iSeg(p, 0.10, 0.46);
    introIbs[0].style.opacity = (0.92 * w1).toFixed(3);
    introIbs[0].style.transform = 'scale(' + (0.62 + 0.55 * iSmooth(w1)).toFixed(3) + ')';
    introIbs[1].style.opacity = (0.80 * w2).toFixed(3);
    introIbs[1].style.transform = 'scale(' + (0.68 + 0.50 * iSmooth(w2)).toFixed(3) + ')';
    introIbs[2].style.opacity = (0.68 * w3).toFixed(3);
    introIbs[2].style.transform = 'scale(' + (0.72 + 0.46 * iSmooth(w3)).toFixed(3) + ')';
    const rl = iSeg(p, 0.10, 0.42);
    introRule.style.opacity = (0.75 * rl).toFixed(3);
    introRule.style.transform = 'translate(-50%,-50%) scaleX(' + iSmooth(rl).toFixed(3) + ')';
    // 题字、落款、卷条
    const tIn = iSeg(p, 0.13, 0.36), tOut = 1 - iSeg(p, 0.56, 0.76);
    introTtl.style.opacity = (tIn * tOut).toFixed(3);
    introTtl.style.clipPath = 'inset(0 ' + ((1 - iSmooth(iSeg(p, 0.13, 0.32))) * 100).toFixed(1) + '% 0 0)';
    introEye.style.opacity = (0.90 * iSeg(p, 0.08, 0.26) * tOut).toFixed(3);
    introSub.style.opacity = (0.90 * iSeg(p, 0.28, 0.44) * tOut).toFixed(3);
    const sk = iSeg(p, 0.36, 0.50);
    introSeal.style.opacity = (sk * tOut).toFixed(3);
    introSeal.style.transform = 'rotate(-8deg) scale(' + (0.6 + 0.4 * iSmooth(sk)).toFixed(3) + ')';
    introBar.style.opacity = (iSeg(p, 0.16, 0.30) * tOut).toFixed(3);
    introFill.style.width = (iSeg(p, 0.16, 0.90) * 100).toFixed(1) + '%';
    introHint.style.opacity = (0.78 * iSeg(p, 0.60, 0.74) * (0.62 + 0.38 * Math.sin(introT * 3.2))).toFixed(3);
    // 卷幕渐隐，露出镜头里的江湖
    introEl.style.opacity = (1 - iSeg(p, 0.60, 0.95)).toFixed(3);
    if (p >= 1) finishIntro(false);
  } else if (introRet) {
    introRet.t += dt / introRet.dur;
    const k = iSmooth(iClamp(introRet.t)), r = introRet;
    azT = camAz = iMix(r.az, introRest.az, k);
    elT = camEl = iMix(r.el, introRest.el, k);
    distT = camDist = iMix(r.dist, introRest.dist, k);
    camTarget.set(iMix(r.tx, introRest.tx, k), iMix(r.ty, introRest.ty, k), iMix(r.tz, introRest.tz, k));
    if (introRet.t >= 1) { introRet = null; idle = 0; }
  }
}
introEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (introT > 0.55) finishIntro(true);        // 防误触：开头半秒不跳
});
const replayBtn = document.getElementById('replayIntro');
if (replayBtn) replayBtn.addEventListener('click', () => {
  if (introActive || introRet) return;
  replayBtn.blur();
  startIntro();
});
// 带 hash 的诊断/抓帧视角不播开场，避免干扰自检
if (!location.hash || location.hash === '#intro' || location.hash.indexOf('introAt=') >= 0
    || location.hash.indexOf('introlog') >= 0) startIntro();
const introAt = location.hash.match(/introAt=([\d.]+)/);
if (introAt) introT = Math.min(INTRO_DUR, parseFloat(introAt[1])); // 抓帧用：直接跳到指定秒
if (location.hash.indexOf('introlog') >= 0) {
  setInterval(() => {
    try { fetch('http://127.0.0.1:8765/r', { method:'POST',
      body:'INTRO t=' + introT.toFixed(2) + ' p=' + (introT / INTRO_DUR).toFixed(2)
           + ' active=' + introActive + ' raf=' + renderFrames }).catch(() => { }); } catch (_) { }
  }, 900);
}

/* 过桥自检：桥面段高差 / 两端接头 / 人与牛实走一遍 */
if (location.hash.indexOf('bridgechk') >= 0) {
  (function () {
    const nm = document.getElementById('err'); if (nm) nm.style.display = 'block';
    let out = ''; const log = s => out += s + '\n';
    setTimeout(() => {
      try {
        const N = BR.seg; let maxRise = 0, atZ = 0;
        for (let i = 1; i <= N; i++) {
          const zz = i2z(i - 1), z1 = i2z(i);
          const d = Math.abs(bridgeY(z1) - bridgeY(zz));
          if (d > maxRise) { maxRise = d; atZ = z1; }
        }
        function i2z(i) { return BR.z0 + (-BR.half + i * (2 * BR.half / N)) * BR.span; }
        log('BOXES=' + fpBuild() + ' seg=' + N
          + ' maxRise=' + (maxRise * 1000).toFixed(2) + 'mm@z=' + atZ.toFixed(3)
          + ' STEPman=' + (FP_KINDS.man.h * 0.30 * 1000).toFixed(2)
          + ' STEPox=' + (FP_KINDS.ox.h * 0.30 * 1000).toFixed(2));
        log('ends ' + [-1, 1].map(s => {
          const z1 = BR.z0 + s * BR.half * BR.span;
          return '(z=' + z1.toFixed(3) + ' deck=' + (bridgeY(z1) - GY).toFixed(4)
            + ' gEnd=' + (gridH(BR.cx, z1) - GY).toFixed(4)
            + ' bank=' + (gridH(BR.cx, z1 + s * 0.036) - GY).toFixed(4) + ')';
        }).join(' '));
        let prof = '';
        for (let z = 0.130; z <= 0.378; z += 0.008) prof += (fpGround(BR.cx, z) - GY).toFixed(3) + ' ';
        log('profile ' + prof);
        // 桥面走廊上所有"高出来的"碰撞盒，找出挡路的东西
        {
          const list = FP_BOXES.filter(b => b.x1 > -0.112 && b.x0 < -0.088 && b.z1 > 0.100 && b.z0 < 0.420
            && b.y1 > GY + 0.003);
          log('corridor boxes=' + list.length);
        }
        function why(x, z, K) {
          const g = fpGround(x, z), st = fpStand(x, z, K.r, g);
          const yLo = st, yHi = st + K.h;
          let msg = 'g=' + (g - GY).toFixed(4) + ' st=' + (st - GY).toFixed(4) + ' ';
          if (g < WATER_Y - 0.006) return msg + 'WATER';
          fpEach(x, z, b => {
            if (b.y1 < yLo + FP_STEP || b.y0 > yHi) return true;
            const dx = Math.max(b.x0 - x, 0, x - b.x1), dz = Math.max(b.z0 - z, 0, z - b.z1);
            if (dx * dx + dz * dz < K.r * K.r) {
              msg += 'HIT x[' + (b.x0 + 0.1).toFixed(3) + ',' + (b.x1 + 0.1).toFixed(3)
                + '] z[' + b.z0.toFixed(3) + ',' + b.z1.toFixed(3)
                + '] y[' + (b.y0 - GY).toFixed(4) + ',' + (b.y1 - GY).toFixed(4) + ']' + (b.nm || '');
              return false;
            }
            return true;
          });
          return msg;
        }
        ['man', 'ox'].forEach(k => {
          const K = FP_KINDS[k];
          enterFP(k, true);
          FP.pos.set(BR.cx, 0, k === 'ox' ? 0.126 : 0.130);
          FP.pos.y = fpGround(FP.pos.x, FP.pos.z) + K.eye;
          FP.yaw = Math.PI;                      // 朝 +z 上桥
          FKEY['KeyW'] = true;
          let minFeet = 9, stuck = 0; const tr = [];
          for (let i = 0; i < 800; i++) {
            const bz = FP.pos.z;
            updateFP(i * 0.02, 0.02);
            const feet = FP.pos.y - K.eye;
            if (feet < minFeet) minFeet = feet;
            if (Math.abs(FP.pos.z - bz) < 1e-7) stuck++;
            if (i % 80 === 0) tr.push(FP.pos.z.toFixed(3) + ':' + (feet - GY).toFixed(3));
          }
          FKEY['KeyW'] = false;
          log(k + ' crossed=' + (FP.pos.z > 0.366)
            + ' end=' + FP.pos.toArray().map(v => v.toFixed(3)).join(',')
            + ' minFeet=' + (minFeet - GY).toFixed(4) + ' stuck=' + stuck);
          log('   ' + tr.join(' '));
          log('  why@pos ' + why(FP.pos.x, FP.pos.z, K));
          log('  why@fwd ' + why(FP.pos.x, FP.pos.z + 0.001, K));
          // 反向：从北岸走回南岸（下坡）
          FP.pos.set(BR.cx, 0, 0.380);
          FP.pos.y = fpGround(FP.pos.x, FP.pos.z) + K.eye;
          FP.yaw = 0;                              // 朝 -z 下桥
          FKEY['KeyW'] = true;
          let minY2 = 9, drop2 = 0;
          for (let i = 0; i < 900; i++) {
            updateFP(i * 0.02, 0.02);
            const feet = FP.pos.y - K.eye;
            if (feet < minY2) minY2 = feet;
            if (feet < fpGround(FP.pos.x, FP.pos.z) - 0.004) drop2++;
          }
          FKEY['KeyW'] = false;
          log('  ' + k + ' 下桥 end=' + FP.pos.toArray().map(v => v.toFixed(3)).join(',')
            + ' minFeet=' + (minY2 - GY).toFixed(4) + ' belowFrames=' + drop2);
          exitFP();
        });
      } catch (e) { log('ERR ' + e.message + ' | ' + (e.stack || '')); }
      if (nm) nm.textContent = out;
      try { fetch('http://127.0.0.1:8765/r', { method: 'POST', body: out }).catch(() => { }); } catch (e) { }
    }, 6000);
  })();
}
if (location.hash.indexOf('snap') >= 0) { setTimeout(() => { SNAP_REQ = true; }, 13500); }
if (location.hash.indexOf('snap2') >= 0) {
  setTimeout(() => { SNAP_REQ = 'post'; }, 13500);
}
(function () {
(function () {
  const mt = location.hash.match(/wxtag_([A-Za-z0-9]+)/);
  if (mt) window.__snapTag = mt[1];        // 抓帧时机由 animate 按帧数决定
})();
/* 手动步进：无头环境 rAF 不推进时用，直接驱动 animate 若干帧 */
(function () {
  if (location.hash.indexOf('sim') < 0) return;
  const rp = m => { try { fetch('http://127.0.0.1:8765/r', { method: 'POST', body: m }).catch(() => { }); } catch (e) { } };
  setTimeout(() => {
    rp('SIM_START');
    for (let i = 0; i < 22; i++) { last = performance.now() - 16.7; animate(); }
    rp('SIM_STEPS renderFrames=' + renderFrames);
    SNAP_REQ = 'post';
    last = performance.now() - 16.7; animate();
    rp('SIM_END renderFrames=' + renderFrames);
  }, 700);
})();
})();
/* 天气自检：手动驱动各更新函数（不依赖渲染帧） */
(function () {
  if (location.hash.indexOf('wxtest') < 0) return;
  (function run() {
    const nm = document.getElementById('err'); nm.style.display = 'block';
    let out = ''; const log = s => out += s + '\n';
    const step = (n, fn) => { for (let i = 0; i < n; i++) fn(); };
    // 雨
    setWeather('rain3', true);
    step(70, () => { applyWeather(0.05); updateParticles(1, 0.05, true); updateSplash(0.05); });
    let alive = 0; for (let i = 0; i < SPL_N; i++) if (splV[i].life > 0) alive++;
    log('rain WX.rain=' + WX.rain.toFixed(2) + ' amt=' + rainAmt.toFixed(2)
      + ' lines=' + rainLines.visible + ' lineOp=' + rainMat.opacity.toFixed(2)
      + ' splashAlive=' + alive + ' splVis=' + splashes.visible);
    let ymin = 9, ymax = -9, below = 0;
    const rp = rainGeo.attributes.position.array;
    for (let i = 0; i < 400; i++) {
      const y = rp[i * 6 + 1];
      if (y < ymin) ymin = y; if (y > ymax) ymax = y;
      if (y < gY(rp[i * 6], rp[i * 6 + 2])) below++;
    }
    log('  dropY ' + ymin.toFixed(3) + '..' + ymax.toFixed(3) + ' groundY=' + GY.toFixed(3)
      + ' dropsBelowGround=' + below);
    // 雪
    setWeather('snow', true);
    step(50, () => { applyWeather(0.05); updateSnow(1, 0.05); });
    log('snow WX.snow=' + WX.snow.toFixed(2) + ' vis=' + snowFall.visible + ' op=' + snowMat.opacity.toFixed(2));
    // 沙尘暴
    setWeather('dust', true);
    step(50, () => { applyWeather(0.05); applyDay(0.22); updateDust(1, 0.05); updateVeils(1, 0.05); });
    log('dust WX.dust=' + WX.dust.toFixed(2) + ' storm=' + dustStorm.visible
      + ' veilOp=' + DUST_VEILS[0].material.opacity.toFixed(3)
      + ' veilX=' + DUST_VEILS[0].position.x.toFixed(3)
      + ' veilVis=' + DUST_VEILS[0].visible + ' fog=' + scene.fog.density.toFixed(2));
    // 镜头前近景层（仅第一人称）
    enterFP('man', true);
    setWeather('rain3', true);
    step(30, () => { applyWeather(0.05); updateNear(1, 0.05); });
    log('nearRain vis=' + nearRain.visible + ' op=' + nrMat.opacity.toFixed(2)
      + ' softVis=' + nearSoft.visible);
    setWeather('dust', true);
    step(40, () => { applyWeather(0.05); updateNear(1, 0.05); });
    log('nearDust vis=' + nearSoft.visible + ' op=' + nsMat.opacity.toFixed(2)
      + ' size=' + nsMat.size.toFixed(4) + ' col=' + nsMat.color.getHexString());
    setWeather('snow', true);
    step(40, () => { applyWeather(0.05); updateNear(1, 0.05); });
    log('nearSnow vis=' + nearSoft.visible + ' op=' + nsMat.opacity.toFixed(2)
      + ' size=' + nsMat.size.toFixed(4) + ' col=' + nsMat.color.getHexString());
    exitFP();
    log('exit FP.on=' + FP.on + ' nearRainVis=' + nearRain.visible);
    nm.textContent = out;
    try { fetch('http://127.0.0.1:8765/r', { method: 'POST', body: out }).catch(() => { }); } catch (e) { }
  })();
})();
if (location.hash.indexOf('fpmap') >= 0) {
  setTimeout(() => {
    let out = ''; const log = s => out += s + '\n';
    let meshN = 0, instN = 0, grpN = 0;
    scene.traverse(o => { if (o.isInstancedMesh) instN++; else if (o.isMesh) meshN++; else if (o.isGroup) grpN++; });
    log('mesh=' + meshN + ' instMesh=' + instN + ' group=' + grpN);
    log('--- top level (' + scene.children.length + ') ---');
    scene.children.forEach((c, i) => {
      const b = new THREE.Box3().setFromObject(c);
      if (!isFinite(b.min.x)) { log(i + ' ' + c.type + ' ' + (c.name || '-') + ' EMPTY'); return; }
      log(i + '|' + c.type + '|' + (c.name || '-') + '|vis' + c.visible
        + '|' + b.min.toArray().map(v => v.toFixed(2)).join(',')
        + '|' + b.max.toArray().map(v => v.toFixed(2)).join(','));
    });
    const kinds = {}; PICK.forEach(p => { kinds[p.kind] = (kinds[p.kind] || 0) + 1; });
    log('PICK=' + PICK.length + ' ' + JSON.stringify(kinds));
    log('bridge=' + (typeof bridgeY) + ' GY=' + GY.toFixed(3) + ' WATER=' + WATER_Y.toFixed(3));
    log('SITE=' + JSON.stringify(SITE));
    fetch('http://127.0.0.1:8765/r', { method: 'POST', body: out }).catch(() => { });
  }, 5000);
}
if (location.hash.indexOf('fptest') >= 0) {
  (function run() {
    const nm = document.getElementById('err'); nm.style.display = 'block';
    let out = ''; const log = s => out += s + '\n';
    try {
    log('BOXES=' + (FP_BOXES ? FP_BOXES.length : fpBuild())
      + ' PPL_H=' + PPL_H.toFixed(4) + ' PPL_S=' + PPL_S.toFixed(3)
      + ' cell=' + FP_CELL);
    log('FPBTNS=' + fpBtns.children.length + ' KINDS=' + Object.keys(FP_KINDS).join(','));
    ['man', 'bird', 'fish', 'ox'].forEach(k => {
      enterFP(k, true);
      const K = FP_KINDS[k], p0 = FP.pos.clone();
      log(k + ' spawn=' + p0.toArray().map(v => v.toFixed(3)).join(',')
        + ' free=' + fpFree(p0.x, p0.z, K));
      // 一路向前 3 秒：看是否卡死（游鱼沿河道方向，行人沿开阔方向）
      if (K.mode === 'swim') FP.yaw = -Math.PI / 2;    // 朝 +x：顺河而游
      FKEY['KeyW'] = true;
      let stuck = 0, clip = 0;
      for (let i = 0; i < 190; i++) {
        const b = FP.pos.clone();
        updateFP(i * 0.016, 0.016);
        if (b.distanceTo(FP.pos) < 1e-7) stuck++;
        if (K.mode !== 'fly') {
          const q = gY(FP.pos.x, FP.pos.z);
          const y0 = K.mode === 'swim' ? WATER_Y - 0.032 : fpStand(FP.pos.x, FP.pos.z, K.r, q);
          if (fpHit(FP.pos.x, FP.pos.z, K.r * 0.85, y0, y0 + K.h)) clip++;
        }
      }
      FKEY['KeyW'] = false;
      log('  moved=' + p0.distanceTo(FP.pos).toFixed(4) + ' stuck=' + stuck + ' clip=' + clip
        + ' pos=' + FP.pos.toArray().map(v => v.toFixed(3)).join(',')
        + ' free=' + fpFree(FP.pos.x, FP.pos.z, K));
      // 朝沙盘中心硬顶 4 秒：检查会不会陷进实体
      FKEY['KeyW'] = true;
      FP.yaw = Math.atan2(FP.pos.x, FP.pos.z);
      for (let i = 0; i < 250; i++) updateFP(i * 0.016, 0.016);
      FKEY['KeyW'] = false;
      const gh = gY(FP.pos.x, FP.pos.z);
      const st = K.mode === 'walk' ? fpStand(FP.pos.x, FP.pos.z, K.r, gh) : FP.pos.y;
      log('  pushCenter: pos=' + FP.pos.toArray().map(v => v.toFixed(3)).join(',')
        + ' inside=' + (K.mode === 'fly'
          ? fpHit(FP.pos.x, FP.pos.z, K.r, FP.pos.y, FP.pos.y + K.h)
          : (K.mode === 'walk' ? fpHit(FP.pos.x, FP.pos.z, K.r * 0.9, st, st + K.h) : false))
        + ' esc=' + FP.esc.toFixed(2));
      if (K.mode === 'walk') {
        log('  walk stand=' + st.toFixed(4) + ' gY=' + gh.toFixed(4)
          + ' eye=' + (FP.pos.y - st).toFixed(3));
      } else if (K.mode === 'swim') {
        log('  swim depth=' + (WATER_Y - gh).toFixed(3) + ' belowSurf=' + (WATER_Y - FP.pos.y).toFixed(3));
      } else {
        log('  fly aboveGround=' + (FP.pos.y - gh).toFixed(3));
      }
      exitFP();
    });
    // 城门通行：从南门外直行入城，看能否穿过 38mm 宽的门道
    enterFP('man', true);
    FP.pos.set(0.360, gY(0.360, 0.050) + FP_KINDS.man.eye, 0.050);
    FP.yaw = 0; FP.pitch = 0;
    FKEY['KeyW'] = true;
    let gclip = 0;
    for (let i = 0; i < 260; i++) {
      updateFP(i * 0.016, 0.016);
      const q = fpStand(FP.pos.x, FP.pos.z, FP_KINDS.man.r, gY(FP.pos.x, FP.pos.z));
      if (fpHit(FP.pos.x, FP.pos.z, FP_KINDS.man.r * 0.85, q, q + FP_KINDS.man.h)) gclip++;
    }
    FKEY['KeyW'] = false;
    log('gate: z 0.050 -> ' + FP.pos.z.toFixed(3) + ' x=' + FP.pos.x.toFixed(3)
      + ' entered=' + (FP.pos.z < -0.06) + ' clip=' + gclip);
    // 巷子：民居之间 30mm 宽的夹道，沿 +x 走
    FP.pos.set(0.232, gY(0.232, -0.269) + FP_KINDS.man.eye, -0.269);
    FP.yaw = -Math.PI / 2;
    const ax0 = FP.pos.x;
    FKEY['KeyW'] = true;
    for (let i = 0; i < 160; i++) updateFP(i * 0.016, 0.016);
    FKEY['KeyW'] = false;
    log('alley: x ' + ax0.toFixed(3) + ' -> ' + FP.pos.x.toFixed(3)
      + ' dx=' + (FP.pos.x - ax0).toFixed(4));
    exitFP();
    // 换身子是否留在原地
    enterFP('man', true);
    const a = { x: FP.pos.x, z: FP.pos.z };
    enterFP('bird', true, true);
    log('switchKeep manXZ=' + a.x.toFixed(3) + ',' + a.z.toFixed(3)
      + ' -> birdXZ=' + FP.pos.x.toFixed(3) + ',' + FP.pos.z.toFixed(3)
      + ' same=' + (Math.abs(a.x - FP.pos.x) < 1e-6 && Math.abs(a.z - FP.pos.z) < 1e-6));
    exitFP();
    log('afterExit on=' + FP.on + ' fov=' + camera.fov + ' order=' + camera.rotation.order);
    enterFP('fish', true);
    fpUnderwater();
    out += '\nunderwater tintAmt=' + inkPass.uniforms.uTintAmt.value.toFixed(2)
      + ' fog=' + scene.fog.density.toFixed(2)
      + ' tint=' + inkPass.uniforms.uTint.value.getHexString()
      + ' blur=' + inkPass.uniforms.uAmount.value.toFixed(2);
    exitFP();
    out += '\nrestored blur=' + inkPass.uniforms.uAmount.value.toFixed(2)
      + ' near=' + camera.near + ' fov=' + camera.fov;
    } catch (err) { out += '\nFPTEST_ERR ' + (err && err.message ? err.message : err) + ' | ' + (err && err.stack ? err.stack.split('\n')[1] : ''); }
    nm.textContent = out;
    try { fetch('http://127.0.0.1:8765/r', { method: 'POST', body: out }).catch(() => { }); } catch (e) { }
  })();
}

if (location.hash.indexOf('wet') >= 0) {
  let wetN = 0, tot = 0;
  for (let i = 0; i < 200; i++) for (let j = 0; j < 130; j++) {
    const x = SITE.x0 + (i + 0.5) * (SITE.x1 - SITE.x0) / 200;
    const z = SITE.z0 + (j + 0.5) * (SITE.z1 - SITE.z0) / 130;
    tot++; if (gridH(x, z) < WATER_Y + 0.0015) wetN++;
  }
  // 河段（x=-0.10 断面）水面宽度
  let w1 = 0;
  for (let j = 0; j < 260; j++) {
    const z = SITE.z0 + (j + 0.5) * (SITE.z1 - SITE.z0) / 260;
    if (gridH(-0.10, z) < WATER_Y + 0.0015) w1++;
  }
  let w2 = 0;
  for (let j = 0; j < 260; j++) {
    const z = SITE.z0 + (j + 0.5) * (SITE.z1 - SITE.z0) / 260;
    if (gridH(0.30, z) < WATER_Y + 0.0015) w2++;
  }
  const nm = document.getElementById('err');
  nm.style.display = 'block';
  nm.textContent = 'WATER AREA ' + (wetN / tot * 100).toFixed(1) + '%  '
    + 'river@x=-0.10 = ' + (w1 / 260 * (SITE.z1 - SITE.z0)).toFixed(3) + 'm  '
    + 'river@x=0.30 = ' + (w2 / 260 * (SITE.z1 - SITE.z0)).toFixed(3) + 'm';
}
if (location.hash.indexOf('map') >= 0) {
  let art = '';
  for (let j = 0; j < 26; j++) {
    let row = '';
    for (let i = 0; i < 40; i++) {
      const x = -0.8 + (i + 0.5) * 1.6 / 40, z = -0.52 + (j + 0.5) * 1.04 / 26;
      const h = gridH(x, z) - GY;
      row += h < -0.018 ? '~' : (h > 0.05 ? 'A' : (h > 0.02 ? '^' : (h > 0.008 ? '+' : '.')));
    }
    art += row + '\n';
  }
  const nm = document.getElementById('err');
  nm.style.display = 'block';
  nm.textContent = art;
}
if (location.hash.indexOf('dbg') >= 0) {
  const nm = document.getElementById('err');
  nm.style.display = 'block';
  const tm = scene.getObjectByName('terrain');
  const bb = new THREE.Box3().setFromObject(tm);
  nm.textContent = 'GY=' + GY.toFixed(3) + ' WATER=' + WATER_Y.toFixed(3)
    + '\nterrain v=' + tm.geometry.attributes.position.count + ' idx=' + tm.geometry.index.count
    + '\nbbox y ' + bb.min.y.toFixed(3) + ' .. ' + bb.max.y.toFixed(3)
    + '\nwater y=' + water.position.y.toFixed(3) + ' op=' + waterMat.opacity
    + '\ncam ' + camera.position.toArray().map(v => v.toFixed(2)).join(',')
    + '\ngridH(0,0)=' + gridH(0, 0).toFixed(3) + ' gridH(-.4,.3)=' + gridH(-0.4, 0.3).toFixed(3)
    + '\npos=' + tm.geometry.attributes.position.count + ' col=' + tm.geometry.attributes.color.count
    + ' vc=' + tm.material.vertexColors + ' mc=' + tm.material.color.getHexString()
    + '\nc0=' + Array.from(tm.geometry.attributes.color.array.slice(0, 9)).map(v => v.toFixed(2)).join(',')
    + '\nH: ' + [[0, 0.5], [0, 0.35], [-0.4, 0.45], [0.6, 0.35], [0, 0.2], [0.3, 0.45]]
      .map(([x, z]) => '(' + x + ',' + z + ')=' + gridH(x, z).toFixed(3)).join(' ');
}
if (location.hash.indexOf('testpick') >= 0) {
  setTimeout(() => {
    const nm = document.getElementById('err');
    nm.style.display = 'block';
    const kinds = {};
    PICK.forEach(pp => { kinds[pp.kind] = (kinds[pp.kind] || 0) + 1; });
    let out = 'PICK=' + PICK.length + ' SWAYS=' + SWAYS.length + ' BAMBOO=' + BAMBOO.length
      + ' BTNS=' + document.getElementById('wxBtns').children.length + '\n' + JSON.stringify(kinds) + '\n';
    ['water', 'bamboo', 'plant', 'boat', 'wheel', 'mill', 'lamp', 'person', 'bldg'].forEach(k => {
      const h = PICK.find(pp => pp.kind === k);
      if (!h) { out += k + ':MISSING\n'; return; }
      try { onPickWorld(h, new THREE.Vector3(0.3, WATER_Y, 0.28)); out += k + ':ok\n'; }
      catch (e) { out += k + ':ERR ' + e.message + '\n'; }
    });
    out += 'tip=' + document.getElementById('tip').textContent + '\n';
    out += 'wx=' + JSON.stringify({ rain: +WX.rain.toFixed(2), snow: +WX.snow.toFixed(2), wind: +WX.wind.toFixed(2), fog: +WX.fog.toFixed(2) }) + '\n';
    out += 'sun=' + sun.intensity.toFixed(2) + ' pos=' + sun.position.toArray().map(v => v.toFixed(2)).join(',');
    nm.textContent = out;
  }, 1200);
}
if (location.hash.indexOf('nowater') >= 0) { water.visible = false; }
if (location.hash.indexOf('rip') >= 0) {
  setTimeout(() => {
    splash(-0.02, 0.300, 0.006);
    splash(0.230, 0.292, 0.004);
    splash(-0.685, -0.295, 0.005);
  }, 13800);
}
if (location.hash.indexOf('audit') >= 0) {
  const nm = document.getElementById('err');
  nm.style.display = 'block';
  let out = '';
  const wet = (x, z) => gridH(x, z) < WATER_Y + 0.0015;
  // 站立人物
  PEOPLE.forEach((p, i) => {
    if (wet(p.position.x, p.position.z)) out += 'STAND#' + i + ' (' + p.position.x.toFixed(3) + ',' + p.position.z.toFixed(3) + ')\n';
  });
  // 行走人物：采样路径
  WALKERS.forEach((w, i) => {
    if (w.yf) return;                       // 走桥面/栈道，地形为水不算穿模
    for (let k = 0; k <= 20; k++) {
      const q = pathAt(w, k / 20);
      if (wet(q.x, q.z)) { out += 'WALK#' + i + ' u=' + (k / 20).toFixed(2) + ' (' + q.x.toFixed(3) + ',' + q.z.toFixed(3) + ')\n'; break; }
    }
  });
  // 桥面是否全程高于水面且两端落地
  for (let k = 0; k <= 20; k++) {
    const z = 0.150 + (0.352 - 0.150) * k / 20;
    const by = bridgeY(z);
    if (by < WATER_Y + 0.004) { out += 'BRIDGE_LOW z=' + z.toFixed(3) + ' y=' + by.toFixed(3) + '\n'; break; }
  }
  // 船体包围盒越岸
  const chk = (name, pts, halfL, halfW) => {
    const pp = prepPath(pts);
    for (let k = 0; k <= 40; k++) {
      const q = posOnPath(pp, k / 40);
      const nx = -Math.sin(Math.atan2(q.dx, q.dz)), nz = Math.cos(Math.atan2(q.dx, q.dz));
      let bad = 0;
      [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([a, b]) => {
        const x = q.x + q.dx / Math.hypot(q.dx, q.dz) * a * halfL + nx * b * halfW;
        const z = q.z + q.dz / Math.hypot(q.dx, q.dz) * a * halfL + nz * b * halfW;
        if (!wet(x, z)) bad++;
      });
      if (bad) out += name + ' u=' + (k / 40).toFixed(2) + ' bad=' + bad + ' (' + q.x.toFixed(3) + ',' + q.z.toFixed(3) + ')\n';
    }
  };
  // 人物间距（重模检查）
  const all = PEOPLE.map(p => [p.position.x, p.position.z]);
  WALKERS.forEach(w => { const q = pathAt(w, w.u); all.push([q.x, q.z]); });
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const d = Math.hypot(all[i][0] - all[j][0], all[i][1] - all[j][1]);
      if (d < 0.026) out += 'PPL ' + i + '<>' + j + ' d=' + d.toFixed(3) + '\n';
    }
  }
  chk('BOAT_A', boatPathA, 0.042, 0.016);
  chk('BOAT_B', boatPathB, 0.033, 0.014);
  nm.textContent = out || 'CLEAN';
}
animate();

})();

window.__WG_EXIT_FP = function(){ try{ exitFP(); }catch(_){} };
