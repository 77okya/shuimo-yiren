# -*- coding: utf-8 -*-
"""v77b：把雨从 1px 线段改成有宽度的面片雨丝（高亮细芯 + 头亮尾淡 + 闪烁）。
仅替换默认开启的着色器路径；?scene=0 仍走原 LineSegments。"""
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

# 1. 面片雨丝材质（与线雨材质并存）
QUAD_MAT = r'''
function wgV77RainQuadMat(col, op){
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(col) }, uOpacity: { value: op },
      uTime: WG_V77_U.time, uWind: WG_V77_U.wind
    },
    vertexShader: `
      attribute float aSeed;
      varying vec2 vUv;
      varying float vSeed;
      uniform float uTime;
      uniform vec2 uWind;
      void main(){
        vUv = uv; vSeed = aSeed;
        vec3 p = position;
        float tail = 1.0 - uv.y;
        p.x += sin(uTime * 3.1 + aSeed * 6.28) * tail * 0.09 * uWind.x;
        p.z += cos(uTime * 2.4 + aSeed * 5.13) * tail * 0.05 * uWind.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying float vSeed;
      void main(){
        float core = 1.0 - smoothstep(0.10, 0.50, abs(vUv.x - 0.5));  // 中间亮芯、边缘柔化
        float fade = pow(vUv.y, 1.35);                                 // 头亮尾淡
        float flick = 0.72 + 0.28 * sin(uTime * 8.0 + vSeed * 13.0);
        vec3 c = mix(uColor * 0.52, uColor * 1.38, vUv.y);
        gl_FragColor = vec4(c, core * fade * flick * uOpacity);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide
  });
  m.color = m.uniforms.uColor.value;
  m.opacity = op;
  return m;
}
'''
s = rep(s, 'function wgV77SnowDress(m){', QUAD_MAT + 'function wgV77SnowDress(m){', 'quad rain material')

# 2. 雨层创建：面片路径（默认）与线段回退路径并存
s = rep(s, '''    const head = new Float32Array(cfg.n * 2);
    for (let i = 0; i < cfg.n; i++){ head[i*2] = 1; head[i*2+1] = 0; }
    geo.setAttribute('aHead', new THREE.BufferAttribute(head, 1));
    const mesh = new THREE.LineSegments(geo, WG_V76_ON ? wgV77RainMat(cfg.col, cfg.op) : new THREE.LineBasicMaterial({
      color: cfg.col, transparent: true, opacity: cfg.op, depthWrite: false }));''', '''    let mesh;
    if (WG_V76_ON){
      // v77b：有宽度的面片雨丝，每滴 4 顶点 2 三角形
      const n = cfg.n, verts = new Float32Array(n * 12), uvs = new Float32Array(n * 8);
      const ids = new Uint16Array(n * 6), seeds = new Float32Array(n * 4);
      for (let i = 0; i < n; i++){
        const uo = i*8, io = i*6, so = i*4;
        uvs[uo]=0; uvs[uo+1]=1; uvs[uo+2]=1; uvs[uo+3]=1;
        uvs[uo+4]=1; uvs[uo+5]=0; uvs[uo+6]=0; uvs[uo+7]=0;
        ids[io]=i*4; ids[io+1]=i*4+1; ids[io+2]=i*4+2;
        ids[io+3]=i*4; ids[io+4]=i*4+2; ids[io+5]=i*4+3;
        const sd = rnd(); seeds[so]=seeds[so+1]=seeds[so+2]=seeds[so+3]=sd;
      }
      geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
      geo.setIndex(new THREE.BufferAttribute(ids, 1));
      mesh = new THREE.Mesh(geo, wgV77RainQuadMat(cfg.col, cfg.op));
      mesh.frustumCulled = false;
      rainLayers.push({ mesh, n, h: cfg.h, box: cfg.box, drops, quad:true,
                        width: cfg.lenMin > 1.5 ? 0.085 : 0.045 });
    } else {
      const head = new Float32Array(cfg.n * 2);
      for (let i = 0; i < cfg.n; i++){ head[i*2] = 1; head[i*2+1] = 0; }
      geo.setAttribute('aHead', new THREE.BufferAttribute(head, 1));
      mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
        color: cfg.col, transparent: true, opacity: cfg.op, depthWrite: false }));
    }''', 'rain layer creation')

# 3. 移除旧的统一 rainLayers.push（新路径已 push）
s = rep(s, '''    mesh.visible = false; g.add(mesh);
    rainLayers.push({ mesh, n: cfg.n, h: cfg.h, box: cfg.box, drops });''', '''    mesh.visible = false; g.add(mesh);
    if (!WG_V76_ON) rainLayers.push({ mesh, n: cfg.n, h: cfg.h, box: cfg.box, drops, quad:false });''', 'legacy rain push')

# 4. drops 加 y / wid 状态
s = rep(s, '''      drops.push({ x, z, sp, len });''', '''      drops.push({ x, z, sp, len, y, wid: 0.72 + rnd()*0.60 });''', 'drop state')

# 5. 每帧更新：面片写四顶点，线段保留旧路径
s = rep(s, '''      const p = L.mesh.geometry.attributes.position;
      for (let i = 0; i < L.n; i++){
        const d = L.drops[i];
        let y = p.getY(i*2) - dt*d.sp;
        if (y < -1){ y = L.h; }
        p.setXYZ(i*2,   d.x, y, d.z);                                       // 顶部
        p.setXYZ(i*2+1, d.x - wTx*d.len*0.55, y - d.len, d.z - wTz*d.len*0.55); // 底部随风倾斜
      }
      p.needsUpdate = true;''', '''      const p = L.mesh.geometry.attributes.position;
      if (L.quad){
        const a = p.array, w = L.width;
        for (let i = 0; i < L.n; i++){
          const d = L.drops[i];
          d.y -= dt * d.sp; if (d.y < -1) d.y = L.h;
          const hw = w * d.wid, bx = d.x - wTx*d.len*0.55, bz = d.z - wTz*d.len*0.55;
          const o = i*12;
          a[o]   = d.x-hw; a[o+1] = d.y;        a[o+2] = d.z;
          a[o+3] = d.x+hw; a[o+4] = d.y;        a[o+5] = d.z;
          a[o+6] = bx+hw;  a[o+7] = d.y-d.len;  a[o+8] = bz;
          a[o+9] = bx-hw;  a[o+10]= d.y-d.len;  a[o+11]= bz;
        }
      } else {
        for (let i = 0; i < L.n; i++){
          const d = L.drops[i];
          let y = p.getY(i*2) - dt*d.sp;
          if (y < -1){ y = L.h; }
          p.setXYZ(i*2,   d.x, y, d.z);
          p.setXYZ(i*2+1, d.x - wTx*d.len*0.55, y - d.len, d.z - wTz*d.len*0.55);
        }
      }
      p.needsUpdate = true;''', 'rain update')

# 6. 调试钩子暴露雨丝形态
s = rep(s, '''    v77: { on: WG_V76_ON, u: WG_V77_U }''', '''    v77: { on: WG_V76_ON, u: WG_V77_U, rainQuads: !!(__DBG_WORLD_RAIN_QUADS__) }''', 'debug quad flag')

# 上面这个钩子里的占位符改成直接读世界状态（在 wgWeather 之后才存在，安全）
s = rep(s, '''    v77: { on: WG_V76_ON, u: WG_V77_U, rainQuads: !!(__DBG_WORLD_RAIN_QUADS__) }''',
        '''    v77: { on: WG_V76_ON, u: WG_V77_U,
           rainQuads: function(){ return !!(WORLD.parts.rain && WORLD.parts.rain.layers[0] && WORLD.parts.rain.layers[0].quad); } }''', 'debug quad flag fix')

wr(p, s, crlf)
print('v77b rain quads patch applied:', p)
