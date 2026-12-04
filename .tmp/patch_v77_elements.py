# -*- coding: utf-8 -*-
"""v77：针对用户点的名——地面/草/石头/水面/雨水/雪——逐个写专用着色器与贴图。
不再用统一的微弱纹理叠加：地面分层墨阶+皴笔+石缝，草叶根深尖亮+明显风摆，
石头裂纹+顶部苔藓，水面顶点波+波光雨圈，雨丝头亮尾淡带闪烁，雪晶六角旋转闪烁。
?scene=0 仍可整体回退。"""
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

p = os.path.join(ROOT, '.tmp', 'world3d.js')
s, crlf = rd(p)

# ---------- 1. v77 雨雪/涟漪专用材质与共享 uniform ----------
V77 = r'''
/* ---- v77：雨水 / 雪晶 / 落地涟漪专用着色器（v76 只处理 Lambert，雨雪是 Line/Points） ---- */
const WG_V77_U = {
  time: { value: 0 },
  wind: { value: new THREE.Vector2(0.62, 0.20) },
  rain: { value: 0 }
};
function wgV77RainMat(col, op){
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(col) }, uOpacity: { value: op },
      uTime: WG_V77_U.time, uWind: WG_V77_U.wind
    },
    vertexShader: `
      attribute float aHead;
      uniform float uTime;
      uniform vec2 uWind;
      varying float vHead;
      varying float vSeed;
      void main(){
        vHead = aHead;
        vSeed = fract(sin(position.x * 12.9898 + position.z * 78.233) * 43758.5453);
        vec3 p = position;
        float tail = 1.0 - vHead;
        p.x += sin(uTime * 3.1 + vSeed * 6.28) * tail * 0.12 * uWind.x;
        p.z += cos(uTime * 2.4 + vSeed * 5.13) * tail * 0.08 * uWind.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying float vHead;
      varying float vSeed;
      void main(){
        float a = mix(0.05, 1.0, vHead);                       // 头亮尾淡 = 拉丝感
        a *= 0.74 + 0.26 * sin(uTime * 8.0 + vSeed * 13.0);    // 雨丝高频闪烁
        vec3 c = mix(uColor * 0.60, uColor * 1.32, vHead);
        gl_FragColor = vec4(c, clamp(a, 0.0, 1.0) * uOpacity);
      }`,
    transparent: true, depthWrite: false
  });
  m.color = m.uniforms.uColor.value;   // 兼容 v49 的 material.color.setHex()
  m.opacity = op;
  return m;
}
function wgV77SnowDress(m){
  if (m.__wgV77Snow) return m;
  m.__wgV77Snow = true;
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = function(sh, rdr){
    if (prev) prev.call(this, sh, rdr);
    sh.uniforms.uV77Time = WG_V77_U.time;
    sh.vertexShader = sh.vertexShader.replace('#include <common>',
      '#include <common>\nuniform float uV77Time;\nvarying float vV77Seed;');
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvV77Seed = fract(sin(position.x*12.9898 + position.z*78.233) * 43758.5453);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>',
      '#include <common>\nuniform float uV77Time;\nvarying float vV77Seed;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_particle_fragment>', `
      vec2 wgv = gl_PointCoord - 0.5;
      float wga = uV77Time * 0.55 + vV77Seed * 6.283;
      mat2 wgr = mat2(cos(wga), -sin(wga), sin(wga), cos(wga));
      vec2 wgu = wgr * wgv + 0.5;
      vec4 wgt = texture2D(map, wgu);
      diffuseColor *= wgt;
      diffuseColor.a *= 0.74 + 0.26 * sin(uV77Time * 2.4 + vV77Seed * 11.0);
    `);
  };
  m.customProgramCacheKey = function(){ return 'v77-snow|' + ((prevKey && prevKey.call(this)) || ''); };
  return m;
}
function wgV77RingMat(col){
  const m = new THREE.ShaderMaterial({
    uniforms: { uColor:{ value:new THREE.Color(col) }, uOpacity:{ value:0 }, uTime:WG_V77_U.time },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `
      uniform vec3 uColor; uniform float uOpacity; uniform float uTime;
      varying vec2 vUv;
      void main(){
        float r = length(vUv * 2.0 - 1.0);
        float outer = smoothstep(0.80, 0.85, r) * (1.0 - smoothstep(0.95, 1.0, r));
        float inner = smoothstep(0.86, 0.90, r) * (1.0 - smoothstep(0.91, 0.95, r));
        float a = (outer * 0.72 + inner * 0.60) * uOpacity;
        vec3 c = mix(uColor, vec3(1.0), 0.22 + 0.18 * sin(uTime * 5.0));
        gl_FragColor = vec4(c, a);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide
  });
  m.color = m.uniforms.uColor.value;
  m.opacity = 0;
  return m;
}
'''
s = rep(s, 'let WG_V76_ON = true;', V77 + 'let WG_V76_ON = true;', 'v77 uniforms/materials')

# ---------- 2. 地面 / 草 / 石头 / 水面 片元与顶点强化 ----------
s = rep(s, '''#if WG_SCENE_KIND == 4
  /* 草叶 / 竹叶 / 芦苇：沿风向轻摆，根不动尖动，相位取实例世界坐标。 */
  float wgPh = dot(vWgSpos.xz, vec2(0.61, 0.39)) + uWgSceneTime * 1.32;
  float wgSw = smoothstep(0.04, 0.95, uv.y) * (0.032 + 0.014 * sin(uWgSceneTime * 0.33));
  transformed.x += sin(wgPh) * wgSw * (0.62 + uWgSceneWind.x * 0.48);
  transformed.z += cos(wgPh * 0.78) * wgSw * (0.34 + uWgSceneWind.y * 0.42);
#endif''', '''#if WG_SCENE_KIND == 4
  /* 草叶 / 竹叶 / 芦苇：明显沿风摆动，根不动尖动，相位取实例世界坐标。 */
  float wgPh = dot(vWgSpos.xz, vec2(0.61, 0.39)) + uWgSceneTime * 1.32;
  float wgSw = smoothstep(0.02, 0.95, uv.y) * (0.085 + 0.030 * sin(uWgSceneTime * 0.33));
  transformed.x += sin(wgPh) * wgSw * (0.62 + uWgSceneWind.x * 0.48);
  transformed.z += cos(wgPh * 0.78) * wgSw * (0.34 + uWgSceneWind.y * 0.42);
#endif
#if WG_SCENE_KIND == 7
  vec3 wgWp = (modelMatrix * vec4(transformed, 1.0)).xyz;
  float wgWv = sin(wgWp.x * 1.6 + uWgSceneTime * 2.1) + 0.6 * sin(wgWp.z * 2.3 - uWgSceneTime * 1.7);
  transformed.y += 0.075 * wgWv;      // 水面顶点起伏，不只是贴图滚动
#endif''', 'vertex sway/wave')

s = rep(s, '''  #elif WG_SCENE_KIND == 2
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
    wgC = mix(wgC, wgC * vec3(1.16, 1.18, 0.94), 0.17);''', '''  #elif WG_SCENE_KIND == 2
    float wgCrack = 1.0 - smoothstep(0.012, 0.075, abs(wgFb(vWgSpos.xz * 2.4) - 0.52));
    float wgMoss = smoothstep(0.60, 0.82, wgFb(vWgSpos.xz * 1.57)) * smoothstep(0.05, 0.65, vWgSn.y);
    wgC = mix(wgC, wgC * vec3(0.48, 0.46, 0.42), wgCrack * 0.52);   // 裂纹墨线
    wgC = mix(wgC, wgC * vec3(0.54, 0.76, 0.42), wgMoss * 0.46);    // 朝上面积苔
    wgC *= 0.84 + 0.23 * wgD.r;
  #elif WG_SCENE_KIND == 3
    float wgCun = wgFb(vWgSpos.xz * vec2(0.62, 2.30) + 3.1);
    float wgTone = floor((0.42 * wgN + 0.58 * wgCun) * 4.0 + 0.5) / 4.0;   // 四阶墨色
    wgC *= 0.79 + 0.36 * wgTone;
    float wgBi = smoothstep(0.56, 0.78, wgFb(vWgSpos.xz * vec2(0.90, 3.40) + 7.0));
    wgC = mix(wgC, wgC * vec3(0.61, 0.59, 0.52), wgBi * 0.42);            // 皴笔
    vec2 wgQ = abs(fract(vWgSpos.xz * 0.34 + wgN * 0.10) - 0.5);
    float wgSeam = 1.0 - smoothstep(0.018, 0.055, min(wgQ.x, wgQ.y));
    wgC = mix(wgC, wgC * vec3(0.40, 0.38, 0.34), wgSeam * 0.32);           // 石缝淡墨
    wgC = mix(wgC, wgC * vec3(0.74, 0.82, 0.62), smoothstep(0.78, 0.94, wgFine) * 0.12);
  #elif WG_SCENE_KIND == 4
    float wgTip = smoothstep(0.0, 1.0, vWgSuv.y);
    float wgVein = 1.0 - smoothstep(0.0, 0.09, abs(vWgSuv.y - 0.5));
    float wgSide = 1.0 - smoothstep(0.0, 0.05, abs(fract(vWgSuv.y * 6.0) - 0.5));
    wgC *= mix(0.76, 1.24, wgTip);                                   // 根深尖亮
    wgC += vec3(0.11, 0.14, 0.04) * wgVein + vec3(0.045, 0.055, 0.02) * wgSide;
    wgC = mix(wgC, wgC * vec3(1.22, 1.24, 0.86), 0.24);              // 叶背透光
    wgC *= 0.91 + 0.16 * wgD.g;''', 'frag stone/ground/plant')

s = rep(s, '''  #elif WG_SCENE_KIND == 7
    float wgWave = sin(vWgSpos.x * 2.4 + uWgSceneTime * 1.7 + sin(vWgSpos.z * 1.3) * 2.0);
    float wgRip = sin(length(fract(vWgSpos.xz * 0.083) - 0.5) * 34.0 - uWgSceneTime * 4.2);
    wgC *= 0.95 + 0.045 * wgWave + 0.05 * uWgSceneRain * wgRip;
    wgC += vec3(0.035, 0.045, 0.04) * wgD.r;''', '''  #elif WG_SCENE_KIND == 7
    float wgWave = sin(vWgSpos.x * 2.4 + uWgSceneTime * 1.7 + sin(vWgSpos.z * 1.3) * 2.0);
    float wgLine = smoothstep(0.84, 1.0, sin(vWgSpos.x * 3.1 + vWgSpos.z * 1.7 + uWgSceneTime * 2.6));
    vec2 wgRq = fract(vWgSpos.xz * 0.083) - 0.5;
    float wgRing = sin(length(wgRq) * 32.0 - uWgSceneTime * 3.4);
    wgC *= 0.92 + 0.07 * wgWave + 0.12 * wgLine + 0.10 * uWgSceneRain * wgRing;
    wgC += vec3(0.10, 0.13, 0.12) * wgLine * 0.55;''', 'frag water')

# ---------- 3. 雨：加 aHead 属性 + 换专用 shader ----------
s = rep(s, '''    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      color: cfg.col, transparent: true, opacity: cfg.op, depthWrite: false }));''', '''    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const head = new Float32Array(cfg.n * 2);
    for (let i = 0; i < cfg.n; i++){ head[i*2] = 1; head[i*2+1] = 0; }
    geo.setAttribute('aHead', new THREE.BufferAttribute(head, 1));
    const mesh = new THREE.LineSegments(geo, WG_V76_ON ? wgV77RainMat(cfg.col, cfg.op) : new THREE.LineBasicMaterial({
      color: cfg.col, transparent: true, opacity: cfg.op, depthWrite: false }));''', 'rain material')

# ---------- 4. 落地涟漪：双层水圈 shader ----------
s = rep(s, '''    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: 0xcfd8de, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));''', '''    const m = new THREE.Mesh(ringGeo, WG_V76_ON ? wgV77RingMat(0xcfd8de) : new THREE.MeshBasicMaterial({
      color: 0xcfd8de, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));''', 'ring material')

s = rep(s, '''      r.mesh.material.opacity = (1-u) * 0.5;''', '''      if (r.mesh.material.uniforms && r.mesh.material.uniforms.uOpacity)
        r.mesh.material.uniforms.uOpacity.value = (1-u) * 0.78;
      else r.mesh.material.opacity = (1-u) * 0.5;''', 'ring opacity update')

# ---------- 5. 雪花：六角枝晶贴图 ----------
s = rep(s, '''function wgSnowTex(){
  // 柔边雪团：中心亮、边缘散开，少量不规则小瓣；避免近景变成巨大的六角图标。
  const S = 64, c = wgCV(S, S), g = c.getContext('2d');
  const rg = g.createRadialGradient(32, 32, 1, 32, 32, 29);
  rg.addColorStop(0, 'rgba(255,255,252,0.92)');
  rg.addColorStop(0.22, 'rgba(252,251,247,0.72)');
  rg.addColorStop(0.58, 'rgba(250,249,245,0.20)');
  rg.addColorStop(1, 'rgba(250,249,245,0)');
  g.fillStyle = rg; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 7; i++){
    const a = i/7*Math.PI*2 + 0.31, r = 10 + (i%3)*3;
    const x = 32 + Math.cos(a)*r, y = 32 + Math.sin(a)*r;
    const l = g.createRadialGradient(x, y, 0, x, y, 6);
    l.addColorStop(0, 'rgba(255,255,252,0.32)'); l.addColorStop(1, 'rgba(255,255,252,0)');
    g.fillStyle = l; g.beginPath(); g.arc(x, y, 6, 0, 6.29); g.fill();
  }
  return wgDone(c, 1);
}''', '''function wgSnowTex(){
  // v77：柔光底 + 六角枝晶，配 shader 旋转/闪烁，雪晶一眼可辨又不变成硬图标。
  const S = 64, c = wgCV(S, S), g = c.getContext('2d');
  const rg = g.createRadialGradient(32, 32, 1, 32, 32, 30);
  rg.addColorStop(0, 'rgba(255,255,252,0.90)');
  rg.addColorStop(0.32, 'rgba(252,251,247,0.52)');
  rg.addColorStop(0.70, 'rgba(250,249,245,0.12)');
  rg.addColorStop(1, 'rgba(250,249,245,0)');
  g.fillStyle = rg; g.fillRect(0, 0, S, S);
  g.save(); g.translate(32, 32);
  for (let k = 0; k < 6; k++){
    g.save(); g.rotate(k * Math.PI / 3);
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,.80)'; g.lineWidth = 2.4;
    g.beginPath(); g.moveTo(0, -2); g.lineTo(0, -21); g.stroke();
    g.lineWidth = 1.5;
    for (const t of [9, 14, 18]){
      g.beginPath(); g.moveTo(0, -t); g.lineTo(-4.5, -t-5);
      g.moveTo(0, -t); g.lineTo(4.5, -t-5); g.stroke();
    }
    g.restore();
  }
  g.restore();
  return wgDone(c, 1);
}''', 'snow texture')

# ---------- 6. 雪：Points 材质注入旋转闪烁 ----------
s = rep(s, '''    const pts = new THREE.Points(geo, new THREE.PointsMaterial({
      size: cfg.size, map: snowTex, transparent: true, opacity: cfg.op, depthWrite: false, color: 0xffffff }));''', '''    const snowMat = new THREE.PointsMaterial({
      size: cfg.size, map: snowTex, transparent: true, opacity: cfg.op, depthWrite: false, color: 0xffffff });
    if (WG_V76_ON) wgV77SnowDress(snowMat);
    const pts = new THREE.Points(geo, snowMat);''', 'snow material')

# ---------- 7. 每帧驱动雨雪 uniform ----------
s = rep(s, '''    WG_V76_U.wind.value.set(WORLD.wind.x + (WORLD.wind.gust || 0) * 0.30, WORLD.wind.z);
    WG_V76_STAT.frames++;''', '''    WG_V76_U.wind.value.set(WORLD.wind.x + (WORLD.wind.gust || 0) * 0.30, WORLD.wind.z);
    WG_V77_U.time.value = WORLD.T;
    WG_V77_U.wind.value.set(WORLD.wind.x + (WORLD.wind.gust || 0) * 0.30, WORLD.wind.z);
    WG_V77_U.rain.value = (WORLD.weather === 'rain') ? 1 : 0;
    WG_V76_STAT.frames++;''', 'v77 uniform update')

# ---------- 8. 雨丝提亮 / 雪晶放大 ----------
s = rep(s, """    { n: 340, box: 26, h: 18, lenMin: 1.5, lenMax: 2.4, spMin: 23, spMax: 31, col: 0x9fb0bd, op: 0.55 },  // 近
    { n: 520, box: 46, h: 26, lenMin: 0.7, lenMax: 1.3, spMin: 20, spMax: 26, col: 0x54636e, op: 0.32 }   // 远""",
"""    { n: 340, box: 26, h: 18, lenMin: 1.5, lenMax: 2.4, spMin: 23, spMax: 31, col: 0xbcd4e0, op: 0.72 },  // 近：亮雨丝
    { n: 520, box: 46, h: 26, lenMin: 0.7, lenMax: 1.3, spMin: 20, spMax: 26, col: 0x718a99, op: 0.45 }   // 远""", 'rain brighter')
s = rep(s, """    { n: 150, box: 24, size: 0.58, op: 0.74 },
    { n: 240, box: 40, size: 0.36, op: 0.62 },
    { n: 320, box: 58, size: 0.22, op: 0.50 }""",
"""    { n: 130, box: 24, size: 0.92, op: 0.84 },   // v77：放大雪晶让六角形可见
    { n: 220, box: 40, size: 0.60, op: 0.72 },
    { n: 300, box: 58, size: 0.38, op: 0.58 }""", 'snow bigger')

# ---------- 9. 调试钩子暴露 v77 ----------
s = rep(s, '''    texSize: function(){ return WG_V76_TEX ? WG_V76_TEX.image.width : 0; }''', '''    texSize: function(){ return WG_V76_TEX ? WG_V76_TEX.image.width : 0; },
    v77: { on: WG_V76_ON, u: WG_V77_U }''', 'debug hook')

wr(p, s, crlf)
print('v77 element shaders patch applied:', p)
