# -*- coding: utf-8 -*-
"""v76：场景物品「材质级着色器 + 程序化细节贴图」。
不是全屏画风：只给场景里的地面/石/木/瓦/布/竹叶/水等物品加手绘质感，
保留 v75 七款全屏画风、固定四色光环与全部战斗逻辑。?scene=0 可整体回退。"""
import os
ROOT = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23'

def rd(p):
    b = open(p, 'rb').read()
    return b.decode('utf-8-sig').replace('\r\n', '\n'), (b'\r\n' in b[:4096])

def wr(p, s, crlf):
    if crlf: s = s.replace('\n', '\r\n')
    open(p, 'wb').write(s.encode('utf-8'))

def rep(s, old, new, tag):
    assert s.count(old) == 1, (tag, s.count(old))
    return s.replace(old, new, 1)

def tag_func(s, fname, kind, ret):
    """给指定贴图函数的最后一个 return 打上材质类别标签。"""
    i = s.index('function ' + fname + '(')
    j = s.find('\nfunction ', i + 1)
    if j < 0: j = len(s)
    seg = s[i:j]
    old = '  return ' + ret + ';'
    k = seg.rfind(old)
    assert k >= 0, (fname, ret)
    new = '  const wgT = ' + ret + '; wgT.userData.wgKind = "' + kind + '"; return wgT;'
    return s[:i] + seg[:k] + new + seg[k + len(old):] + s[j:]

p = os.path.join(ROOT, '.tmp', 'world3d.js')
s, crlf = rd(p)

# ---------- 1. 给现有程序化贴图打类别标签（精准识别物品材质） ----------
s = tag_func(s, 'wgGroundTex', 'ground', 'wgDone(c, WG_V34_LOOK ? 20 : 5)')
s = tag_func(s, 'wgWoodTex',   'wood',   'wgDone(c, 1)')
s = tag_func(s, 'wgTileTex',   'tile',   'wgDone(c, 2)')
s = tag_func(s, 'wgBambooTex', 'plant',  'wgDone(c, 1)')
s = tag_func(s, 'wgLeafTex',   'plant',  'wgDone(c, 1)')
s = tag_func(s, 'wgClothTex',  'cloth',  'wgDone(c, 1)')
s = tag_func(s, 'wgTex',       'paper',  'wgDone(c, 1)')
s = tag_func(s, 'wgWaterTex',  'water',  'wgDone(c, 1)')
s = tag_func(s, 'wgReedTex',   'plant',  'wgDone(c, 1)')
s = tag_func(s, 'wgGridTex',   'paper',  'wgDone(c, 1)')

# ---------- 2. 场景物品着色器主体 ----------
BLOCK = r'''/* ==========================================================
   v76 场景物品着色器 + 程序化细节贴图（与全屏画风完全独立）
   只给场景里的物品材质（地面/石/木/瓦/布/竹叶/纸/水）注入手绘质感：
   纸纤维颗粒、木纹、石纹苔点、叶脉透光、织纹、水波雨圈、UV 墨边。
   原画风下也能看到；七款全屏画风只是叠在其上的后处理。?scene=0 整体回退。
   ========================================================== */
let WG_V76_ON = true;
try { if (/[?&]scene=0/.test(location.search)) WG_V76_ON = false; } catch(e){}
const WG_V76_KIND = { plain:0, wood:1, stone:2, ground:3, plant:4, cloth:5, paper:6, water:7, tile:8, metal:9 };
const WG_V76_U = {
  time:   { value: 0 },
  wind:   { value: new THREE.Vector2(0.62, 0.20) },
  rain:   { value: 0 },
  detail: { value: null }
};
const WG_V76_STAT = { dressed:0, kinds:{}, frames:0 };
let WG_V76_TEX = null;

/* 一张共享的细节贴图集（256²，四象限：石/木/纸/叶），无外部资源。
   shader 按材质类别采样对应象限，几乎不增加纹理开销。 */
function wgV76DetailTex(){
  if (WG_V76_TEX) return WG_V76_TEX;
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), rnd = wgRng(20261204);
  // 左上：石纹 / 苔点 / 砂粒
  g.fillStyle = '#9b9683'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 34; i++){
    const x = rnd()*128, y = rnd()*128, a = rnd()*6.28, l = 8 + rnd()*26;
    g.strokeStyle = 'rgba(48,44,36,' + (0.12 + rnd()*0.24) + ')'; g.lineWidth = 0.8 + rnd()*1.3;
    g.beginPath(); g.moveTo(x, y);
    g.lineTo(x + Math.cos(a)*l, y + Math.sin(a)*l); g.stroke();
  }
  for (let i = 0; i < 70; i++){
    const x = rnd()*128, y = rnd()*128, r = 0.8 + rnd()*2.4;
    g.fillStyle = rnd() < 0.34 ? 'rgba(82,106,64,.18)' : 'rgba(52,48,38,.11)';
    g.beginPath(); g.arc(x, y, r, 0, 6.29); g.fill();
  }
  for (let i = 0; i < 26; i++){                       // 水墨皴笔：短弧线，不做圆点斑
    const x = rnd()*128, y = rnd()*128, a = -0.5 + rnd(), l = 12 + rnd()*28;
    g.strokeStyle = 'rgba(46,42,34,' + (0.08 + rnd()*0.12) + ')'; g.lineWidth = 0.8 + rnd()*1.4;
    g.beginPath(); g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.cos(a)*l*0.5, y + Math.sin(a)*l*0.5 - 3, x + Math.cos(a)*l, y + Math.sin(a)*l);
    g.stroke();
  }
  // 右上：木纹 / 年轮
  g.fillStyle = '#9d8563'; g.fillRect(128, 0, 128, 128);
  for (let i = 0; i < 46; i++){
    const x = 128 + rnd()*128;
    g.strokeStyle = 'rgba(58,42,26,' + (0.10 + rnd()*0.24) + ')'; g.lineWidth = 0.8 + rnd()*2.4;
    g.beginPath(); g.moveTo(x, 0);
    for (let y = 0; y <= 128; y += 16) g.lineTo(x + Math.sin(y*0.085 + i)*3.4, y);
    g.stroke();
  }
  for (let k = 0; k < 3; k++){
    const x = 160 + rnd()*64, y = 18 + rnd()*92;
    for (let r = 3; r <= 11; r += 2){
      g.strokeStyle = 'rgba(56,40,24,.22)'; g.lineWidth = 1;
      g.beginPath(); g.ellipse(x, y, r, r*0.56, rnd()*2, 0, 6.29); g.stroke();
    }
  }
  // 左下：宣纸纤维 / 墨点
  wgPaper(g, 128, 128, '#ded2b4', rnd, { blot: 5, blotC: 'rgba(104,92,70,.14)' });
  g.save(); g.translate(0, 128);
  wgPaper(g, 128, 128, '#ded2b4', rnd, { blot: 5, blotC: 'rgba(104,92,70,.14)' });
  g.restore();
  // 右下：叶脉 / 透光斑
  g.fillStyle = '#7d9562'; g.fillRect(128, 128, 128, 128);
  g.strokeStyle = 'rgba(40,58,32,.42)'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(192, 256); g.lineTo(192, 128); g.stroke();
  for (let i = 0; i < 14; i++){
    const y = 138 + i*8.2;
    g.strokeStyle = 'rgba(40,58,32,.24)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(192, y); g.lineTo(192 + (i%2 ? 30 : -30), y - 18); g.stroke();
  }
  for (let i = 0; i < 26; i++){
    g.fillStyle = 'rgba(228,236,186,' + (0.06 + rnd()*0.16) + ')';
    g.beginPath(); g.arc(128 + rnd()*128, 128 + rnd()*128, 3 + rnd()*10, 0, 6.29); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  WG_V76_TEX = t; WG_V76_U.detail.value = t;
  return t;
}

/* 按贴图标签 / 名称 / 颜色推断物品类别；不加标签的纯色件走温和兜底。 */
function wgV76Kind(mesh, m){
  if (m.map && m.map.userData && m.map.userData.wgKind) return m.map.userData.wgKind;
  const n = String(mesh.name || '').toLowerCase();
  if (n.indexOf('water') >= 0) return 'water';
  if (n.indexOf('roof') >= 0 || n.indexOf('tile') >= 0) return 'tile';
  const c = m.color ? m.color.getHex() : 0xffffff;
  const r = (c >> 16) & 255, gg = (c >> 8) & 255, b = c & 255;
  if (gg > r*1.04 && gg > b*1.04) return 'plant';
  if (r > b*1.22 && gg > b*1.05 && r < 205) return 'wood';
  if (Math.abs(r-gg) < 18 && Math.abs(gg-b) < 22 && r > 110 && r < 215) return 'stone';
  return 'plain';
}

const WG_V76_VP = `
uniform float uWgSceneTime;
uniform vec2  uWgSceneWind;
varying vec2  vWgSuv;
varying vec3  vWgSpos;
varying vec3  vWgSn;   // v77：自带世界法线，flatShading 材质无内置 vNormal
`;
const WG_V76_VB = `
vWgSuv = uv;
vec4 wgSwp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  wgSwp = instanceMatrix * wgSwp;
#endif
vWgSpos = (modelMatrix * wgSwp).xyz;
vWgSn = normalize(mat3(modelMatrix) * normal);
#if WG_SCENE_KIND == 4
  /* 草叶 / 竹叶 / 芦苇：沿风向轻摆，根不动尖动，相位取实例世界坐标。 */
  float wgPh = dot(vWgSpos.xz, vec2(0.61, 0.39)) + uWgSceneTime * 1.32;
  float wgSw = smoothstep(0.04, 0.95, uv.y) * (0.032 + 0.014 * sin(uWgSceneTime * 0.33));
  transformed.x += sin(wgPh) * wgSw * (0.62 + uWgSceneWind.x * 0.48);
  transformed.z += cos(wgPh * 0.78) * wgSw * (0.34 + uWgSceneWind.y * 0.42);
#endif
`;
const WG_V76_FP = `
uniform sampler2D uWgSceneDetail;
uniform float uWgSceneTime;
uniform float uWgSceneRain;
uniform vec2  uWgSceneWind;
varying vec2  vWgSuv;
varying vec3  vWgSpos;
varying vec3  vWgSn;
float wgSh21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float wgSn(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(wgSh21(i), wgSh21(i+vec2(1.0,0.0)), f.x),
             mix(wgSh21(i+vec2(0.0,1.0)), wgSh21(i+vec2(1.0,1.0)), f.x), f.y);
}
float wgFb(vec2 p){ return 0.62*wgSn(p) + 0.26*wgSn(p*2.13) + 0.12*wgSn(p*4.37); }
`;
const WG_V76_FB = `
{
  vec3 wgC = diffuseColor.rgb;
  float wgN = wgFb(vWgSpos.xz * 0.83 + vWgSuv * 2.3);
  float wgFine = wgSn(vWgSpos.xz * 6.7 + vWgSuv * 11.3);
  vec2 wgAtlas;
  #if WG_SCENE_KIND == 2 || WG_SCENE_KIND == 3 || WG_SCENE_KIND == 7 || WG_SCENE_KIND == 8
    wgAtlas = vec2(0.015, 0.515) + fract(vWgSpos.xz * 0.083) * 0.47;
  #elif WG_SCENE_KIND == 1 || WG_SCENE_KIND == 9
    wgAtlas = vec2(0.515, 0.515) + vec2(fract(vWgSuv.x * 0.73), fract(vWgSpos.y * 0.09)) * 0.47;
  #elif WG_SCENE_KIND == 5 || WG_SCENE_KIND == 6
    wgAtlas = vec2(0.015, 0.015) + fract(vWgSpos.xy * 0.091) * 0.47;
  #elif WG_SCENE_KIND == 4
    wgAtlas = vec2(0.515, 0.015) + fract(vWgSuv * 1.7) * 0.47;
  #else
    wgAtlas = vec2(0.015, 0.515) + fract(vWgSpos.xz * 0.061) * 0.47;
  #endif
  vec3 wgD = texture2D(uWgSceneDetail, wgAtlas).rgb;

  #if WG_SCENE_KIND == 1
    float wgG = sin(vWgSuv.x * 54.0 + wgN * 7.0 + vWgSpos.y * 1.2);
    wgC *= 0.88 + 0.17 * wgG + 0.06 * wgD.r;
    wgC = mix(wgC, wgC * vec3(0.72, 0.66, 0.58), smoothstep(0.78, 0.98, wgD.r) * 0.26);
  #elif WG_SCENE_KIND == 2
    float wgMoss = smoothstep(0.66, 0.84, wgFb(vWgSpos.xz * 1.57));
    wgC = mix(wgC, wgC * vec3(0.64, 0.79, 0.54), wgMoss * 0.30);
    wgC *= 0.87 + 0.19 * wgD.r;
  #elif WG_SCENE_KIND == 3
    float wgCun = wgFb(vWgSpos.xz * vec2(0.62, 2.30) + 3.1);   // 顺风向的皴笔层次
    wgC *= 0.93 + 0.10 * wgN + 0.06 * wgCun;
    wgC *= 1.0 - smoothstep(0.72, 0.95, wgD.r) * 0.10;
    wgC = mix(wgC, wgC * vec3(0.72, 0.80, 0.62), smoothstep(0.79, 0.94, wgFine) * 0.10);
  #elif WG_SCENE_KIND == 4
    float wgVein = 1.0 - smoothstep(0.0, 0.055, abs(fract(vWgSuv.y * 7.0) - 0.5));
    wgC *= 0.92 + 0.15 * wgD.g;
    wgC += vec3(0.05, 0.08, 0.02) * wgVein;
    wgC = mix(wgC, wgC * vec3(1.16, 1.18, 0.94), 0.17);
  #elif WG_SCENE_KIND == 5
    float wgWeave = sin(vWgSuv.x * 160.0) * sin(vWgSuv.y * 160.0);
    wgC *= 0.95 + 0.05 * wgWeave + 0.06 * wgD.b;
  #elif WG_SCENE_KIND == 6
    wgC *= 0.93 + 0.12 * wgD.r + 0.04 * wgFine;
  #elif WG_SCENE_KIND == 7
    float wgWave = sin(vWgSpos.x * 2.4 + uWgSceneTime * 1.7 + sin(vWgSpos.z * 1.3) * 2.0);
    float wgRip = sin(length(fract(vWgSpos.xz * 0.083) - 0.5) * 34.0 - uWgSceneTime * 4.2);
    wgC *= 0.95 + 0.045 * wgWave + 0.05 * uWgSceneRain * wgRip;
    wgC += vec3(0.035, 0.045, 0.04) * wgD.r;
  #elif WG_SCENE_KIND == 8
    float wgJoint = smoothstep(0.46, 0.5, abs(fract(vWgSuv.x * 6.0) - 0.5));
    wgC *= 0.90 + 0.14 * wgD.r - 0.16 * wgJoint;
  #elif WG_SCENE_KIND == 9
    wgC += vec3(0.09) * pow(max(0.0, wgFine), 6.0);
  #else
    wgC *= 0.95 + 0.08 * wgN + 0.03 * wgD.r;
  #endif

  #if WG_SCENE_KIND == 1 || WG_SCENE_KIND == 5 || WG_SCENE_KIND == 6 || WG_SCENE_KIND == 8
    vec2 wgE = min(vWgSuv, 1.0 - vWgSuv);
    float wgEdge = 1.0 - smoothstep(0.0, 0.035, min(wgE.x, wgE.y));
    wgC = mix(wgC, wgC * vec3(0.46, 0.43, 0.38), wgEdge * 0.30);
  #endif
  wgC *= 0.978 + 0.044 * wgFine;   // 细纸纹颗粒，避免大色块又不显脏
  diffuseColor.rgb = wgC;
}
`;

function wgV76Dress(root){
  if (!WG_V76_ON || !root || !root.traverse) return 0;
  wgV76DetailTex();
  let n = 0;
  root.traverse(function(o){
    const m = o.material;
    if (!m || Array.isArray(m) || !m.isMeshLambertMaterial) return;
    if (m.__wgV76Done || m.blending === THREE.AdditiveBlending) return;
    if (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.02) return;
    const kind = wgV76Kind(o, m);
    m.__wgV76Done = kind;
    const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
    m.onBeforeCompile = function(sh, rdr){
      if (prev) prev.call(this, sh, rdr);
      sh.uniforms.uWgSceneTime = WG_V76_U.time;
      sh.uniforms.uWgSceneWind = WG_V76_U.wind;
      sh.uniforms.uWgSceneRain = WG_V76_U.rain;
      sh.uniforms.uWgSceneDetail = WG_V76_U.detail;
      const def = '#define WG_SCENE_KIND ' + (WG_V76_KIND[kind] || 0) + '\n';
      sh.vertexShader = def + WG_V76_VP + sh.vertexShader;
      sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n' + WG_V76_VB);
      sh.fragmentShader = def + WG_V76_FP + sh.fragmentShader;
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>',
        '#include <map_fragment>\n' + WG_V76_FB);
    };
    m.customProgramCacheKey = function(){
      return 'v76-' + kind + '|' + ((prevKey && prevKey.call(this)) || '');
    };
    n++;
    WG_V76_STAT.kinds[kind] = (WG_V76_STAT.kinds[kind] || 0) + 1;
  });
  WG_V76_STAT.dressed += n;
  return n;
}
try {
  window.__WG_SCENE = {
    on: WG_V76_ON, stat: WG_V76_STAT, u: WG_V76_U, dress: wgV76Dress,
    texSize: function(){ return WG_V76_TEX ? WG_V76_TEX.image.width : 0; }
  };
} catch(e){}

'''
s = rep(s, 'function wgInkGrade(root){', BLOCK + 'function wgInkGrade(root){', 'v76 block')

# ---------- 3. 场景创建后注入 ----------
s = rep(s,
"""    wgV34Shadows(s.g);          // v34：贴地道具批量接地影（在墨阶前，影子不压墨）
    wgInkGrade(s.g);
    WORLD.scenes[name] = s;""",
"""    wgV34Shadows(s.g);          // v34：贴地道具批量接地影（在墨阶前，影子不压墨）
    wgInkGrade(s.g);
    wgV76Dress(s.g);            // v76：场景物品材质着色器 + 细节贴图
    WORLD.scenes[name] = s;""", 'dress scene')

# ---------- 4. 共享场景元素也注入 ----------
s = rep(s,
"""    const wxG = wgWeather(); scene.add(wxG);""",
"""    const wxG = wgWeather(); scene.add(wxG);
    wgV76Dress(skyDome); wgV76Dress(farG); wgV76Dress(skyG); wgV76Dress(wxG);""", 'dress shared')

# ---------- 5. 每帧驱动 uniform ----------
s = rep(s,
"""  wgInkPix();
  const c = WORLD.cam;""",
"""  wgInkPix();
  if (WG_V76_ON){
    WG_V76_U.time.value = WORLD.T;
    WG_V76_U.rain.value = (WORLD.weather === 'rain') ? 1 : 0;
    WG_V76_U.wind.value.set(WORLD.wind.x + (WORLD.wind.gust || 0) * 0.30, WORLD.wind.z);
    WG_V76_STAT.frames++;
  }
  const c = WORLD.cam;""", 'uniform update')

wr(p, s, crlf)
print('v76 scene shader patch applied:', p)
