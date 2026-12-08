/* ==========================================================
   v47 画风切换着色器核心（GLSL ES 1.00）
   —— 一份 shader 同时服务「水墨异人·群侠传」全屏后处理与独立画风实验室。
   —— 六种画风：0 国风水墨 / 1 日式卡通 / 2 浮世绘版画 / 3 像素体素 /
                4 油画厚涂 / 5 黑白线稿
   —— A/B 风格交叉淡入（uStyleA/uStyleB/uMix），uSplit 可强制左右分屏对比。
   —— 只依赖 tDiffuse / uTexel / uRes，不改任何几何与角色本体。
   ========================================================== */
const WG_STYLE_NAMES = ['国风水墨', '日式卡通', '浮世绘版画', '像素体素', '油画厚涂', '黑白线稿'];
const WG_STYLE_KEYS  = ['ink', 'anime', 'ukiyoe', 'pixel', 'oil', 'line'];
const WG_STYLE_DESC  = [
  'Sobel 墨线 + 墨分五色 + 宣纸颗粒，保留宣纸暖底',
  '硬边赛璐璐分阶 + 高饱和色块 + 深色描边 + 高光与暗部网点',
  '高饱和四色套印 + 木纹颗粒 + 波纹排线，仿套色版画',
  '三原色高饱和套印 + 低分辨率重采样 + 五级量化，模拟体素像素',
  '高饱和六阶颜料色阶 + 形体侧光浮雕 + 亮部堆白，不铺屏幕纹理',
  '高对比线稿 + 排线阴影，只剩纸白与墨黑'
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

vec3 wgStyle(float sid, vec3 src, vec3 blur, vec2 uv, float edge, float er, float lo, vec2 grad){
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
    /* 4 油画厚涂 v87：彻底和卡通拉开 —— 无黑线描边，靠物体本身的色彩与明暗塑形。
       ① 高饱和色块（不是三阶平涂，而是更细腻的六阶颜料层）；
       ② 暗部偏钴蓝褐、亮部偏铬黄，冷暖补色是油画/印象派标志，卡通没有；
       ③ 画面自身轮廓梯度做侧光浮雕 + 颜料堆白，立体感来自形体而不是屏幕纹理。 */
    vec3 oil = mix(tsrc, wgtone3(blur), 0.16);
    float q = floor(clamp(L, 0.0, 1.0) * 6.0 + 0.5) / 6.0;
    float y = max(wglum(oil), 0.08);
    oil = mix(oil, clamp(oil * (q / y), 0.0, 1.0), 0.24);
    oil = wgsaturate(oil, 1.60 + 0.55 * clamp(uSat, 0.0, 2.0));

    /* 冷暖补色：只作用在明暗转折处（梯度明显的地方），平坦区域保留原色，避免整片染色 */
    float gm = length(grad);
    float turn = smoothstep(0.015, 0.14, gm);
    float shadeW = (1.0 - smoothstep(0.12, 0.72, L)) * turn * 0.58;
    float lightW = smoothstep(0.46, 0.94, L) * turn * 0.58;
    oil = mix(oil, oil * vec3(0.55, 0.72, 1.16) + vec3(0.012, 0.010, 0.032), shadeW);
    oil = mix(oil, oil * vec3(1.24, 1.10, 0.66) + vec3(0.035, 0.026, 0.008), lightW);

    /* 侧光浮雕：只取画面自身的梯度，不外加任何屏幕图案 */
    vec2 bump = grad * 0.55;
    vec3 N = normalize(vec3(-bump, 1.0));
    vec3 Ld = normalize(vec3(-0.42, 0.50, 0.76));
    float diff = max(dot(N, Ld), 0.0);
    vec3 Hv = normalize(Ld + vec3(0.0, 0.0, 1.0));
    float spec = pow(max(dot(N, Hv), 0.0), 16.0);
    float thick = smoothstep(0.42, 0.92, L) * smoothstep(0.04, 0.30, gm);
    oil *= 0.76 + 0.44 * diff;                          /* 笔脊受光 / 笔背光，强体积起伏 */
    oil += vec3(0.24, 0.20, 0.14) * spec * (0.25 + 0.75 * thick);  /* 颜料堆白高光 */
    oil += vec3(0.10, 0.080, 0.050) * thick;            /* 厚涂暖色亮脊 */

    /* 不勾黑线：轮廓只做极淡暖褐压边，保留油画"无描边"的体积感 */
    float rim = smoothstep(0.10, 0.42, er) * uLine;
    oil *= 1.0 - rim * 0.14;
    col = oil;

  } else {
    /* 5 黑白线稿：纸白底 + 墨线 + 轻排线；极暗部件才保留黑块 */
    float paper = clamp(L * 0.30 + 0.64, 0.0, 1.0);
    vec3 base = vec3(paper) * vec3(1.02, 1.00, 0.96);
    float hatch = step(0.62, fract((uv.x * 0.7 + uv.y) * uRes.y * 0.14));
    base *= 1.0 - hatch * (1.0 - paper) * 0.24;
    base = mix(base, vec3(0.06), (1.0 - smoothstep(0.02, 0.20, l)) * 0.82);
    float ol = smoothstep(0.025, 0.14, er) * uLine;
    col = mix(base, vec3(0.05), ol);
  }
  /* v70：全画风保色。过去只在线稿按色度(chroma)豁免，白环色度为 0 仍被洗白；
     现在直接按「源色 ↔ 当前光环色」的距离豁免，六款画风下四色都原样上屏。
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

  vec3 A = wgStyle(uStyleA, c.rgb, blur, vUv, edge, er, lo, vec2(gx, gy));
  vec3 col = A;
  if (abs(uStyleA - uStyleB) >= 0.5){
    vec3 B = wgStyle(uStyleB, c.rgb, blur, vUv, edge, er, lo, vec2(gx, gy));
    float m = (uSplit >= 0.0) ? step(uSplit, vUv.x) : wgsat(uMix);
    col = mix(A, B, m);
    if (uSplit >= 0.0 && abs(vUv.x - uSplit) < 0.0018) col = vec3(0.72, 0.27, 0.20);
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
}
`;
