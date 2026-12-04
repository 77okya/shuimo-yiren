/* ==========================================================
   v47 画风切换着色器核心（GLSL ES 1.00）
   —— 一份 shader 同时服务「水墨异人·群侠传」全屏后处理与独立画风实验室。
   —— 七种画风：0 国风水墨 / 1 日式卡通 / 2 浮世绘版画 / 3 像素体素 /
                4 水彩晕染 / 5 黑白线稿 / 6 花迹随风（v75 原创）
   —— A/B 风格交叉淡入（uStyleA/uStyleB/uMix），uSplit 可强制左右分屏对比。
   —— 只依赖 tDiffuse / uTexel / uRes，不改任何几何与角色本体。
   ========================================================== */
const WG_STYLE_NAMES = ['国风水墨', '日式卡通', '浮世绘版画', '像素体素', '水彩晕染', '黑白线稿', '花迹随风'];
const WG_STYLE_KEYS  = ['ink', 'anime', 'ukiyoe', 'pixel', 'water', 'line', 'petal'];
const WG_STYLE_DESC  = [
  'Sobel 墨线 + 墨分五色 + 宣纸颗粒，保留宣纸暖底',
  '硬边赛璐璐分阶 + 高饱和色块 + 深色描边 + 高光与暗部网点',
  '高饱和四色套印 + 木纹颗粒 + 波纹排线，仿套色版画',
  '三原色高饱和套印 + 低分辨率重采样 + 五级量化，模拟体素像素',
  '柔化晕染 + 颜料颗粒 + 湿边墨痕，纸感最重',
  '高对比线稿 + 排线阴影，只剩纸白与墨黑',
  '风草拖影 + 斜雨落水圈 + 花瓣柔光（原创后处理，不依赖几何）'
];

const WG_STYLE_VERT = [
  'varying vec2 vUv;',
  'void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }'
].join('\n');

const WG_STYLE_VERT_RAW = [
  'attribute vec2 aPos;',
  'varying vec2 vUv;',
  'void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }'
].join('\n');

const WG_STYLE_FRAG = String.raw`
precision highp float;
uniform sampler2D tDiffuse;
uniform vec2  uTexel;
uniform vec2  uRes;
uniform float uStyleA, uStyleB, uMix, uSplit;
uniform float uLine, uGrade, uPaper, uSat, uBleed, uWgInk;
uniform float uAuraColor;   /* v69/v70：保留技能光环原色，1=开 0=关 */
uniform vec3  uAuraA, uAuraB;  /* v70：玩家/敌人当前光环色；-2 = 该角色无光环 */
uniform float uWgTime;   /* v75：花瓣/雨丝/阵风动画时间（秒） */
uniform float uWgRain;   /* v75：雨量 0..1，由天气驱动；实验室固定展示 */
uniform vec2  uWgWind;   /* v75：风向 xy，决定草弯与雨丝倾角 */
varying vec2 vUv;

float wgsat(float x){ return clamp(x, 0.0, 1.0); }
float wglum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
float wghash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wgnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wghash(i), wghash(i + vec2(1.0, 0.0)), f.x),
             mix(wghash(i + vec2(0.0, 1.0)), wghash(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec4 wgtap(vec2 uv){ return texture2D(tDiffuse, clamp(uv, vec2(0.001), vec2(0.999))); }
vec3 wggrade(vec3 c, float n){ return floor(c * n + 0.5) / n; }
/* v55：统一明度提升曲线。战斗低机位下地面原始亮度只有 0.15~0.4，
   直接按亮度分阶会把整片地面压成黑色；先抬中间调再进各画风。 */
float wgtone(float x){ x = clamp(x, 0.0, 1.0); return clamp(0.18 + 1.02 * x - 0.18 * x * x, 0.0, 1.0); }
vec3 wgtone3(vec3 c){ float l = wglum(c); return clamp(c + vec3(wgtone(l) - l), 0.0, 1.0); }
/* v60：保持明度的色度增强 —— 只放大 rgb 与灰阶的差值，
   不抬高/压低整体亮度，避免暗地面因提饱和而重现黑块。 */
vec3 wgsaturate(vec3 c, float amt){
  float y = wglum(c);
  return clamp(vec3(y) + (c - vec3(y)) * amt, 0.0, 1.0);
}

vec3 wgStyle(float sid, vec3 src, vec3 blur, vec2 uv, float edge, float er, float lo){
  float l = wglum(src);
  float L = wgtone(l);
  vec3 tsrc = wgtone3(src);
  vec3 col = tsrc;

  if (sid < 0.5) {
    /* 0 国风水墨：淡墨分色 + 宣纸暖底；地面保持纸色，不压成灰黑 */
    vec3 mono = vec3(L) * vec3(1.05, 1.00, 0.93);
    col = mix(tsrc, mono, 0.22 * uWgInk);
    col = mix(col, wggrade(col, max(2.0, uGrade)), 0.08 * uWgInk);
    col = mix(col, vec3(0.96, 0.93, 0.85), 0.015 * uWgInk);
    float ink = clamp(edge * (0.95 + 0.45 * (1.0 - lo)) * uLine, 0.0, 1.0) * uWgInk;
    col = mix(col, vec3(0.05, 0.045, 0.035), ink);
    col += vec3(uBleed) * uWgInk * 0.012 * (L - wglum(col));
    col *= 1.0 - uPaper * uWgInk * wghash(floor(gl_FragCoord.xy * 0.75)) * smoothstep(0.35, 0.90, L) * 0.30;

  } else if (sid < 1.5) {
    /* 1 日式卡通：三阶赛璐璐；最低一阶保持 0.86 亮度，杜绝黑色地砖。
       v60：旧的 (col-0.5)*1.02 只是对比度、且冷色 tint 反而洗掉暖色；
       改为真实色度增强（默认 1.70 倍），uSat 仍可继续微调。 */
    float band = floor(clamp(L, 0.0, 1.0) * 3.0 + 0.25) / 3.0;
    float shade = mix(0.86, 1.12, band);
    col = clamp(wgsaturate(tsrc, 1.20 + 0.50 * clamp(uSat, 0.0, 2.0)) * shade, 0.0, 1.0);
    /* 亮部轻微暖调，暗部不偏冷，保留日漫通透感 */
    col *= mix(vec3(1.0), vec3(1.035, 1.008, 0.955), smoothstep(0.45, 0.95, L));
    float ol = smoothstep(0.07, 0.30, er) * uLine;
    col = mix(col, vec3(0.06, 0.05, 0.08), ol * 0.92);
    col += vec3(smoothstep(0.84, 0.98, L) * 0.07);
    float dotp = wghash(floor(gl_FragCoord.xy / 4.0));
    col *= 1.0 - step(0.72, dotp) * (1.0 - wgsat(L * 1.8)) * 0.05;

  } else if (sid < 2.5) {
    /* 2 浮世绘版画：四色套印，底色偏暖纸黄。
       v61：旧四色盘本身偏灰，red/blue 权重低，再被 70% 覆盖冲淡。
       改用鲜明朱红/群青、提高套色权重，并做保亮度色度增强。 */
    float q = floor(clamp(L, 0.0, 1.0) * 4.0 + 0.5) / 4.0;
    vec3 pal = mix(vec3(0.16, 0.17, 0.21), vec3(0.98, 0.92, 0.79), q);
    float red = smoothstep(0.05, 0.20, src.r - max(src.g, src.b));
    pal = mix(pal, vec3(0.90, 0.22, 0.16), red * 0.96);
    float blue = smoothstep(0.04, 0.17, src.b - max(src.r, src.g));
    pal = mix(pal, vec3(0.16, 0.42, 0.72), blue * 0.86);
    col = mix(tsrc, pal, 0.58);
    col = wgsaturate(col, 1.15 + 0.50 * clamp(uSat, 0.0, 2.0));
    float wood = wgnoise(vec2(gl_FragCoord.x * 0.05, gl_FragCoord.y * 0.008));
    col *= 0.96 + 0.04 * wood;
    float hatch = step(0.85, fract(uv.y * 110.0 + 1.5 * wgnoise(uv * 12.0)));
    col *= 1.0 - hatch * smoothstep(0.35, 0.85, L) * 0.06;
    float ol = smoothstep(0.04, 0.22, er) * uLine;
    col = mix(col, vec3(0.10, 0.09, 0.08), ol * 0.88);

  } else if (sid < 3.5) {
    /* 3 像素体素：7px 重采样 + 五色阶，明度先抬再量化。
       v62：旧实现只有红色套色、蓝绿全被灰阶吃掉且权重低；
       补齐三原色套印，并复用保亮度色度增强。 */
    float px = 7.0;
    vec2 puv = (floor(uv * uRes / px) + 0.5) * px / uRes;
    vec3 ps = wgtap(puv).rgb;
    float pl = floor(clamp(wgtone(wglum(ps)) * 1.18, 0.0, 1.0) * 5.0 + 0.5) / 5.0;
    float su = clamp(uSat, 0.0, 2.0);
    vec3 ppal = mix(vec3(0.12, 0.16, 0.24), vec3(0.98, 0.93, 0.78), pl);
    float pr = smoothstep(0.08, 0.22, ps.r - max(ps.g, ps.b));
    ppal = mix(ppal, vec3(0.90, 0.26, 0.20), pr * 0.92 * su);
    float pg = smoothstep(0.05, 0.18, ps.g - max(ps.r, ps.b));
    ppal = mix(ppal, vec3(0.22, 0.78, 0.36), pg * 0.78 * su);
    float pb = smoothstep(0.05, 0.18, ps.b - max(ps.r, ps.g));
    ppal = mix(ppal, vec3(0.20, 0.48, 0.90), pb * 0.86 * su);
    col = wgsaturate(ppal, 1.20 + 0.55 * su);
    col += (wghash(floor(gl_FragCoord.xy / 4.0)) - 0.5) * 0.012;
    float ol = smoothstep(0.08, 0.30, er) * uLine * 0.62;
    col = mix(col, vec3(0.08), ol);

  } else if (sid < 4.5) {
    /* 4 水彩晕染：柔化 + 纸黄底，颜料颗粒极轻 */
    col = mix(tsrc, wgtone3(blur), 0.38);
    col = mix(vec3(wglum(col)), col, 0.80 * uSat);
    col = mix(col, vec3(0.96, 0.92, 0.83), 0.12);
    float gran = wgnoise(uv * uRes * 0.030);
    col *= 0.93 + 0.07 * gran;
    float wl = smoothstep(0.06, 0.34, er) * (0.55 + 0.45 * wgnoise(uv * 22.0)) * uLine;
    col = mix(col, vec3(0.28, 0.24, 0.20), wl * 0.50);
    col *= 1.0 - uPaper * 0.45 * wghash(floor(gl_FragCoord.xy * 0.55)) * (0.4 + 0.6 * smoothstep(0.3, 0.9, L));

  } else if (sid < 5.5) {
    /* 5 黑白线稿：纸白底 + 墨线 + 轻排线；极暗部件才保留黑块 */
    float paper = clamp(L * 0.30 + 0.64, 0.0, 1.0);
    vec3 base = vec3(paper) * vec3(1.02, 1.00, 0.96);
    float hatch = step(0.62, fract((uv.x * 0.7 + uv.y) * uRes.y * 0.14));
    base *= 1.0 - hatch * (1.0 - paper) * 0.24;
    base = mix(base, vec3(0.06), (1.0 - smoothstep(0.02, 0.20, l)) * 0.82);
    float ol = smoothstep(0.025, 0.14, er) * uLine;
    col = mix(base, vec3(0.05), ol);

  } else {
    /* 6 花迹随风（v75）：受 petalwake「风草 / 雨丝 / 水圈」效果启发的原创实现。
       全部是屏幕空间后处理：不改几何、不改碰撞、不改角色材质。
       风草只对画面下半部的绿色像素做沿风向拖影与透光提亮；
       雨丝/水圈仅在雨天强度>0时出现；花瓣与柔光晴天也在。 */
    vec2 aw = normalize(uWgWind + vec2(0.0001, 0.0001));
    float asp = uRes.x / max(1.0, uRes.y);

    /* 柔光天色：抬中间调、轻压高光，保留青草与花色，不做灰阶化 */
    vec3 soft = mix(tsrc, wgtone3(blur), 0.18);
    vec3 pastel = clamp(soft * 0.94 + vec3(0.045, 0.062, 0.055)
                        + vec3(0.030, 0.014, 0.0) * smoothstep(0.55, 1.0, L), 0.0, 1.0);
    pastel = wgsaturate(pastel, 1.06 + 0.10 * clamp(uSat, 0.0, 2.0));
    col = mix(col, pastel, 0.86);

    /* 风草：沿风向取两段偏移样本，模拟叶尖被风带弯的拖影；
       叶脉似的细纹随相位缓动，只作用在绿色主导的下半屏 */
    vec3 g1 = wgtap(uv + aw * uTexel * vec2(5.0, 3.0)).rgb;
    vec3 g2 = wgtap(uv + aw * uTexel * vec2(11.0, 6.0)).rgb;
    float gmask = smoothstep(0.025, 0.16,
      max(src.g - max(src.r, src.b), g1.g - max(g1.r, g1.b)));
    float ground = 1.0 - smoothstep(0.12, 0.70, uv.y);
    vec3 grass = mix(g1, g2, 0.45) * vec3(0.92, 1.09, 0.96);
    grass += vec3(0.10, 0.16, 0.07) * gmask *
      (0.40 + 0.60 * wgnoise(uv * vec2(48.0, 24.0) + uWgTime * aw * 0.7));
    col = mix(col, grass, gmask * ground * 0.42);

    /* 阵风：低对比度流线，掠过草甸时亮度轻微起伏 */
    float flow = sin(uv.x * asp * 7.0 - uv.y * 2.4 + uWgTime * (1.1 + 0.4 * aw.x));
    float gust = smoothstep(0.86, 1.0, flow * 0.5 + 0.5) * ground * (0.25 + 0.35 * gmask);
    col += vec3(0.055, 0.075, 0.050) * gust;

    /* 斜雨：屏幕空间分层哈希雨丝，下落速度与倾角跟随风；雨天才有 */
    vec2 rp = vec2(uv.x * asp + uv.y * aw.x * 0.34, uv.y - uv.y * aw.y * 0.12);
    vec2 cell = floor(rp * vec2(34.0, 15.0));
    vec2 fp = fract(rp * vec2(34.0, 15.0)) - 0.5;
    float rh = wghash(cell);
    float rainY = fract(fp.y + uWgTime * (0.62 + 0.42 * rh) + rh * 5.0);
    float rainX = abs(fp.x - (rainY - 0.5) * aw.x * 0.22);
    float streak = step(0.79, rh) * (1.0 - smoothstep(0.018, 0.055, rainX))
                   * (1.0 - smoothstep(0.12, 0.42, abs(rainY - 0.5)));
    streak *= smoothstep(0.05, 0.35, uv.y) * uWgRain;
    col = mix(col, vec3(0.76, 0.86, 0.92), streak * 0.42);

    /* 落水圈：近地面随机位置扩散的细环，随雨量出现 */
    vec2 wp = vec2(uv.x * asp, uv.y) * vec2(9.0, 6.0);
    vec2 wid = floor(wp), wf = fract(wp) - 0.5;
    float wh = wghash(wid + 11.3);
    float age = fract(uWgTime * 0.42 + wh * 7.0);
    float rr = length(wf * vec2(1.0, 1.35));
    float ring = (1.0 - smoothstep(0.012, 0.045, abs(rr - age * 0.40)))
               * (1.0 - smoothstep(0.45, 1.0, age)) * step(0.72, wh)
               * (1.0 - smoothstep(0.05, 0.55, uv.y)) * uWgRain;
    col += vec3(0.10, 0.15, 0.17) * ring * 0.55;

    /* 花瓣：稀疏粉色小点，沿风向缓慢漂移，晴天也在 */
    vec2 pp = vec2(uv.x * asp, uv.y) * vec2(18.0, 11.0);
    pp.x -= uWgTime * aw.x * 0.55;
    pp.y += uWgTime * (0.18 + 0.10 * abs(aw.y)) + sin(pp.x * 0.7 + uWgTime * 0.8) * 0.30;
    vec2 pid = floor(pp), pf = fract(pp) - 0.5;
    float ph = wghash(pid + 31.7);
    float petal = step(0.945, ph) * (1.0 - smoothstep(0.10, 0.26, length(pf * vec2(1.0, 1.45))));
    col = mix(col, vec3(0.98, 0.74, 0.80),
              petal * 0.55 * (0.5 + 0.5 * sin(uWgTime * 2.0 + ph * 30.0)));

    /* 极轻颗粒，消除柔光色带 */
    col *= 0.985 + 0.015 * wghash(floor(gl_FragCoord.xy * 0.8));
  }
  /* v70：全画风保色。过去只在线稿按色度(chroma)豁免，白环色度为 0 仍被洗白；
     现在直接按「源色 ↔ 当前光环色」的距离豁免，七款画风下四色都原样上屏。
     两名角色各一个色，隐藏者传 -2 不会匹配。?ringcolor=0 可关。 */
  float ad = min(distance(src, uAuraA), distance(src, uAuraB));
  float keep = (1.0 - smoothstep(0.16, 0.44, ad)) * uAuraColor;
  col = mix(col, clamp(src, 0.0, 1.0), keep);
  return clamp(col, 0.0, 1.0);
}

void main(){
  vec4 c = wgtap(vUv);
  if (c.a < 0.004){ gl_FragColor = vec4(0.0); return; }

  vec2 t = uTexel * 1.25;
  float a = wglum(wgtap(vUv + t * vec2(-1.0, -1.0)).rgb);
  float b = wglum(wgtap(vUv + t * vec2( 0.0, -1.0)).rgb);
  float d = wglum(wgtap(vUv + t * vec2( 1.0, -1.0)).rgb);
  float e = wglum(wgtap(vUv + t * vec2(-1.0,  0.0)).rgb);
  float f = wglum(wgtap(vUv + t * vec2( 1.0,  0.0)).rgb);
  float h = wglum(wgtap(vUv + t * vec2(-1.0,  1.0)).rgb);
  float i = wglum(wgtap(vUv + t * vec2( 0.0,  1.0)).rgb);
  float j = wglum(wgtap(vUv + t * vec2( 1.0,  1.0)).rgb);
  float gx = -a - 2.0 * e - h + d + 2.0 * f + j;
  float gy = -a - 2.0 * b - d + h + 2.0 * i + j;
  float er = length(vec2(gx, gy));
  float edge = smoothstep(0.045, 0.26, er);
  float lo = min(min(a, b), min(d, e));
  vec3 blur = (wgtap(vUv + t * vec2(-1.6,  0.0)).rgb +
               wgtap(vUv + t * vec2( 1.6,  0.0)).rgb +
               wgtap(vUv + t * vec2( 0.0, -1.6)).rgb +
               wgtap(vUv + t * vec2( 0.0,  1.6)).rgb) * 0.25;

  vec3 A = wgStyle(uStyleA, c.rgb, blur, vUv, edge, er, lo);
  vec3 col = A;
  if (abs(uStyleA - uStyleB) >= 0.5){
    vec3 B = wgStyle(uStyleB, c.rgb, blur, vUv, edge, er, lo);
    float m = (uSplit >= 0.0) ? step(uSplit, vUv.x) : wgsat(uMix);
    col = mix(A, B, m);
    if (uSplit >= 0.0 && abs(vUv.x - uSplit) < 0.0018) col = vec3(0.72, 0.27, 0.20);
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
}
`;
