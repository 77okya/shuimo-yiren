# -*- coding: utf-8 -*-
"""
v79：移除 v78 里 petalwake 的 whale / 大海 / 溅珠等不属于格斗场景的东西；
保留自写 GLSL 技术（程序化贴图、恒弧长风草、背光透光、雨圈随波起伏），
并把场景渲染成精致水墨：轮廓勾墨 + 墨分五色 + 宣纸纤维晕染 + 河面皴笔水纹。
"""
p = '.tmp/world3d.js'
s = open(p, encoding='utf-8').read()
s = s.replace('\r\n', '\n')
orig = len(s)

def rep(a, b, label):
    global s
    if a not in s:
        raise SystemExit('MISS: ' + label)
    s = s.replace(a, b, 1)
    print('OK  ', label)

def cut(start, end, label):
    """删除 [start, end) 区间，保留 end"""
    global s
    i = s.find(start)
    if i < 0:
        raise SystemExit('MISS-START: ' + label)
    j = s.find(end, i)
    if j < 0:
        raise SystemExit('MISS-END: ' + label)
    s = s[:i] + s[j:]
    print('CUT ', label, '(%d chars)' % (j - i))

# ---------- 1. 删除鲸鱼 GLSL 常量 ----------
cut('const WG_V78_WHALE_GLSL = `', 'const WG_V77_U = {', 'WG_V78_WHALE_GLSL')

# ---------- 2. 雨丝材质去掉鲸鱼 uniform / 截断 ----------
rep("""      uTime: WG_V77_U.time, uWind: WG_V77_U.wind,
      uWhale: WG_V78_U.whale, uWhaleScale: WG_V78_U.whaleScale, uWhaleRot: WG_V78_U.whaleRot
""", """      uTime: WG_V77_U.time, uWind: WG_V77_U.wind
""", 'rain quad uniforms')

rep("""      uniform vec4  uWhale;       // xyz = 鲸心，w = 是否在场
      uniform float uWhaleScale, uWhaleRot;
      ${WG_V78_WHALE_GLSL}
""", "", 'rain quad whale decl')

rep("""        /* v78：雨丝触及鲸背后收住，不穿过鲸身；与鲸身水膜用同一高度函数。 */
        if (uWhale.w > 0.5){
          vec2 rel = p.xz - uWhale.xz;
          float wc = cos(uWhaleRot), ws = sin(uWhaleRot);
          vec2 lx = vec2(wc*rel.x - ws*rel.y, ws*rel.x + wc*rel.y) / uWhaleScale;
          float top = wg78WhaleTop(lx, uTime);
          if (top > -999.0) p.y = max(p.y, uWhale.y + uWhaleScale * top + 0.03);
        }
""", "", 'rain quad whale clip')

# ---------- 3. uniform / stat 去鲸 ----------
rep("""  whale:   { value: new THREE.Vector4(0, 0, 0, 0) },
  whaleScale: { value: 0.40 },
  whaleRot:   { value: 0 },
""", "", 'uniforms whale')

rep("const WG_V78_STAT = { tex:0, water:0, ripples:0, grass:0, whale:false, frames:0 };",
    "const WG_V78_STAT = { tex:0, water:0, ripples:0, grass:0, frames:0 };", 'stat whale')

# ---------- 4. 删除整个雨鲸函数 ----------
cut('/* 雨鲸：鲸身/胸鳍/尾鳍由参数曲面逐帧生成',
    '/* 场景接入：把河面替换为真波形材质并加雨圈', 'wgV78Whale()')

# ---------- 5. 注释头重写 ----------
rep("""/* ==========================================================
   v78 —— 材质级 GLSL 重写（参考 petalwake 的实现思路，代码自行编写）
   ① 草叶：恒弧长弯曲，阵风 + 角色尾流；片元分别算反射与背光透光。
   ② 海面：Gerstner 多波顶点位移、解析法线、菲涅尔天光、波峰白线。
   ③ 雨落海面：雨圈沿波面起伏、随生命周期扩散消散，与海面共用波函数。
   ④ 雨鲸：参数曲面 + 湿膜水圈/水流 + 雨滴撞击溅珠；雨丝在鲸背截断。
   ⑤ 可平铺反照率 / 法线贴图：四象限程序化生成，注入全部场景物品材质。
   与七款全屏画风完全独立。?pbr=0 只回退本层，?scene=0 连 v76/v77 一起回退。
   ========================================================== */""",
"""/* ==========================================================
   v79 —— 场景精致水墨渲染（自写 GLSL，不引入任何外部物件）
   ① 草叶：恒弧长弯曲，阵风 + 角色尾流；片元算反射与背光透光、叶脉淡出。
   ② 河面：多波顶点位移 + 墨分五色 + 风向皴笔水纹 + 雨圈，不画海、不加鲸。
   ③ 雨落水面：雨圈沿波面起伏、扩散消散，与河面共用波函数。
   ④ 可平铺反照率 / 法线贴图：四象限程序化生成，注入全部场景物品材质。
   ⑤ 材质层统一精致化：轮廓勾墨、墨分五色、宣纸纤维晕染。
   与七款全屏画风完全独立。?pbr=0 只回退本层，?scene=0 连 v76/v77 一起回退。
   ========================================================== */""", 'header comment')

# ---------- 6. 水材质重写：大海 -> 精致河面水墨 ----------
cut('function wgV78WaterMat(){', 'function wgV78WaterGeo(bb){', 'wgV78WaterMat')
new_water = '''function wgV78WaterMat(){
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: WG_V78_U.time, uWind: WG_V78_U.wind, uRain: WG_V78_U.rain,
      uCamPos: WG_V78_U.camPos,
      uInk:   { value: new THREE.Color(0x1e3b39) },
      uPaper: { value: new THREE.Color(0xbfc9b7) }
    },
    vertexShader: `
      ${WG_V78_WAVE_GLSL}
      uniform float uTime;
      varying vec3 vW; varying vec2 vUv; varying float vH;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec3 n; vec3 d = wg78Swell(wp.xz, uTime, n);
        wp.y += d.y * 0.46;                       // 河溪细波，不是大海浪
        vW = wp.xyz; vUv = uv; vH = d.y;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      ${WG_V78_WAVE_GLSL}
      uniform vec3 uInk, uPaper, uCamPos;
      uniform float uTime, uRain;
      uniform vec2 uWind;
      varying vec3 vW; varying vec2 vUv; varying float vH;
      void main(){
        vec3 n; wg78Swell(vW.xz, uTime, n);
        vec3 V = normalize(uCamPos - vW);
        float fres = pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 3.0);

        /* 墨分五色：波高 + 法线定浓淡，五阶量化后仍保留淡彩。 */
        float tone = clamp(0.40 + 0.55 * n.y + 0.30 * vH, 0.0, 1.0);
        float band = floor(tone * 5.0 + 0.5) / 5.0;
        vec3 body = mix(uInk, uPaper, 0.18 + 0.56 * band);

        /* 风向皴笔水纹：顺风的细横墨线，随波断裂、不是白亮海波。 */
        vec2 wd = normalize(uWind + vec2(0.001));
        vec2 wuv = vec2(dot(vW.xz, wd) * 0.9, dot(vW.xz, vec2(-wd.y, wd.x)) * 2.6);
        float line = smoothstep(0.86, 0.99, sin(wuv.y * 3.0 + sin(wuv.x * 1.3) * 1.7 + uTime * 1.1));
        line *= 0.55 + 0.45 * sin(wuv.x * 0.7 + uTime * 0.6);
        body = mix(body, uInk, line * 0.30);

        /* 雨圈：落点扩散，随场景雨量。 */
        vec2 g = vW.xz / 3.1, cell = floor(g);
        float tick = fract(uTime * mix(0.47, 1.06, wg78Hash21(cell + 1.2)) + wg78Hash21(cell + 7.1));
        float rr = length(fract(g) - vec2(0.24 + 0.52*wg78Hash21(cell+3.9), 0.24 + 0.52*wg78Hash21(cell.yx+18.7)));
        float ring = (1.0 - smoothstep(0.018, 0.055, abs(rr - (0.07 + tick*0.30)))) * (1.0 - tick) * step(0.04, tick);
        body = mix(body, uPaper, ring * uRain * 0.55);

        /* 边缘勾墨：视角擦边压深墨，像手绘勾线。 */
        body = mix(body, uInk * 0.55, fres * 0.35);
        /* 宣纸肌理：细纤维颗粒。 */
        float fib = wg78Hash21(floor(vW.xz * 11.0));
        body *= 0.97 + 0.06 * fib;
        gl_FragColor = vec4(body, 0.97);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide
  });
}

'''
i = s.find('function wgV78WaterGeo(bb){')
s = s[:i] + new_water + s[i:]
print('OK  ', 'new water material')

# ---------- 7. update 去鲸鱼驱动 ----------
cut("    const whale = WORLD.parts.whale78;", "  } catch(e){ WORLD.err = WORLD.err || ('v78:'+String(e)); }", 'whale update block')
# cut 把 end 保留，但会连带吃掉 catch 前的 '    }' —— 补回
anchor = "  } catch(e){ WORLD.err = WORLD.err || ('v78:'+String(e)); }"
rep(anchor, "    WG_V78_U.time.value = WORLD.T;\n" + anchor, 'restore catch')

# ---------- 8. debug 钩子去 whale ----------
rep("""    v78: { on: WG_V78_ON, stat: WG_V78_STAT, u: WG_V78_U, dress: wgV78Dress,
           texSize: function(){ return WG_V78_STAT.tex; },
           whale: function(){ var w = (typeof WORLD!=='undefined' && WORLD.parts) ? WORLD.parts.whale78 : null;
             return w ? { visible:w.visible, x:+w.position.x.toFixed(2), y:+w.position.y.toFixed(2), z:+w.position.z.toFixed(2),
               wet:+w.userData.u.uWet.value.toFixed(2), children:w.children.length } : null; } },""",
"""    v78: { on: WG_V78_ON, stat: WG_V78_STAT, u: WG_V78_U, dress: wgV78Dress,
           texSize: function(){ return WG_V78_STAT.tex; } },""", 'debug whale')

# ---------- 9. boot 去鲸鱼创建 ----------
rep("    if (WG_V78_ON){ WORLD.parts.whale78 = wgV78Whale(); scene.add(WORLD.parts.whale78); }\n",
    "", 'boot whale')

# ---------- 10. 材质层精致水墨渲染（插入 v76 FB 末尾）----------
rep("""  wgC *= 0.978 + 0.044 * wgFine;   // 细纸纹颗粒，避免大色块又不显脏
  diffuseColor.rgb = wgC;""",
"""  wgC *= 0.978 + 0.044 * wgFine;   // 细纸纹颗粒，避免大色块又不显脏
  /* v79：精致水墨渲染——轮廓勾墨 + 墨分五色 + 宣纸纤维晕染，全程序化。 */
  {
    vec3 wgVn = normalize(vWgSn);
    vec3 wgVd = normalize(cameraPosition - vWgSpos);
    float wgRim = 1.0 - clamp(dot(wgVn, wgVd), 0.0, 1.0);
    float wgInkEdge = smoothstep(0.55, 0.90, wgRim);
    wgC = mix(wgC, wgC * vec3(0.30, 0.31, 0.30), wgInkEdge * 0.34);   // 边缘浓墨勾线
    float wgLum = dot(wgC, vec3(0.299, 0.587, 0.114));
    float wgBand = floor(clamp(wgLum, 0.0, 1.0) * 5.0 + 0.5) / 5.0;
    wgC = mix(wgC, wgC * (0.55 + 0.90 * wgBand) / max(wgLum, 0.02), 0.30); // 墨分五色
    float wgFib = wgSn(vec2(vWgSpos.x + vWgSpos.y*0.6, vWgSpos.z - vWgSpos.y*0.4) * 9.0);
    float wgWash = wgFb(vWgSpos.xz * 0.24 + vWgSpos.y * 0.11);
    wgC *= 0.965 + 0.055 * wgFib + 0.055 * (wgWash - 0.5);              // 宣纸纤维 + 淡墨晕染
  }
  diffuseColor.rgb = wgC;""", 'refine ink layer')

# ---------- 11. 注释里残留的 whale / 海面字样 ----------
for bad in ['雨鲸', '鲸背', '鲸身', '海面', '海浪', '大海', '溅珠']:
    cnt = s.count(bad)
    if cnt:
        print('WARN remaining word:', bad, cnt)

open(p, 'w', encoding='utf-8').write(s)
print('WROTE', p, orig, '->', len(s))
