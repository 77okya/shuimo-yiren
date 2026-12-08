/* ==========================================================
   WG_PBR —— 移植自 naiwa3d 的程序化材质烘焙与着色器注入系统
   适配 three r149（vUv / WebGLMultipleRenderTargets / sRGBEncoding / 无 compileAsync）

   结构：
     1. GLSL 噪声库 + MRT 三目标烘焙（albedo+alpha / ao-rough-metal / 16bit height）
     2. 二次烘焙：height→normal（Sobel）、albedo sqrt→sRGB 拷贝
     3. 中式古建材质库 surf(uv)：青石板 / 粉墙 / 黛瓦 / 朱漆 / 老木 / 麻石 /
        竹 / 窗纸 / 青铜 / 布 / 泥地 / 苔藓
     4. 材质工厂：MeshStandardMaterial + onBeforeCompile 注入
        三平面投影 / 宏观斑驳 / 接缝 AO / 雨水湿感 / 三平面法线
     5. 颜色 → 材质路由（wgPbrRoute），保留原色作 tint

   全部在 GPU 上一次性烘焙成贴图，运行时零噪声开销。
   ?pbr=0 完全回退到 MeshLambertMaterial 平涂。
   ========================================================== */
(function(){
'use strict';

/* ---------- 0. 开关 ---------- */
var WG_PBR_ON = (function(){
  try { return !/[?&]pbr=0/.test(location.search); } catch(_){ return true; }
})();
/* 贴图分辨率：?pbrtex=512|1024|2048，默认 1024；软渲染自动降到 512 */
var WG_PBR_TEX = (function(){
  try {
    var m = /[?&]pbrtex=(\d+)/.exec(location.search);
    if (m) return Math.max(64, Math.min(2048, +m[1]));
  } catch(_){}
  return 1024;
})();
/* 湿感总开关（雨水天气由 wgSetWeather 改写） */
var WG_PBR_U = {
  wet:   { value: 0.0 },
  time:  { value: 0.0 },
  rain:  { value: 0.0 }
};
/* 水墨收尾层（轮廓勾墨 / 墨分五色 / 宣纸纤维）。?pbrink=0 关掉，只看纯 PBR 质感。 */
var WG_PBR_INK = (function(){
  try { return !/[?&]pbrink=0/.test(location.search); } catch(_){ return true; }
})();
/* 世界空间三平面（静态场景贴图密度一致）。?pbrmat=obj 退回物体空间 */
var WG_PBR_WTRI = (function(){
  try { return !/[?&]pbrmat=obj/.test(location.search); } catch(_){ return true; }
})();
/* 贴图密度：naiwa3d 的 tile 是「真实米数」，游戏世界单位也是米（角色约 1.7 高），
   所以默认 1.0 就是正确密度。v88 首轮实拍用 2.2 时大墙面木纹被压成竖条，
   已回退到 1.0。?pbrscale=1.6 可整体加密（只适合小物件特写）。 */
var WG_PBR_SCALE = (function(){
  try {
    var m = /[?&]pbrscale=([\d.]+)/.exec(location.search);
    if (m) return Math.max(0.1, Math.min(8, +m[1]));
  } catch(_){}
  return 1.0;
})();
/* 只关材质路由（保留 v78 草叶/水浪层）：?pbrmat=0 */
var WG_PBR_ROUTE = (function(){
  try { return !/[?&]pbrmat=0/.test(location.search); } catch(_){ return true; }
})();
/* 游戏内 wgMat 路由统一用 tint 2（luma 重着色）：原色即最终色，只借贴图的明暗/法线/粗糙度，
   不会因为「贴图反照率 × 游戏色」而整体变暗。?pbrtint=0|1|2|3 可覆盖。 */
var WG_PBR_TINT = (function(){
  try {
    var m = /[?&]pbrtint=(\d)/.exec(location.search);
    if (m) return Math.max(0, Math.min(3, +m[1]));
  } catch(_){}
  return 2;
})();
var WG_PBR_STAT = { sets:0, bytes:0, ms:0, mats:0, fallback:0, errors:0 };

/* ==========================================================
   1. GLSL：顶点 + 噪声库 + emit（照搬 naiwa3d surface-shaders.js 的 e3）
   ========================================================== */
var PBR_VERT = [
  'in vec3 position; out vec2 vUv;',
  'void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }'
].join('\n');

var PBR_LIB = [
'precision highp float; precision highp int;',
'uniform vec4 uP; uniform float uSeed; uniform float uTexel;',
'in vec2 vUv;',
'layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2;',
'#define TAU 6.28318530718',
'#define sat(x) clamp(x, 0.0, 1.0)',
'#define OV(D, k) { float k_ = sat(k); nt = mix(nt, D, k_); ta = mix(ta, 0.0, k_); }',
'vec3 L(float r, float g, float b){ return pow(vec3(r, g, b), vec3(2.2)); }',
'uvec3 pcg3(uvec3 v){ v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }',
'vec3 h3(vec2 c, vec2 per, float s){ c = mod(c, per); return vec3(pcg3(uvec3(uint(c.x + 0.5), uint(c.y + 0.5), uint(s + uSeed)))) * (1.0 / 4294967296.0); }',
'float gn(vec2 p, vec2 per, float s){',
'  vec2 i = floor(p), f = p - i; vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);',
'  float a = dot(h3(i, per, s).xy * 2.0 - 1.0, f);',
'  float b = dot(h3(i + vec2(1.0, 0.0), per, s).xy * 2.0 - 1.0, f - vec2(1.0, 0.0));',
'  float c = dot(h3(i + vec2(0.0, 1.0), per, s).xy * 2.0 - 1.0, f - vec2(0.0, 1.0));',
'  float d = dot(h3(i + vec2(1.0, 1.0), per, s).xy * 2.0 - 1.0, f - vec2(1.0, 1.0));',
'  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);',
'}',
'float fbm(vec2 uv, vec2 f, int oct, float s){',
'  float a = 0.5, v = 0.0, t = 0.0;',
'  for (int i = 0; i < oct; i++){ v += a * gn(uv * f, f, s + float(i) * 7.0); t += a; a *= 0.5; f *= 2.0; }',
'  return sat(v / t * 1.8 + 0.5);',
'}',
'vec4 vor(vec2 p, vec2 per, float s){',
'  vec2 i = floor(p), f = p - i; float d1 = 9.0, d2 = 9.0; vec2 id = vec2(0.0);',
'  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){',
'    vec2 o = vec2(float(x), float(y)); vec3 r = h3(i + o, per, s); vec2 d = o + r.xy - f; float dd = dot(d, d);',
'    if (dd < d1){ d2 = d1; d1 = dd; id = vec2(r.z, fract(r.z * 37.0 + r.x * 11.0)); } else if (dd < d2) d2 = dd;',
'  }',
'  return vec4(sqrt(d1), sqrt(d2), id);',
'}',
'float scr(vec2 uv, float f, float s, float w, float ang, float spread, float dens){',
'  vec2 p = uv * f; vec2 i = floor(p); vec2 fr = p - i; float m = 0.0;',
'  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){',
'    vec2 o = vec2(float(x), float(y)); vec3 r = h3(i + o, vec2(f), s); vec3 r2 = h3(i + o, vec2(f), s + 31.0);',
'    vec2 c = o + r.xy - fr; float a = ang + (r.z - 0.5) * spread; vec2 dir = vec2(cos(a), sin(a));',
'    float al = dot(c, dir), ac = dot(c, vec2(-dir.y, dir.x)); float len = 0.15 + r2.x * 0.8;',
'    m = max(m, smoothstep(w, w * 0.3, abs(ac)) * smoothstep(len, len * 0.7, abs(al)) * step(r2.y, dens) * (0.35 + 0.65 * r2.z));',
'  }',
'  return m;',
'}',
'void emit(vec3 c, float a, float h, float ao, float r, float m){',
'  o0 = vec4(sqrt(clamp(c, 0.0, 1.0)), sat(a));',
'  o1 = vec4(sat(ao), clamp(r, 0.03, 1.0), sat(m), 1.0);',
'  float hh = sat(h) * 255.0; float fl = floor(hh); o2 = vec4(fl / 255.0, hh - fl, 0.0, 1.0);',
'}',
'float rustMask(vec2 uv, vec2 f, float th, float s){',
'  float n = fbm(uv, f, 5, s), g = fbm(uv, f * 14.0, 3, s + 50.0);',
'  return smoothstep(th, th + 0.14, n + (g - 0.5) * 0.3) * (0.5 + 0.5 * g);',
'}',
'float chipsF(vec2 uv, vec2 f, float s, float dens, float rmax){',
'  vec4 v = vor(uv * f, f, s); float e = fbm(uv, f * 3.0, 3, s + 3.0) - 0.5; float r = rmax * (0.25 + 0.75 * v.w);',
'  return step(v.z, dens) * smoothstep(r, r * 0.55, v.x + e * 0.6);',
'}',
'void paintDmg(vec2 uv, float amt, out float chip, out float stain, out float run){',
'  float wearN = fbm(uv, vec2(3.0), 6, 21.0);',
'  float zone = smoothstep(0.58, 0.82, fbm(uv, vec2(2.0), 3, 22.0));',
'  float dn = (0.012 + 0.085 * zone) * (0.5 + amt);',
'  float c1 = chipsF(uv, vec2(20.0, 11.0), 23.0, dn, 0.24);',
'  float c2 = chipsF(uv, vec2(64.0, 40.0), 24.0, dn * 1.6, 0.34);',
'  float th = 0.925 - 0.06 * amt;',
'  float c3 = smoothstep(th, th + 0.03, wearN + (fbm(uv, vec2(40.0), 3, 25.0) - 0.5) * 0.12);',
'  float s1 = scr(uv, 5.0, 26.0, 0.0035, 0.0, 0.4, 0.2 + 0.25 * amt);',
'  float s2 = scr(uv, 16.0, 27.0, 0.009, 1.57, 0.5, 0.12 + 0.2 * amt);',
'  float sbreak = smoothstep(0.4, 0.65, fbm(uv, vec2(50.0), 2, 28.0));',
'  chip = sat(max(max(c1, c2), max(c3, max(s1, s2) * sbreak)));',
'  vec4 v = vor(uv * vec2(20.0, 11.0), vec2(20.0, 11.0), 23.0);',
'  float b1 = step(v.z, dn) * smoothstep(0.42, 0.14, v.x) * (0.3 + 0.7 * v.w);',
'  float bn = fbm(uv, vec2(36.0), 4, 29.0);',
'  stain = sat(max(b1 * smoothstep(0.4, 0.7, bn) * 0.8, smoothstep(th - 0.03, th + 0.02, wearN) * smoothstep(0.4, 0.7, bn) * 0.7));',
'  float streak = fbm(uv, vec2(120.0, 1.0), 3, 30.0);',
'  float rr = 0.0;',
'  for (int i = 1; i <= 4; i++){',
'    vec2 q = uv + vec2(0.0, float(i) * 0.034);',
'    float src = max(chipsF(q, vec2(20.0, 11.0), 23.0, dn, 0.24), smoothstep(th, th + 0.03, fbm(q, vec2(3.0), 6, 21.0)));',
'    rr = max(rr, src * (1.0 - float(i) / 5.0));',
'  }',
'  run = rr * smoothstep(0.5, 0.78, streak);',
'}',
/* 共享漆面损伤叠层（朱漆/彩画用）：在底色 nt/ta 上叠脏污、锈流、底漆、钢面 */
'void paintLayers(vec2 uv, float chip, float stain, float run, float shade, float baseR, out vec3 nt, out float ta, out float h, out float ao, out float r, out float m){',
'  float fine = fbm(uv, vec2(260.0), 2, 1.0), mid = fbm(uv, vec2(16.0), 4, 2.0), big = fbm(uv, vec2(2.0), 4, 3.0);',
'  float chalk = smoothstep(0.3, 0.8, fbm(uv, vec2(1.0, 2.0), 4, 4.0));',
'  float dirt = smoothstep(0.42, 0.85, fbm(uv, vec2(3.0, 2.0), 5, 5.0));',
'  float vs1 = fbm(uv, vec2(70.0, 1.0), 3, 6.0), vs2 = fbm(uv, vec2(22.0, 1.0), 3, 16.0), vs3 = fbm(uv, vec2(9.0, 2.0), 3, 17.0);',
'  float steel = smoothstep(0.55, 0.8, chip);',
'  float primer = smoothstep(0.15, 0.4, chip) * (1.0 - steel);',
'  float rustN = fbm(uv, vec2(60.0), 4, 7.0);',
'  float fresh = steel * smoothstep(0.78, 0.86, fbm(uv, vec2(25.0), 3, 8.0));',
'  vec3 rustC = mix(L(0.2, 0.135, 0.105), L(0.36, 0.23, 0.15), rustN);',
'  rustC = mix(rustC, L(0.5, 0.33, 0.18), smoothstep(0.7, 0.95, fbm(uv, vec2(120.0), 2, 9.0)) * 0.5);',
'  nt = vec3(0.0); ta = shade * (0.9 + 0.2 * (mid - 0.5) + 0.2 * (big - 0.5));',
'  float df = sat(dirt * 0.3 + smoothstep(0.55, 0.85, vs1) * 0.3 * (0.4 + dirt) + smoothstep(0.55, 0.8, vs2) * 0.38 * (0.3 + dirt) + smoothstep(0.5, 0.8, vs3) * 0.2);',
'  float clean = smoothstep(0.6, 0.85, 1.0 - vs2) * 0.5;',
'  float rs = sat(stain * 0.7 + run * 0.85);',
'  ta *= 1.0 + clean * 0.08 - chalk * 0.06;',
'  OV(vec3(0.72), chalk * 0.075 + clean * 0.02);',
'  OV(L(0.24, 0.22, 0.19), df * 0.42);',
'  OV(mix(L(0.3, 0.2, 0.14), L(0.44, 0.28, 0.16), rustN), rs * 0.5);',
'  OV(mix(L(0.5, 0.25, 0.2), L(0.55, 0.54, 0.5), 0.35), primer);',
'  OV(rustC, steel);',
'  OV(L(0.55, 0.55, 0.57), fresh);',
'  h = 0.62 + (fine - 0.5) * 0.05 + (mid - 0.5) * 0.04;',
'  h = mix(h, 0.5, primer); h = mix(h, 0.36 + rustN * 0.14, steel); h += rs * 0.02 * rustN;',
'  r = baseR + chalk * 0.26 + df * 0.3 - clean * 0.06 + (mid - 0.5) * 0.14 + (big - 0.5) * 0.1;',
'  r = mix(r, 0.75, primer); r = mix(r, 0.92, steel); r = mix(r, 0.35, fresh); r = mix(r, 0.72, rs * 0.6);',
'  m = fresh * 0.95 + (steel - fresh) * 0.15;',
'  ao = 1.0 - steel * 0.25 - primer * 0.1;',
'}',
''
].join('\n');

var PBR_MAIN = 'void main(){ surf(vUv); }';

/* ==========================================================
   2. 二次烘焙着色器
   ========================================================== */
var PBR_NORMAL_FRAG = [
'precision highp float;',
'uniform sampler2D tH; uniform vec2 uK; uniform float uTexel; in vec2 vUv; out vec4 o;',
'float H(vec2 uv){ vec4 t = texture(tH, uv); return t.r + t.g / 255.0; }',
'void main(){',
'  vec2 e = vec2(uTexel, 0.0);',
'  float l = H(vUv - e.xy), r = H(vUv + e.xy), d = H(vUv - e.yx), u = H(vUv + e.yx);',
'  float ld = H(vUv - e.xx), rd = H(vUv + vec2(e.x, -e.x)), lu = H(vUv + vec2(-e.x, e.x)), ru = H(vUv + e.xx);',
'  float gx = (r - l) * 0.5 + (ru + rd - lu - ld) * 0.25, gy = (u - d) * 0.5 + (ru + lu - rd - ld) * 0.25;',
'  vec3 n = normalize(vec3(-gx * uK.x, -gy * uK.y, 1.0));',
'  o = vec4(n * 0.5 + 0.5, 1.0);',
'}'
].join('\n');

var PBR_COPY_FRAG = [
'precision highp float;',
'uniform sampler2D tA; uniform float uSq; in vec2 vUv; out vec4 o;',
'void main(){ vec4 t = texture(tA, vUv); o = uSq > 0.5 ? vec4(t.rgb * t.rgb, t.a) : t; }'
].join('\n');

/* ==========================================================
   3. 中式古建材质库 —— 每支 surf(uv) 输出
      emit(albedo, alpha, height, ao, roughness, metalness)
   ========================================================== */
var PBR_SURF = {};

/* 青石板：错缝条石铺装，缝里长苔，走动处磨亮 */
PBR_SURF.flagstone = [
'void surf(vec2 uv){',
'  float rows = 3.0;',
'  float rowF = uv.y * rows; float row = floor(rowF); float ry = fract(rowF);',
'  vec3 rid = h3(vec2(row, 0.0), vec2(rows, 1.0), 3.0);',
'  float within = (rid.x < 0.34) ? 3.0 : 2.0;',
'  float split = 0.5 + (rid.y - 0.5) * 0.22;',
'  float colF = uv.x * within; float colI = floor(colF); float cx = fract(colF);',
'  vec3 cid = h3(vec2(colI, row), vec2(within, rows), 7.0);',
'  float jit = (fbm(uv, vec2(18.0), 3, 4.0) - 0.5) * 0.004;',
'  float jw = 0.0026;',
'  float dwx = (within == 3.0 ? min(abs(cx - 0.3333), min(abs(cx - 0.6666), min(cx, 1.0 - cx)))',
'                             : min(abs(cx - split), min(cx, 1.0 - cx))) / within;',
'  float dh = min(ry, 1.0 - ry) / rows;',
'  float d = min(dwx, dh) + jit;',
'  float jaa = fwidth(d) + 1e-5;',
'  float joint = 1.0 - smoothstep(jw * 0.6 - jaa, jw + jaa, d);',
'  float edge = 1.0 - smoothstep(jw, jw * 4.0, d);',
'  float tilt = (cid.x - 0.5) * 0.5;',
'  float lump = fbm(uv * vec2(within, rows) * 1.4 + cid.xy * 3.0, vec2(6.0), 4, 9.0);',
'  float broad = fbm(uv, vec2(2.0, 3.0), 4, 11.0);',
'  float fine = fbm(uv, vec2(140.0, 150.0), 3, 12.0);',
'  vec3 st = mix(L(0.52, 0.535, 0.525), L(0.61, 0.615, 0.60), cid.y);',
'  st = mix(st, L(0.46, 0.49, 0.505), smoothstep(0.62, 0.95, cid.z));',
'  st *= 0.86 + 0.28 * lump + 0.10 * (fine - 0.5);',
'  float pit = smoothstep(0.72, 0.86, fbm(uv, vec2(70.0), 3, 13.0));',
'  st *= 1.0 - pit * 0.3;',
'  float damp = smoothstep(0.42, 0.72, broad);',
'  st *= 1.0 - damp * 0.24;',
'  st = mix(st, st * vec3(0.86, 0.93, 0.90), 0.30);',
'  float mossN = fbm(uv, vec2(9.0, 7.0), 4, 17.0);',
'  /* 苔藓只长在缝里和少数暗板上；naiwa3d 原版阈值偏低，铺满整条街时整片发绿 */',
'  float moss = smoothstep(0.56, 0.80, mossN) * (1.0 - smoothstep(0.0, 0.09, d));',
'  moss = max(moss, smoothstep(0.70, 0.90, mossN) * edge * 0.35);',
'  vec3 mossC = mix(L(0.16, 0.23, 0.13), L(0.24, 0.30, 0.16), mossN);',
'  vec3 col = mix(st, mossC, moss * 0.72);',
'  col = mix(col, L(0.09, 0.10, 0.10), joint * 0.8);',
'  float h = 0.52 + (lump - 0.5) * 0.30 + tilt * 0.06 - pit * 0.10;',
'  h = mix(h, 0.14, joint);',
'  float rgh = mix(0.42, 0.16, damp) + (fine - 0.5) * 0.10 - pit * 0.06;',
'  rgh = mix(rgh, 0.7, max(moss * 0.8, joint * 0.55));',
'  rgh += smoothstep(0.75, 1.0, cid.z) * 0.05;',
'  float ao = mix(0.75, 1.0, smoothstep(0.0, 0.06, d)) * (1.0 - moss * 0.15);',
'  emit(col * (1.0 - damp * 0.1), 1.0, h, ao + joint * 0.55, clamp(rgh, 0.08, 0.95), 0.0);',
'}'
].join('\n');

/* 黛瓦：竖向筒瓦垄，瓦当叠压，垄沟积苔 */
PBR_SURF.pantile = [
'void surf(vec2 uv){',
'  float cols = 7.0, rows = 9.0;',
'  float x = uv.x * cols; float cx = fract(x);',
'  float rowF = uv.y * rows; float row = floor(rowF); float ry = fract(rowF);',
'  float prof = sin(cx * 3.14159265);',
'  float valley = 1.0 - smoothstep(0.10, 0.46, prof);',
'  float crown = smoothstep(0.55, 1.0, prof);',
'  float lip = smoothstep(0.0, 0.06, ry) * (1.0 - smoothstep(0.06, 0.30, ry));',
'  float under = smoothstep(0.30, 0.62, ry);',
'  vec3 tid = h3(vec2(floor(x), row), vec2(cols, rows), 21.0);',
'  float wav = (fbm(uv * vec2(3.0, 5.0), vec2(8.0), 3, 23.0) - 0.5) * 0.10;',
'  float sh = (tid.x - 0.5) * 0.24;',
'  float grime = fbm(uv * vec2(2.0, 4.0), vec2(5.0), 5, 24.0);',
'  float fine = fbm(uv, vec2(64.0, 72.0), 3, 25.0);',
'  float streak = fbm(uv * vec2(9.0, 1.6), vec2(24.0, 3.0), 4, 26.0);',
'  vec3 base = L(0.47, 0.48, 0.495);',
'  vec3 c = base * (0.90 + 0.30 * prof) * (0.90 + 0.22 * tid.y + sh);',
'  c *= 1.0 - valley * 0.38 - under * 0.15;',
'  c *= 1.0 + lip * 0.34;',
'  c *= 0.88 + 0.22 * streak;',
'  float moss = smoothstep(0.52, 0.82, grime) * (0.35 + 0.65 * valley);',
'  c = mix(c, L(0.14, 0.17, 0.12), moss * 0.55);',
'  c = mix(c, L(0.34, 0.35, 0.34), smoothstep(0.86, 1.0, tid.z) * crown * 0.35);',
'  c *= 0.97 + 0.06 * (fine - 0.5);',
'  float h = 0.34 + prof * 0.46 - under * 0.10 + lip * 0.06 + wav;',
'  float rgh = 0.5 - crown * 0.06 + (fine - 0.5) * 0.09 + valley * 0.10 + moss * 0.2;',
'  float ao = mix(0.55, 1.0, prof) * (1.0 - under * 0.18);',
'  emit(c, 1.0, h, ao, clamp(rgh, 0.12, 0.8), 0.0);',
'}'
].join('\n');

/* 粉墙：纸筋灰抹面，抹刀压光带 + 砂粒 + 稀疏雨痕 + 墙脚返潮 */
PBR_SURF.limewash = [
'void surf(vec2 uv){',
'  vec2 p = uv;',
'  float drift = fbm(p, vec2(2.4, 2.0), 4, 41.0);',
'  vec2 q = p + (vec2(fbm(p, vec2(2.2, 1.7), 3, 42.0), fbm(p.yx, vec2(1.9, 2.4), 3, 43.0)) - 0.5) * 0.42;',
'  float trowel = fbm(vec2(q.x * 2.6 + q.y * 0.8, q.y * 3.4), vec2(3.0, 2.4), 3, 44.0);',
'  float grain = fbm(p, vec2(118.0, 106.0), 3, 45.0);',
'  float grit  = fbm(p, vec2(37.0, 33.0), 2, 46.0);',
'  float runF = fbm(vec2(p.x * 7.0, p.y * 1.3), vec2(9.0, 3.0), 3, 47.0);',
'  float runB = fbm(vec2(p.x * 9.0, p.y * 0.8), vec2(6.0, 2.0), 3, 48.0);',
'  float run = smoothstep(0.60, 0.80, runF) * smoothstep(0.30, 0.62, runB)',
'            * smoothstep(0.0, 0.10, p.y) * smoothstep(1.0, 0.86, p.y);',
'  float damp = smoothstep(0.16, 0.0, p.y) * smoothstep(0.34, 0.66, fbm(p, vec2(7.0, 12.0), 3, 49.0));',
'  vec3 lime = L(0.845, 0.818, 0.792);',
'  lime *= 1.0 + (drift - 0.5) * 0.075;',
'  lime *= 1.0 + (trowel - 0.5) * 0.055;',
'  lime *= 1.0 + (grit - 0.5) * 0.070 + (grain - 0.5) * 0.045;',
'  lime = mix(lime, L(0.70, 0.695, 0.665), run * 0.20);',
'  lime = mix(lime, L(0.52, 0.545, 0.50), damp * 0.30);',
'  float h = 0.50 + (trowel - 0.5) * 0.10 + (grain - 0.5) * 0.05 - run * 0.03;',
'  float rgh = 0.90 + (trowel - 0.5) * 0.06 - run * 0.05 - damp * 0.04;',
'  float ao = 1.0 - damp * 0.12 - run * 0.04;',
'  emit(lime, 1.0, h, clamp(ao, 0.6, 1.0), clamp(rgh, 0.60, 0.98), 0.0);',
'}'
].join('\n');

/* 老木：年轮 + 纤维 + 节疤 + 风化发灰 + 干裂 */
PBR_SURF.timber = [
'void surf(vec2 uv){',
'  vec4 kv = vor(uv * vec2(2.0, 4.0), vec2(2.0, 4.0), 1.0); float isK = step(kv.z, 0.3);',
'  float knot = isK * smoothstep(0.2, 0.0, kv.x), core = isK * smoothstep(0.05, 0.03, kv.x);',
'  float wob = fbm(uv, vec2(1.0, 3.0), 3, 2.0);',
'  float ring = fract(uv.y * 44.0 + (wob - 0.5) * 2.4 + knot * knot * 4.0 + (fbm(uv, vec2(4.0, 30.0), 2, 12.0) - 0.5) * 0.35);',
'  float late = smoothstep(0.5, 0.92, ring) * (1.0 - smoothstep(0.92, 1.0, ring));',
'  float fib = fbm(uv, vec2(3.0, 260.0), 3, 3.0), fib2 = fbm(uv, vec2(8.0, 90.0), 3, 4.0);',
'  float saw = 0.5 + 0.5 * sin((uv.x + 0.02 * sin(uv.y * TAU * 2.0)) * TAU * 240.0);',
'  float sawK = smoothstep(0.35, 0.7, fbm(uv, vec2(3.0), 3, 5.0));',
'  float grey = smoothstep(0.2, 0.68, fbm(uv, vec2(2.0, 3.0), 5, 6.0));',
'  float crack = smoothstep(0.84, 0.87, fbm(uv, vec2(2.0, 110.0), 3, 7.0)) * smoothstep(0.45, 0.65, fbm(uv, vec2(5.0, 3.0), 3, 8.0));',
'  vec3 early = L(0.58, 0.49, 0.38), lateC = L(0.36, 0.28, 0.2);',
'  float bigv = fbm(uv, vec2(1.0, 2.0), 3, 21.0);',
'  vec3 col = mix(early, lateC, late * 0.9) * (0.85 + 0.6 * (fib - 0.5) + 0.4 * (fib2 - 0.5)) * (0.78 + 0.44 * bigv);',
'  col = mix(col, lateC * 0.8, knot * 0.5); col = mix(col, L(0.28, 0.17, 0.09), core);',
'  col = mix(col, L(0.47, 0.465, 0.45) * (0.7 + 0.6 * fib) * (1.0 - late * 0.3), grey * 0.82);',
'  float dirt = smoothstep(0.55, 0.85, fbm(uv, vec2(4.0), 5, 9.0)); col *= 1.0 - dirt * 0.35;',
'  col *= 1.0 - crack * 0.55;',
'  float h = 0.5 + (fib - 0.5) * 0.4 + (late - 0.5) * 0.2 - (saw - 0.5) * 0.12 * sawK + (fib2 - 0.5) * 0.15 - crack * 0.3 + core * 0.05;',
'  emit(col, 1.0, h, 1.0 - crack * 0.5, 0.82 + (fib - 0.5) * 0.15 + grey * 0.08 - core * 0.15, 0.0);',
'}'
].join('\n');

/* 朱漆：漆面剥落露出底漆与木胎，锈流与粉化；alpha 通道带漆层覆盖率（tint 1 用） */
PBR_SURF.lacquer = [
'void surf(vec2 uv){',
'  float chip, stain, run; paintDmg(uv, uP.x, chip, stain, run);',
'  vec3 nt; float ta, h, ao, r, m;',
'  paintLayers(uv, chip, stain, run, 0.8, 0.34, nt, ta, h, ao, r, m);',
'  emit(nt, ta, h, ao, r, m);',
'}'
].join('\n');

/* 麻石：粗凿花岗条石，凿痕 + 麻点 + 棱角崩缺 */
PBR_SURF.granite = [
'void surf(vec2 uv){',
'  float big = fbm(uv, vec2(2.0), 5, 1.0), mid = fbm(uv, vec2(14.0), 5, 2.0), fine = fbm(uv, vec2(200.0), 3, 3.0);',
'  float chisel = fbm(uv, vec2(6.0, 46.0), 4, 4.0);',
'  float chipN = fbm(uv, vec2(9.0), 4, 5.0);',
'  vec4 sp = vor(uv * 150.0, vec2(150.0), 6.0); float speck = smoothstep(0.42, 0.12, sp.x) * step(sp.z, 0.7);',
'  vec4 po = vor(uv * 90.0, vec2(90.0), 7.0); float pore = step(po.z, 0.4) * smoothstep(0.2 * po.w + 0.04, 0.02, po.x);',
'  float chip = smoothstep(0.80, 0.86, chipN + (fine - 0.5) * 0.10);',
'  vec2 dj = min(uv, 1.0 - uv); float jd = min(dj.x, dj.y);',
'  float joint = smoothstep(0.0030, 0.0014, jd), jstain = smoothstep(0.08, 0.0, jd + (mid - 0.5) * 0.05);',
'  vec3 col = L(0.62, 0.60, 0.555) * (0.76 + 0.34 * big + 0.22 * (mid - 0.5) + 0.14 * (chisel - 0.5));',
'  col = mix(col, L(0.30, 0.29, 0.28), speck * 0.55);',
'  col = mix(col, L(0.74, 0.71, 0.65), smoothstep(0.6, 0.9, sp.w) * speck * 0.35);',
'  col *= 1.0 - pore * 0.45;',
'  col = mix(col, L(0.62, 0.60, 0.55) * (0.8 + 0.4 * fine), chip * 0.8);',
'  col *= 1.0 - jstain * 0.28; col = mix(col, L(0.09, 0.09, 0.085), joint);',
'  float h = 0.56 + (chisel - 0.5) * 0.26 + (mid - 0.5) * 0.16 + (fine - 0.5) * 0.10 - pore * 0.30;',
'  h = mix(h, 0.40 + (fine - 0.5) * 0.12, chip); h = mix(h, 0.06, joint);',
'  float r = 0.86 + (mid - 0.5) * 0.16 - speck * 0.10; r = mix(r, 0.94, chip); r = mix(r, 0.6, jstain * 0.3);',
'  float ao = 1.0 - pore * 0.45 - joint * 0.6 - chip * 0.12;',
'  emit(col, 1.0, h, ao, clamp(r, 0.4, 0.98), 0.0);',
'}'
].join('\n');

/* 竹：竖向纤维 + 竹节 + 蜡质表皮（alpha 留给 tint） */
PBR_SURF.bamboo = [
'void surf(vec2 uv){',
'  float nodes = 3.0; float y = uv.y * nodes; float ny = fract(y); float ni = floor(y);',
'  vec3 nid = h3(vec2(ni, 0.0), vec2(nodes, 1.0), 3.0);',
'  float ringD = min(ny, 1.0 - ny);',
'  float node = 1.0 - smoothstep(0.0, 0.035, ringD);',
'  float nodeG = smoothstep(0.035, 0.10, ringD) * (1.0 - smoothstep(0.10, 0.30, ringD));',
'  float fib = fbm(uv, vec2(160.0, 3.0), 3, 4.0), fib2 = fbm(uv, vec2(40.0, 2.0), 3, 5.0);',
'  float blot = fbm(uv, vec2(3.0, 5.0), 4, 6.0), fine = fbm(uv, vec2(220.0), 2, 7.0);',
'  float age = smoothstep(0.45, 0.85, fbm(uv, vec2(2.0, 4.0), 4, 8.0));',
'  vec3 c = mix(L(0.42, 0.50, 0.26), L(0.55, 0.58, 0.30), blot);',
'  c = mix(c, L(0.62, 0.56, 0.34), age * 0.55);',
'  c *= 0.86 + 0.22 * (fib - 0.5) + 0.14 * (fib2 - 0.5) + 0.05 * (fine - 0.5);',
'  c = mix(c, L(0.20, 0.19, 0.13), node * 0.75);',
'  c *= 1.0 + nodeG * 0.10;',
'  c *= 0.92 + 0.16 * (nid.x - 0.5);',
'  float h = 0.52 + (fib - 0.5) * 0.16 + (fib2 - 0.5) * 0.10 - node * 0.30 + nodeG * 0.12;',
'  float r = 0.42 + (fib - 0.5) * 0.14 + age * 0.22 + node * 0.3;',
'  emit(c, 1.0, h, 1.0 - node * 0.4, clamp(r, 0.2, 0.9), 0.0);',
'}'
].join('\n');

/* 窗纸：桑皮纸纤维 + 浆糊斑 + 透光不匀 */
PBR_SURF.paper = [
'void surf(vec2 uv){',
'  float fibA = fbm(uv, vec2(180.0, 26.0), 3, 1.0), fibB = fbm(uv, vec2(22.0, 170.0), 3, 2.0);',
'  float fib = max(fibA, fibB);',
'  float cloud = fbm(uv, vec2(3.0, 4.0), 5, 3.0), mid = fbm(uv, vec2(18.0), 4, 4.0), fine = fbm(uv, vec2(240.0), 2, 5.0);',
'  float paste = smoothstep(0.62, 0.80, fbm(uv, vec2(7.0, 9.0), 4, 6.0));',
'  float tear = smoothstep(0.90, 0.93, fbm(uv, vec2(5.0), 5, 7.0) + (fine - 0.5) * 0.08);',
'  vec3 c = L(0.86, 0.82, 0.70);',
'  c *= 0.90 + 0.16 * (cloud - 0.5) + 0.10 * (mid - 0.5) + 0.08 * (fib - 0.5) + 0.04 * (fine - 0.5);',
'  c = mix(c, L(0.74, 0.68, 0.52), paste * 0.35);',
'  c = mix(c, L(0.42, 0.37, 0.27), tear * 0.6);',
'  float h = 0.5 + (fib - 0.5) * 0.14 + (mid - 0.5) * 0.08 + paste * 0.06 - tear * 0.25;',
'  float r = 0.92 + (mid - 0.5) * 0.06 - paste * 0.10;',
'  emit(c, 1.0, h, 1.0 - tear * 0.3, clamp(r, 0.6, 0.99), 0.0);',
'}'
].join('\n');

/* 青铜：铸件砂眼 + 铜绿锈斑 + 磨亮棱边 */
PBR_SURF.bronze = [
'void surf(vec2 uv){',
'  float big = fbm(uv, vec2(2.0), 5, 1.0), mid = fbm(uv, vec2(16.0), 4, 2.0), fine = fbm(uv, vec2(240.0), 2, 3.0);',
'  /* 铜绿：低频大块 + 中频过渡，避免出现迷彩式的硬边斑块 */',
'  float pn = fbm(uv, vec2(4.0, 5.0), 5, 4.0) * 0.55 + fbm(uv, vec2(13.0, 15.0), 4, 9.0) * 0.45;',
'  float pat = smoothstep(0.40, 0.78, pn + (mid - 0.5) * 0.14);',
'  float patFine = smoothstep(0.35, 0.75, fbm(uv, vec2(44.0), 3, 5.0));',
'  vec4 pv = vor(uv * 110.0, vec2(110.0), 6.0); float pit = step(pv.z, 0.35) * smoothstep(0.24 * pv.w + 0.04, 0.02, pv.x);',
'  float s1 = scr(uv, 9.0, 7.0, 0.006, 0.3, 6.3, 0.6), s2 = scr(uv, 30.0, 8.0, 0.012, 1.1, 6.3, 0.45);',
'  float sc = sat(max(s1, s2 * 0.7));',
'  vec3 metalC = mix(L(0.56, 0.43, 0.25), L(0.68, 0.53, 0.30), mid);',
'  vec3 patC = mix(L(0.40, 0.48, 0.40), L(0.48, 0.57, 0.48), patFine);',
'  vec3 c = mix(metalC, patC, pat * 0.38);',
'  c = mix(c, L(0.68, 0.54, 0.30), sc * (1.0 - pat * 0.7) * 0.5);',
'  c *= 1.0 - pit * 0.5; c *= 0.90 + 0.22 * big + 0.08 * (fine - 0.5);',
'  float h = 0.5 + (mid - 0.5) * 0.10 + (fine - 0.5) * 0.05 + pat * 0.08 * patFine - pit * 0.28 - sc * 0.08;',
'  float r = mix(0.36, 0.84, pat) + (mid - 0.5) * 0.12 - sc * 0.12;',
'  float m = mix(1.0, 0.22, pat);',
'  emit(c, 1.0, h, 1.0 - pit * 0.4, clamp(r, 0.16, 0.95), m);',
'}'
].join('\n');

/* 布：平纹经纬交织（alpha 承载覆盖度，颜色交给 tint） */
PBR_SURF.cloth = [
'void surf(vec2 uv){',
'  float f = 36.0; vec2 p = uv * f; vec2 i = floor(p), q = fract(p);',
'  float top = mod(i.x + i.y, 2.0);',
'  float pw = sin(q.x * 3.14159), pf = sin(q.y * 3.14159);',
'  float h = top > 0.5 ? pw * (0.6 + 0.4 * pf) : pf * (0.6 + 0.4 * pw) * 0.85;',
'  float fz = fbm(uv, vec2(150.0), 3, 1.0), big = fbm(uv, vec2(2.0), 4, 2.0);',
'  float thr = h3(vec2(top > 0.5 ? i.x : i.y, top), vec2(f), 3.0).x;',
'  float ta = 0.9 * (0.55 + 0.45 * h) * (0.85 + 0.2 * (thr - 0.5) + 0.2 * (fz - 0.5) + 0.2 * (big - 0.5));',
'  emit(vec3(0.0), ta, 0.2 + h * 0.7 + (fz - 0.5) * 0.15, 0.5 + 0.5 * h, 0.92, 0.0);',
'}'
].join('\n');

/* 泥地：夯土 + 砂砾 + 干裂纹 + 积水洼 */
PBR_SURF.soil = [
'void surf(vec2 uv){',
'  float big = fbm(uv, vec2(2.0), 5, 1.0), mid = fbm(uv, vec2(11.0), 5, 2.0), fine = fbm(uv, vec2(190.0), 3, 3.0);',
'  vec2 wu = uv + (vec2(fbm(uv, vec2(5.0), 3, 4.0), fbm(uv, vec2(5.0), 3, 5.0)) - 0.5) * 0.14;',
'  vec4 cr = vor(wu * 4.0, vec2(4.0), 6.0);',
'  float crack = smoothstep(0.006, 0.0016, cr.y - cr.x) * smoothstep(0.42, 0.62, fbm(uv, vec2(3.0), 2, 7.0));',
'  vec4 gv = vor(uv * 60.0, vec2(60.0), 8.0); float gravel = smoothstep(0.42, 0.18, gv.x) * step(gv.z, 0.45);',
'  vec4 gv2 = vor(uv * 170.0, vec2(170.0), 9.0); float grit = smoothstep(0.4, 0.12, gv2.x) * step(gv2.z, 0.6);',
'  float puddle = smoothstep(0.60, 0.80, fbm(uv + 0.37, vec2(3.0), 4, 10.0));',
'  vec3 col = L(0.42, 0.35, 0.26) * (0.76 + 0.34 * big + 0.24 * (mid - 0.5) + 0.10 * (fine - 0.5));',
'  vec3 gc = mix(L(0.32, 0.30, 0.27), L(0.60, 0.56, 0.48), gv.w);',
'  col = mix(col, gc, gravel * 0.75); col = mix(col, gc * 1.1, grit * 0.35);',
'  col *= 1.0 - crack * 0.6;',
'  col = mix(col, col * vec3(0.62, 0.60, 0.56), puddle * 0.7);',
'  float h = 0.5 + (mid - 0.5) * 0.24 + (fine - 0.5) * 0.12 + gravel * 0.18 + grit * 0.05 - crack * 0.26;',
'  h = mix(h, 0.30, puddle * 0.85);',
'  float r = 0.93 + (mid - 0.5) * 0.10 - gravel * 0.10; r = mix(r, 0.14, puddle * 0.9);',
'  float ao = 1.0 - crack * 0.5 - gravel * 0.08;',
'  emit(col, 1.0, h, ao, clamp(r, 0.10, 0.99), 0.0);',
'}'
].join('\n');

/* 苔藓：绒团 + 孢蒴 + 湿暗底 */
PBR_SURF.moss = [
'void surf(vec2 uv){',
'  float big = fbm(uv, vec2(3.0), 5, 1.0), mid = fbm(uv, vec2(15.0), 5, 2.0), fine = fbm(uv, vec2(120.0), 3, 3.0);',
'  vec4 cv = vor(uv * 34.0, vec2(34.0), 4.0);',
'  float clump = smoothstep(0.55, 0.10, cv.x);',
'  vec4 sv = vor(uv * 150.0, vec2(150.0), 5.0); float tuft = smoothstep(0.38, 0.08, sv.x) * step(sv.z, 0.55);',
'  float bare = smoothstep(0.70, 0.86, fbm(uv, vec2(4.0), 4, 6.0));',
'  vec3 c = mix(L(0.16, 0.24, 0.10), L(0.32, 0.42, 0.16), clump * 0.7 + mid * 0.3);',
'  c = mix(c, L(0.46, 0.52, 0.22), tuft * 0.5);',
'  c *= 0.80 + 0.34 * big + 0.12 * (fine - 0.5);',
'  c = mix(c, L(0.26, 0.22, 0.17) * (0.8 + 0.4 * mid), bare * 0.8);',
'  float h = 0.36 + clump * 0.34 + tuft * 0.16 + (mid - 0.5) * 0.14 + (fine - 0.5) * 0.08;',
'  h = mix(h, 0.22 + (fine - 0.5) * 0.08, bare);',
'  float r = 0.94 - clump * 0.06 + (fine - 0.5) * 0.08;',
'  float ao = mix(0.62, 1.0, clump) * (1.0 - bare * 0.15);',
'  emit(c, 1.0, h, ao, clamp(r, 0.5, 0.99), 0.0);',
'}'
].join('\n');

/* ==========================================================
   4. 材质参数表：c3（贴图集）与 l1（材质预设）
   ========================================================== */
/* size: 相对分辨率；tile: 一个 repeat 覆盖的米数；bump: 法线强度 */
var PBR_SETS = {
  flagstone: { fn:'flagstone', size:0.5, tile:4,    bump:4.0 },
  pantile:   { fn:'pantile',   size:0.5, tile:[1.15,1.35], bump:9.0 },
  limewash:  { fn:'limewash',  size:0.5, tile:3,    bump:2.2 },
  timber:    { fn:'timber',    size:0.5, tile:1.2,  bump:2.6 },
  lacquer:   { fn:'lacquer',   size:0.5, tile:2.0,  bump:2.2, p:[0.45] },
  granite:   { fn:'granite',   size:0.5, tile:2.0,  bump:4.5 },
  bamboo:    { fn:'bamboo',    size:0.5, tile:[0.5,1.5], bump:3.0 },
  paper:     { fn:'paper',     size:0.5, tile:1.2,  bump:1.4 },
  bronze:    { fn:'bronze',    size:0.5, tile:1.0,  bump:2.4 },
  cloth:     { fn:'cloth',     size:0.25, tile:0.5, bump:1.6 },
  soil:      { fn:'soil',      size:0.5, tile:3.0,  bump:3.2 },
  moss:      { fn:'moss',      size:0.5, tile:1.6,  bump:3.6 }
};

/* tint: 0=乘算 1=加法(rgb+diffuse*alpha) 2=luma 重着色 3=全乘
   wet: [压暗, 粗糙度乘子, 竖面水渍权重, 水珠]
   macro: [明度对比, 粗糙度扰动, 世界频率, 污渍量] */
var PBR_MATS = {
  stone_paving:   { set:'flagstone', tint:0, rough:1.12, metal:0.0, wet:[0.55,0.40,0.5,0.0],  macro:[0.14,0.12,0.85,0.22], nrm:1.0 },
  stone_deck:     { set:'flagstone', tint:0, rough:1.30, metal:0.0, wet:[0.20,0.55,0.32,0.03], macro:[0.16,0.10,0.60,0.28], nrm:0.55, scale:1.6 },
  stone_wall:     { set:'granite',   tint:0, rough:1.05, metal:0.0, wet:[0.30,0.62,0.6,0.25],  macro:[0.20,0.11,0.32,0.45], nrm:1.0 },
  stone_kerb:     { set:'granite',   tint:2, rough:1.10, metal:0.0, wet:[0.35,0.42,0.55,0.2],  macro:[0.24,0.12,0.40,0.40], nrm:1.0 },
  roof_tile:      { set:'pantile',   tint:0, rough:0.92, metal:0.0, wet:[0.06,0.80,0.45,0.15], macro:[0.24,0.16,0.32,0.34], nrm:1.0, side:2 },
  roof_ridge:     { set:'pantile',   tint:0, rough:1.20, metal:0.0, wet:[0.05,0.80,0.7,0.4],   macro:[0.22,0.16,0.26,0.42], nrm:1.0, side:2 },
  plaster:        { set:'limewash',  tint:0, rough:1.12, metal:0.0, wet:[0.09,0.66,0.22,0.10], macro:[0.05,0.08,5.0,0.18],  nrm:0.6 },
  plaster_stained:{ set:'limewash',  tint:2, rough:1.22, metal:0.0, wet:[0.16,0.72,0.26,0.12], macro:[0.06,0.09,4.4,0.26],  nrm:0.65 },
  timber:         { set:'timber',    tint:2, rough:1.10, metal:0.0, wet:[0.12,0.78,0.65,0.5],  macro:[0.24,0.18,0.30,0.55], nrm:1.0 },
  timber_red:     { set:'timber',    tint:2, rough:1.00, metal:0.0, wet:[0.10,0.80,0.70,0.6],  macro:[0.14,0.10,0.25,0.60], nrm:1.0 },
  lacquer_red:    { set:'lacquer',   tint:1, rough:1.05, metal:0.0, wet:[0.06,0.85,0.70,0.4],  macro:[0.10,0.08,0.20,0.55], nrm:1.0 },
  paint_green:    { set:'lacquer',   tint:1, rough:1.05, metal:0.0, wet:[0.06,0.82,0.68,0.45], macro:[0.12,0.12,0.50,0.40], nrm:1.0 },
  paint_gold:     { set:'lacquer',   tint:1, rough:0.72, metal:0.0, wet:[0.06,0.70,0.66,0.5],  macro:[0.10,0.05,0.08,0.30], nrm:1.0 },
  bamboo:         { set:'bamboo',    tint:2, rough:1.00, metal:0.0, wet:[0.10,0.60,0.60,0.6],  macro:[0.14,0.10,0.60,0.30], nrm:1.0 },
  leaf:           { set:'bamboo',    tint:2, rough:1.25, metal:0.0, wet:[0.05,0.70,0.50,0.3],  macro:[0.10,0.06,1.20,0.20], nrm:0.4 },
  window_paper:   { set:'paper',     tint:2, rough:1.40, metal:0.0, wet:[0.02,0.95,0.70,0.12], macro:[0.05,0.04,0.22,0.15], nrm:1.0 },
  bronze:         { set:'bronze',    tint:2, rough:1.00, metal:0.85, wet:[0.10,0.80,0.60,0.4], macro:[0.08,0.06,0.80,0.22], nrm:0.8 },
  cloth:          { set:'cloth',     tint:1, rough:1.00, metal:0.0, wet:[0.20,0.80,0.60,0.0],  macro:[0.08,0.04,1.50,0.25], nrm:1.0, side:2 },
  soil:           { set:'soil',      tint:2, rough:1.20, metal:0.0, wet:[0.30,0.50,0.40,0.0],  macro:[0.22,0.16,0.45,0.45], nrm:1.0 },
  moss:           { set:'moss',      tint:2, rough:1.10, metal:0.0, wet:[0.10,0.80,0.50,0.1],  macro:[0.16,0.10,0.80,0.30], nrm:1.0 },
  plain:          { set:'limewash',  tint:2, rough:1.20, metal:0.0, wet:[0.08,0.80,0.35,0.08], macro:[0.06,0.06,3.0,0.14],  nrm:0.5 }
};
var PBR_FALLBACK = PBR_MATS.plain;

/* ==========================================================
   5. 注入 GLSL（照搬 naiwa3d catalog.js 的 dA/pA/mA/gA/vA/xA/yA/bA）
   —— r149 适配：vUv 代替 vMapUv；aomap 用 slORM.r；bA 整块替换
   ========================================================== */
var PBR_DA = [
'varying vec3 vSlPos;',
'varying vec3 vSlWP;',
'#ifdef SL_TRIPLANAR',
'varying vec3 vSlONrm; varying vec3 vSlAx; varying vec3 vSlAy;',
'#endif'
].join('\n');

var PBR_PA = [
'#ifdef SL_TRIPLANAR',
'  #ifdef SL_WORLDTRI',
'    /* 世界空间三平面：静态场景里贴图密度处处一致，实例缩放不会把纹理拉长 */',
'    vec4 slTP = vec4(position, 1.0); vec3 slTN = normal;',
'    #ifdef USE_INSTANCING',
'      slTP = instanceMatrix * slTP; slTN = mat3(instanceMatrix) * slTN;',
'    #endif',
'    vSlPos = (modelMatrix * slTP).xyz;',
'    vSlONrm = normalize(mat3(modelMatrix) * slTN);',
'    vSlAx = normalize(mat3(viewMatrix) * vec3(1.0, 0.0, 0.0));',
'    vSlAy = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));',
'  #else',
'    vSlPos = position; vSlONrm = normal;',
'    vec3 slAx = vec3(1.0, 0.0, 0.0), slAy = vec3(0.0, 1.0, 0.0);',
'    #ifdef USE_INSTANCING',
'      slAx = mat3(instanceMatrix) * slAx; slAy = mat3(instanceMatrix) * slAy;',
'    #endif',
'    vSlAx = normalize(mat3(modelViewMatrix) * slAx); vSlAy = normalize(mat3(modelViewMatrix) * slAy);',
'  #endif',
'#else',
'  vec4 slWP = vec4(transformed, 1.0);',
'  #ifdef USE_INSTANCING',
'    slWP = instanceMatrix * slWP;',
'  #endif',
'  vSlPos = (modelMatrix * slWP).xyz;',
'#endif',
'/* 世界坐标单独一份：三平面时 vSlPos 可能是物体空间，水墨收尾层需要世界坐标 */',
'{ vec4 slWP2 = vec4(transformed, 1.0);',
'  #ifdef USE_INSTANCING',
'    slWP2 = instanceMatrix * slWP2;',
'  #endif',
'  vSlWP = (modelMatrix * slWP2).xyz; }'
].join('\n');

var PBR_MA = [
'uniform float uSlWet; uniform vec4 uSlWetP; uniform vec4 uSlMacro; uniform vec3 uSlUv; uniform vec2 uSlX;',
'uniform float uSlLum0;',
'uniform float uSlInk;',
'varying vec3 vSlPos;',
'varying vec3 vSlWP;',
'#ifdef SL_TRIPLANAR',
'varying vec3 vSlONrm; varying vec3 vSlAx; varying vec3 vSlAy;',
'vec3 slTw; vec2 slUx; vec2 slUy; vec2 slUz;',
'vec4 slTri(sampler2D t){ return texture2D(t, slUx) * slTw.x + texture2D(t, slUy) * slTw.y + texture2D(t, slUz) * slTw.z; }',
'#endif',
'vec4 slORM; vec2 slUv; float slWetK = 0.0; float slUp = 0.0; float slMac = 0.5; float slMac2 = 0.5; float slBead = 0.0;',
'float slH(vec3 p){ p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }',
'float slN3(vec3 x){',
'  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);',
'  return mix(mix(mix(slH(i), slH(i + vec3(1.0, 0.0, 0.0)), f.x), mix(slH(i + vec3(0.0, 1.0, 0.0)), slH(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),',
'             mix(mix(slH(i + vec3(0.0, 0.0, 1.0)), slH(i + vec3(1.0, 0.0, 1.0)), f.x), mix(slH(i + vec3(0.0, 1.0, 1.0)), slH(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);',
'}'
].join('\n');

var PBR_GA = [
'#ifdef SL_TRIPLANAR',
'  { vec3 slOn = normalize(vSlONrm); vec3 slW3 = pow(abs(slOn), vec3(6.0)); slTw = slW3 / (slW3.x + slW3.y + slW3.z);',
'    vec3 slQ = vSlPos * uSlUv.z; slUx = slQ.zy; slUy = slQ.xz; slUz = slQ.xy; }',
'  vec4 sampledDiffuseColor = slTri(map);',
'  slORM = slTri(roughnessMap);',
'#else',
'  slUv = vUv * uSlUv.xy;',
'  vec4 sampledDiffuseColor = texture2D(map, slUv);',
'  slORM = texture2D(roughnessMap, slUv);',
'#endif',
'#ifdef SL_FX',
'  {',
'    #ifdef FLAT_SHADED',
'      vec3 slVN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));',
'    #else',
'      vec3 slVN = normalize(vNormal);',
'      #ifdef DOUBLE_SIDED',
'        slVN *= gl_FrontFacing ? 1.0 : -1.0;',
'      #endif',
'    #endif',
'    vec3 slWN = inverseTransformDirection(slVN, viewMatrix);',
'    vec3 slMp = vSlPos * uSlMacro.z;',
'    slMac = slN3(slMp); slMac2 = slN3(slMp * 3.7 + 11.3);',
'    float slM = slMac * 0.65 + slMac2 * 0.35 - 0.5;',
'    /* 近距衰减：3 m 内的宏观斑只留 18%，避免近看变成墨渍 */',
'    float slNear = smoothstep(1.0, 5.0, distance(vSlPos, cameraPosition));',
'    sampledDiffuseColor.rgb *= 1.0 + uSlMacro.x * slM * 2.0 * mix(0.18, 1.0, slNear);',
'    float slGr = smoothstep(0.5, 0.85, slMac * 0.6 + slMac2 * 0.4 + (1.0 - slORM.r) * 0.3) * uSlMacro.w;',
'    sampledDiffuseColor.rgb *= 1.0 - slGr * 0.35;',
'    #if SL_TINT == 1',
'      sampledDiffuseColor.a *= 1.0 - slGr * 0.2;',
'    #endif',
'    /* 接缝 AO：竖直面近地压暗，让墙、柱、台阶不再像浮在铺装上的贴纸 */',
'    {',
'      float slVAO = 1.0 - smoothstep(0.15, 0.85, slWN.y);',
'      float slHAO = mix(0.42, 1.0, smoothstep(0.0, 1.25, vSlPos.y));',
'      float slCAO = mix(0.72, 1.0, smoothstep(0.55, 2.6, vSlPos.y));',
'      sampledDiffuseColor.rgb *= mix(1.0, slHAO * slCAO, slVAO * 0.9);',
'    }',
'    /* 雨水湿感：朝上面最强，竖面成条纹，底面没有 */',
'    slUp = smoothstep(0.15, 0.85, slWN.y);',
'    float slExpo = smoothstep(-0.4, -0.05, slWN.y);',
'    float slStreak = 0.0;',
'    #ifndef SL_TRIPLANAR',
'      float slSc = vSlPos.x + vSlPos.z;',
'      slStreak = slN3(vec3(slSc * 9.0, vSlPos.y * 0.55 + slSc * 5.0, slSc * 0.7 + 3.0)) * slN3(vec3(slSc * 29.0, vSlPos.y * 1.1 + slSc * 2.2, 7.0));',
'      slStreak = smoothstep(0.12, 0.42, slStreak) * smoothstep(0.3, 0.7, slN3(vec3(slSc * 1.1, vSlPos.y * 0.25, 1.7)));',
'    #endif',
'    float slW = uSlWet * uSlX.x * slExpo;',
'    slWetK = slW * mix(uSlWetP.z * (0.55 + 0.9 * slStreak), 0.75 + 0.5 * slMac, slUp);',
'    #ifndef SL_TRIPLANAR',
'      { float slLow = smoothstep(0.5, 0.0, vSlPos.y) * (1.0 - slUp) * slExpo;',
'        slWetK += slW * slLow * 0.6;',
'        float slLg = 1.0 - slLow * min(uSlMacro.w, 0.5) * 0.45;',
'        sampledDiffuseColor.rgb *= slLg;',
'        #if SL_TINT == 1',
'          sampledDiffuseColor.a *= slLg;',
'        #endif',
'      }',
'    #endif',
'    slWetK = clamp(slWetK, 0.0, 1.0);',
'    float slBf = clamp(1.0 - length(fwidth(vSlPos)) * 120.0, 0.0, 1.0);',
'    if (uSlWetP.w > 0.0 && slBf > 0.0) {',
'      float slB = slN3(vSlPos * 170.0) * 0.6 + slN3(vSlPos * 410.0 + 5.0) * 0.4;',
'      slBead = smoothstep(0.6, 0.68, slB) * uSlWetP.w * slW * slBf * (0.4 + 0.6 * slUp + 0.5 * slStreak);',
'    }',
'  }',
'#endif',
'#if SL_TINT == 1',
'  diffuseColor.rgb = sampledDiffuseColor.rgb + diffuse * sampledDiffuseColor.a;',
'#elif SL_TINT == 2',
'  { float slL = clamp(dot(sampledDiffuseColor.rgb, vec3(0.3333)) / uSlLum0, 0.55, 1.35);',
'    diffuseColor.rgb = mix(sampledDiffuseColor.rgb, diffuse * slL, sampledDiffuseColor.a * 0.96); }',
'#elif SL_TINT == 3',
'  diffuseColor *= sampledDiffuseColor;',
'#else',
'  diffuseColor.rgb *= sampledDiffuseColor.rgb;',
'#endif',
'#ifdef SL_FX',
'  { float slLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));',
'    diffuseColor.rgb = mix(vec3(slLum), diffuseColor.rgb, 1.0 + 0.25 * slWetK * uSlWetP.x * 2.0);',
'    diffuseColor.rgb *= 1.0 - uSlWetP.x * slWetK; }',
'#endif',
'#ifdef SL_INK',
'  /* 水墨收尾层：与 world3d.js 的 v76 同一套算法（轮廓浓墨勾线 + 墨分五色 + 宣纸纤维晕染）。',
'     v76 只处理 MeshLambertMaterial，换成 Standard 后必须在这里补上，否则场景会退回平涂塑料感。 */',
'  {',
'    #ifdef FLAT_SHADED',
'      vec3 slIn = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));',
'    #else',
'      vec3 slIn = normalize(vNormal);',
'      #ifdef DOUBLE_SIDED',
'        slIn *= gl_FrontFacing ? 1.0 : -1.0;',
'      #endif',
'    #endif',
'    vec3 slIWn = inverseTransformDirection(slIn, viewMatrix);',
'    vec3 slIWd = normalize(cameraPosition - vSlWP);',
'    float slRim = 1.0 - clamp(dot(slIWn, slIWd), 0.0, 1.0);',
'    float slEdge = smoothstep(0.55, 0.90, slRim);',
'    vec3 slC = diffuseColor.rgb;',
'    slC = mix(slC, slC * vec3(0.30, 0.31, 0.30), slEdge * 0.34);',
'    float slLm = dot(slC, vec3(0.299, 0.587, 0.114));',
'    float slBd = floor(clamp(slLm, 0.0, 1.0) * 5.0 + 0.5) / 5.0;',
'    slC = mix(slC, slC * (0.55 + 0.90 * slBd) / max(slLm, 0.02), 0.30);',
'    float slFib = slN3(vec3(vSlWP.x + vSlWP.y * 0.6, vSlWP.z - vSlWP.y * 0.4, 0.0) * 9.0);',
'    float slWash = slN3(vec3(vSlWP.xz * 0.24, vSlWP.y * 0.11));',
'    slC *= 0.965 + 0.055 * slFib + 0.055 * (slWash - 0.5);',
'    diffuseColor.rgb = mix(diffuseColor.rgb, slC, uSlInk);',
'  }',
'#endif'
].join('\n');

var PBR_VA = [
'float roughnessFactor = roughness * slORM.g;',
'#ifdef SL_FX',
'  roughnessFactor += uSlMacro.y * ((slMac2 - 0.5) * 1.4 + (slMac - 0.5) * 0.8);',
'  roughnessFactor = mix(roughnessFactor, roughnessFactor * uSlWetP.y, slWetK);',
'  roughnessFactor = mix(roughnessFactor, 0.05, slBead);',
'#endif',
'#if defined( TANGENTSPACE_NORMALMAP ) && !defined( SL_TRIPLANAR )',
'  { float slNl = length(texture2D(normalMap, slUv).xyz * 2.0 - 1.0);',
'    roughnessFactor = sqrt(roughnessFactor * roughnessFactor + clamp(1.0 - slNl, 0.0, 1.0) * 0.6); }',
'#endif',
'roughnessFactor = clamp(roughnessFactor, 0.045, 1.0);'
].join('\n');

var PBR_XA = 'float metalnessFactor = metalness * slORM.b;';

var PBR_YA = [
'#ifdef SL_TRIPLANAR',
'  #ifndef FLAT_SHADED',
'  { vec3 slOn = normalize(vSlONrm);',
'    vec3 slTx = texture2D(normalMap, slUx).xyz * 2.0 - 1.0, slTy = texture2D(normalMap, slUy).xyz * 2.0 - 1.0, slTz = texture2D(normalMap, slUz).xyz * 2.0 - 1.0;',
'    slTx.xy *= normalScale; slTy.xy *= normalScale; slTz.xy *= normalScale;',
'    slTx = vec3(slTx.xy + slOn.zy, abs(slTx.z) * slOn.x); slTy = vec3(slTy.xy + slOn.xz, abs(slTy.z) * slOn.y); slTz = vec3(slTz.xy + slOn.xy, abs(slTz.z) * slOn.z);',
'    vec3 slNo = normalize(slTx.zyx * slTw.x + slTy.xzy * slTw.y + slTz.xyz * slTw.z);',
'    vec3 slA = normalize(vSlAx), slB = normalize(vSlAy); vec3 slC = cross(slA, slB);',
'    normal = normalize(slA * slNo.x + slB * slNo.y + slC * slNo.z);',
'    #ifdef DOUBLE_SIDED',
'      normal *= faceDirection;',
'    #endif',
'  }',
'  #endif',
'  /* FLAT_SHADED 不覆盖 normal：三平面法线用插值物体法线，会把低多边形的棱面抹平 */',
'#elif defined( TANGENTSPACE_NORMALMAP )',
'  { vec3 mapN = texture2D(normalMap, slUv).xyz * 2.0 - 1.0;',
'    mapN.xy *= normalScale * (1.0 - 0.45 * slWetK * slUp);',
'    #ifdef USE_TANGENT',
'      normal = normalize(vTBN * mapN);',
'    #else',
'      normal = perturbNormal2Arb( - vViewPosition, normal, mapN, faceDirection );',
'    #endif',
'  }',
'#endif'
].join('\n');

/* r149 的 aomap_fragment 用 vUv2 取 aoMap；这里整块换成 slORM.r */
var PBR_BA = [
'#ifdef USE_AOMAP',
'  float ambientOcclusion = ( slORM.r - 1.0 ) * aoMapIntensity + 1.0;',
'  reflectedLight.indirectDiffuse *= ambientOcclusion;',
'  #if defined( USE_ENVMAP ) && defined( STANDARD )',
'    float dotNV = saturate( dot( geometry.normal, geometry.viewDir ) );',
'    reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );',
'  #endif',
'#endif'
].join('\n');

/* tint 2（luma 重着色）的归一化基准。naiwa3d 硬编码 0.19（沥青级暗反照率），
   浅色材质（粉墙/窗纸）会被 clamp 到 1.35 直接烧白。改为烘焙时读回每套贴图的
   平均线性亮度作基准，这样 tint 2 的平均亮度恒等于 diffuse。 */
var PBR_LUM_FRAG = [
'precision highp float;',
'uniform sampler2D tA; in vec2 vUv; out vec4 o;',
'void main(){',
'  /* 8x8 网格点采样：每个点取 4x4 邻域均值，足够代表整体平均亮度 */',
'  vec3 acc = vec3(0.0);',
'  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++){',
'    vec2 o2 = (vec2(float(x), float(y)) - 1.5) / 8.0;',
'    acc += texture(tA, vUv + o2).rgb;',
'  }',
'  o = vec4(acc / 16.0, 1.0);',
'}'
].join('\n');


function pbrPatch(shader, uniforms){
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + PBR_DA)
    .replace('#include <project_vertex>', '#include <project_vertex>\n' + PBR_PA);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + PBR_MA)
    .replace('#include <map_fragment>', PBR_GA)
    .replace('#include <roughnessmap_fragment>', PBR_VA)
    .replace('#include <metalnessmap_fragment>', PBR_XA)
    .replace('#include <normal_fragment_maps>', PBR_YA)
    .replace('#include <aomap_fragment>', PBR_BA)
    .replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#if defined( USE_MAP ) && defined( USE_EMISSIVEMAP ) == 0\n  totalEmissiveRadiance *= diffuseColor.rgb;\n#endif');
}

/* ==========================================================
   6. 烘焙内核（MRT 三目标 → albedo / orm / normal）
   ========================================================== */
var PBR_KERNEL = null;

function pbrKernel(rdr){
  if (PBR_KERNEL) return PBR_KERNEL;
  var aniso = 1;
  try { aniso = Math.min(8, rdr.capabilities.getMaxAnisotropy ? rdr.capabilities.getMaxAnisotropy() : 1); } catch(_){}
  var cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  var scn = new THREE.Scene();
  var quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false; scn.add(quad);
  var mrtBySize = {}, surfByFn = {}, post = null;

  function rawMat(frag, uniforms){
    return new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: PBR_VERT, fragmentShader: frag,
      uniforms: uniforms, depthTest: false, depthWrite: false
    });
  }
  function postMats(){
    if (post) return post;
    post = {
      normal: rawMat(PBR_NORMAL_FRAG, { tH:{value:null}, uK:{value:new THREE.Vector2()}, uTexel:{value:0} }),
      copy:   rawMat(PBR_COPY_FRAG,   { tA:{value:null}, uSq:{value:0} }),
      lum:    rawMat(PBR_LUM_FRAG,    { tA:{value:null} })
    };
    return post;
  }
  function draw(target, mat){
    quad.material = mat; rdr.setRenderTarget(target); rdr.render(scn, cam);
  }
  function makeTarget(size, srgb){
    var t = new THREE.WebGLRenderTarget(size, size, {
      depthBuffer: false, generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: aniso
    });
    if (srgb && THREE.sRGBEncoding) t.texture.encoding = THREE.sRGBEncoding;
    WG_PBR_STAT.bytes += size * size * 4 * 1.34;
    return t;
  }
  function mrt(size){
    var t = mrtBySize[size];
    if (t) return t;
    t = new THREE.WebGLMultipleRenderTargets(size, size, 3, {
      depthBuffer: false, generateMipmaps: false,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping
    });
    mrtBySize[size] = t;
    return t;
  }
  function surfMat(fn){
    var m = surfByFn[fn];
    if (m) return m;
    if (!PBR_SURF[fn]) throw new Error('unknown surface "' + fn + '"');
    m = rawMat(PBR_LIB + PBR_SURF[fn] + '\n' + PBR_MAIN, {
      uP:{value:new THREE.Vector4()}, uSeed:{value:0}, uTexel:{value:0}
    });
    surfByFn[fn] = m;
    return m;
  }

  /* 烘焙一套贴图集 */
  function bake(key){
    var def = PBR_SETS[key];
    if (!def) throw new Error('unknown set "' + key + '"');
    var t0 = performance.now();
    var size = Math.max(32, Math.round(WG_PBR_TEX * def.size));
    var tile = Array.isArray(def.tile) ? def.tile : [def.tile, def.tile];
    var G = mrt(size);
    var sm = surfMat(def.fn);
    var p = def.p || [];
    sm.uniforms.uP.value.set(p[0] || 0, p[1] || 0, p[2] || 0, p[3] || 0);
    sm.uniforms.uSeed.value = def.seed || 0;
    sm.uniforms.uTexel.value = 1 / size;

    var prevRT = rdr.getRenderTarget();
    var prevAuto = rdr.autoClear, prevShadow = rdr.shadowMap.autoUpdate;
    rdr.autoClear = true; rdr.shadowMap.autoUpdate = false;

    draw(G, sm);

    var PM = postMats();
    var alb = makeTarget(size, true), orm = makeTarget(size, false), nrm = makeTarget(size, false);
    PM.copy.uniforms.tA.value = G.texture[0]; PM.copy.uniforms.uSq.value = 1; draw(alb, PM.copy);
    PM.copy.uniforms.tA.value = G.texture[1]; PM.copy.uniforms.uSq.value = 0; draw(orm, PM.copy);
    PM.normal.uniforms.tH.value = G.texture[2];
    PM.normal.uniforms.uTexel.value = 1 / size;
    PM.normal.uniforms.uK.value.set((def.bump * 0.001 * size) / tile[0], (def.bump * 0.001 * size) / tile[1]);
    draw(nrm, PM.normal);

    rdr.setRenderTarget(prevRT);
    rdr.autoClear = prevAuto; rdr.shadowMap.autoUpdate = prevShadow;

    /* 读回平均线性亮度：tint 2 的归一化基准（见 PBR_LUM_FRAG 注释） */
    var lum0 = 0.19;
    try {
      var lrt = new THREE.WebGLRenderTarget(8, 8, { depthBuffer: false });
      PM.lum.uniforms.tA.value = G.texture[0];     /* G 是线性 MRT，直接取 */
      draw(lrt, PM.lum);
      var lb = new Uint8Array(8 * 8 * 4);
      rdr.readRenderTargetPixels(lrt, 0, 0, 8, 8, lb);
      rdr.setRenderTarget(prevRT);
      var acc = 0, cnt = 0;
      for (var q = 0; q < lb.length; q += 4){
        var lr = lb[q] / 255, lg = lb[q+1] / 255, lbb = lb[q+2] / 255;
        /* G 里存的是 sqrt(albedo)，平方回线性再取均值 */
        acc += (lr*lr + lg*lg + lbb*lbb) / 3; cnt++;
      }
      if (cnt && acc / cnt > 0.004) lum0 = acc / cnt;
      lrt.dispose();
    } catch(e){ /* 读回失败就用旧基准 */ }

    for (var i = 0; i < 3; i++){
      var tx = [alb, orm, nrm][i].texture;
      tx.repeat.set(1 / tile[0], 1 / tile[1]);
      tx.name = 'wgPbr_' + key;
    }
    WG_PBR_STAT.sets++;
    WG_PBR_STAT.ms += performance.now() - t0;
    return { key:key, albedo:alb.texture, orm:orm.texture, normal:nrm.texture, tile:tile, size:size, lum0:lum0, targets:[alb, orm, nrm] };
  }

  /* 同步预编译全部表面着色器，避免首帧逐个卡顿（r149 无 compileAsync） */
  function precompile(){
    var names = Object.keys(PBR_SURF);
    var testScene = new THREE.Scene();
    var geo = new THREE.PlaneGeometry(2, 2);
    var keep = [];
    for (var i = 0; i < names.length; i++){
      var m = surfMat(names[i]);
      var mesh = new THREE.Mesh(geo, m);
      mesh.frustumCulled = false; testScene.add(mesh); keep.push(m);
    }
    var PM = postMats();
    for (var k in PM){ var mm = new THREE.Mesh(geo, PM[k]); mm.frustumCulled = false; testScene.add(mm); }
    try { rdr.compile(testScene, cam); } catch(e){ /* 预编译失败不致命 */ }
    testScene.clear(); geo.dispose();
  }

  PBR_KERNEL = { bake: bake, precompile: precompile, aniso: aniso };
  return PBR_KERNEL;
}

/* ==========================================================
   7. 材质工厂
   ========================================================== */
var PBR_SET_CACHE = {};
var PBR_MAT_CACHE = {};

function pbrSet(rdr, key){
  var s = PBR_SET_CACHE[key];
  if (s) return s;
  try {
    s = pbrKernel(rdr).bake(key);
  } catch(e){
    WG_PBR_STAT.errors++;
    try { console.warn('[wgPbr] bake failed: ' + key, e); } catch(_){}
    s = null;
  }
  PBR_SET_CACHE[key] = s;
  return s;
}

function pbrGet(rdr, name, opts){
  opts = opts || {};
  var cacheKey = name + '|' + (opts.triplanar ? 't' + (opts.scale || 1) : '') +
                 (opts.doubleSide ? 'd' : '') + (opts.flat ? 'f' : '') +
                 (opts.tint !== undefined ? 'n' + opts.tint : '') +
                 (opts.color !== undefined ? 'c' + opts.color : '');
  var hit = opts.fresh ? null : PBR_MAT_CACHE[cacheKey];
  if (hit) return hit;

  var def = PBR_MATS[name] || PBR_FALLBACK;
  if (!PBR_MATS[name]) WG_PBR_STAT.fallback++;
  var set = pbrSet(rdr, def.set);
  if (!set) return null;

  var tri = !!opts.triplanar;
  var tintMode = (opts.tint !== undefined) ? opts.tint : def.tint;
  var m;
  try {
    m = new THREE.MeshStandardMaterial({
      map: set.albedo,
      normalMap: set.normal,
      roughnessMap: set.orm,
      metalnessMap: set.orm,
      aoMap: set.orm,
      color: opts.color !== undefined ? opts.color : 0xffffff,
      roughness: def.rough,
      metalness: def.metal,
      vertexColors: !!opts.vertexColors
    });
    m.normalScale.set(def.nrm, def.nrm);
    m.name = 'wgPbr_' + name;
    if (opts.doubleSide || def.side === 2) m.side = THREE.DoubleSide;
    if (opts.flat) m.flatShading = true;
    m.defines = Object.assign({}, m.defines, { SL_TINT: tintMode });
    if (tri) m.defines.SL_TRIPLANAR = '';
    /* 世界空间三平面：默认开（静态场景密度一致）。?pbrmat=obj 或 opts.worldTri===false 关闭 */
    var wTri = tri && (opts.worldTri !== false) && WG_PBR_WTRI;
    if (wTri) m.defines.SL_WORLDTRI = '';
    m.defines.SL_FX = '';
    /* 水墨收尾层：默认开。?pbrink=0 或 opts.ink===false 关闭。 */
    var inkOn = (opts.ink !== false) && WG_PBR_INK;
    if (inkOn) m.defines.SL_INK = '';

    var uniforms = {
      uSlWet:   WG_PBR_U.wet,
      uSlWetP:  { value: new THREE.Vector4(def.wet[0], def.wet[1], def.wet[2], def.wet[3]) },
      uSlMacro: { value: new THREE.Vector4(def.macro[0], def.macro[1], def.macro[2], def.macro[3]) },
      uSlUv:    { value: new THREE.Vector3(1, 1, tri ? ((opts.scale || 1) * WG_PBR_SCALE) / set.tile[0] : set.size) },
      uSlX:     { value: new THREE.Vector2(1, 0) },
      uSlLum0:  { value: set.lum0 || 0.19 },
      uSlInk:   { value: inkOn ? 1.0 : 0.0 }
    };
    m.userData.wgPbr = uniforms;
    m.userData.wgPbrSet = set.key;
    m.onBeforeCompile = function(sh){ pbrPatch(sh, uniforms); };
    var ck = 'wgpbr|' + tintMode + (tri ? 't' : '') + (wTri ? 'w' : '') + (opts.flat ? 'f' : '') + (inkOn ? 'i' : '');
    m.customProgramCacheKey = function(){ return ck; };
    WG_PBR_STAT.mats++;
  } catch(e){
    WG_PBR_STAT.errors++;
    try { console.warn('[wgPbr] material failed: ' + name, e); } catch(_){}
    return null;
  }
  if (!opts.fresh) PBR_MAT_CACHE[cacheKey] = m;
  return m;
}

/* ==========================================================
   8. 颜色 → 材质路由
   ========================================================== */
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

/* 返回材质名。
   游戏色板实测（126 处 wgMat 调用 / 54 种颜色）几乎全是暖灰：h 30–50、s 0.10–0.30、
   l 0.15–0.72。石材（0xb3aa90 s.187）与木头（0x8b7355 s.241）只靠颜色分不开，
   所以这里走保守策略：
     · 颜色明确（绿 / 红 / 亮米白 / 深棕 / 冷灰）→ 给强特征材质
     · 其余暖灰 → 中性材质（plain / stone_*），靠法线 + 粗糙度 + 宏观斑出质感，
       猜错也不会出现「石柱长木纹」这种明显错误
   o.kind 可显式指定（ground/stone/wood/tile/plant/cloth/paper/metal/soil/moss/plaster/lacquer）。 */
function pbrRoute(color, o){
  o = o || {};
  var rgb = hexToRgb(color);
  var hsl = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  var h = hsl[0], s = hsl[1], l = hsl[2];
  var r = rgb[0], g = rgb[1], b = rgb[2];

  /* 显式指定优先 */
  if (o.kind){
    var byKind = {
      ground:'stone_paving', stone:'stone_wall', wood:'timber', tile:'roof_tile',
      plant:'leaf', cloth:'cloth', paper:'window_paper', water:'plain',
      metal:'bronze', soil:'soil', moss:'moss', plaster:'plaster', lacquer:'lacquer_red'
    };
    if (byKind[o.kind]) return byKind[o.kind];
  }

  /* 绿系：植物（游戏里只有 6 种绿，h 80–108） */
  if (g > r * 1.04 && g > b * 1.04){
    if (s < 0.10) return 'roof_tile';          /* 灰青铁件：0x6f7f74 / 0x5e665c，不是叶子 */
    if (l < 0.34) return 'moss';
    return (s > 0.20 && h > 60 && h < 110) ? 'bamboo' : 'leaf';
  }
  /* 暗黄绿：苔 */
  if (h > 55 && h < 95 && s > 0.14 && l < 0.42) return 'moss';

  /* 红系：朱漆 / 灯笼纸（游戏里只有 0x8a3b2c / 0xa63a2c，s > 0.5） */
  if ((h < 22 || h > 338) && s > 0.40){
    return (l >= 0.62) ? 'cloth' : 'lacquer_red';
  }
  /* 亮米白：窗纸 / 灯罩（l > 0.78） */
  if (l > 0.78) return 'window_paper';
  /* 冷灰蓝：黛瓦 / 铁件（游戏里只有 0x9aa0a6 / 0x4a5152 / 0x6f7f74，s < 0.08） */
  if (s < 0.09 && (h >= 180 && h < 250 || h >= 120 && h < 180)) return 'roof_tile';

  /* 深棕：老木（l < 0.40 且 s > 0.20，木纹在深色上最不容易认错） */
  if (l < 0.40 && s > 0.20 && h >= 20 && h < 55) return 'timber';
  /* 深色低饱和：铁件 / 暗木 */
  if (l < 0.28) return 'timber_red';

  /* 浅暖灰：石材（l > 0.55，石纹在浅色上最自然） */
  if (l > 0.55 && s < 0.30) return (l > 0.68) ? 'plaster' : 'stone_deck';
  /* 中间调暖灰：中性材质，交给法线与宏观斑 */
  if (s <= 0.30) return 'plain';
  return 'plain';
}

/* ==========================================================
   9. 对外接口
   ========================================================== */
var WG_PBR = {
  on: WG_PBR_ON,
  ink: WG_PBR_INK,
  routeOn: WG_PBR_ROUTE,
  wtri: WG_PBR_WTRI,
  tint: WG_PBR_TINT,
  scale: WG_PBR_SCALE,
  get: function(name, opts){ return WG_PBR_ON ? pbrGet(WORLD.rdr, name, opts) : null; },
  route: pbrRoute,
  sets: Object.keys(PBR_SETS),
  mats: Object.keys(PBR_MATS),
  uniforms: WG_PBR_U,
  stat: WG_PBR_STAT,
  /* 雨水天气：湿感总强度 */
  setWet: function(v){ WG_PBR_U.wet.value = Math.max(0, Math.min(1, +v || 0)); },
  get wet(){ return WG_PBR_U.wet.value; },
  /* 启动后调用一次：预编译表面着色器 */
  precompile: function(){
    if (!WG_PBR_ON || !WORLD.rdr) return 0;
    try { pbrKernel(WORLD.rdr).precompile(); return 1; } catch(e){ return 0; }
  },
  /* 烘焙全部贴图集（启动时一次性做完，避免战斗中卡顿） */
  prebake: function(only){
    if (!WG_PBR_ON || !WORLD.rdr) return 0;
    var names = only || Object.keys(PBR_SETS), n = 0;
    for (var i = 0; i < names.length; i++){ if (pbrSet(WORLD.rdr, names[i])) n++; }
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
