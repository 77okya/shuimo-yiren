/* ==================================================================
   水墨异人 · 群侠传  v10 —— 六侠「分件刚性骨架」精模
   ------------------------------------------------------------------
   为什么重写（v9 的根因，不是调参能修）：
     v8 图生 3D 输出的是「无骨骼的单一静态网格」，宽袍把两条腿、
     两只袖子连成同一张连续面；v9 用「顶点到骨段距离」软蒙皮，
     左右肢体权重必然互相混 -> 腿分不开、手分不开、抬臂拉布面。
     加上固定 alpha 的逐帧 slerp（帧率相关、无惯性）-> 动作发顿。
   v10 路线：
     ① 每个肢体是独立网格，100% 刚性挂到自己的骨骼（无权重混合），
        关节旋转驱动刚性段，左右天然彻底分离、不再有橡皮拉伸。
     ② 帧率无关的临界阻尼弹簧（有加速/减速/惯性）替代固定 slerp。
     ③ 骨架扩到 37+ 骨：手腕、脚踝、头、发、左右袍摆、每手 5 指 × 2 节。
     ④ 头/五官/发丝/衣襟/衣纹/五指/靴/袍摆全部独立建模，
        每侠 10000+ 三角面，六侠配色·发型·衣型·兵器各不相同。
     ⑤ 60 招 poseOf / PACE / 伤害 / 判定 / 击飞 / 特效 / 天气 / 演出全部不动；
        只换「身体怎么建」与「骨骼怎么追目标」。
   回退：默认 v10；?rig=0 -> v9 自动蒙皮图生3D；?spr=0 -> 旧 3D 体块；
         ?hero3d=0 -> v7 立绘；?av3d=0 -> 2D 火柴人。
   ================================================================== */

/* ---------------- 六侠规格：低饱和水墨，但彼此拉得开 ---------------- */
const WG_V10_SPEC = {
  liu:  { robe:0x23211d, robe2:0x35312a, trim:0x3f5f57, skin:0xc7b49c,
          hair:0x14120f, hairStyle:'topknot', weapon:'none',      build:1.00, shoulder:1.00, skirt:1.00 },
  jian: { robe:0xc4c0b5, robe2:0xa9a598, trim:0x6f8290, skin:0xd8c4ab,
          hair:0x1b1916, hairStyle:'crown',   weapon:'katana',    build:0.98, shoulder:0.96, skirt:0.94 },
  gong: { robe:0x494034, robe2:0x5d5140, trim:0x775c34, skin:0xc4a98c,
          hair:0x171410, hairStyle:'long',    weapon:'bow',       build:1.00, shoulder:1.02, skirt:0.82 },
  biao: { robe:0x29292c, robe2:0x3b3936, trim:0x6a3731, skin:0xc0a68d,
          hair:0x121110, hairStyle:'short',   weapon:'dart',      build:0.97, shoulder:0.95, skirt:0.72 },
  gun:  { robe:0x3b4537, robe2:0x4b5542, trim:0x587042, skin:0xbea184,
          hair:0x141310, hairStyle:'bun',     weapon:'staff',     build:1.12, shoulder:1.14, skirt:0.78 },
  san:  { robe:0x494052, robe2:0x605669, trim:0x7d6782, skin:0xd6c0b0,
          hair:0x171318, hairStyle:'double',  weapon:'umbrella',  build:0.96, shoulder:0.94, skirt:1.14 }
};

/* ---------------- v12 人体比例档（用户反馈「比例不协调」）----------------
   v11.1 实测量测：头高 0.349 / 身高 1.89 ≈ 5.4 头身（Q 版），
   腿占身高 42%，袍摆半径 0.300 > 肩袖外缘 0.259 → A 字锥裙 + 大头短腿。
   heroic：头/发缩 0.83（≈6.8 头身）、骨盆 +0.10 且腿骨与腿几何同步加长、
   肩 0.185→0.205（肩宽≈2.3 头宽）、袍身横向收 8%、袍摆缩短 12%。
   只改 rest 偏移与几何缩放；60 招角度 / PACE / 判定 / 击飞 / 特效一律不动。
   ?prop=old 回退 v11.1 原比例；?grip=0 只关闭左手副握。 */
function wgV10Prop(){
  let old = false, noGrip = false;
  try {
    const q = new URLSearchParams(location.search);
    old = (q.get('prop') === 'old'); noGrip = (q.get('grip') === '0');
  } catch(e){}
  return old
    ? { hipOff:0, legU:0.40, legF:0.36, sh:0.185, headScale:1.00,
        robeW:1.00, robeX:1.00, chestW:1.00, skirtW:1.00, skirtL:1.00,
        gripBoth:false, name:'old' }
    /* v12.1 实拍：胸袍跟着一起收会让肩关节球露在袍外（浅色圆球穿帮），
       故 chestW=1 不缩；A 字感主要来自袍摆，单独再收 skirtW=0.84 并缩短。 */
    : { hipOff:0.10, legU:0.45, legF:0.41, sh:0.205, headScale:0.83,
        robeW:0.92, robeX:0.96, chestW:1.00, skirtW:0.84, skirtL:0.82,
        gripBoth:!noGrip, name:'heroic' };
}
const WG_V10_PROP = wgV10Prop();

/* ==================================================================
   v16 步态落地 / 手型 / 视觉比例（2026-11-13）
   ------------------------------------------------------------------
   诊断（probe_v16_scan.js：逐帧骨骼世界坐标 + 同机位近景实拍）：
   ① 走路时两只靴底同时离地（w90 最低约 0.10、w270 约 0.06），没有支撑脚，
      整个人浮在影子上方。wgApplyJ 只解「方向」不解「位置」，poseOf 的脚 y
      全被转成小腿方向，抬脚量被放大且双脚同相腾空。
   ② 20 根指骨虽有静态握拳，但 gripT 只由「是否持械/出招」决定且双手共用，
      走路/待机/收势手型完全不变；前臂摆到水平时手腕无补偿，手指轴从朝下
      翻成水平前伸、掌心朝上摊开（用户实拍里的「端盘子」）。
   ③ 袍摆 fan 从骨盆垂到膝下（skR 包围盒 Y 跨度 0.675、末端 y≈0.35），
      把整条大腿和另一条腿盖住 → 只剩一根小腿、下半身读成钟形；
      袖口半径 0.101 是掌半宽 0.060 的 1.7 倍 → 喇叭袖吃掉手。
   全部只在 3D 层后处理 / 几何缩放；不改任何已确认的风格锚点与动作数值。
   ?look=0 精确回退 v15（几何系数取原值，两个新函数不执行）。
   ================================================================== */
let WG_V16_LOOK = true;
try { if (new URLSearchParams(location.search).get('look') === '0') WG_V16_LOOK = false; } catch(e){}
const WG_V16_SKIRT_L = 0.64;   /* 袍摆纵向：末端从膝下抬到膝上 */
const WG_V16_SKIRT_W = 0.76;   /* 袍摆横向：不再比肩还宽 */
const WG_V16_CUFF    = 0.82;   /* 袖口半径（只收袖口端，保留肩端） */
const WG_V16_STEP    = 0.70;   /* 3D 步幅收敛（主源 J 不动，2D 不受影响） */
const _v16box = new THREE.Box3();
const _v16dir = new THREE.Vector3(), _v16want = new THREE.Vector3();
const _v16qW = new THREE.Quaternion(), _v16qP = new THREE.Quaternion();
const _v16qC = new THREE.Quaternion(), _v16qI = new THREE.Quaternion();
const _v16qAdj = new THREE.Quaternion();

/* ==================================================================
   v17 待机稳定层（2026-11-14）
   ------------------------------------------------------------------
   诊断（probe_v17_twitch.js：待机静止 80 帧逐帧世界四元数 + 分层回退）：
   ① 站定后全身 dq 永不收敛（墨客后 20 帧 0.056、苏烟 0.234 rad/帧）；
      苏烟 weapon/wrR/elL 是每帧恒定 0.027–0.036 rad 的匀速漂移 ——
      呼吸 8 路 + sway 6 路 + AUX 3 路共 13+ 路不同频率正弦永不停，
      持械链「抵消父链」目标每帧重算，形成持续追踪误差。
   ② 关掉 look / motion / gripfix 全部新层后苏烟仍 0.197 —— 不是 v16 引入，
      是 v10 基础层「待机永不静止」。
   ③ 软渲染低帧率下 WORLD.T 步长不稳，acc（二阶差分）放大 4.2 倍。
   改法：站定后把次级微动平滑收敛到 8%（保留一丝呼吸，不做雕塑）；
        主姿 poseOf 向固定相位锚点混合，杀掉 IK 放大的匀速漂移；
        次级动作改用限速时钟 av._calmT；AUX 弹簧子步积分防低帧率发散；
        持械链在完全静止时锚定武器局部朝向，不再每帧重算抵消；
        腕姿态强度与贴地补偿加平滑 / 死区。
   一旦出招 / 移动 / 受击，0.030s 内完全恢复 v16 行为，起手不迟钝。
   不改 60 招 def / 判定 / PACE / 几何 / 面数 / 已确认动作数值。
   ?calm=0 精确回退 v16。
   ================================================================== */
let WG_V17_CALM = true;
try { if (new URLSearchParams(location.search).get('calm') === '0') WG_V17_CALM = false; } catch(e){}
const WG_V17_QUIET_TAU = 0.22;   /* 站定起效：约 0.65s 真正静下来 */
const WG_V17_WAKE_TAU  = 0.030;  /* 动作解除：约 0.09s 恢复，不拖慢起步/起手 */
const WG_V17_FLOOR     = 0.08;   /* 站定后保留的次级动作幅度 */
const WG_V17_DTCAP     = 0.033;  /* 次级时钟单帧上限（约 30fps） */
const WG_V17_AUX_H     = 0.016;  /* AUX 弹簧显式欧拉最大子步（低帧率不发散） */
/* ==================================================================
   v18 动作平顺层：走路 / 出招「乱晃、一顿一顿、不像人」修复
   ------------------------------------------------------------------
   量化诊断（probe_v18_motion.js，六侠分层回退）：
     · 不稳时钟把走路 jerk 放大 9–12 倍；全回退到 all0 反而更差 -> 病根在基础层
     · wgV10Spring 显式欧拉 tau=0.058 / d=0.078 时 c*d=2.69>2 必振荡
     · d 钳在 0.05，WORLD.T 却按 0.078 累加，姿态相位与积分时间脱节
     · attackEnv startup(-0.27) -> active(+1.14) 是硬阶跃，两侠固定第 6 帧尖峰
     · tau 三态 / idleW / moving / busy / grounded 全是 0-1 硬门控
     · 运动时 8 路呼吸 + 头部视线 + 腕角速度跟随仍全开，叠在主动作上
   本层只改 3D 驱动：子步积分、时间同步、门控平滑、目标限速、次级动作让位。
   不改 60 招 def / 判定 / PACE / 几何 / 面数 / 骨骼。?smooth=0 精确回退 v17.3。
   ================================================================== */
let WG_V18_SMOOTH = true;
try { if (new URLSearchParams(location.search).get('smooth') === '0') WG_V18_SMOOTH = false; } catch(e){}
/* ==================================================================
   v19 体验层（2026-11-16）：卡顿 / 体型偏胖 / 持械穿模
   ------------------------------------------------------------------
   诊断（probe_v19_diag.js + probe_v19_diag2.js + 六侠近景实拍）：
     ① 每帧 412–438 draw calls / 场景 737 Mesh（309 个 frustumCulled=false）
        / 163k 三角面 / ~490 次 updateWorldMatrix；真机 DPR 上限 1.5 且恒开 MSAA。
     ② 腰腹水平跨度 0.552–0.614、身高 ~2.0，腰/胸 = 1.00–1.22（腰比胸还宽）
        -> 桶腰，和 v12 heroic 已收窄的胸不相称。
     ③ 待机持械手是「张开的五指掌」，杆身正穿掌心：武器 rest 挂点
        (0.012,-0.055,0) 落在掌半宽 0.060 内，v16 把指骨弯角从 1.00/1.16
        降到 0.42/0.46 后不再环握；武器 AABB 与前臂袖 AABB 待机就相交
        0.059/0.103/0.095/0.148；全招式 bodyMin 沈弦 0.175 / 聂七 0.166 擦躯干，
        legMin 0.025–0.035 擦腿。
   本层：收窄腰胸袖 + 持械侧环握 + 挂点移到指腹 + 合并 Mesh 矩阵固化
        + 去掉重复全树矩阵更新 + 渲染像素比/抗锯齿与自适应降档。
   不改 60 招 def / 判定 / PACE / 动作状态机 / 主源 HTML 一行。
   ?fit=0 精确回退 v18.2；?perf=0 单独关渲染侧优化。
   ================================================================== */
let WG_V19_FIT = true;
try { if (new URLSearchParams(location.search).get('fit') === '0') WG_V19_FIT = false; } catch(e){}
const WG_V19_WAIST  = 0.87;   /* 腰腹横向收窄 */
const WG_V19_CHEST  = 0.96;   /* 胸身横向收窄 */
const WG_V19_SLEEVE = 0.92;   /* 袖筒横向收窄 */
const WG_V19_SKIRT  = 0.96;   /* 袍摆再收一点 */
const WG_V19_BUILD  = 0.55;   /* 体型差异收敛（铁山 1.12 -> 1.066） */
const WG_V19_HAND_Z  = 1.60; /* 持械侧握紧强度 */
const WG_V19_HOLD_RX = 0.70; /* 环握：指根绕 X（按指骨 z 镜像） */
const WG_V19_HOLD_RB = 0.72; /* 环握：指中节继续卷 */
const WG_V19_HOLD_RZ = 0.20; /* 环握：轻微内扣 */
const WG_V19_GRIP_X  = 0.012;/* r2：挂点保持掌心原位，靠手指包住杆（前移会「握空」） */
const WG_V19_GRIP_Y  = -0.055;
const WG_V19_POMMEL  = 0.55; /* 剑柄尾/流苏缩短，不再插进大腿 */
const WG_V19_KATANA_IA = 0.56;/* r3：待机剑倾角 0.85 -> 0.56，柄尾不再斜穿腰腹 */
const WG_V18_H      = 0.016;  /* 主弹簧最大子步（60fps 对齐），低帧率不振荡 */
const WG_V18_TAU_T  = 0.060;  /* tau 三态切换的平滑时间 */
const WG_V18_RATE   = 14.0;   /* 姿态目标最大角速度 rad/s，削起手/命中阶跃 */
const WG_V18_SECOND = 0.28;   /* 运动时次级微动保留比例（呼吸让位主动作） */
/* 通用帧率无关标量平滑：首帧直接取目标，杜绝起步瞬间从 0 爬升 */
function wgV18Lerp(av, key, target, d, tau){
  if (av[key] == null) av[key] = target;
  else av[key] += (target - av[key])*(1 - Math.exp(-d/tau));
  return av[key];
}
/* 运动强度：走路 / 出招 / 受击时次级微动让位给主动作，才符合人体动作层级 */
function wgV18Motion(av, f, d){
  const spd = Math.hypot(f.vel.x, f.vel.z);
  const raw = Math.max(Math.min(1, spd/2.6),
               f.attack ? 1 : 0,
               (f.hitStun||0) > 0 ? 0.8 : 0,
               (f.dodgeT||0) > 0 ? 0.8 : 0);
  av._motionW = wgV18Lerp(av, '_motionW', raw, d, 0.075);
  return 1 - (1-WG_V18_SECOND)*av._motionW;
}
/* 主骨姿态目标速率限幅：只限「目标」不改 _q/_w 弹簧状态。
   attackEnv 的 1.4 rad 阶跃被拉成约 6 帧匀速推进，起手有加速过程，
   最终幅度一分不少（招式判定与 poseOf 完全不变）。 */
const WG_V18_JS_TAU = 0.028;   /* 腿部关节坐标 C1 滤波时间常数 */
const WG_V18_JS = ['knF','ftF','knB','ftB'];
/* v18：poseOf 走路用 lift = max(0, sin(rp))，rp=π 处导数折断 -> 脚/膝角速度
   突变；两侠稳定 60fps 都在第 15/16 帧出现固定 jerk 峰（分层全回退也在）。
   对四条腿的关节坐标做临界阻尼二阶滤波（带速度状态）：稳态无偏、不改步幅，
   只削掉折点的角加速度尖峰，抬脚 / 落地有惯性更像真人。只改 JM 副本。 */
function wgV18JointSmooth(av, JM, d){
  if (!WG_V18_SMOOTH || !JM) return;
  if (!av._js){
    av._js = {}; av._jsv = {};
    for (const k of WG_V18_JS){ av._js[k]=[0,0,0]; av._jsv[k]=[0,0,0]; }
    av._jsInit = false;
  }
  const kk = 1/(WG_V18_JS_TAU*WG_V18_JS_TAU), cc = 2/WG_V18_JS_TAU;
  const n = d > WG_V18_H ? Math.ceil(d/WG_V18_H) : 1, h = d/n;
  for (const key of WG_V18_JS){
    const src = JM[key]; if (!src) continue;
    const cur = av._js[key], vel = av._jsv[key];
    if (!av._jsInit) for (let j=0;j<3;j++){ cur[j]=src[j]; vel[j]=0; }
    for (let it=0; it<n; it++) for (let j=0;j<3;j++){
      vel[j] += ((src[j]-cur[j])*kk - vel[j]*cc)*h;
      cur[j] += vel[j]*h;
    }
    JM[key] = [cur[0], cur[1], cur[2]];
  }
  av._jsInit = true;
}
const _v18qT = new THREE.Quaternion();
function wgV18Target(av, k, q, d){
  if (!av._qTprev){
    av._qTprev = {};
    for (const n of WG_V10_MAIN) av._qTprev[n] = new THREE.Quaternion();
  }
  const prev = av._qTprev[k];
  if (!prev._init){ prev.copy(q); prev._init = true; }
  const ang = 2*Math.acos(Math.min(1, Math.abs(q.dot(prev))));
  const lim = WG_V18_RATE*d;
  if (ang > lim && ang > 1e-6){
    _v18qT.copy(q);
    av._qT[k].copy(prev).slerp(_v18qT, lim/ang);
    prev.copy(av._qT[k]);
  } else {
    av._qT[k].copy(q);
    prev.copy(q);
  }
}

function wgV17Calm(av, f, d){
  if (!WG_V17_CALM) return 1;
  const spd = Math.hypot(f.vel.x, f.vel.z);
  const quiet = !f.attack && !f.guarding && !f._cinePose && !(f.entering > 0) &&
                (f.hitStun||0) <= 0 && !!f.onGround &&
                spd < 0.5 && (f.kd||0) <= 0 && (f.landLag||0) <= 0 &&
                (f.dodgeT||0) <= 0 && (f.hurtW||0) <= 0 && !f.launched;
  av._calmQuiet = quiet;
  const tau = quiet ? WG_V17_QUIET_TAU : WG_V17_WAKE_TAU;
  av._calm = (av._calm||0) + ((quiet?1:0) - (av._calm||0))*(1-Math.exp(-d/tau));
  /* 次级时钟从当前 WORLD.T 接续，之后限速累加：低帧率下相位不再跳变。
     初值减一个 d，保证稳态下 _calmT 与 WORLD.T 严格同相（否则动作段会全程
     带着一帧相位差，自检能抓到 0.02 rad 级的持续偏差）。 */
  if (av._calmT == null) av._calmT = (WORLD.T || 0) - d;
  av._calmT += Math.min(d, WG_V17_DTCAP);
  av._calmW = 1 - (1-WG_V17_FLOOR)*av._calm;
  return av._calmW;
}
/* 主姿相位锚定：poseOf 的待机正弦（bob / br / shiver）经 wgApplyJ 的 IK
   放大会让整条持械臂以近乎恒定的角速度漂移，压次级正弦救不了它。
   站定时另取一份「固定相位」姿态，按 calmW 把现场姿态向它混合：
     calmW = 1        -> 完全现场姿态（动作段 / ?calm=0，逐字节同 v16）
     calmW -> FLOOR   -> 保留 8% 呼吸，其余静止。
   注意 poseOf 会写 f._sc / f._J 供 2D 回退复用，所以第二次调用必须用
   WORLD.T 收尾，把这两个字段还原成现场姿态；返回值另建新对象，绝不改 f._J。 */
function wgV17PoseBlend(av, f, J, calmW){
  if (!WG_V17_CALM || !J || calmW >= 0.999){ av._poseT0 = null; return J; }
  if (av._poseT0 == null) av._poseT0 = WORLD.T || 0;
  let JR = null, JL = null;
  try {
    if (typeof poseOf === 'function'){
      JR = poseOf(f, av._poseT0, 0.016);
      JL = poseOf(f, WORLD.T || 0, 0.016);
    }
  } catch(e){}
  if (!JR || !JL) return J;
  const M = {};
  for (const k in JL){
    const a = JL[k], b = JR[k];
    if (a && b && a.length === 3 && b.length === 3)
      M[k] = [b[0]+(a[0]-b[0])*calmW, b[1]+(a[1]-b[1])*calmW, b[2]+(a[2]-b[2])*calmW];
    else M[k] = a;
  }
  return M;
}
/* 静稳闩锁：v17.2 浏览器复测证明只压 13+ 路次级正弦 + 主姿相位锚定仍留
   0.027 rad/帧 的持械链匀速漂移（局部 weapon 四元数每帧恒转），根源是 v10
   基础层每帧重算「抵消父链」目标形成的持续追踪误差，全回退到 ?all0 也有。
   完全站定后把 40 根骨的局部四元数与骨盆高度钳到进入静稳瞬间的锚点，
   只放行 8% 的呼吸；同时把握持目标历史 _gripPrevT 同步钳住，避免解除时
   武器从漂移过的目标上甩一下。★ 绝不钳主弹簧状态 _q / _w：待机目标本身
   已静止，弹簧会自然收敛；若连 _q 一起钳住，起步时弹簧要从冻结点重新追
   目标，走路稳态会留下 0.06 rad 的持续滞后（本地自检能抓到）。
   入场定场 _cinePose 与 entering 期间不闩锁（电影演出不能被冻结）。 */
function wgV17Hold(av){
  if (!WG_V17_CALM) return;
  const B = av.B;
  if (!(av._calm > 0.90 && av._calmQuiet)){ av._calmPose = null; return; }
  if (!av._calmPose){
    av._calmPose = {};
    for (const k in B) if (B[k] && B[k].quaternion) av._calmPose[k] = B[k].quaternion.clone();
    av._calmHipY = B.pelvis.position.y;
  }
  const keep = WG_V17_FLOOR;
  const tmp = av._calmTmp || (av._calmTmp = new THREE.Quaternion());
  for (const k in av._calmPose){
    const q = B[k].quaternion;
    tmp.copy(q); q.copy(av._calmPose[k]).slerp(tmp, keep);
  }
  B.pelvis.position.y = av._calmHipY + (B.pelvis.position.y - av._calmHipY)*keep;
  if (av._gripPrevT && B.weapon) av._gripPrevT.copy(B.weapon.quaternion);
}

/* 帧末：把「较低的靴底」贴回地面。从不含上一帧补偿的干净基准量测，
   否则每帧累加会形成正反馈，把人逐帧压进地里。 */
function wgV16Ground(av, f, d){
  if (!WG_V16_LOOK) return;
  const B = av.B;
  B.pelvis.position.y = av._hipY;
  let want = 0;
  const grounded0 = !!(f && f.onGround && !f.launched && (f.kd||0) <= 0 &&
                      !(f.dodgeT > 0) && !(f.hitStun > 0));
  const groundedW = WG_V18_SMOOTH ? wgV18Lerp(av,'_groundW',grounded0?1:0,d,0.100) : (grounded0?1:0);
  if (groundedW > 0.001){
    if (WG_V19_FIT){
      /* v19：帧末 wgV10Grip 已做全树 updateMatrixWorld，只需刷新两条脚链 */
      B.ftR.updateWorldMatrix(true, false);
      B.ftL.updateWorldMatrix(true, false);
    } else av.root.updateWorldMatrix(true, true);
    /* ftR/ftL 没有子骨，直接子 Mesh 就是整只靴子；实测靴底与骨原点差 0.07–0.13
       （随脚踝背屈变化），用固定常数会低估一半，故直接量真实包围盒。 */
    const yR = _v16box.setFromObject(B.ftR).min.y;
    const yL = _v16box.setFromObject(B.ftL).min.y;
    want = Math.max(-0.030, Math.min(0.240, Math.min(yR, yL)))*groundedW;
  }
  if (WG_V17_CALM && (av._calm||0) > 0.5 &&
      Math.abs(want-(av._groundAdj||0)) < 0.004) want = av._groundAdj||0;
  const tauG = (WG_V17_CALM ? 0.045 + 0.075*(av._calm||0) : 0.045)
             + (WG_V18_SMOOTH ? 0.13*(av._motionW||0) : 0);
  av._groundAdj = (av._groundAdj||0) + (want-(av._groundAdj||0))*(1-Math.exp(-d/tauG));
  B.pelvis.position.y = av._hipY - av._groundAdj;
}

/* 走路步幅收敛：主源 poseOf 在 moving 分支把 ftF/ftB 沿 X 摆 ±0.46，
   实测 w90 前后脚世界 X 差 0.998（≈ 51% 身高），接近劈叉；而袍摆原本把
   后腿整条盖住才没暴露。缩短袍摆后必须同步收敛，否则会看到夸张跨步。
   只改 3D 用的 JM 副本（先复制数组，绝不写回 J / f._J / 2D）。 */
function wgV16Step(av, f, JM, d){
  if (!WG_V16_LOOK || !JM) return;
  const moving0 = f && Math.hypot(f.vel.x, f.vel.z) > 0.5 && !f.attack && f.onGround;
  /* v18：跨 0.5 速度阈值不再瞬间把步幅乘 0.70（脚位置一帧跳 0.14） */
  const stepW = WG_V18_SMOOTH ? wgV18Lerp(av,'_stepW',moving0?1:0,d||0.016,0.080) : (moving0?1:0);
  if (stepW < 0.001) return;
  const sc = 1 - (1-WG_V16_STEP)*stepW;
  const hx = JM.hip ? JM.hip[0] : 0;
  for (const k of ['knF','ftF','knB','ftB']){
    if (!JM[k]) continue;
    JM[k] = [hx + (JM[k][0]-hx)*sc, JM[k][1], JM[k][2]];
  }
}

/* 帧末：空手侧（wrL）手指轴姿态保持。前臂摆到水平时把手指方向拉回朝下，
   只在该轴明显水平时按权重介入；出招/格挡/受击/倒地/弓弦手一律不介入。
   qW = qP*qL，欲令 qW' = qC*qW，则 qL' = (qP⁻¹*qC*qP)*qL。 */
function wgV16Hand(av, f, d){
  if (!WG_V16_LOOK) return;
  const busy0 = (f.attack || f.guarding || (f.hitStun||0) > 0 || (f.kd||0) > 0 ||
                (f.landLag||0) > 0 || (f.dodgeT||0) > 0);
  const busyW = WG_V18_SMOOTH ? wgV18Lerp(av,'_busyW',busy0?1:0,d,0.090) : (busy0?1:0);
  if (busyW > 0.999 || av.weaponType === 'bow') return;
  const w = 0.70 * (1 - Math.min(1,(av._offW||0))*0.85) * (WG_V17_CALM ? (av._calmW||1) : 1)
            * (WG_V18_SMOOTH ? (1-busyW) : 1);
  if (w < 0.02) return;
  const wr = av.B.wrL;
  wr.updateWorldMatrix(true, false);
  wr.getWorldQuaternion(_v16qW);
  wr.parent.getWorldQuaternion(_v16qP);
  _v16dir.set(0,-1,0).applyQuaternion(_v16qW);
  if (_v16dir.y <= -0.35) return;
  const strength = Math.min(1, (_v16dir.y + 0.35)/0.65) * w;
  _v16want.set(-0.12, -0.98, -0.15).normalize();
  _v16qC.setFromUnitVectors(_v16dir, _v16want);
  _v16qAdj.copy(_v16qP).invert().multiply(_v16qC).multiply(_v16qP);
  if (WG_V17_CALM){
    av._handW = (av._handW||0) + (strength-(av._handW||0))*(1-Math.exp(-d/0.10));
    _v16qI.identity().slerp(_v16qAdj, av._handW);
  } else _v16qI.identity().slerp(_v16qAdj, strength);
  wr.quaternion.premultiply(_v16qI);
}

/* ---------------- v11.1 细分总闸：面数与曲面圆润度 ----------------
   三档共用同一套几何，只改分段数；?detail=low|mid|high，默认 mid。
   实测三角面：low 43-49k、mid 61-69k（默认）、high 85-99k；三档均 > 20000。
   v11 新增的细节部件在三档都保留，所以 low 也高于 v10 原档的 36-40k。
   分段数只影响顶点密度，不改轮廓/骨骼/动作，任何档位都可安全回退。
   ★ 只加密「周向」分段消多边形棱角；回转体纵向 rows 保持原值 ——
     实测 rows 一起放大会让 Catmull-Rom 插值在袍面/发罩读成环纹横条。 */
function wgV10Detail(){
  let d = 1.28;
  try {
    const q = new URLSearchParams(location.search).get('detail');
    if (q === 'low') d = 1.00;
    else if (q === 'mid') d = 1.28;
    else if (q === 'high') d = 1.60;
  } catch(e){}
  return d;
}
const WG_V10_DET = wgV10Detail();
/* v13 衣冠纹饰总闸：?orn=0 完全回退 v12.2（含轮廓墨线颜色）。 */
let WG_V10_ORN = true;
/* v14 动作质量层总闸：默认开；?motion=0 完全回退 v13.1 的动作驱动（关节、弹簧、次级动作全部复原）。 */
let WG_V10_MOTION = true;
try { if (new URLSearchParams(location.search).get('motion') === '0') WG_V10_MOTION = false; } catch(e){}
try { WG_V10_ORN = (new URLSearchParams(location.search).get('orn') !== '0'); } catch(e){}
/* v15 持械连续性总闸：默认开；?gripfix=0 逐字节回退 v14.1 的 wgV10Grip。 */
let WG_V10_GRIPFIX = true;
try { if (new URLSearchParams(location.search).get('gripfix') === '0') WG_V10_GRIPFIX = false; } catch(e){}
const WG_V10_S = n => Math.max(4, Math.round(n * WG_V10_DET));
const WG_V10_SHADE = (hex, k) => { const c = new THREE.Color(hex); c.multiplyScalar(k); return c.getHex(); };
/* 布料褶皱曲面片：沿袍面的窄带，法线方向带正弦起伏 -> 真正有体积的褶。
   不是等距细线管（Toon 下那种会读成「条纹衫」）。 */
function wgV10Fold(pts, halfW, amp, col, steps){
  const N = steps || 14;
  const cur = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0],p[1],p[2])));
  const P = [], Uv = [], Ix = [], up = new THREE.Vector3(0,1,0), out = new THREE.Vector3();
  for (let i=0;i<=N;i++){
    const u = i/N, c = cur.getPoint(u), t = cur.getTangent(u).normalize();
    const side = new THREE.Vector3().crossVectors(t, up);
    if (side.lengthSq() < 1e-6) side.set(1,0,0);
    side.normalize();
    out.set(c.x, 0, c.z);
    if (out.lengthSq() < 1e-6) out.set(1,0,0);
    out.normalize();
    const bump = amp*Math.sin(u*Math.PI)*(0.65 + 0.35*Math.sin(u*Math.PI*2.5));
    for (let j=0;j<3;j++){
      const sd = j-1;
      const v = c.clone().addScaledVector(side, sd*halfW)
                         .addScaledVector(out, bump*(1-Math.abs(sd)*0.85));
      P.push(v.x, v.y, v.z); Uv.push(u, j/2);
    }
    if (i<N) for (let j=0;j<2;j++){
      const a=i*3+j, b=a+1, c2=a+3, d=a+4;
      Ix.push(a,c2,b, b,c2,d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P,3));
  g.setAttribute('uv',       new THREE.Float32BufferAttribute(Uv,2));
  g.setIndex(Ix); g.computeVertexNormals();
  const m = new THREE.Mesh(g, wgV10Mat(col, true));
  m.frustumCulled = false;
  return m;
}

/* ---------------- 材质 / 几何工具（复用 avatar3d.js 底层，统一材质缓存）---- */
const WG_V10_MATS = {};
function wgV10Mat(col, plain){
  const key = String(col) + (plain ? 'p' : 't');
  let m = WG_V10_MATS[key];
  if (!m){
    m = wgInkMat(col, plain
      ? { side:THREE.DoubleSide, fog:false }
      : { side:THREE.DoubleSide, fog:false, map:wgInkTex() });
    WG_V10_MATS[key] = m;
  }
  return m;
}
/* Catmull-Rom 把稀疏轮廓插值成 n 行，行数即细分度（面数可控） */
function wgV10Profile(pts, n){
  if (!n || n <= pts.length) return pts.slice();
  const N = pts.length, out = [];
  for (let i=0;i<n;i++){
    const u = (n === 1 ? 0 : i/(n-1))*(N-1);
    const k = Math.min(N-2, Math.floor(u)), t = u-k;
    const p0=pts[Math.max(0,k-1)], p1=pts[k], p2=pts[k+1], p3=pts[Math.min(N-1,k+2)];
    const row=[];
    for (let c=0;c<3;c++){
      const a=2*p1[c], b=p2[c]-p0[c],
            cc=2*p0[c]-5*p1[c]+4*p2[c]-p3[c],
            d=-p0[c]+3*p1[c]-3*p2[c]+p3[c];
      row.push(0.5*(a + b*t + cc*t*t + d*t*t*t));
    }
    out.push(row);
  }
  return out;
}
function wgV10Ball(r, col, sx, sy, sz, w, h){
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, WG_V10_S(w||20), WG_V10_S(h||16)), wgV10Mat(col));
  if (sx != null) m.scale.set(sx, sy, sz);
  m.frustumCulled = false; return m;
}
/* 椭圆截面回转体。a0/a1 给扇段 -> 前后开衩的袍片 */
function wgV10Lathe(profile, rows, seg, col, cap, a0, a1){
  /* v11.1：只加密周向；纵向行数保持，避免袍面/发罩出现环纹横条 */
  return wgBMesh(wgV10Profile(profile, rows), WG_V10_S(seg), col, cap, a0, a1);
}
/* 有真实厚度的一笔墨线（衣纹 / 发丝 / 五官），不吃墨韵纹理 */
function wgV10Tube(pts, r, col, seg, radial){
  const v = pts.map(p => new THREE.Vector3(p[0],p[1],p[2]));
  const m = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(v), WG_V10_S(seg||18), r, WG_V10_S(radial||6), false),
    wgV10Mat(col, true));
  m.frustumCulled = false; return m;
}
/* 同骨骼下的部件合并成 1~2 个 Mesh：高面数 + 低 draw call（软渲染也能跑） */
function wgV10Concat(geos){
  let nv=0, ni=0;
  for (const g of geos){
    const p = g.getAttribute('position'); if (!p) continue;
    nv += p.count; ni += (g.index ? g.index.count : p.count);
  }
  const P=new Float32Array(nv*3), N=new Float32Array(nv*3), U=new Float32Array(nv*2);
  const I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo=0, io=0;
  for (const g of geos){
    const p=g.getAttribute('position'); if(!p) continue;
    let n=g.getAttribute('normal'); if(!n){ g.computeVertexNormals(); n=g.getAttribute('normal'); }
    const u=g.getAttribute('uv');
    for (let i=0;i<p.count;i++){
      const a=(vo+i)*3, b=(vo+i)*2;
      P[a]=p.getX(i); P[a+1]=p.getY(i); P[a+2]=p.getZ(i);
      if(n){ N[a]=n.getX(i); N[a+1]=n.getY(i); N[a+2]=n.getZ(i); }
      if(u){ U[b]=u.getX(i); U[b+1]=u.getY(i); }
    }
    if (g.index){ const ix=g.index; for(let i=0;i<ix.count;i++) I[io+i]=ix.getX(i)+vo; io+=ix.count; }
    else { for(let i=0;i<p.count;i++) I[io+i]=vo+i; io+=p.count; }
    vo += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(P,3));
  out.setAttribute('normal',   new THREE.Float32BufferAttribute(N,3));
  out.setAttribute('uv',       new THREE.Float32BufferAttribute(U,2));
  out.setIndex(new THREE.BufferAttribute(I,1));
  return out;
}
function wgV10Merge(root){
  const groups = {};
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  root.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    const mat = o.material || {};
    const hex = mat.color ? mat.color.getHex() : 0x1c1a16;
    const plain = !mat.map;
    const key = String(hex) + (plain ? 'p' : 't');
    const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    const g = o.geometry.clone(); g.applyMatrix4(m);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    (groups[key] || (groups[key] = { hex:hex, plain:plain, geos:[] })).geos.push(g);
  });
  const out = [];
  for (const k in groups){
    const gr = groups[k];
    const mesh = new THREE.Mesh(wgV10Concat(gr.geos), wgV10Mat(gr.hex, gr.plain));
    mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = false;
    out.push(mesh);
  }
  return out;
}
/* 把一组部件挂到骨骼上（合并），返回 mesh 数 */
function wgV10Attach(bone, parts, scl){
  const tmp = new THREE.Group();
  for (const p of parts) if (p) tmp.add(p);
  const merged = wgV10Merge(tmp);
  for (const m of merged){
    if (scl) m.scale.set(scl[0], scl[1], scl[2]);
    /* v19：部件局部矩阵在 build 后恒定，冻结省掉每帧数百次 updateMatrix */
    if (WG_V19_FIT){ m.updateMatrix(); m.matrixAutoUpdate = false; }
    bone.add(m);
  }
  return merged.length;
}

/* ---------------- 骨架：12 主骨 + 手腕/脚踝/头/发/袍摆/20 指骨 ---------- */
const WG_V10_MAIN = ['pelvis','chest','neck','shR','shL','elR','elL',
                     'hpR','hpL','knR','knL','weapon'];
const WG_V10_AUX  = ['head','hair','wrR','wrL','ftR','ftL','skR','skL'];
function wgV10Bones(cid){
  const S = WG_V10_SPEC[cid] || WG_V10_SPEC.liu;
  const B = {}, top = new THREE.Group();
  const P = WG_V10_PROP;
  const sh = P.sh * S.shoulder;
  const defs = [
    ['pelvis', null,      [0, 0.82 + P.hipOff, 0]],
    ['chest',  'pelvis',  [0, 0.30, 0]],
    ['neck',   'chest',   [0, 0.36, 0]],
    ['head',   'neck',    [0, 0.19, 0]],
    ['hair',   'head',    [0, 0, 0]],
    ['shR',    'chest',   [0, 0.24,  sh]],
    ['shL',    'chest',   [0, 0.24, -sh]],
    ['elR',    'shR',     [0,-0.30, 0]],
    ['elL',    'shL',     [0,-0.30, 0]],
    ['wrR',    'elR',     [0,-0.28, 0]],
    ['wrL',    'elL',     [0,-0.28, 0]],
    ['weapon', 'wrR',     WG_V19_FIT ? [WG_V19_GRIP_X,WG_V19_GRIP_Y,0] : [0.012,-0.055, 0]], // v19：挂到指腹，不再穿掌心
    ['hpR',    'pelvis',  [0,-0.02, 0.115]],
    ['hpL',    'pelvis',  [0,-0.02,-0.115]],
    ['knR',    'hpR',     [0,-P.legU, 0]],
    ['knL',    'hpL',     [0,-P.legU, 0]],
    ['ftR',    'knR',     [0,-P.legF, 0]],
    ['ftL',    'knL',     [0,-P.legF, 0]],
    ['skR',    'hpR',     [0, 0.02, 0]],
    ['skL',    'hpL',     [0, 0.02, 0]]
  ];
  /* 每手 5 指 × 2 节：真正能握拳 / 张掌，不是一整块手套 */
  const FZ = WG_V16_LOOK ? 0.80 : 1;  /* v16：五指横向收拢，不再摊成耙子 */
  for (const side of ['R','L']){
    const sgn = side === 'R' ? 1 : -1;
    for (let i=0;i<5;i++){
      const z = (i === 0) ? sgn*0.072*FZ : sgn*(i-2.5)*0.030*FZ;
      const x = (i === 0) ? 0.028 : 0;
      const a = 'f'+side+i+'a', b = 'f'+side+i+'b';
      defs.push([a, 'wr'+side, [x, -0.078, z]]);
      defs.push([b, a,         [0, -0.052, 0]]);
    }
  }
  for (const d of defs){
    const o = new THREE.Bone(); o.name = d[0];
    o.position.set(d[2][0], d[2][1], d[2][2]);
    B[d[0]] = o;
    if (d[1]) B[d[1]].add(o); else top.add(o);
  }
  return { top:top, B:B };
}

/* ---------------- 头：颅 / 颌 / 五官 / 耳（正面 +X） ---------------- */
function wgV10HeadParts(S, cid){
  const p = [], SK = S.skin, INK = 0x14120f;
  p.push(wgV10Ball(0.156, SK, 1.00, 1.14, 0.94, 30, 22));
  p.push(wgV10Ball(0.106, SK, 0.96, 0.64, 0.88, 20, 14).translateY(-0.103));
  /* 眼：眼窝 -> 眼球 -> 瞳 -> 上睑，一笔一结构，不做浅色面片 */
  for (const s of [1,-1]){
    const z = s*0.063;
    /* 只留一笔细上睑 + 一点瞳 + 一笔细眉：大体积眼窝/眼白在 Toon 下会成黑横杠 */
    p.push(wgV10Tube([[0.148,0.020,z-0.026],[0.156,0.027,z],[0.148,0.019,z+0.026]], 0.0035, INK, 10, 4));
    p.push(wgV10Ball(0.0085, INK, 0.55,0.90,0.90, 8,6).translateX(0.158).translateY(0.016).translateZ(z));
    p.push(wgV10Tube([[0.144,0.062,z-0.030],[0.151,0.069,z],[0.141,0.061,z+0.030]], 0.0042, S.hair, 10, 4));
    /* 耳廓 + 内廓 */
    const ear = wgV10Ball(0.046, SK, 0.62, 1.00, 0.46, 14, 12);
    ear.position.set(-0.006, -0.008, s*0.147); p.push(ear);
    p.push(wgV10Tube([[-0.030,-0.020,s*0.160],[0.004,0.002,s*0.162],[-0.022,0.026,s*0.156]], 0.005, 0x8d7762, 10, 5));
  }
  /* 鼻梁 / 鼻翼 / 唇：细墨线 + 小体积，避免「白贴片 / 横杠」 */
  p.push(wgV10Tube([[0.148,0.030,0],[0.160,-0.010,0],[0.171,-0.042,0]], 0.008, SK, 12, 6));
  p.push(wgV10Ball(0.017, SK, 0.80,0.60,1.00, 10,8).translateX(0.161).translateY(-0.047).translateZ(0.021));
  p.push(wgV10Ball(0.017, SK, 0.80,0.60,1.00, 10,8).translateX(0.161).translateY(-0.047).translateZ(-0.021));
  p.push(wgV10Tube([[0.146,-0.078,-0.026],[0.158,-0.076,0],[0.146,-0.078,0.026]], 0.0034, 0x8d6a5d, 12, 4));
  p.push(...wgV11Face(S));
  if (WG_V10_ORN) p.push(...wgV13OrnFace(S));
  return p;
}
/* 发：前额半圈 + 后脑实心发罩（拼成整圈、不共面），碎发只作边缘点缀。
   v10.1 实拍：14 条等距发丝从背后看是一排「栅栏/梳子」，且前额被盖。 */
function wgV10HairParts(S, cid){
  const p = [], H = S.hair, st = S.hairStyle;
  const longHair = (st === 'long' || st === 'double');
  const backLen = longHair ? 0.34 : (st === 'short' ? 0.08 : 0.20);
  /* 前半圈（额顶）+ 后半圈（后脑）：两片扇段接边，半径连续，无双层共面 */
  p.push(wgV10Lathe([[0.086,0.158,0.150],[0.120,0.160,0.152],[0.156,0.122,0.116],
                     [0.176,0.062,0.058]],
                    8, 24, H, false, -Math.PI*0.50, Math.PI*0.50));
  p.push(wgV10Lathe([[-backLen,0.132,0.130],[-backLen*0.60,0.158,0.152],[0.020,0.166,0.158],
                     [0.110,0.150,0.142],[0.156,0.106,0.102],[0.174,0.052,0.052]],
                    11, 26, H, false, Math.PI*0.50, Math.PI*1.50));
  /* 发际：两笔短弧，不做整圈「紧箍咒」 */
  for (const s of [1,-1])
    p.push(wgV10Tube([[0.150,0.090,0],[0.152,0.098,s*0.058],[0.128,0.088,s*0.116]], 0.005, H, 12, 4));
  /* 5~7 束错落碎发贴在实心发罩外缘：背后有发块填缝，不会读成等距栅栏 */
  const n = (st === 'short' || st === 'bun') ? 4 : 5;   // v12.1：等距竖束读成栅栏
  for (let i=0;i<n;i++){
    const a = Math.PI*0.60 + (Math.PI*0.80)*(i/(n-1));
    const z = Math.sin(a)*0.158, x = Math.cos(a)*0.158;
    const ln = backLen*(0.34 + ((i*7)%5)*0.06);   // 只垂到发罩内部，不越下缘
    p.push(wgV10Tube([
      [x*0.72, 0.140, z*0.72],
      [x*1.00, 0.060, z*1.00],
      [x*1.02-0.010,-0.020, z*1.02],
      [x*0.96-0.026,-ln*0.60, z*1.00],
      [x*0.88-0.030,-ln,     z*0.96]
    ], 0.0062 + (i%3)*0.0010, H, 16, 5));
  }
  if (st === 'topknot' || st === 'bun' || st === 'double'){
    const cnt = st === 'double' ? 2 : 1;
    for (let i=0;i<cnt;i++){
      const z = st === 'double' ? (i? 0.088 : -0.088) : 0;
      p.push(wgV10Ball(0.062, H, 1.00,0.86,1.00, 18,14).translateY(0.188).translateZ(z));
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.060,0.010,8,20), wgV10Mat(S.trim, true));
      ring.rotation.x = Math.PI/2; ring.position.set(0,0.158,z); ring.frustumCulled=false; p.push(ring);
    }
  } else if (st === 'crown'){
    p.push(wgV10Lathe([[0.100,0.128,0.128],[0.140,0.132,0.132],[0.178,0.120,0.120],[0.196,0.086,0.086]],
                      8, 26, S.trim, true));
    p.push(wgV10Tube([[0.160,0.186,0],[0.170,0.238,0],[0.146,0.276,0]], 0.009, S.trim, 14, 6));
  } else if (st === 'short'){
    for (const s of [1,-1])
      p.push(wgV10Tube([[0.120,0.100,s*0.080],[0.136,0.036,s*0.132],[0.108,-0.020,s*0.148]], 0.012, H, 14, 6));
  }
  /* 鬓角 */
  for (const s of [1,-1])
    p.push(wgV10Tube([[0.096,0.086,s*0.140],[0.108,0.010,s*0.152],[0.086,-0.062,s*0.140]], 0.009, H, 14, 5));
  p.push(...wgV11Hair(S));
  if (WG_V10_ORN) p.push(...wgV13OrnHair(S));
  return p;
}

/* ---------------- 躯干：内衫 / 外袍 / 交襟 / 领 / 腰带 / 衣纹 ---------- */
function wgV10PelvisParts(S, cid){
  const p = [], R = S.robe, R2 = S.robe2, T = S.trim, K = S.skirt;
  /* 腰以下外罩短袍：半径明显大于胸袍下缘（0.196/0.216），两层不共面。
     删掉与胸袍几乎同半径的「腰腹内衫」——那是浅色角色身上细竖纹的真凶（z-fighting）。 */
  p.push(wgV10Lathe([
    [-0.30*K,0.280,0.286],[-0.20*K,0.260,0.268],[-0.08,0.240,0.248],[0.04,0.230,0.238]
  ], 10, 40, R, false));
  /* 腰带 + 束带结 */
  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.246,0.021,10,32), wgV10Mat(T, true));
  belt.rotation.x = Math.PI/2; belt.position.y = 0.055; belt.scale.set(1,1.10,1);
  belt.frustumCulled=false; p.push(belt);
  p.push(wgV10Ball(0.034, T, 0.70,1.00,1.00, 12,10).translateX(0.264).translateY(0.045));
  for (const s of [1,-1])
    p.push(wgV10Tube([[0.260,0.036,s*0.012],[0.280,-0.020,s*0.028],[0.268,-0.090,s*0.040]], 0.010, T, 14, 6));
  /* 腰间只留两笔短褶：贯穿竖线在 Toon 下会读成「条纹衫」 */
  for (const s of [1,-1])
    p.push(wgV10Tube([[0.248,0.018,s*0.055],[0.254,-0.010,s*0.072],[0.246,-0.036,s*0.086]],
                     0.0030, R2, 10, 4));
  p.push(...wgV11WaistFolds(S));
  if (WG_V10_ORN) p.push(...wgV13OrnWaist(S));
  return p;
}
function wgV10ChestParts(S, cid){
  const p = [], R = S.robe, R2 = S.robe2, T = S.trim, SK = S.skin;
  /* 外袍胸身：14 行 × 44 段 = 1144 面 */
  p.push(wgV10Lathe([[-0.30,0.190,0.208],[-0.20,0.198,0.216],[-0.08,0.206,0.224],
                     [ 0.06,0.212,0.232],[ 0.18,0.216,0.238],[ 0.28,0.206,0.232],[ 0.36,0.168,0.202]],
                    14, 44, R, false));
  /* 里衣领口（露一圈浅色） */
  p.push(wgV10Lathe([[0.30,0.152,0.186],[0.36,0.146,0.180],[0.40,0.128,0.160]],
                    8, 32, R2, false));
  /* 交襟：两片斜贴衣面的带子（用 quad + 曲线墨线，不做浅色大面片） */
  const layers = [[-0.24,0.028,0.090,0.204,0.224],[-0.08,0.020,0.100,0.210,0.230],
                  [ 0.08,0.010,0.108,0.216,0.236],[ 0.24,0.002,0.118,0.220,0.240],
                  [ 0.34,-0.006,0.124,0.204,0.226]];
  /* 交襟只用袍色/里衣色的明暗层次，不用身份色：亮色竖带会读成「领带」。
     身份色集中在腰带、袖口滚边、发冠与兵器装饰。 */
  p.push(wgBCollarBand(layers, R, 0.014));
  p.push(wgBCollarBand(layers.map(l=>[l[0],-l[2],-l[1],l[3],l[4]]), R2, 0.028));
  /* 衣纹：只留三笔贴衣襟的短弧，不做贯穿全胸的纵线 */
  for (let i=0;i<3;i++){
    const y = 0.16 - i*0.13, s = (i%2) ? 1 : -1;
    p.push(wgV10Tube([[0.216,y,s*0.060],[0.222,y-0.030,s*0.100],[0.212,y-0.062,s*0.140]],
                     0.0030, R2, 12, 4));
  }
  /* 肩线：同色系细笔，不用纯黑 */
  for (const s of [1,-1])
    p.push(wgV10Tube([[0.02,0.352,s*0.130],[0.10,0.300,s*0.196],[0.02,0.180,s*0.222]], 0.0034, WG_V10_ORN ? wgV13Pal(S).line : R2, 14, 4));
  p.push(...wgV11ChestFolds(S));
  if (WG_V10_ORN) p.push(...wgV13OrnChest(S, cid));
  return p;
}

/* ---------------- 手臂：上臂 / 前臂 / 袖 / 肩 / 肘 ---------------- */
function wgV10ArmParts(S, side, joint){
  const p = [], R = S.robe, R2 = S.robe2, T = S.trim;
  const upper = (joint === 'sh'), L = upper ? 0.30 : 0.28;
  /* v16：袖口从 0.101 收到 0.083，肩端保持原半径（否则内臂 0.068 会戳出袖面）。
     四个过渡系数从肩端到袖口端线性收窄；?look=0 时全部为 1。 */
  const CF = WG_V16_LOOK ? WG_V16_CUFF : 1;
  const c1 = 1-(1-CF)*0.25, c2 = 1-(1-CF)*0.50,
        c3 = 1-(1-CF)*0.75, c4 = CF;
  /* 内臂：贴身肌形，12 行 × 28 段 */
  p.push(wgV10Lathe([
    [-L,      0.046,0.050],[-L*0.82,0.052,0.056],[-L*0.60,0.058,0.062],
    [-L*0.36,0.062,0.066],[-L*0.14,0.064,0.068],[ 0,0.062,0.066]
  ], 12, 28, R2, true));
  /* 外袖：武侠宽袖，袖口渐张（不再是肩上硬圆筒） */
  p.push(wgV10Lathe([
    [-L*0.62,0.100*c4,0.104*c4],[-L*0.46,0.090*c3,0.094*c3],[-L*0.26,0.080*c2,0.084*c2],
    [-L*0.08,0.076*c1,0.080*c1],[ 0.03,0.074,0.078]
  ], 10, 30, R, false));
  /* 袖口滚边 */
  const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.101*c4,0.008,8,24), wgV10Mat(T, true));
  cuff.rotation.x = Math.PI/2; cuff.position.y = -L*0.62; cuff.scale.set(1,1,1);
  cuff.frustumCulled = false; p.push(cuff);
  /* 关节球：肩 / 肘 */
  p.push(wgV10Ball(upper?0.060:0.056, R2, 1.00,0.92,1.00, 18,14));
  /* 袖面只留袖口两笔短褶 */
  for (const s of [1,-1])
    p.push(wgV10Tube([[0.082*c2,-L*0.48,s*0.030*c2],[0.094*c3,-L*0.56,s*0.052*c3],
                      [0.101*c4,-L*0.62,s*0.060*c4]], 0.0028, R2, 10, 4));
  p.push(...wgV11SleeveFolds(S, upper));
  if (WG_V10_ORN) p.push(...wgV13OrnArm(S, side, upper));
  return p;
}
/* 掌 + 腕环；指节挂到各自的指骨（真正分得开的五指） */
function wgV10HandParts(S, side){
  const p = [], SK = S.skin, T = S.trim;
  p.push(wgV10Lathe([[-0.086,0.028,0.052],[-0.060,0.034,0.058],[-0.030,0.036,0.060],
                     [-0.004,0.032,0.056],[0.014,0.028,0.050]], 10, 22, SK, true));
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.032,0.008,8,20), wgV10Mat(T, true));
  ring.rotation.x = Math.PI/2; ring.position.y = 0.010; ring.frustumCulled=false; p.push(ring);
  /* 掌纹三笔 */
  for (let i=0;i<3;i++)
    p.push(wgV10Tube([[0.036,-0.028,-0.026+i*0.026],[0.038,-0.056,-0.020+i*0.026],
                      [0.032,-0.078,-0.016+i*0.026]], 0.0028, 0x8b7460, 10, 4));
  return p;
}
function wgV10FingerParts(S, side, idx, seg){
  const SK = S.skin, base = seg === 0;
  const r0 = idx === 0 ? 0.016 : 0.0125, r1 = idx === 0 ? 0.013 : 0.010;
  const h  = base ? 0.052 : 0.046;
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, 10, 3, true), wgV10Mat(SK));
  m.position.y = -h/2; m.frustumCulled = false;
  const tip = wgV10Ball(r1, SK, 1,0.9,1, 10, 8); tip.position.y = -h;
  const g = new THREE.Group(); g.add(m); g.add(tip);
  /* v11：末节指甲 + 指节环，近景不再是十根光柱 */
  if (!base){
    const nail = wgV10Ball(r1*0.62, WG_V10_SHADE(SK,1.16), 0.34,0.18,0.78, 10,8);
    nail.position.set(0.004, -h*0.72, r0*0.72);
    g.add(nail);
  }
  const kn = new THREE.Mesh(new THREE.TorusGeometry(r0*1.02, 0.0018, 5, 12),
                            wgV10Mat(WG_V10_SHADE(SK,0.86), true));
  kn.rotation.x = Math.PI/2; kn.position.y = -h*0.32; kn.frustumCulled = false;
  g.add(kn);
  return [g];
}

/* ---------------- 腿：大腿 / 小腿 / 膝 / 靴（左右完全独立） ---------- */
function wgV10LegParts(S, side, joint){
  const p = [], R = S.robe2, T = S.trim;
  const upper = (joint === 'hp'), L = upper ? 0.40 : 0.36;
  /* 裤管：12 行 × 30 段，带肌形起伏 */
  p.push(wgV10Lathe([
    [-L,      0.062,0.066],[-L*0.84,0.072,0.076],[-L*0.64,0.084,0.088],
    [-L*0.44,0.094,0.098],[-L*0.24,0.100,0.104],[-L*0.08,0.104,0.108],[0,0.102,0.106]
  ], 12, 30, R, true));
  /* 绑腿 / 膝甲 */
  if (upper){
    p.push(wgV10Ball(0.086, S.robe, 1.00,0.82,1.00, 18,14).translateY(-L));
  } else {
    p.push(wgV10Ball(0.072, S.robe, 1.00,0.72,1.00, 16,12));
    for (let i=0;i<3;i++){
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.058+i*0.004,0.006,6,20), wgV10Mat(T, true));
      band.rotation.x = Math.PI/2; band.position.y = -L*0.82 + i*0.026;
      band.frustumCulled=false; p.push(band);
    }
  }
  /* 裤面不画纵向墨线（会读成条纹裤）；膝下绑腿见上 */

  return p;
}
function wgV10FootParts(S, side){
  const p = [], INK = 0x1b1a17, T = S.trim;
  /* 靴筒 + 靴面 + 鞋底（朝角色前方 +X 伸出） */
  p.push(wgV10Lathe([[-0.040,0.058,0.062],[0.000,0.060,0.064],[0.060,0.058,0.062],[0.100,0.054,0.058]],
                    9, 24, INK, true));
  const toe = wgV10Ball(0.062, INK, 1.42,0.56,0.96, 18,12);
  toe.position.set(0.048,-0.026,0); p.push(toe);
  const sole = wgV10Ball(0.064, 0x0e0d0b, 1.48,0.22,1.00, 16,10);
  sole.position.set(0.048,-0.050,0); p.push(sole);
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.059,0.007,6,20), wgV10Mat(T, true));
  band.rotation.x = Math.PI/2; band.position.y = 0.082; band.frustumCulled=false; p.push(band);
  p.push(...wgV11Boot(S));
  if (WG_V10_ORN) p.push(...wgV13OrnBoot(S));
  return p;
}
/* 袍摆分片：右片在 +Z 半圈、左片在 -Z 半圈，前后留开衩 -> 迈腿时各跟各腿 */
function wgV10SkirtParts(S, side){
  const p = [], R = S.robe, T = S.trim, K = S.skirt;
  const prof = [
    [-0.52*K,0.300,0.300],[-0.42*K,0.282,0.282],[-0.30*K,0.258,0.258],
    [-0.18*K,0.232,0.232],[-0.06*K,0.210,0.210],[ 0.00,0.196,0.196]
  ];
  const a0 = side === 'R' ? Math.PI*0.12 : Math.PI*1.12;
  const a1 = side === 'R' ? Math.PI*0.88 : Math.PI*1.88;
  p.push(wgV10Lathe(prof, 11, 26, R, false, a0, a1));
  /* 袍片不画贯穿竖线，只留两笔极短摆褶 */
  for (const a of [a0+0.22, a1-0.22]){
    const c=Math.cos(a), s=Math.sin(a);
    p.push(wgV10Tube([
      [c*0.284,-0.40*K,s*0.284],[c*0.294,-0.46*K,s*0.294],
      [c*0.300,-0.52*K,s*0.300]
    ], 0.0028, S.robe2, 10, 4));
  }
  p.push(wgV10Tube([
    [Math.cos(a0)*0.300,-0.52*K,Math.sin(a0)*0.300],
    [Math.cos((a0+a1)/2)*0.312,-0.535*K,Math.sin((a0+a1)/2)*0.312],
    [Math.cos(a1)*0.300,-0.52*K,Math.sin(a1)*0.300]
  ], 0.009, WG_V10_ORN ? wgV13Pal(S).line : T, 20, 6));
  p.push(...wgV11SkirtFolds(S, side));
  if (WG_V10_ORN) p.push(...wgV13OrnSkirt(S, side));
  return p;
}

/* ---------------- 兵器：高面数自建，弓复用已验证的恒竖弓 ---------- */
function wgV10WeaponParts(wt, S, cid){
  const p = [], T = S.trim;
  if (wt === 'katana'){
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.016,0.86,0.042,2,24,2), wgV10Mat(0x9aa0a4, true));
    blade.position.y = 0.50; blade.frustumCulled=false; p.push(blade);
    p.push(wgV10Tube([[0,0.10,0],[0,0.48,0],[0,0.92,0]], 0.004, 0xe3ded0, 20, 5));
    p.push(wgV10Ball(0.055, 0x5a5449, 1.0,0.28,1.5, 16,10).translateY(0.070));
    /* v19：剑柄尾/流苏原本到 y=-0.32，待机斜置时正好插进大腿（实拍穿模）。
       只缩短柄尾，护手与刃长不动；?fit=0 时 PM=1 逐数值等价。 */
    const PM = WG_V19_FIT ? WG_V19_POMMEL : 1;
    p.push(wgV10Lathe([[-0.16*PM,0.018,0.018],[-0.08*PM,0.020,0.020],[0.02,0.020,0.020],[0.07,0.022,0.022]],
                      8, 16, 0x2c2721, true));
    for (let i=0;i<7;i++){
      const r = new THREE.Mesh(new THREE.TorusGeometry(0.021,0.003,6,14), wgV10Mat(0x6a5c48, true));
      r.rotation.x = Math.PI/2; r.position.y = -0.14 + i*0.030; r.frustumCulled=false; p.push(r);
    }
    p.push(wgV10Tube([[0,-0.16*PM,0],[0.02,-0.24*PM,0.01],[0.01,-0.32*PM,0.02]], 0.006, T, 14, 5));
  } else if (wt === 'staff'){
    const st = new THREE.Mesh(new THREE.CylinderGeometry(0.026,0.030,1.72,14,12), wgV10Mat(0x4b3a26, true));
    st.position.y = 0.28; st.frustumCulled=false; p.push(st);
    for (let i=0;i<8;i++){
      const r = new THREE.Mesh(new THREE.TorusGeometry(0.029,0.005,6,16), wgV10Mat(0x2f2719, true));
      r.rotation.x = Math.PI/2; r.position.y = -0.50 + i*0.22; r.frustumCulled=false; p.push(r);
    }
    for (const y of [-0.58,1.14]){
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.034,0.034,0.040,12), wgV10Mat(0x6b6355, true));
      cap.position.y = y; cap.frustumCulled=false; p.push(cap);
    }
  } else if (wt === 'dart'){
    for (let i=0;i<3;i++){
      const a = i*Math.PI*2/3;
      const d = new THREE.Mesh(new THREE.ConeGeometry(0.028,0.16,3,4), wgV10Mat(0x8d9197, true));
      d.position.set(Math.cos(a)*0.036, 0.07+i*0.010, Math.sin(a)*0.036);
      d.rotation.z = 0.18; d.frustumCulled=false; p.push(d);
    }
    p.push(wgV10Tube([[0,-0.06,0],[0.01,-0.14,0.01],[0,-0.20,0.02]], 0.006, T, 12, 5));
  } else if (wt === 'umbrella'){
    /* v12：旧伞面 profile 是「下尖上宽」→ 碗口朝天，且整体只到手部高度，
       实拍像腰间托了个盘子。改为顶点在上、宽边在下，并抬到柄顶（头顶上方）。 */
    /* v12.1 实拍：直径 ≈ 2.3 倍肩宽且伞沿压到头顶 → 像头上扣了斗笠。
       半径 0.560→0.470、整体抬高 0.14、柄加长到 1.60，改成侧扛（见握持角）。 */
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.014,0.016,1.60,10,6), wgV10Mat(0x3b2f24, true));
    shaft.position.y = 0.62; shaft.frustumCulled=false; p.push(shaft);
    p.push(wgV10Tube([[0,1.40,0],[0,1.48,0],[0,1.54,0]], 0.010, 0x3b2f24, 10, 5));
    /* 伞面：y 升序、半径递减 → 尖顶在上、宽沿在下，才是伞不是碗 */
    p.push(wgV10Lathe([[1.12,0.470,0.470],[1.16,0.430,0.430],[1.24,0.305,0.305],
                       [1.32,0.152,0.152],[1.38,0.020,0.020]], 10, 40, S.robe2, false));
    for (let i=0;i<8;i++){
      const a = i*Math.PI*2/8, c=Math.cos(a), s=Math.sin(a);
      p.push(wgV10Tube([[0,1.40,0],[c*0.212,1.32,s*0.212],[c*0.430,1.13,s*0.430]], 0.005, 0x2b2620, 16, 5));
    }
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.470,0.008,6,40), wgV10Mat(T, true));
    rim.rotation.x = Math.PI/2; rim.position.y = 1.12; rim.frustumCulled=false; p.push(rim);
  }
  p.push(...wgV11Weapon(wt, S));
  if (WG_V10_ORN) p.push(...wgV13OrnWeapon(wt, S));
  return p;
}

/* ---------------- 组装 ---------------- */
function wgV10Build(cid, f, isPlayer){
  const S0 = WG_V10_SPEC[cid] || WG_V10_SPEC.liu;
  /* v13.1：只在此处 tone 一次。下游 wgV10Mat / wgV10Merge 拿到的是已处理色，
     不会再叠加；?orn=0 用原始 S0，回退到 v12.2 原配色。 */
  const S = WG_V10_ORN ? wgV13ToneSpec(S0) : S0;
  const root = new THREE.Group();
  const R = wgV10Bones(cid);
  root.add(R.top);
  const B = R.B;
  /* v12：缩放只施加在「合并后的部件 mesh」上，不改变骨骼本身，
     因此父子骨 rest 距离与 60 招角度完全不受影响；腿几何的 y 缩放
     与 legU/legF 骨长同步，脚仍落在地面。 */
  const P = WG_V10_PROP;
  const FW = WG_V19_FIT ? WG_V19_WAIST  : 1;
  const FC = WG_V19_FIT ? WG_V19_CHEST  : 1;
  const FU = WG_V19_FIT ? WG_V19_SLEEVE : 1;
  const FS = WG_V19_FIT ? WG_V19_SKIRT  : 1;
  const robeS  = [P.robeX*FW, 1, P.robeW*FW];
  const chestS = [FC, 1, P.chestW*FC];
  const legUS  = [1, P.legU/0.40, 1];
  const legFS  = [1, P.legF/0.36, 1];
  const SL = WG_V16_LOOK ? WG_V16_SKIRT_L : 1;
  const SW = WG_V16_LOOK ? WG_V16_SKIRT_W : 1;
  const skirtS = [P.robeX*SW*FS, P.skirtL*SL, P.skirtW*SW*FS];
  if (P.headScale !== 1) B.head.scale.setScalar(P.headScale);  // hair 是其子骨，自动继承
  let parts = 0;
  parts += wgV10Attach(B.pelvis, wgV10PelvisParts(S, cid), robeS);
  parts += wgV10Attach(B.chest,  wgV10ChestParts(S, cid), chestS);
  parts += wgV10Attach(B.head,   wgV10HeadParts(S, cid));
  parts += wgV10Attach(B.hair,   wgV10HairParts(S, cid));
  for (const side of ['R','L']){
    const armS = WG_V19_FIT ? [FU, 1, FU] : null;
    parts += wgV10Attach(B['sh'+side], wgV10ArmParts(S, side, 'sh'), armS);
    parts += wgV10Attach(B['el'+side], wgV10ArmParts(S, side, 'el'), armS);
    parts += wgV10Attach(B['wr'+side], wgV10HandParts(S, side));
    parts += wgV10Attach(B['hp'+side], wgV10LegParts(S, side, 'hp'), legUS);
    parts += wgV10Attach(B['kn'+side], wgV10LegParts(S, side, 'kn'), legFS);
    parts += wgV10Attach(B['ft'+side], wgV10FootParts(S, side));
    parts += wgV10Attach(B['sk'+side], wgV10SkirtParts(S, side), skirtS);
    for (let i=0;i<5;i++){
      parts += wgV10Attach(B['f'+side+i+'a'], wgV10FingerParts(S, side, i, 0));
      parts += wgV10Attach(B['f'+side+i+'b'], wgV10FingerParts(S, side, i, 1));
    }
  }
  const wt = WG_WEAPON_MAP[(f && f.char && f.char.weapon) || 'none'] || 'none';
  let bowArrow = null;
  if (wt === 'bow'){
    const bw = wgBuildBow();                 /* 保留层级：箭要能单独显隐，不参与合并 */
    B.weapon.add(bw); bowArrow = bw.userData.arrow; parts++;
  } else if (wt !== 'none'){
    for (const m of wgV10WeaponParts(wt, S, cid)){ B.weapon.add(m); parts++; }
    /* v12.1：伞不再整体放大 1.2，尺寸由新几何直接给定 */
  }
  /* 体型差异：只等比缩放肢体组，骨盆/脚落地点不动 */
  const build = WG_V19_FIT ? 1 + (S.build-1)*WG_V19_BUILD : S.build;
  if (build !== 1){ root.scale.set(build, 1, build); }
  /* 面数统计 */
  let tris = 0, meshes = 0;
  root.traverse(o => {
    if (!o.isMesh) return;
    meshes++;
    const g = o.geometry;
    tris += g.index ? g.index.count/3 : (g.getAttribute('position') ? g.getAttribute('position').count/3 : 0);
  });
  const av = {
    root:root, B:B, cid:cid, ver:'v10', weaponType:wt, blender:true,
    bowArrow:bowArrow, shadow:null, yaw:null, _posed:false,
    slot:(isPlayer ? 'P' : 'E'),
    tris:Math.round(tris), meshes:meshes, parts:parts, bones:Object.keys(B).length,
    detail:WG_V10_DET, detTris:Math.round(tris),
    _q:{}, _qT:{}, _w:{}, _aux:{}, _rollR:0, _rollL:0,
    _gripR:0.18, _gripL:0.18,
    _hipY:0.82 + WG_V10_PROP.hipOff, _hipOff:WG_V10_PROP.hipOff, _t:0,
    _gripQ:new THREE.Quaternion(), _gripInit:false, _offW:0,
    prop:WG_V10_PROP.name, weaponParent:(B.weapon.parent ? B.weapon.parent.name : 'none')
  };
  for (const k of WG_V10_MAIN){
    av._q[k]  = new THREE.Quaternion();
    av._qT[k] = new THREE.Quaternion();
    av._w[k]  = new THREE.Vector3();
  }
  /* v14：8 根 AUX 骨的次级动作改为标量弹簧，各自带 x/y/z 三路状态 */
  for (const k of WG_V10_AUX){
    av._aux[k] = { x:0, vx:0, y:0, vy:0, z:0, vz:0 };
  }
  return av;
}
function wgV10Mode(){
  if (WG_V20_LEGACY) return false;
  if (typeof SET === 'undefined') return false;
  if (SET.av3d === false || SET.spriteHero === false || SET.hero3d === false) return false;
  try { if (new URLSearchParams(location.search).get('rig') === '0') return false; } catch(e){}
  return !!(WORLD.ready && WORLD.on);
}

/* ================= 帧率无关的临界阻尼弹簧 =================
   v9 用的是固定 alpha 的 slerp：60fps 与 30fps 表现不同、无加速惯性、
   招式切换会「顿一下再追上」。这里把四元数差取成角速度向量，
   用 x'' = k(target-x) - c·x' 的临界阻尼弹簧推进，天然有起势/收势。 */
const _v10dq = new THREE.Quaternion(), _v10inv = new THREE.Quaternion();
const _v10step = new THREE.Quaternion(), _v10axis = new THREE.Vector3();
function wgV10Spring(q, target, w, tau, d){
  const k = 1/(tau*tau), c = 2/tau;
  /* v18：显式欧拉在 c*d > 2 时振荡（tau=.058、d=.078 -> 2.69）。
     拆成 <=16ms 子步、每子步重算误差；n=1 时与原实现逐字节一致。 */
  const n = (WG_V18_SMOOTH && d > WG_V18_H) ? Math.ceil(d/WG_V18_H) : 1;
  const h = d/n;
  for (let it=0; it<n; it++){
    _v10dq.copy(target).multiply(_v10inv.copy(q).invert());
    if (_v10dq.w < 0) _v10dq.set(-_v10dq.x,-_v10dq.y,-_v10dq.z,-_v10dq.w);
    const s = Math.sqrt(Math.max(0, 1 - _v10dq.w*_v10dq.w));
    let ax, ay, az, ang;
    if (s < 1e-5){ ax=_v10dq.x; ay=_v10dq.y; az=_v10dq.z; ang=2*s; }
    else {
      ang = 2*Math.acos(Math.max(-1, Math.min(1, _v10dq.w)));
      ax=_v10dq.x/s; ay=_v10dq.y/s; az=_v10dq.z/s;
    }
    w.x += (ax*ang*k - w.x*c)*h;
    w.y += (ay*ang*k - w.y*c)*h;
    w.z += (az*ang*k - w.z*c)*h;
    if (w.lengthSq() > 400) w.setLength(20);
    const v = w.length();
    if (v > 1e-5){
      _v10step.setFromAxisAngle(_v10axis.set(w.x/v, w.y/v, w.z/v), Math.min(v*h, 0.55));
      q.premultiply(_v10step).normalize();
    }
  }
}
const _v10breath = new THREE.Quaternion(), _v10v = new THREE.Vector3();
function wgV10Breathe(av, t, seed, brK, cw){
  const b = brK || 1, k = (cw == null) ? 1 : cw;
  const ph = seed ? 1.9 : 0;
  const add = (name, x,y,z, a) => {
    const b = av.B[name];
    _v10breath.setFromAxisAngle(_v10v.set(x,y,z), a);
    b.quaternion.multiply(_v10breath);
  };
  add('chest', 0,0,1, Math.sin(t*1.30*b+ph)*0.017*k);
  add('neck',  0,0,1, Math.sin(t*1.05*b+ph+0.8)*0.021*k);
  add('shR',   1,0,0, Math.sin(t*1.60*b+ph)*0.042*k);
  add('shL',   1,0,0, Math.sin(t*1.60*b+ph+2.2)*0.042*k);
  add('elR',   1,0,0, Math.sin(t*1.95*b+ph)*0.032*k);
  add('elL',   1,0,0, Math.sin(t*1.95*b+ph+2.6)*0.032*k);
  add('hpR',   1,0,0, Math.sin(t*1.20*b+ph)*0.012*k);
  add('hpL',   1,0,0, Math.sin(t*1.20*b+ph+3.1)*0.012*k);
}
/* ================= v12 持械姿势：手掌同步 + 每类武器正确握持角 =============
   v11.1 结构病根：weapon 骨与手掌 wrR 平级（同为 elR 子骨），两者旋转独立；
   wgApplyJ 的「世界竖直」补偿又只抵消 qElR、漏掉 qP/qC/qShR。
   实拍结果：剑/镖顺小臂贴着、棍被甩成斜浮杆、弓被带成直杆、伞在手边翻成碗。
   v12 三层修法：
     ① weapon 改挂 wrR 掌心，位置随手腕，天然不再与手掌脱节；
     ② 竖直类（弓/棍/伞）用「wrR 世界旋转的逆 × root」完整抵消父链，
        兵器在角色坐标系里恒竖；弓保留 11 招 WG_BOW_AIM 俯仰/回身；
     ③ 剑/镖/攻击中的棍伞用相对手腕的握持角（刀尖朝前上而非贴小臂）。
   握持角用帧率无关指数平滑；入场定场 _cinePose 沿用已确认演出朝向。 */
/* ia/ix：待机角与轴（ix=true 绕角色 X → 兵器朝侧上方，背影视角才看得见；
   false 绕 Z → 朝前上方，会在相机轴线方向被压成一个点，v12 首版剑就是这样消失的）。
   aa/ax：出招角（相对手腕，随手挥砍）。 */
/* v12.2 实拍：ia 取负值会把 +Y 转向 -Z，而持械手在 +Z 侧 →
   剑从左肩外穿身而出、伞柄斜穿胸腹。一律改为正值，兵器朝持械手外侧。
   off：[左肩前抬(绕Z), 左肩内收(绕X), 左肘前折(绕Z)] 待机副握辅姿。 */
const WG_V10_GRIP = {
  /* r3 实拍：ia=0.85 时剑在腰腹前斜成 ~49°，柄尾必然指向大腿内侧。
     收小到 0.56 让剑更立在持械手外侧，柄尾离开腰腹；只改待机角，
     出招 aa / 判定 / PACE 全部不动。?fit=0 仍为 0.85。 */
  katana  : { ia: WG_V19_FIT ? WG_V19_KATANA_IA : 0.85, ix:true,  aa:-1.42, ax:false, off:null,                ly:0 },
  dart    : { ia: 1.10, ix:true,  aa:-1.52, ax:false, off:null,                ly:0 },
  staff   : { ia: 0.18, ix:false, aa:-1.05, ax:false, off:[0.55,-0.34,0.30],   ly:0.46 },
  bow     : { ia: 0.00, ix:false, aa: 0.00, ax:false, off:[0.62,-0.30,0.34],   ly:0.30 },
  umbrella: { ia: 0.55, ix:true,  aa:-0.90, ax:false, off:[0.50,-0.30,0.28],   ly:0.48 }
};
const _v10X  = new THREE.Vector3(1,0,0);
const _v10Z  = new THREE.Vector3(0,0,1);
function wgV10TiltQ(out, useX, ang){ return out.setFromAxisAngle(useX ? _v10X : _v10Z, ang); }
const _v10DN = new THREE.Vector3(0,-1,0);
const _v10qW = new THREE.Quaternion(), _v10qR = new THREE.Quaternion(), _v10qT = new THREE.Quaternion();
function wgV10Grip_v141(av, f, d){
  const B = av.B, wt = av.weaponType;
  if (wt === 'none' || !B.weapon) return;
  if (f && f._cinePose) return;                 // 电影入场定场：不打断演出朝向
  const G = WG_V10_GRIP[wt]; if (!G) return;
  const attacking = !!(f && f.attack);
  av.root.updateMatrixWorld(true);
  B.wrR.getWorldQuaternion(_v10qW);
  av.root.getWorldQuaternion(_v10qR);
  let target;
  /* 待机统一用「角色坐标系」固定朝向：抵消整条手腕父链，兵器不随呼吸/待机摆臂乱转，
     且能选一条在既定相机下可见的轴；出招时交还给手腕，随手挥砍。弓例外，恒竖+招式瞄准。 */
  const worldIdle = !attacking || wt === 'bow';
  if (worldIdle){
    target = _v10qW.clone().invert().multiply(_v10qR);
    if (wt === 'bow' && typeof wgBowAimLocal === 'function') target.multiply(wgBowAimLocal(f));
    else target.multiply(wgV10TiltQ(_v10qT, G.ix, G.ia));
  } else {
    target = wgV10TiltQ(_v10qT, G.ax, G.aa).clone();
  }
  if (!av._gripInit){ av._gripQ.copy(target); av._gripInit = true; }
  else av._gripQ.slerp(target, 1 - Math.exp(-d/0.075));
  B.weapon.quaternion.copy(av._gripQ);
  B.weapon.updateWorldMatrix(true, false);
}

/* ==================================================================
   v15 持械连续性修复（2026-11-12）—— 只改 wgV10Grip，不动任何已确认姿势参数
   ------------------------------------------------------------------
   诊断（.tmp/nodews/probe_v15_scan.js：六侠 × j1/ult × 141 帧逐帧量测）：
     ① 起手第 1 帧 / 收势回切第 1 帧，武器世界朝向单帧跳 0.18–0.36 rad：
        白珪 0.281/0.298、聂七 0.350/0.365、苏烟 0.181/0.312、铁山 0.150/0.237。
        根因：v12 的 worldIdle 布尔硬切 —— 待机目标 qW⁻¹·qR·tilt(ia) 与
        出招目标 tilt(aa) 相差 1–2 rad，_gripQ 用 τ=0.075s 追赶，前 3 帧连续猛甩。
        **反证**：沈弦（弓）worldIdle 恒 true，全程 dqMax 仅 0.074，没有跳变。
     ② 待机用 slerp 追踪「抵消父链」的目标 → 永远滞后一帧，武器随呼吸 /
        sway 持续微抖（白珪稳态 mean 0.022 / max 0.063 rad/帧）。
     ③ 苏烟 ult：伞柄到躯干中轴最短 0.076（躯干半径约 0.22），141 帧里
        36 帧 < 0.22，集中在 active / recovery —— 伞柄横扫穿过胸腹。
     ④ 铁山 ult：recovery 连续 5 帧 dq≈0.39 rad/帧（约 23 rad/s），
        出招用「相对手腕角」，前臂父链在收势快速回转把武器朝向叠加放大成失控甩棍。
   v15 按兵器分路修法（全部受 WG_V10_GRIPFIX 门控，?gripfix=0 逐字节回退 v14.1）：
     A 弓：v14.1 基线已达标（dqMax 0.074 / 0 穿身帧），保持原实现不动；
     B 长杆（棍 / 伞）：出招改「角色系挥砍」—— 世界朝向 = qR·tilt(ia+sin(πu)·amp)，
       与手腕父链解耦，杆身不再被前臂横扫带进躯干，也不再甩转失控；
     C 短兵器（剑 / 镖 / 徒手）：连续 blend 取代布尔硬切 + 待机精确赋值，
       消除起手/回切 0.30 rad 单帧猛甩与待机滞后微抖；
     D 全局兜底：避体回拉（量测杆身 → 躯干中轴）+ 目标四元数 10 rad/s 速率上限。
   不改：ia/aa 待机与出招角、weapon→wrR 挂点、v12.2 比例、v13.1 纹饰、
         60 招 def / 伤害 / 判定 / PACE / 几何 / 面数 / 副握辅姿。
   ================================================================== */
/* 各兵器在 weapon 骨局部 Y 上的真实几何范围（避体检测用） */
const WG_V15_SHAFT = {
  none:[-0.10,0.10], katana:[-0.32,0.93], dart:[-0.20,0.18],
  bow:[-0.50,0.50], staff:[-0.58,1.14], umbrella:[-0.18,1.54]
};
const _v15qI = new THREE.Quaternion(), _v15qA = new THREE.Quaternion();
const _v15qT = new THREE.Quaternion(), _v15qW = new THREE.Quaternion();
const _v15qS = new THREE.Quaternion(), _v15qInv = new THREE.Quaternion();
const _v15a = new THREE.Vector3(), _v15b = new THREE.Vector3();
const _v15c = new THREE.Vector3(), _v15d = new THREE.Vector3();
const _v15pa = new THREE.Vector3(), _v15pb = new THREE.Vector3();
/* 给定 weapon 骨局部四元数 q，返回武器轴线段 → 躯干中轴(pelvis→neck) 最短距离。
   9×9 采样足够判定，每帧最多 2 次 × 2 角色，不进渲染热路径。 */
function wgV15BodyClear(av, q){
  const B = av.B, W = B.weapon, Y = WG_V15_SHAFT[av.weaponType] || WG_V15_SHAFT.none;
  W.quaternion.copy(q); W.updateWorldMatrix(true, false);
  W.localToWorld(_v15a.set(0, Y[0], 0));
  W.localToWorld(_v15b.set(0, Y[1], 0));
  B.pelvis.getWorldPosition(_v15c);
  B.neck.getWorldPosition(_v15d);
  let best = 1e9;
  for (let i=0;i<=8;i++){
    _v15pa.copy(_v15a).lerp(_v15b, i/8);
    for (let j=0;j<=8;j++){
      _v15pb.copy(_v15c).lerp(_v15d, j/8);
      const dist = _v15pa.distanceTo(_v15pb);
      if (dist < best) best = dist;
    }
  }
  return best;
}
function wgV10Grip(av, f, d){
  const B = av.B, wt = av.weaponType;
  /* 弓：v14.1 基线已达标（dqMax 0.074 / 0 穿身帧），且 wgBowAimLocal 的
     每招瞄准角依赖原有的 slerp 平滑；v15 精确赋值会让起手/回切跳变
     （实测回归到 0.167）。故弓保持原实现，一行不动。 */
  if (!WG_V10_GRIPFIX || wt === 'bow') return wgV10Grip_v141(av, f, d);
  if (wt === 'none' || !B.weapon) return;
  if (f && f._cinePose) return;                 // 电影入场定场：不打断已确认演出朝向
  const G = WG_V10_GRIP[wt]; if (!G) return;
  const attacking = !!(f && f.attack);
  av.root.updateMatrixWorld(true);
  B.wrR.getWorldQuaternion(_v10qW);
  av.root.getWorldQuaternion(_v10qR);
  /* 安全锚点 qIdle：抵消整条父链，兵器在角色系里保持已确认的待机朝向 */
  _v15qI.copy(_v10qW).invert().multiply(_v10qR)
        .multiply(wgV10TiltQ(_v10qT, G.ix, G.ia));

  const LONG = (wt === 'staff' || wt === 'umbrella');
  if (LONG){
    /* CORE：长杆类出招不改参考系，只在「角色系」内给一条连续单峰挥砍角。
       v12.2 的「相对手腕角」让 1.6~1.7 长的杆身跟着前臂父链横扫：
       实测苏烟 ult 伞柄穿胸（bodyMin 0.076 / 36 帧；v15 初版只做避体回拉
       反而恶化到 0.031 / 14 帧）、铁山 ult 收势 23 rad/s 失控甩棍。
       回拉只能改朝向、改不了握点位置，治不了这个病根。
       改为角色系后世界朝向 = qR · tilt(ia+sw)，与父链完全解耦；
       sin(πu) 保证 u=0/1 时 sw=0，与待机无缝衔接，无需 blend。 */
    let sw = 0;
    if (attacking){
      const a = f.attack, d0 = a.def || {};
      const su = d0.startup || 0.2, ac = d0.active || 0.2, rc = a.rec || d0.recovery || 0.3;
      const tt = a.phase === 'startup' ? (a.t||0)
               : a.phase === 'active'  ? su + (a.t||0)
               : su + ac + (a.t||0);
      const u = Math.max(0, Math.min(1, tt/Math.max(0.01, su+ac+rc)));
      /* 棍绕 Z 前倾会朝躯干方向倒：实测 amp=0.42 时铁山 ult 出现 12 帧
         bodyMin 0.194 擦身。收窄到 0.22（峰值约 15°）后仍保留挥砍感，
         待机 bodyMin 0.43 有余量。伞绕 X 侧倒是朝持械手外侧，0.30 安全。 */
      const amp = (wt === 'staff' ? 0.22 : 0.30) * ((d0.key === 'ult') ? 1.20 : 1);
      /* 棍绕 Z：正角把 +Y 转向 -X（背面、贴背躯干），负角转向 +X（朝对手）。
         实测取正号时铁山 ult 仍有 10 帧 0.208 擦身 / 棍端贴近头 0.169；
         改取负号让杆身前倾离体，同时更符合「向前挥棍」。伞绕 X 侧朝持械手外侧，保持正号。 */
      sw = Math.sin(u*Math.PI)*amp * (wt === 'staff' ? -1 : 1);
    }
    _v15qT.copy(_v10qW).invert().multiply(_v10qR)
           .multiply(wgV10TiltQ(_v10qT, G.ix, G.ia + sw));
    av._gripBlend = 0;
  } else {
    /* 短兵器（剑/镖/徒手）：保留 v12.2 已确认的「相对手腕」出招角，
       用连续权重取代布尔硬切，消除起手/回切的 0.30 rad 单帧猛甩。 */
    _v15qA.copy(wgV10TiltQ(_v10qT, G.ax, G.aa));
    let want = 0;
    if (attacking){
      const a = f.attack, d0 = a.def || {};
      const su = d0.startup || 0.2, rc = a.rec || d0.recovery || 0.3;
      const sm = x => { const s = Math.max(0, Math.min(1, x)); return s*s*(3-2*s); };
      if (a.phase === 'startup')       want = sm((a.t||0)/Math.max(0.01, su*0.55));
      else if (a.phase === 'active')   want = 1;
      else                             want = 1 - sm(((a.t||0)/Math.max(0.01, rc) - 0.22)/0.66);
    }
    av._gripBlend = want;
    _v15qT.copy(_v15qI).slerp(_v15qA, want);   /* blend=0 精确赋值，消除待机滞后微抖 */
  }
  /* 避体兜底：按当前握点几何量测杆身 → 躯干中轴最短距离，连续回拉到安全锚点。
     长杆类改角色系后基本不触发；短兵器 / 异常姿态仍有一层保护。 */
  if (attacking){
    const R = (WG_V19_FIT && (wt === 'dart' || wt === 'katana')) ? 0.27 : 0.24;
    for (let it=0; it<3; it++){
      const dist = wgV15BodyClear(av, _v15qT);
      if (dist >= R) break;
      const pull = Math.min(0.85, (R - dist)/R*1.2);
      _v15qT.slerp(_v15qI, pull);
    }
  }
  /* v17 静止锚定：完全站定后武器局部朝向不再每帧重算「抵消父链」。
     锚点取切换瞬间实际朝向，并以 1.5s 极慢时间常数跟随目标：
     每帧只走约 1/100 的目标变化，视觉静止；释放时锚点≈目标，零跳变。
     一旦出招 / 移动 / 受击，锚点立即释放，恢复 v16 完整连续挥砍。 */
  if (WG_V17_CALM && !attacking && (av._calm||0) > 0.90){
    if (!av._gripAnchor) av._gripAnchor = new THREE.Quaternion().copy(B.weapon.quaternion);
    else av._gripAnchor.slerp(_v15qT, 1-Math.exp(-d/1.5));
    _v15qT.copy(av._gripAnchor);
  } else av._gripAnchor = null;
  /* 目标四元数速率上限 10 rad/s：兜住攻击中断 / 进度陡变，以及
     「入场定场 cinePose → 对战待机」的首帧切换。比较上一帧目标（非实际值），
     无反馈死锁；首帧用当前武器朝向做起点，避免精确赋值把定场朝向一帧甩过去。 */
  if (!av._gripPrevT){
    av._gripPrevT = new THREE.Quaternion();
    av._gripPrevT.copy(B.weapon.quaternion);
  }
  {
    const dot = Math.abs(_v15qT.dot(av._gripPrevT));
    const ang = 2*Math.acos(Math.min(1, dot));
    const lim = 10.0*d;
    if (ang > lim && ang > 1e-6){
      _v15qS.copy(_v15qT);
      _v15qT.copy(av._gripPrevT).slerp(_v15qS, lim/ang);
    }
  }
  av._gripPrevT.copy(_v15qT);
  B.weapon.quaternion.copy(_v15qT);
  B.weapon.updateWorldMatrix(true, false);
  av._gripQ.copy(_v15qT);        // 保持调试出口字段一致
  av._gripInit = true;
}

/* 左手副握：弓/棍/伞待机时，两段解析 IK 把左掌送到杆身。
   只在非攻击时淡入（0.24s），出招完整交还 60 招姿态，不影响判定。 */
const _v10S = new THREE.Vector3(), _v10T = new THREE.Vector3(), _v10D = new THREE.Vector3();
const _v10E = new THREE.Vector3(), _v10Wp = new THREE.Vector3(), _v10Pole = new THREE.Vector3();
const _v10qA = new THREE.Quaternion(), _v10qB = new THREE.Quaternion(), _v10qC = new THREE.Quaternion();
function wgV10Offhand(av, f, d){
  const G = WG_V10_GRIP[av.weaponType];
  const want = (G && G.off && WG_V10_PROP.gripBoth && !(f && f.attack)) ? 1 : 0;
  av._offW += (want - av._offW) * (1 - Math.exp(-d/0.24));
  if (av._offW < 0.003 || !G || !G.off) return;
  /* v12.2：首版用两段解析 IK 把左掌送到杆身，但肩→握点距离普遍 > L1+L2(0.58)，
     被 clamp 后左掌根本够不到、又全被躯干挡住，等于没做。
     改为「抬臂辅姿」叠加在弹簧姿态之上：左手前抬内收到身前，明显参与持械；
     出招时 _offW 在 0.24s 内淡出，60 招姿态完整交还，不影响任何判定。 */
  const w = av._offW, o = G.off;
  av.B.shL.quaternion.multiply(_v10qA.setFromAxisAngle(_v10Z, o[0]*w))
                     .multiply(_v10qB.setFromAxisAngle(_v10X, o[1]*w));
  av.B.elL.quaternion.multiply(_v10qC.setFromAxisAngle(_v10Z, o[2]*w));
}
/* ==================================================================
   v14 动作质量层（2026-11-12）
   ------------------------------------------------------------------
   v13.1 代码 + 分解实拍诊断：面数/骨架/弹簧本身没问题，但「全身一起动」：
     ① 12 主骨共用一个 tau（仅 pelvis ×0.85）→ 没有「力从地起→腰→肩→手」的动力链，
        看不出近端先启动、远端后到；
     ② head/hair/wr/ft/sk 8 根 AUX 骨每帧直接赋 rotation（纯正弦 + 角速度比例），
        与躯干动作脱节、全体同频，机械摆动而非惯性跟随；
     ③ wgApplyJ 的 _aim 只解「方向」，绕肢体自身轴的旋转全丢 →
        剑刃/掌心朝向永远不变，没有翻腕、旋前旋后、双持对拧；
     ④ 待机是静态弓步 + 单一呼吸正弦，六侠同款站桩，没有各自气质与重心；
     ⑤ stepF 只把脚沿地面平移 → 出招时脚贴地滑行；走跑只有腿 x 摆动，脚踝同相。
   v14 全部在 3D 驱动层做后处理：取 poseOf 的 J → 副本 JM 增强关节坐标 → wgApplyJ；
   不改 60 招 def / 伤害 / 判定 / PACE / 比例 / 持械挂点 / 几何 / 特效；
   不写回 f._J，2D 火柴人回退路径完全不受影响。
   ================================================================== */
/* 六侠待机气质：sway 重心摆幅 / br 呼吸频率 / armF·armB 架势微调 /
   crouch 重心高低 / twist 侧身 / head 视线扫动 / dip 持械手重量下沉 */
const WG_V14_IDLE = {
  liu : { sway:0.030, br:1.00, armF:0.06, armB:-0.02, crouch:0.010, twist: 0.030, head:0.022, dip:0.014 },
  jian: { sway:0.020, br:0.86, armF:0.10, armB: 0.00, crouch:0.004, twist:-0.045, head:0.014, dip:0.020 },
  gong: { sway:0.024, br:1.12, armF:0.04, armB: 0.05, crouch:0.008, twist: 0.055, head:0.026, dip:0.010 },
  biao: { sway:0.038, br:1.34, armF:0.02, armB: 0.06, crouch:0.016, twist:-0.060, head:0.030, dip:0.008 },
  gun : { sway:0.016, br:0.72, armF:0.08, armB:-0.04, crouch:0.020, twist: 0.020, head:0.010, dip:0.024 },
  san : { sway:0.034, br:1.06, armF:0.03, armB: 0.02, crouch:0.006, twist:-0.035, head:0.028, dip:0.018 }
};
/* 动力链：相对基础 tau 的倍数。近端小(快)→远端大(慢)，形成跟随波；
   待机把差动收窄到 45%，避免站桩时身体像波浪一样晃。 */
const WG_V14_CHAIN = {
  pelvis:0.82, hpR:0.88, hpL:0.88, knR:0.94, knL:0.94,
  chest:1.00, neck:1.08, shR:1.14, shL:1.14, elR:1.24, elL:1.24
};
/* 沿臂轴翻腕：待机基值 + 出招峰值，按兵器/徒手分化（rad） */
const WG_V14_ROLL = {
  none    : { idle:0.10, atk:0.34 },
  katana  : { idle:0.14, atk:0.42 },
  dart    : { idle:0.08, atk:0.30 },
  bow     : { idle:0.18, atk:0.24 },
  staff   : { idle:0.12, atk:0.36 },
  umbrella: { idle:0.16, atk:0.40 }
};
const _v14q = new THREE.Quaternion(), _v14v = new THREE.Vector3();
/* 绕 Y 轴给单个关节做增量旋转：用于上下身差动扭转（不破坏整体朝向） */
function wgV14Yaw(p, a){
  if (!p || !a) return;
  const c = Math.cos(a), sn = Math.sin(a), x = p[0], z = p[2];
  p[0] = x*c - z*sn; p[2] = x*sn + z*c;
}
/* AUX 次级动作：帧率无关临界阻尼标量弹簧（x/y/z 各一路），只写 B 不写回 _q */
function wgV14Aux(av, k, tx, ty, tz, d, tau){
  const s = av._aux && av._aux[k];
  if (!WG_V10_MOTION || !s) return {x:tx, y:ty, z:tz};
  const kk = 1/(tau*tau), cc = 2/tau;
  const hMax = WG_V18_SMOOTH ? WG_V18_H : WG_V17_AUX_H;
  const n = ((WG_V17_CALM || WG_V18_SMOOTH) && d > hMax) ? Math.ceil(d/hMax) : 1;
  const h = d/n;
  const step = (key, vk, target) => {
    for (let it=0; it<n; it++){
      s[vk] += ((target - s[key])*kk - s[vk]*cc)*h;
      s[key] += s[vk]*h;
    }
    if (!isFinite(s[key])){ s[key] = target; s[vk] = 0; }
    return s[key];
  };
  return { x:step('x','vx',tx), y:step('y','vy',ty), z:step('z','vz',tz) };
}
/* 关节坐标增强：J 的浅副本 + 只深拷贝会改的 14 个关节，绝不污染 f._J */
function wgV14JointFX(av, f, J, d, calmW){
  if (!WG_V10_MOTION || !J) return J;
  const M = {}; for (const k in J) M[k] = J[k];
  const cp = k => { if (J[k]) M[k] = [J[k][0], J[k][1], J[k][2]]; };
  ['hip','chest','neck','head','shF','shB','elF','elB','haF','haB',
   'knF','knB','ftF','ftB'].forEach(cp);
  const t = WG_V17_CALM ? (av._calmT || 0) : (WORLD.T || 0), cfg = WG_V14_IDLE[av.cid] || WG_V14_IDLE.liu;
  const cw0 = WG_V17_CALM ? calmW : 1;
  const sm = f.sm || {}, atk = f.attack, attacking = !!atk;
  const spd = Math.hypot(f.vel.x, f.vel.z), run = Math.min(1, spd/3.2);
  const idleW0 = (!attacking && !f.guarding && f.hitStun <= 0 && f.onGround &&
                 spd < 0.5 && (f.kd||0) <= 0 && (f.landLag||0) <= 0 &&
                 (f.dodgeT||0) <= 0 && (f.hurtW||0) <= 0) ? 1 : 0;
  /* v18：待机气质组不再 0/1 硬切，起手/收招 / 起步/停步连续淡入淡出 */
  const idleW = WG_V18_SMOOTH ? wgV18Lerp(av,'_idleW',idleW0,d,0.070) : idleW0;
  const cw = WG_V18_SMOOTH ? cw0*idleW : cw0;
  /* ① 上下身差动：poseOf 的 twist 对全体关节统一绕 Y；
        这里髋/胸略回拧、肩与手再多送一点、头反向稳住 → 拧腰送肩 + 视线稳定。 */
  const tw = sm.twist || 0;
  if (Math.abs(tw) > 0.004){
    const w = attacking ? 1 : 0.7;
    wgV14Yaw(M.hip,   -tw*0.20*w);
    wgV14Yaw(M.chest, -tw*0.06*w);
    wgV14Yaw(M.neck,  -tw*0.14*w);
    wgV14Yaw(M.head,  -tw*0.22*w);
    for (const k of ['shF','shB','elF','elB','haF','haB']) wgV14Yaw(M[k], tw*0.14*w);
  }
  /* ② 待机：六侠各自重心 sway / 呼吸 / 持械手重量 / 头部视线扫动。
        低频小幅，不改已确认的弓步架势与持械挂点。 */
  if (WG_V18_SMOOTH || idleW){
    const ph = t*cfg.br + (av.slot === 'E' ? 1.7 : 0);
    /* v17：站定后 cw -> 0.08，六侠待机气质不删除，只收敛；?calm=0 时 cw 恒为 1 */
    const sx = Math.sin(ph*0.72)*cfg.sway*cw;
    M.hip[0]  += sx;              M.hip[2]  += Math.cos(ph*0.53)*cfg.sway*0.28*cw;
    M.chest[0]-= sx*0.42;         M.neck[0] -= sx*0.20;
    M.head[0] += (Math.sin(ph*0.41)*cfg.head - Math.sin(ph*0.72)*cfg.sway*0.12)*cw;
    M.head[2] += Math.cos(ph*0.37)*cfg.head*0.6*cw;
    M.haF[1]  -= cfg.dip*(0.6+0.4*Math.sin(ph))*cw;
    M.haB[1]  -= cfg.dip*0.5*(0.6+0.4*Math.sin(ph+1.1))*cw;
    M.haF[0]  += cfg.armF*0.10*cw;   M.haB[0] += cfg.armB*0.10*cw;
    M.haF[2]  += cfg.twist*0.10*cw;  M.haB[2] -= cfg.twist*0.10*cw;
    M.hip[1]  -= cfg.crouch*cw;
  }
  /* ③ 走跑：骨盆起伏 + 肩反相摆臂 + 前后脚离地相位差（原步态只有腿 x 摆动） */
  if (run > 0.05 && f.onGround && !attacking){
    const rp = f.runPhase || 0, sn = Math.sin(rp);
    M.hip[1]   += (Math.cos(rp*2)+1)*0.011*run;
    M.chest[0] -= sn*0.018*run;   M.neck[0] -= sn*0.010*run;
    M.shF[0]   -= sn*0.030*run;   M.shB[0]  += sn*0.030*run;
    M.ftF[1]   += Math.max(0, sn)*0.020*run;
    M.ftB[1]   += Math.max(0,-sn)*0.012*run;
  }
  /* ④ 出招踏步：起手抬脚 → 命中落地 → 收势回收，治「脚贴地滑行」 */
  if (attacking && f.onGround){
    const sf = sm.stepF || 0;
    if (Math.abs(sf) > 0.02){
      const a = f.attack, d0 = a.def || {};
      let lift = 0;
      if (a.phase === 'startup')      lift = 0.055*Math.min(1,(a.t||0)/Math.max(0.01,d0.startup||0.2));
      else if (a.phase === 'active')  lift = 0.055*Math.max(0,1-(a.t||0)/Math.max(0.01,d0.active||0.2)*2.2);
      const w = Math.min(1, Math.abs(sf)*2.2);
      M.ftF[1] += lift*w;  M.knF[1] += lift*w*0.45;
      M.ftB[1] += Math.max(0,-sf)*0.012*w;
    }
  }
  return M;
}
/* ⑤ 翻腕：沿局部 Y（_aim 把 -Y 对准肢体方向后，局部 Y 就是肢体轴）叠加 roll。
   放在 wgV10Grip 之前 —— 待机时握持的完整父链逆变换会抵消它，兵器世界朝向不变；
   出招时握持改相对手腕角，roll 会带出刃向翻转 / 双持对拧。只写 B 不写回 _q。 */
function wgV14Roll(av, f, d){
  if (!WG_V10_MOTION) return;
  const B = av.B, G = WG_V14_ROLL[av.weaponType] || WG_V14_ROLL.none;
  const a = f.attack;
  let w = 0;
  if (a){
    const d0 = a.def || {};
    const total = (d0.startup||0.2)+(d0.active||0.2)+(a.rec||d0.recovery||0.3);
    const tt = a.phase === 'startup' ? (a.t||0)
             : a.phase === 'active'  ? (d0.startup||0)+(a.t||0)
             : (d0.startup||0)+(d0.active||0)+(a.t||0);
    w = Math.sin(Math.min(1, tt/Math.max(0.01,total))*Math.PI*1.35);
  }
  const tR = G.idle + G.atk*w*0.55, tL = -G.idle*0.55 - G.atk*w*0.20;
  av._rollR = (av._rollR||0) + (tR-(av._rollR||0))*(1-Math.exp(-d/0.085));
  av._rollL = (av._rollL||0) + (tL-(av._rollL||0))*(1-Math.exp(-d/0.095));
  /* v14.1 实拍收敛：伞/弓/棍的世界朝向对父链极其敏感（v12 已修过伞「碗口朝天」、
     弓被带成直杆、棍斜浮）。持械侧前臂一旦沿轴自转，出招时 wgV10Grip 用的是
     「相对手腕角」、不抵消父链，伞面会被翻成朝相机的圆盘、扣在头顶。
     故这三类兵器的 elR 不做 roll，只保留副握侧 elL 对拧（elL 不挂兵器）。 */
  const shaft = (av.weaponType === 'umbrella' || av.weaponType === 'bow' || av.weaponType === 'staff');
  if (!shaft) B.elR.quaternion.multiply(_v14q.setFromAxisAngle(_v14v.set(0,1,0), av._rollR));
  B.elL.quaternion.multiply(_v14q.setFromAxisAngle(_v14v.set(0,1,0), av._rollL));
  B.wrR.rotation.y = shaft ? 0 : av._rollR*0.35;
  B.wrL.rotation.y = av._rollL*0.35;
}
function wgV10Drive(av, f, dt){
  const d = WG_V18_SMOOTH ? Math.max(0.001, Math.min(0.10, dt || 0.016))
                          : Math.max(0.001, Math.min(0.05, dt || 0.016));
  av._t += d;
  const B = av.B;
  /* v17：静止稳定层（?calm=0 时返回 1，不写任何状态） */
  const calmW = wgV17Calm(av, f, d);
  /* ① 干净目标：_ALPHA=1 时 wgApplyJ 会完全覆盖 12 主骨为 poseOf 的目标姿态，
       且 _aim 的世界旋转用的是「刚写入的目标」，不依赖上一帧残留（呼吸不污染目标）。 */
  _ALPHA = 1.0;
  let J = null;
  try { if (typeof poseOf === 'function') J = poseOf(f, WORLD.T || 0, 0.016); } catch(e){}
  /* v17.2：站定时把主姿向固定相位锚点混合；动作段 calmW=1 原样返回 */
  J = wgV17PoseBlend(av, f, J, calmW);
  /* v14：关节坐标增强用 J 的副本，f._J（2D 回退路径）保持原样 */
  const JM = wgV14JointFX(av, f, J, d, calmW);
  wgV16Step(av, f, JM, d);
  wgV18JointSmooth(av, JM, d);
  const ok = !!(JM && wgApplyJ(av, JM, f));
  if (ok){
    for (const k of WG_V10_MAIN){
      if (WG_V18_SMOOTH && k !== 'weapon') wgV18Target(av, k, B[k].quaternion, d);
      else av._qT[k].copy(B[k].quaternion);
    }
    av._hipTarget = (isFinite(JM.hip[1]) ? JM.hip[1] : 0.82) + av._hipOff;
  }
  /* ② 弹簧推进：攻击/受击短 tau 保爆发，待机/移动长 tau 保柔顺；
       武器骨与手同步平滑，避免弓/伞和手臂脱节。 */
  const attacking = !!(f && f.attack);
  const hurt = !!(f && (f.hurtW || f.hitStun));
  const tau = attacking ? 0.058 : (hurt ? 0.070 : 0.115);
  /* v18：tau 硬切让 k=1/tau²、c=2/tau 瞬间翻倍，弹簧角速度突变 = 「顿一下」 */
  const tauS = WG_V18_SMOOTH ? wgV18Lerp(av,'_tau',tau,d,WG_V18_TAU_T) : tau;
  /* v14 动力链：按骨骼在链上的位置分级 tau，近端先启动、远端后到；
     攻击时差动全开，待机收窄到 45%。?motion=0 时完全回到 v13.1 的单一 tau。 */
  const chainW0 = WG_V10_MOTION ? (attacking ? 1 : 0.45) : 0;
  const chainW = WG_V18_SMOOTH ? wgV18Lerp(av,'_chainW',chainW0,d,0.075) : chainW0;
  for (const k of WG_V10_MAIN){
    if (k === 'weapon') continue;              // v12：握持由 wgV10Grip 独立平滑
    const cf = WG_V14_CHAIN[k] || 1;
    const t = WG_V10_MOTION ? tauS*(1 + (cf-1)*chainW)
                            : ((k === 'pelvis') ? tauS*0.85 : tauS);
    wgV10Spring(av._q[k], av._qT[k], av._w[k], t, d);
    B[k].quaternion.copy(av._q[k]);
  }
  av._hipY += ((av._hipTarget == null ? 0.82 + av._hipOff : av._hipTarget) - av._hipY) * (1 - Math.exp(-d/0.065));
  B.pelvis.position.y = av._hipY;                 /* 蹲/跳重心连续，不再瞬跳 */
  /* ③ 次级动作：v14 把 8 根 AUX 骨改为帧率无关标量弹簧（有惯性、跟随躯干角速度，
       不再全体同频正弦机械摆动）；仍然只写 B、不写回 _q -> 杜绝 v9.1 的逐帧正反馈。
       ?motion=0 时 wgV14Aux 原值直返，等价于 v13.1 的直接赋值。 */
  const t = WG_V17_CALM ? (av._calmT || 0) : (WORLD.T || 0);
  /* v18：运动时 8 路呼吸 / 头部视线 / 腕角速度跟随让位主动作 */
  const g18 = WG_V18_SMOOTH ? wgV18Motion(av, f, d) : 1;
  const headLag = Math.max(-0.10, Math.min(0.10, -av._w.neck.x*0.045*calmW))*g18;
  const hH = wgV14Aux(av,'head', headLag + Math.sin(t*0.95)*0.010*calmW*g18, 0,
                      Math.max(-0.08, Math.min(0.08, -av._w.chest.z*0.040*calmW))*g18, d, 0.140);
  B.head.rotation.set(hH.x, hH.y, hH.z);
  const hA = wgV14Aux(av,'hair', Math.max(-0.14, Math.min(0.14, -av._w.neck.x*0.075*calmW))*g18, 0,
                      Math.sin(t*1.55)*0.014*calmW*g18, d, 0.200);
  B.hair.rotation.set(hA.x, hA.y, hA.z);
  /* 腕：follow-through，随前臂角速度滞后回弹（y 由翻腕层接管） */
  const wR = wgV14Aux(av,'wrR', Math.max(-0.30, Math.min(0.30, av._w.elR.x*0.055*calmW))*g18, 0,
                      Math.max(-0.18, Math.min(0.18, av._w.elR.z*0.040*calmW))*g18, d, 0.060);
  const wL = wgV14Aux(av,'wrL', Math.max(-0.30, Math.min(0.30, av._w.elL.x*0.055*calmW))*g18, 0,
                      Math.max(-0.18, Math.min(0.18, av._w.elL.z*0.040*calmW))*g18, d, 0.060);
  B.wrR.rotation.set(wR.x, wR.y, wR.z);
  B.wrL.rotation.set(wL.x, wL.y, wL.z);
  /* 袍摆：两条独立惯性，跟各自大腿 */
  const sR = wgV14Aux(av,'skR', Math.max(-0.22, Math.min(0.22, -av._w.hpR.x*0.065)) + Math.sin(t*1.15)*0.012*calmW*g18,
                      0, 0, d, 0.140);
  const sL = wgV14Aux(av,'skL', Math.max(-0.22, Math.min(0.22, -av._w.hpL.x*0.065)) + Math.sin(t*1.15+1.7)*0.012*calmW*g18,
                      0, 0, d, 0.140);
  B.skR.rotation.set(sR.x, sR.y, sR.z);
  B.skL.rotation.set(sL.x, sL.y, sL.z);
  /* 脚踝：步态背屈 + 腾空勾脚；v14 落地/摆腿相位分离（不再与摆腿完全同相） */
  const spd = Math.hypot(f.vel.x, f.vel.z), run = Math.min(1, spd/3.2);
  const rp = f.runPhase || 0, air = f.onGround ? 0 : 0.30;
  /* landR/landL 属 v14 新增项，必须受总闸门控，否则 ?motion=0 无法完全回退 v13.1 */
  const landR = WG_V10_MOTION ? Math.max(0,-Math.sin(rp))*0.055*run : 0;
  const landL = WG_V10_MOTION ? Math.max(0, Math.sin(rp))*0.055*run : 0;
  const aR = wgV14Aux(av,'ftR',  Math.sin(rp)*0.16*run + air + landR, 0, 0, d, 0.055);
  const aL = wgV14Aux(av,'ftL', -Math.sin(rp)*0.16*run + air + landL, 0, 0, d, 0.055);
  B.ftR.rotation.set(aR.x, aR.y, aR.z);
  B.ftL.rotation.set(aL.x, aL.y, aL.z);
  /* v14：翻腕在握持之前 —— 待机握持的完整父链逆变换会抵消 roll（兵器朝向不变），
     出招时改相对手腕角，roll 带出刃向翻转。 */
  wgV14Roll(av, f, d);
  /* v12 原顺序：握持在呼吸之前。?gripfix=0 必须逐字节保持这个顺序，
     否则回退不再是 v14.1；v15 把这两个调用挪到帧末（见 wgV10Drive 结尾）。 */
  const gripLate = WG_V10_GRIPFIX;
  if (!gripLate){ wgV10Grip(av, f, d); wgV10Offhand(av, f, d); }
  /* ④ 五指：持械/出拳握紧，待机微张；五指错开相位，拇指对掌 */
  const gripT = (av.weaponType !== 'none' || attacking) ? 0.95 : 0.18;
  const ga = 1 - Math.exp(-d/0.085), gb = 1 - Math.exp(-d/0.115);
  let tR = gripT, tL = gripT;
  if (WG_V16_LOOK){
    const spd2 = Math.hypot(f.vel.x, f.vel.z), run2 = Math.min(1, spd2/3.2);
    const rp2 = f.runPhase || 0;
    const twoHanded = (av.weaponType === 'bow' || (av._offW||0) > 0.5);
    /* 持械手仍握紧；空手侧放松微张，并随走路相位有轻微开合（不再是静态握拳） */
    tR = av.weaponType !== 'none' ? (attacking ? 0.85 : 0.66) : (attacking ? 0.70 : 0.22);
    tL = twoHanded ? (attacking ? 0.78 : 0.58)
                   : (attacking ? 0.56 : 0.24 + 0.08*Math.sin(rp2)*run2);
    if (WG_V19_FIT && av.weaponType !== 'none'){
      /* v19：持械侧必须环握；张掌 + 杆穿掌心是实拍里最刺眼的穿模。
         空手侧保持 v16 数值不变（避免「端盘子」回归）。 */
      tR = attacking ? 0.94 : 0.90;
      if (twoHanded) tL = attacking ? 0.82 : 0.74;
    }
  }
  av._gripR += (tR - av._gripR)*ga;
  av._gripL += (tL - av._gripL)*gb;
  for (const side of ['R','L']){
    const sgn = side === 'R' ? 1 : -1, g = side === 'R' ? av._gripR : av._gripL;
    /* r3：只对持械侧 R 环握。L 侧是「抬臂辅姿」并不在杆上，
       跟着握拳会变成空握的鸡爪（r2 实拍），保持 v16 原样更自然。 */
    const hold = WG_V19_FIT && av.weaponType !== 'none' && side === 'R';
    const gz = hold ? g*WG_V19_HAND_Z : g;
    for (let i=0;i<5;i++){
      const ph = 1 - i*0.055, a = B['f'+side+i+'a'], b = B['f'+side+i+'b'];
      /* v19 环握：v16 五指共用同一 rx/rz，只能整体偏向一侧，永远包不住
         z≈0 的杆（实拍就是「张掌被捅穿」）。按指骨 z 位置镜像绕 X，
         两侧四指分别卷向杆心，中节继续收；hold=false 时逐数值等价 v18.2。 */
      if (hold){
        const zi = (i === 0) ? 0.072*0.8 : (i-2.5)*0.030*0.8;
        const ss = zi >= 0 ? 1 : -1;
        a.rotation.set(gz*WG_V19_HOLD_RX*ph*ss, 0, -sgn*gz*WG_V19_HOLD_RZ*ph);
        b.rotation.set(gz*WG_V19_HOLD_RB*ss, 0, 0);
        continue;
      }
      if (i === 0){
        a.rotation.set(WG_V16_LOOK ? -g*0.22*ph : -g*0.52*ph, 0,
                       WG_V16_LOOK ? -sgn*g*0.34 : -sgn*g*0.62);
        b.rotation.set(WG_V16_LOOK ? -g*0.30*ph : -g*0.70, 0, 0);
      } else {
        a.rotation.set(WG_V16_LOOK ? -g*0.42*ph : -g*1.00*ph, 0,
                       WG_V16_LOOK ? -sgn*g*0.26*ph : sgn*g*0.045);
        b.rotation.set(WG_V16_LOOK ? -g*0.46*ph : -g*1.16*ph, 0,
                       WG_V16_LOOK ? -sgn*g*0.20*ph : 0);
      }
    }
  }
  /* ⑤ 呼吸单独叠加（不入弹簧状态）；v14 按侠客气质给不同频率 */
  const brK = WG_V10_MOTION ? (WG_V14_IDLE[av.cid] || WG_V14_IDLE.liu).br : 1;
  wgV10Breathe(av, t, av.slot === 'E', brK, WG_V18_SMOOTH ? calmW*g18 : calmW);
  /* v15 帧末重算握持：wgV10Breathe 会直接叠加到 chest/shR/elR，
     这些骨全在 weapon 父链上。若握持在呼吸之前算，帧末父链已变，
     qIdle 的「父链逆变换」抵消的是旧值，武器世界朝向每帧残留偏差
     （实测 v14.1 待机 0.011–0.019 rad/帧、回切首帧 0.299 rad）。
     移到帧末后 qIdle 抵消的是最终父链，待机朝向严格恒定。 */
  if (gripLate){ wgV10Grip(av, f, d); wgV10Offhand(av, f, d); }
  /* v16 帧末：贴地约束 + 空手侧手指轴姿态保持（两者都不写回 _q / f._J） */
  wgV16Ground(av, f, d);
  wgV16Hand(av, f, d);
  /* v17.3：帧末静稳闩锁（动作状态一出现立即解除） */
  wgV17Hold(av);
}

/* ==================================================================
   v11 几何精修：把新增面数用在「看得见的地方」
   ------------------------------------------------------------------
   v10 实拍评审结论：面数已 36-40k，瓶颈不是密度而是几何质量 ——
     ① 脸只有点/线，缺眉弓·颧骨·鼻唇体积，读成无表情娃娃；
     ② 头发只有竖向束，缺横向层次与发髻缠绕；
     ③ 衣袍是平滑回转面 + 细线，缺真实布料起伏，读成纸糊锥裙；
     ④ 手 / 靴 / 兵器缺近景细节。
   v11.1 实拍收敛：曲面褶片在 Toon 下读成条纹，已整体停用；
   衣袍改由周向细分加密消棱角，其余用「小体积同色系明暗」补。
   严格遵守 Toon 六铁律：
     不做贯穿墨线（条纹衫）、不做共面叠层（z-fighting）、
     不做大体积眼窝/眼白（黑横杠）、不做等距竖发丝（栅栏）、
     发罩不压眼、交襟不用亮身份色宽带（领带）。
   ================================================================== */

/* ① 面部：眉弓 / 卧蚕 / 颧骨 / 眼尾 / 耳垂耳轮 / 鼻头 / 人中 / 唇珠 / 下颌线
   一律用肤色系明暗小体积，绝不引入纯黑大眼窝或浅色面片。 */
function wgV11Face(S){
  const p = [], SK = S.skin;
  const dark = WG_V10_SHADE(SK, 0.80), lite = WG_V10_SHADE(SK, 1.04);
  for (const s of [1,-1]){
    const z = s*0.063;
    p.push(wgV10Tube([[0.138,0.076,z-0.030],[0.150,0.084,z],[0.138,0.075,z+0.030]], 0.0055, dark, 12, 5));
    p.push(wgV10Tube([[0.144,0.002,z-0.020],[0.150,0.005,z],[0.144,0.002,z+0.020]], 0.0024, lite, 10, 4));
    p.push(wgV10Ball(0.026, dark, 0.40,0.50,0.86, 12,9)
      .translateX(0.120).translateY(-0.030).translateZ(s*0.098));
    p.push(wgV10Tube([[0.144,0.024,z+s*0.026],[0.138,0.027,z+s*0.040],
                      [0.128,0.031,z+s*0.050]], 0.0020, dark, 8, 4));
    p.push(wgV10Ball(0.014, SK, 0.70,0.80,0.50, 10,8)
      .translateX(-0.014).translateY(-0.044).translateZ(s*0.148));
    p.push(wgV10Tube([[-0.016,0.024,s*0.148],[0.008,0.042,s*0.150],
                      [-0.008,0.048,s*0.138]], 0.0030, dark, 10, 4));
  }
  p.push(wgV10Ball(0.013, lite, 0.72,0.58,1.00, 10,8).translateX(0.170).translateY(-0.046));
  p.push(wgV10Tube([[0.160,-0.056,0],[0.162,-0.068,0]], 0.0024, dark, 6, 4));
  p.push(wgV10Ball(0.009, WG_V10_SHADE(0x8d6a5d,1.10), 0.60,0.70,1.00, 8,6)
    .translateX(0.158).translateY(-0.076));
  for (const s of [1,-1])
    p.push(wgV10Tube([[0.118,-0.094,s*0.048],[0.140,-0.110,s*0.028],
                      [0.138,-0.118,0]], 0.0028, dark, 10, 4));
  return p;
}

/* ② 头发：横向分层发束 + 发缝 + 斜向错落束 + 发髻螺旋缠发
   横向 / 斜向为主，避免再出现背后「等距竖向栅栏」。 */
function wgV11Hair(S){
  const p = [], H = S.hair, st = S.hairStyle;
  const hi = WG_V10_SHADE(H, 1.20);
  const longHair = (st === 'long' || st === 'double');
  const backLen = longHair ? 0.34 : (st === 'short' ? 0.08 : 0.20);
  /* v11.1：3 道等距横向弧在后脑读成「横向栅栏/梯田」，已删除。
     只留一笔发缝 + 斜向错落束 + 发髻螺旋，靠不规则而不是等距出层次。 */
  p.push(wgV10Tube([[0.030,0.176,0],[0.000,0.180,0],[-0.046,0.170,0]], 0.0026, hi, 10, 4));
  for (let i=0;i<4;i++){
    const a = Math.PI*0.70 + i*0.20, z = Math.sin(a)*0.160, x = Math.cos(a)*0.160;
    p.push(wgV10Tube([[x*0.62,0.118,z*0.62],[x*0.94,0.038,z*0.94],
                      [x*1.00-0.012,-0.062,z*1.00],[x*0.86-0.032,-backLen*0.86,z*0.90]],
                     0.0036, hi, 16, 5));
  }
  if (st === 'topknot' || st === 'bun' || st === 'double'){
    const cnt = st === 'double' ? 2 : 1;
    for (let i=0;i<cnt;i++){
      const z = st === 'double' ? (i ? 0.088 : -0.088) : 0;
      for (let k=0;k<3;k++){
        const y0 = 0.166 + k*0.018;
        p.push(wgV10Tube([[0.052,y0,z-0.030],[0.000,y0+0.014,z-0.060],
                          [-0.052,y0+0.004,z],[0.000,y0-0.008,z+0.060],
                          [0.052,y0,z+0.030]], 0.0036, hi, 20, 5));
      }
    }
  }
  return p;
}

/* ③ 衣袍褶皱 —— v11.1 实拍结论：曲面褶片整体回退。
   提亮 10% 的独立曲面条带贴在袍面上，在 Toon 材质下不读成「褶」，
   而是读成「亮竖条 / 横向层叠纸片」（浅色白珪与深色墨客都中招）。
   根因是 Toon 对法线 + 色差极敏感：任何成组规则条带都会变成条纹。
   这不是调半径/亮度能修的表现路线问题，故整体停用，保留函数壳
   供日后换 PBR / 法线贴图路线时复用。衣纹沿用 v10 已验证的
   「贴面短弧笔触」，布料质感改由周向细分加密（消除多边形棱角）承担。 */
function wgV11ChestFolds(S){ return []; }
function wgV11WaistFolds(S){ return []; }
function wgV11SleeveFolds(S, upper){ return []; }
function wgV11SkirtFolds(S, side){ return []; }

/* ④ 靴：横向缝线 + 鞋头包边（横向弧，不画纵线） */
function wgV11Boot(S){
  const p = [], dark = WG_V10_SHADE(0x1b1a17, 1.25);
  for (let i=0;i<3;i++){
    const y = 0.020 + i*0.026;
    p.push(wgV10Tube([[0.010,y,-0.052],[0.056,y,-0.030],[0.060,y,0],
                      [0.056,y,0.030],[0.010,y,0.052]], 0.0028, dark, 16, 4));
  }
  p.push(wgV10Tube([[0.096,-0.030,-0.040],[0.104,-0.038,0],
                    [0.096,-0.030,0.040]], 0.0030, dark, 12, 4));
  return p;
}

/* ⑤ 兵器近景细节：剑刃脊 / 镡 / 剑穗、棍节纹、镖尾羽、伞骨加密与伞顶 */
function wgV11Weapon(wt, S){
  const p = [], T = S.trim, metal = WG_V10_SHADE(0x9aa0a4, 1.10);
  if (wt === 'katana'){
    p.push(wgV10Tube([[0,0.12,0.022],[0,0.50,0.022],[0,0.90,0.014]], 0.0024, metal, 20, 4));
    p.push(wgV10Ball(0.052, 0x4a443a, 1.0,0.18,1.7, 18,10).translateY(0.086));
    for (let i=0;i<5;i++)
      p.push(wgV10Tube([[0.012,-0.18,0.008*i-0.016],[0.026,-0.25,0.012*i-0.024],
                        [0.018,-0.33,0.014*i-0.028]], 0.0040, T, 10, 4));
  } else if (wt === 'staff'){
    for (let i=0;i<10;i++){
      const y = -0.52 + i*0.18;
      p.push(wgV10Tube([[0.028,y,-0.020],[0.030,y+0.010,0],
                        [0.028,y,0.020]], 0.0022, 0x32281a, 10, 4));
    }
  } else if (wt === 'dart'){
    for (let i=0;i<3;i++){
      const a = i*Math.PI*2/3;
      p.push(wgV10Tube([[Math.cos(a)*0.030,0.010,Math.sin(a)*0.030],
                        [Math.cos(a)*0.052,-0.040,Math.sin(a)*0.052],
                        [Math.cos(a)*0.044,-0.090,Math.sin(a)*0.044]], 0.0034, 0x6a6e74, 10, 4));
    }
  } else if (wt === 'umbrella'){
    /* v12：附加伞骨与伞顶必须跟主伞面一起抬高，否则腰间会多出一把「小伞」 */
    for (let i=0;i<8;i++){
      const a = (i+0.5)*Math.PI*2/8, c = Math.cos(a), s = Math.sin(a);
      p.push(wgV10Tube([[0,1.408,0],[c*0.220,1.324,s*0.220],
                        [c*0.432,1.132,s*0.432]], 0.0030, 0x2b2620, 14, 4));
    }
    p.push(wgV10Ball(0.022, T, 1,0.8,1, 12,8).translateY(1.412));
  }
  return p;
}


/* ==================================================================
   v13.1 衣冠纹饰：把「看得见的小结构」补到近景
   ------------------------------------------------------------------
   v12.2 实拍评审：比例/持械已达标，但头只有一整块发罩、衣袍只有一圈
   腰带、兵器远景读成细杆，且浅袍与米黄背景明度贴在一起把细节洗掉。
   本层只叠加小体积装饰 + 三条轮廓墨线 + 主体明度分层，
   不改骨骼 / 60 招 / PACE / 判定 / 演出。
   ★ 六铁律：不做贯穿纵线、不做等距成组条带、不做共面叠层、
     不做浅色大面片 / 整圈浅袖套、不做亮身份色宽带、不做长飘带。
   ★ v13 首版实拍回归：饰件 0.01-0.015 单位在既定机位下仅 2-4px，
     且挂在 +X 正面侧被躯干挡住 → 放大到 0.015-0.078 并移到 -X 背后可见侧。
   ★ 饰件色按袍色明度反相：浅袍用深墨 + 青灰，深袍用玉白 + 旧铜。
     ?orn=0 整体回退 v12.2（含原配色与轮廓线颜色）。
   ================================================================== */

/* 主体明度分层：浅袍提亮、深袍压暗，色相与身份色不变。
   只在 wgV10Build 调用一次，避免材质缓存与 Merge 重复 tone 造成累积偏色。 */
function wgV13ToneSpec(S){
  const tone = (hex, k) => { const c = new THREE.Color(hex); c.multiplyScalar(k); return c.getHex(); };
  const c = new THREE.Color(S.robe);
  const l = 0.2126*c.r + 0.7152*c.g + 0.0722*c.b;
  const kr = l > 0.55 ? 1.14 : (l < 0.25 ? 0.80 : (l > 0.40 ? 1.05 : 0.92));
  const o = {}; for (const k in S) o[k] = S[k];
  o.robe  = tone(S.robe,  kr);
  o.robe2 = tone(S.robe2, kr*0.98);
  o.hair  = tone(S.hair,  0.88);          // 头发压暗，发际与脸分得更清
  /* trim（腰带/滚边身份色）、skin、体型字段保持不变 */
  return o;
}
function wgV13Pal(S){
  const c = new THREE.Color(S.robe);
  const lum = 0.2126*c.r + 0.7152*c.g + 0.0722*c.b;
  const light = lum > 0.42;                 // 六侠中仅白珪为浅袍
  return {
    line : light ? 0x403a30 : 0x14120f,   // 轮廓墨线
    acc  : light ? 0x4e5f58 : 0xd8d0bb,   // 主饰件（深袍上用玉白）
    jade : light ? 0x8fa89a : 0xc6d6c6,   // 玉色亮点
    metal: light ? 0x7d6c50 : 0xbda882,   // 旧铜
    cord : light ? 0x64533f : 0xb6a37e    // 绳结
  };
}

/* ① 面部：只加一对极小的耳后发扣，不动五官（五官已 v11 精修） */
function wgV13OrnFace(S){
  const p = [], P = wgV13Pal(S);
  for (const s of [1,-1])
    p.push(wgV10Ball(0.011, P.metal, 0.9,1,1, 9,7)
      .translateX(-0.020).translateY(-0.052).translateZ(s*0.146));
  return p;
}

/* ② 发饰：一根横簪 + 两端玉珠 + 束发结（短弧，不是飘带）+ 双鬟步摇。
   v13.1：簪杆/端珠加长加粗，露出冠与发髻外缘，背影也能看见。 */
function wgV13OrnHair(S){
  const p = [], P = wgV13Pal(S), st = S.hairStyle;
  const hy = (st === 'crown') ? 0.168 : 0.196;
  p.push(wgV10Tube([[0, hy-0.010,-0.148],[0, hy+0.006,0],[0, hy-0.010,0.148]],
                   0.0080, P.metal, 16, 6));
  for (const s of [1,-1]){
    p.push(wgV10Ball(0.020, P.jade, 1,1,1, 12,9)
      .translateY(hy-0.010).translateZ(s*0.152));
    p.push(wgV10Ball(0.014, P.acc, 0.8,1,1, 10,8)
      .translateX(0.098).translateY(0.052).translateZ(s*0.140));
  }
  /* 束发结：两笔不规则短弧，贴发髻根部 */
  p.push(wgV10Tube([[-0.048,0.158,0.028],[0,0.170,0.046],[0.050,0.156,0.026]],
                   0.0058, P.cord, 12, 5));
  p.push(wgV10Tube([[-0.040,0.150,-0.030],[0.006,0.162,-0.048],[0.044,0.148,-0.026]],
                   0.0048, P.cord, 12, 5));
  if (st === 'double'){                     // 苏烟步摇：两枚不等侧短垂珠
    for (const s of [1,-1]){
      p.push(wgV10Tube([[0.010,0.186,s*0.150],[0.014,0.152,s*0.166],
                        [0.010,0.126,s*0.164]], 0.0040, P.metal, 10, 4));
      p.push(wgV10Ball(0.016, P.jade, 1,1,1, 10,8)
        .translateX(0.010).translateY(0.118).translateZ(s*0.164));
    }
  }
  return p;
}

/* ③ 胸/领：领口上缘一笔 U 形深墨滚边 + 领扣 + 衣襟小扣；
      沈弦额外斜挎箭囊（背后 -X，三根不等角短箭羽，不做等距栅栏）。
   v13.1：箭囊倾角加大、箭羽缩短，读成「斜挎箭袋」而非背上插的笔筒。 */
function wgV13OrnChest(S, cid){
  const p = [], P = wgV13Pal(S);
  p.push(wgV10Tube([[0.146,0.386,-0.072],[0.170,0.396,0],[0.146,0.386,0.072]],
                   0.0060, P.line, 16, 5));
  p.push(wgV10Ball(0.019, P.jade, 0.9,1,1, 12,9)
    .translateX(0.174).translateY(0.372));
  p.push(wgV10Ball(0.016, P.metal, 0.8,1,1, 10,8)
    .translateX(0.226).translateY(0.090).translateZ(0.010));
  /* 两笔极短墨点，位置不等距，不成组 */
  p.push(wgV10Tube([[0.222,0.020,0.060],[0.228,-0.010,0.082]], 0.0034, P.line, 8, 4));
  p.push(wgV10Tube([[0.220,0.250,-0.074],[0.226,0.228,-0.096]], 0.0034, P.line, 8, 4));
  if (cid === 'gong'){
    const q = new THREE.Mesh(new THREE.CylinderGeometry(0.052,0.044,0.30,12,4),
                             wgV10Mat(0x4a3a28, true));
    q.position.set(-0.196,0.174,-0.108); q.rotation.z = -0.42;
    q.frustumCulled = false; p.push(q);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.052,0.007,6,16), wgV10Mat(P.metal, true));
    rim.position.set(-0.258,0.312,-0.108); rim.rotation.x = Math.PI/2; rim.rotation.z = -0.42;
    rim.frustumCulled = false; p.push(rim);
    /* 一条斜挎带：单笔短弧，从肩后到囊口，不做贯穿纵线 */
    p.push(wgV10Tube([[-0.186,0.330,0.086],[-0.226,0.262,0.040],[-0.250,0.304,-0.060]],
                     0.0050, P.cord, 14, 5));
    const aa = [0.00, 0.031, -0.022], ln = [0.12, 0.16, 0.10];
    for (let i=0;i<3;i++){
      const x = -0.258 + (i-1)*0.018, z = -0.108 + aa[i], L = ln[i], y0 = 0.312;
      p.push(wgV10Tube([[x,y0,z],[x-0.012,y0+L*0.55,z+0.008],
                        [x-0.020,y0+L,z+0.014]], 0.0044, 0x8a7250, 10, 4));
      p.push(wgV10Tube([[x-0.020,y0+L,z+0.014],[x-0.032,y0+L*0.84,z+0.028],
                        [x-0.022,y0+L*0.72,z+0.012]], 0.0032, 0xa03a2c, 8, 4));
    }
  }
  return p;
}

/* ④ 腰饰：旧铜带扣 + 玉环垂珠 + 不对称香囊（短绳，不做长飘带）。
   v13.1：两枚挂件移到 -X 背后侧（既定机位可见），并放大到近景可辨。 */
function wgV13OrnWaist(S){
  const p = [], P = wgV13Pal(S), z0 = 0.224;
  const buckle = new THREE.Mesh(new THREE.TorusGeometry(0.032,0.008,6,4), wgV10Mat(P.metal, true));
  buckle.rotation.y = Math.PI/2; buckle.position.set(-0.232,0.012,0.028);
  buckle.frustumCulled = false; p.push(buckle);
  /* 玉佩：-X 侧 +Z 腰后，短绳 + 玉环 + 垂珠 */
  p.push(wgV10Tube([[-0.150,0.046,z0],[-0.166,0.010,z0+0.006],[-0.160,-0.026,z0+0.004]],
                   0.0042, P.cord, 10, 4));
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.040,0.008,6,18), wgV10Mat(P.jade, true));
  ring.position.set(-0.160,-0.058,z0+0.004); ring.rotation.y = Math.PI/2;
  ring.frustumCulled = false; p.push(ring);
  p.push(wgV10Ball(0.016, P.jade, 1,1,1, 10,8)
    .translateX(-0.160).translateY(-0.104).translateZ(z0+0.004));
  /* 另一侧香囊：位置不对称，避免读成一对平衡挂件 */
  p.push(wgV10Tube([[-0.128,0.046,-z0],[-0.142,0.012,-z0-0.004],[-0.136,-0.018,-z0]],
                   0.0040, P.cord, 10, 4));
  p.push(wgV10Ball(0.034, P.acc, 0.72,1.00,0.86, 12,10)
    .translateX(-0.136).translateY(-0.048).translateZ(-z0));
  p.push(wgV10Tube([[-0.148,-0.020,-z0],[-0.124,-0.022,-z0],[-0.136,-0.028,-z0]],
                   0.0046, P.metal, 8, 4));
  return p;
}

/* ⑤ 袖口：只加一枚金属小扣，避开已有 cuff Torus，绝不做整圈浅色袖套 */
function wgV13OrnArm(S, side, upper){
  const p = [], P = wgV13Pal(S);
  if (!upper){
    const s = side === 'R' ? 1 : -1, L = 0.28;
    p.push(wgV10Ball(0.014, P.metal, 0.9,1,1, 10,8)
      .translateX(0.104).translateY(-L*0.52).translateZ(s*0.030));
  }
  return p;
}

/* ⑥ 袍摆：两枚不等角云纹短弧 + 小珠，不做整圈串珠 */
function wgV13OrnSkirt(S, side){
  const p = [], P = wgV13Pal(S), K = S.skirt;
  const a0 = side === 'R' ? Math.PI*0.12 : Math.PI*1.12;
  const a1 = side === 'R' ? Math.PI*0.88 : Math.PI*1.88;
  const angs = side === 'R' ? [a0+0.27, a1-0.41] : [a0+0.38, a1-0.26];
  for (let i=0;i<2;i++){
    const a = angs[i], c = Math.cos(a), s = Math.sin(a), y = -0.36*K - i*0.035;
    p.push(wgV10Tube([[c*0.276,y,s*0.276],[c*0.290,y-0.026,s*0.290],
                      [c*0.282,y-0.050,s*0.282]], 0.0038, P.acc, 10, 4));
    p.push(wgV10Ball(0.014, P.metal, 1,1,1, 9,7)
      .translateX(c*0.296).translateY(y-0.012).translateZ(s*0.296));
  }
  return p;
}

/* ⑦ 靴：只加一枚鞋面扣，不叠加第四条横缝线（会读成横条） */
function wgV13OrnBoot(S){
  const p = [], P = wgV13Pal(S);
  p.push(wgV10Ball(0.016, P.metal, 0.8,1,1, 10,8)
    .translateX(0.064).translateY(0.048));
  return p;
}

/* ⑧ 兵器：剑格加厚 + 剑穗末端珠；棍端双箍；镖心珠；伞缘四枚不等角垂珠 */
function wgV13OrnWeapon(wt, S){
  const p = [], P = wgV13Pal(S);
  if (wt === 'katana'){
    p.push(wgV10Ball(0.078, P.metal, 1.0,0.20,1.65, 18,10).translateY(0.078));
    p.push(wgV10Ball(0.016, P.jade, 1,1,1, 10,8)
      .translateX(0.018).translateY(-0.340).translateZ(-0.028));
  } else if (wt === 'staff'){
    for (const y of [-0.56, 1.12]){
      const h = new THREE.Mesh(new THREE.TorusGeometry(0.032,0.009,6,16), wgV10Mat(P.metal, true));
      h.rotation.x = Math.PI/2; h.position.y = y; h.frustumCulled = false; p.push(h);
    }
  } else if (wt === 'dart'){
    p.push(wgV10Ball(0.016, P.metal, 1,1,1, 10,8).translateY(0.020));
  } else if (wt === 'umbrella'){
    const angs = [0.18, 1.34, 2.95, 4.72];   // 刻意不等角，避免整圈串珠
    for (let i=0;i<angs.length;i++){
      const a = angs[i], c = Math.cos(a), s = Math.sin(a);
      p.push(wgV10Tube([[c*0.466,1.118,s*0.466],[c*0.470,1.082,s*0.470]],
                       0.0032, P.cord, 6, 4));
      p.push(wgV10Ball(0.015, P.metal, 1,1,1, 9,7)
        .translateX(c*0.470).translateY(1.070).translateZ(s*0.470));
    }
  }
  return p;
}

/* ---------------- 验证出口（只读，无副作用） ---------------- */
if (typeof window !== 'undefined'){
  window.__wgModelStats = function(){
    const out = {};
    if (typeof WG_AV === 'undefined' || !WG_AV) return out;
    for (const k of ['P','E']){
      const av = WG_AV[k]; if (!av || !av.root) continue;
      let tri=0, mesh=0;
      av.root.traverse(o => {
        if (!o.isMesh) return; mesh++;
        const g = o.geometry;
        tri += g.index ? g.index.count/3 : (g.getAttribute('position') ? g.getAttribute('position').count/3 : 0);
      });
      out[k] = { cid:av.cid, ver:av.ver, tris:Math.round(tri), meshes:mesh,
                 detail:av.detail || 1, bones:av.B ? Object.keys(av.B).length : 0,
                 rigid:!av.skeleton, skinned:!!av.skeleton,
                 prop:av.prop || 'v9', grip:av._gripInit ? 1 : 0,
                 offhand:+((av._offW || 0)).toFixed(2),      // v9 无此字段，勿裸调 toFixed
                 weaponParent:av.weaponParent || 'elR',
                 headScale:av.B && av.B.head ? +av.B.head.scale.x.toFixed(2) : 1 };
    }
    return out;
  };
  window.__wgV10Probe = function(){
    if (typeof WG_AV === 'undefined' || !WG_AV || !WG_AV.P || !WG_AV.P.B) return null;
    const av = WG_AV.P, B = av.B;
    /* v12：本探针只服务 v10 分件骨架；?rig=0 / ?spr=0 等回退路径缺 head/wrR，
       直接返回 null，避免调试函数自己抛异常污染 console error 统计。 */
    if (av.ver !== 'v10' || !B.head || !B.wrR || !B.weapon) return null;
    const w = n => { const v = new THREE.Vector3(); B[n].getWorldPosition(v);
                     return [ +v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3) ]; };
    const q = n => B[n].quaternion.toArray().map(x => +x.toFixed(3));
    const wq = new THREE.Vector3(); B.weapon.getWorldPosition(wq);
    const hr = new THREE.Vector3(); B.wrR.getWorldPosition(hr);
    return { ver:av.ver, prop:av.prop, headScale:+B.head.scale.x.toFixed(2),
             weaponParent:av.weaponParent,
             gripGap:+wq.distanceTo(hr).toFixed(3),
             offhand:+((av._offW || 0)).toFixed(2), hipY:+B.pelvis.position.y.toFixed(3),
             hpR:w('hpR'), hpL:w('hpL'), knR:w('knR'), knL:w('knL'),
             wrR:w('wrR'), wrL:w('wrL'), ftR:w('ftR'), ftL:w('ftL'),
             qHpR:q('hpR'), qHpL:q('hpL'), qShR:q('shR'), qShL:q('shL'),
             grip:+(av._gripR||0).toFixed(2),
             hipGap:+(Math.abs(w('hpR')[2]-w('hpL')[2])).toFixed(3),
             handGap:+(Math.abs(w('wrR')[2]-w('wrL')[2])).toFixed(3) };
  };
}
