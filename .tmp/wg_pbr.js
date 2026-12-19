/* ==========================================================
   WG_PBR —— 水墨江湖程序化材质工坊（v102 自研实现）
   ----------------------------------------------------------
   设计思路：
     1. 用 Canvas2D + 周期性值噪声/元胞噪声，在 CPU 端为 12 套
        中式古建表面生成「中性明暗细节图（albedo）/ 粗糙度图 /
        法线图（高度场求梯度）」；贴图只负责明暗与凹凸，色相由
        游戏色板（material.color）决定，保证场景配色不被改掉。
     2. 贴图采用世界空间三平面投影（onBeforeCompile 注入 GLSL），
        物体大小不同也能保持一致的纹理密度，没有 UV 接缝。
     3. 注入雨水湿感（随天气）与轻微水墨色调收尾。
     4. 全部贴图按需烘焙并缓存，?pbr=0 可整层回退到平涂材质。
   ----------------------------------------------------------
   开关：
     ?pbr=0      关闭材质层（回到 MeshLambertMaterial 平涂）
     ?pbrmat=0   关闭颜色→材质路由
     ?pbrmat=obj 关闭世界空间三平面，退回物体 UV
     ?pbrtex=N   指定生成分辨率上限（默认 384）
     ?pbrscale=K 纹理密度整体缩放
     ?pbrink=0   关闭水墨色调收尾
   ========================================================== */
(function(){
'use strict';

/* ---------- 0. 开关与统计 ---------- */
var WG_PBR_ON = (function(){
  try { return !/[?&]pbr=0/.test(location.search); } catch(_){ return true; }
})();
var WG_PBR_TEX = (function(){
  try {
    var m = /[?&]pbrtex=(\d+)/.exec(location.search);
    if (m) return Math.max(64, Math.min(1024, +m[1]));
  } catch(_){}
  return 384;
})();
var WG_PBR_INK = (function(){
  try { return !/[?&]pbrink=0/.test(location.search); } catch(_){ return true; }
})();
var WG_PBR_WTRI = (function(){
  try { return !/[?&]pbrmat=obj/.test(location.search); } catch(_){ return true; }
})();
var WG_PBR_ROUTE = (function(){
  try { return !/[?&]pbrmat=0/.test(location.search); } catch(_){ return true; }
})();
var WG_PBR_SCALE = (function(){
  try {
    var m = /[?&]pbrscale=([\d.]+)/.exec(location.search);
    if (m) return Math.max(0.1, Math.min(8, +m[1]));
  } catch(_){}
  return 1.0;
})();
var WG_PBR_TINT = (function(){
  try {
    var m = /[?&]pbrtint=(\d)/.exec(location.search);
    if (m) return Math.max(0, Math.min(3, +m[1]));
  } catch(_){}
  return 2;
})();
var WG_PBR_U = {
  wet:  { value: 0.0 },
  time: { value: 0.0 }
};
var WG_PBR_STAT = { sets: 0, bytes: 0, ms: 0, mats: 0, fallback: 0, errors: 0 };

/* ---------- 1. 周期噪声工具 ---------- */
function ihash(ix, iy, seed){
  var h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function wmod(i, n){ return ((i % n) + n) % n; }
function fract(x){ return x - Math.floor(x); }
function clamp01(x){ return x < 0 ? 0 : (x > 1 ? 1 : x); }
function mix(a, b, t){ return a + (b - a) * t; }
function sstep(a, b, x){
  if (a === b) return x < a ? 0 : 1;
  var t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
function vnoise(x, y, px, py, seed){
  var ix = Math.floor(x), iy = Math.floor(y);
  var fx = x - ix, fy = y - iy;
  var ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  var x0 = wmod(ix, px), x1 = wmod(ix + 1, px), y0 = wmod(iy, py), y1 = wmod(iy + 1, py);
  var a = ihash(x0, y0, seed), b = ihash(x1, y0, seed);
  var c = ihash(x0, y1, seed), d = ihash(x1, y1, seed);
  var top = a + (b - a) * ux, bot = c + (d - c) * ux;
  return top + (bot - top) * uy;
}
function fbm(x, y, px, py, seed, oct){
  var v = 0, amp = 0.5, tot = 0, f = 1;
  for (var i = 0; i < oct; i++){
    v += amp * vnoise(x * f, y * f, px * f, py * f, seed + i * 19);
    tot += amp; amp *= 0.5; f *= 2;
  }
  return v / tot;
}
var VO = { d1: 0, d2: 0, id: 0 };
function voro(x, y, p, seed){
  var ix = Math.floor(x), iy = Math.floor(y);
  var fx = x - ix, fy = y - iy;
  var d1 = 9, d2 = 9, id = 0;
  for (var dy = -1; dy <= 1; dy++){
    for (var dx = -1; dx <= 1; dx++){
      var cx = wmod(ix + dx, p), cy = wmod(iy + dy, p);
      var ox = dx + 0.1 + ihash(cx, cy, seed) * 0.8 - fx;
      var oy = dy + 0.1 + ihash(cx, cy, seed + 57) * 0.8 - fy;
      var dd = ox * ox + oy * oy;
      if (dd < d1){ d2 = d1; d1 = dd; id = ihash(cx, cy, seed + 131); }
      else if (dd < d2){ d2 = dd; }
    }
  }
  VO.d1 = Math.sqrt(d1); VO.d2 = Math.sqrt(d2); VO.id = id;
}

/* ---------- 2. 表面像素输出暂存 ---------- */
var u = 0, v = 0;   /* 当前采样坐标（bakeSet 逐像素写入，表面函数直接读取） */
var OUT = { r: 0.85, g: 0.85, b: 0.85, rough: 0.85, h: 0.5 };
function put(r, g, b, rough, h){
  OUT.r = clamp01(r); OUT.g = clamp01(g); OUT.b = clamp01(b);
  OUT.rough = clamp01(rough); OUT.h = h;
}

/* ---------- 3. 十二套表面生成函数（u,v 周期 0..1） ---------- */
var SURF = {};

/* 青石板：错缝条石铺装，板面微磨亮，缝里积苔返潮 */
SURF.flagstone = function(){
  var rows = 3, fy = v * rows;
  var ri = Math.floor(fy), ry = fy - ri;
  var cols = ihash(ri, 7, 103) > 0.42 ? 3 : 2;
  var gx = u * cols + (ihash(ri, 3, 101) > 0.5 ? 0.37 : 0) + (ihash(ri, 11, 107) - 0.5) * 0.24;
  gx = ((gx % cols) + cols) % cols;
  var ci = Math.floor(gx), cx = gx - ci;
  var id = ihash(wmod(ci, cols), ri, 109);
  var dx = Math.min(cx, 1 - cx) / cols;
  var dy = Math.min(ry, 1 - ry) / rows;
  var d = Math.min(dx, dy);
  var jw = 0.010 + 0.004 * ihash(ri, 2, 111);
  var inside = sstep(jw * 0.45, jw * 2.4, d);
  var lump = fbm(u * 12, v * 12, 12, 12, 113, 3);
  var broad = fbm(u * 3, v * 3, 3, 3, 115, 3);
  var fine = fbm(u * 48, v * 48, 48, 48, 117, 2);
  var tone = 0.86 + 0.11 * id + 0.09 * (lump - 0.5) + 0.07 * (broad - 0.5) + 0.05 * (fine - 0.5);
  var damp = sstep(0.52, 0.78, fbm(u * 4, v * 4, 4, 4, 119, 3)) * (1 - inside * 0.8);
  var moss = sstep(0.55, 0.80, fbm(u * 7, v * 7, 7, 7, 121, 3)) * (1 - sstep(0, jw * 7.0, d));
  var base = tone * (0.56 + 0.44 * inside) * (1 - 0.15 * damp);
  var r = base * (1 - 0.16 * moss), g = base * (1 - 0.03 * moss), b = base * (1 - 0.20 * moss);
  put(r * 0.94, g * 0.94, b * 0.94,
      0.88 - 0.22 * sstep(0.55, 0.9, id) - 0.05 * (lump - 0.5) + 0.08 * damp,
      0.34 + 0.52 * inside + 0.07 * (id - 0.5) + 0.09 * (lump - 0.5) - 0.08 * damp);
};

/* 麻石：粗凿花岗条石，凿点麻粒与风化色差 */
SURF.granite = function(){
  var broad = fbm(u * 2, v * 2, 2, 2, 201, 3);
  var med = fbm(u * 10, v * 10, 10, 10, 203, 3);
  var speck = vnoise(u * 90, v * 90, 90, 90, 205);
  var pit = sstep(0.74, 0.90, fbm(u * 36, v * 36, 36, 36, 207, 2));
  var chisel = vnoise(u * 18 + v * 3, v * 54, 18, 54, 209);
  var tone = 0.80 + 0.11 * (broad - 0.5) * 2 + 0.09 * (med - 0.5) + 0.08 * (speck - 0.5) + 0.04 * (chisel - 0.5);
  tone *= 1 - 0.24 * pit;
  var t2 = tone * 0.96;
  put(t2, t2, t2 * 0.99,
      0.78 + 0.12 * (med - 0.5) + 0.10 * pit,
      0.5 + 0.32 * (med - 0.5) + 0.22 * (speck - 0.5) + 0.1 * (chisel - 0.5) - 0.28 * pit);
};

/* 黛瓦：竖向筒瓦垄，叠压瓦当，垄沟积暗 */
SURF.roof = function(){
  var cols = 10, rows = 6;
  var fx = u * cols, ci = Math.floor(fx), cx = fx - ci;
  var fy = v * rows, ri = Math.floor(fy), ry = fy - ri;
  var ridge = Math.pow(Math.sin(cx * Math.PI), 0.72);
  var seg = ihash(wmod(ci, cols), ri, 301);
  var grain = fbm(u * 24, v * 24, 24, 24, 303, 2);
  var lip = 1 - 0.34 * sstep(0.80, 1.0, ry);
  var groove = 1 - 0.38 * (1 - ridge);
  var tone = (0.62 + 0.38 * ridge) * (0.84 + 0.16 * seg) * lip * groove * (0.95 + 0.05 * grain) * 0.96;
  put(tone * 0.97, tone, tone * 1.02,
      0.86 - 0.24 * ridge + 0.05 * (grain - 0.5),
      0.22 + 0.62 * ridge * (0.8 + 0.2 * ry) + 0.05 * (grain - 0.5) - 0.08 * (1 - lip) + 0.08 * ry);
};

/* 粉墙：抹刀压光纹、砂粒、细裂纹与返潮斑 */
SURF.plaster = function(){
  var trowel = fbm(u * 2, v * 9, 2, 9, 401, 4);
  var blot = fbm(u * 3, v * 3, 3, 3, 403, 3);
  var fine = vnoise(u * 64, v * 64, 64, 64, 405);
  var crackN = fbm(u * 6, v * 6, 6, 6, 407, 3);
  var crack = 1 - sstep(0.0, 0.026, Math.abs(crackN - 0.5));
  var damp = sstep(0.55, 0.82, blot);
  var base = 0.90 + 0.08 * (trowel - 0.5) + 0.04 * (fine - 0.5) - 0.07 * damp - 0.26 * crack;
  put(base, base * 0.995, base * 0.97,
      0.90 - 0.05 * (trowel - 0.5) + 0.06 * crack,
      0.5 + 0.16 * (trowel - 0.5) + 0.07 * (fine - 0.5) - 0.24 * crack);
};

/* 老木：竖向木纹、年轮带、干裂与节疤 */
SURF.timber = function(){
  var grain = fbm(u * 16, v * 2, 16, 2, 501, 4);
  var wide = fbm(u * 4, v * 3, 4, 3, 503, 3);
  var fine = vnoise(u * 80, v * 6, 80, 6, 505);
  var streak = Math.abs(fbm(u * 10, v * 2, 10, 2, 507, 3) - 0.5) * 2;
  var dark = 1 - sstep(0.02, 0.11, streak);
  var knot = sstep(0.78, 0.90, fbm(u * 3, v * 2, 3, 2, 509, 3));
  var tone = 0.82 + 0.10 * (wide - 0.5) * 2 + 0.08 * (grain - 0.5) + 0.05 * (fine - 0.5);
  tone *= 1 - 0.40 * dark - 0.32 * knot;
  put(tone * 0.97, tone * 0.93, tone * 0.86,
      0.78 + 0.12 * (grain - 0.5) + 0.08 * knot,
      0.5 + 0.20 * (grain - 0.5) + 0.09 * (wide - 0.5) - 0.30 * dark - 0.14 * knot);
};

/* 朱漆：漆面龟裂、局部剥落露出底胎 */
SURF.lacquer = function(){
  voro(u * 4, v * 4, 4, 601);
  var edge = VO.d2 - VO.d1, cid = VO.id;
  var crack = 1 - sstep(0.0, 0.055, edge);
  var flake = sstep(0.66, 0.72, fbm(u * 6, v * 6, 6, 6, 603, 4));
  var broad = fbm(u * 3, v * 3, 3, 3, 605, 3);
  var micro = fbm(u * 18, v * 18, 18, 18, 607, 2);
  var base = 0.88 + 0.06 * (broad - 0.5) * 2 + 0.03 * (cid - 0.5);
  var under = 0.56 + 0.14 * (micro - 0.5);
  var tone = mix(base, under, flake * 0.85);
  tone = mix(tone, 0.38, crack * 0.75);
  put(tone * 0.99, tone * 0.96, tone * 0.92,
      mix(mix(0.36, 0.62, flake), 0.80, crack),
      0.6 - 0.32 * crack - 0.16 * flake + 0.06 * (micro - 0.5));
};

/* 竹：竖向竹纤维、横节与蜡质表皮 */
SURF.bamboo = function(){
  var fy = v * 2, segI = Math.floor(fy), sy = fy - segI;
  var nodeD = Math.min(sy, 1 - sy);
  var node = 1 - sstep(0.015, 0.055, nodeD);
  var fib = fbm(u * 24, v * 2, 24, 2, 701, 3);
  var fib2 = vnoise(u * 70, v * 3, 70, 3, 703);
  var segTone = 0.90 + 0.10 * ihash(wmod(segI, 2), 3, 705);
  var tone = (0.83 + 0.12 * (fib - 0.5) + 0.06 * (fib2 - 0.5)) * segTone;
  tone *= 1 - 0.34 * node;
  put(tone * 0.96, tone * 0.99, tone * 0.90,
      0.58 + 0.18 * (fib - 0.5) + 0.10 * node,
      0.5 + 0.18 * (fib - 0.5) + 0.06 * (fib2 - 0.5) + 0.36 * node);
};

/* 窗纸：横竖桑皮纤维、浆糊云斑 */
SURF.paper = function(){
  var fh = fbm(u * 24, v * 2, 24, 2, 801, 3);
  var fv = fbm(u * 2, v * 24, 2, 24, 803, 3);
  var blot = fbm(u * 3, v * 3, 3, 3, 805, 3);
  var fine = vnoise(u * 80, v * 80, 80, 80, 807);
  var base = 0.93 + 0.06 * (blot - 0.5) + 0.04 * (fh - 0.5) + 0.03 * (fv - 0.5) + 0.02 * (fine - 0.5);
  put(base, base * 0.99, base * 0.95,
      0.90 + 0.05 * (fine - 0.5),
      0.5 + 0.05 * (fh - 0.5) + 0.04 * (fv - 0.5));
};

/* 青铜：铸造砂眼、铜绿锈斑与磨亮棱边 */
SURF.bronze = function(){
  voro(u * 5, v * 5, 5, 901);
  var edge = VO.d2 - VO.d1;
  var blob = sstep(0.48, 0.78, fbm(u * 5, v * 5, 5, 5, 903, 4));
  var rim = 1 - sstep(0.0, 0.10, edge);
  var patina = Math.max(blob, rim * 0.6);
  var pits = sstep(0.80, 0.92, vnoise(u * 48, v * 48, 48, 48, 905));
  var m1 = fbm(u * 8, v * 8, 8, 8, 907, 2), m2 = fbm(u * 14, v * 14, 14, 14, 909, 2);
  var tone = mix(0.86 + 0.06 * (m1 - 0.5), 0.52 + 0.12 * (m2 - 0.5), patina * 0.82);
  tone *= 1 - 0.28 * pits;
  var green = 0.22 * patina;
  put(tone * (0.96 - green * 0.45), tone * (1.0 - green * 0.05), tone * (0.90 - green * 0.55),
      mix(0.34, 0.82, patina) + 0.10 * pits,
      0.55 - 0.20 * patina - 0.24 * pits + 0.08 * (m2 - 0.5));
};

/* 布：平纹经纬交织 */
SURF.cloth = function(){
  var n = 28;
  var fx = fract(u * n), fy = fract(v * n);
  var sx = Math.sin(Math.PI * fx), sy = Math.sin(Math.PI * fy);
  var parity = (Math.floor(u * n) + Math.floor(v * n)) & 1;
  var wave = parity ? sx : sy;
  var fine = fbm(u * 30, v * 30, 30, 30, 1001, 2);
  var tone = 0.79 + 0.15 * wave + 0.05 * (fine - 0.5) + 0.03 * parity;
  put(tone, tone, tone * 0.99,
      0.86 + 0.06 * (1 - wave),
      0.35 + 0.46 * wave + 0.06 * (fine - 0.5));
};

/* 泥地：夯土块、砂砾、干裂纹与积水洼 */
SURF.soil = function(){
  var clod = fbm(u * 5, v * 5, 5, 5, 1101, 4);
  var fine = fbm(u * 36, v * 36, 36, 36, 1103, 3);
  voro(u * 4, v * 4, 4, 1105);
  var crack = 1 - sstep(0.0, 0.052, VO.d2 - VO.d1);
  var peb = sstep(0.82, 0.92, vnoise(u * 30, v * 30, 30, 30, 1107));
  var tone = 0.74 + 0.17 * (clod - 0.5) * 2 + 0.10 * (fine - 0.5) + 0.10 * peb;
  tone *= 1 - 0.34 * crack;
  put(tone * 0.97, tone * 0.94, tone * 0.88,
      0.90 + 0.08 * (fine - 0.5),
      0.5 + 0.28 * (clod - 0.5) * 2 + 0.14 * (fine - 0.5) + 0.12 * peb - 0.30 * crack);
};

/* 苔藓：绒团鼓包、暗缝与孢粒 */
SURF.moss = function(){
  voro(u * 7, v * 7, 7, 1201);
  var dome = 1 - sstep(0.08, 0.62, VO.d1);
  var fine = fbm(u * 28, v * 28, 28, 28, 1203, 3);
  var broad = fbm(u * 3, v * 3, 3, 3, 1205, 3);
  var tone = 0.62 + 0.24 * dome + 0.10 * (fine - 0.5) + 0.08 * (broad - 0.5);
  put(tone * 0.92, tone * 1.0, tone * 0.82,
      0.90 + 0.06 * (fine - 0.5),
      0.4 + 0.45 * dome + 0.10 * (fine - 0.5));
};

/* ---------- 4. 贴图集定义 ---------- */
/* tile: 一张贴图覆盖的米数；bump: 法线强度；px: 生成分辨率（受 ?pbrtex 上限约束） */
var SETS = {
  flagstone: { fn: 'flagstone', px: 384, tile: 4.0,         bump: 4.2 },
  pantile:   { fn: 'roof',      px: 384, tile: [1.6, 2.0],  bump: 5.0 },
  limewash:  { fn: 'plaster',   px: 384, tile: 3.5,         bump: 1.8 },
  timber:    { fn: 'timber',    px: 384, tile: 1.6,         bump: 2.4 },
  lacquer:   { fn: 'lacquer',   px: 256, tile: 2.0,         bump: 2.0 },
  granite:   { fn: 'granite',   px: 256, tile: 2.0,         bump: 3.2 },
  bamboo:    { fn: 'bamboo',    px: 256, tile: [0.55, 1.5], bump: 2.6 },
  paper:     { fn: 'paper',     px: 256, tile: 1.2,         bump: 1.2 },
  bronze:    { fn: 'bronze',    px: 256, tile: 1.0,         bump: 2.0 },
  cloth:     { fn: 'cloth',     px: 128, tile: 0.45,        bump: 1.6 },
  soil:      { fn: 'soil',      px: 256, tile: 3.0,         bump: 3.0 },
  moss:      { fn: 'moss',      px: 256, tile: 1.2,         bump: 3.2 }
};

/* ---------- 5. 材质预设（颜色 → 材质路由的目标） ---------- */
var MATS = {
  stone_paving:    { set: 'flagstone', rough: 0.92, metal: 0.00, nrm: 1.00, wet: 0.85 },
  stone_deck:      { set: 'flagstone', rough: 0.96, metal: 0.00, nrm: 0.60, wet: 0.55, dens: 1.5 },
  stone_wall:      { set: 'granite',   rough: 0.90, metal: 0.00, nrm: 1.20, wet: 0.75 },
  stone_kerb:      { set: 'granite',   rough: 0.90, metal: 0.00, nrm: 1.00, wet: 0.80 },
  roof_tile:       { set: 'pantile',   rough: 0.78, metal: 0.00, nrm: 1.10, wet: 0.55, side: 2 },
  roof_ridge:      { set: 'pantile',   rough: 0.90, metal: 0.00, nrm: 1.10, wet: 0.50, side: 2 },
  plaster:         { set: 'limewash',  rough: 0.92, metal: 0.00, nrm: 0.60, wet: 0.60 },
  plaster_stained: { set: 'limewash',  rough: 0.95, metal: 0.00, nrm: 0.70, wet: 0.65 },
  timber:          { set: 'timber',    rough: 0.88, metal: 0.00, nrm: 1.00, wet: 0.70 },
  timber_red:      { set: 'timber',    rough: 0.84, metal: 0.00, nrm: 1.00, wet: 0.70 },
  lacquer_red:     { set: 'lacquer',   rough: 0.70, metal: 0.00, nrm: 1.00, wet: 0.55 },
  paint_green:     { set: 'lacquer',   rough: 0.72, metal: 0.00, nrm: 1.00, wet: 0.55 },
  paint_gold:      { set: 'lacquer',   rough: 0.55, metal: 0.35, nrm: 0.80, wet: 0.50 },
  bamboo:          { set: 'bamboo',    rough: 0.72, metal: 0.00, nrm: 1.00, wet: 0.75 },
  leaf:            { set: 'bamboo',    rough: 0.86, metal: 0.00, nrm: 0.40, wet: 0.55, dens: 1.4 },
  window_paper:    { set: 'paper',     rough: 0.94, metal: 0.00, nrm: 0.60, wet: 0.12 },
  bronze:          { set: 'bronze',    rough: 0.62, metal: 0.80, nrm: 1.00, wet: 0.35 },
  cloth:           { set: 'cloth',     rough: 0.90, metal: 0.00, nrm: 1.00, wet: 0.55, side: 2 },
  soil:            { set: 'soil',      rough: 0.95, metal: 0.00, nrm: 1.00, wet: 0.90 },
  moss:            { set: 'moss',      rough: 0.92, metal: 0.00, nrm: 1.00, wet: 0.50 },
  plain:           { set: 'limewash',  rough: 0.95, metal: 0.00, nrm: 0.40, wet: 0.50 }
};

/* ---------- 6. 贴图烘焙（CPU Canvas2D） ---------- */
var TEX_CACHE = {};
var MAT_CACHE = {};
var MAX_ANISO = 1;
function detectAniso(){
  try {
    var rdr = (typeof WORLD !== 'undefined' && WORLD) ? WORLD.rdr : null;
    if (rdr && rdr.capabilities && rdr.capabilities.getMaxAnisotropy){
      MAX_ANISO = Math.min(4, rdr.capabilities.getMaxAnisotropy() || 1);
    }
  } catch(_){}
}

function canvasTex(canvas){
  var t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = MAX_ANISO;
  t.needsUpdate = true;
  return t;
}

function bakeSet(key){
  var cached = TEX_CACHE[key];
  if (cached) return cached;
  var def = SETS[key];
  if (!def) throw new Error('unknown wg set "' + key + '"');
  var fn = SURF[def.fn];
  if (!fn) throw new Error('unknown wg surface "' + def.fn + '"');
  var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  var size = Math.max(32, Math.min(WG_PBR_TEX, def.px || WG_PBR_TEX));
  var n = size * size;
  var H = new Float32Array(n);
  var mk = function(){ var c = document.createElement('canvas'); c.width = c.height = size; return c; };
  var cAlb = mk(), cRgh = mk(), cNrm = mk();
  var gA = cAlb.getContext('2d'), gR = cRgh.getContext('2d'), gN = cNrm.getContext('2d');
  var iA = gA.createImageData(size, size), iR = gR.createImageData(size, size), iN = gN.createImageData(size, size);
  var A = iA.data, R = iR.data;

  for (var y = 0; y < size; y++){
    v = (y + 0.5) / size;
    for (var x = 0; x < size; x++){
      u = (x + 0.5) / size;
      fn(u, v);
      var p = (y * size + x) * 4;
      A[p] = OUT.r * 255; A[p + 1] = OUT.g * 255; A[p + 2] = OUT.b * 255; A[p + 3] = 255;
      var rg = OUT.rough * 255;
      R[p] = rg; R[p + 1] = rg; R[p + 2] = rg; R[p + 3] = 255;
      H[y * size + x] = OUT.h;
    }
  }
  /* 高度场 → 法线（周期差分） */
  var N = iN.data;
  var bump = (def.bump || 3.0) * 0.5;
  for (var yy = 0; yy < size; yy++){
    var y0 = ((yy - 1 + size) % size) * size, y1 = yy * size, y2 = ((yy + 1) % size) * size;
    for (var xx = 0; xx < size; xx++){
      var x0 = (xx - 1 + size) % size, x2 = (xx + 1) % size;
      var gx = (H[y1 + x2] - H[y1 + x0]) * bump;
      var gy = (H[y2 + xx] - H[y0 + xx]) * bump;
      var nx = -gx, ny = -gy, nz = 1.0;
      var inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= inv; ny *= inv; nz *= inv;
      var q = (y1 + xx) * 4;
      N[q] = (nx * 0.5 + 0.5) * 255;
      N[q + 1] = (ny * 0.5 + 0.5) * 255;
      N[q + 2] = (nz * 0.5 + 0.5) * 255;
      N[q + 3] = 255;
    }
  }
  gA.putImageData(iA, 0, 0);
  gR.putImageData(iR, 0, 0);
  gN.putImageData(iN, 0, 0);

  detectAniso();
  var alb = canvasTex(cAlb);
  var rgh = canvasTex(cRgh);
  var nrm = canvasTex(cNrm);
  alb.name = 'wgAlb_' + key; rgh.name = 'wgRgh_' + key; nrm.name = 'wgNrm_' + key;
  var tile = Array.isArray(def.tile) ? def.tile.slice() : [def.tile, def.tile];
  var rec = { key: key, alb: alb, rgh: rgh, nrm: nrm, tile: tile, size: size };
  TEX_CACHE[key] = rec;
  WG_PBR_STAT.sets++;
  WG_PBR_STAT.bytes += n * 4 * 3 * 1.34;
  WG_PBR_STAT.ms += ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0;
  return rec;
}

/* ---------- 7. 材质构建：MeshStandardMaterial + 三平面投影注入 ---------- */
var WG_VERT_HEAD = [
  'varying vec3 vWgPos;',
  'varying vec3 vWgNrm;'
].join('\n');

var WG_VERT_NRM = 'vWgNrm = normalize(mat3(modelMatrix) * objectNormal);';
var WG_VERT_POS = 'vWgPos = (modelMatrix * vec4(position, 1.0)).xyz;';

var WG_FRAG_HEAD = [
  'varying vec3 vWgPos;',
  'varying vec3 vWgNrm;',
  'uniform sampler2D uWgDiff;',
  'uniform sampler2D uWgRgh;',
  'uniform sampler2D uWgNrm;',
  'uniform vec2 uWgTile;',
  'uniform float uWet;',
  'uniform float uInk;',
  'uniform float uWgNrmS;'
].join('\n');

/* 12 套材质共用同一套注入代码，靠 uniform 区分贴图与参数 */
var WG_MAP_CHUNK = [
  'vec3 wgAlb; float wgRgh = 1.0;',
  '#ifdef WG_TRI',
  '  {',
  '    vec3 wn0 = normalize(vWgNrm);',
  '    vec3 bw = pow(abs(wn0), vec3(4.0));',
  '    bw /= max(1e-4, bw.x + bw.y + bw.z);',
  '    vec3 wp = vWgPos / vec3(max(vec2(0.0001), uWgTile), 1.0);',
  '    vec3 cX = texture2D(uWgDiff, wp.zy).rgb;',
  '    vec3 cY = texture2D(uWgDiff, wp.xz).rgb;',
  '    vec3 cZ = texture2D(uWgDiff, wp.xy).rgb;',
  '    wgAlb = cX * bw.x + cY * bw.y + cZ * bw.z;',
  '    float rX = texture2D(uWgRgh, wp.zy).g;',
  '    float rY = texture2D(uWgRgh, wp.xz).g;',
  '    float rZ = texture2D(uWgRgh, wp.xy).g;',
  '    wgRgh = rX * bw.x + rY * bw.y + rZ * bw.z;',
  '  }',
  '#else',
  '  wgAlb = texture2D(uWgDiff, vUv * uWgTile).rgb;',
  '  wgRgh = texture2D(uWgRgh, vUv * uWgTile).g;',
  '#endif',
  '  diffuseColor.rgb *= wgAlb;',
  '  diffuseColor.rgb *= 1.0 + 0.10 * uInk;',
  '  diffuseColor.rgb *= (1.0 - 0.24 * uWet);'
].join('\n');

var WG_ROUGH_CHUNK = [
  'float roughnessFactor = roughness * wgRgh;',
  'roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.42, uWet * 0.82);',
  'roughnessFactor = clamp(roughnessFactor, 0.06, 1.0);'
].join('\n');

var WG_NORMAL_CHUNK = [
  '#if defined(WG_TRI) && !defined(FLAT_SHADED)',
  '  {',
  '    vec3 wn1 = normalize(vWgNrm);',
  '    vec3 bw1 = pow(abs(wn1), vec3(4.0));',
  '    bw1 /= max(1e-4, bw1.x + bw1.y + bw1.z);',
  '    vec3 wp1 = vWgPos / vec3(max(vec2(0.0001), uWgTile), 1.0);',
  '    vec3 tX = texture2D(uWgNrm, wp1.zy).xyz * 2.0 - 1.0;',
  '    vec3 tY = texture2D(uWgNrm, wp1.xz).xyz * 2.0 - 1.0;',
  '    vec3 tZ = texture2D(uWgNrm, wp1.xy).xyz * 2.0 - 1.0;',
  '    vec3 pX = vec3(tX.z * sign(wn1.x), tX.y, tX.x);',
  '    vec3 pY = vec3(tY.x, tY.z * sign(wn1.y), tY.y);',
  '    vec3 pZ = vec3(tZ.x, tZ.y, tZ.z * sign(wn1.z));',
  '    vec3 pBlend = normalize(pX * bw1.x + pY * bw1.y + pZ * bw1.z);',
  '    vec3 wN = normalize(wn1 + (pBlend - wn1) * uWgNrmS);',
  '    normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);',
  '  }',
  '#endif'
].join('\n');

function wgPatch(shader, uniforms){
  for (var k in uniforms) shader.uniforms[k] = uniforms[k];
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + WG_VERT_HEAD)
    .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n  ' + WG_VERT_NRM)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n  ' + WG_VERT_POS);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + WG_FRAG_HEAD)
    .replace('#include <map_fragment>', WG_MAP_CHUNK)
    .replace('#include <roughnessmap_fragment>', WG_ROUGH_CHUNK)
    .replace('#include <normal_fragment_maps>', WG_NORMAL_CHUNK);
  /* 轻微水墨色调：低饱和压一点 + 暖纸底（只作用于漫反射，不碰自发光） */
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <emissivemap_fragment>',
    '#include <emissivemap_fragment>\n  {\n    float inkL = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));\n    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(inkL), 0.05 * uInk) * vec3(1.015, 1.0, 0.972);\n  }'
  );
}

function makeMaterial(name, opts){
  opts = opts || {};
  var def = MATS[name] || MATS.plain;
  if (!MATS[name]) WG_PBR_STAT.fallback++;
  var set = bakeSet(def.set);
  var tri = !!opts.triplanar && WG_PBR_WTRI;
  var inkOn = (opts.ink !== false) && WG_PBR_INK;
  var m;
  try {
    var col = new THREE.Color(opts.color !== undefined ? opts.color : 0xffffff);
    /* 贴图是中性明暗细节（均值约 0.86），提亮一点让整体色调贴近原色板 */
    col.r = Math.min(1.35, col.r * 1.10);
    col.g = Math.min(1.35, col.g * 1.10);
    col.b = Math.min(1.35, col.b * 1.10);
    m = new THREE.MeshStandardMaterial({
      color: col,
      map: set.alb,
      roughnessMap: set.rgh,
      roughness: Math.max(0.05, Math.min(1.5, def.rough / 0.86)),
      metalness: def.metal || 0,
      vertexColors: !!opts.vertexColors
    });
    m.name = 'wgMat_' + name;
    if (opts.doubleSide || def.side === 2) m.side = THREE.DoubleSide;
    if (opts.flat) m.flatShading = true;
    m.defines = Object.assign({}, m.defines, tri ? { WG_TRI: '' } : {});

    var dens = (opts.scale || 1) * WG_PBR_SCALE * (def.dens || 1);
    var uniforms = {
      uWgDiff:  { value: set.alb },
      uWgRgh:   { value: set.rgh },
      uWgNrm:   { value: set.nrm },
      uWgTile:  { value: new THREE.Vector2(set.tile[0] / dens, set.tile[1] / dens) },
      uWet:     WG_PBR_U.wet,
      uInk:     { value: inkOn ? 1.0 : 0.0 },
      uWgNrmS:  { value: (def.nrm || 1.0) * 0.65 }
    };
    m.onBeforeCompile = function(sh){ wgPatch(sh, uniforms); };
    var ck = 'wgmat|' + def.set + '|' + (tri ? 1 : 0) + '|' + (inkOn ? 1 : 0) + '|' + (opts.flat ? 1 : 0) + '|' + (m.side === THREE.DoubleSide ? 1 : 0);
    m.customProgramCacheKey = function(){ return ck; };
    WG_PBR_STAT.mats++;
  } catch(e){
    WG_PBR_STAT.errors++;
    try { console.warn('[WG_PBR] 材质创建失败: ' + name, e); } catch(_){}
    return null;
  }
  return m;
}

function pbrGet(rdr, name, opts){
  opts = opts || {};
  if (!MATS[name]) WG_PBR_STAT.fallback++;
  var key = name + '|' + (opts.color !== undefined ? opts.color : '') + '|' +
            (opts.triplanar ? 't' : '') + (opts.doubleSide ? 'd' : '') +
            (opts.flat ? 'f' : '') + (opts.ink === false ? 'n' : '') +
            (opts.scale || 1);
  if (!opts.fresh && MAT_CACHE[key]) return MAT_CACHE[key];
  var m = makeMaterial(name, opts);
  if (!m) return null;
  if (!opts.fresh) MAT_CACHE[key] = m;
  return m;
}

/* ---------- 8. 颜色 → 材质预设路由 ---------- */
function hexToRgb(c){
  if (c && c.isColor) c = c.getHex();
  if (typeof c !== 'number') return [255, 255, 255];
  return [(c >> 16) & 255, (c >> 8) & 255, c & 255];
}
function rgbToHsl(r, g, b){
  r /= 255; g /= 255; b /= 255;
  var mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  var h = 0, s = 0;
  if (mx !== mn){
    var d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h * 360, s, l];
}

/* 规则：显式 kind 优先；其次按色相/明度/饱和度分流到特征材质，
   暖灰走中性材质靠法线 + 粗糙度 + 宏观斑出质感，避免「石柱长木纹」。 */
function pbrRoute(color, o){
  o = o || {};
  var rgb = hexToRgb(color);
  var hsl = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  var h = hsl[0], s = hsl[1], l = hsl[2];
  var r = rgb[0], g = rgb[1], b = rgb[2];

  if (o.kind){
    var byKind = {
      ground: 'stone_paving', stone: 'stone_wall', wood: 'timber', tile: 'roof_tile',
      plant: 'leaf', cloth: 'cloth', paper: 'window_paper', water: 'plain',
      metal: 'bronze', soil: 'soil', moss: 'moss', plaster: 'plaster', lacquer: 'lacquer_red'
    };
    if (byKind[o.kind]) return byKind[o.kind];
  }
  if (g > r * 1.04 && g > b * 1.04){
    if (s < 0.10) return 'roof_tile';
    if (l < 0.34) return 'moss';
    return (s > 0.20 && h > 60 && h < 110) ? 'bamboo' : 'leaf';
  }
  if (h > 55 && h < 95 && s > 0.14 && l < 0.42) return 'moss';
  if ((h < 22 || h > 338) && s > 0.40) return (l >= 0.62) ? 'cloth' : 'lacquer_red';
  if (l > 0.78) return 'window_paper';
  if (s < 0.09 && ((h >= 180 && h < 250) || (h >= 120 && h < 180))) return 'roof_tile';
  if (l < 0.40 && s > 0.20 && h >= 20 && h < 55) return 'timber';
  if (l < 0.28) return 'timber_red';
  if (l > 0.55 && s < 0.30) return (l > 0.68) ? 'plaster' : 'stone_deck';
  return 'plain';
}

/* ---------- 9. 对外接口 ---------- */
var WG_PBR = {
  on: WG_PBR_ON,
  ink: WG_PBR_INK,
  routeOn: WG_PBR_ROUTE,
  wtri: WG_PBR_WTRI,
  tint: WG_PBR_TINT,
  scale: WG_PBR_SCALE,
  get: function(name, opts){
    if (!WG_PBR_ON) return null;
    var rdr = (typeof WORLD !== 'undefined' && WORLD) ? WORLD.rdr : null;
    return pbrGet(rdr, name, opts);
  },
  route: pbrRoute,
  sets: Object.keys(SETS),
  mats: Object.keys(MATS),
  uniforms: WG_PBR_U,
  stat: WG_PBR_STAT,
  setWet: function(v){ WG_PBR_U.wet.value = Math.max(0, Math.min(1, +v || 0)); },
  get wet(){ return WG_PBR_U.wet.value; },
  precompile: function(){ return WG_PBR_ON ? 1 : 0; },
  prebake: function(only){
    if (!WG_PBR_ON) return 0;
    var names = only || Object.keys(SETS), n = 0;
    for (var i = 0; i < names.length; i++){
      try { bakeSet(names[i]); n++; } catch(e){ WG_PBR_STAT.errors++; }
    }
    return n;
  },
  debug: function(){
    return {
      on: WG_PBR_ON, ink: WG_PBR_INK, routeOn: WG_PBR_ROUTE, wtri: WG_PBR_WTRI,
      tint: WG_PBR_TINT, scale: WG_PBR_SCALE, tex: WG_PBR_TEX, wet: WG_PBR_U.wet.value,
      sets: WG_PBR_STAT.sets, mats: WG_PBR_STAT.mats, fallback: WG_PBR_STAT.fallback,
      errors: WG_PBR_STAT.errors, ms: Math.round(WG_PBR_STAT.ms),
      mb: +(WG_PBR_STAT.bytes / 1048576).toFixed(1)
    };
  }
};

try { window.WG_PBR = WG_PBR; } catch(_){}
})();
