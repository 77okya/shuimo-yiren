/* ===== v47 画风切换 shader 核心（与独立实验室共用） ===== */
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

/* ==========================================================
   17.5 江湖世界：Three.js 水墨 3D 场景（R25 · 细节精修版）
   —— 与 2D 共用同一台相机：CAM.eye / CAM.tgt / CAM.fov 直接喂给 PerspectiveCamera。
      两边投影公式一致（垂直 FOV：k = (1/tan(fov/2))·H/2 ÷ vz），
      因此 2D 的「对战圆圈」边界与 3D 场景中央的比武地严丝合缝 —— 圆圈尺寸一个像素都不动。
   —— 五个独立场景（每回合随机其一，互不同场）：竹林 / 比武场 / 客栈 / 街道 / 河中。
   —— R25：全程序化水墨贴图（纸纹 / 木纹 / 瓦 / 石 / 草 / 沙 / 水波 / 竹 / 叶 / 瓣 / 云 / 瀑 / 辉光），
      地面带贴图与大尺度顶点色斑；五场景细节重做：
        比武场：战鼓 / 兵器架 / 大纛 / 栅栏 / 尘埃 / 石灯辉光
        竹　林：落叶飘零 + 地面落叶层 + 石桌棋盘 + 萤火虫（夜）
        客　栈：灯笼串 / 炊烟 / 回廊 / 马厩 / 窗棂 / 酒缸柴堆
        街　道：石狮 / 水井 / 货车 / 路人剪影 / 茶摊蒸腾 / 树影落叶
        河　中：水纹涟漪 / 波光 / 芦苇 / 荷叶荷花 / 舟橹渔灯 / 鱼跃 / 远帆 / 垂柳
   ========================================================== */
/* v40：演出按墙钟时间推进，修低帧率下开局卡住。?cine=old 回退。 */
const WG_V40_CINE = (()=>{ try { return !/[?&]cine=old/.test(location.search); } catch(_){ return true; } })();
/* v46 水墨着色器：全屏后处理（Sobel 墨线 + 宣纸纹理 + 色阶 + 墨晕）。
   只作用于 3D 世界层，保留 alpha，2D UI/特效层完全不受影响。
   ?shader=0 回退到直接渲染；?shader=1 在软渲染上也强制开启（实拍/验证用）。 */
const WG_V46_SHADER = (()=>{
  try {
    if (/[?&]shader=0/.test(location.search)) return false;
    if (/[?&]shader=1/.test(location.search)) return true;
    return true; // 真机 GPU 默认开；软渲染在 init 里自动降级为直出
  } catch(_){ return true; }
})();
const WG_V46_FORCE = (()=>{ try { return /[?&]shader=1/.test(location.search); } catch(_){ return false; } })();
/* v49：四款着色器运行时开关（水墨后处理 / Fresnel 墨边 / 水面墨线 / 天气粒子）。
   全部即时生效，共用右侧画风面板；?fx=0 一次全关，?ink=0/?vfx=0 保留原回退语义。 */
const WG_V49_FX_NAMES = ['水墨后处理', 'Fresnel 墨边', '水面墨线', '天气粒子'];
const WG_V49_FX = (()=>{
  const on = [true, true, true, true];
  try {
    if (/[?&]fx=0/.test(location.search)) { on[0]=false; on[1]=false; on[2]=false; on[3]=false; }
    if (/[?&]ink=0/.test(location.search)) on[1] = false;
    if (/[?&]vfx=0/.test(location.search)) { on[2] = false; on[3] = false; }
  } catch(_){}
  return on;
})();
const WG_V49_WATER_U = { value: WG_V49_FX[2] ? 1 : 0 };
/* v69：线稿风格保留彩色技能光环；?ringcolor=0 回退到旧版灰阶光环。 */
const WG_V69_AURA_COLOR = (()=>{ try { return !/[?&]ringcolor=0/.test(location.search); } catch(_){ return true; } })();
/* v81：接地影默认常开（v56/v57 曾默认关闭，现按用户要求恢复为常开）。
   ?shadow=0 仍强制关闭；?shadow=1 兼容旧参数（不再需要）。
   面板「影」按钮、__WG_SHADOW、wgshadowchange 三处同步。 */
let WG_V53_SHADOW_ON = (()=>{ try { return !/[?&]shadow=0/.test(location.search); } catch(_){ return true; } })();
/* v88b：naiwa3d 式太阳 PCFSoft 投影（真实 shadow map）。
   默认开；?sunshadow=0 关、?sunshadow=1 强制开（软渲染下默认自动关，因为每帧要多画一遍深度）。
   与 v34 贴地方块影 / 角色脚底墨影互不干扰：shadow map 只作用于 Lambert/Standard 受光材质。 */
let WG_SUN_SHADOW = (()=>{ try { const v = new URLSearchParams(location.search).get('sunshadow');
  if (v === '0') return false; if (v === '1') return true; } catch(_){} return true; })();
const WG_SUN_SHADOW_FORCE = (()=>{ try { return new URLSearchParams(location.search).get('sunshadow') === '1'; } catch(_){} return false; })();
/* 投影要读得出来，太阳必须压过环境光：sun x1.35 / hemi x0.80。
   受光面合计只亮 6.5%，背光面暗约 25%（实测原光比下影子只暗 13%，几乎看不出）。
   ?sunratio=0 保持旧光比；投影关闭时两个系数都不生效。 */
let WG_SUN_SUN_K  = (()=>{ try { return /[?&]sunratio=0/.test(location.search) ? 1 : 1.35; } catch(_){} return 1.35; })();
let WG_SUN_HEMI_K = (()=>{ try { return /[?&]sunratio=0/.test(location.search) ? 1 : 0.80; } catch(_){} return 0.80; })();
/* WG_V54_SHADOW_BRIDGE */
let WG_V54_HANDSHAKE = false;
function wgV53ShadowApply(){
  try {
    const parts = [];
    if (typeof WG_AV !== 'undefined' && WG_AV)
      for (const k in WG_AV){ const av = WG_AV[k]; if (av && av.shadow) parts.push(av.shadow); }
    for (const sh of parts) sh.visible = !!WG_V53_SHADOW_ON && sh.parent && sh.parent.visible;
  } catch(e){}
  try {
    // 场景道具的接地影（v34 InstancedMesh，userData.noInk）一并开关
    if (typeof WORLD !== 'undefined' && WORLD && WORLD.scenes)
      for (const key in WORLD.scenes){
        const g = WORLD.scenes[key] && WORLD.scenes[key].g;
        if (!g) continue;
        g.traverse(o=>{ if (o.isInstancedMesh && o.userData && o.userData.noInk)
          o.visible = !!WG_V53_SHADOW_ON; });
      }
  } catch(e){}
  try {
    if (!window.__WG_SHADOW) window.__WG_SHADOW = {
      get on(){ return WG_V53_SHADOW_ON; },
      set: function(on){ wgSetShadow(on); },
      toggle: function(){ wgSetShadow(); },
      debug: function(){
        const out = { on: WG_V53_SHADOW_ON, style: (typeof WORLD!=='undefined'&&WORLD)?WORLD.curStyle:null, av:{} };
        try {
          if (typeof WG_AV !== 'undefined' && WG_AV)
            for (const k in WG_AV){
              const sh = WG_AV[k] && WG_AV[k].shadow;
              if (sh) out.av[k] = { color: '#'+sh.material.color.getHexString(),
                opacity: +sh.material.opacity.toFixed(3),
                sx: +sh.scale.x.toFixed(3), visible: !!sh.visible };
            }
        } catch(e){}
        return out;
      }
    };
    else window.__WG_SHADOW.on = WG_V53_SHADOW_ON;
  } catch(e){}
  try { window.dispatchEvent(new CustomEvent('wgshadowchange', { detail: { on: WG_V53_SHADOW_ON } })); } catch(e){}
  /* v54：初始化只发一次握手，不回传状态，避免旧值覆盖主壳已选的关影。 */
  if (!WG_V54_HANDSHAKE && window.parent && window.parent !== window){
    WG_V54_HANDSHAKE = true;
    try { window.parent.postMessage({ wgShadowReady: true }, '*'); } catch(e){}
  }
}
function wgSetShadow(on){
  WG_V53_SHADOW_ON = (on === undefined) ? !WG_V53_SHADOW_ON : !!on;
  wgV53ShadowApply();
  /* v54：显式切换（按钮/钩子/主壳消息）后才回写主壳。 */
  try { if (window.parent && window.parent !== window)
    window.parent.postMessage({ wgShadow: WG_V53_SHADOW_ON }, '*'); } catch(e){}
}
function wgV49ApplyFx(){
  try { if (WORLD.post) WORLD.post.mat.uniforms.uWgInk.value = WG_V49_FX[0] ? 1 : 0; } catch(e){}
  try { WG_V49_RIM_U.value = WG_V49_FX[1] ? 1 : 0; } catch(e){}
  try { WG_V49_WATER_U.value = WG_V49_FX[2] ? 1 : 0; } catch(e){}
  try {
    const parts = WORLD.parts || {};
    const rain = parts.rain && parts.rain.layers;
    if (rain) for (let i=0;i<rain.length;i++)
      rain[i].mesh.material.color.setHex(WG_V49_FX[3] ? (i===0?0x9fb8c4:0x54636e) : (i===0?0x6b7480:0x414b55));
    const snow = parts.snow && parts.snow.layers;
    if (snow) for (let i=0;i<snow.length;i++)
      snow[i].pts.material.color.setHex(WG_V49_FX[3] ? 0xffffff : 0xc4c8ca);
  } catch(e){}
  try {
    if (!window.__WG_FX) window.__WG_FX = {
      on: WG_V49_FX.slice(), names: WG_V49_FX_NAMES,
      set: function(i,on){ wgSetFx(i,on); },
      toggle: function(i){ wgSetFx(i); },
      snapshot: function(){ return WG_V49_FX.slice(); },
      debug: function(){
        var w = (typeof WORLD !== 'undefined') ? WORLD : null;
        var r0 = w && w.parts && w.parts.rain && w.parts.rain.layers[0];
        return {
          post:  w && w.post ? w.post.mat.uniforms.uWgInk.value : -1,
          rim:   WG_V49_RIM_U.value,
          water: WG_V49_WATER_U.value,
          rain:  r0 ? '#' + r0.mesh.material.color.getHexString() : ''
        };
      }
    };
    else window.__WG_FX.on = WG_V49_FX.slice();
  } catch(e){}
  try { window.dispatchEvent(new CustomEvent('wgfxchange', { detail: { on: WG_V49_FX.slice() } })); } catch(e){}
}
function wgSetFx(i, on){
  const k = Math.max(0, Math.min(3, (i|0)));
  WG_V49_FX[k] = (on === undefined) ? !WG_V49_FX[k] : !!on;
  wgV49ApplyFx();
}

/* v47 画风切换：P 键循环 / Shift+P 反向 / ?style=ink|anime|ukiyoe|pixel|oil|line|0..5。
   v81：删除第七款 petal「花迹随风」，第四款由水彩晕染改为油画厚涂；
   仍只替换全屏后处理方式，不改角色 P3 本体、不改战斗判定；?shader=0 仍可整体回退。 */
const WG_V47_STYLE = (()=>{
  /* v52：新增 style=-1「原」——关闭全屏画风 shader，直出原本 3D 场景。
     默认原画风；?style=0..5|name 可选六款 shader，?shader=1 强制回到水墨。 */
  try {
    if (/[?&]style=(off|orig|original|raw|-1)/i.test(location.search)) return -1;
    const m = /[?&]style=([a-z0-9]+)/i.exec(location.search);
    if (m) {
      const k = m[1].toLowerCase();
      if (/^[0-5]$/.test(k)) return parseInt(k, 10);
      /* v81：water 旧名保留为油画别名，petal 已删除（未知值回退原画风） */
      const i = WG_STYLE_KEYS.indexOf(k === 'water' ? 'oil' : k);
      return i >= 0 ? i : -1;
    }
    return /[?&]shader=1/.test(location.search) ? 0 : -1;
  } catch(_){ return -1; }
})();
let WG_V47_TOAST = null;
function wgStyleToast(name){
  try {
    if (!WG_V47_TOAST){
      WG_V47_TOAST = document.createElement('div');
      WG_V47_TOAST.style.cssText = 'position:fixed;right:22px;top:76px;z-index:9999;'+
        'pointer-events:none;padding:7px 14px;border:1px solid #a8382a;border-radius:2px;'+
        'background:rgba(238,230,213,.90);color:#a8382a;font:13px/1.2 "Songti SC",serif;'+
        'letter-spacing:.16em;box-shadow:0 3px 14px rgba(0,0,0,.18);'+
        'opacity:0;transition:opacity .25s;';
      document.body.appendChild(WG_V47_TOAST);
    }
    WG_V47_TOAST.textContent = '画 风 · ' + name;
    WG_V47_TOAST.style.opacity = '1';
    clearTimeout(WG_V47_TOAST._t);
    WG_V47_TOAST._t = setTimeout(function(){ WG_V47_TOAST.style.opacity = '0'; }, 1500);
  } catch(e){}
}
function wgSetStyle(idx, instant, dur){
  /* v52：-1 原画风 / 0..5 六款 shader；首尾相接循环。 */
  idx = Math.round(idx);
  if (idx < -1) idx = 5;
  else if (idx > 5) idx = -1;
  const pst = WORLD.post;
  if (pst) pst.enabled = idx >= 0;
  if (pst){
    const u = pst.mat.uniforms;
    if (instant || Math.abs(u.uMix.value) > 0.001){
      u.uStyleA.value = idx; u.uStyleB.value = idx; u.uMix.value = 0; pst.transT = 1;
    } else {
      const cur = Math.round(u.uStyleA.value);
      if (cur === idx && WORLD.curStyle === idx) return;
      u.uStyleA.value = cur; u.uStyleB.value = idx; u.uMix.value = 0;
      pst.transStart = performance.now();
      pst.transDur = (typeof dur === 'number' && dur > 0) ? dur : 520; pst.transT = 0;
    }
  }
  WORLD.curStyle = idx;
  try { if (window.__WG_POST) window.__WG_POST.style = idx; } catch(e){}
  wgStyleToast(idx < 0 ? '原始画风' : WG_STYLE_NAMES[idx]);
  /* v48：通知常驻面板同步高亮（P 键 / ?style= / 探针调用都走这里） */
  try { window.dispatchEvent(new CustomEvent('wgstylechange', { detail: { idx: idx } })); } catch(e){}
}

const wgCineNow = ()=>performance.now();
/* v30 · 场景小件精修：只叠加低模块，绝不改原主体尺寸/位置/碰撞。
   ?scdetail=0 精确回退。所有附加件用 wgMat，自动吃 wgInkGrade 墨阶。 */
let WG_V30_SCN = true;
try { if (/[?&]scdetail=0/.test(location.search)) WG_V30_SCN = false; } catch(e){}
/* v34 · 画质系统升级：地面去扇形分割+纹理密度、全场景道具接地影、宽缓水墨远山、
   柔和天光层次。只加视觉层，不改任何场景主体尺寸/位置/碰撞、不改角色与判定。
   ?v34=0 精确回退到 v33 观感。 */
let WG_V34_LOOK = true;
try { if (/[?&]v34=0/.test(location.search)) WG_V34_LOOK = false; } catch(e){}
function wgV30Add(P, arr){
  if (!WG_V30_SCN || !P) return;
  for (const m of arr) if (m) P.add(m);
}
function wgV30X(m, x, y, z, rx, ry, rz){
  if (m){ m.position.set(x, y, z); if (rx != null) m.rotation.set(rx, ry || 0, rz || 0); }
  return m;
}
function wgV30Dot(r, col){ return new THREE.Mesh(new THREE.SphereGeometry(r, 6, 4), wgMat(col)); }
function wgV30Rod(r, h, col){ return new THREE.Mesh(new THREE.CylinderGeometry(r, r*0.86, h, 6), wgMat(col)); }
function wgV30Arc(r, a0, arc, col){
  const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.012, 4, 10, arc), wgMat(col));
  m.rotation.set(Math.PI/2, 0, a0); return m;
}
function wgV30Plate(w, h, d, col){
  const mm = (col && col.isMaterial) ? col : wgMat(col);
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mm);
}

/* v33 · 批量实例化小件：同类几何合成一次绘制，控制 draw call。
   items 每项 [x,y,z, rx,ry,rz, sx,sy,sz]（旋转/缩放可省略）。 */
let _v33Box = null;
function wgV33Box(){ if (!_v33Box) _v33Box = new THREE.BoxGeometry(1,1,1); return _v33Box; }
function wgV33Inst(g, col, items, geo){
  if (!WG_V30_SCN || !g || !items || !items.length) return null;
  const im = new THREE.InstancedMesh(geo || wgV33Box(), wgMat(col), items.length);
  const d = new THREE.Object3D();
  for (let i=0;i<items.length;i++){
    const t = items[i];
    d.position.set(t[0],t[1],t[2]);
    d.rotation.set(t[3]||0,t[4]||0,t[5]||0);
    d.scale.set(t[6]==null?1:t[6], t[7]==null?1:t[7], t[8]==null?1:t[8]);
    d.updateMatrix(); im.setMatrixAt(i,d.matrix);
  }
  im.instanceMatrix.needsUpdate = true;
  g.add(im); return im;
}
/* 环形碎石/踩踏土斑：破除场心大片单色地面，非等距、随机偏转 */
function wgV33Cobble(g, r0, r1, n, seed, colA, colB){
  if (!WG_V30_SCN) return;
  const rnd = wgRng(seed), A=[], B=[];
  for (let i=0;i<n;i++){
    const a = rnd()*6.283, r = r0 + Math.sqrt(rnd())*(r1-r0);
    const w = 0.24+rnd()*0.46, h = 0.05+rnd()*0.10, dp = 0.20+rnd()*0.40;
    const t = [Math.cos(a)*r, h*0.32, Math.sin(a)*r, (rnd()-0.5)*0.12, rnd()*6.283, (rnd()-0.5)*0.12, w,h,dp];
    (rnd()<0.5 ? A : B).push(t);
  }
  wgV33Inst(g, colA, A); wgV33Inst(g, colB||colA, B);
}

/* v32 · 木构房屋骨架：把整块木纹方盒切成"柱 + 梁 + 腰线 + 檐"的结构面。
   只在外立面叠加细木条，不改原盒体尺寸/位置/碰撞；朝场心一面（faceDir）加密。
   w=左右宽, h=高, d=前后深, faceDir: +1/-1 表示哪一侧是正立面（沿 x）。 */
function wgV32HouseFrame(g, cx, cz, w, h, d, faceDir, frameCol, beamCol){
  if (!WG_V30_SCN) return;
  const FC = frameCol==null ? 0x6f6250 : frameCol;
  const BC = beamCol==null ? 0x5d5140 : beamCol;
  const add = (ww,hh,dd,x,y,z)=> g.add(wgV30X(wgV30Plate(ww,hh,dd,FC), cx+x, y, cz+z));
  // 四角立柱（贴合盒体棱边，外露半根）
  for (const sx of [-1,1]) for (const sz of [-1,1])
    add(0.22, h-0.1, 0.22, sx*(w/2-0.05), h/2, sz*(d/2-0.05));
  // 顶梁 / 地栿 / 腰线（沿正立面与两侧）
  for (const sz of [-1,1]){
    g.add(wgV30X(wgV30Plate(w+0.1, 0.20, 0.16, BC), cx, h-0.16, cz+sz*(d/2)));
    g.add(wgV30X(wgV30Plate(w+0.1, 0.14, 0.14, FC), cx, h*0.46, cz+sz*(d/2)));
  }
  // 正立面竖向分格（不等距，避免读成条纹）
  const bay = [0.0, 0.28, 0.62, 1.0];
  for (const t of bay.slice(1,-1))
    add(0.16, h-0.35, 0.16, -w/2 + t*w, h/2, faceDir*(d/2+0.02));
  // 侧面斜撑（每层两根，不对称）
  for (const sz of [-1,1]){
    const br = wgV30Plate(0.13, 1.05, 0.13, BC);
    br.position.set(cx + faceDir*(w/2-0.05), h*0.72, cz + sz*(d/2-0.6));
    br.rotation.x = sz*0.5; g.add(br);
  }
}

const WORLD = {
  on: true, ready: false, rdr: null, scene: null, cam: null, T: 0,
  post: null,   // v46 后处理：{ rt, scene, cam, quad, mat }
  mood: 'day', weather: 'clear',
  scenes: {}, cur: null, sceneName: 'arena',
  parts: {}, veil: { c: '#efe7d6', a: 1.0 }, err: null,
  // 全局风场：驱动雨丝倾斜 / 雪漂移 / 雾流动 / 落花，带阵风起伏，避免"匀速垂直下落"的假感
  wind: { x: 0.62, z: 0.20, base: 0.62, gust: 0 }
};

/* 时辰预设（光照）—— 只改 3D 的灯与雾，2D 用 veil 做统一纸色调
   R25b：光强整体下调（Lambert 累加原会过曝惨白），雾色加深、密度上调拉纵深，
   veil 减薄让 3D 细节透出来。 */
const MOODS = {
  day:   { sky:0xf3eee0, gnd:0x9a8f74, hemi:0.60, sun:0xfff2d8, sunI:0.56,
           sunP:[-28,32,18], fog:0xe4dac2, fogD:0.0148, veil:'#d8ceb4', veilA:0.032, dome:0xffffff },
  dusk:  { sky:0xf3dcb8, gnd:0x8a6f45, hemi:0.52, sun:0xffc184, sunI:0.56,
           sunP:[36,13,-6], fog:0xdfc498, fogD:0.0180, veil:'#d8bd90', veilA:0.044, dome:0xffc890 },
  night: { sky:0x8ea3b8, gnd:0x3c4450, hemi:0.36, sun:0xc2d4ea, sunI:0.34,
           sunP:[-16,30,-20], fog:0x6f8093, fogD:0.0240, veil:'#5f6d7d', veilA:0.062, dome:0x5c6e88 }
};

function wgRng(seed){ let s = seed>>>0; return function(){ s = (s*1664525 + 1013904223)>>>0; return s/4294967296; }; }
/* v88 · wgMat 走 naiwa3d 程序化材质（WG_PBR）。
   —— 颜色明确时给强特征材质（竹/叶/朱漆/窗纸/黛瓦/老木/石材），
      其余暖灰走中性材质，靠法线 + 粗糙度 + 宏观斑出质感。
   —— 带 map / vertexColors / transparent / emissive 的调用一律留在 Lambert
      （牌匾、旗幡、地面贴图、灯火等已有专门贴图与 v76/v78 注入层）。
   —— 每个调用点各建一份材质（fresh），避免 wgInkGrade 对共享材质重复压墨。
   —— ?pbr=0 / ?pbrmat=0 完整回退到 MeshLambertMaterial 平涂。 */
function wgMatPbrName(c, o){
  if (typeof WG_PBR === 'undefined' || !WG_PBR || !WG_PBR.on || !WG_PBR.routeOn) return null;
  if (!WORLD || !WORLD.rdr) return null;
  if (o && (o.map || o.vertexColors || o.transparent || o.alphaTest ||
            o.emissive || o.blending !== undefined || o.depthWrite === false ||
            o.wireframe || o.shaderKind)) return null;
  if (typeof c !== 'number' && !(c && c.isColor)) return null;
  return WG_PBR.route(c, o || {});
}
function wgMat(c, o){
  const nm = wgMatPbrName(c, o);
  if (nm){
    try {
      const m = WG_PBR.get(nm, {
        color: c, fresh: true, triplanar: true,
        tint: WG_PBR.tint,
        flat: !!(o && o.flatShading),
        doubleSide: !!(o && o.side === THREE.DoubleSide)
      });
      if (m){
        m.userData.wgPbrRoute = nm;
        if (o && o.side !== undefined) m.side = o.side;
        return m;
      }
    } catch(e){ /* 落到 Lambert */ }
  }
  return new THREE.MeshLambertMaterial(Object.assign({ color:c }, o||{}));
}
function wgFaceOrigin(o, x, z){ o.rotation.y = Math.atan2(-x, -z); }
function wgAniso(t){
  try { t.anisotropy = Math.min(4, (WORLD.rdr && WORLD.rdr.capabilities.getMaxAnisotropy()) || 1); } catch(_){ }
  return t;
}

/* ==========================================================
   程序化贴图库（无外部资源，离线可用）
   ========================================================== */
function wgCV(w, h){ const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function wgDone(c, rep){
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  // 颜色贴图按 sRGB 解码：画布上是 sRGB 色值，不进线性空间会被整体提亮洗白
  if (THREE.sRGBEncoding) t.encoding = THREE.sRGBEncoding;
  if (rep){ t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); }
  return wgAniso(t);
}
/* 宣纸底：洇染斑块 + 纸纤维 */
function wgPaper(g, w, h, base, rnd, o){
  o = o || {};
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let i = 0; i < (o.blot || 6); i++){
    const x = rnd()*w, y = rnd()*h, r = (0.10 + rnd()*0.26)*w;
    const rg = g.createRadialGradient(x, y, 1, x, y, r);
    rg.addColorStop(0, o.blotC || 'rgba(120,112,90,0.12)');
    rg.addColorStop(1, 'rgba(120,112,90,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 6.29); g.fill();
  }
  g.globalAlpha = 0.06; g.strokeStyle = o.fiberC || '#8d8570'; g.lineWidth = 1;
  for (let i = 0; i < 150; i++){
    const x = rnd()*w, y = rnd()*h, a = rnd()*6.28, l = 4 + rnd()*16;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a)*l, y + Math.sin(a)*l); g.stroke();
  }
  g.globalAlpha = 1;
}
/* 地面贴图：按地貌（土/草/砖/石/沙/河床）各画一套 */
function wgGroundTex(kind){
  const S = 256, c = wgCV(S, S), g = c.getContext('2d');
  const rnd = wgRng(kind.length*977 + kind.charCodeAt(0)*31 + 5);
  const PAL = {
    earth:  ['#cfc4a4', '#b5a482'],
    grass:  ['#c8c8a0', '#a8b473'],
    brick:  ['#b5aa8e', '#9d9378'],
    stone:  ['#bcb294', '#a4987c'],
    sand:   ['#cabe9c', '#b5aa88'],
    waterbed: ['#a3b3ad', '#8fa09a']
  };
  const p = PAL[kind] || PAL.earth;
  wgPaper(g, S, S, p[0], rnd, { blot: 6, blotC: 'rgba(110,100,78,0.12)' });
  if (kind === 'grass'){
    for (let i = 0; i < 420; i++){                    // 草叶笔触
      const x = rnd()*S, y = rnd()*S, a = -Math.PI/2 + (rnd()-0.5)*1.2, l = 5 + rnd()*9;
      g.strokeStyle = rnd() < 0.5 ? 'rgba(122,138,86,.55)' : 'rgba(96,112,70,.45)';
      g.lineWidth = 1.4;
      g.beginPath(); g.moveTo(x, y);
      g.quadraticCurveTo(x + Math.cos(a)*l*0.5, y + Math.sin(a)*l*0.7, x + Math.cos(a)*l, y + Math.sin(a)*l);
      g.stroke();
    }
    for (let i = 0; i < 26; i++){                     // 野花
      g.fillStyle = ['rgba(240,236,220,.9)', 'rgba(228,196,92,.85)', 'rgba(214,150,140,.8)'][(rnd()*3)|0];
      g.beginPath(); g.arc(rnd()*S, rnd()*S, 1.6 + rnd()*1.2, 0, 6.29); g.fill();
    }
  } else if (kind === 'earth' || kind === 'sand'){
    for (let i = 0; i < 260; i++){                    // 砂砾
      const x = rnd()*S, y = rnd()*S, r = 0.8 + rnd()*2.2;
      g.fillStyle = 'rgba(90,82,64,.34)';
      g.beginPath(); g.arc(x, y, r, 0, 6.29); g.fill();
      if (rnd() < 0.4){
        g.fillStyle = 'rgba(255,252,240,.5)';
        g.beginPath(); g.arc(x - r*0.3, y - r*0.3, r*0.4, 0, 6.29); g.fill();
      }
    }
    if (kind === 'sand') for (let i = 0; i < 10; i++){ // 水痕弧线
      const y = rnd()*S;
      g.strokeStyle = 'rgba(120,112,88,.22)'; g.lineWidth = 1.6;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= S; x += 32) g.lineTo(x, y + Math.sin(x*0.05 + i)*4);
      g.stroke();
    }
  } else if (kind === 'brick'){
    for (let r = 0; r < 8; r++){
      const off = (r % 2) * 24;
      for (let i = -1; i < 6; i++){
        const x = off + i*52 + 2, y = r*32 + 2, w = 48, h = 28;
        g.fillStyle = 'rgba(255,250,232,' + (0.05 + rnd()*0.07) + ')'; g.fillRect(x, y, w, h);
        g.fillStyle = 'rgba(80,72,58,' + (0.05 + rnd()*0.08) + ')'; g.fillRect(x, y + h - 3, w, 3);
      }
    }
  } else if (kind === 'stone'){
    for (let r = 0; r < 4; r++) for (let i = 0; i < 4; i++){
      const x = i*64 + (r % 2 ? 32 : 0) + 3, y = r*64 + 3, w = 58, h = 58;
      g.fillStyle = 'rgba(255,252,238,' + (0.04 + rnd()*0.08) + ')'; g.fillRect(x, y, w, h);
      g.strokeStyle = 'rgba(96,88,72,.30)'; g.lineWidth = 2; g.strokeRect(x, y, w, h);
      if (rnd() < 0.5){                                // 石面裂纹
        g.lineWidth = 1; g.beginPath(); g.moveTo(x + 6, y + 10);
        g.quadraticCurveTo(x + w*0.5, y + h*0.4 + (rnd()-0.5)*20, x + w - 8, y + h - 12);
        g.stroke();
      }
    }
  } else if (kind === 'waterbed'){
    for (let i = 0; i < 22; i++){
      const y = rnd()*S;
      g.strokeStyle = 'rgba(84,104,102,.20)'; g.lineWidth = 1.4;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= S; x += 24) g.lineTo(x, y + Math.sin(x*0.06 + i)*5);
      g.stroke();
    }
  }
  /* v34：原 repeat=5 让 256px 贴图铺满 220 单位，近景糊成大色块；提到 20 后
     每 11 单位一个循环，砂砾/纹理在实机镜头下真正可见；回退保持 5。 */
  const wgT = wgDone(c, WG_V34_LOOK ? 20 : 5); wgT.userData.wgKind = "ground"; return wgT;
}
/* 木纹 */
function wgWoodTex(base, darkRgba){
  const S = 128, c = wgCV(S, S), g = c.getContext('2d'), rnd = wgRng(881);
  g.fillStyle = base; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 52; i++){
    const x = rnd()*S;
    g.strokeStyle = darkRgba; g.lineWidth = 1 + rnd()*2.4;
    g.beginPath(); g.moveTo(x, 0);
    for (let y = 0; y <= S; y += 16) g.lineTo(x + Math.sin(y*0.09 + i)*3, y);
    g.stroke();
  }
  for (let i = 0; i < 3; i++){                         // 木节
    const x = rnd()*S, y = rnd()*S;
    for (let k = 3; k <= 9; k += 2){
      g.strokeStyle = darkRgba; g.lineWidth = 1.1;
      g.beginPath(); g.ellipse(x, y, k, k*0.55, rnd()*3, 0, 6.29); g.stroke();
    }
  }
  const wgT = wgDone(c, 1); wgT.userData.wgKind = "wood"; return wgT;
}
/* 瓦顶 */
function wgTileTex(base){
  const W = 128, H = 128, c = wgCV(W, H), g = c.getContext('2d'), rnd = wgRng(227);
  g.fillStyle = base || '#585e5f'; g.fillRect(0, 0, W, H);
  for (let row = 0; row < 4; row++){
    const y = row*32;
    for (let i = 0; i < 8; i++){
      const x = i*16 + (row % 2 ? 8 : 0);
      const rg = g.createLinearGradient(x, y, x + 16, y);
      rg.addColorStop(0, 'rgba(20,26,28,.55)');
      rg.addColorStop(0.45, 'rgba(255,255,255,.14)');
      rg.addColorStop(1, 'rgba(20,26,28,.5)');
      g.fillStyle = rg;
      g.beginPath(); g.arc(x + 8, y + 30, 8.4, Math.PI, 0); g.closePath(); g.fill();
    }
    g.fillStyle = 'rgba(15,20,22,.42)'; g.fillRect(0, y + 28, W, 4);
  }
  const wgT = wgDone(c, 2); wgT.userData.wgKind = "tile"; return wgT;
}
/* 竹身：竹节 + 纤维 + 高光 */
function wgBambooTex(){
  const c = wgCV(32, 256), g = c.getContext('2d');
  const lg = g.createLinearGradient(0, 0, 32, 0);
  lg.addColorStop(0, '#6a7a58'); lg.addColorStop(0.32, '#aab896');
  lg.addColorStop(0.58, '#c3cfa9'); lg.addColorStop(1, '#66764f');
  g.fillStyle = lg; g.fillRect(0, 0, 32, 256);
  g.strokeStyle = 'rgba(43,54,36,.55)'; g.lineWidth = 2;
  for (let y = 22; y < 256; y += 46){ g.beginPath(); g.moveTo(0, y); g.lineTo(32, y); g.stroke(); }
  g.strokeStyle = 'rgba(43,54,36,.16)'; g.lineWidth = 1;
  for (let x = 4; x < 32; x += 7){ g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 256); g.stroke(); }
  g.fillStyle = 'rgba(255,255,240,.10)'; g.fillRect(10, 0, 5, 256);
  const wgT = wgDone(c, 1); wgT.userData.wgKind = "plant"; return wgT;
}
/* 竹叶：成簇 / 单片（落叶用） */
function wgLeafTex(cluster){
  const W = 128, H = 80, c = wgCV(W, H), g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const drawLeaf = (x0, y0, ang, len, wdt, col) => {
    g.save(); g.translate(x0, y0); g.rotate(ang);
    g.fillStyle = col;
    g.beginPath(); g.moveTo(0, 0);
    g.quadraticCurveTo(len*0.45, -wdt*1.1, len, 0);
    g.quadraticCurveTo(len*0.45, wdt*1.1, 0, 0);
    g.fill();
    g.strokeStyle = 'rgba(30,44,26,.5)'; g.lineWidth = 0.8;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(len*0.92, 0); g.stroke();
    g.restore();
  };
  if (cluster){
    for (let i = 0; i < 10; i++){
      drawLeaf(10 + i*12, 12 + (i%3)*7, -0.5 + (i%5)*0.22, 20 + (i%4)*5,
               3.4 - (i%3)*0.6, i%2 ? 'rgba(74,92,58,.92)' : 'rgba(96,116,74,.9)');
    }
  } else {
    drawLeaf(30, 40, -0.6, 64, 9, 'rgba(102,124,78,.95)');
  }
  const wgT = wgDone(c, 1); wgT.userData.wgKind = "plant"; return wgT;
}
/* 布幡：织纹 + 墨字 */
function wgClothTex(color, txt, o){
  o = o || {};
  const W = 120, H = o.h || 300, c = wgCV(W, H), g = c.getContext('2d'), rnd = wgRng(txt.length*131 + 7);
  g.fillStyle = color; g.fillRect(0, 0, W, H);
  g.globalAlpha = 0.10;
  for (let y = 0; y < H; y += 4){ g.fillStyle = (y/4)%2 ? '#000' : '#fff'; g.fillRect(0, y, W, 1); }
  for (let x = 0; x < W; x += 4){ g.fillStyle = (x/4)%2 ? 'rgba(0,0,0,.5)' : 'rgba(255,255,255,.4)'; g.fillRect(x, 0, 1, H); }
  g.globalAlpha = 1;
  if (txt){
    g.fillStyle = o.ink || 'rgba(38,34,26,.92)';
    g.font = 'bold ' + (o.fs || 84) + 'px "Songti SC","SimSun",serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(txt, W/2, H/2);
  }
  if (o.border){ g.strokeStyle = 'rgba(38,34,26,.5)'; g.lineWidth = 3; g.strokeRect(5, 5, W-10, H-10); }
  const wgT = wgDone(c, 1); wgT.userData.wgKind = "cloth"; return wgT;
}
/* 匾额 / 对联：宣纸 + 墨字 */
function wgTex(lines, o){
  o = o || {};
  const w = o.w || 128, h = o.h || 256;
  const c = wgCV(w, h), g = c.getContext('2d'), rnd = wgRng(11);
  wgPaper(g, w, h, o.bg || '#e7dec8', rnd, { blot: 5, blotC: 'rgba(120,108,80,0.14)' });
  g.fillStyle = o.ink || '#2b2820';
  g.font = 'bold ' + (o.fs || 54) + 'px "Songti SC","SimSun",serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 0; i < lines.length; i++) g.fillText(lines[i], w/2, h*(i+1)/(lines.length+1));
  if (o.border){ g.strokeStyle = 'rgba(43,40,32,.55)'; g.lineWidth = 3; g.strokeRect(6, 6, w-12, h-12); }
  const wgT = wgDone(c, 1); wgT.userData.wgKind = "paper"; return wgT;
}
/* 水面：横纹波（贴图滚动即水纹） */
function wgWaterTex(){
  const S = 256, c = wgCV(S, S), g = c.getContext('2d'), rnd = wgRng(606);
  g.fillStyle = '#7e9a94'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 30; i++){
    const y = rnd()*S;
    g.strokeStyle = 'rgba(255,255,255,' + (0.05 + rnd()*0.12) + ')';
    g.lineWidth = 1.5 + rnd()*2.5;
    g.beginPath(); g.moveTo(0, y);
    for (let x = 0; x <= S; x += 20) g.lineTo(x, y + Math.sin(x*0.09 + i)*3.2);
    g.stroke();
  }
  for (let i = 0; i < 30; i++){
    const y = rnd()*S;
    g.strokeStyle = 'rgba(34,60,64,' + (0.10 + rnd()*0.14) + ')';
    g.beginPath(); g.moveTo(0, y);
    for (let x = 0; x <= S; x += 20) g.lineTo(x, y + Math.cos(x*0.07 + i)*3.6);
    g.stroke();
  }
  const wgT = wgDone(c, 1); wgT.userData.wgKind = "water"; return wgT;
}
/* 涟漪环 / 辉光 / 花瓣 / 云 / 瀑布 / 荷叶 / 苇 / 棋盘 / 雾 */
function wgRingTex(){
  const S = 128, c = wgCV(S, S), g = c.getContext('2d');
  const rg = g.createRadialGradient(S/2, S/2, S*0.30, S/2, S/2, S*0.5);
  rg.addColorStop(0, 'rgba(255,255,255,0)');
  rg.addColorStop(0.55, 'rgba(255,255,255,.85)');
  rg.addColorStop(0.8, 'rgba(255,255,255,.35)');
  rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg; g.fillRect(0, 0, S, S);
  return wgDone(c, 1);
}
function wgGlowTex(r, gg, b){
  const S = 128, c = wgCV(S, S), g = c.getContext('2d');
  const rg = g.createRadialGradient(S/2, S/2, 2, S/2, S/2, S/2);
  rg.addColorStop(0, 'rgba(' + r + ',' + gg + ',' + b + ',0.9)');
  rg.addColorStop(0.35, 'rgba(' + r + ',' + gg + ',' + b + ',0.42)');
  rg.addColorStop(1, 'rgba(' + r + ',' + gg + ',' + b + ',0)');
  g.fillStyle = rg; g.fillRect(0, 0, S, S);
  return wgDone(c, 1);
}
function wgDotTex(r, g2, b){
  const c = wgCV(64, 64), g = c.getContext('2d');
  const rg = g.createRadialGradient(32, 32, 1, 32, 32, 31);
  rg.addColorStop(0, 'rgba(' + r + ',' + g2 + ',' + b + ',0.95)');
  rg.addColorStop(0.45, 'rgba(' + r + ',' + g2 + ',' + b + ',0.45)');
  rg.addColorStop(1, 'rgba(' + r + ',' + g2 + ',' + b + ',0)');
  g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
  return wgDone(c, 1);
}
function wgPetalTex(){
  const W = 64, H = 64, c = wgCV(W, H), g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  for (let i = 0; i < 5; i++){
    g.save(); g.translate(32, 32); g.rotate(i/5*6.28);
    g.fillStyle = i%2 ? 'rgba(238,196,200,.95)' : 'rgba(246,222,224,.95)';
    g.beginPath(); g.ellipse(0, -13, 6, 12, 0, 0, 6.29); g.fill();
    g.restore();
  }
  g.fillStyle = 'rgba(232,190,120,.95)';
  g.beginPath(); g.arc(32, 32, 4.5, 0, 6.29); g.fill();
  return wgDone(c, 1);
}
function wgSnowTex(){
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
}
function wgMistTex(){
  const c = wgCV(256, 64), g = c.getContext('2d');
  const rg = g.createRadialGradient(128, 32, 2, 128, 32, 126);
  rg.addColorStop(0, 'rgba(252,249,240,0.75)');
  rg.addColorStop(0.45, 'rgba(250,246,236,0.34)');
  rg.addColorStop(1, 'rgba(250,246,236,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 256, 64);
  return wgDone(c, 1);
}
function wgCloudTex(){
  const W = 256, H = 128, c = wgCV(W, H), g = c.getContext('2d'), rnd = wgRng(5150);
  g.clearRect(0, 0, W, H);
  for (let i = 0; i < 16; i++){
    const x = 40 + rnd()*(W-80), y = H*0.55 + (rnd()-0.5)*H*0.3, r = 22 + rnd()*34;
    const rg = g.createRadialGradient(x, y, 2, x, y, r);
    rg.addColorStop(0, 'rgba(252,250,244,.8)');
    rg.addColorStop(1, 'rgba(252,250,244,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 6.29); g.fill();
  }
  return wgDone(c, 1);
}
function wgFallTex(){
  const W = 64, H = 256, c = wgCV(W, H), g = c.getContext('2d'), rnd = wgRng(77);
  const lg = g.createLinearGradient(0, 0, 0, H);
  lg.addColorStop(0, 'rgba(244,248,250,.85)');
  lg.addColorStop(0.7, 'rgba(226,236,240,.55)');
  lg.addColorStop(1, 'rgba(226,236,240,0)');
  g.fillStyle = lg; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 12; i++){
    const x = rnd()*W;
    g.strokeStyle = 'rgba(255,255,255,' + (0.15 + rnd()*0.3) + ')';
    g.lineWidth = 1 + rnd()*2;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (rnd()-0.5)*8, H); g.stroke();
  }
  return wgDone(c, 1);
}
function wgLotusTex(){
  const S = 128, c = wgCV(S, S), g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  const rg = g.createRadialGradient(S*0.42, S*0.4, 4, S/2, S/2, S*0.48);
  rg.addColorStop(0, 'rgba(146,170,104,.98)');
  rg.addColorStop(0.75, 'rgba(120,148,88,.96)');
  rg.addColorStop(1, 'rgba(104,132,76,.9)');
  g.fillStyle = rg;
  g.beginPath(); g.arc(S/2, S/2, S*0.46, 0, 6.29); g.fill();
  g.globalCompositeOperation = 'destination-out';
  g.beginPath(); g.moveTo(S/2, S/2); g.arc(S/2, S/2, S*0.46, -0.16, 0.16); g.closePath(); g.fill();
  g.globalCompositeOperation = 'source-over';
  g.strokeStyle = 'rgba(70,96,58,.5)'; g.lineWidth = 1.2;
  for (let i = 0; i < 12; i++){
    const a = i/12*6.28 + 0.2;
    g.beginPath(); g.moveTo(S/2, S/2);
    g.lineTo(S/2 + Math.cos(a)*S*0.44, S/2 + Math.sin(a)*S*0.44); g.stroke();
  }
  return wgDone(c, 1);
}
function wgReedTex(){
  const W = 64, H = 128, c = wgCV(W, H), g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  for (let i = 0; i < 6; i++){
    const x = 8 + i*9 + (i%2)*3;
    g.strokeStyle = i%2 ? 'rgba(120,138,84,.9)' : 'rgba(140,156,98,.85)';
    g.lineWidth = 3.2 - (i%3)*0.6; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x, H);
    g.quadraticCurveTo(x + (i%2 ? 8 : -8), H*0.55, x + (i%2 ? 14 : -12), H*0.12);
    g.stroke();
  }
  const wgT = wgDone(c, 1); wgT.userData.wgKind = "plant"; return wgT;
}
function wgGridTex(){
  const S = 128, c = wgCV(S, S), g = c.getContext('2d'), rnd = wgRng(31);
  wgPaper(g, S, S, '#d8c49a', rnd, { blot: 4 });
  g.strokeStyle = 'rgba(60,48,32,.8)'; g.lineWidth = 1.6;
  for (let i = 0; i <= 9; i++){
    const p = 12 + i*(S-24)/9;
    g.beginPath(); g.moveTo(p, 12); g.lineTo(p, S-12); g.stroke();
    g.beginPath(); g.moveTo(12, p); g.lineTo(S-12, p); g.stroke();
  }
  g.fillStyle = 'rgba(60,48,32,.9)';
  for (const sx of [3, 6]) for (const sy of [3, 6]){
    g.beginPath(); g.arc(12 + sx*(S-24)/9, 12 + sy*(S-24)/9, 2.4, 0, 6.29); g.fill();
  }
  const wgT = wgDone(c, 1); wgT.userData.wgKind = "paper"; return wgT;
}

/* ==========================================================
   公共小件
   ========================================================== */
/* 灯笼（带辉光面片） */
function wgLantern(x, z, s, opt){
  s = s || 1; opt = opt || {};
  const P = new THREE.Group();
  const capT = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.15, 0.1, 8), wgMat(0x6d6450)); capT.position.y = 0.46*s;
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.36*s, 0.36*s, 0.58*s, 12),
                new THREE.MeshLambertMaterial({ color: 0xa63a2c, emissive: 0x7a2418, emissiveIntensity: 0.8 }));
  const capB = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 0.1, 8), wgMat(0x6d6450)); capB.position.y = -0.31*s;
  const tassel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.085, 0.32, 6), wgMat(0xa63a2c)); tassel.position.y = -0.52*s;
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(2.3*s, 2.3*s),
                new THREE.MeshBasicMaterial({ map: wgGlowTex(255, 196, 130), transparent: true,
                  opacity: opt.glowOp == null ? 0.5 : opt.glowOp, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.rotation.y = Math.atan2(-x, -z); glow.position.y = 0.06*s;
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(4.8*s, 4.8*s),
                new THREE.MeshBasicMaterial({ map: wgGlowTex(255, 186, 118), transparent: true,
                  opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  pool.rotation.x = -Math.PI/2; pool.position.y = 0.035;
  P.add(capT, body, capB, tassel, glow, pool);
  wgV30Add(P, [
    wgV30X(wgV30Dot(0.055*s, 0x8a8266), 0, 0.52*s, 0),
    wgV30X(wgV30Arc(0.35*s, 0.6, 0.9, 0x6d6450), 0, 0.34*s, 0),
    wgV30X(wgV30Arc(0.31*s, 2.5, 0.7, 0x6d6450), 0, -0.22*s, 0),
    wgV30X(wgV30Rod(0.012*s, 0.20*s, 0xa63a2c), -0.038*s, -0.56*s, 0, 0, 0, 0.10),
    wgV30X(wgV30Rod(0.012*s, 0.24*s, 0x8a3b2c), 0, -0.58*s, 0.012*s),
    wgV30X(wgV30Rod(0.012*s, 0.17*s, 0xa63a2c), 0.038*s, -0.54*s, -0.012*s, 0, 0, -0.12)
  ]);
  P.position.set(x, 0, z);
  P.userData.glow = glow; P.userData.pool = pool; P.userData.ph = (x*13 + z*7) % 6.28;
  (WORLD.parts.pools = WORLD.parts.pools || []).push(pool);
  return P;
}
/* 石灯（带辉光） */
function wgStoneLamp(x, z, ry){
  const L = new THREE.Group();
  const b = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.22, 8), wgMat(0xb3aa90)); b.position.y = 0.11;
  const p2 = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 1.15, 8), wgMat(0xa79e85)); p2.position.y = 0.78;
  /* v28：方盒灯室 -> 六角透空石灯（六角灯壁 + 六根角柱 + 发光灯芯 + 六角攒尖顶） */
  const h = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.30, 0.5, 6),
              new THREE.MeshLambertMaterial({ color: 0xf2ead2, emissive: 0x6b5f43, emissiveIntensity: 0.5 }));
  h.position.y = 1.6;
  const lampPosts = [];
  for (let i = 0; i < 6; i++){
    const a = i/6*Math.PI*2;
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.04, 0.54, 5), wgMat(0x9a9178));
    c.position.set(Math.cos(a)*0.28, 1.6, Math.sin(a)*0.28); lampPosts.push(c);
  }
  const lampCore = new THREE.Mesh(new THREE.SphereGeometry(0.10, 8, 6),
                  new THREE.MeshBasicMaterial({ color: 0xffdca0 }));
  lampCore.position.y = 1.6;
  const rf = new THREE.Mesh(new THREE.ConeGeometry(0.58, 0.34, 6), wgMat(0x6f6a58)); rf.position.y = 2.0; rf.rotation.y = Math.PI/6;
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 2.0),
                new THREE.MeshBasicMaterial({ map: wgGlowTex(255, 214, 150), transparent: true,
                  opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.rotation.y = Math.atan2(-x, -z); glow.position.y = 1.6;
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 4.4),
                new THREE.MeshBasicMaterial({ map: wgGlowTex(255, 206, 140), transparent: true,
                  opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  pool.rotation.x = -Math.PI/2; pool.position.y = 0.035;
  L.add(b, p2, h, lampCore, rf, glow, pool); for (const c of lampPosts) L.add(c);
  wgV30Add(L, [
    wgV30X(wgV30Plate(0.20, 0.09, 0.16, 0x9a9178), 0.36, 0.05, 0.16, 0, 0.40, 0.06),
    wgV30X(wgV30Plate(0.16, 0.07, 0.18, 0xa79e85), -0.30, 0.04, -0.28, 0, -0.30, -0.05),
    wgV30X(wgV30Dot(0.055, 0x8f876f), 0.06, 1.36, 0.22)
  ]);
  L.position.set(x, 0, z);
  if (ry != null) L.rotation.y = ry; else wgFaceOrigin(L, x, z);
  L.userData.glow = glow; L.userData.pool = pool; L.userData.ph = (x*13 + z*7) % 6.28;
  (WORLD.parts.pools = WORLD.parts.pools || []).push(pool);
  return L;
}
/* 布幡杆 */
function wgBannerPole(x, z, h, txt, faceZ, col){
  const P = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, h, 6), wgMat(0x6d6450));
  pole.position.y = h/2; P.add(pole);
  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 5), wgMat(0x8a8266)); finial.position.y = h + 0.06; P.add(finial);
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 3.0),
                   new THREE.MeshLambertMaterial({ map: wgClothTex(col || '#e6dcc0', txt, { h: 300, fs: 150, border: true }), side: THREE.DoubleSide }));
  banner.position.set(0.55, h*0.72, 0); P.add(banner);
  wgV30Add(P, [
    wgV30X(wgV30Rod(0.035, 1.3, 0x6d6450), 0.55, h*0.72, 0, 0, 0, Math.PI/2),
    wgV30X(wgV30Plate(0.36, 0.16, 0.36, 0xb5ac92), 0, 0.08, 0),
    wgV30X(wgV30Plate(0.10, 0.75, 0.02, 0xa63a2c), 1.02, h*0.72-0.40, 0.02, 0, 0, 0.05),
    wgV30X(wgV30Plate(0.08, 0.52, 0.02, 0x8d7f66), 1.00, h*0.72-0.30, -0.03, 0, 0, -0.08)
  ]);
  P.position.set(x, 0, z);
  if (faceZ != null) P.rotation.y = faceZ; else wgFaceOrigin(P, x, z);
  return { g: P, m: banner };
}
/* 战鼓 + 鼓槌 */
function wgDrum(x, z, ry, s){
  s = s || 1;
  const P = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.85*s, 0.85*s, 1.5*s, 14), wgMat(0x8a3b2c));
  body.position.y = 0.75*s; P.add(body);
  const skinT = new THREE.Mesh(new THREE.CylinderGeometry(0.87*s, 0.87*s, 0.06, 14), wgMat(0xe8dcbe));
  skinT.position.y = 1.5*s; P.add(skinT);
  const skinB = skinT.clone(); skinB.position.y = 0.03*s; P.add(skinB);
  for (const yy of [0.28*s, 1.22*s]){
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.88*s, 0.05, 5, 16), wgMat(0x5d5350));
    hoop.rotation.x = Math.PI/2; hoop.position.y = yy; P.add(hoop);
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]){
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12*s, 0.5*s, 0.12*s), wgMat(0x6d6450));
    leg.position.set(sx*0.5*s, 0.25*s, sz*0.5*s); P.add(leg);
  }
  const st1 = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.1*s, 6), wgMat(0x94795a));
  st1.position.set(1.25*s, 0.62*s, 0.5*s); st1.rotation.z = 0.5; st1.rotation.x = 0.3; P.add(st1);
  const st2 = st1.clone(); st2.position.set(-1.3*s, 0.58*s, -0.4*s); st2.rotation.z = -0.55; P.add(st2);
  if (WG_V30_SCN){
    const v30 = [];
    for (let i = 0; i < 9; i++){
      const a = i*2.399 + 0.3;
      v30.push(wgV30X(wgV30Dot(0.035*s, 0xd8c9a0), Math.cos(a)*0.88*s, 0.28*s, Math.sin(a)*0.88*s));
    }
    v30.push(wgV30X(wgV30Plate(0.06*s, 0.62*s, 0.06*s, 0x5d5350), -0.52*s, 0.28*s, 0.52*s, 0, 0, -0.65));
    v30.push(wgV30X(wgV30Plate(0.06*s, 0.62*s, 0.06*s, 0x5d5350), 0.52*s, 0.28*s, -0.52*s, 0, 0, 0.65));
    wgV30Add(P, v30);
  }
  P.position.set(x, 0, z);
  if (ry != null) P.rotation.y = ry; else wgFaceOrigin(P, x, z);
  return P;
}
/* 兵器架：剑 / 枪 / 大刀 */
function wgWeaponRack(x, z, ry){
  const P = new THREE.Group();
  for (const sx of [-1, 1]){
    /* v28：方立柱 -> 圆柱 + 础石 + 束节，去掉方块感 */
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.24, 0.14, 8), wgMat(0x5d4e38));
    foot.position.set(sx*1.1, 0.07, 0); P.add(foot);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, 2.2, 8), wgMat(0x6f5c44));
    post.position.set(sx*1.1, 1.1, 0); P.add(post);
    const knot = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.07, 8), wgMat(0x5d4e38));
    knot.position.set(sx*1.1, 1.9, 0); P.add(knot);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 0.12), wgMat(0x7b6749));
  bar.position.y = 1.9; P.add(bar);
  {                                                     // 剑
    const sw = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.5, 0.016), wgMat(0x9aa0a6));
    blade.position.y = 0.75; sw.add(blade);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.06), wgMat(0x5d5350));
    guard.position.y = 0.06; sw.add(guard);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.3, 6), wgMat(0x3d3a30));
    grip.position.y = -0.16; sw.add(grip);
    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 5), wgMat(0x5d5350));
    pom.position.y = -0.32; sw.add(pom);
    sw.position.set(-0.7, 0.55, 0.1); sw.rotation.z = 0.12; P.add(sw);
  }
  {                                                     // 枪
    const sp = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 2.6, 6), wgMat(0x8b7355));
    shaft.position.y = 1.3; sp.add(shaft);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.34, 6), wgMat(0x9aa0a6));
    tip.position.y = 2.72; sp.add(tip);
    const tass = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.06, 0.3, 5), wgMat(0xa63a2c));
    tass.position.y = 2.5; sp.add(tass);
    sp.position.set(0, 0.5, -0.1); sp.rotation.z = -0.08; P.add(sp);
  }
  {                                                     // 大刀
    const bd = new THREE.Group();
    const bshaft = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 1.7, 6), wgMat(0x6f5c44));
    bshaft.position.y = 0.85; bd.add(bshaft);
    const bblade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.9, 0.5), wgMat(0x9aa0a6));
    bblade.position.set(0, 1.75, 0.24); bd.add(bblade);
    const bguard = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.06, 8), wgMat(0x5d5350));
    bguard.position.y = 1.72; bd.add(bguard);
    bd.position.set(0.7, 0.5, 0.12); bd.rotation.z = -0.14; P.add(bd);
  }
  wgV30Add(P, [
    wgV30X(wgV30Dot(0.085, 0x8a8266), -1.3, 1.9, 0),
    wgV30X(wgV30Dot(0.085, 0x8a8266), 1.3, 1.9, 0),
    wgV30X(wgV30Arc(0.045, 0.5, 3.4, 0xc2923a), -0.7, 0.39, 0.1),
    wgV30X(wgV30Dot(0.035, 0x9aa0a6), -0.69, 2.04, 0.1),
    wgV30X(wgV30Rod(0.045, 0.06, 0xa63a2c), 0, 3.0, -0.1)
  ]);
  P.position.set(x, 0, z);
  if (ry != null) P.rotation.y = ry; else wgFaceOrigin(P, x, z);
  return P;
}
/* 石狮（剪影） */
function wgStoneLion(x, z, ry, s){
  s = s || 1;
  const P = new THREE.Group();
  const ped = new THREE.Mesh(new THREE.BoxGeometry(1.1*s, 0.55*s, 0.8*s), wgMat(0xb5ac92));
  ped.position.y = 0.28*s; P.add(ped);
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.42*s, 8, 6), wgMat(0xc2b9a0));
  body.scale.set(1.15, 0.85, 0.8); body.position.y = 0.82*s; P.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.27*s, 8, 7), wgMat(0xcabfa4));
  head.position.set(0, 1.28*s, 0.1*s); P.add(head);
  const mane = new THREE.Mesh(new THREE.TorusGeometry(0.24*s, 0.09, 5, 10), wgMat(0xb0a78e));
  mane.position.set(0, 1.28*s, 0.02*s); P.add(mane);
  for (const sx of [-1, 1]){
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14*s, 0.4*s, 0.16*s), wgMat(0xc2b9a0));
    leg.position.set(sx*0.2*s, 0.55*s, 0.14*s); P.add(leg);
  }
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.13*s, 7, 6), wgMat(0xcabfa4));
  ball.position.set(0.1*s, 0.62*s, 0.42*s); P.add(ball);
  wgV30Add(P, [
    wgV30X(wgV30Plate(0.94*s, 0.10*s, 0.66*s, 0xa79e85), 0, 0.055*s, 0),
    wgV30X(new THREE.Mesh(new THREE.ConeGeometry(0.07*s, 0.13*s, 6), wgMat(0xb0a78e)), -0.17*s, 1.52*s, 0.08*s),
    wgV30X(new THREE.Mesh(new THREE.ConeGeometry(0.07*s, 0.13*s, 6), wgMat(0xb0a78e)), 0.17*s, 1.52*s, 0.08*s, 0, 0, -0.12),
    wgV30X(wgV30Rod(0.045*s, 0.42*s, 0xb0a78e), 0.34*s, 0.96*s, -0.20*s, 0.4, 0, 0.5),
    wgV30X(wgV30Dot(0.055*s, 0xcabfa4), -0.22*s, 0.36*s, 0.24*s),
    wgV30X(wgV30Dot(0.055*s, 0xcabfa4), 0.22*s, 0.36*s, 0.22*s)
  ]);
  P.position.set(x, 0, z);
  if (ry != null) P.rotation.y = ry; else wgFaceOrigin(P, x, z);
  return P;
}
/* 水井 + 辘轳 */
function wgWell(x, z, ry){
  const P = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.85, 0.7, 12), wgMat(0xb5ac92));
  ring.position.y = 0.35; P.add(ring);
  const inner = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.06, 12), wgMat(0x2e2a22));
  inner.position.y = 0.72; P.add(inner);
  for (const sx of [-1, 1]){
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.0, 0.14), wgMat(0x6f5c44));
    post.position.set(sx*0.62, 1.0, 0); post.rotation.z = sx*0.06; P.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 0.14), wgMat(0x7b6749));
  beam.position.y = 2.0; P.add(beam);
  const wind = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.5, 8), wgMat(0x8b7355));
  wind.rotation.z = Math.PI/2; wind.position.set(0.1, 1.88, 0); P.add(wind);
  const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.9, 4), wgMat(0x4b463a));
  rope.position.set(-0.25, 1.45, 0); P.add(rope);
  const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.26, 8), wgMat(0x6f5c44));
  bucket.position.set(-0.25, 0.95, 0); P.add(bucket);
  if (WG_V30_SCN){
    const v30 = [];
    const cols = [0xb5ac92, 0xa79e85, 0xc2b9a0];
    for (let i = 0; i < 7; i++){
      const a = i*0.92 + 0.2;
      v30.push(wgV30X(wgV30Plate(0.24, 0.11, 0.19, cols[i%3]), Math.cos(a)*0.78, 0.70, Math.sin(a)*0.78, 0, a, 0));
    }
    v30.push(wgV30X(wgV30Plate(0.24, 0.10, 0.24, 0x5d5350), -0.62, 2.06, 0));
    v30.push(wgV30X(wgV30Plate(0.24, 0.10, 0.24, 0x5d5350), 0.62, 2.06, 0));
    v30.push(wgV30X(wgV30Dot(0.045, 0x4b463a), -0.25, 1.30, 0));
    wgV30Add(P, v30);
  }
  P.position.set(x, 0, z);
  if (ry != null) P.rotation.y = ry; else wgFaceOrigin(P, x, z);
  return P;
}
/* 木货车 + 草垛 */
function wgCart(x, z, ry){
  const P = new THREE.Group();
  const bed = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.3, 1.3), wgMat(0x8b7355));
  bed.position.y = 0.85; P.add(bed);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]){
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.1), wgMat(0x6f5c44));
    post.position.set(sx*1.15, 1.2, sz*0.5); P.add(post);
  }
  const hay = new THREE.Mesh(new THREE.SphereGeometry(0.65, 8, 6), wgMat(0xc9b978, { flatShading: true }));
  hay.scale.set(1.5, 0.55, 0.9); hay.position.y = 1.45; P.add(hay);
  for (const sx of [-1, 1]){
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.09, 6, 14), wgMat(0x6f5c44));
    wheel.position.set(sx*1.35, 0.62, 0); P.add(wheel);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.16, 8), wgMat(0x5f4a33));
    hub.rotation.x = Math.PI/2; hub.position.set(sx*1.35, 0.62, 0); P.add(hub);
  }
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.09, 0.09), wgMat(0x6f5c44));
  shaft.position.set(1.9, 0.75, 0); shaft.rotation.z = 0.12; P.add(shaft);
  if (WG_V30_SCN){
    const v30 = [
      wgV30X(wgV30Plate(2.5, 0.055, 0.28, 0x7b6749), 0, 1.02, 0.44),
      wgV30X(wgV30Plate(2.5, 0.055, 0.26, 0x947d59), 0, 1.02, 0.02),
      wgV30X(wgV30Plate(2.5, 0.055, 0.30, 0x7b6749), 0, 1.02, -0.42),
      wgV30X(new THREE.Mesh(new THREE.ConeGeometry(0.10, 0.30, 5), wgMat(0xc9b978)), 0.78, 1.80, 0.16, 0, 0, 0.22),
      wgV30X(new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.24, 5), wgMat(0xbfae6c)), -0.55, 1.78, -0.18, 0, 0, -0.18)
    ];
    for (const sx of [-1, 1]) for (let k = 0; k < 3; k++){
      v30.push(wgV30X(wgV30Rod(0.026, 1.12, 0x5f4a33), sx*1.35, 0.62, 0, 0, 0, k*Math.PI/3));
    }
    wgV30Add(P, v30);
  }
  P.position.set(x, 0, z);
  if (ry != null) P.rotation.y = ry; else wgFaceOrigin(P, x, z);
  return P;
}
/* 石桌（可带棋盘）+ 石凳 */
function wgStoneTable(x, z, ry, withGo){
  const P = new THREE.Group();
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.8, 0.12, 10), wgMat(0xc2b9a0));
  top.position.y = 0.78; P.add(top);
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 0.72, 8), wgMat(0xb5ac92));
  ped.position.y = 0.38; P.add(ped);
  if (withGo){
    const board = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3),
                   new THREE.MeshLambertMaterial({ map: wgGridTex() }));
    board.rotation.x = -Math.PI/2; board.position.y = 0.85; P.add(board);
  }
  for (const sz of [-1, 1]){
    const st = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.44, 8), wgMat(0xb5ac92));
    st.position.set(1.25, 0.22, sz*0.75); P.add(st);
  }
  wgV30Add(P, [
    wgV30X(wgV30Plate(0.20, 0.08, 0.15, 0xa79e85), 0.72, 0.80, 0.34, 0, 0.5, 0),
    wgV30X(wgV30Plate(0.16, 0.07, 0.17, 0xc2b9a0), -0.68, 0.79, -0.40, 0, -0.3, 0),
    wgV30X(wgV30Plate(1.40, 0.035, 0.045, 0x5d5350), 0, 0.86, 0.60),
    wgV30X(wgV30Plate(1.40, 0.035, 0.045, 0x5d5350), 0, 0.86, -0.60)
  ]);
  P.position.set(x, 0, z);
  if (ry != null) P.rotation.y = ry; else wgFaceOrigin(P, x, z);
  return P;
}
/* 酒缸（带盖 + 红布） */
function wgJar(x, z, s){
  s = s || 1;
  const P = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.62*s, 0.5*s, 1.05*s, 10), wgMat(0x7a5c42));
  body.position.y = 0.52*s; P.add(body);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.3*s, 0.5*s, 0.22*s, 10), wgMat(0x6a4f38));
  neck.position.y = 1.14*s; P.add(neck);
  const lid = new THREE.Mesh(new THREE.SphereGeometry(0.31*s, 8, 6, 0, 6.28, 0, Math.PI/2), wgMat(0x8a3b2c));
  lid.position.y = 1.24*s; P.add(lid);
  const cloth = new THREE.Mesh(new THREE.CylinderGeometry(0.63*s, 0.55*s, 0.16*s, 10), wgMat(0xa63a2c));
  cloth.position.y = 0.9*s; P.add(cloth);
  wgV30Add(P, [
    wgV30X(wgV30Arc(0.61*s, 0.35, 2.3, 0x5d5350), 0, 0.66*s, 0),
    wgV30X(wgV30Arc(0.56*s, 3.0, 1.1, 0x8a8266), 0, 0.30*s, 0),
    wgV30X(wgV30Arc(0.16*s, 1.2, 2.6, 0x6a4f38), 0.66*s, 1.02*s, 0, Math.PI/2),
    wgV30X(wgV30Arc(0.16*s, 4.1, 2.6, 0x6a4f38), -0.66*s, 1.02*s, 0, Math.PI/2),
    wgV30X(wgV30Dot(0.05*s, 0xa63a2c), 0.30*s, 1.00*s, 0.30*s)
  ]);
  P.position.set(x, 0, z);
  return P;
}
/* 柴堆 */
function wgFirewood(x, z, ry){
  const P = new THREE.Group();
  for (let row = 0; row < 3; row++) for (let i = 0; i < 4; i++){
    const j = ((row*4 + i)*37 % 7 - 3)*0.012;
    const lx = (i - 1.5)*0.3 + j, ly = 0.16 + row*0.26 + j*0.4, lz = (row%2 ? 0.18 : -0.18) + j*0.5;
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.14, 1.5, 7), wgMat(row%2 ? 0x8b7355 : 0x7b6749));
    log.rotation.z = Math.PI/2 + j*0.6;
    log.rotation.y = (i%2 ? 1 : -1)*0.06 + j;
    log.position.set(lx, ly, lz);
    P.add(log);
    if (WG_V30_SCN){
      const end = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.022, 7), wgMat(0x9a8b66));
      wgV30X(end, lx + 0.76, ly + j*0.45, lz, 0, 0, Math.PI/2); P.add(end);
    }
  }
  P.position.set(x, 0, z);
  if (ry != null) P.rotation.y = ry; else wgFaceOrigin(P, x, z);
  return P;
}
/* 行人剪影（墨人） */
function wgFigure(x, z, s, col, ph){
  s = s || 1;
  const P = new THREE.Group();
  const c = col || 0x3d3a30;
  for (const sx of [-1, 1]){
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14*s, 0.62*s, 0.18*s), wgMat(c));
    leg.position.set(sx*0.09*s, 0.31*s, sx*0.04*s); P.add(leg);
  }
  const robe = new THREE.Mesh(new THREE.CylinderGeometry(0.26*s, 0.4*s, 0.78*s, 8), wgMat(c));
  robe.position.y = 1.0*s; P.add(robe);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.17*s, 8, 7), wgMat(c));
  head.position.y = 1.62*s; P.add(head);
  const hat = new THREE.Mesh(new THREE.ConeGeometry(0.3*s, 0.22*s, 10), wgMat(0x9a8b66));
  hat.position.y = 1.78*s; P.add(hat);
  for (const sx of [-1, 1]){
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.06*s, 0.06*s, 0.6*s, 5), wgMat(c));
    arm.position.set(sx*0.3*s, 1.05*s, 0.06*s); arm.rotation.z = sx*0.35; P.add(arm);
  }
  wgV30Add(P, [
    wgV30X(wgV30Arc(0.34*s, 0.8, 3.0, 0x6f6250), 0, 1.22*s, 0),
    wgV30X(new THREE.Mesh(new THREE.CylinderGeometry(0.33*s, 0.33*s, 0.035*s, 10), wgMat(0x8a8266)), 0, 1.71*s, 0),
    wgV30X(new THREE.Mesh(new THREE.ConeGeometry(0.075*s, 0.16*s, 5), wgMat(c)), 0.37*s, 0.82*s, 0.10*s, 0, 0, -0.35),
    wgV30X(new THREE.Mesh(new THREE.ConeGeometry(0.075*s, 0.16*s, 5), wgMat(c)), -0.37*s, 0.82*s, 0.10*s, 0, 0, 0.35)
  ]);
  P.position.set(x, 0, z); wgFaceOrigin(P, x, z);
  P.userData.ph = ph || 0;
  return P;
}
/* 树冠（街道） */
function wgTree(x, z, s){
  s = s || 1;
  const T = new THREE.Group();
  const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.22*s, 0.34*s, 3.4*s, 7), wgMat(0x7a6a4e));
  tr.position.y = 1.7*s; T.add(tr);
  const rnd = wgRng(((x*31 + z*17)|0) + 3);
  /* v31：3 个大二十面体读成"绿石块"。改成 9 片错落小叶簇 + 明度分三档，
     轮廓参差、不出现规则多面体剪影；位置/高度沿用原树冠包络，不改动树干。 */
  const leafCols = [0x6f8a58, 0x7e9464, 0x5e7a4c];
  for (let i = 0; i < 9; i++){
    const rr = (0.52 + rnd()*0.42)*s;
    const bl = new THREE.Mesh(new THREE.IcosahedronGeometry(rr, 1),
                 wgMat(leafCols[i%3], { flatShading: true }));
    bl.position.set((rnd()-0.5)*2.0*s, (3.05 + rnd()*1.5)*s, (rnd()-0.5)*1.7*s);
    bl.scale.set(1.15, 0.86 + rnd()*0.3, 1.05); bl.rotation.set(rnd(), rnd()*3, rnd()*0.4);
    T.add(bl);
  }
  wgV30Add(T, [
    wgV30X(new THREE.Mesh(new THREE.IcosahedronGeometry(0.68*s, 0), wgMat(0x6f8a58, { flatShading: true })), 0.92*s, 4.12*s, -0.38*s),
    wgV30X(new THREE.Mesh(new THREE.IcosahedronGeometry(0.58*s, 0), wgMat(0x7e9464, { flatShading: true })), -0.78*s, 3.92*s, 0.62*s),
    wgV30X(wgV30Rod(0.10*s, 0.42*s, 0x7a6a4e), 0.24*s, 0.12*s, 0.10*s, 0, 0, 0.40),
    wgV30X(wgV30Rod(0.09*s, 0.36*s, 0x7a6a4e), -0.22*s, 0.10*s, -0.12*s, 0, 0, -0.46)
  ]);
  T.position.set(x, 0, z);
  return T;
}
/* 瓦顶（双坡 + 正脊 + 翘角） */
function wgTileRoof(g, x, z, w, d, y, tileM){
  for (const s of [-1, 1]){
    const p = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.3, d*0.62), tileM);
    p.position.set(x, y, z + s*d*0.29);
    p.rotation.x = s*0.44;
    g.add(p);
  }
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(w + 0.8, 0.34, 0.5), wgMat(0x4a5152));
  ridge.position.set(x, y + 0.42, z); g.add(ridge);
  for (const sx of [-1, 1]){
    const e = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.2, 1.3), tileM);
    e.position.set(x + sx*(w/2 + 0.35), y - 0.1, z);
    e.rotation.x = 0.3; e.rotation.z = sx*0.24;
    g.add(e);
  }
  if (WG_V30_SCN){
    const rnd = wgRng(((x*17 + z*29 + Math.round(y*13))|0) + 11);
    for (let i = 0; i < 5; i++){
      const s = i%2 ? 1 : -1;
      const px = x + (rnd()-0.5)*w*0.78;
      const pz = z + s*d*0.29 + (rnd()-0.5)*0.26;
      g.add(wgV30X(wgV30Plate(0.40 + rnd()*0.46, 0.035, 0.22, tileM), px, y + 0.20 + rnd()*0.08, pz,
                   s*0.44, (rnd()-0.5)*0.18, 0));
    }
    for (const sx of [-1, 1]){
      g.add(wgV30X(wgV30Dot(0.20, 0x4a5152), x + sx*(w/2 + 0.34), y + 0.46, z));
      g.add(wgV30X(new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.26, 5), wgMat(0x4a5152)),
                   x + sx*(w/2 + 0.34), y + 0.70, z));
    }
  }
}
/* 木柱 */
function wgColumn(g, x, z, h, r){
  const base = new THREE.Mesh(new THREE.CylinderGeometry(r*1.5, r*1.7, 0.18, 8), wgMat(0xb5ac92));
  base.position.set(x, 0.09, z); g.add(base);
  const col = new THREE.Mesh(new THREE.CylinderGeometry(r, r*1.08, h, 10), wgMat(0x8d7a5c));
  col.position.set(x, 0.18 + h/2, z); g.add(col);
  const cap = new THREE.Mesh(new THREE.BoxGeometry(r*3.2, 0.16, r*3.2), wgMat(0x6f6250));
  cap.position.set(x, 0.18 + h + 0.08, z); g.add(cap);
  wgV30Add(g, [
    wgV30X(wgV30Plate(r*3.6, 0.09, r*0.9, 0x8d7a5c), x, 0.18 + h - 0.10, z, 0, 0.18, 0),
    wgV30X(wgV30Plate(r*2.2, 0.07, r*0.7, 0x7b6749), x, 0.18 + h - 0.20, z, 0, -0.24, 0),
    wgV30X(wgV30Plate(r*1.5, 0.06, r*1.3, 0xa79e85), x + r*1.1, 0.06, z - r*0.7, 0, 0.4, 0)
  ]);
}
/* 花窗（框 + 窗棂） */
function wgWindow(x, y, z, w, h, ry){
  const W = new THREE.Group();
  const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, h + 0.16, 0.1), wgMat(0x4a3f30));
  W.add(frame);
  const pane = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.14),
                new THREE.MeshLambertMaterial({ color: 0xd8cfae, emissive: 0x7a5c30, emissiveIntensity: 0.55 }));
  pane.position.z = 0.02; W.add(pane);
  for (const sx of [-1, 1]){
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, h, 0.05), wgMat(0x4a3f30));
    bar.position.set(sx*w*0.3, 0, 0.08); W.add(bar);
  }
  for (const sy of [-1, 0, 1]){
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, 0.05), wgMat(0x4a3f30));
    bar.position.set(0, sy*h*0.3, 0.08); W.add(bar);
  }
  wgV30Add(W, [
    wgV30X(wgV30Plate(w*0.34, 0.035, 0.035, 0x4a3f30), -w*0.14, h*0.12, 0.085, 0, 0, 0.72),
    wgV30X(wgV30Plate(w*0.22, 0.035, 0.035, 0x4a3f30), w*0.22, -h*0.18, 0.085, 0, 0, -0.82),
    wgV30X(wgV30Plate(0.10, 0.10, 0.06, 0x6f6250), -w*0.5, h*0.5, 0.085),
    wgV30X(wgV30Plate(0.10, 0.10, 0.06, 0x6f6250), w*0.5, -h*0.5, 0.085)
  ]);
  W.position.set(x, y, z); W.rotation.y = ry || 0;
  return W;
}
/* 灯笼串（绳 + 垂灯，可摆动） */
function wgLanternString(x0, z0, x1, z1, y0, n, sag, s, name){
  const grp = new THREE.Group();
  grp.name = name || 'lantern-string';
  const pts = [];
  const N = 12;
  for (let i = 0; i <= N; i++){
    const t = i/N;
    pts.push(new THREE.Vector3(x0 + (x1-x0)*t, y0 + Math.sin(Math.PI*t)*sag, z0 + (z1-z0)*t));
  }
  grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
           new THREE.LineBasicMaterial({ color: 0x4a4030 })));
  const lant = [];
  for (let i = 1; i <= n; i++){
    const p = pts[Math.round(i/(n+1)*N)];
    const L = wgLantern(p.x, p.z, s, { glowOp: 0.4 });
    L.position.y = p.y - 0.35*s;
    L.userData.base = p.y - 0.35*s;
    grp.add(L);
    lant.push(L);
  }
  return { g: grp, lant };
}

/* ==========================================================
   粒子 / 特效系统
   ========================================================== */
function wgPointsSys(n, tex, o){
  o = o || {};
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n*3), 3));
  const mat = new THREE.PointsMaterial({
    size: o.size || 0.4, map: tex, transparent: true,
    opacity: o.op == null ? 0.8 : o.op,
    depthWrite: false, color: o.color || 0xffffff,
    blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    sizeAttenuation: true, vertexColors: !!o.vc
  });
  if (o.vc) geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n*4), 4));
  const pts = new THREE.Points(geo, mat);
  pts.visible = o.visible !== false;
  return pts;
}
/* 落叶飘零（竹叶/树叶，实例化 + 摇摆 + 自旋） */
function wgFallLeaves(opt){
  opt = opt || {};
  const n = opt.n || 90;
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.5, 0.5),
    new THREE.MeshLambertMaterial({ map: wgLeafTex(false), transparent: true, alphaTest: 0.4, side: THREE.DoubleSide }), n);
  mesh.name = opt.name || 'leaf-fall';
  const area = opt.area || 34, top = opt.top == null ? 11 : opt.top;
  const srcs = opt.srcs || [[0, 0]];
  const st = [];
  const rnd = wgRng(opt.seed || 909);
  const respawn = (i) => {
    const s = srcs[(rnd()*srcs.length)|0];
    const a = rnd()*6.28, r = rnd()*area;
    st[i] = {
      x: s[0] + Math.cos(a)*r, z: s[1] + Math.sin(a)*r,
      y: top*(0.45 + rnd()*0.55),
      vy: 0.45 + rnd()*0.5, sw: 0.5 + rnd()*0.9, ph: rnd()*6.28,
      rs: (rnd()-0.5)*2.2, rot: rnd()*6.28, tilt: (rnd()-0.5)*0.9
    };
  };
  for (let i = 0; i < n; i++) respawn(i);
  const d = new THREE.Object3D();
  const upd = (T, dt) => {
    for (let i = 0; i < n; i++){
      const s = st[i];
      s.y -= s.vy*dt;
      if (s.y < 0.14){ respawn(i); continue; }
      s.rot += s.rs*dt;
      d.position.set(s.x + Math.sin(T*s.sw + s.ph)*1.1, s.y, s.z + Math.cos(T*s.sw*0.8 + s.ph*1.3)*0.9);
      d.rotation.set(s.tilt, s.rot, s.tilt*0.7 + Math.sin(T*2 + s.ph)*0.25);
      d.scale.setScalar(0.8 + (i%5)*0.12);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  upd(0, 0);
  return { mesh, upd };
}
/* 水纹涟漪（环池） */
function wgRipples(opt){
  opt = opt || {};
  const n = opt.n || 8;
  const grp = new THREE.Group();
  grp.name = opt.name || 'ripples';
  const tex = wgRingTex();
  const rings = [];
  for (let i = 0; i < n; i++){
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false,
        color: opt.color == null ? 0xffffff : opt.color }));
    m.rotation.x = -Math.PI/2;
    m.visible = false;
    grp.add(m);
    rings.push({ m, life: 0, dur: 1, r1: 3 });
  }
  let cur = 0;
  const spawn = (x, z, r1, dur) => {
    const r = rings[cur]; cur = (cur + 1) % n;
    r.m.position.set(x, opt.y == null ? -1.5 : opt.y, z);
    r.life = 0; r.dur = dur || (1.6 + Math.random()*0.8); r.r1 = r1 || 2.6;
    r.m.visible = true;
  };
  const upd = (dt) => {
    for (const r of rings){
      if (!r.m.visible) continue;
      r.life += dt;
      const k = r.life / r.dur;
      if (k >= 1){ r.m.visible = false; r.m.material.opacity = 0; continue; }
      const rr = r.r1*(0.12 + k*0.88);
      r.m.scale.set(rr, rr, 1);
      r.m.material.opacity = (1 - k)*0.55;
    }
  };
  return { grp, spawn, upd };
}
/* 炊烟 / 水汽（顶点色 alpha 渐隐） */
function wgSmoke(opt){
  opt = opt || {};
  const n = opt.n || 40;
  const pts = wgPointsSys(n, wgDotTex(226, 222, 210), { size: opt.size || 1.8, op: 0.5, vc: true });
  pts.name = opt.name || 'smoke';
  const o = opt.origin || [0, 0, 0];
  pts.position.set(o[0], o[1], o[2]);
  const rnd = wgRng(opt.seed || 1234);
  const st = [];
  for (let i = 0; i < n; i++)
    st.push({ t: rnd(), sp: 0.5 + rnd()*0.6, ph: rnd()*6.28, sw: 0.4 + rnd()*0.7 });
  const colA = pts.geometry.attributes.color;
  const posA = pts.geometry.attributes.position;
  const gray = opt.gray || [0.74, 0.72, 0.68];
  const upd = (dt) => {
    for (let i = 0; i < n; i++){
      const s = st[i];
      s.t += dt*s.sp/(opt.life || 7);
      if (s.t > 1) s.t -= 1;
      const k = s.t;
      posA.setXYZ(i, Math.sin(k*7 + s.ph)*s.sw, k*(opt.rise || 8), Math.cos(k*6 + s.ph)*s.sw);
      const a = Math.sin(Math.PI*k)*0.55;
      colA.setXYZW(i, gray[0], gray[1], gray[2], a);
    }
    posA.needsUpdate = true; colA.needsUpdate = true;
  };
  upd(0);
  return { pts, upd };
}
/* 尘埃 / 光尘 */
function wgMotes(opt){
  opt = opt || {};
  const n = opt.n || 80;
  const pts = wgPointsSys(n, wgDotTex(240, 226, 190), { size: opt.size || 0.3, op: 0.55, color: 0xfff2d8 });
  pts.name = opt.name || 'motes';
  const rnd = wgRng(opt.seed || 555);
  const st = [];
  for (let i = 0; i < n; i++){
    const a = rnd()*6.28, r = rnd()*(opt.r || 24);
    st.push({ x: Math.cos(a)*r, z: Math.sin(a)*r, y: 0.4 + rnd()*(opt.h || 5.5),
              ph: rnd()*6.28, sp: 0.2 + rnd()*0.4, sw: 0.3 + rnd()*0.5 });
  }
  const posA = pts.geometry.attributes.position;
  const upd = (T) => {
    for (let i = 0; i < n; i++){
      const s = st[i];
      posA.setXYZ(i, s.x + Math.sin(T*s.sp + s.ph)*s.sw,
                     s.y + Math.sin(T*s.sp*0.7 + s.ph*1.4)*0.5,
                     s.z + Math.cos(T*s.sp*0.8 + s.ph)*s.sw);
    }
    posA.needsUpdate = true;
  };
  upd(0);
  return { pts, upd };
}
/* 萤火虫（仅夜晚） */
function wgFireflies(opt){
  opt = opt || {};
  const n = opt.n || 34;
  const pts = wgPointsSys(n, wgGlowTex(190, 255, 140), { size: 0.55, op: 0.95, additive: true, vc: true });
  pts.name = opt.name || 'fireflies';
  pts.visible = false;
  const rnd = wgRng(opt.seed || 2222);
  const st = [];
  for (let i = 0; i < n; i++){
    const a = rnd()*6.28, r = 8 + rnd()*(opt.r || 26);
    st.push({ cx: Math.cos(a)*r, cz: Math.sin(a)*r, cy: 0.5 + rnd()*2.2,
              r1: 1.2 + rnd()*2.4, sp: 0.3 + rnd()*0.5, ph: rnd()*6.28 });
  }
  const posA = pts.geometry.attributes.position, colA = pts.geometry.attributes.color;
  const upd = (T, dt) => {
    pts.visible = (WORLD.mood === 'night');
    if (!pts.visible) return;
    for (let i = 0; i < n; i++){
      const s = st[i];
      posA.setXYZ(i, s.cx + Math.sin(T*s.sp + s.ph)*s.r1,
                     s.cy + Math.sin(T*s.sp*1.3 + s.ph*2)*0.5,
                     s.cz + Math.cos(T*s.sp*0.8 + s.ph*1.2)*s.r1);
      const a = 0.35 + 0.65*Math.max(0, Math.sin(T*2.2 + s.ph));
      colA.setXYZW(i, 1, 1, 0.85, a);
    }
    posA.needsUpdate = true; colA.needsUpdate = true;
  };
  upd(0, 0);
  return { pts, upd };
}
/* 波光（水面闪烁） */
function wgSparkle(opt){
  opt = opt || {};
  const n = opt.n || 70;
  const pts = wgPointsSys(n, wgDotTex(255, 255, 250), { size: 0.24, op: 0.9, additive: true, vc: true });
  pts.name = opt.name || 'sparkle';
  const rnd = wgRng(opt.seed || 1717);
  const st = [];
  for (let i = 0; i < n; i++){
    st.push({
      x: opt.x0 + rnd()*(opt.x1 - opt.x0), z: opt.z0 + rnd()*(opt.z1 - opt.z0),
      ph: rnd()*6.28, sp: 0.6 + rnd()*1.2
    });
  }
  const posA = pts.geometry.attributes.position, colA = pts.geometry.attributes.color;
  const y0 = opt.y == null ? -1.5 : opt.y;
  const upd = (T) => {
    for (let i = 0; i < n; i++){
      const s = st[i];
      posA.setXYZ(i, s.x + Math.sin(T*0.2 + s.ph)*0.8, y0 + 0.04 + Math.sin(T*1.3 + s.ph)*0.02, s.z + Math.cos(T*0.17 + s.ph)*0.8);
      const a = Math.max(0, Math.sin(T*s.sp + s.ph))*0.85;
      colA.setXYZW(i, 1, 1, 1, a);
    }
    posA.needsUpdate = true; colA.needsUpdate = true;
  };
  upd(0);
  return { pts, upd };
}
/* 芦苇丛（实例化 + 风摆） */
function wgReeds(opt){
  opt = opt || {};
  const n = opt.n || 70;
  const bladeGeo = new THREE.PlaneGeometry(0.14, 1.5);
  bladeGeo.translate(0, 0.75, 0);
  const mesh = new THREE.InstancedMesh(bladeGeo,
    new THREE.MeshLambertMaterial({ map: wgReedTex(), transparent: true, alphaTest: 0.4, side: THREE.DoubleSide }), n);
  mesh.name = opt.name || 'reeds';
  const spots = opt.spots || [[0, 0]];
  const rnd = wgRng(opt.seed || 333);
  const st = [];
  for (let i = 0; i < n; i++){
    const s = spots[(rnd()*spots.length)|0];
    st.push({ x: s[0] + (rnd()-0.5)*2.6, z: s[1] + (rnd()-0.5)*1.6,
              h: 0.9 + rnd()*0.8, ph: rnd()*6.28, ry: rnd()*6.28 });
  }
  const d = new THREE.Object3D();
  const upd = (T) => {
    for (let i = 0; i < n; i++){
      const s = st[i];
      const b = Math.sin(T*1.4 + s.ph)*0.12;
      d.position.set(s.x, 0, s.z);
      d.rotation.set(b, s.ry, b*0.8);
      d.scale.set(1, s.h, 1);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  upd(0);
  return { mesh, upd };
}

/* ==========================================================
   地面（每场景自带，中央对战地压平到 y=0 与墨圈对齐；R25：贴图 + 顶点色斑）
   ========================================================== */
function wgGround(kind, opts){
  opts = opts || {};
  const SIZE = opts.size || 220, SEG = 88;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI/2);
  const p = geo.attributes.position;
  const rnd = wgRng(opts.seed || 20261021);
  const FLAT = opts.flat || 13.0;                     // 墨圈 r≈11.4，完全平整区覆盖它
  const BLEND = opts.blend == null ? 8.0 : opts.blend; // 平→噪过渡带：宽渐变让圆边看不见
  const Y0 = opts.y || 0;
  const cut = opts.cut || null;                       // 河岸下切 { axis:'z'|'x', at, halfW, depth }
  const cuts = opts.cuts || (cut ? [cut] : null);     // 多河道（L 形弯河）
  const NK = opts.noiseK == null ? 1 : opts.noiseK;   // 地形噪声缩放（河滩压平防浮水）
  for (let i = 0; i < p.count; i++){
    const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z);
    let y = Y0
          + (Math.sin(x*0.045)*0.5 + Math.cos(z*0.052)*0.42 + Math.sin((x+z)*0.021)*0.7)*NK
          + (rnd()-0.5)*0.09*NK;
    if (r < FLAT + BLEND){                            // 台周压平（宽过渡，无圆边）
      const k = Math.min(1, Math.max(0, (r-FLAT)/BLEND));
      y = Y0 + (y-Y0)*(k*k*(3-2*k));
    }
    if (cuts) for (const ct of cuts){
      const d = Math.abs((ct.axis === 'x' ? x : z) - ct.at);
      if (d < ct.halfW){ const k = 1 - d/ct.halfW; y -= 0.35 + (ct.depth-0.35)*k*k; }   // 岸沿落到水面
    }
    if (r > 92) y += (r-92)*0.15;                                      // 远处丘陵
    p.setY(i, y);
  }
  geo.computeVertexNormals();
  // 顶点色：大尺度色斑 + 低洼处压暗（R25b 整体加深 ~15%，把细节从惨白里拉回来）
  const COL  = { earth:0xd0c4a6, grass:0xc2c890, brick:0xb0a88c, stone:0xb8af92, sand:0xc8bd98, waterbed:0x9fb0ab }[kind] || 0xd0c4a6;
  const COL2 = { earth:0xb3a382, grass:0xa4b26c, brick:0x968c70, stone:0xa4987a, sand:0xb3a888, waterbed:0x82959f }[kind] || 0xb3a382;
  const c1 = new THREE.Color(COL), c2 = new THREE.Color(COL2), tc = new THREE.Color(), cd = new THREE.Color(0x8a8470);
  const cols = new Float32Array(p.count*3);
  for (let i = 0; i < p.count; i++){
    const x = p.getX(i), z = p.getZ(i), y = p.getY(i);
    let n = Math.sin(x*0.11 + 1.7)*Math.cos(z*0.09 - 0.6)*0.5 + 0.5;
    if (WG_V34_LOOK){
      /* 单一低频正弦 → 大片同色扇形。叠中频(≈14单位)与细频(≈6单位)两档，
         让地面读成有tile层次的水墨夯土，而非一整片平涂。 */
      const n2 = Math.sin(x*0.43 - 0.8)*Math.cos(z*0.37 + 1.1)*0.5 + 0.5;
      /* 细项用坐标 hash 的不规则散斑，不用 sin(x+z) —— 后者沿对角线产生规则
         明暗条带，实机读成斜网格瓷砖。hash 值逐顶点无周期，破色块但不生条纹。 */
      const hsh = Math.abs(Math.sin(x*12.9898 + z*78.233)*43758.5453) % 1;
      n = n*0.58 + n2*0.32 + hsh*0.10;
    }
    tc.copy(c1).lerp(c2, Math.min(1, Math.max(0, n*0.9)));
    if (y < Y0 - 0.45) tc.lerp(cd, Math.min(0.22, (Y0 - 0.45 - y)*0.18));   // 低洼处轻压暗
    if (WG_V34_LOOK){
      const r = Math.hypot(x, z);
      if (r < 13.5) tc.lerp(cd, 0.07*(1 - r/13.5));                          // 场心踩踏微暗，破纯色中心
    }
    cols[i*3] = tc.r; cols[i*3+1] = tc.g; cols[i*3+2] = tc.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  /* v34：flatShading 让 88×88 每个三角面各自法线，读成放射状扇形拼布。
     关掉后平滑法线+多频顶点色，地面连续且有起伏层次；回退保持原样。 */
  return new THREE.Mesh(geo, wgMat(0xffffff, { map: wgGroundTex(kind), vertexColors: true,
    flatShading: !WG_V34_LOOK }));
}

/* ==========================================================
   场景一 · 比武场（arena）：石砌圆台 + 战鼓 + 兵器架 + 大纛 + 栅栏 + 石灯 + 尘埃
   ========================================================== */
function wgSceneArena(){
  const g = new THREE.Group();
  g.add(wgGround('earth', { flat: 13.4, blend: 9.0 }));   // 无圆台：墨圈直接落在夯土地上
  wgV33Cobble(g, 2.4, 12.6, 74, 33017, 0xa89b7d, 0x8d8169);   // v33：场心踩踏碎石，破除大片单调土色
  const glows = [];
  for (const [ad, r] of [[45,13.6],[135,13.6],[225,13.6],[315,13.6]]){   // 石灯
    const a = ad*Math.PI/180, x = Math.cos(a)*r, z = Math.sin(a)*r;
    const L = wgStoneLamp(x, z);
    g.add(L); glows.push(L);
  }
  const flagTex = wgTex(['武'], { w: 110, h: 230, fs: 76, bg: '#e3d9bf', border: true });
  const flags = [];
  for (let i = 0; i < 6; i++){                                   // 旗幡
    const a = (i/6)*Math.PI*2 + 0.42, r = 13.4;
    const x = Math.cos(a)*r, z = Math.sin(a)*r;
    const P = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 5.4, 6), wgMat(0x6d6450));
    pole.position.y = 2.7; P.add(pole);
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 2.6),
                    new THREE.MeshLambertMaterial({ map: flagTex, side: THREE.DoubleSide }));
    cloth.position.set(0.62, 3.7, 0);
    if (i === 0) cloth.name = 'arena-flag';
    P.add(pole, cloth); P.position.set(x, 0, z); P.rotation.y = Math.atan2(-x, -z);
    wgV30Add(P, [
      wgV30X(wgV30Dot(0.12, 0x8a8266), 0, 5.50, 0),
      wgV30X(wgV30Rod(0.035, 1.2, 0x6d6450), 0.6, 5.05, 0, 0, 0, Math.PI/2),
      wgV30X(wgV30Plate(0.08, 0.56, 0.02, 0xa63a2c), 1.10, 4.78, 0.02, 0, 0, 0.08),
      wgV30X(wgV30Plate(0.07, 0.40, 0.02, 0x8d7f66), 1.08, 4.86, -0.03, 0, 0, -0.11)
    ]);
    /* v33：旗面竖向褶棱（不等距、深浅交替），保留原 Plane 与字贴图 */
    if (WG_V30_SCN){
      const fr = [], rndF = wgRng(900+i);
      for (const t of [0.14, 0.41, 0.73]) fr.push([0.62+(-0.5+t)*1.05, 3.7, 0.012,
        0, 0, (rndF()-0.5)*0.05, 0.05+rndF()*0.05, 2.3, 0.02]);
      wgV33Inst(P, 0xbcb299, fr);
    }
    g.add(P);
    flags.push({ m: cloth, ph: i*1.13 });
  }
  {                                                              // 大纛（台后）
    const P = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 10.5, 7), wgMat(0x6d6450));
    pole.position.y = 5.25; P.add(pole);
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 5.4),
                    new THREE.MeshLambertMaterial({ map: wgTex(['武'], { w: 320, h: 540, fs: 300, bg: '#e3d9bf', border: true }), side: THREE.DoubleSide }));
    cloth.position.set(1.7, 6.6, 0);
    P.add(pole, cloth); P.position.set(0, 0, -20.5); P.rotation.y = Math.PI;
    wgV30Add(P, [
      wgV30X(wgV30Dot(0.20, 0x8a8266), 0, 10.62, 0),
      wgV30X(wgV30Rod(0.055, 3.5, 0x6d6450), 1.75, 9.30, 0, 0, 0, Math.PI/2),
      wgV30X(wgV30Plate(0.13, 0.90, 0.03, 0xa63a2c), 3.36, 8.85, 0.03, 0, 0, 0.10),
      wgV30X(wgV30Plate(0.11, 0.64, 0.03, 0x8d7f66), 3.30, 8.98, -0.04, 0, 0, -0.12)
    ]);
    g.add(P);
    flags.push({ m: cloth, ph: 0.7 });
  }
  {                                                              // 战鼓一对
    const d1 = wgDrum(12.6, 6.8, 0, 1.0); d1.name = 'arena-drum';
    const d2 = wgDrum(-12.6, -6.8, 0, 1.0);
    g.add(d1, d2);
  }
  {                                                              // 兵器架
    const rack = wgWeaponRack(-14.6, 4.2, 0);
    rack.name = 'arena-rack';
    g.add(rack);
  }
  {                                                              // 栅栏（桩 + 双环栏）
    const postGeo = new THREE.BoxGeometry(0.16, 1.05, 0.16);
    postGeo.translate(0, 0.52, 0);
    const posts = new THREE.InstancedMesh(postGeo, wgMat(0x8a7a5e), 26);
    const d = new THREE.Object3D();
    for (let i = 0; i < 26; i++){
      const a = i/26*6.28;
      d.position.set(Math.cos(a)*19.6, 0, Math.sin(a)*19.6);
      d.rotation.y = -a; d.updateMatrix();
      posts.setMatrixAt(i, d.matrix);
    }
    posts.instanceMatrix.needsUpdate = true;
    g.add(posts);
    for (const yy of [0.55, 0.95]){
      const rail = new THREE.Mesh(new THREE.TorusGeometry(19.6, 0.055, 4, 64), wgMat(0x7b6749));
      rail.rotation.x = Math.PI/2; rail.position.y = yy; g.add(rail);
    }
  }
  /* v31：比武场中景木人桩一圈 —— 原场地除石灯/旗幡外中央全空，
     放大镜头下只剩光秃地面。补 8 根桩（桩身+横臂+础石），用实例化控制 draw call。 */
  if (WG_V30_SCN){
    const dummyNew = new THREE.Object3D();
    const dummyArm = new THREE.Object3D();
    const bodyG = new THREE.CylinderGeometry(0.14, 0.20, 1.85, 7); bodyG.translate(0, 1.11, 0);
    const armG  = new THREE.CylinderGeometry(0.075, 0.075, 0.92, 6);
    const baseG = new THREE.CylinderGeometry(0.34, 0.38, 0.16, 8); baseG.translate(0, 0.08, 0);
    const bodies = new THREE.InstancedMesh(bodyG, wgMat(0x6d5a3e), 8);
    const arms   = new THREE.InstancedMesh(armG,  wgMat(0x8a7a5e), 8);
    const bases  = new THREE.InstancedMesh(baseG, wgMat(0xb3ab98), 8);
    for (let i=0; i<8; i++){
      const a = (i/8)*6.28 + 0.39, rr = 16.7;
      const px = Math.cos(a)*rr, pz = Math.sin(a)*rr;
      dummyNew.position.set(px, 0, pz); dummyNew.rotation.y = -a; dummyNew.updateMatrix();
      bodies.setMatrixAt(i, dummyNew.matrix);
      bases.setMatrixAt(i, dummyNew.matrix);
      dummyArm.position.set(px, 1.52, pz); dummyArm.rotation.set(0, -a, Math.PI/2); dummyArm.updateMatrix();
      arms.setMatrixAt(i, dummyArm.matrix);
    }
    bodies.instanceMatrix.needsUpdate = true;
    arms.instanceMatrix.needsUpdate = true;
    bases.instanceMatrix.needsUpdate = true;
    g.add(bodies, arms, bases);
  }
  const motes = wgMotes({ n: 80, r: 24, h: 6, name: 'arena-motes' });   // 阳光尘埃
  g.add(motes.pts);
  return { g, anim(T, dt){
    for (const f of flags){
      f.m.rotation.y = Math.sin(T*1.6 + f.ph)*0.34;
      f.m.rotation.z = Math.sin(T*1.1 + f.ph)*0.10;
    }
    for (const L of glows){
      const base = WORLD.mood === 'night' ? 0.85 : 0.34;
      L.userData.glow.material.opacity = base*(0.8 + 0.2*Math.sin(T*6 + L.userData.ph));
    }
    motes.upd(T);
  } };
}

/* ==========================================================
   场景二 · 竹林（bamboo）：墨竹环绕 + 落叶飘零 + 地面落叶 + 石桌棋盘 + 萤火（夜）
   ========================================================== */
function wgSceneBamboo(){
  const g = new THREE.Group();
  g.add(wgGround('grass', { flat: 14.5, blend: 9.0, seed: 881122 }));
  wgV33Cobble(g, 4.0, 13.6, 52, 88199, 0x9b9a83, 0x7e8b6a);   // v33：场心碎石与苔点，草圈内不再是纯贴图
  const rnd = wgRng(424242);
  const stalkGeo = new THREE.CylinderGeometry(0.12, 0.16, 9.2, 6, 1);
  stalkGeo.translate(0, 4.6, 0);
  const leafGeo = new THREE.PlaneGeometry(2.1, 1.3);

  const spots = [];
  let guard = 0;
  while (spots.length < 240 && guard++ < 6000){
    const ang = rnd()*6.28;
    const near = spots.length < 96;                 // 近环粗竹贴场边，把擂台圈起来
    const r = near ? 15.2 + rnd()*9.5 : 16.5 + Math.sqrt(rnd())*38;
    const sc = near ? 1.05 + rnd()*0.45 : 0.78 + rnd()*0.55;
    spots.push([Math.cos(ang)*r, Math.sin(ang)*r, sc, rnd()*6.28]);
  }
  const n = spots.length;
  const stalks = new THREE.InstancedMesh(stalkGeo, wgMat(0x6e7c52, { map: wgBambooTex() }), n);
  stalks.name = 'bamboo-stalks';
  const col = new THREE.Color();
  for (let i = 0; i < n; i++){                                   // 每株竹色相微差
    col.setHSL(0.22 + rnd()*0.06, 0.26 + rnd()*0.14, 0.34 + rnd()*0.14);
    stalks.setColorAt(i, col);
  }
  stalks.instanceColor.needsUpdate = true;
  const leaves = new THREE.InstancedMesh(leafGeo,
      new THREE.MeshLambertMaterial({ map: wgLeafTex(true), side: THREE.DoubleSide, transparent: true, alphaTest: 0.32 }), n*3);
  leaves.name = 'bamboo-canopy';
  const dummy = new THREE.Object3D();
  for (let i = 0; i < n; i++){
    const [x, z, sc, ph] = spots[i];
    dummy.position.set(x, 0, z); dummy.rotation.set(0, ph, 0);
    dummy.scale.set(sc, sc*(0.9+rnd()*0.4), sc); dummy.updateMatrix();
    stalks.setMatrixAt(i, dummy.matrix);
    for (let k = 0; k < 3; k++){
      dummy.position.set(x + (rnd()-0.5)*1.4, 5.2*sc + k*1.55*sc, z + (rnd()-0.5)*1.4);
      dummy.rotation.set(0.2*(rnd()-0.5), ph + k*1.7, 0.24);
      dummy.scale.setScalar(sc*1.1); dummy.updateMatrix();
      leaves.setMatrixAt(i*3 + k, dummy.matrix);
    }
  }
  stalks.instanceMatrix.needsUpdate = true;
  leaves.instanceMatrix.needsUpdate = true;
  g.add(stalks, leaves);

  const fall = wgFallLeaves({ n: 90, area: 40, top: 11, name: 'bamboo-leaf-fall', seed: 1717 });
  g.add(fall.mesh);
  {                                                              // 地面落叶层
    const litGeo = new THREE.PlaneGeometry(0.5, 0.5);
    litGeo.rotateX(-Math.PI/2);
    const litter = new THREE.InstancedMesh(litGeo,
      new THREE.MeshLambertMaterial({ map: wgLeafTex(false), transparent: true, alphaTest: 0.4 }), 150);
    litter.name = 'bamboo-litter';
    for (let i = 0; i < 150; i++){
      const a = rnd()*6.28, r = 12 + Math.sqrt(rnd())*30;
      dummy.position.set(Math.cos(a)*r, 0.03 + rnd()*0.05, Math.sin(a)*r);
      dummy.rotation.set(0, rnd()*6.28, 0);
      dummy.scale.setScalar(0.7 + rnd()*0.7); dummy.updateMatrix();
      litter.setMatrixAt(i, dummy.matrix);
    }
    litter.instanceMatrix.needsUpdate = true;
    g.add(litter);
  }
  for (let i = 0; i < 6; i++){                                   // 景石 + 苔藓
    const a = rnd()*6.28, r = 15.5 + rnd()*6;
    const rock = new THREE.Group();
    for (let k = 0; k < 2; k++){
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.55 + rnd()*0.6, 7, 5), wgMat(0xa9a28c, { flatShading: true }));
      m.position.set((rnd()-0.5)*0.7, 0.2 + k*0.35, (rnd()-0.5)*0.7);
      m.scale.y = 0.55; rock.add(m);
    }
    const moss = new THREE.Mesh(new THREE.SphereGeometry(0.5, 7, 5), wgMat(0x7e9464, { flatShading: true }));
    moss.scale.set(1, 0.3, 1); moss.position.y = 0.55; rock.add(moss);
    rock.position.set(Math.cos(a)*r, 0.05, Math.sin(a)*r);
    rock.rotation.y = rnd()*3;
    g.add(rock);
  }
  g.add(wgStoneTable(-16.8, -9.8, 0.7, true));                    // 石桌 + 棋盘
  {                                                              // 野花点
    const bl = wgPointsSys(110, wgDotTex(246, 240, 220), { size: 0.16, op: 0.8 });
    bl.name = 'bamboo-blossoms';
    const pa = bl.geometry.attributes.position;
    for (let i = 0; i < 110; i++){
      const a = rnd()*6.28, r = 12 + Math.sqrt(rnd())*32;
      pa.setXYZ(i, Math.cos(a)*r, 0.12, Math.sin(a)*r);
    }
    pa.needsUpdate = true;
    g.add(bl);
  }
  const flies = wgFireflies({ n: 34, r: 30, name: 'bamboo-fireflies' });
  g.add(flies.pts);
  return { g, anim(T, dt){
    const d = dummy;
    for (let i = 0; i < spots.length; i++){
      const [x, z, sc, ph] = spots[i];
      const s = Math.sin(T*0.9 + ph)*0.030 + Math.sin(T*2.3 + ph*1.7)*0.012;
      d.position.set(x, 0, z);
      d.rotation.set(s*0.6, ph, s);
      d.scale.set(sc, sc*1.05, sc); d.updateMatrix();
      stalks.setMatrixAt(i, d.matrix);
    }
    stalks.instanceMatrix.needsUpdate = true;
    fall.upd(T, dt);
    flies.upd(T, dt);
  } };
}

/* ==========================================================
   场景三 · 客栈（inn）：两层木楼 + 回廊 + 马厩 + 灯笼串 + 炊烟 + 院墙酒缸
   ========================================================== */
function wgSceneInn(){
  const g = new THREE.Group();
  g.add(wgGround('brick', { flat: 15.0, blend: 9.0, seed: 77123 }));
  const woodT = wgWoodTex('#8b7355', 'rgba(70,52,34,.5)');
  const tileT = wgTileTex('#585e5f');
  const woodM = () => new THREE.MeshLambertMaterial({ map: woodT });
  const tileM = () => new THREE.MeshLambertMaterial({ map: tileT });
  const glows = [];

  const H = new THREE.Group();                                    // 客栈本体（一侧，面向场心）
  const b1 = new THREE.Mesh(new THREE.BoxGeometry(12.4, 5.2, 9.2), woodM()); b1.position.y = 2.6; H.add(b1);
  const b2 = new THREE.Mesh(new THREE.BoxGeometry(13.0, 4.2, 9.8), woodM()); b2.position.y = 7.3; H.add(b2);
  const e1 = new THREE.Mesh(new THREE.BoxGeometry(13.8, 0.3, 10.4), tileM()); e1.position.y = 5.4; H.add(e1);
  for (const s of [-1, 1]){                                       // 二层栏杆
    const r = new THREE.Mesh(new THREE.BoxGeometry(13.2, 0.12, 0.12), woodM());
    r.position.set(0, 6.0, s*4.95); H.add(r);
    for (let i = -5; i <= 5; i++){
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.7, 0.1), woodM());
      b.position.set(i*1.2, 5.7, s*4.95); H.add(b);
    }
  }
  wgTileRoof(H, 0, 0, 14.2, 6.6, 9.85, tileM());                 // 双坡瓦顶 + 翘角
  const door = new THREE.Mesh(new THREE.BoxGeometry(3.0, 3.4, 0.16), wgMat(0x3d3a30));
  door.position.set(0, 1.7, 4.66); H.add(door);
  for (const dx of [-1.55, 1.55]){                                // 门环
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.03, 5, 10), wgMat(0x8a8266));
    ring.position.set(dx, 1.8, 4.76); H.add(ring);
  }
  H.add(wgWindow(-4.2, 3.1, 4.66, 2.2, 1.9), wgWindow(4.2, 3.1, 4.66, 2.2, 1.9));   // 一层花窗
  H.add(wgWindow(-4.2, 7.6, 4.95, 2.0, 1.6), wgWindow(4.2, 7.6, 4.95, 2.0, 1.6));   // 二层花窗
  H.add(wgWindow(-6.6, 7.6, 0, 1.6, 1.4, -Math.PI/2), wgWindow(6.6, 7.6, 0, 1.6, 1.4, Math.PI/2)); // 侧窗
  for (const sx of [-1, 1]){                                      // 对联
    const cp = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 3.0),
                new THREE.MeshLambertMaterial({ map: wgTex(sx < 0 ? ['进','门','三','碗','酒'] : ['出','店','十','里','香'],
                  { w: 72, h: 300, fs: 52, bg: '#e3d9bf' }), side: THREE.DoubleSide }));
    cp.position.set(sx*2.15, 2.2, 4.72); H.add(cp);
  }
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.35),
                 new THREE.MeshLambertMaterial({ map: wgTex(['悦来客栈'], { w: 460, h: 135, fs: 66, border: true }) }));
  sign.position.set(0, 8.5, 4.98); H.add(sign);
  for (const lx of [-3.2, 3.2]){
    const L = wgLantern(lx, 4.9, 1.0, { glowOp: 0.5 });
    H.add(L); glows.push(L);
  }
  {                                                              // 烟囱（屋顶前侧，炊烟可见）
    const chim = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.8, 0.9), wgMat(0x7a7062));
    chim.position.set(4.2, 11.5, 2.2); H.add(chim);
    const chimCap = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.18, 1.1), wgMat(0x5d5350));
    chimCap.position.set(4.2, 12.5, 2.2); H.add(chimCap);
    var chimObj = chim;
  }
  wgV30Add(H, [
    wgV30X(wgV30Plate(0.34, 5.0, 0.34, 0x6f6250), -6.05, 2.6, 4.48),
    wgV30X(wgV30Plate(0.34, 5.0, 0.34, 0x6f6250), 6.05, 2.6, 4.48),
    wgV30X(wgV30Plate(3.5, 0.20, 0.22, 0x6f6250), 0, 3.55, 4.72),
    wgV30X(wgV30Plate(0.26, 0.20, 0.26, 0x5d5350), 3.62, 11.38, 2.10, 0, 0.3, 0),
    wgV30X(wgV30Plate(0.22, 0.16, 0.22, 0x8a8266), 3.95, 11.80, 2.28, 0, -0.2, 0)
  ]);
  /* v32：客栈两层木楼加立面骨架（H 局部坐标，正立面朝 +z）；用只在局部组里
     加条的写法，避免复用世界坐标 helper 的定位。 */
  if (WG_V30_SCN){
    const mkF=(x,y,z,ww,hh,dd,col)=>H.add(wgV30X(wgV30Plate(ww,hh,dd,col),x,y,z));
    for (const sx of [-1,1]) for (const sz of [-1,1]) mkF(sx*6.05, 2.6, sz*4.5, 0.22, 5.0, 0.22, 0x6f6250);
    for (const sz of [-1,1]){
      mkF(0, 5.05, sz*4.55, 12.4, 0.20, 0.16, 0x4f4638);
      mkF(0, 2.40, sz*4.55, 12.4, 0.14, 0.14, 0x6f6250);
    }
    for (const t of [0.30,0.70]) mkF(-6.2+t*12.4, 2.6, 4.58, 0.16, 4.7, 0.16, 0x6f6250);
    for (const sx of [-1,1]) for (const sz of [-1,1]) mkF(sx*6.4, 7.3, sz*4.8, 0.20, 4.0, 0.20, 0x635742);
    mkF(0, 9.25, 4.86, 13.0, 0.18, 0.16, 0x4f4638);
  }
  H.position.set(21, 0, 15.5);
  wgFaceOrigin(H, 21, 15.5);
  g.add(H);

  {                                                              // 回廊（院心一侧）
    const C = new THREE.Group();
    for (let i = 0; i < 5; i++) wgColumn(C, 6 + i*3, 10.5, 3.4, 0.16);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(14.6, 0.24, 0.24), wgMat(0x6f6250));
    beam.position.set(12, 3.72, 10.5); C.add(beam);
    for (const s of [-1, 1]){
      const rf = new THREE.Mesh(new THREE.BoxGeometry(14.6, 0.1, 0.1), woodM());
      rf.position.set(12, 3.05, 10.5 + s*0.75); C.add(rf);
    }
    wgTileRoof(C, 12, 10.5, 15.0, 2.2, 4.05, tileM());
    g.add(C);
  }
  {                                                              // 马厩 / 柴房
    const M = new THREE.Group();
    const w1 = new THREE.Mesh(new THREE.BoxGeometry(7.0, 3.6, 6.0), woodM()); w1.position.y = 1.8; M.add(w1);
    /* v32：柴房四面木骨架 */
    if (WG_V30_SCN){
      const mk=(x,y,z,ww,hh,dd,col)=>M.add(wgV30X(wgV30Plate(ww,hh,dd,col),x,y,z));
      for (const sx of [-1,1]) for (const sz of [-1,1]) mk(sx*3.45, 1.8, sz*2.95, 0.20, 3.5, 0.20, 0x6f6250);
      for (const sz of [-1,1]){ mk(0, 3.5, sz*3.0, 7.0, 0.18, 0.16, 0x4f4638); mk(0, 1.7, sz*3.0, 7.0, 0.12, 0.12, 0x6f6250); }
      mk(-1.9, 1.8, 3.02, 0.14, 3.4, 0.14, 0x6f6250); mk(1.9, 1.8, 3.02, 0.14, 3.4, 0.14, 0x6f6250);
    }
    const dr = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.6, 0.14), wgMat(0x2e2a22));
    dr.position.set(0, 1.3, 3.05); M.add(dr);
    wgTileRoof(M, 0, 0, 7.6, 6.4, 3.75, tileM());
    M.position.set(-20, 0, 16); wgFaceOrigin(M, -20, 16);
    g.add(M);
  }
  const hitch = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 1.5, 8), wgMat(0x6f5c44));
  hitch.position.set(-14.5, 0.75, 12.5); g.add(hitch);
  const hitchTop = new THREE.Mesh(new THREE.SphereGeometry(0.19, 7, 6), wgMat(0x8a7a5e));
  hitchTop.position.set(-14.5, 1.56, 12.5); g.add(hitchTop);

  for (let i = 0; i < 8; i++){                                    // 矮院墙 + 瓦帽
    const a = (i + 0.5)/8*6.283;
    const W = new THREE.Group();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(21.5, 1.05, 0.5), wgMat(0xb5ac92));
    wall.position.y = 0.52; W.add(wall);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(21.7, 0.14, 0.72), tileM());
    cap.position.y = 1.12; W.add(cap);
    /* v33：院墙砖缝 + 墙垛 + 墙根散石 —— 8 面纯色长条 → 有砌筑结构的土坯墙。
       全部挂在 W 局部坐标（随墙旋转），不等距，随机错位避免 8 面对称读成栅栏。 */
    if (WG_V30_SCN){
      const rndW = wgRng(5100+i), seam=[], merc=[], rubble=[];
      for (let j=0;j<11;j++){
        const x = -10.3 + j*2.05 + (rndW()-0.5)*0.55;
        seam.push([x, 0.52, 0.262, 0, 0, 0, 0.055, 0.86, 0.03]);
      }
      for (let j=0;j<3;j++){
        const x = -8.6 + j*8.3 + (rndW()-0.5)*1.6;
        merc.push([x, 1.28, 0, 0, 0, 0, 1.1, 0.22, 0.68]);
        for (let k=0;k<3;k++)
          rubble.push([x+(rndW()-0.5)*3.2, 0.06, 0.42+rndW()*0.5,
            0, rndW()*6.283, 0, 0.22+rndW()*0.3, 0.11+rndW()*0.1, 0.20+rndW()*0.3]);
      }
      wgV33Inst(W, 0x9a9179, seam);
      wgV33Inst(W, 0xb5ac92, merc);
      wgV33Inst(W, 0xa69d86, rubble);
    }
    W.position.set(Math.cos(a)*30, 0, Math.sin(a)*30);
    W.rotation.y = -a + Math.PI/2;
    g.add(W);
  }
  const bp = wgBannerPole(13.5, 8.2, 6.6, '酒', Math.PI*0.62, '#e6dcc0');   // 酒幌
  bp.m.name = 'inn-banner';
  g.add(bp.g);
  for (let i = 0; i < 3; i++) g.add(wgJar(14.2 + i*1.9, 10.4, 1.0));        // 酒缸三只
  g.add(wgJar(10.2, 13.6, 1.35));                                            // 大水缸
  g.add(wgFirewood(-8.5, 12.5, 0.4));                                        // 柴堆
  g.add(wgStoneTable(6.5, 18.5, -0.6, false));                               // 院内石桌

  const str = wgLanternString(6.5, 10.5, 18, 10.5, 3.95, 5, 0.5, 0.8, 'inn-lanterns');  // 灯笼串
  g.add(str.g);
  glows.push(...str.lant);

  const smoke = wgSmoke({ n: 40, name: 'inn-smoke', rise: 9, life: 8, size: 1.9,
    origin: (() => {                                    // 烟囱世界坐标（H 已定位）
      const v = new THREE.Vector3();
      chimObj.getWorldPosition(v);
      return [v.x, v.y + 1.0, v.z];
    })() });
  g.add(smoke.pts);

  return { g, anim(T, dt){
    bp.m.rotation.y = Math.sin(T*1.2)*0.30;
    for (const L of glows){
      const base = WORLD.mood === 'night' ? 0.85 : 0.36;
      L.userData.glow.material.opacity = base*(0.82 + 0.18*Math.sin(T*6 + L.userData.ph));
    }
    for (let i = 0; i < str.lant.length; i++){                 // 串灯轻摆
      const L = str.lant[i];
      L.rotation.z = Math.sin(T*1.1 + i*0.8)*0.07;
      L.rotation.x = Math.cos(T*0.9 + i*1.1)*0.05;
    }
    smoke.upd(dt);
  } };
}

/* ==========================================================
   场景四 · 街道（street）：石板广场 + 牌坊石狮 + 房屋布招 + 摊位茶汽 + 水井货车 + 路人
   ========================================================== */
function wgSceneStreet(){
  const g = new THREE.Group();
  g.add(wgGround('stone', { flat: 14.0, blend: 9.0, seed: 555111 }));
  const woodT = wgWoodTex('#8b7355', 'rgba(70,52,34,.5)');
  const tileT = wgTileTex('#585e5f');
  const woodM = () => new THREE.MeshLambertMaterial({ map: woodT });
  const tileM = () => new THREE.MeshLambertMaterial({ map: tileT });
  const glows = [];

  // 街道（沿 +z，从牌坊通向广场）—— 墨圈直接落在石板地上，无圆台
  const road = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.08, 22),
                new THREE.MeshLambertMaterial({ map: wgGroundTex('stone') }));
  road.position.set(0, -0.04, 25); g.add(road);
  /* v33：路面横向石板缝 + 两侧路缘石，把整条纯色 Box 切成石板街 */
  if (WG_V30_SCN){
    const rndR = wgRng(7712), seam=[], curb=[];
    for (let i=1;i<11;i++) seam.push([0, 0.006, 14.2 + i*2.05 + (rndR()-0.5)*0.35,
      0,0,0, 7.02, 0.02, 0.06+rndR()*0.05]);
    for (const sx of [-1,1]) for (let i=0;i<9;i++)
      curb.push([sx*3.62, 0.05, 14.5+i*2.5, 0,0,0, 0.16, 0.14, 2.1+rndR()*0.3]);
    wgV33Inst(g, 0x9a9182, seam);
    wgV33Inst(g, 0xb0a78f, curb);
  }

  {                                                              // 牌坊（街道北端）
    const P = new THREE.Group();
    for (const s of [-1, 1]){
      const pl = new THREE.Mesh(new THREE.BoxGeometry(0.62, 5.8, 0.62), wgMat(0x8d7a5c));
      pl.position.set(s*3.6, 2.9, 0); P.add(pl);
      const fs = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.3, 0.9), wgMat(0xb5ac92));
      fs.position.set(s*3.6, 0.15, 0); P.add(fs);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.78, 0.78), wgMat(0x6f6250));
    beam.position.y = 5.1; P.add(beam);
    const beam2 = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.3, 0.6), wgMat(0x5d5350));
    beam2.position.y = 5.72; P.add(beam2);
    const plaq = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.2),
                  new THREE.MeshLambertMaterial({ map: wgTex(['江湖'], { w: 360, h: 120, fs: 70, border: true }) }));
    plaq.position.set(0, 4.2, 0.42); P.add(plaq);
    const plaq2 = plaq.clone(); plaq2.position.z = -0.42; plaq2.rotation.y = Math.PI; P.add(plaq2);
    for (const s of [-1, 1]){
      const L = wgLantern(s*3.1, 0, 0.85, { glowOp: 0.5 });
      L.position.y = 6.1; P.add(L); glows.push(L);
    }
    /* v33：牌坊柱箍/束节 + 梁下斗拱替木，纯色柱梁 → 有结构的中式牌楼 */
    if (WG_V30_SCN){
      const collar=[], bracket=[];
      for (const s of [-1,1]){
        for (const yy of [1.15, 2.72, 4.35]) collar.push([s*3.6, yy, 0, 0,0,0, 0.72, 0.13, 0.72]);
        for (const dd of [-1,1]) bracket.push([s*2.55 + dd*0.35, 4.72, 0, 0,0, dd*0.42, 0.22, 0.85, 0.62]);
      }
      for (let i=0;i<4;i++) bracket.push([-3.0+i*2.0, 4.72, 0, 0,0,(i%2?0.38:-0.38), 0.75, 0.22, 0.60]);
      wgV33Inst(P, 0x6f6250, collar);
      wgV33Inst(P, 0x5d5140, bracket);
      wgV33Inst(P, 0xa69d86, [
        [0,4.2,0.44,0,0,0,3.75,0.07,0.05],[0,4.2,-0.44,0,0,0,3.75,0.07,0.05],
        [-1.88,4.2,0.44,0,0,0,0.07,1.28,0.05],[1.88,4.2,0.44,0,0,0,0.07,1.28,0.05]
      ]);
    }
    P.position.set(0, 0, 37); P.rotation.y = Math.PI; g.add(P);
    g.add(wgStoneLion(-4.4, 35.6, Math.PI + 0.5, 0.95), wgStoneLion(4.4, 35.6, Math.PI - 0.5, 0.95));
  }
  // 两侧房屋（木墙 + 瓦顶 + 花窗 + 布招）
  for (let i = 0; i < 3; i++){
    for (const s of [-1, 1]){
      const hz = 16 + i*8.4 + (s > 0 ? 2.2 : 0);
      const hh = 6.6 + (i%2)*1.1;
      const house = new THREE.Mesh(new THREE.BoxGeometry(9.5, hh, 7.2), woodM());
      house.position.set(s*10.6, hh/2, hz); g.add(house);
      wgTileRoof(g, s*10.6, hz, 10.2, 7.8, hh, tileM());
      const win = wgWindow(0, 0, 0, 1.5, 1.3);
      win.position.set(s*(10.6 - 3.62*s), 3.6, hz - 1.2);
      g.add(win);
      const dr = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.4, 0.12), wgMat(0x3d3a30));
      dr.position.set(s*(10.6 - 3.62*s), 1.2, hz + 2.6); g.add(dr);
      const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 2.6),
                    new THREE.MeshLambertMaterial({ map: wgClothTex(['#a63a2c', '#8d7f66', '#7a8b9a'][i], ['药', '铁', '当'][i],
                      { h: 260, fs: 150 }), side: THREE.DoubleSide }));
      cloth.position.set(s*(10.6 - 3.62*s) + 0.5, 4.2, hz + 2.7);
      g.add(cloth);
      const hx = s*10.6, fx = s*(10.6 - 3.62*s);
      wgV30Add(g, [
        wgV30X(wgV30Plate(0.24, hh-0.5, 0.24, 0x6f6250), hx - 4.3, hh/2, hz + 3.42),
        wgV30X(wgV30Plate(0.24, hh-0.5, 0.24, 0x6f6250), hx + 4.3, hh/2, hz + 3.42),
        wgV30X(wgV30Plate(2.0, 0.16, 0.18, 0x5d5350), fx, 2.66, hz + 3.48)
      ]);
      /* v32：整块木纹方盒 → 木构骨架立面 */
      wgV32HouseFrame(g, hx, hz, 9.5, hh, 7.2, -s, 0x6f6250, 0x4f4638);
    }
  }
  // 摊位 3（布篷 + 货摊 + 幌子）
  const stallCols = [0xa08c68, 0x8d7f66, 0xa63a2c];
  for (let i = 0; i < 3; i++){
    const z = 17.5 + i*6.2, off = (i%2 ? 1 : -1)*5.0;
    const S = new THREE.Group();
    const tbl = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.9, 2.0), woodM()); tbl.position.y = 0.45; S.add(tbl);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]){
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.4, 0.12), wgMat(0x7b6749));
      p.position.set(sx*1.6, 1.2, sz*0.9); S.add(p);
    }
    const cpy = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.14, 2.5), wgMat(stallCols[i]));
    cpy.position.y = 2.5; cpy.rotation.z = 0.05; S.add(cpy);
    /* v33：棚顶不等宽布条 + 长短不齐垂边，单块纯色板 → 布篷 */
    if (WG_V30_SCN){
      const rndC = wgRng(6100+i), strips=[], fringe=[];
      const base = new THREE.Color(stallCols[i]);
      const stripCol = base.clone().multiplyScalar(0.84).getHex();
      const fringeCol = base.clone().multiplyScalar(0.72).getHex();
      let x = -1.86;
      while (x < 1.72){
        const w = 0.32+rndC()*0.52;
        strips.push([x+w/2, 2.585, 0, 0,0,(rndC()-0.5)*0.03, w, 0.045, 2.42]);
        x += w + 0.02 + rndC()*0.06;
      }
      for (let k=0;k<10;k++){
        const fx = -1.78 + k*0.39 + (rndC()-0.5)*0.10;
        const fh = 0.20+rndC()*0.34;
        fringe.push([fx, 2.47-fh/2, (k%2?1.19:-1.19), 0,0,(rndC()-0.5)*0.13, 0.20, fh, 0.05]);
      }
      wgV33Inst(S, stripCol, strips);
      wgV33Inst(S, fringeCol, fringe);
    }
    const goods = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.36, 1.2), wgMat(0xd9cfb2));
    goods.position.y = 1.05; S.add(goods);
    for (const gx of [-0.7, 0, 0.7]){                            // 货堆
      const crate = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.3, 0.8), wgMat(0xc9b186));
      crate.position.set(gx, 1.38, (gx === 0 ? 0.1 : -0.1)); S.add(crate);
    }
    const flag2 = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.1),
                  new THREE.MeshLambertMaterial({ map: wgTex(['茶'], { w: 80, h: 110, fs: 56, bg: '#e6dcc0' }), side: THREE.DoubleSide }));
    flag2.position.set(1.7, 2.1, 0);
    if (i === 0) flag2.name = 'street-stall-sign';
    S.add(flag2);
    S.position.set(off, 0, z); S.rotation.y = off > 0 ? -0.35 : 0.35; g.add(S);
  }
  // 茶摊蒸腾（中间摊位）
  const steam = wgSmoke({ n: 26, name: 'street-steam',
    origin: [5.0*Math.cos(-0.35), 1.5, 17.5 + 5.0*Math.sin(-0.35)],
    rise: 2.6, life: 2.6, size: 1.1, gray: [0.92, 0.92, 0.9] });
  g.add(steam.pts);
  // 灯笼杆 + 同侧灯串
  const polePos = [];
  for (let i = 0; i < 4; i++){
    const z = 14.5 + i*6.4, off = (i%2 ? 1 : -1)*3.4;
    const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 4.6, 6), wgMat(0x6d6450));
    pl.position.set(off, 2.3, z); g.add(pl);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.1, 0.1), wgMat(0x6d6450));
    arm.position.set(off + (off > 0 ? 0.45 : -0.45), 4.4, z); g.add(arm);
    const L = wgLantern(off + (off > 0 ? 0.9 : -0.9), z, 0.95, { glowOp: 0.5 });
    g.add(L); glows.push(L);
    polePos.push([off, z]);
  }
  const strA = wgLanternString(-3.4, 14.5, -3.4, 27.3, 4.45, 4, 0.45, 0.7, 'street-lanterns-a');
  const strB = wgLanternString(3.4, 20.9, 3.4, 33.7, 4.45, 4, 0.45, 0.7, 'street-lanterns-b');
  g.add(strA.g, strB.g);
  glows.push(...strA.lant, ...strB.lant);

  const wellObj = wgWell(-7.5, 24, Math.PI);                      // 水井
  wellObj.name = 'street-well';
  g.add(wellObj);
  const cartObj = wgCart(9.5, 28, Math.PI*0.9);                   // 木货车
  cartObj.name = 'street-cart';
  g.add(cartObj);
  const figs = [wgFigure(5.5, 20, 1.0, 0x3d3a30, 0.4),            // 路人剪影
                wgFigure(-5.8, 23, 0.95, 0x4b463a, 1.7),
                wgFigure(6.4, 27.5, 1.05, 0x3d3a30, 2.9)];
  for (const f of figs) g.add(f);
  const trees = [[-14, 6.5, 1.0], [14, 6.5, 0.9]];
  for (const [tx, tz, ts] of trees) g.add(wgTree(tx, tz, ts));
  const fall = wgFallLeaves({ n: 34, area: 9, top: 5.5, name: 'street-leaf-fall', seed: 616,
                              srcs: [[-14, 6.5], [14, 6.5]] });
  g.add(fall.mesh);

  return { g, anim(T, dt){
    for (const L of glows){
      const base = WORLD.mood === 'night' ? 0.85 : 0.36;
      L.userData.glow.material.opacity = base*(0.82 + 0.18*Math.sin(T*6 + L.userData.ph));
    }
    for (const s of [strA, strB]) for (let i = 0; i < s.lant.length; i++){
      const L = s.lant[i];
      L.rotation.z = Math.sin(T*1.1 + i*0.8)*0.07;
      L.rotation.x = Math.cos(T*0.9 + i*1.1)*0.05;
    }
    for (let i = 0; i < figs.length; i++){                        // 行人微晃
      figs[i].rotation.z = Math.sin(T*0.8 + figs[i].userData.ph)*0.03;
      figs[i].position.y = Math.abs(Math.sin(T*1.6 + figs[i].userData.ph))*0.03;
    }
    steam.upd(dt);
    fall.upd(T, dt);
  } };
}

/* ==========================================================
   场景五 · 河中（river）：河湾 + 水纹涟漪 + 波光 + 拱桥 + 扁舟橹 + 垂柳 + 荷苇 + 鱼跃
   ========================================================== */
function wgSceneRiver(){
  const g = new THREE.Group();
  const WATER_Z = -31, WATER_W = 20;
  const WATER_X = 33, WATER_XW = 23;                                     // L 形弯河：横向再开一道
  g.add(wgGround('sand', { flat: 13.6, blend: 9.0, seed: 135724, noiseK: 0.32, cuts: [
    { axis:'z', at: WATER_Z, halfW: WATER_W*0.62, depth: 2.5 },
    { axis:'x', at: WATER_X, halfW: WATER_XW*0.5, depth: 2.5 } ] }));

  // 水面（长条，顶点波动 + 水纹贴图滚动）—— 纵横两道
  const waterTex = wgWaterTex();
  const waterMat = () => {
    const m = new THREE.MeshLambertMaterial({
      color: 0x5e7d78, map: waterTex, transparent: true, opacity: 0.94,
      flatShading: !WG_V34_LOOK });
    /* v49 水面墨线：波高/水纹等高线勾淡墨，与体素江湖同源；共享 uniform 可即时开关。 */
    m.onBeforeCompile = function(sh){
      sh.uniforms.uWgWaterInk = WG_V49_WATER_U;
      sh.vertexShader = sh.vertexShader.replace('#include <common>',
        '#include <common>\nvarying vec2 vWgUv;');
      sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvWgUv = uv;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>',
        '#include <common>\nuniform float uWgWaterInk;\nvarying vec2 vWgUv;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>', `{
        float wgB = abs(fract(vWgUv.y * 26.0 + sin(vWgUv.x * 18.0) * 0.35) - 0.5);
        float wgInk = smoothstep(0.085, 0.0, wgB) * uWgWaterInk;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.16, 0.15, 0.13), wgInk * 0.30);
      }
      #include <dithering_fragment>`);
    };
    m.customProgramCacheKey = function(){ return 'wgV49WaterInk'; };
    return m;
  };
  function waterStrip(horiz, at, width, len){
    const NW = horiz ? 90 : 8, ND = horiz ? 8 : 90;
    const wv = [], wuv = [], wi = [];
    for (let i = 0; i <= NW; i++){
      const t = i/NW;
      for (let j = 0; j <= ND; j++){
        const s = j/ND;
        if (horiz) wv.push(-110 + 220*t, 0, at + (s-0.5)*width);
        else       wv.push(at + (s-0.5)*width, 0, -110 + 220*t);
        wuv.push(t*9, s*1.6);
      }
    }
    for (let i = 0; i < NW; i++) for (let j = 0; j < ND; j++){
      const a = i*(ND+1)+j, b = a+1, c = a+ND+1, d = c+1;
      wi.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(wv, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(wuv, 2));
    geo.setIndex(wi); geo.computeVertexNormals();
    return { geo, base: Float32Array.from(wv) };
  }
  const wA = waterStrip(true,  WATER_Z, WATER_W,  220);
  const wB = waterStrip(false, WATER_X, WATER_XW, 220);
  const water = new THREE.Mesh(wA.geo, waterMat());
  water.name = 'river-water';
  water.position.y = -0.35; g.add(water);
  const water2 = new THREE.Mesh(wB.geo, waterMat());
  water2.name = 'river-water-2';
  water2.position.y = -0.35; g.add(water2);
  const wbase = wA.base, wbase2 = wB.base;

  const rip = wgRipples({ n: 9, y: -0.32, name: 'river-ripples' });
  g.add(rip.grp);
  const sparkle = wgSparkle({ n: 70, x0: -58, x1: 58, z0: WATER_Z - WATER_W*0.5 + 1.2,
                              z1: WATER_Z + WATER_W*0.5 - 1.2, y: -0.32, name: 'river-sparkle' });
  g.add(sparkle.pts);
  const sparkle2 = wgSparkle({ n: 46, x0: WATER_X - WATER_XW*0.5 + 1.2, x1: WATER_X + WATER_XW*0.5 - 1.2,
                               z0: -58, z1: 58, y: -0.32, name: 'river-sparkle-2' });
  g.add(sparkle2.pts);

  // 临水三步台阶（朝水一侧下河；无圆台，墨圈直接落在河滩上）
  for (let i = 0; i < 3; i++){
    const st = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.2, 0.95), wgMat(0xc8bda0));
    st.position.set(0, -0.06 - i*0.22, -11.4 - i*0.95); g.add(st);
    const st2 = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.2, 3.4), wgMat(0xc8bda0));
    st2.position.set(11.4 + i*0.95, -0.06 - i*0.22, 0); g.add(st2);   // 朝横河一侧
  }
  /* v33：石阶分块石缝，纯色长条 → 砌块台阶 */
  if (WG_V30_SCN){
    const seam=[];
    for (let i=0;i<3;i++){
      const yy = -0.06 - i*0.22, zz = -11.4 - i*0.95, xx = 11.4 + i*0.95;
      for (let k=1;k<4;k++){
        seam.push([-1.7+k*0.85, yy+0.11, zz, 0,0,0, 0.05, 0.03, 0.92]);
        seam.push([xx, yy+0.11, -1.5+k*0.85, 0,0,0, 0.92, 0.03, 0.05]);
      }
    }
    wgV33Inst(g, 0xa99f88, seam);
  }
  const glows = [];
  for (const s of [-1, 1]){
    const L = wgStoneLamp(s*12.6, 8.4, 0);
    g.add(L); glows.push(L);
  }

  // 拱桥（台后跨河，石板 + 栏柱头 + 桥匾；栏杆随拱）
  {
    const B = new THREE.Group();
    const SEG = 9, HALF = 9.5, cx = 0;
    for (let i = 0; i < SEG; i++){
      const t = (i+0.5)/SEG, z = WATER_Z + (t-0.5)*2*HALF;
      const y = -0.15 + Math.sin(Math.PI*t)*2.3;
      const sl = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.3, 2*HALF/SEG + 0.1),
                  new THREE.MeshLambertMaterial({ map: wgGroundTex('stone'), flatShading: true }));
      sl.position.set(cx, y - 0.12, z);
      sl.rotation.x = Math.cos(Math.PI*t)*0.42*(t > 0.5 ? -1 : 1)*-1;
      B.add(sl);
      for (const s of [-1, 1]){
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.9, 0.16), wgMat(0xa79b7e));
        post.position.set(cx + s*2.5, y + 0.4, z); B.add(post);
        const knob = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 5), wgMat(0xc2b9a0));
        knob.position.set(cx + s*2.5, y + 0.92, z); B.add(knob);
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 2*HALF/SEG + 0.14), wgMat(0xa79b7e));
        rail.position.set(cx + s*2.5, y + 0.78, z); B.add(rail);
      }
    }
    const plaque = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.6),
                  new THREE.MeshLambertMaterial({ map: wgTex(['枫桥'], { w: 150, h: 60, fs: 40, border: true }) }));
    plaque.position.set(0, 2.55, WATER_Z); B.add(plaque);
    g.add(B);
  }

  // 横河板桥（木面 + 栏柱）
  {
    const P = new THREE.Group();
    const deck2 = new THREE.Mesh(new THREE.BoxGeometry(WATER_XW + 1.2, 0.22, 3.2),
                  new THREE.MeshLambertMaterial({ map: wgWoodTex('#8b7355', 'rgba(70,52,34,.5)'), flatShading: true }));
    deck2.position.set(WATER_X, -0.08, 0); P.add(deck2);
    for (const sz of [-1.4, 1.4]) for (const dz of [-1.2, 0, 1.2]){
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.9, 0.12), wgMat(0x7b6749));
      post.position.set(WATER_X + sz, -0.55, dz); P.add(post);
    }
    for (const sz of [-1.4, 1.4]){
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 3.4), wgMat(0x6f5c44));
      rail.position.set(WATER_X + sz, -0.02, 0); P.add(rail);
    }
    /* v33：板桥横向板缝 + 桥墩短柱，24 米单块 Box → 分板木桥 */
    if (WG_V30_SCN){
      const rndB = wgRng(33117), seam=[], pier=[];
      for (let i=1;i<25;i++) seam.push([WATER_X-WATER_XW/2 + i*0.94 + (rndB()-0.5)*0.22,
        0.045, 0, 0,0,0, 0.06+rndB()*0.04, 0.03, 3.16]);
      for (const px of [WATER_X-8.5, WATER_X, WATER_X+8.5])
        pier.push([px, -0.95, 0, 0,0,0, 0.55, 1.4, 3.4]);
      wgV33Inst(P, 0x6f5c44, seam, null);
      wgV33Inst(P, 0x8a7a5e, pier, null);
    }
    P.name = 'river-plank-bridge';
    g.add(P);
  }

  // 扁舟 + 橹 + 渔灯
  const boat = new THREE.Group();
  boat.name = 'river-boat';
  const oarPivot = new THREE.Group();
  {
    const hull = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.42, 1.15), wgMat(0x6f5c44)); hull.position.y = 0.2;
    const h2 = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 3.4, 8, 1, false, 0, Math.PI), wgMat(0x5f4f3a));
    h2.rotation.z = Math.PI/2; h2.rotation.y = Math.PI/2; h2.position.y = 0.34;
    const cab = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 1.5, 8, 1, false, 0, Math.PI), wgMat(0x8d7c5c));
    cab.rotation.z = Math.PI/2; cab.position.set(-0.9, 0.42, 0);
    const man = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.24, 0.9, 6), wgMat(0x4b463a)); man.position.set(0.9, 0.85, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 8, 6), wgMat(0x3d3a30)); head.position.set(0.9, 1.42, 0);
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.26, 10), wgMat(0x9a8b66)); hat.position.set(0.9, 1.62, 0);
    const oar = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 2.8), wgMat(0x8b7355));
    oar.position.set(0, 0, -1.35);
    oarPivot.position.set(1.3, 0.62, 0.1);
    oarPivot.add(oar);
    const lampGlow = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6),
      new THREE.MeshBasicMaterial({ map: wgGlowTex(255, 200, 120), transparent: true, opacity: 0.5,
        depthWrite: false, blending: THREE.AdditiveBlending }));
    lampGlow.position.set(-1.5, 1.1, 0);
    const lampBody = new THREE.Mesh(new THREE.SphereGeometry(0.12, 7, 6),
      new THREE.MeshLambertMaterial({ color: 0xffd9a0, emissive: 0x7a5a20, emissiveIntensity: 0.9 }));
    lampBody.position.set(-1.5, 1.1, 0);
    /* v33：船舷板 + 船肋，单 Box 船身 → 有舷线的木船 */
    if (WG_V30_SCN){
      const rndS = wgRng(4408), rail=[], rib=[];
      for (const sz of [-1,1]) rail.push([0, 0.40, sz*0.56, 0,0,0, 3.55, 0.07, 0.06]);
      for (let k=0;k<5;k++)
        rib.push([-1.6+k*0.82, 0.28, 0, 0,0,(rndS()-0.5)*0.06, 0.055, 0.46, 1.18]);
      rail.push([1.78, 0.30, 0, 0,0,-0.42, 0.06, 0.5, 1.0]);   // 船头斜切板
      wgV33Inst(boat, 0x8b7355, rail);
      wgV33Inst(boat, 0x5f4f3a, rib);
    }
    boat.add(hull, h2, cab, man, head, hat, oarPivot, lampGlow, lampBody);
    boat.userData.lampGlow = lampGlow;
    boat.position.set(-24, -0.25, WATER_Z - 4);
    boat.rotation.y = 0.35;
    g.add(boat);
  }

  // 垂柳（水岸，柳条摇摆）
  const willows = [];
  for (const [bx, bz] of [[-34, WATER_Z + WATER_W*0.62 + 2.2], [22, WATER_Z + WATER_W*0.62 + 2.2],
                           [38, WATER_Z + WATER_W*0.62 + 2.2], [19.5, 17.5], [45.5, -7]]){
    const W = new THREE.Group();
    const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.46, 4.2, 7), wgMat(0x7a6a4e)); tr.position.y = 2.1; W.add(tr);
    const rnd = wgRng(Math.abs(bx)*13 + 5);
    for (let k = 0; k < 3; k++){
      const a = rnd()*6.28;
      const br = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 1.8, 5), wgMat(0x7a6a4e));
      br.position.set(Math.cos(a)*0.7, 3.6, Math.sin(a)*0.7);
      br.rotation.z = Math.cos(a)*0.5; br.rotation.x = -Math.sin(a)*0.5;
      W.add(br);
    }
    const strands = [];
    for (let i = 0; i < 14; i++){
      const a = rnd()*6.28, r = 0.7 + rnd()*1.7;
      const strand = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.075, 3.4 + rnd()*1.6, 4), wgMat(0x8fa173));
      strand.position.set(Math.cos(a)*r, 3.2 - (1.2 + rnd()*0.6), Math.sin(a)*r);
      strand.rotation.z = (rnd()-0.5)*0.34; strand.rotation.x = (rnd()-0.5)*0.34;
      strand.userData.bz = strand.rotation.z; strand.userData.bx = strand.rotation.x;
      W.add(strand);
      strands.push({ m: strand, ph: rnd()*6.28 });
    }
    W.position.set(bx, -0.12, bz);
    g.add(W);
    willows.push(strands);
  }
  // 荷叶 + 荷花（浅水）
  const lotusLeafGeo = new THREE.PlaneGeometry(1.15, 1.15);
  lotusLeafGeo.rotateX(-Math.PI/2);
  const lotusMat = new THREE.MeshLambertMaterial({ map: wgLotusTex(), transparent: true, side: THREE.DoubleSide });
  const pads = [];
  const rndL = wgRng(2468);
  for (let i = 0; i < 8; i++){
    const a = rndL()*6.28, r = 8 + rndL()*10;
    const pad = new THREE.Mesh(lotusLeafGeo, lotusMat);
    pad.position.set(Math.cos(a)*r, -0.30, WATER_Z + (rndL()-0.5)*13);
    pad.rotation.y = rndL()*6.28;
    pad.scale.setScalar(0.8 + rndL()*0.6);
    g.add(pad); pads.push({ m: pad, ph: rndL()*6.28 });
  }
  for (let i = 0; i < 6; i++){                                       // 横河荷叶
    const pad = new THREE.Mesh(lotusLeafGeo, lotusMat);
    pad.position.set(WATER_X + (rndL()-0.5)*14, -0.30, -34 + rndL()*68);
    pad.rotation.y = rndL()*6.28;
    pad.scale.setScalar(0.8 + rndL()*0.6);
    g.add(pad); pads.push({ m: pad, ph: rndL()*6.28 });
  }
  for (let i = 0; i < 3; i++){
    const a = rndL()*6.28, r = 8 + rndL()*10;
    const F = new THREE.Group();
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.55, 5), wgMat(0x6f8a58));
    stem.position.y = 0.27; F.add(stem);
    for (let k = 0; k < 6; k++){
      const pt = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.42),
                  new THREE.MeshLambertMaterial({ color: 0xe8a8b4, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }));
      pt.position.y = 0.6;
      pt.rotation.y = k/6*6.28; pt.rotation.x = -0.3;
      F.add(pt);
    }
    const heart = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 5), wgMat(0xe8d68a));
    heart.position.y = 0.58; F.add(heart);
    F.position.set(Math.cos(a)*r, -0.28, WATER_Z + (rndL()-0.5)*13);
    F.scale.setScalar(0.9 + rndL()*0.4);
    g.add(F); pads.push({ m: F, ph: rndL()*6.28 });
  }
  // 芦苇（两岸 + 横河两堤，扎在湿岸）
  const reeds = wgReeds({ n: 70, name: 'river-reeds', seed: 909, y: -0.30, spots: [
    [-38, -19.8], [-20, -19.8], [0, -19.8], [20, -19.8], [38, -19.8],
    [-30, -42.6], [-10, -42.6], [12, -42.6], [34, -42.6],
    [19.6, -30], [19.6, -8], [19.6, 12], [19.6, 30],
    [46.4, -26], [46.4, -2], [46.4, 20], [46.4, 38]
  ] });
  g.add(reeds.mesh);
  // 鹅卵石岸
  {
    const pebGeo = new THREE.SphereGeometry(0.22, 6, 5);
    pebGeo.scale(1, 0.6, 1);
    const pebs = new THREE.InstancedMesh(pebGeo, wgMat(0xb0a88f, { flatShading: true }), 42);
    const d = new THREE.Object3D();
    const rndP = wgRng(7788);
    for (let i = 0; i < 42; i++){
      const x = -38 + rndP()*76;
      d.position.set(x, -0.28, -19.2 + (rndP()-0.5)*2.2);
      d.rotation.y = rndP()*3; d.scale.setScalar(0.6 + rndP()*0.8);
      d.updateMatrix(); pebs.setMatrixAt(i, d.matrix);
    }
    pebs.instanceMatrix.needsUpdate = true;
    g.add(pebs);
  }
  // 浅滩泡沫
  {
    const foam = wgPointsSys(40, wgDotTex(255, 255, 252), { size: 0.3, op: 0.6 });
    foam.name = 'river-foam';
    const pa = foam.geometry.attributes.position;
    const rndF = wgRng(3355);
    for (let i = 0; i < 40; i++)
      pa.setXYZ(i, -40 + rndF()*80, -0.30, -19.4 + (rndF()-0.5)*1.4);
    pa.needsUpdate = true;
    g.add(foam);
  }
  // 远帆
  const sailG = new THREE.Group();
  {
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 4.2, 5), wgMat(0x6f5c44));
    mast.position.y = 2.1; sailG.add(mast);
    const sail = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 3.4),
                  new THREE.MeshLambertMaterial({ color: 0xe6dcc0, side: THREE.DoubleSide, transparent: true, opacity: 0.92 }));
    sail.position.set(0.2, 2.2, 0); sail.rotation.y = 0.3; sailG.add(sail);
    const hull2 = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.3, 0.6), wgMat(0x6f5c44));
    hull2.position.y = 0.15; sailG.add(hull2);
    sailG.position.set(58, -0.25, WATER_Z);
    sailG.rotation.y = -0.5;
    g.add(sailG);
  }
  // 鱼跃（偶发，抛物线 + 落水涟漪）
  const fishGeo = new THREE.SphereGeometry(0.22, 8, 6);
  fishGeo.scale(1.8, 0.7, 0.7);
  const fish = new THREE.Mesh(fishGeo, wgMat(0x6f7f74));
  fish.name = 'river-fish';
  fish.visible = false;
  g.add(fish);
  let fishT = 5 + Math.random()*4, fishOn = false, fishK = 0, fishX = 0, fishZ = 0;

  return { g, anim(T, dt){
    const wave = (geo, base) => {
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++){
        const x = base[i*3], z = base[i*3+2];
        p.setY(i, Math.sin(x*0.30 + T*1.7)*0.055 + Math.cos(z*0.52 - T*1.2)*0.045);
      }
      p.needsUpdate = true;
    };
    wave(water.geometry, wbase);
    wave(water2.geometry, wbase2);
    waterTex.offset.y -= dt*0.06;
    waterTex.offset.x += dt*0.02;
    rip.upd(dt);
    sparkle.upd(T); sparkle2.upd(T);
    boat.position.y = -0.25 + Math.sin(T*0.9)*0.09;
    boat.rotation.z = Math.sin(T*0.75)*0.045;
    oarPivot.rotation.x = Math.sin(T*0.85)*0.55;
    boat.userData.lampGlow.material.opacity = (WORLD.mood === 'night' ? 0.9 : 0.3)*(0.85 + 0.15*Math.sin(T*5));
    for (const strands of willows) for (const s of strands){
      s.m.rotation.z = s.m.userData.bz + Math.sin(T*0.9 + s.ph)*0.10;
      s.m.rotation.x = s.m.userData.bx + Math.cos(T*0.8 + s.ph)*0.08;
    }
    for (const pd of pads)
      pd.m.position.y = -0.30 + Math.sin(T*0.8 + pd.ph)*0.02;
    reeds.upd(T);
    sailG.position.x += dt*0.35;
    if (sailG.position.x > 14) sailG.position.x = -100;
    // 偶发环境涟漪（两道河）
    if (Math.random() < dt*0.8){
      if (Math.random() < 0.55)
        rip.spawn(-30 + Math.random()*60, WATER_Z + (Math.random()-0.5)*14, 1.6 + Math.random()*1.6);
      else
        rip.spawn(WATER_X + (Math.random()-0.5)*16, -40 + Math.random()*80, 1.6 + Math.random()*1.6);
    }
    // 舟尾尾迹
    if (Math.random() < dt*0.9){
      const sx = -24 + Math.cos(boat.rotation.y)*2.0, sz = WATER_Z - 4 + Math.sin(boat.rotation.y)*2.0;
      rip.spawn(sx, sz, 1.4, 2.2);
    }
    // 鱼跃（两道河都可能）
    fishT -= dt;
    if (!fishOn && fishT <= 0){
      fishOn = true; fishK = 0;
      if (Math.random() < 0.55){
        fishX = -26 + Math.random()*52;
        fishZ = WATER_Z + (Math.random()-0.5)*13;
      } else {
        fishX = WATER_X + (Math.random()-0.5)*15;
        fishZ = -34 + Math.random()*68;
      }
    }
    if (fishOn){
      fishK += dt/0.95;
      if (fishK >= 1){
        fishOn = false; fish.visible = false;
        fishT = 6 + Math.random()*6;
        rip.spawn(fishX, fishZ, 2.2, 1.4);
      } else {
        fish.visible = true;
        fish.position.set(fishX, -0.35 + Math.sin(Math.PI*fishK)*0.85, fishZ + fishK*1.6);
        fish.rotation.z = Math.cos(Math.PI*fishK)*0.9;
      }
    }
    for (const L of glows){
      const base = WORLD.mood === 'night' ? 0.85 : 0.34;
      L.userData.glow.material.opacity = base*(0.8 + 0.2*Math.sin(T*6 + L.userData.ph));
    }
  } };
}

/* ==========================================================
   共享：远山（双层次 + 松林 + 瀑布）/ 云海 / 飞鸟 / 落花 / 雨 / 雪
   ========================================================== */
/* v34 · 水墨山脊剪影纹理：起伏轮廓 + 底部浓、顶部淡，读成层叠远山而非硬锥。 */
let _v34RidgeTex = null;
function wgV34RidgeTex(){
  if (_v34RidgeTex) return _v34RidgeTex;
  const W = 512, H = 128, c = wgCV(W, H), g = c.getContext('2d'), rnd = wgRng(618);
  g.clearRect(0, 0, W, H);
  const pts = [];
  for (let x = 0; x <= W; x += 8){
    const y = H*0.60
      - (Math.sin(x*0.021)*0.30 + Math.sin(x*0.047 + 1.3)*0.17 + Math.sin(x*0.009 + 0.5)*0.34)*H
      - rnd()*H*0.05;
    pts.push([x, y]);
  }
  g.beginPath(); g.moveTo(0, H);
  for (const p of pts) g.lineTo(p[0], p[1]);
  g.lineTo(W, H); g.closePath();
  const gr = g.createLinearGradient(0, H*0.28, 0, H);
  gr.addColorStop(0, 'rgba(96,104,98,0.06)');
  gr.addColorStop(0.52, 'rgba(84,92,86,0.48)');
  gr.addColorStop(1, 'rgba(72,80,76,0.82)');
  g.fillStyle = gr; g.fill();
  _v34RidgeTex = wgDone(c, 1);
  return _v34RidgeTex;
}
function wgFar(){
  const g = new THREE.Group();
  const rnd = wgRng(31415);
  let fallMt = null;
  for (let ring = 0; ring < 2; ring++){
    const cnt = ring ? 8 : 11;
    for (let i = 0; i < cnt; i++){
      const a = (i/cnt)*6.28 + rnd()*0.35 + ring*0.2;
      const r = (ring ? 74 : 96) + rnd()*40;
      const h = (ring ? 12 : 16) + rnd()*30, rad = (ring ? 18 : 22) + rnd()*22;
      /* v31：原 5 边尖锥在天上读成锯齿三角。改 9 边 + 双段高度，山顶削平
         并轻微起伏，配合雾化明度，读成层叠远山剪影。位置/半径不变。 */
      /* v34：原锥体高瘦，读成锯齿尖三角；压高增宽成缓丘，轮廓更接近水墨远山。
         rnd() 调用次数保持不变，松林/瀑布位置不受影响。 */
      const hh = WG_V34_LOOK ? h*0.60 : h;
      const rr = WG_V34_LOOK ? rad*1.62 : rad;
      const mg = new THREE.ConeGeometry(rr, hh, WG_V34_LOOK ? 12 : 9, 2);
      const mp = mg.attributes.position;
      for (let v=0; v<mp.count; v++){
        if (mp.getY(v) > hh*0.30) mp.setY(v, mp.getY(v) - hh*(0.05 + 0.05*Math.sin(v*2.1 + i)));
      }
      mp.needsUpdate = true; mg.computeVertexNormals();
      const m = new THREE.Mesh(mg,
                  wgMat(ring ? 0x838b7e : (i%2 ? 0x9fa492 : 0x8b9084), { flatShading: true }));
      m.position.set(Math.cos(a)*r, -2 + hh/2, Math.sin(a)*r);
      m.rotation.y = rnd()*3;
      /* v34b：锥体无论怎么压高都还是三角轮廓（实机就是锯齿山）。
         直接隐藏，天际线交给下面多层水墨山脊剪影；回退则恢复锥体。 */
      m.visible = !WG_V34_LOOK;
      g.add(m);
      if (ring === 1){
        if (i === 2) fallMt = { a, r, h, rad };
        if (i % 2 === 0){                                        // 松林剪影
          for (let k = 0; k < 4; k++){
            const pa = a + (rnd()-0.5)*0.06, pr = r - (WG_V34_LOOK ? rad*1.62 : rad)*0.55;
            const pine = new THREE.Mesh(new THREE.ConeGeometry(1.6 + rnd()*1.2, 3.4 + rnd()*2.2, 6),
                          wgMat(0x5e665c, { flatShading: true }));
            pine.position.set(Math.cos(pa)*pr, 0.4 + (3.4 + 2.2)/2, Math.sin(pa)*pr);
            g.add(pine);
          }
        }
      }
    }
  }
  if (fallMt){                                                   // 瀑布 + 水雾
    const fx = Math.cos(fallMt.a)*(fallMt.r - fallMt.rad*(WG_V34_LOOK ? 1.62 : 1)*0.28);
    const fz = Math.sin(fallMt.a)*(fallMt.r - fallMt.rad*(WG_V34_LOOK ? 1.62 : 1)*0.28);
    const H2 = fallMt.h*(WG_V34_LOOK ? 0.38 : 0.62);
    const wf = new THREE.Mesh(new THREE.PlaneGeometry(1.7, H2),
      new THREE.MeshBasicMaterial({ map: wgFallTex(), transparent: true, opacity: 0.75, depthWrite: false }));
    wf.position.set(fx, -2 + H2*0.42, fz);
    wf.rotation.y = Math.atan2(-fx, -fz);
    g.add(wf);
    WORLD.parts.fall = wf;
    const mist = new THREE.Mesh(new THREE.PlaneGeometry(6, 2.4),
      new THREE.MeshBasicMaterial({ map: wgMistTex(), transparent: true, opacity: 0.5, depthWrite: false }));
    mist.position.set(fx, 0.4, fz);
    mist.rotation.y = wf.rotation.y;
    g.add(mist);
  }
  if (WG_V34_LOOK){
    /* 8 个方向环绕的水墨山脊剪影：补锥体之间的空隙，让天际线连续起伏。
       用 BasicMaterial + 不写深度，贴在天穹前、锥体后，只 +8 calls。 */
    const rt = wgV34RidgeTex();
    for (let i = 0; i < 12; i++){
      const a = (i/12)*6.283 + 0.13, r = 100 + (i % 3)*11;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(96 + (i%2)*18, 24 + (i%3)*5),
        new THREE.MeshBasicMaterial({ map: rt, transparent: true,
          opacity: i % 3 === 0 ? 0.46 : (i % 3 === 1 ? 0.34 : 0.24),
          depthWrite: false, fog: false, side: THREE.DoubleSide }));
      m.position.set(Math.cos(a)*r, 5 + (i % 3)*2.2, Math.sin(a)*r);
      m.rotation.y = -a + Math.PI/2;
      m.userData.noInk = true;
      g.add(m);
    }
    /* 第二层更远更淡的山脊，压在第一层缝隙后，形成浓淡纵深 */
    for (let i = 0; i < 10; i++){
      const a = (i/10)*6.283 + 0.31, r = 128 + (i % 2)*9;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(112, 20),
        new THREE.MeshBasicMaterial({ map: rt, transparent: true,
          opacity: 0.18, depthWrite: false, fog: false, side: THREE.DoubleSide }));
      m.position.set(Math.cos(a)*r, 9 + (i % 2)*2, Math.sin(a)*r);
      m.rotation.y = -a + Math.PI/2;
      m.userData.noInk = true;
      g.add(m);
    }
  }
  const mistTex = wgMistTex();
  const mists = [];
  for (let i = 0; i < 9; i++){
    const a = (i/9)*6.28 + rnd();
    const r = 62 + rnd()*46;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(70 + rnd()*50, 12 + rnd()*10),
                new THREE.MeshBasicMaterial({ map: mistTex, transparent: true, opacity: 0.5, depthWrite: false }));
    m.position.set(Math.cos(a)*r, 5 + rnd()*16, Math.sin(a)*r);
    m.rotation.y = -a + Math.PI/2;
    g.add(m);
    mists.push({ m, a, r, sp: 0.008 + rnd()*0.012, ph: rnd()*6.28 });
  }
  WORLD.parts.mists = mists;
  return g;
}
function wgSky(){
  const g = new THREE.Group();
  const rnd = wgRng(999);
  const birds = [];
  for (let i = 0; i < 7; i++){
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(
      [-0.9,0,0,  0,0.26,0,   0,0.26,0,  0.9,0,0], 3));
    const b = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x3f3b30, transparent: true, opacity: 0.62 }));
    const a = (i/7)*6.28, r = 34 + (i%3)*14;
    b.position.set(Math.cos(a)*r, 16 + (i%4)*5, Math.sin(a)*r);
    g.add(b);
    birds.push({ b, a, r, y: 16 + (i%4)*5, sp: 0.06 + (i%3)*0.03, ph: i });
  }
  WORLD.parts.birds = birds;
  const cloudTex = wgCloudTex();                                  // 高云
  const clouds = [];
  for (let i = 0; i < 6; i++){
    const a = rnd()*6.28, r = 80 + rnd()*70;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(
                WG_V34_LOOK ? 92 + rnd()*54 : 70 + rnd()*60,
                WG_V34_LOOK ? 9 + rnd()*7 : 22 + rnd()*16),
                new THREE.MeshBasicMaterial({ map: cloudTex, transparent: true,
                  opacity: WG_V34_LOOK ? 0.17 : 0.32, depthWrite: false }));
    m.position.set(Math.cos(a)*r, 44 + rnd()*18, Math.sin(a)*r);
    m.rotation.y = -a + Math.PI/2;
    g.add(m);
    clouds.push({ m, a, r, sp: 0.004 + rnd()*0.006 });
  }
  WORLD.parts.clouds = clouds;
  const N = 240, pos = new Float32Array(N*3);
  const rnd2 = wgRng(999);
  const seeds = [];
  for (let i = 0; i < N; i++){
    const a = rnd2()*6.28, r = 12 + rnd2()*46;
    const x = Math.cos(a)*r, z = Math.sin(a)*r, y = 1 + rnd2()*16;
    pos[i*3] = x; pos[i*3+1] = y; pos[i*3+2] = z;
    seeds.push({ ph: rnd2()*6.28, sp: 0.5 + rnd2()*0.7, sw: 0.6 + rnd2()*0.9 });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({
    size: 0.5, map: wgPetalTex(), transparent: true, opacity: 0.85, depthWrite: false, color: 0xffffff }));
  g.add(pts);
  WORLD.parts.petals = { pts, seeds };
  return g;
}
/* 水墨天穹：渐变天幕（天顶沉 → 地平线亮），免雾，按时辰染色 */
function wgSkyDome(){
  const W2 = 160, H2 = 96, c = wgCV(W2, H2), g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, H2);
  gr.addColorStop(0.00, '#66727e');     // 天顶
  gr.addColorStop(0.40, '#a2a496');
  gr.addColorStop(0.70, '#cbc4ad');
  gr.addColorStop(1.00, '#e9e0c9');     // 地平线（与雾色衔接）
  g.fillStyle = gr; g.fillRect(0, 0, W2, H2);
  const rnd = wgRng(7788);
  for (let i = 0; i < 22; i++){         // 淡云絮
    const x = rnd()*W2, y = rnd()*H2*0.55, r = 7 + rnd()*20;
    const rg = g.createRadialGradient(x, y, 1, x, y, r);
    rg.addColorStop(0, 'rgba(255,253,244,0.10)');
    rg.addColorStop(1, 'rgba(255,253,244,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 6.29); g.fill();
  }
  const tex = wgDone(c, 1);
  const m = new THREE.Mesh(new THREE.SphereGeometry(398, 24, 16),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false }));
  m.name = 'sky-dome';
  return m;
}
function wgWeather(){
  const g = new THREE.Group();
  // ---- 雨：近/远两层，近粗长亮、远细短暗；雨丝随风倾斜并带阵风，拒绝匀速垂直线 ----
  const rainLayers = [];
  const rainCfg = [
    { n: 340, box: 26, h: 18, lenMin: 1.5, lenMax: 2.4, spMin: 23, spMax: 31, col: 0xbcd4e0, op: 0.72 },  // 近：亮雨丝
    { n: 520, box: 46, h: 26, lenMin: 0.7, lenMax: 1.3, spMin: 20, spMax: 26, col: 0x718a99, op: 0.45 }   // 远
  ];
  for (const cfg of rainCfg){
    const rnd = wgRng(4321 + cfg.n);
    const pos = new Float32Array(cfg.n*6);
    const drops = [];
    for (let i = 0; i < cfg.n; i++){
      const x = (rnd()-0.5)*cfg.box*2, y = rnd()*cfg.h, z = (rnd()-0.5)*cfg.box*2;
      const len = cfg.lenMin + rnd()*(cfg.lenMax-cfg.lenMin);
      const sp = cfg.spMin + rnd()*(cfg.spMax-cfg.spMin);
      drops.push({ x, z, sp, len, y, wid: 0.72 + rnd()*0.60 });
      pos[i*6] = x; pos[i*6+1] = y; pos[i*6+2] = z;
      pos[i*6+3] = x; pos[i*6+4] = y-len; pos[i*6+5] = z;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    let mesh;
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
    }
    mesh.visible = false; g.add(mesh);
    if (!WG_V76_ON) rainLayers.push({ mesh, n: cfg.n, h: cfg.h, box: cfg.box, drops, quad:false });
  }
  WORLD.parts.rain = { layers: rainLayers };
  // ---- 雨落地涟漪：扩散水圈 pool，仅雨天在镜头前地面触发 ----
  const rings = [];
  const ringGeo = new THREE.RingGeometry(0.82, 1.0, 22);
  for (let i = 0; i < 26; i++){
    const m = new THREE.Mesh(ringGeo, WG_V76_ON ? wgV77RingMat(0xcfd8de) : new THREE.MeshBasicMaterial({
      color: 0xcfd8de, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI/2; m.position.y = 0.06; m.visible = false; m.scale.setScalar(0.001);
    g.add(m);
    rings.push({ mesh: m, age: 0, life: 0.8, maxR: 0.5, on: false });
  }
  WORLD.parts.splash = { rings, next: 0, acc: 0 };
  // ---- 低空雨雾：雨天弥漫的水汽，压近地面、柔化远景 ----
  const rmTex = wgMistTex();
  const rainMist = [];
  for (let i = 0; i < 3; i++){
    const m = new THREE.Mesh(new THREE.PlaneGeometry(60+i*20, 7+i*2),
      new THREE.MeshBasicMaterial({ map: rmTex, transparent: true, opacity: 0, depthWrite: false }));
    m.position.set((i-1)*8, 2.2+i*1.4, -6 - i*6);
    m.visible = false; g.add(m);
    rainMist.push(m);
  }
  WORLD.parts.rainMist = rainMist;
  // ---- 雪：三层（近大远小），雪花纹理，自然摇摆飘落 + 风漂移 ----
  const snowTex = wgSnowTex();
  const snowLayers = [];
  const snowCfg = [
    { n: 130, box: 24, size: 0.92, op: 0.84 },   // v77：放大雪晶让六角形可见
    { n: 220, box: 40, size: 0.60, op: 0.72 },
    { n: 300, box: 58, size: 0.38, op: 0.58 }
  ];
  for (const cfg of snowCfg){
    const rnd = wgRng(1717 + cfg.n);
    const pos = new Float32Array(cfg.n*3);
    const flakes = [];
    for (let i = 0; i < cfg.n; i++){
      const x = (rnd()-0.5)*cfg.box*2, y = rnd()*24, z = (rnd()-0.5)*cfg.box*2;
      pos[i*3] = x; pos[i*3+1] = y; pos[i*3+2] = z;
      flakes.push({ x, z, sp: 1.2 + rnd()*1.6, ph: rnd()*6.28, sw: 0.5 + rnd()*0.9 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const snowMat = new THREE.PointsMaterial({
      size: cfg.size, map: snowTex, transparent: true, opacity: cfg.op, depthWrite: false, color: 0xffffff });
    if (WG_V76_ON) wgV77SnowDress(snowMat);
    const pts = new THREE.Points(geo, snowMat);
    pts.visible = false; g.add(pts);
    snowLayers.push({ pts, n: cfg.n, box: cfg.box, flakes });
  }
  WORLD.parts.snow = { layers: snowLayers };
  wgV49ApplyFx();
  wgV53ShadowApply();
  return g;
}

/* ==========================================================
   场景注册 / 切换 / 每回合随机
   ========================================================== */
const WG_SCENES = {
  arena:  wgSceneArena,
  bamboo: wgSceneBamboo,
  inn:    wgSceneInn,
  street: wgSceneStreet,
  river:  wgSceneRiver
};
const WG_SCENE_NAMES = [null, 'bamboo', 'arena', 'inn', 'street', 'river'];   // 与设置面板 seg 索引一致
const WG_SCENE_LABEL = { bamboo:'竹 林', arena:'比 武 场', inn:'客 栈', street:'街 道', river:'河 中' };

/* 墨阶：场景构建后统一压深 Lambert 材质（把粉白提回墨色），
   自发光 / 叠加混合 / 点云雾气不压 —— 保持灯火与空气的亮。 */
const WG_INK = 0.80;
/* v34 · 全场景接地影：此前只有角色有一张 0.28 淡影，所有道具完全没影子 →
   整场像贴纸浮在地面上。这里在场景构建后扫描贴地、有体积的道具，用一张
   InstancedMesh 批量铺柔影（每场景仅 +1 draw call）。地面/水面/薄片/远景自动排除，
   中心相近的部件合并，避免一栋房子叠出十几张影。 */
let _v34ShadowTex = null;
function wgV34ShadowTex(){
  if (!_v34ShadowTex){
    const c = wgCV(64, 64), g = c.getContext('2d');
    const rg = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    rg.addColorStop(0, 'rgba(255,255,255,0.92)');
    rg.addColorStop(0.42, 'rgba(255,255,255,0.54)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
    _v34ShadowTex = wgDone(c, 1);
  }
  return _v34ShadowTex;
}
function wgV34Shadows(g){
  if (!WG_V34_LOOK || !g) return null;
  try { g.updateMatrixWorld(true); } catch(e){ return null; }
  const boxes = [], bb = new THREE.Box3();
  g.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || o.userData.v34NoShadow) return;
    const m = o.material;
    if (m && (m.transparent || (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.01))) return;
    try { bb.setFromObject(o); } catch(e){ return; }
    if (bb.isEmpty()) return;
    const w = bb.max.x - bb.min.x, d = bb.max.z - bb.min.z, h = bb.max.y - bb.min.y;
    if (w > 16 || d > 16 || w < 0.35 || d < 0.35) return;    // 排除地面/水面/大平面/过细线
    if (h < 0.5 || h > 12) return;                            // 只给有体积的道具投影
    if (bb.min.y > 0.7 || bb.min.y < -0.6) return;            // 贴地物件
    boxes.push([(bb.min.x + bb.max.x)/2, (bb.min.z + bb.max.z)/2, w, d]);
  });
  if (!boxes.length) return null;
  // 中心相近的部件合并成一张影（房屋盒体+木构柱、石灯各段等）
  const uniq = [];
  for (const b of boxes){
    let merged = false;
    for (const u of uniq){
      if (Math.hypot(b[0]-u[0], b[1]-u[1]) < Math.max(b[2], u[2])*0.45){
        u[2] = Math.max(u[2], b[2]); u[3] = Math.max(u[3], b[3]); merged = true; break;
      }
    }
    if (!merged) uniq.push(b.slice());
  }
  const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: 0x322d24, map: wgV34ShadowTex(), transparent: true,
      opacity: 0.38, depthWrite: false, side: THREE.DoubleSide }), uniq.length);
  const o = new THREE.Object3D();
  for (let i = 0; i < uniq.length; i++){
    const b = uniq[i];
    o.position.set(b[0], 0.042 + (i % 3)*0.001, b[1]);
    o.rotation.set(-Math.PI/2, 0, (i*1.37) % 6.28);
    o.scale.set(b[2]*1.45, b[3]*1.45, 1);
    o.updateMatrix(); im.setMatrixAt(i, o.matrix);
  }
  im.instanceMatrix.needsUpdate = true;
  im.renderOrder = 1;
  im.userData.noInk = true;
  g.add(im);
  return im;
}
/* ==========================================================
   v76 场景物品着色器 + 程序化细节贴图（与全屏画风完全独立）
   只给场景里的物品材质（地面/石/木/瓦/布/竹叶/纸/水）注入手绘质感：
   纸纤维颗粒、木纹、石纹苔点、叶脉透光、织纹、水波雨圈、UV 墨边。
   原画风下也能看到；七款全屏画风只是叠在其上的后处理。?scene=0 整体回退。
   ========================================================== */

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
varying vec3  vWgSn;
`;
const WG_V76_VB = `
vWgSuv = uv;
vec4 wgSwp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  wgSwp = instanceMatrix * wgSwp;
#endif
vWgSpos = (modelMatrix * wgSwp).xyz;
vWgSn = normalize(mat3(modelMatrix) * normal);   // 自带世界法线：flatShading 材质没有内置 vNormal
#if WG_SCENE_KIND == 4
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
#endif
`;
const WG_V76_FP = `
uniform sampler2D uWgSceneDetail;
uniform float uWgSceneTime;
uniform float uWgSceneRain;
uniform vec2  uWgSceneWind;
#ifdef WG_V78_TEX
uniform sampler2D uWgSceneAlbedo;
uniform sampler2D uWgSceneNormal;
#endif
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
  #ifdef WG_V78_TEX
    vec3 wgA = texture2D(uWgSceneAlbedo, wgAtlas).rgb;
    vec3 wgNm = texture2D(uWgSceneNormal, wgAtlas).rgb * 2.0 - 1.0;
    wgC = mix(wgC, wgC * (0.55 + 1.05 * wgA), 0.55);
    wgC *= 0.92 + 0.14 * wgNm.z + 0.08 * (wgNm.x + wgNm.y);
  #endif

  #if WG_SCENE_KIND == 1
    float wgG = sin(vWgSuv.x * 54.0 + wgN * 7.0 + vWgSpos.y * 1.2);
    wgC *= 0.88 + 0.17 * wgG + 0.06 * wgD.r;
    wgC = mix(wgC, wgC * vec3(0.72, 0.66, 0.58), smoothstep(0.78, 0.98, wgD.r) * 0.26);
  #elif WG_SCENE_KIND == 2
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
    wgC *= 0.91 + 0.16 * wgD.g;
  #elif WG_SCENE_KIND == 5
    float wgWeave = sin(vWgSuv.x * 160.0) * sin(vWgSuv.y * 160.0);
    wgC *= 0.95 + 0.05 * wgWeave + 0.06 * wgD.b;
  #elif WG_SCENE_KIND == 6
    wgC *= 0.93 + 0.12 * wgD.r + 0.04 * wgFine;
  #elif WG_SCENE_KIND == 7
    float wgWave = sin(vWgSpos.x * 2.4 + uWgSceneTime * 1.7 + sin(vWgSpos.z * 1.3) * 2.0);
    float wgLine = smoothstep(0.84, 1.0, sin(vWgSpos.x * 3.1 + vWgSpos.z * 1.7 + uWgSceneTime * 2.6));
    vec2 wgRq = fract(vWgSpos.xz * 0.083) - 0.5;
    float wgRing = sin(length(wgRq) * 32.0 - uWgSceneTime * 3.4);
    wgC *= 0.92 + 0.07 * wgWave + 0.12 * wgLine + 0.10 * uWgSceneRain * wgRing;
    wgC += vec3(0.10, 0.13, 0.12) * wgLine * 0.55;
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
      if (WG_V78_ON){ wgV78Textures(); sh.uniforms.uWgSceneAlbedo = WG_V78_U.atlas; sh.uniforms.uWgSceneNormal = WG_V78_U.normal; }
      const def = '#define WG_SCENE_KIND ' + (WG_V76_KIND[kind] || 0) + '\n' + (WG_V78_ON ? '#define WG_V78_TEX 1\n' : '');
      sh.vertexShader = def + WG_V76_VP + sh.vertexShader;
      sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n' + WG_V76_VB);
      sh.fragmentShader = def + WG_V76_FP + sh.fragmentShader;
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>',
        '#include <map_fragment>\n' + WG_V76_FB);
    };
    m.customProgramCacheKey = function(){
      return 'v76-' + kind + '|' + (WG_V78_ON ? 'v78tex|' : '') + ((prevKey && prevKey.call(this)) || '');
    };
    n++;
    WG_V76_STAT.kinds[kind] = (WG_V76_STAT.kinds[kind] || 0) + 1;
  });
  WG_V76_STAT.dressed += n;
  return n;
}
/* ==========================================================
   v79 —— 场景精致水墨渲染（自写 GLSL，不引入任何外部物件）
   ① 草叶：恒弧长弯曲，阵风 + 角色尾流；片元算反射与背光透光、叶脉淡出。
   ② 河面：多波顶点位移 + 墨分五色 + 风向皴笔水纹 + 雨圈，不画海、不加鲸。
   ③ 雨落水面：雨圈沿波面起伏、扩散消散，与河面共用波函数。
   ④ 可平铺反照率 / 法线贴图：四象限程序化生成，注入全部场景物品材质。
   ⑤ 材质层统一精致化：轮廓勾墨、墨分五色、宣纸纤维晕染。
   与七款全屏画风完全独立。?pbr=0 只回退本层，?scene=0 连 v76/v77 一起回退。
   ========================================================== */
const WG_V78_ON = (()=>{ try { return WG_V76_ON && !/[?&]pbr=0/.test(location.search); } catch(_){ return true; } })();
const WG_V78_U = {
  time: WG_V77_U.time, wind: WG_V77_U.wind, rain: WG_V77_U.rain,
  wakeA:   { value: new THREE.Vector4(0, 0, 0, 0) },
  wakeB:   { value: new THREE.Vector4(0, 0, 0, 0) },
  camPos:  { value: new THREE.Vector3() },
  sunDir:  { value: new THREE.Vector3(-0.52, 0.78, 0.34) },
  sky:     { value: new THREE.Color(0xa9c6c4) },
  deep:    { value: new THREE.Color(0x27575c) },
  atlas:   { value: null },
  normal:  { value: null }
};
const WG_V78_STAT = { tex:0, water:0, ripples:0, grass:0, frames:0 };

/* 四张可平铺贴图共用一张 512² 图集：土 / 岩 / 木 / 叶，各 256²。
   反照率写入 RGB，高度差算出的切线空间法线写入另一张同尺寸图集。 */
function wgV78Textures(){
  if (WG_V78_U.atlas.value) return;
  const S = 512, Q = 256;
  const alb = new Uint8Array(S*S*4), nrm = new Uint8Array(S*S*4), H = new Float32Array(S*S);
  const wrap = (v)=>((v % Q) + Q) % Q;
  function hash(x, y, k){
    let v = Math.sin(x*127.1 + y*311.7 + k*74.7) * 43758.5453;
    return v - Math.floor(v);
  }
  function noise(x, y, k){
    const xi = Math.floor(x), yi = Math.floor(y), fx = x-xi, fy = y-yi;
    const ux = fx*fx*(3-2*fx), uy = fy*fy*(3-2*fy);
    const a = hash(wrap(xi), wrap(yi), k), b = hash(wrap(xi+1), wrap(yi), k);
    const c = hash(wrap(xi), wrap(yi+1), k), d = hash(wrap(xi+1), wrap(yi+1), k);
    return (a+(b-a)*ux) + ((c+(d-c)*ux)-(a+(b-a)*ux))*uy;
  }
  function fbm(x, y, k){
    return noise(x,y,k)*0.56 + noise(x*2.03,y*2.03,k+3)*0.28 + noise(x*4.11,y*4.11,k+7)*0.16;
  }
  for (let y=0; y<S; y++) for (let x=0; x<S; x++){
    const qx = x & 255, qy = y & 255;
    const kind = (y>=Q ? 2 : 0) + (x>=Q ? 1 : 0);
    const n = fbm(qx*0.052, qy*0.052, 11), fine = fbm(qx*0.23, qy*0.23, 29);
    let r, g, b, h;
    if (kind === 0){                       // 土 / 草：皴笔 + 砂粒
      const cun = Math.sin(qy*0.20 + n*7.0 + Math.sin(qx*0.06)*2.0);
      const grit = fine > 0.70 ? 1 : 0;
      r = 150 + 62*n - 16*cun + grit*18;
      g = 148 + 58*n + 12*cun + grit*12;
      b = 122 + 46*n - 9*cun;
      h = n*0.72 + fine*0.28 + cun*0.05;
    } else if (kind === 1){                // 岩：裂纹 + 苔斑
      const crack = 1 - Math.min(1, Math.abs(fbm(qx*0.041, qy*0.041, 53) - 0.50)*11);
      const moss = fbm(qx*0.028+9.0, qy*0.028-4.0, 71) > 0.62 ? 1 : 0;
      r = 146 + 54*n - 44*crack - moss*22;
      g = 142 + 52*n - 40*crack + moss*18;
      b = 126 + 44*n - 34*crack - moss*16;
      h = n*0.65 + fine*0.35 - crack*0.30;
    } else if (kind === 2){                // 木：年轮 + 纤维
      const ring = Math.sin(qy*0.16 + fbm(qx*0.018, qy*0.018, 83)*5.5);
      const fiber = Math.sin(qx*0.72 + n*3.0);
      r = 150 + 42*n + 18*ring + 7*fiber;
      g = 124 + 34*n + 13*ring + 5*fiber;
      b =  90 + 26*n + 9*ring;
      h = n*0.45 + ring*0.35 + fiber*0.08;
    } else {                               // 叶：主脉 + 侧脉 + 透光斑
      const main = 1 - Math.min(1, Math.abs(qx-128)/6);
      const side = Math.max(0, Math.sin(qy*0.19 + Math.abs(qx-128)*0.14)) * (1-Math.abs(qx-128)/128);
      const glow = fine > 0.66 ? 1 : 0;
      r = 126 + 40*n + 30*side + glow*22;
      g = 146 + 46*n + 26*side + main*24 + glow*26;
      b = 100 + 34*n + 10*side + glow*12;
      h = n*0.40 + side*0.25 + main*0.22;
    }
    const i = (y*S+x)*4;
    alb[i] = Math.max(0, Math.min(255, r)); alb[i+1] = Math.max(0, Math.min(255, g));
    alb[i+2] = Math.max(0, Math.min(255, b)); alb[i+3] = 255;
    H[y*S+x] = h;
  }
  for (let y=0; y<S; y++) for (let x=0; x<S; x++){
    const lx = (x - 1 + S) % S, rx = (x + 1) % S, uy = (y - 1 + S) % S, dy = (y + 1) % S;
    const dx = (H[y*S+rx] - H[y*S+lx]) * 1.8;
    const dz = (H[dy*S+x] - H[uy*S+x]) * 1.8;
    const inv = 1/Math.sqrt(dx*dx + dz*dz + 1);
    const i = (y*S+x)*4;
    nrm[i]   = 128 + 126*(-dx*inv);
    nrm[i+1] = 128 + 126*(-dz*inv);
    nrm[i+2] = 128 + 126*inv;
    nrm[i+3] = 255;
  }
  const mk = (data, srgb) => {
    const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true; t.needsUpdate = true;
    if (srgb && THREE.sRGBEncoding) t.encoding = THREE.sRGBEncoding;
    return t;
  };
  WG_V78_U.atlas.value = mk(alb, true);
  WG_V78_U.normal.value = mk(nrm, false);
  WG_V78_STAT.tex = S;
}

/* 河面细波：Gerstner 位移 + 解析法线；雨圈顶点查询与水面顶点使用同一函数。 */
const WG_V78_WAVE_GLSL = `
void wg78AddWave(vec2 dir, float k, float amp, float om, float ph, vec2 xz, float t,
                 inout vec3 disp, inout vec2 slope, inout float ny){
  float a = k * dot(dir, xz) - om * t + ph;
  float s = sin(a), c = cos(a);
  disp.xz += dir * (amp * 0.34 * c);
  disp.y  += amp * s;
  slope   += dir * (k * amp * c);
  ny      += k * amp * s;
}
vec3 wg78Swell(vec2 xz, float t, out vec3 nrm){
  vec3 d = vec3(0.0); vec2 sl = vec2(0.0); float ny = 0.0;
  wg78AddWave(normalize(vec2( 0.36, 0.93)), 0.56, 0.42, 1.42, 0.0, xz, t, d, sl, ny);
  wg78AddWave(normalize(vec2( 0.71, 0.52)), 0.94, 0.27, 1.84, 1.7, xz, t, d, sl, ny);
  wg78AddWave(normalize(vec2(-0.28, 0.96)), 1.63, 0.17, 2.43, 3.1, xz, t, d, sl, ny);
  wg78AddWave(normalize(vec2( 0.91,-0.38)), 2.61, 0.075, 3.10, 5.4, xz, t, d, sl, ny);
  wg78AddWave(normalize(vec2(-0.74,-0.62)), 4.05, 0.045, 4.02, 2.2, xz, t, d, sl, ny);
  nrm = normalize(vec3(-sl.x, 1.0 - clamp(ny * 0.28, -0.65, 0.65), -sl.y));
  return d;
}
float wg78WaveH(vec2 xz, float t){ vec3 n; return wg78Swell(xz, t, n).y; }
float wg78Hash21(vec2 p){
  vec3 q = fract(p.xyx * vec3(0.1031, 0.11369, 0.13787));
  q += dot(q, q.yzx + 19.19);
  return fract((q.x + q.y) * q.z);
}
`;

function wgV78WaterMat(){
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

function wgV78WaterGeo(bb){
  const dx = bb.max.x - bb.min.x, dz = bb.max.z - bb.min.z;
  const horiz = dx > dz;
  const long = Math.max(8, horiz ? dx : dz), wide = Math.max(4, horiz ? dz : dx);
  const nx = Math.min(260, Math.max(28, Math.round(long/1.15)));
  const nz = Math.min(56,  Math.max(18, Math.round(wide/0.8)));
  const pos = [], uv = [], idx = [];
  for (let i=0; i<=nx; i++) for (let j=0; j<=nz; j++){
    const x = horiz ? bb.min.x + dx*i/nx : bb.min.x + dx*j/nz;
    const z = horiz ? bb.min.z + dz*j/nz : bb.min.z + dz*i/nx;
    pos.push(x, 0, z); uv.push(i/nx*9, j/nz*2.4);
  }
  for (let i=0; i<nx; i++) for (let j=0; j<nz; j++){
    const a = i*(nz+1)+j, b = a+1, c = a+nz+1, d = c+1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return { geo:g, horiz:horiz, bb:bb };
}

/* 雨滴撞河面：网格化雨柱，落点水圈跟随当地波高/法线倾斜，逐渐扩散淡出。 */
function wgV78RainRipples(bb, horiz){
  const dx = bb.max.x - bb.min.x, dz = bb.max.z - bb.min.z;
  const gx = horiz ? 34 : 10, gz = horiz ? 10 : 34;
  const n = gx*gz, centers = new Float32Array(n*2);
  for (let j=0; j<gz; j++) for (let i=0; i<gx; i++){
    const k = (j*gx+i)*2;
    centers[k]   = bb.min.x + dx*(i+0.5)/gx;
    centers[k+1] = bb.min.z + dz*(j+0.5)/gz;
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 1,-1,0, -1,1,0, 1,1,0], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 1,0, 0,1, 1,1], 2));
  geo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(centers, 2));
  geo.setIndex([0,1,2, 2,1,3]);
  geo.instanceCount = n;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime:WG_V78_U.time, uRain:WG_V78_U.rain, uWind:WG_V78_U.wind },
    vertexShader: `
      ${WG_V78_WAVE_GLSL}
      attribute vec2 aCenter;
      uniform float uTime;
      varying vec2 vUv; varying float vAge;
      void main(){
        vUv = uv;
        float seed = wg78Hash21(aCenter);
        float age = fract(uTime * mix(0.52, 1.05, seed) + seed*3.17);
        vAge = age;
        vec2 c = aCenter + vec2(mix(-0.9, 0.9, wg78Hash21(aCenter+2.3)), mix(-0.9, 0.9, wg78Hash21(aCenter+5.7)));
        vec3 n; float h = wg78WaveH(c, uTime);
        vec3 n2; wg78Swell(c, uTime, n2); n = n2;
        float r = 0.06 + age * 1.05;
        vec2 off = position.xy * r;
        vec3 p = vec3(c.x + off.x, h + 0.055 - dot(n.xz, off) / max(n.y, 0.25), c.y + off.y);
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      uniform float uRain;
      varying vec2 vUv; varying float vAge;
      void main(){
        float r = length(vUv * 2.0 - 1.0);
        float edge = max(fwidth(r), 0.025);
        float rim = 1.0 - smoothstep(0.02, 0.075 + edge, abs(r - 0.78));
        float inner = (1.0 - smoothstep(0.02, 0.07 + edge, abs(r - 0.46))) * smoothstep(0.16, 0.55, vAge);
        float flash = (1.0 - smoothstep(0.05, 0.45, r)) * (1.0 - smoothstep(0.0, 0.25, vAge));
        float a = (rim*0.72 + inner*0.25 + flash*0.65) * (1.0 - smoothstep(0.68, 1.0, vAge)) * uRain;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vec3(0.78, 0.88, 0.88), a * 0.72);
      }`,
    transparent:true, depthWrite:false, side:THREE.DoubleSide, extensions:{ derivatives:true }
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'v78-rain-ripples';
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;
  return mesh;
}

/* v80：草只长在该长的地方——按场景地貌写死可用地块。
   擂台夯土、客栈砖地、街道石板不长草；竹林草地在场外成疏密不一的草丛；
   河滩只在两道水面的岸坡上长芦苇/岸草，水里和场心不长。
   草丛用「斑块中心 + 局部散布」生成，密度随斑块大小变化，不再是均匀整圈。 */
const WG_V80_GRASS = { scene:'arena', count:0, patches:0 };
function wgV80Blades(rnd, patches, allow){
  const roots = [];
  for (const p of patches){
    for (let i=0; i<p.n; i++){
      const a = rnd()*6.2831853, rr = Math.sqrt(rnd());
      const x = p.x + Math.cos(a)*rr*p.rx, z = p.z + Math.sin(a)*rr*p.rz;
      if (allow && !allow(x,z)) continue;
      roots.push([x, 0.02, z]);
    }
  }
  return roots;
}
function wgV80GrassRoots(name, rnd){
  if (name === 'arena'){
    const patches = [];
    for (let i=0; i<9; i++){
      const a = i/9*6.2831853 + 0.37, r = 17.4 + 0.9*Math.sin(i*2.1);
      patches.push({ x:Math.cos(a)*r, z:Math.sin(a)*r, rx:1.5, rz:1.25, n:14 + (i%3)*5 });
    }
    return wgV80Blades(rnd, patches, (x,z)=>{
      const r = Math.hypot(x,z);
      return r >= 14.5 && r <= 21;                 // 场心夯土/碎石区不长草
    });
  }
  if (name === 'bamboo'){
    const patches = [];
    for (let i=0; i<15; i++){
      const a = i/15*6.2831853 + 0.20*Math.sin(i*1.7), r = 15.4 + (i%4)*2.6 + rnd()*1.6;
      patches.push({ x:Math.cos(a)*r, z:Math.sin(a)*r, rx:2.0+rnd()*1.4, rz:1.6+rnd()*1.2,
                     n:42 + ((i*7)%30) });
    }
    return wgV80Blades(rnd, patches, (x,z)=>{
      const r = Math.hypot(x,z);
      return r >= 13.8 && r <= 30 && Math.hypot(x+16.8, z+9.8) > 2.5;   // 避场心碎石与石桌
    });
  }
  if (name === 'inn'){
    const spots = [[0,29],[16,26],[-12,29],[-30,3],[-15,-26],[14,-27]];
    const patches = spots.map(([x,z],i)=>({ x, z, rx:1.7, rz:1.5, n:12 + (i%5)*3 }));
    return wgV80Blades(rnd, patches, (x,z)=>{
      const r = Math.hypot(x,z);
      return r >= 26 && r <= 32;                   // 仅院墙墙根缝里零星几丛
    });
  }
  if (name === 'street'){
    return [];                                     // 石板街面不长草
  }
  if (name === 'river'){
    const patches = [];
    // 横河两岸：跳过桥与纵河交汇段，成段成丛，不是一条连续草带
    for (const x of [-60,-46,-32,-18,-8,10,50,64]) for (const side of [-1,1])
      patches.push({ x, z:-31 + side*14.5, rx:3.2, rz:1.8, n:52 + ((Math.abs(x|0))%19) });
    // 纵河两岸：跳过横河交汇段与板桥位置
    for (const z of [-65,-52,-14,-8,12,26,42,58]) for (const side of [-1,1])
      patches.push({ x:33 + side*14.2, z, rx:1.8, rz:3.2, n:44 + ((Math.abs(z|0))%17) });
    return wgV80Blades(rnd, patches, (x,z)=>{
      const r = Math.hypot(x,z);
      if (r < 13.6) return false;                  // 河滩场心不长
      if (Math.abs(z+31) < 12.6 || Math.abs(x-33) < 11.8) return false;  // 水面不长
      if (Math.abs(x) < 4.6 && Math.abs(z+31) < 18) return false;        // 石拱桥
      if (Math.abs(z) < 3.2 && Math.abs(x-33) < 15) return false;        // 板桥
      return true;
    });
  }
  return [];
}
/* 草叶：根固定在地面，弯曲前后弧长不变；阵风 + 两名角色移动形成的尾涡。 */
function wgV78GrassField(sceneName){
  const rnd = wgRng(778812);
  const roots = wgV80GrassRoots(sceneName, rnd);
  WG_V80_GRASS.scene = sceneName;
  WG_V80_GRASS.count = roots.length;
  WG_V80_GRASS.patches = (sceneName === 'street') ? 0 :
    (sceneName === 'arena' ? 9 : sceneName === 'bamboo' ? 15 : sceneName === 'inn' ? 6 : 32);
  if (!roots.length) return null;
  const n = roots.length, segs = 5;
  const pos = [], idx = [], seed = new Float32Array(n*4), root = new Float32Array(n*3);
  for (let i=0; i<segs; i++){
    const t = i/segs;
    pos.push(-1,t,0, 1,t,0);
  }
  pos.push(0,1,0);
  for (let i=0; i<segs-1; i++){
    const a = i*2;
    idx.push(a,a+1,a+2, a+1,a+3,a+2);
  }
  const last = (segs-1)*2;
  idx.push(last,last+1,last+2);
  for (let i=0; i<n; i++){
    seed[i*4] = rnd(); seed[i*4+1] = rnd(); seed[i*4+2] = rnd(); seed[i*4+3] = rnd();
    root[i*3] = roots[i][0]; root[i*3+1] = roots[i][1]; root[i*3+2] = roots[i][2];
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aRoot', new THREE.InstancedBufferAttribute(root, 3));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geo.setIndex(idx);
  geo.instanceCount = n;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime:WG_V78_U.time, uWind:WG_V78_U.wind, uWakeA:WG_V78_U.wakeA, uWakeB:WG_V78_U.wakeB,
      uCamPos:WG_V78_U.camPos, uSunDir:WG_V78_U.sunDir, uAtlas:WG_V78_U.atlas
    },
    vertexShader: `
      uniform float uTime;
      uniform vec2  uWind;
      uniform vec4  uWakeA, uWakeB;
      uniform vec3  uCamPos;
      attribute vec3 aRoot;
      attribute vec4 aSeed;
      varying vec2  vLeaf;
      varying vec3  vP, vN, vPig;
      varying float vShade;
      void main(){
        float bearing = aSeed.x * 6.2831853;
        vec3 sideRest = vec3(cos(bearing), 0.0, sin(bearing));
        vec2 facing = vec2(-sideRest.z, sideRest.x);
        float gust = 0.5 + 0.5 * sin(uTime * 0.83 + dot(aRoot.xz, vec2(0.17, 0.11)));
        vec2 load = facing * (0.07 + 0.15 * aSeed.y);
        load += uWind * (0.11 + 0.62 * gust) * (0.8 + 0.4 * aSeed.z);
        vec2 dA = aRoot.xz - uWakeA.xy;
        vec2 dB = aRoot.xz - uWakeB.xy;
        float wA = uWakeA.w * exp(-dot(dA,dA) / 5.2);
        float wB = uWakeB.w * exp(-dot(dB,dB) / 5.2);
        vec2 tremor = vec2(sin(uTime*13.0 + aSeed.w*31.0), cos(uTime*11.0 + aSeed.y*27.0));
        load += (normalize(dA + vec2(0.001)) * 0.95 + vec2(-dA.y,dA.x)*0.35) * wA;
        load += (normalize(dB + vec2(0.001)) * 0.95 + vec2(-dB.y,dB.x)*0.35) * wB;
        load += tremor * (wA + wB) * 0.22;
        float strength = length(load);
        vec3 fwd = vec3(load.x, 0.0, load.y) / max(strength, 0.0001);
        float bend = 2.0 * strength / (0.86 + strength);
        float t = position.y;
        float ang = t * bend;
        float sn = sin(ang), cs = cos(ang), hs = sin(0.5*ang);
        float adv = 2.0 * hs * hs / max(bend, 0.0001);
        float rise = bend > 0.0001 ? sn / bend : t;
        float bladeLen = (0.72 + 0.62*aSeed.w) * (0.86 + 0.28*aSeed.z);
        vec3 up = vec3(0.0, 1.0, 0.0);
        vec3 center = aRoot + bladeLen * (fwd*adv + up*rise);
        vec3 tangent = fwd*sn + up*cs;
        vec3 side = sideRest + dot(sideRest, fwd) * ((cs-1.0)*fwd - sn*up);
        float width = 0.045 * (0.78 + 0.44*aSeed.y) * (1.0 - t*t);
        float dist = length(center - uCamPos);
        float near = 1.0 - smoothstep(9.0, 26.0, dist);
        vShade = near;
        vec3 wp = center + position.x * width * side;
        vP = wp;
        vN = normalize(cross(side, tangent) + 0.30*position.x*side);
        vPig = mix(vec3(0.31,0.43,0.16), vec3(0.46,0.55,0.22), aSeed.z);
        vLeaf = position.xy;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir, uCamPos;
      uniform sampler2D uAtlas;
      varying vec2 vLeaf;
      varying vec3 vP, vN, vPig;
      varying float vShade;
      void main(){
        float t = clamp(vLeaf.y, 0.0, 1.0);
        vec3 pig = vPig * mix(0.72, 1.30, t);
        float foot = max(fwidth(vLeaf.x), 0.001);
        float mid = 1.0 - smoothstep(0.02, 0.16 + foot, abs(vLeaf.x));
        mid *= (1.0 - smoothstep(0.18, 0.88, foot)) * vShade;
        pig *= 1.0 + 0.28 * mid * t;                       // 近处叶脉，远处自然淡出
        vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
        float inc = dot(n, uSunDir);
        vec3 refl = pig * (0.22 + 0.78 * max(inc, 0.0));
        vec3 trans = pig * vec3(0.72, 0.92, 0.38) * max(-inc, 0.0) * (0.30 + 0.70*t);
        vec3 amb = pig * mix(vec3(0.34,0.36,0.28), vec3(0.72,0.78,0.62), 0.5 + 0.5*n.y);
        vec3 col = refl + trans + amb;
        vec3 tex = texture2D(uAtlas, vec2(0.515 + (vLeaf.x*0.5+0.5)*0.22, 0.515 + fract(vLeaf.y*0.7)*0.16)).rgb;
        col *= 0.94 + 0.10 * tex.g;
        gl_FragColor = vec4(col, 1.0);
      }`,
    extensions: { derivatives: true }
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'v78-grass';
  mesh.userData.v80 = { scene:sceneName, count:n, patches:WG_V80_GRASS.patches };
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return mesh;
}

/* 场景接入：把河面替换为真波形材质并加雨圈，给每个场景加风草实例。 */
function wgV78Dress(root, name){
  if (!WG_V78_ON || !root || !root.traverse) return 0;
  wgV78Textures();
  const targets = [];
  root.traverse(o=>{
    if (o.isMesh && o.material && /water/i.test(o.name || '') && !o.userData.__wgV78)
      targets.push(o);
  });
  for (const o of targets){
    const bb = new THREE.Box3().setFromBufferAttribute(o.geometry.attributes.position);
    if (!isFinite(bb.min.x) || bb.max.x-bb.min.x < 1) continue;
    const made = wgV78WaterGeo(bb);
    o.geometry.dispose();
    o.geometry = made.geo;
    o.material = wgV78WaterMat();
    o.userData.__wgV78 = true;
    o.userData.noInk = true;
    const rip = wgV78RainRipples(bb, made.horiz);
    rip.position.y = o.position.y + 0.01;
    root.add(rip);
    WG_V78_STAT.ripples++;
    WG_V78_STAT.water++;
  }
  const grass = wgV78GrassField(name || 'arena');
  if (grass){
    root.add(grass);
    WG_V78_STAT.grass += grass.geometry.instanceCount;
  }
  return WG_V78_STAT.water;
}

function wgV78Update(){
  if (!WG_V78_ON) return;
  WG_V78_STAT.frames++;
  try {
    WG_V78_U.camPos.value.set(CAM.eye[0], CAM.eye[1], CAM.eye[2]);
    const s = WORLD.parts.sun;
    if (s) WG_V78_U.sunDir.value.copy(s.position).normalize();
    const dbg = window.__DBG;
    if (dbg && typeof dbg.liveP === 'function'){
      const p = dbg.liveP(), e = dbg.liveE();
      if (p && p.pos){
        const sp = Math.hypot(p.vel?.x || 0, p.vel?.z || 0);
        WG_V78_U.wakeA.value.set(p.pos.x, p.pos.z, 0, Math.min(1.5, sp*0.18));
      }
      if (e && e.pos){
        const se = Math.hypot(e.vel?.x || 0, e.vel?.z || 0);
        WG_V78_U.wakeB.value.set(e.pos.x, e.pos.z, 0, Math.min(1.5, se*0.18));
      }
    }
    WG_V78_U.time.value = WORLD.T;
  } catch(e){ WORLD.err = WORLD.err || ('v78:'+String(e)); }
}

try {
  window.__WG_SCENE = {
    on: WG_V76_ON, stat: WG_V76_STAT, u: WG_V76_U, dress: wgV76Dress,
    texSize: function(){ return WG_V76_TEX ? WG_V76_TEX.image.width : 0; },
    v78: { on: WG_V78_ON, stat: WG_V78_STAT, u: WG_V78_U, dress: wgV78Dress,
           texSize: function(){ return WG_V78_STAT.tex; },
           grassInfo: function(){
             let m=null;
             try { if (WORLD.cur && WORLD.cur.g) WORLD.cur.g.traverse(o=>{ if(o.name==='v78-grass') m=o; }); } catch(e){}
             if (m && m.userData.v80) return m.userData.v80;
             return { scene:WG_V80_GRASS.scene, count:WG_V80_GRASS.count,
                      patches:WG_V80_GRASS.patches };
           } },
    v77: { on: WG_V76_ON, u: WG_V77_U,
           rainQuads: function(){ return !!(WORLD.parts.rain && WORLD.parts.rain.layers[0] && WORLD.parts.rain.layers[0].quad); } }
  };
} catch(e){}

/* v88 · 材质路由统计：统计场景里 PBR / Lambert 材质数量，供探针与调试读 */
function wgPbrStat(){
  try {
    if (typeof WG_PBR === 'undefined' || !WG_PBR) return null;
    let pbr = 0, lam = 0; const kinds = {};
    if (WORLD.scene) WORLD.scene.traverse(o=>{
      const m = o.material; if (!m || Array.isArray(m)) return;
      if (m.isMeshStandardMaterial && m.userData.wgPbrRoute){
        pbr++; kinds[m.userData.wgPbrRoute] = (kinds[m.userData.wgPbrRoute]||0)+1;
      } else if (m.isMeshLambertMaterial) lam++;
    });
    const d = WG_PBR.debug();
    window.__WG_PBR = Object.assign({ pbr: pbr, lambert: lam, kinds: kinds }, d);
    return window.__WG_PBR;
  } catch(e){ return null; }
}
function wgInkGrade(root){
  root.traverse(o=>{
    const m = o.material;
    if (!m || Array.isArray(m)) return;
    if (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.01) return;   // 灯火自发光
    if (m.blending === THREE.AdditiveBlending) return;                                // 辉光
    /* v88：PBR 材质同样压墨阶，否则新旧材质亮度差一档；
       Standard 的 color 就是 tint 基准，乘 0.80 与 Lambert 语义一致。 */
    if ((m.isMeshLambertMaterial || m.isMeshStandardMaterial) && m.color && !o.userData.noInk){
      m.color.multiplyScalar(WG_INK);
    }
  });
}
/* ==========================================================
   v88b 太阳 PCFSoft 投影
   仿 naiwa3d 的太阳光：一张正交 shadow map 罩住当前场景，
   建筑/角色投影、地面与道具受影；天穹/远山/云/天气粒子不参与。
   ========================================================== */
function wgSunShadowInit(sun){
  if (!WG_SUN_SHADOW || !sun) return;
  sun.castShadow = true;
  const ms = WORLD.softGL ? 1024 : 2048;
  sun.shadow.mapSize.set(ms, ms);
  /* r149 没有 shadow.intensity，暗部只能靠 bias 之外的间接光比例控制；
     场景有 hemi 0.60 托底，所以这里只做去条纹（acne）处理。 */
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  const c = sun.shadow.camera;
  c.near = 1; c.far = 180;
  c.left = -34; c.right = 34; c.top = 34; c.bottom = -34;
  c.updateProjectionMatrix();
}
/* 按当前场景体量收紧正交范围：范围越小贴图越密，影子边缘越干净 */
function wgSunShadowFit(){
  if (!WG_SUN_SHADOW || !WORLD.parts || !WORLD.parts.sun) return;
  try {
    const sun = WORLD.parts.sun, cam = sun.shadow.camera;
    let r = 34;
    const cur = WORLD.cur && WORLD.cur.g;
    if (cur){
      const bb = new THREE.Box3(), t = new THREE.Box3(); let n = 0;
      cur.updateMatrixWorld(true);
      cur.traverse(o=>{
        if (!o.isMesh || o.isInstancedMesh || o.userData.noInk) return;
        const g = o.geometry; if (!g) return;
        if (!g.boundingBox) g.computeBoundingBox();
        const b = g.boundingBox; if (!b) return;
        if (Math.max(b.max.x-b.min.x, b.max.y-b.min.y, b.max.z-b.min.z) > 70) return;   // 地面大平面
        t.copy(b).applyMatrix4(o.matrixWorld);
        if (n === 0) bb.copy(t); else bb.union(t);
        n++;
      });
      if (n){
        const sx = (bb.max.x-bb.min.x)/2, sz = (bb.max.z-bb.min.z)/2;
        r = Math.min(58, Math.max(26, Math.max(sx, sz) * 1.12));
      }
    }
    const dist = Math.max(20, sun.position.length());
    const want = { l:-r, r:r, t:r, b:-r, near:1, far:dist + r + 24 };
    if (Math.abs(cam.right - want.r) > 0.01 || Math.abs(cam.far - want.far) > 0.01){
      cam.left = want.l; cam.right = want.r; cam.top = want.t; cam.bottom = want.b;
      cam.near = want.near; cam.far = want.far;
      cam.updateProjectionMatrix();
    }
    sun.shadow.needsUpdate = true;
  } catch(e){}
}
/* 每帧给网格打投影/受影标记：后加入的角色与道具不用另外挂钩子。
   遍历 1~2k 个对象的开销远小于一次 shadow pass。 */
function wgSunShadowDress(root){
  if (!WG_SUN_SHADOW || !root) return;
  root.traverse(o=>{
    if (!o.isMesh) return;
    const m = o.material;
    let cast = false, recv = false;
    if (!o.userData.noSunShadow && m && !Array.isArray(m)
        && (m.isMeshLambertMaterial || m.isMeshStandardMaterial || m.isMeshPhongMaterial)){
      const glow = !!(m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.01);
      const soft = !!(m.transparent || m.blending === THREE.AdditiveBlending || m.depthWrite === false);
      if (!glow && !soft){
        recv = true;
        let tall = true;
        try {
          const g = o.geometry;
          if (g){
            if (!g.boundingBox) g.computeBoundingBox();
            const bb = g.boundingBox;
            if (bb && (bb.max.y - bb.min.y) < 0.06) tall = false;   // 纯平面（地面/水面）不投影
          }
        } catch(e){}
        /* InstancedMesh 不投影：草叶/雨圈这类实例量太大，投影只会糊成一片脏影 */
        cast = tall && !o.isInstancedMesh;
      }
    }
    if (o.castShadow !== cast) o.castShadow = cast;
    if (o.receiveShadow !== recv) o.receiveShadow = recv;
  });
}
try {
  window.__WG_SUNSHADOW = {
    get on(){ return !!WG_SUN_SHADOW; },
    /* 运行期开关：同一会话内做 A/B 实拍用，避免两次启动之间的花瓣/草叶噪声 */
    set: function(on){
      WG_SUN_SHADOW = !!on;
      try {
        if (WORLD.rdr) WORLD.rdr.shadowMap.enabled = !!on;
        if (WORLD.parts && WORLD.parts.sun) WORLD.parts.sun.castShadow = !!on;
        if (WORLD.scene) WORLD.scene.traverse(function(o){
          if (o.material && !Array.isArray(o.material)) o.material.needsUpdate = true;
        });
        if (on) wgSunShadowFit();
        if (WORLD.mood && typeof wgSetMood === 'function') wgSetMood(WORLD.mood);
      } catch(e){}
      return !!WG_SUN_SHADOW;
    },
    /* 运行期光比开关：同一会话内隔离「投影」与「光比」两个变量 */
    setRatio: function(on){
      WG_SUN_SUN_K  = on ? 1.35 : 1;
      WG_SUN_HEMI_K = on ? 0.80 : 1;
      try { if (WORLD.mood) wgSetMood(WORLD.mood); } catch(e){}
      return { sun: WG_SUN_SUN_K, hemi: WG_SUN_HEMI_K };
    },
    fit: function(){ wgSunShadowFit(); },
    dress: function(){ wgSunShadowDress(WORLD.scene); },
    debug: function(){
      try {
        const sun = WORLD.parts && WORLD.parts.sun;
        let cast = 0, recv = 0;
        if (WORLD.scene) WORLD.scene.traverse(o=>{ if (o.isMesh){ if (o.castShadow) cast++; if (o.receiveShadow) recv++; } });
        return { on: !!WG_SUN_SHADOW, enabled: !!(WORLD.rdr && WORLD.rdr.shadowMap.enabled),
          type: WORLD.rdr && WORLD.rdr.shadowMap ? WORLD.rdr.shadowMap.type : null,
          map: sun && sun.shadow && sun.shadow.mapSize ? [sun.shadow.mapSize.x, sun.shadow.mapSize.y] : null,
          box: sun && sun.shadow ? [sun.shadow.camera.left, sun.shadow.camera.right, sun.shadow.camera.far] : null,
          cast: cast, recv: recv };
      } catch(e){ return { on: !!WG_SUN_SHADOW, err: String(e) }; }
    }
  };
} catch(e){}

function wgSetScene(name){
  if (!WG_SCENES[name]) name = 'arena';
  if (!WORLD.ready){ WORLD.sceneName = name; return name; }     // 未启动：先记账，boot 后应用
  if (!WORLD.scenes[name]){
    const s = WG_SCENES[name]();
    wgV34Shadows(s.g);          // v34：贴地道具批量接地影（在墨阶前，影子不压墨）
    wgInkGrade(s.g);
    wgV76Dress(s.g);            // v76：场景物品材质着色器 + 细节贴图
    wgV78Dress(s.g, name);      // v78：真 GLSL 草叶/水浪/雨圈材质层
    try { wgPbrStat(); } catch(e){}   // v88：材质路由统计（探针读 __WG_PBR）
    WORLD.scenes[name] = s;
    WORLD.scene.add(s.g);
    wgV53ShadowApply();          // v54：关影后新建场景的道具影不再漏网
  }
  for (const k in WORLD.scenes) WORLD.scenes[k].g.visible = (k === name);
  WORLD.cur = WORLD.scenes[name];
  WORLD.sceneName = name;
  try { wgSunShadowFit(); } catch(e){}
  return name;
}
/* 每回合调用：锁定场景 → 直接切；随机 → 摇一个（不连续重复） */
function wgRoundScene(){
  if (typeof WORLD === 'undefined') return null;
  const v = SET.scene;
  const want = (typeof v === 'number') ? (WG_SCENE_NAMES[v] || 'random') : (v || 'random');
  if (want !== 'random') return wgSetScene(want);
  const names = Object.keys(WG_SCENES);
  let n;
  do { n = names[(Math.random()*names.length)|0]; } while (names.length > 1 && n === WORLD.sceneName);
  if (!WORLD.ready){ WORLD.sceneName = n; return n; }   // 未启动/无 WebGL：记账，boot 后应用
  return wgSetScene(n);
}

/* ---------- 启动 / 时辰 / 天时 / 每帧 ---------- */
/* v19 渲染侧体验优化（2026-11-16）：?fit=0 / ?perf=0 精确回退 v18.2。
   与 avatar_v10.js 的 WG_V19_FIT 同作用域，故用独立名字避免重复声明。 */
let WG_V19_PERF = true;
try {
  const q = new URLSearchParams(location.search);
  if (q.get('fit') === '0' || q.get('perf') === '0') WG_V19_PERF = false;
} catch(e){}
/* v21：清晰度优先。3D 主体是用户眼睛盯的层，给足分辨率；真正的像素削减挪到
   2D 背景/特效层（见主源 resize 的 SDPR / IDPR）。?hi=0 完全回到 v20 现状。 */
let WG_V21_Q = true;
try { if (new URLSearchParams(location.search).get('hi') === '0') WG_V21_Q = false; } catch(e){}
const WG_V21_3D_CAP   = 1.5;   /* 3D 内部像素比上限：2x 屏给 1.5，肉眼已接近原生 */
const WG_V21_3D_FLOOR = 1.0;   /* 自适应降档下限：绝不低于 1.0，杜绝「越卡越糊」 */
const WG_V19_PR_CAP = WG_V21_Q ? WG_V21_3D_CAP : 1.0;
let WG_V19_AUTO_EMA = 0, WG_V19_AUTO_T = 0, WG_V19_AUTO_PR = 0, WG_V19_AUTO_LAST = 0;
function wgBoot(){
  if (typeof THREE === 'undefined'){ WORLD.err = 'no THREE'; WORLD.on = false; return false; }
  try{
    const cvw = document.getElementById('world');
    if (!cvw) return false;
    // 先探测 WebGL：不可用就静默退回纯 2D（不触发 THREE 的控制台报错刷屏）。
    // 用一次性 canvas 探测，避免在 #world 上提前创建上下文与 THREE 冲突。
    let glOK = false, softGL0 = false;
    try {
      const t = document.createElement('canvas'), g = t.getContext('webgl2') || t.getContext('webgl');
      glOK = !!g;
      if (g){ const ext = g.getExtension('WEBGL_debug_renderer_info');
        const gpu = ext ? g.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
        softGL0 = /swiftshader|llvmpipe|software/i.test(gpu || ''); }
    } catch(_){ }
    if (!glOK) { WORLD.err = 'no webgl'; WORLD.on = false; return false; }
    /* v19：DPR>1 或软渲染时关 MSAA —— 高分辨率本身已足够，4x MSAA 是纯浪费；
       ?q=high 为高画质验证/截图保留原设置。 */
    const hiQ0 = (typeof location !== 'undefined' && /[?&]q=high/.test(location.search));
    /* v23：?sharp=1 强制清晰 —— 3D 像素比锁 1.5、强开 MSAA、锁死自适应降档。
       用来判定「角色糊」是否来自渲染分辨率；代价是填充量约 3.1 倍。 */
    const sharp0 = (typeof location !== 'undefined' && /[?&]sharp=1/.test(location.search));
    /* v21：只要不是软渲染就开 MSAA。墨线+低多边形对角色的观感提升远大于那点填充成本；
       P3 只有 25k 面，之前的关 AA 判断（dpr<=1.0 才开）反而让高分屏用户吃到锯齿。 */
    const wantAA = sharp0 ? true
      : (WG_V19_PERF
        ? (hiQ0 || (!softGL0 && (WG_V21_Q ? true : (window.devicePixelRatio||1) <= 1.0)))
        : true);
    const rdr = new THREE.WebGLRenderer({ canvas: cvw, antialias: wantAA, alpha: true, powerPreference: 'high-performance' });
    // 软件渲染 / 无显卡设备自动降内部分辨率；真机 GPU 保持高清。2D UI 仍按原分辨率绘制。
    let softGL = false;
    try {
      const gl = rdr.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
      const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
      softGL = /swiftshader|llvmpipe|software/i.test(gpu || '');
    } catch(_){ }
    /* v6：?q=high 用于高画质验证 / 截图，软渲染时不降内部分辨率，
       否则 0.65 像素比会把新增的衣纹笔触与五官全部抹平。真机默认路径不变。 */
    const hiQ = (typeof location !== 'undefined' && /[?&]q=high/.test(location.search));
    /* v19：真机 DPR 上限 1.5 -> 1.0（高分屏像素量降约 55%），软渲染 0.65 -> 0.60。
       WG_V19_AUTO_PR 记录当前档，供 wgRender 里的自适应升降档使用。 */
    /* v24：软渲染不再固定 0.85。DPR=2 的屏上 0.85 等于只画了 42% 物理像素，
       放大 2.35 倍 → 角色边缘全是阶梯。改为随 DPR 走：0.62*DPR，夹在 0.85~1.15。
       省下的预算从 2D 背景层腾（见主源 resize 的 SDPR/IDPR）。 */
    const _dprV = window.devicePixelRatio || 1;
    const _v24 = !/[?&]v24=0/.test(location.search);
    const _softPR = _v24 ? Math.min(1.15, Math.max(0.85, _dprV * 0.62)) : 0.85;
    const pr0 = sharp0 ? Math.min(1.5, Math.max(1.25, _dprV))
                       : softGL ? (hiQ ? 0.85 : (WG_V19_PERF ? (WG_V21_Q ? _softPR : 0.60) : 0.65))
                       : Math.min(WG_V19_PERF ? WG_V19_PR_CAP : 1.5, _dprV);
    rdr.setPixelRatio(pr0);
    WG_V19_AUTO_PR = pr0;
    WORLD.softGL = softGL;
    WORLD.sharp = sharp0;
    rdr.setClearColor(0x000000, 0);
    /* v88b：太阳 PCFSoft 投影。软渲染默认关（每帧多一遍深度绘制），?sunshadow=1 强制开。 */
    if (WG_SUN_SHADOW && softGL && !WG_SUN_SHADOW_FORCE) WG_SUN_SHADOW = false;
    if (WG_SUN_SHADOW){
      rdr.shadowMap.enabled = true;
      rdr.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    if (THREE.sRGBEncoding) rdr.outputEncoding = THREE.sRGBEncoding;

    /* v46：水墨全屏后处理。离屏 RT 用 sRGB 编码，使场景渲染进 RT 时
       与直出屏幕观感一致；全屏 shader 采样得到的就是显示值，直接在感知空间
       做 Sobel/色阶/纸纹，输出无需再转换。软渲染默认跳过（省一次全屏 9 采样）。 */
    if (WG_V46_SHADER && !(softGL && !WG_V46_FORCE)){
      try {
        const rt = new THREE.WebGLRenderTarget(Math.max(1,W), Math.max(1,H), {
          minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
          format: THREE.RGBAFormat, depthBuffer: true, stencilBuffer: false
        });
        if (THREE.sRGBEncoding) rt.texture.encoding = THREE.sRGBEncoding;
        const postScene = new THREE.Scene();
        const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        const postMat = new THREE.ShaderMaterial({
          uniforms: {
            tDiffuse: { value: rt.texture },
            uTexel:   { value: new THREE.Vector2(1/Math.max(1,W), 1/Math.max(1,H)) },
            uRes:     { value: new THREE.Vector2(Math.max(1,W), Math.max(1,H)) },
            uStyleA:  { value: WG_V47_STYLE },
            uStyleB:  { value: WG_V47_STYLE },
            uMix:     { value: 0 },
            uSplit:   { value: -1 },
            uLine:    { value: 0.85 },
            uGrade:   { value: 4.0 },
            uPaper:   { value: 0.10 },
            uSat:     { value: 1.0 },
            uBleed:   { value: 0.55 },
            uWgInk:   { value: WG_V49_FX[0] ? 1 : 0 },
            uAuraColor: { value: WG_V69_AURA_COLOR ? 1 : 0 },
            /* v70：玩家/敌人当前光环色，逐帧由 avatar3d 写入；初值 -2 不匹配任何像素 */
            uAuraA:   { value: new THREE.Vector3(-2, -2, -2) },
            uAuraB:   { value: new THREE.Vector3(-2, -2, -2) },
            /* v81：兼容占位（花迹随风已删除，着色器不再声明这三个 uniform） */
            uWgTime:  { value: 0 },
            uWgRain:  { value: 0 },
            uWgWind:  { value: new THREE.Vector2(0.62, 0.11) }
          },
          vertexShader: WG_STYLE_VERT,
          fragmentShader: WG_STYLE_FRAG,
          depthTest: false, depthWrite: false, transparent: true
        });
        const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat);
        quad.frustumCulled = false;
        postScene.add(quad);
        WORLD.post = { rt: rt, scene: postScene, cam: postCam, quad: quad, mat: postMat, enabled: WG_V47_STYLE >= 0 };
        WORLD.post.transStart = 0; WORLD.post.transDur = 520; WORLD.post.transT = 1;
        WORLD.curStyle = WG_V47_STYLE;
        wgV49ApplyFx();
        wgV53ShadowApply();
        try { window.__WG_POST = { on:true, line:0.85, grade:4.0, paper:0.10,
          style:WG_V47_STYLE, rawName:'原始画风', names:WG_STYLE_NAMES, keys:WG_STYLE_KEYS,
          setStyle:wgSetStyle,
          setMix:function(v){ if(WORLD.post){ WORLD.post.transT=1; WORLD.post.mat.uniforms.uMix.value=Math.max(0,Math.min(1,v)); } },
          get mix(){ return WORLD.post ? WORLD.post.mat.uniforms.uMix.value : 0; } }; } catch(e){}
      } catch(e){ WORLD.post = null; try { console.warn('[v46] post init failed', e); } catch(_){} }
    }
    /* v47：即使后处理被禁用（软渲染 / ?shader=0）也暴露只读状态与切换入口，
       便于调试与合并版探针；此时 P 键仍会提示画风名，但不改变画面。 */
    if (!WORLD.post && !window.__WG_POST){
      WORLD.curStyle = WG_V47_STYLE;
      try { window.__WG_POST = { on:false, style:WG_V47_STYLE, names:WG_STYLE_NAMES,
        keys:WG_STYLE_KEYS, setStyle:wgSetStyle, setMix:function(){}, mix:0 }; } catch(e){}
    }
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(CAM.fov || 50, Math.max(0.2, (W||1280)/(H||720)), 0.1, 420);
    WORLD.rdr = rdr; WORLD.scene = scene; WORLD.cam = cam; WORLD.cv = cvw;

    // 灯（R25b：强度下调防过曝惨白；hemi 保垂直面可读）
    const hemi = new THREE.HemisphereLight(0xf3eee0, 0x9a8f74, 0.60 * (WG_SUN_SHADOW ? WG_SUN_HEMI_K : 1));
    const sun  = new THREE.DirectionalLight(0xfff2d8, 0.56 * (WG_SUN_SHADOW ? WG_SUN_SUN_K : 1));
    sun.position.set(-28, 32, 18);
    const fill = new THREE.DirectionalLight(0xdfe6e8, 0.20);
    fill.position.set(18, 12, -22);
    // 低强度侧后轮廓光：拉开人物与远山/雨雾的层次，不洗白宣纸底色。
    const rim = new THREE.DirectionalLight(0xffe2b8, 0.16);
    rim.position.set(24, 10, 26);
    scene.add(hemi, sun, fill, rim);
    WORLD.parts.hemi = hemi; WORLD.parts.sun = sun; WORLD.parts.fill = fill; WORLD.parts.rim = rim;
    if (WG_SUN_SHADOW){ try { wgSunShadowInit(sun); } catch(e){ try { console.warn('[v88b] sun shadow init failed', e); } catch(_){} } }
    scene.fog = new THREE.FogExp2(0xe4dac2, 0.0148);

    // 共享：天穹 / 远山 / 云海 / 飞鸟 / 落花 / 天气
    const skyDome = wgSkyDome();
    scene.add(skyDome);
    WORLD.parts.skyDome = skyDome;
    const farG = wgFar(); wgInkGrade(farG); scene.add(farG);
    const skyG = wgSky(); scene.add(skyG);
    const wxG = wgWeather(); scene.add(wxG);
    wgV76Dress(skyDome); wgV76Dress(farG); wgV76Dress(skyG); wgV76Dress(wxG);
    /* v88b：天穹/远山/云/天气粒子不参与投影（它们在世界外圈，投影只会糊掉地平线） */
    for (const g of [skyDome, farG, skyG, wxG]){
      if (!g) continue;
      g.traverse(o=>{ o.userData.noSunShadow = true; });
    }
    wgInkInit();                       // 世界空间水墨粒子池（招式墨雾 / 金粉）

    WORLD.ready = true;
    /* v24：把软渲染标记广播给 2D 层，重跑一次 resize 让 scene/ink 让出像素预算。 */
    try {
      window.__WG_SOFT = !!WORLD.softGL;
      /* 只有 3D 像素比真的提升了（_softPR > 0.87，即 DPR > 1.4）才让 2D 层降档，
         否则 DPR<=1.38 的屏上 3D 不变、2D 反降 = 净损失。 */
      window.__WG_SOFT_REALLOC = !!(WORLD.softGL &&
        Math.min(1.15, Math.max(0.85, (window.devicePixelRatio || 1) * 0.62)) > 0.87);
    } catch(e){}
    try { setTimeout(function(){ if (typeof resize === 'function') resize(); }, 0); } catch(e){}
    WORLD.parts.pools = [];
    wgSetScene(WORLD.sceneName);      // 应用 boot 前记录的（URL 指定或默认 arena）
    wgSetMood(WORLD.mood);
    wgSetWeather(WORLD.weather);
    wgResize();
    return true;
  }catch(e){
    WORLD.err = String(e); WORLD.on = false; WORLD.ready = false;
    return false;
  }
}

function wgResize(){
  if (!WORLD.ready) return;
  WORLD.rdr.setSize(Math.max(1,W), Math.max(1,H), false);
  WORLD.cam.aspect = Math.max(0.2, W/H);
  WORLD.cam.updateProjectionMatrix();
  if (WORLD.post){
    // RT 用物理像素（含 pixelRatio），uTexel 取 RT 实际尺寸，保证描边宽度稳定
    const sz = WORLD.rdr.getDrawingBufferSize(new THREE.Vector2());
    WORLD.post.rt.setSize(Math.max(1, Math.round(sz.x)), Math.max(1, Math.round(sz.y)));
    WORLD.post.mat.uniforms.uTexel.value.set(1/Math.max(1,sz.x), 1/Math.max(1,sz.y));
    WORLD.post.mat.uniforms.uRes.value.set(Math.max(1,sz.x), Math.max(1,sz.y));
  }
}

function wgSetMood(name){
  const m = MOODS[name] || MOODS.day;
  WORLD.mood = MOODS[name] ? name : 'day';
  if (!WORLD.ready) return;
  WORLD.parts.hemi.color.setHex(m.sky);
  WORLD.parts.hemi.groundColor.setHex(m.gnd);
  WORLD.parts.hemi.intensity = m.hemi * (WG_SUN_SHADOW ? WG_SUN_HEMI_K : 1);
  WORLD.parts.sun.color.setHex(m.sun);
  WORLD.parts.sun.intensity = m.sunI * (WG_SUN_SHADOW ? WG_SUN_SUN_K : 1);
  WORLD.parts.sun.position.set(m.sunP[0], m.sunP[1], m.sunP[2]);
  try { wgSunShadowFit(); } catch(e){}
  if (WORLD.parts.rim){
    WORLD.parts.rim.color.setHex(WORLD.mood === 'night' ? 0xa9c4e2 : (WORLD.mood === 'dusk' ? 0xffd09b : 0xf4e8cf));
    WORLD.parts.rim.intensity = WORLD.mood === 'night' ? 0.26 : (WORLD.mood === 'dusk' ? 0.22 : 0.14);
  }
  WORLD.scene.fog.color.setHex(m.fog);
  if (WORLD.parts.skyDome) WORLD.parts.skyDome.material.color.setHex(m.dome || 0xffffff);
  WORLD.veil.c = m.veil; WORLD.veil.a = m.veilA;
  wgSetWeather(WORLD.weather);
}

function wgSetWeather(w){
  WORLD.weather = w || 'clear';
  /* v88：天气驱动 naiwa3d 湿感（雨最强、雾/阴天微潮、雪少量） */
  try {
    if (typeof WG_PBR !== 'undefined' && WG_PBR && WG_PBR.setWet)
      WG_PBR.setWet({ clear:0.0, rain:1.0, snow:0.22, overcast:0.30, mist:0.42 }[WORLD.weather] || 0);
  } catch(e){}
  if (!WORLD.ready) return;
  const m = MOODS[WORLD.mood] || MOODS.day;
  const k = { clear:1.0, rain:1.45, snow:1.5, overcast:1.90, mist:2.9 }[WORLD.weather] || 1.0;
  WORLD.scene.fog.density = m.fogD * k;
  if (WORLD.parts.rain) for (const L of WORLD.parts.rain.layers) L.mesh.visible = (WORLD.weather === 'rain');
  if (WORLD.parts.snow) for (const L of WORLD.parts.snow.layers) L.pts.visible = (WORLD.weather === 'snow');
  // 非雨天：清掉残留涟漪与低空雨雾
  if (WORLD.weather !== 'rain'){
    if (WORLD.parts.splash) for (const r of WORLD.parts.splash.rings){ r.on=false; r.mesh.visible=false; }
    if (WORLD.parts.rainMist) for (const m of WORLD.parts.rainMist) m.visible=false;
  }
  if (WORLD.parts.mists) for (const mm of WORLD.parts.mists)
    mm.m.material.opacity = (WORLD.weather === 'mist' ? 0.9 : (WORLD.weather === 'overcast' ? 0.66 : 0.5));
  // 阴天：压掉直射光、抬环境光，天地灰蒙一层（无强光影、无暖调）
  const ov = (WORLD.weather === 'overcast');
  /* v88b：这里也要乘光比系数 —— wgSetMood 末尾会调本函数，不补就会把 sun/hemi 覆盖回旧光比 */
  const _sk = WG_SUN_SHADOW ? WG_SUN_SUN_K : 1, _hk = WG_SUN_SHADOW ? WG_SUN_HEMI_K : 1;
  if (WORLD.parts.sun)  WORLD.parts.sun.intensity  = m.sunI * (ov ? 0.30 : 1) * _sk;
  if (WORLD.parts.hemi) WORLD.parts.hemi.intensity = m.hemi * (ov ? 1.14 : 1) * _hk;
  if (WORLD.parts.rim)  WORLD.parts.rim.intensity *= (ov ? 0.55 : 1);
  WORLD.veil.a = m.veilA * (ov ? 1.35 : 1);
  WORLD.veil.c = ov ? '#b9b4a6' : m.veil;
}

/* ---------- 每回合随机天时 + 时辰 ----------
   SET.mood / SET.weather 语义：0 = 随机（默认，每回合抽），>0 = 锁定指定项。
   抽中的结果写入 WORLD.mood / WORLD.weather，2D 层与加载页读这两项同步渲染。 */
const WG_MOOD_NAMES    = ['day','dusk','night'];
const WG_WEATHER_NAMES = ['clear','rain','snow','overcast','mist'];
function wgPickWeather(mood){
  const r = Math.random();
  if (mood === 'night')  return r < 0.20 ? 'mist' : (r < 0.42 ? 'rain' : (r < 0.70 ? 'snow' : (r < 0.88 ? 'overcast' : 'clear')));
  if (mood === 'dusk')   return r < 0.24 ? 'clear' : (r < 0.42 ? 'overcast' : (r < 0.62 ? 'rain' : (r < 0.86 ? 'snow' : 'mist')));
  return r < 0.28 ? 'clear' : (r < 0.46 ? 'overcast' : (r < 0.68 ? 'rain' : (r < 0.92 ? 'snow' : 'mist')));
}
function wgRoundWeather(){
  if (typeof WORLD === 'undefined') return null;
  const lockM = (typeof SET !== 'undefined' && SET.mood    > 0);
  const lockW = (typeof SET !== 'undefined' && SET.weather > 0);
  const m = lockM ? (WG_MOOD_NAMES[SET.mood-1] || 'day') : WG_MOOD_NAMES[(Math.random()*WG_MOOD_NAMES.length)|0];
  let   w = lockW ? (WG_WEATHER_NAMES[SET.weather-1] || 'clear') : wgPickWeather(m);
  // 尽量不与上一回合撞同一套天时（只在存在随机项时重抽，最多 4 次，避免污染分布）
  if (!lockM || !lockW){
    for (let i = 0; i < 4 && WORLD.mood === m && WORLD.weather === w; i++){
      if (!lockW) w = wgPickWeather(m);
      else break;
    }
  }
  WORLD.mood = m; WORLD.weather = w;   // wgSetMood 内部会按新的 WORLD.weather 走一遍 wgSetWeather
  wgSetMood(m);
  return { mood:m, weather:w };
}
/* 供 2D 层 / 加载页读取当前天时 */
/* ==========================================================
   17.6 世界空间水墨粒子（招式气韵 · 借鉴粒子系统 / ShaderMaterial 模式）
   —— 两层：墨·彩雾（NormalBlending，压得住浅色宣纸）+ 金粉流光（AdditiveBlending）
   —— 逐点 size/alpha/color 由 ShaderMaterial 控制，随透视缩放，有真实空间视差
   —— 由 2D 战斗层调用全局 wgInkBurst() 触发；3D 关闭时自动空转
   ========================================================== */
/* v26：?motes=0 彻底关闭世界空间水墨粒子（wgInkBurst 直接空转）。
   默认开启，但已修成柔圆点 —— 软渲染下原来的点精灵纹理采样失效，
   整张 64x64 点被渲染成实心方块（画面上那些白/浅黄/深褐的硬边正方形）。 */
let WG_V26_MOTES = false;   /* 默认关闭：画面上那批方块粒子已去掉。?motes=1 可开回（已是柔圆点） */
try { if (new URLSearchParams(location.search).get('motes') === '1') WG_V26_MOTES = true; } catch(e){}
const WG_SUMIFX = { layers: [], uPix: 900 };
function wgInkTex(kind){
  const c=wgCV(64,64),g=c.getContext('2d');
  g.clearRect(0,0,64,64);
  const rg=g.createRadialGradient(32,32,0,32,32,31);
  if(kind==='spark'){
    rg.addColorStop(0,'rgba(255,255,255,1)');
    rg.addColorStop(0.16,'rgba(255,255,255,0.60)');
    rg.addColorStop(0.48,'rgba(255,255,255,0.12)');
    rg.addColorStop(1,'rgba(255,255,255,0)');
  }else{
    rg.addColorStop(0,'rgba(255,255,255,0.92)');
    rg.addColorStop(0.34,'rgba(255,255,255,0.52)');
    rg.addColorStop(0.72,'rgba(255,255,255,0.16)');
    rg.addColorStop(1,'rgba(255,255,255,0)');
  }
  g.fillStyle=rg;g.beginPath();g.arc(32,32,31,0,6.2832);g.fill();
  if(kind==='spark'){
    g.strokeStyle='rgba(255,255,255,0.42)';g.lineWidth=1.2;
    g.beginPath();g.moveTo(6,32);g.lineTo(58,32);g.moveTo(32,6);g.lineTo(32,58);g.stroke();
  }
  const t=new THREE.CanvasTexture(c);t.needsUpdate=true;return t;
}
function wgInkLayer(name,N,blend,tex){
  const L={ name,N,cursor:0,
    pos:new Float32Array(N*3), col:new Float32Array(N*3),
    size:new Float32Array(N), alpha:new Float32Array(N),
    life:new Float32Array(N), maxLife:new Float32Array(N),
    vel:new Float32Array(N*3), grav:new Float32Array(N),
    drag:new Float32Array(N), grow:new Float32Array(N),
    a0:new Float32Array(N), s0:new Float32Array(N) };
  for(let i=0;i<N;i++){ L.pos[i*3+1]=-999; L.alpha[i]=0; L.size[i]=0; }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(L.pos,3));
  geo.setAttribute('aColor',new THREE.BufferAttribute(L.col,3));
  geo.setAttribute('aSize',new THREE.BufferAttribute(L.size,1));
  geo.setAttribute('aAlpha',new THREE.BufferAttribute(L.alpha,1));
  const mat=new THREE.ShaderMaterial({
    uniforms:{ uMap:{value:tex}, uPix:{value:WG_SUMIFX.uPix} },
    vertexShader:[
      'attribute vec3 aColor;','attribute float aSize;','attribute float aAlpha;',
      'varying vec3 vColor;','varying float vAlpha;','uniform float uPix;',
      'void main(){','  vColor=aColor; vAlpha=aAlpha;',
      '  vec4 mv=modelViewMatrix*vec4(position,1.0);',
      '  gl_PointSize=clamp(aSize*uPix/max(0.001,-mv.z),0.0,64.0);',
      '  gl_Position=projectionMatrix*mv;','}'].join('\n'),
    fragmentShader:[
      'uniform sampler2D uMap;','varying vec3 vColor;','varying float vAlpha;',
      'void main(){',
      // v26：不再采样点精灵纹理。软渲染 / 部分驱动下 CanvasTexture 的 alpha 渐变取不到，
      // 整张 64x64 点被渲染成实心方块 —— 就是画面上那些白/浅黄/深褐硬边正方形。
      // 改为按 gl_PointCoord 到中心的距离算圆形衰减：数学上不可能出现直角边，
      // 还省掉一次纹理采样，软渲染下更快。
      '  vec2 q=gl_PointCoord-vec2(0.5); float r2=dot(q,q);',
      '  if(r2>0.25) discard;',
      '  float fall=1.0-r2*4.0;',
      '  float a=vAlpha*fall*fall;','  if(a<0.004) discard;',
      '  gl_FragColor=vec4(vColor,a);','}'].join('\n'),
    transparent:true, depthWrite:false, depthTest:true, blending:blend
  });
  const pts=new THREE.Points(geo,mat);
  pts.frustumCulled=false; pts.renderOrder=8;
  L.geo=geo; L.mat=mat; L.pts=pts;
  WORLD.scene.add(pts); WG_SUMIFX.layers.push(L);
  return L;
}
function wgInkInit(){
  if(WG_SUMIFX.layers.length)return;
  wgInkLayer('ink',260,THREE.NormalBlending,wgInkTex('ink'));
  wgInkLayer('spark',220,THREE.AdditiveBlending,wgInkTex('spark'));
  WORLD.parts.inkPts=WG_SUMIFX.layers.map(l=>l.pts);
}
function wgInkRGB(hex){
  let h=String(hex||'#c9a227').replace('#','');
  if(h.length===3)h=h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
  const n=parseInt(h,16)||0xc9a227;
  return [((n>>16)&255)/255,((n>>8)&255)/255,(n&255)/255];
}
/* 在世界中喷出一团墨雾 / 彩屑 / 金粉（供 2D 层调用） */
function wgInkBurst(x,y,z,color,count,power,kind,dx,dz){
  if(!WG_V26_MOTES)return;
  if(!WORLD.ready||!WORLD.on||!WG_SUMIFX.layers.length)return;
  const spark=kind==='spark', L=WG_SUMIFX.layers[spark?1:0];
  const c=wgInkRGB(color);
  const soft=WORLD.softGL?0.55:1;
  const n=Math.max(1,Math.min(64,Math.round((count|0)*soft))), pw=power||1;
  const mist=kind==='mist';
  for(let k=0;k<n;k++){
    const i=L.cursor; L.cursor=(L.cursor+1)%L.N;
    const a=Math.random()*6.2832, e=(Math.random()-0.5)*1.5;
    const sp=pw*(0.55+Math.random()*1.35);
    L.pos[i*3]=x+(Math.random()-0.5)*0.42;
    L.pos[i*3+1]=y+(Math.random()-0.5)*0.42;
    L.pos[i*3+2]=z+(Math.random()-0.5)*0.42;
    L.vel[i*3]=Math.cos(a)*sp*0.52+(dx||0)*sp*0.80;
    L.vel[i*3+1]=Math.sin(e)*sp*0.62+(mist?0.35:1.15);
    L.vel[i*3+2]=Math.sin(a)*sp*0.52+(dz||0)*sp*0.80;
    L.grav[i]=spark?1.6:(mist?0.35:5.2);
    L.drag[i]=spark?1.5:(mist?1.9:1.1);
    L.grow[i]=mist?1.5:0.25;
    L.s0[i]=(spark?0.100:(mist?0.44:0.26))*(0.55+Math.random()*0.95);
    L.size[i]=L.s0[i];
    L.a0[i]=spark?0.92:(mist?0.30:0.52);
    L.alpha[i]=L.a0[i];
    L.maxLife[i]=L.life[i]=spark?(0.55+Math.random()*0.65):(mist?0.95+Math.random()*0.80:0.60+Math.random()*0.70);
    L.col[i*3]=c[0]; L.col[i*3+1]=c[1]; L.col[i*3+2]=c[2];
  }
  L.geo.attributes.aColor.needsUpdate=true;
  L.geo.attributes.position.needsUpdate=true;
  L.geo.attributes.aSize.needsUpdate=true;
  L.geo.attributes.aAlpha.needsUpdate=true;
}
function wgInkUpdate(dt){
  if(!WORLD.ready||!WORLD.on||!WG_SUMIFX.layers.length)return;
  const d=Math.min(dt,0.05);
  for(const L of WG_SUMIFX.layers){
    let dirty=false;
    for(let i=0;i<L.N;i++){
      if(L.life[i]<=0)continue;
      dirty=true; L.life[i]-=d;
      if(L.life[i]<=0){ L.alpha[i]=0; L.size[i]=0; L.pos[i*3+1]=-999; continue; }
      const t=L.life[i]/L.maxLife[i];
      L.pos[i*3]+=L.vel[i*3]*d; L.pos[i*3+1]+=L.vel[i*3+1]*d; L.pos[i*3+2]+=L.vel[i*3+2]*d;
      L.vel[i*3+1]-=L.grav[i]*d;
      const dr=Math.max(0,1-L.drag[i]*d);
      L.vel[i*3]*=dr; L.vel[i*3+1]*=dr; L.vel[i*3+2]*=dr;
      const fade=t<0.22?t/0.22:(t>0.82?(1-t)/0.18:1);
      L.alpha[i]=L.a0[i]*Math.max(0,fade);
      L.size[i]=L.s0[i]*(1+L.grow[i]*(1-t));
    }
    if(dirty){
      L.geo.attributes.position.needsUpdate=true;
      L.geo.attributes.aAlpha.needsUpdate=true;
      L.geo.attributes.aSize.needsUpdate=true;
    }
  }
}
function wgInkPix(){
  const f=(typeof CAM!=='undefined'&&CAM.F)?CAM.F:2.2;
  const pr=WORLD.rdr?WORLD.rdr.getPixelRatio():1;
  WG_SUMIFX.uPix=f*(typeof H!=='undefined'?H:720)*0.5*pr;
  for(const L of WG_SUMIFX.layers) if(L.mat) L.mat.uniforms.uPix.value=WG_SUMIFX.uPix;
}

function wgWx(){ return { mood: WORLD.mood, weather: WORLD.weather, veil: WORLD.veil }; }

function wgUpdate(dt){
  if (!WORLD.ready || !WORLD.on) return;
  WORLD.T += dt;
  const T = WORLD.T;
  wgV78Update();

  // 灯笼/石灯地面光池：夜里亮起，黄昏微明
  if (WORLD.parts.pools) for (const p of WORLD.parts.pools){
    const k = WORLD.mood === 'night' ? 0.36 : (WORLD.mood === 'dusk' ? 0.14 : 0);
    p.material.opacity = k*(0.85 + 0.15*Math.sin(T*5 + p.position.x + p.position.z));
  }
  // 当前场景的动画（竹摇 / 落叶 / 旗幡 / 酒幌 / 水波 / 涟漪 / 舟橹 …）
  if (WORLD.cur && WORLD.cur.anim) WORLD.cur.anim(T, dt);

  // 云海漂移
  if (WORLD.parts.mists) for (const m of WORLD.parts.mists){
    const a = m.a + T*m.sp;
    m.m.position.x = Math.cos(a)*m.r;
    m.m.position.z = Math.sin(a)*m.r;
    m.m.position.y += Math.sin(T*0.3 + m.ph)*0.004;
    m.m.rotation.y = -a + Math.PI/2;
  }
  // 高云漂移
  if (WORLD.parts.clouds) for (const c of WORLD.parts.clouds){
    const a = c.a + T*c.sp;
    c.m.position.x = Math.cos(a)*c.r;
    c.m.position.z = Math.sin(a)*c.r;
    c.m.rotation.y = -a + Math.PI/2;
  }
  // 瀑布流滑
  if (WORLD.parts.fall && WORLD.parts.fall.material.map){
    WORLD.parts.fall.material.map.offset.y -= dt*0.55;
    WORLD.parts.fall.material.opacity = 0.62 + 0.13*Math.sin(T*2.1);
  }
  // 飞鸟盘旋
  if (WORLD.parts.birds) for (const b of WORLD.parts.birds){
    const a = b.a + T*b.sp*0.4;
    b.b.position.set(Math.cos(a)*b.r, b.y + Math.sin(T*0.5 + b.ph)*1.4, Math.sin(a)*b.r);
    b.b.rotation.y = -a;
    b.b.scale.y = 1 + Math.sin(T*7 + b.ph)*0.35;
  }
  // 落花
  const pt = WORLD.parts.petals;
  if (pt){
    const p = pt.pts.geometry.attributes.position;
    for (let i = 0; i < pt.seeds.length; i++){
      const s = pt.seeds[i];
      let y = p.getY(i) - dt*s.sp;
      if (y < 0.2){ y = 15 + Math.random()*3; }
      p.setX(i, p.getX(i) + (Math.sin(T*0.8 + s.ph)*s.sw*0.6 + WORLD.wind.x*(0.32 + WORLD.wind.gust*0.2))*dt);
      p.setZ(i, p.getZ(i) + (Math.cos(T*0.6 + s.ph*1.3)*s.sw*0.5 + WORLD.wind.z*0.32)*dt);
      p.setY(i, y);
    }
    p.needsUpdate = true;
  }
  // 天气（跟随镜头）：风驱动雨斜 / 雪飘，雨落地起涟漪，低空雨雾弥漫
  const wind = WORLD.wind;
  wind.gust = Math.sin(T*0.45)*0.32 + Math.sin(T*1.27)*0.16;      // 阵风起伏
  const wStr = wind.base + wind.gust;                              // 实时风力
  const wTx = wind.x * wStr, wTz = wind.z * wStr;                  // 风向*风力
  const rain = WORLD.parts.rain;
  const raining = WORLD.weather === 'rain';
  if (rain){
    const cx = Math.round(CAM.eye[0]/8)*8, cz = Math.round(CAM.eye[2]/8)*8;
    for (const L of rain.layers){
      if (!L.mesh.visible) continue;
      const p = L.mesh.geometry.attributes.position;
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
      p.needsUpdate = true;
      L.mesh.position.set(cx, 0, cz);
    }
  }
  // 落地涟漪：雨天周期性在镜头前地面触发扩散水圈
  const spl = WORLD.parts.splash;
  if (spl){
    if (raining){
      spl.acc += dt;
      if (spl.acc > 0.05){                       // 每 ~50ms 触发一圈
        spl.acc = 0;
        const r = spl.rings[spl.next]; spl.next = (spl.next+1) % spl.rings.length;
        r.on = true; r.age = 0; r.life = 0.7 + Math.random()*0.4;
        r.maxR = 0.35 + Math.random()*0.5;
        r.mesh.position.set(CAM.eye[0] + (Math.random()-0.5)*30, 0.06, CAM.eye[2] + (Math.random()-0.5)*30);
        r.mesh.visible = true;
      }
    }
    for (const r of spl.rings){
      if (!r.on) continue;
      r.age += dt;
      const u = r.age / r.life;
      if (u >= 1){ r.on = false; r.mesh.visible = false; continue; }
      const rad = 0.06 + r.maxR * u;
      r.mesh.scale.set(rad, rad, rad);
      if (r.mesh.material.uniforms && r.mesh.material.uniforms.uOpacity)
        r.mesh.material.uniforms.uOpacity.value = (1-u) * 0.78;
      else r.mesh.material.opacity = (1-u) * 0.5;
    }
  }
  // 低空雨雾
  if (WORLD.parts.rainMist) for (let i=0;i<WORLD.parts.rainMist.length;i++){
    const m = WORLD.parts.rainMist[i];
    m.visible = raining;
    if (raining){
      m.material.opacity = 0.16 + 0.04*Math.sin(T*0.6 + i);
      m.position.x = (i-1)*8 + Math.sin(T*0.2+i)*3 + wTx*0.5;
    }
  }
  const sn = WORLD.parts.snow;
  if (sn){
    const cx = Math.round(CAM.eye[0]/8)*8, cz = Math.round(CAM.eye[2]/8)*8;
    for (const L of sn.layers){
      if (!L.pts.visible) continue;
      const p = L.pts.geometry.attributes.position;
      for (let i = 0; i < L.n; i++){
        const s = L.flakes[i];
        let y = p.getY(i) - dt*s.sp;
        if (y < 0.2) y = 24;
        p.setY(i, y);
        p.setX(i, p.getX(i) + (Math.sin(T*0.7 + s.ph)*s.sw*0.5 + wTx*0.35)*dt);
        p.setZ(i, p.getZ(i) + (Math.cos(T*0.5 + s.ph*1.3)*s.sw*0.4 + wTz*0.35)*dt);
      }
      p.needsUpdate = true;
      L.pts.position.set(cx, 0, cz);
    }
  }

  // 角色 3D 替身（P2）：跟随战斗状态同步骨骼
  if (typeof wgSyncAvatars === 'function') wgSyncAvatars(dt);
  wgInkUpdate(dt);                     // 招式墨雾 / 金粉的物理与衰减
}

function wgRender(){
  if (!WORLD.ready || !WORLD.on) return;
  /* v19：真机按帧间隔自适应内部分辨率（软渲染不启用，避免干扰 A/B 验证）。
     持续 >24ms 降一档、<14ms 缓升；1.6s 才调一次，不产生呼吸式震荡。 */
  if (WG_V19_PERF && !WORLD.softGL && !WORLD.sharp){
    const now = performance.now();
    if (WG_V19_AUTO_LAST){
      const gap = now - WG_V19_AUTO_LAST;
      if (gap > 0 && gap < 300){
        WG_V19_AUTO_EMA = WG_V19_AUTO_EMA ? WG_V19_AUTO_EMA*0.9 + gap*0.1 : gap;
        WG_V19_AUTO_T += gap;
        if (WG_V19_AUTO_T > 1600){
          WG_V19_AUTO_T = 0;
          let pr = WG_V19_AUTO_PR;
          /* v22b：下限随画质档下放。轻度卡仍保 1.0（清晰优先）；
             持续严重掉帧（<22fps）才允许降到 0.80，避免「降到底还是卡」。 */
          const _qaTier = (typeof WORLD !== 'undefined' && WORLD.qaTier) | 0;
          const prFloor = WG_V21_Q
            ? (_qaTier >= 2 ? 0.80 : WG_V21_3D_FLOOR)
            : 0.66;
          if (WG_V19_AUTO_EMA > 24 && pr > prFloor) pr = Math.max(prFloor, pr*0.86);
          else if (WG_V19_AUTO_EMA < 14 && pr < WG_V19_PR_CAP) pr = Math.min(WG_V19_PR_CAP, pr*1.06);
          if (Math.abs(pr - WG_V19_AUTO_PR) > 0.005){ WG_V19_AUTO_PR = pr; WORLD.rdr.setPixelRatio(pr); }
        }
      }
    }
    WG_V19_AUTO_LAST = now;
  }
  wgInkPix();
  if (WG_V76_ON){
    WG_V76_U.time.value = WORLD.T;
    WG_V76_U.rain.value = (WORLD.weather === 'rain') ? 1 : 0;
    WG_V76_U.wind.value.set(WORLD.wind.x + (WORLD.wind.gust || 0) * 0.30, WORLD.wind.z);
    WG_V77_U.time.value = WORLD.T;
    WG_V77_U.wind.value.set(WORLD.wind.x + (WORLD.wind.gust || 0) * 0.30, WORLD.wind.z);
    WG_V77_U.rain.value = (WORLD.weather === 'rain') ? 1 : 0;
    WG_V76_STAT.frames++;
  }
  const c = WORLD.cam;
  if (Math.abs(c.fov - CAM.fov) > 0.01){ c.fov = CAM.fov; c.updateProjectionMatrix(); }
  c.position.set(CAM.eye[0], CAM.eye[1], CAM.eye[2]);
  // 震屏与 2D 同步（像素抖动 → 世界位移，量级很小）
  const sh = S.shake * SET.shake;
  if (sh > 0.2){
    const kx = (Math.random()-0.5)*sh*0.004, ky = (Math.random()-0.5)*sh*0.004;
    c.position.x += CAM.AX[0]*kx - CAM.AY[0]*ky;
    c.position.y += CAM.AX[1]*kx - CAM.AY[1]*ky;
    c.position.z += CAM.AX[2]*kx - CAM.AY[2]*ky;
  }
  c.lookAt(CAM.tgt[0], CAM.tgt[1], CAM.tgt[2]);
  wgSunShadowDress(WORLD.scene);
  /* v70b：主场景只渲染 layer 0；技能光环 sprite 在 layer 1，等画风后处理
     输出完再叠加，任何画风下四色都原样上屏。 */
  c.layers.set(0);
  if (WORLD.post && WORLD.post.enabled !== false){
    /* v70：把两名角色当前光环色送进着色器，六款画风下都保住原色。 */
    try {
      const cs = window.__wgAuraCols;
      if (cs && cs.length >= 2){
        WORLD.post.mat.uniforms.uAuraA.value.set(cs[0][0], cs[0][1], cs[0][2]);
        WORLD.post.mat.uniforms.uAuraB.value.set(cs[1][0], cs[1][1], cs[1][2]);
      }
    } catch(e){}
    /* v81：花迹随风已删除，这三个 uniform 仅为兼容占位（着色器不再声明），
       写入无副作用，保留以免旧探针/钩子报错。 */
    try {
      const up = WORLD.post.mat.uniforms;
      up.uWgTime.value = WORLD.T;
      up.uWgRain.value = (WORLD.weather === 'rain') ? 1 : 0;
      up.uWgWind.value.set(WORLD.wind.x + (WORLD.wind.gust || 0) * 0.30, WORLD.wind.z * 0.55);
    } catch(e){}
    // v47：画风切换过渡（墙钟驱动，低帧率也不会拖长）
    if (WORLD.post.transT < 1){
      const x = Math.min(1, (performance.now() - WORLD.post.transStart) / WORLD.post.transDur);
      WORLD.post.mat.uniforms.uMix.value = x*x*(3.0-2.0*x);
      if (x >= 1){
        WORLD.post.transT = 1;
        WORLD.post.mat.uniforms.uStyleA.value = WORLD.post.mat.uniforms.uStyleB.value;
        WORLD.post.mat.uniforms.uMix.value = 0;
      }
    }
    WORLD.rdr.setRenderTarget(WORLD.post.rt);
    WORLD.rdr.clear();
    WORLD.rdr.render(WORLD.scene, c);
    WORLD.rdr.setRenderTarget(null);
    WORLD.rdr.clear();
    WORLD.rdr.render(WORLD.post.scene, WORLD.post.cam);
  } else {
    WORLD.rdr.render(WORLD.scene, c);
  }
  /* v70b：后处理之后叠加光环层，绕开画风 shader 的单色化/套色。 */
  try {
    if (WORLD.auraLayerOn){
      const ac = WORLD.rdr.autoClear;
      c.layers.set(1);
      WORLD.rdr.autoClear = false;
      WORLD.rdr.render(WORLD.scene, c);
      WORLD.rdr.autoClear = ac;
      c.layers.set(0);
    }
  } catch(e){ c.layers.set(0); }
}

/* ---------- 设置面板联动：3D 江湖 / 时辰 / 天时 / 场景 ---------- */
function wgApplySettings(){
  try{                                   // 顶层 applySettings() 可能早于本模块求值，安全兜底
    WORLD.on = !!SET.world;
    if (WORLD.cv) WORLD.cv.style.display = WORLD.on ? '' : 'none';
    if (!WORLD.ready) return;
    // 时辰 / 天时：0 = 每回合随机（默认），>0 = 锁定面板选中的那一项
    if (typeof SET !== 'undefined'){
      if (SET.mood    > 0) wgSetMood(WG_MOOD_NAMES[SET.mood-1] || 'day');
      if (SET.weather > 0) wgSetWeather(WG_WEATHER_NAMES[SET.weather-1] || 'clear');
      else wgSetWeather(WORLD.weather);
    }
    if (SET.scene !== undefined){        // 指定场景立即生效；随机由每回合 beginRound 抽取
      const want = (typeof SET.scene === 'number') ? (WG_SCENE_NAMES[SET.scene] || 'random') : SET.scene;
      if (want !== 'random') wgSetScene(want);
    }
  }catch(_){ }
}

/* ==========================================================
   六侠电影式演出：入场特写 / 双人对峙 / 胜者结算
   —— 直接驱动真实角色与 poseOf 招式，不另做假模型、不结算伤害。
   —— 相机仍写入共享 CAM，因此 WebGL 角色、2D 特效与投影完全同镜。
   ========================================================== */
const CINE_PROFILE = {
  liu:  { title:'一笔破山河', intro:'normal', win:'j3',      quote:'笔墨未尽，拳脚先至。', victory:'纸上千行，不如手上一招。',
          pose:{ armF:0.22, armB:-0.04, armUp:0.04, twist:0.20, lean:0.06, arch:0.06, crouch:0.05, knee:0.45 } },
  jian: { title:'听雪剑客',   intro:'normal', win:'counter', quote:'剑未出鞘，先问己心。',   victory:'剑归鞘，尘归尘。',
          pose:{ armF:0.30, armB:0.16, armUp:0.10, twist:0.14, lean:0.10, arch:0.04, crouch:0.05, knee:0.45 } },
  gong: { title:'穿云弓',     intro:'normal', win:'j3',      quote:'弦响之处，风云让路。',   victory:'这一箭，名曰定局。',
          pose:{ armF:0.12, armB:0.22, armUp:0.04, twist:0.06, lean:0.06, arch:0.04, crouch:0.05, knee:0.45 } },
  biao: { title:'无影镖',     intro:'risk',   win:'counter', quote:'看清这一镖，再谈胜负。', victory:'影过，无痕。',
          pose:{ armF:0.20, armB:0.10, armUp:0.02, twist:0.16, lean:0.06, arch:0.04, crouch:0.05, knee:0.45 } },
  gun:  { title:'镇岳棍',     intro:'j3',     win:'normal',  quote:'山不言语，棍下有声。',   victory:'山还在，你且去。',
          pose:{ armF:0.14, armB:0.22, armUp:0.06, twist:0.10, lean:0.06, arch:0.04, crouch:0.05, knee:0.45 } },
  san:  { title:'花间伞',     intro:'normal', win:'counter', quote:'伞下听雨，也听人心。',   victory:'花开了，雨停了。',
          pose:{ armF:0.10, armB:0.20, armUp:-0.02, twist:0.04, lean:0.04, arch:0.02, crouch:0.05, knee:0.45 } }
};
const CINE = { mode:null, t:0, dur:0, step:-1, parts:[], current:null,
               introSides:{P:false,E:false}, tech:null, winner:null, win:false };
const elCine      = document.getElementById('cine');
const elCineCard  = document.getElementById('cineCard');
const elCineKick  = document.getElementById('cineKicker');
const elCineName  = document.getElementById('cineName');
const elCineTitle = document.getElementById('cineTitle');
const elCineQuote = document.getElementById('cineQuote');
const elCineSeal  = document.getElementById('cineSeal');
const cineClamp = (v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const cineSmooth = v=>{ const x=cineClamp(v); return x*x*(3-2*x); };
function cineReplay(el){ if(!el) return; el.style.animation='none'; void el.offsetWidth; el.style.animation=''; }
function cineSide(side){ return side==='P' ? P : E; }
function cineToX(side){ return side==='P' ? -CFG.startX : CFG.startX; }
function cineFromX(side){ const dir=side==='P'?1:-1; return cineToX(side)-dir*CFG.entranceRun; }
function cineClearAttack(f){ if(f){ f.attack=null; f.atkOutro=0; } }

/* 用角色自己的招式做展示。只改姿态输入，不进入 updateFighter，故不会命中或发 projectile。 */
function cineDriveAttack(f, key, local, dur){
  if (!f || !f.char || !f.char.ATT[key]){ cineClearAttack(f); return; }
  const lead=0.18, tail=0.26;
  if (local < lead || local > dur-tail){ cineClearAttack(f); return; }
  const d=f.char.ATT[key], total=d.startup+d.active+d.recovery;
  const tt=cineClamp((local-lead)/Math.max(0.1,dur-lead-tail))*total;
  let phase='startup', t=tt;
  if (tt >= d.startup+d.active){ phase='recovery'; t=tt-d.startup-d.active; }
  else if (tt >= d.startup){ phase='active'; t=tt-d.startup; }
  if (!f.attack || f.attack.def !== d){
    f.attack={def:d,t,phase,hitDone:true,fxDone:true,fromChain:false,hitN:0,lastHit:-999};
  } else { f.attack.t=t; f.attack.phase=phase; f.attack.hitDone=true; f.attack.fxDone=true; }
}
function cineCard(f, kind, index){
  const p=CINE_PROFILE[f.char.id] || CINE_PROFILE.liu;
  const result=(kind==='result');
  elCine.dataset.side=(f.team==='E'?'E':'P');
  elCine.style.setProperty('--cineAccent', f.char.accent || '#d6b078');
  elCineKick.textContent=result ? '此 战 已 定 · 胜 者' : (f.team==='P'?'壹 · 玩 家 登 场':'贰 · 对 手 登 场');
  elCineName.textContent=result ? (CINE.win?'胜':'败') : f.char.name;
  elCineTitle.textContent=result ? (f.char.name+' · '+p.title) : p.title;
  elCineQuote.textContent=result ? p.victory : p.quote;
  elCineSeal.textContent=f.char.el ? f.char.el.n : f.char.weapon;
  elCine.classList.remove('hide');
  cineReplay(elCineCard); cineReplay(elCineSeal);
}
function cineDualCard(){
  elCine.dataset.side='dual';
  elCine.style.setProperty('--cineAccent','#d6b078');
  elCineKick.textContent='双 方 就 位';
  elCineName.textContent='开 战';
  elCineTitle.textContent=P.char.name+'  ·  '+E.char.name;
  elCineQuote.textContent='招 式 无 眼 · 请 赐 教';
  elCineSeal.textContent='战';
  cineReplay(elCineCard);
}
function cineReset(){
  CINE.mode=null; CINE.t=0; CINE.step=-1; CINE.current=null; CINE.winner=null;
  if (elCine) elCine.classList.add('hide');
  document.body.classList.remove('cine-active');
  if (typeof P!=='undefined' && P){ cineClearAttack(P); cineClearAttack(E); P._cinePose=null; E._cinePose=null; }
}

function cineStartIntro(entP, entE, tech){
  cineReset();
  CINE.mode='intro'; CINE.t=0; CINE.step=-1; CINE.tech=tech || null;
  CINE.introSides={P:!!entP,E:!!entE}; CINE.parts=[];
  // v40：4.55s -> 2.60s；低帧率下原本会被 dt clamp 拉成十几秒，像卡住
  if (entP) CINE.parts.push({side:'P',dur:WG_V40_CINE ? 1.00 : 1.80});
  if (entE) CINE.parts.push({side:'E',dur:WG_V40_CINE ? 1.00 : 1.80});
  CINE.parts.push({side:'dual',dur:WG_V40_CINE ? 0.60 : 0.95});
  CINE.dur=CINE.parts.reduce((n,p)=>n+p.dur,0);
  CINE.t0=wgCineNow();
  S.phase='intro'; S.running=false; S.over=false; S.overT=0; S.entLock=0;
  document.body.classList.add('cine-active');
  elCine.classList.remove('hide');
  for (const side of ['P','E']){
    const f=cineSide(side); cineClearAttack(f);
    f._cinePose=(CINE_PROFILE[f.char.id]||CINE_PROFILE.liu).pose;  // 电影专属站姿，避免待机前伸遮挡镜头
    f.entering=0; f.vel.x=f.vel.y=f.vel.z=0; f.pos.y=0; f.pos.z=0;
    f.pos.x=CINE.introSides[side] ? cineFromX(side) : cineToX(side);
  }
  cineUpdateIntro(0);
}
function cineIntroLocate(t){
  let acc=0;
  for (let i=0;i<CINE.parts.length;i++){
    const p=CINE.parts[i];
    if (t < acc+p.dur || i===CINE.parts.length-1) return {index:i,part:p,local:Math.max(0,t-acc)};
    acc+=p.dur;
  }
  return {index:0,part:CINE.parts[0],local:0};
}
function cineUpdateIntro(dt){
  if (CINE.mode!=='intro') return;
  // v40：墙钟计时，不受 frame 的 dt clamp / 追帧上限影响
  CINE.t = WG_V40_CINE ? Math.min(CINE.dur, (wgCineNow()-(CINE.t0||wgCineNow()))/1000)
                       : Math.min(CINE.dur, CINE.t+dt);
  const loc=cineIntroLocate(CINE.t), part=loc.part, side=part.side;
  if (CINE.step!==loc.index){
    CINE.step=loc.index; part.dusted=false;
    if (side==='dual') cineDualCard(); else cineCard(cineSide(side),'intro',loc.index);
    if (typeof sfxSwap==='function') sfxSwap();
  }
  CINE.current={side,local:loc.local,dur:part.dur,index:loc.index};
  for (const sd of ['P','E']){
    const f=cineSide(sd);
    if (!CINE.introSides[sd]){ f.pos.x=cineToX(sd); cineClearAttack(f); continue; }
    const own=CINE.parts.findIndex(p=>p.side===sd);
    if (side==='dual' || loc.index>own){ f.pos.x=cineToX(sd); cineClearAttack(f); continue; }
    if (loc.index<own){ f.pos.x=cineFromX(sd); cineClearAttack(f); continue; }
    const u=cineClamp(loc.local/part.dur);
    const move=cineSmooth(u/0.72);
    f.pos.x=cineFromX(sd)+(cineToX(sd)-cineFromX(sd))*move;
    f.pos.y=0; f.pos.z=0; f.vel.x=f.vel.y=f.vel.z=0;
    cineDriveAttack(f,(CINE_PROFILE[f.char.id]||CINE_PROFILE.liu).intro,loc.local,part.dur);
    if (u>=0.72 && !part.dusted){
      part.dusted=true; f.pos.x=cineToX(sd);
      dust(f.pos.x,f.pos.z,8); addMark(f.pos.x,f.pos.z,1.35,0.22,f.char.el.c);
    }
  }
  if (CINE.t>=CINE.dur) cineFinishIntro(false);
}
function cineFinishIntro(skipped){
  if (CINE.mode!=='intro') return;
  const tech=CINE.tech;
  for (const sd of ['P','E']){
    const f=cineSide(sd);
    if (CINE.introSides[sd]) f.pos.x=cineToX(sd);
    f.pos.y=0; f.pos.z=0; f.vel.x=f.vel.y=f.vel.z=0;
    f.entering=0; f.entFromX=f.entToX=null; f.entLandX=f.pos.x; f.entLandZ=0;
    f.invuln=Math.max(f.invuln,0.12); cineClearAttack(f);
  }
  CINE.mode=null; CINE.current=null; CINE.tech=null;
  elCine.classList.add('hide'); document.body.classList.remove('cine-active');
  P._cinePose=null; E._cinePose=null;
  pendingEntrance=null; S.phase='fight'; S.running=true; S.over=false; S.overT=0; S.entLock=0;
  clearDown(); refreshTeamPips();
  if (!skipped) triggerInkSplash(iW/2,iH/2,{scale:0.82,stroke:true});
  // 保留车轮战「替补登场技」：特写落位后才真正起手，双方已可正常应战。
  if (tech){ const f=cineSide(tech); if (f && !f.dead) startAttack(f,f.char.ATT.normal); }
}

function cineStartResult(win){
  cineReset();
  CINE.mode='result'; CINE.t=0; CINE.dur=WG_V40_CINE ? 2.40 : 3.65; CINE.win=!!win;
  CINE.t0=wgCineNow();
  CINE.winner=win?P:E;
  const w=CINE.winner, l=win?E:P;
  cineClearAttack(w); cineClearAttack(l);
  w._cinePose=(CINE_PROFILE[w.char.id]||CINE_PROFILE.liu).pose; l._cinePose=null;
  w.pos.y=0; w.vel.x=w.vel.y=w.vel.z=0; w.kd=0; w.hitStun=0; w.guarding=false;
  S.phase='result'; S.running=false; S.stT=CINE.dur; S.resultShown=false;
  document.body.classList.add('cine-active');
  cineCard(w,'result',0);
  cineUpdateResult(0);
}
function cineUpdateResult(dt){
  if (CINE.mode!=='result' || !CINE.winner) return;
  CINE.t = WG_V40_CINE ? Math.min(CINE.dur, (wgCineNow()-(CINE.t0||wgCineNow()))/1000)
                       : Math.min(CINE.dur, CINE.t+dt);
  if (WG_V40_CINE) S.stT = Math.max(0, CINE.dur - CINE.t);
  const w=CINE.winner, p=CINE_PROFILE[w.char.id]||CINE_PROFILE.liu;
  // 结算：胜者保持定场站姿，不播终结技（避免弓横在身前 / 兵器遮挡门面）
  cineClearAttack(w);
  w.vel.x=w.vel.y=w.vel.z=0;
}
function cineSkip(){
  if (CINE.mode==='intro'){ cineFinishIntro(true); return true; }
  if (CINE.mode==='result'){
    CINE.t=CINE.dur; cineClearAttack(CINE.winner); S.stT=0;
    elCine.classList.add('hide'); document.body.classList.remove('cine-active'); return true;
  }
  return false;
}
if (document.getElementById('cineSkip')) document.getElementById('cineSkip').addEventListener('click',cineSkip);
window.addEventListener('keydown',e=>{
  if (!CINE.mode) return;
  if (e.code==='Space'||e.code==='Enter'||e.code==='Escape'){
    e.preventDefault(); e.stopImmediatePropagation(); cineSkip();
  }
},true);

/* 镜头覆盖：先让原战斗相机求解，再在特写段覆盖；对峙结尾平滑混回原相机。 */
const cineBaseCamera=updateCamera;
function cineWriteCam(eye,tgt,fov,base,blend){
  const k=blend==null?1:cineClamp(blend);
  for (let i=0;i<3;i++){
    CAM.eye[i]=base?lerp(base.eye[i],eye[i],k):eye[i];
    CAM.tgt[i]=base?lerp(base.tgt[i],tgt[i],k):tgt[i];
  }
  CAM.fov=base?lerp(base.fov,fov,k):fov;
  setCamBasis();
}
function cineActorCamera(f,local,dur,result){
  const u=cineClamp(local/Math.max(0.01,dur));
  const fwd=f.team==='P'?1:-1, sd=f.team==='P'?-1:1;
  const arc=Math.sin(u*Math.PI);
  // 近侧面、视线近乎水平对头部：朝上的伞盖/弓臂呈边缘薄条，不再把脸身全挡。
  const front=(result?1.35:1.45)-0.20*arc;
  const lateral=sd*((result?2.55:2.70)-0.20*u);
  const headY=f.pos.y+1.42;
  const eye=[f.pos.x+fwd*front, headY-0.05+0.10*arc, f.pos.z+lateral];
  const tgt=[f.pos.x+fwd*0.05, headY+fwd*0.0, f.pos.z];
  // 字卡在左（P）就把角色放到画面右侧，字卡在右（E）则相反。
  const right=vnorm(vcross(vsub(tgt,eye),[0,1,0]));
  const shift=f.team==='P'?-0.30:0.30;
  for(let i=0;i<3;i++) tgt[i]+=right[i]*shift;
  cineWriteCam(eye,tgt,result?44:45,null,1);
}
updateCamera=function(dt){
  cineBaseCamera(dt);
  if (CINE.mode==='intro' && CINE.current){
    const c=CINE.current;
    if (c.side==='dual'){
      const base={eye:CAM.eye.slice(),tgt:CAM.tgt.slice(),fov:CAM.fov};
      const mx=(P.pos.x+E.pos.x)/2, mz=(P.pos.z+E.pos.z)/2, u=cineClamp(c.local/c.dur);
      const eye=[mx-0.35,2.45,mz+6.7], tgt=[mx,1.03,mz];
      cineWriteCam(eye,tgt,46,base,cineSmooth((u-0.38)/0.62));
    } else cineActorCamera(cineSide(c.side),c.local,c.dur,false);
  } else if (CINE.mode==='result' && CINE.winner){
    cineActorCamera(CINE.winner,Math.min(CINE.t,2.6),2.6,true);
  }
};
