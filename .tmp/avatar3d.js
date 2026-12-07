/* ==========================================================
   3D 角色替身（P3 · Blender 建模骨骼）
   —— 角色几何由 Blender 脚本 D:/3D/model/build_wuxia.py 生成，
      导出为 wuxia_rig.json（12 骨骼层级 + 每部件几何，骨骼局部坐标），
      由构建脚本内联进单文件；运行时用 THREE 重建骨骼树与网格，无需 GLTFLoader。
      离线可玩：网络受限，故不走 GLTFLoader / 外链。
   —— 坐标约定：正面 +X，上 +Y，右 +Z；肩/髋沿 Z 左右分开。
      肩肘腿等肢体在静息态沿 -Y 垂下，姿态由 wgApplyPose 施加骨骼欧拉角。
   —— 若 WG_RIG 缺失（未经构建/加载失败），回退到程序化简笔（同骨骼命名）。
   ========================================================== */
/* v20：角色外观回到 v4 之前 —— P3 Blender 原始部件（短打 / 裸腿 / 白袜黑鞋）。
   ?legacy=0 精确回退 v19.3（v10 分件精模 + 贴身实体体态 wgBuildBodyV2）。
   只切「角色建模与驱动」这一层；特效 / 场景 / 天气 / 演出 / 打击节奏 / 渲染降档全部不动。 */
let WG_V20_LEGACY = true;
/* v38 全身气光开关：单独 ?aura=0 可关；?v38=0 时主逻辑 WG_V38.on=false 一并关闭 */
let WG_V38_AURA = (()=>{ try { return !/[?&]aura=0/.test(location.search); } catch(_){ return true; } })();
/* v46 角色墨线描边：fresnel 边缘暗化，注入 MeshToonMaterial 编译链，
   零额外 draw call、不改模型/骨骼/动作。?ink=0 回退。 */
let WG_V46_INK = (()=>{ try { return !/[?&]ink=0/.test(location.search); } catch(_){ return true; } })();
/* v49：墨边强度 uniform（与所有角色材质共享），面板/脚本可即时开关，无需重编译材质。 */
const WG_V49_RIM_U = { value: 1 };
try { if (new URLSearchParams(location.search).get('legacy') === '0') WG_V20_LEGACY = false; } catch(e){}
/* legacy 必须同时关掉 2D 立绘替身，否则立绘会盖在 P3 实体上（?spr=0 原本是这么做的）。 */
try { if (WG_V20_LEGACY && typeof SET !== 'undefined') SET.spriteHero = false; } catch(e){}
let WG_AV = null;          // { P:{root,B,cid,weaponType,accent}, E:{...} }
let WG_AV_ERR = null;
let WG_TOON = null;
let WG_RIG = /*__WG_RIG__*/ null;   // 构建注入：Blender 骨骼几何
let WG_GLB_B64 = /*__WG_GLB__*/ ''; // 构建注入：heroes.glb（蒙皮模型+108段动画）base64

/* ================= v8 图生 3D 模型角色 =================
   六个 AI 生成 GLB 经减面 / 贴图压缩 / 坐标烘焙后以 base64 内联（build 注入）。
   模型是静态单网格、无骨骼，动作由主逻辑的 spriteStateOf()+heroPose()
   以「脚底为轴」整体变换派生，与 v7 立绘同一套战斗状态；
   60 招判定 / PACE / 伤害 / 击飞 / 特效 / 天气 / 演出一律不改。 */
const MODEL3D_B64 = /*__MODEL3D__*/ {};
const WG_M3D_CACHE = {};          // cid -> Promise<scene 模板>
const WG_M3D_FAIL = {};           // cid -> 错误；解析失败自动回退 2D 立绘
function wgM3dDecode(b64){
  const s = atob(b64), a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a.buffer;
}

/* ============ v9：GLB 自动蒙皮 —— 静态网格真正按 60 招骨骼动作驱动 ============
   图生 3D 输出的是「无骨骼单网格」，v8 只能整体倾斜缩放（用户：不会动）。
   这里按空间距离生成 skinIndex/skinWeight，绑到既有 12 骨（WG_RIG 同一套布局），
   直接复用 poseOf() + wgApplyJ() 的 60 招关节点：出招抬臂、收势、受击、奔跑、倒地
   都是真肢体动作。GLB 顶点在解析时已绕 Y 转 +90° 烘焙到 rig 空间（正面 +X）。 */
const WG_M3D_BONE_NAMES = ['pelvis','chest','neck','shR','shL','elR','elL','hpR','hpL','knR','knL'];
const WG_M3D_SEG = [
  ['pelvis', [0,0.72,0],     [0,1.16,0]],
  ['chest',  [0,1.16,0],     [0,1.60,0]],
  ['neck',   [0,1.60,0],     [0,1.96,0]],
  ['shR',    [0,1.58,0.20],  [0,1.26,0.20]],
  ['elR',    [0,1.26,0.20],  [0,0.94,0.20]],
  ['shL',    [0,1.58,-0.20], [0,1.26,-0.20]],
  ['elL',    [0,1.26,-0.20], [0,0.94,-0.20]],
  ['hpR',    [0,0.92,0.12],  [0,0.46,0.12]],
  ['knR',    [0,0.46,0.12],  [0,0.02,0.12]],
  ['hpL',    [0,0.92,-0.12], [0,0.46,-0.12]],
  ['knL',    [0,0.46,-0.12], [0,0.02,-0.12]]
];
function wgM3dRigOn(){
  try { return new URLSearchParams(location.search).get('rig') !== '0'; } catch(e){ return true; }
}
function wgM3dSegDist(px,py,pz, ax,ay,az, bx,by,bz){
  const vx=bx-ax, vy=by-ay, vz=bz-az, wx=px-ax, wy=py-ay, wz=pz-az;
  const L = vx*vx+vy*vy+vz*vz;
  let t = L > 1e-9 ? (wx*vx+wy*vy+wz*vz)/L : 0;
  t = t < 0 ? 0 : (t > 1 ? 1 : t);
  const dx=wx-vx*t, dy=wy-vy*t, dz=wz-vz*t;
  return Math.sqrt(dx*dx+dy*dy+dz*dz);
}
/* 每顶点取最近的 4 根骨（距离平方反比 + 区域门控），软权重天然连续，不会撕裂。
   门控是关键：宽袍摆不该被手臂骨抢走、头不该被腿骨抢走。 */
function wgM3dSkin(geo){
  const pos = geo.getAttribute('position');
  if (!pos) return;
  const n = pos.count, K = WG_M3D_SEG.length;
  const si = new Uint16Array(n*4), sw = new Float32Array(n*4);
  const val = new Float32Array(K), bi = [0,0,0,0], bv = [0,0,0,0];
  for (let i=0; i<n; i++){
    const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i), az=Math.abs(z);
    for (let k=0; k<K; k++){
      const g = WG_M3D_SEG[k], a = g[1], b = g[2], nm = g[0];
      let d = wgM3dSegDist(x,y,z, a[0],a[1],a[2], b[0],b[1],b[2]);
      if (nm==='shR'||nm==='shL'||nm==='elR'||nm==='elL'){
        if (y < 1.02) d *= 3.0;
        if (az < 0.11) d *= 2.0;
      } else if (nm==='hpR'||nm==='hpL'||nm==='knR'||nm==='knL'){
        if (y > 1.12) d *= 3.0;
      } else if (nm==='neck'){
        if (y < 1.50) d *= 2.4;
      } else if (nm==='chest'){
        if (y < 0.85) d *= 1.8;
      }
      const q = d + 0.075;
      val[k] = 1/(q*q);
    }
    for (let k=0;k<4;k++){ bi[k] = 0; bv[k] = 0; }
    for (let k=0;k<K;k++){
      const v = val[k];
      for (let j=0;j<4;j++){
        if (v > bv[j]){
          for (let m=3;m>j;m--){ bv[m]=bv[m-1]; bi[m]=bi[m-1]; }
          bv[j]=v; bi[j]=k; break;
        }
      }
    }
    let sum = bv[0]+bv[1]+bv[2]+bv[3];
    if (sum < 1e-9){ sum = 1; bv[0] = 1; }
    for (let j=0;j<4;j++){ si[i*4+j] = bi[j]; sw[i*4+j] = bv[j]/sum; }
  }
  geo.setAttribute('skinIndex',  new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
}
/* 与 wgBuildBlenderAvatar 完全相同的 12 骨层级（相对偏移），
   这样 poseOf 的关节点方向、_aim 的 rest 朝向全都对得上。 */
function wgM3dBones(){
  const B = {}, top = new THREE.Group();
  const defs = [
    ['pelvis', null,      [0, 0.92, 0]],
    ['chest',  'pelvis',  [0, 0.30, 0]],
    ['neck',   'chest',   [0, 0.42, 0]],
    ['shR',    'chest',   [0, 0.36, 0.20]],
    ['shL',    'chest',   [0, 0.36,-0.20]],
    ['elR',    'shR',     [0,-0.32, 0]],
    ['elL',    'shL',     [0,-0.32, 0]],
    ['hpR',    'pelvis',  [0, 0.00, 0.12]],
    ['hpL',    'pelvis',  [0, 0.00,-0.12]],
    ['knR',    'hpR',     [0,-0.46, 0]],
    ['knL',    'hpL',     [0,-0.46, 0]],
    ['weapon', 'elR',     [0,-0.32, 0]]
  ];
  for (const d of defs){
    const b = new THREE.Bone(); b.name = d[0];
    b.position.set(d[2][0], d[2][1], d[2][2]);
    B[d[0]] = b;
    if (d[1]) B[d[1]].add(b); else top.add(b);
  }
  return { top: top, B: B, list: WG_M3D_BONE_NAMES.map(n => B[n]) };
}
/* 铁山：今日图生 3D 每日 5 次提交额度用满，先用同族 3D 网格做程序化变体，
   仍是真 3D 网格 + 同一套蒙皮与骨骼动作，不再是 2D 贴图。
   明日 gun.glb 到位后自动优先使用正式模型（此处条件自动失效）。 */
function wgM3dGunVariant(body, B){
  body.scale.set(1.14, 0.955, 1.14);   // 肩背宽厚、下盘扎实
  body.traverse(o => {
    if (o.isSkinnedMesh && o.material){
      o.material = o.material.clone();
      o.material.side = THREE.DoubleSide;
      if (o.material.color) o.material.color.multiply(new THREE.Color(0xa8b4a2));
      if (o.material.emissive) o.material.emissive.setHex(0x050b04);  // 极淡苍绿，与墨客拉开
    }
  });
  /* 宽袍腰部半径约 0.30，束带 / 长棍必须放到袍外才看得见（首版被整件袍子吞掉）。 */
  const belt = new THREE.Mesh(
    new THREE.CylinderGeometry(0.330, 0.330, 0.105, 20, 1, true),
    wgInkMat(0x5f9446, { side: THREE.DoubleSide }));
  belt.position.y = 0.075; belt.frustumCulled = false;
  B.pelvis.add(belt);
  const staff = new THREE.Mesh(
    new THREE.CylinderGeometry(0.030, 0.032, 1.90, 8),
    wgInkMat(0x4b3a26, { side: THREE.DoubleSide }));
  /* 挂骨盆而非手骨：骨盆在 m3d 驱动里锁成 QID + 固定高度，棍才稳定竖直拄在身侧；
     挂 weapon 骨会随出招抬臂把棍甩成一根斜浮杆（v9.1 实拍确诊）。 */
  staff.position.set(0.26, 0, 0.48);
  staff.frustumCulled = false;
  B.pelvis.add(staff);
  for (const yy of [-0.92, 0.92]){
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.038,0.038,0.034,8),
      wgInkMat(0x2a2620, { side: THREE.DoubleSide }));
    ring.position.set(0.26, yy, 0.48); B.pelvis.add(ring);
  }
}

/* v9.2：静态网格需要「可见但不失控」的动作幅度。
   坑（v9.1 实拍定位）：若把 wgApplyJ 的平滑结果再放大，下一帧又从放大值
   slerp 回目标 → 每帧正反馈累积，几十帧后手臂甩到 126°、整个人被拉长。
   正解：每帧 _ALPHA=1 从「干净目标」起算 → 放大目标 → 自己平滑 → 呼吸单独叠加。 */
const WG_M3D_GAIN = { pelvis:1.00, chest:1.05, neck:1.10,
                      shR:1.25, shL:1.25, elR:1.25, elL:1.25,
                      hpR:1.10, hpL:1.10, knR:1.10, knL:1.10 };
function wgM3dAmplify(B, out){
  for (const k of WG_M3D_BONE_NAMES){
    const q = B[k].quaternion, g = WG_M3D_GAIN[k];
    if (g !== 1){
      const w = Math.max(-1, Math.min(1, q.w));
      const s = Math.sqrt(Math.max(0, 1 - w*w));
      if (s > 1e-5){
        const ang = 2*Math.acos(w), na = Math.min(1.60, ang*g), ns = Math.sin(na/2)/s;
        q.set(q.x*ns, q.y*ns, q.z*ns, Math.cos(na/2));
      }
    }
    out[k].copy(q);
  }
}
const _wgM3dQ = new THREE.Quaternion(), _wgM3dV = new THREE.Vector3();
function wgM3dBreathe(B, t, seed){
  const ph = seed ? 1.7 : 0;
  const add = (b, x,y,z, a) => {
    _wgM3dQ.setFromAxisAngle(_wgM3dV.set(x,y,z), a);
    b.quaternion.multiply(_wgM3dQ);
  };
  add(B.chest, 0,0,1, Math.sin(t*1.35 + ph) * 0.020);
  add(B.neck,  0,0,1, Math.sin(t*1.10 + ph + 0.9) * 0.026);
  add(B.shR,   1,0,0, Math.sin(t*1.70 + ph) * 0.058);
  add(B.shL,   1,0,0, Math.sin(t*1.70 + ph + 2.1) * 0.058);
  add(B.elR,   1,0,0, Math.sin(t*2.05 + ph + 0.5) * 0.045);
  add(B.elL,   1,0,0, Math.sin(t*2.05 + ph + 2.6) * 0.045);
  add(B.hpR,   1,0,0, Math.sin(t*1.25 + ph) * 0.018);
  add(B.hpL,   1,0,0, Math.sin(t*1.25 + ph + 3.1) * 0.018);
}

function wgM3dHas(cid){
  if (WG_M3D_FAIL[cid]) return false;
  if (MODEL3D_B64[cid]) return true;
  return (cid === "gun" && !!MODEL3D_B64.liu);   // 铁山：程序化 3D 变体，不再是 2D 贴图
}
function wgM3dMode(){
  if (WG_V20_LEGACY) return false;
  if (typeof SET === 'undefined') return false;
  if (SET.av3d === false || SET.spriteHero === false || SET.hero3d === false) return false;
  return !!(WORLD.ready && WORLD.on);
}
function wgM3dEnsure(cid){
  if (WG_M3D_CACHE[cid]) return WG_M3D_CACHE[cid];
  const p = new Promise((resolve, reject) => {
    try {
      const b64 = MODEL3D_B64[cid] || MODEL3D_B64.liu;   // 缺模型（gun）→ 同族 3D 网格变体
      if (!b64) throw new Error('no model for ' + cid);
      if (typeof THREE === 'undefined' || !THREE.GLTFLoader) throw new Error('no GLTFLoader');
      new THREE.GLTFLoader().parse(wgM3dDecode(b64), '', (g) => {
        try {
          const sc = g.scene;
          sc.traverse(o => {
            if (o.isMesh){
              o.updateMatrix();
              if (o.geometry && wgM3dRigOn()){
                o.geometry.applyMatrix4(o.matrix);   // 节点变换烘焙进顶点
                o.geometry.rotateY(Math.PI/2);       // 模型正面 +Z → rig 正面 +X
                wgM3dSkin(o.geometry);               // 生成 12 骨蒙皮权重
              }
              o.position.set(0,0,0); o.rotation.set(0,0,0); o.scale.set(1,1,1);
              o.updateMatrix();
              o.frustumCulled = false; o.castShadow = false; o.receiveShadow = false;
              if (o.material){ o.material.side = THREE.DoubleSide; o.material.needsUpdate = true; }
            }
          });
          resolve(sc);
        } catch (e){ reject(e); }
      }, (e) => reject(e || new Error('glb parse failed')));
    } catch (e){ reject(e); }
  });
  WG_M3D_CACHE[cid] = p;
  return p;
}
function wgMakeM3dAvatar(key, scene, f, isPlayer){
  const root = new THREE.Group();
  const pivot = new THREE.Group();
  const body = scene.clone(true);   // 顶点已在 wgM3dEnsure 里烘焙转正，这里不再旋转
  pivot.add(body); root.add(pivot);
  const cid = f.char.id, rigged = wgM3dRigOn();
  let B = null, skeleton = null, weaponType = 'none';
  if (rigged){
    const rig = wgM3dBones();
    body.add(rig.top);
    body.updateMatrixWorld(true);
    skeleton = new THREE.Skeleton(rig.list);     // 自动按 rest 姿态算 boneInverses
    const swaps = [];
    body.traverse(o => { if (o.isMesh && !o.isSkinnedMesh) swaps.push(o); });
    for (const o of swaps){
      const sm = new THREE.SkinnedMesh(o.geometry, o.material);
      sm.name = o.name; sm.frustumCulled = false;
      sm.castShadow = false; sm.receiveShadow = false;
      sm.position.copy(o.position); sm.quaternion.copy(o.quaternion); sm.scale.copy(o.scale);
      const par = o.parent;
      if (par){ par.add(sm); par.remove(o); }
      sm.updateMatrixWorld(true);                // identity 链 → bindMatrix = I
      sm.bind(skeleton);
    }
    B = rig.B;
    if (cid === 'gun' && !MODEL3D_B64.gun){
      wgM3dGunVariant(body, B);
      weaponType = 'none';   // 棍挂骨盆，不走手部兵器骨的竖直补偿
    }
  }
  return { root: root, pivot: pivot, body: body, B: B, skeleton: skeleton,
           cid: cid, ver: 'm3d', weaponType: weaponType, blender: false,
           bowArrow: null, slot: key, yaw: null, shadow: null, _posed: false };
}
function wgM3dDrive(av, f, dt){
  /* v9：复用 poseOf() 的 60 招关节点 + wgApplyJ() 的 12 骨驱动。
     GLB 已自动蒙皮，出招抬臂 / 收势 / 受击 / 奔跑 / 倒地都是真肢体动作。 */
  const rigged = wgM3dRigOn() && !!av.B;
  if (rigged){
    const attacking = !!(f && f.attack);
    const alpha = !av._posed ? 1.0 : (attacking ? 0.50 : 0.32);
    av._posed = true;
    if (!av._qTarget){
      av._qTarget = {}; av._qPrev = {};
      for (const k of WG_M3D_BONE_NAMES){
        av._qTarget[k] = new THREE.Quaternion(); av._qPrev[k] = new THREE.Quaternion();
      }
    }
    _ALPHA = 1.0;                 // 干净目标，杜绝「放大→slerp」逐帧正反馈
    let J = null;
    try { if (typeof poseOf === 'function') J = poseOf(f, WORLD.T || 0, 0.016); } catch (e){}
    if (!J || !wgApplyJ(av, J, f)) wgNeutral(av);
    av.B.pelvis.quaternion.copy(QID);   // 整体朝向交给 root.yaw，骨盆不转
    wgM3dAmplify(av.B, av._qTarget);
    for (const k of WG_M3D_BONE_NAMES){
      const b = av.B[k];
      b.quaternion.copy(av._qPrev[k]).slerp(av._qTarget[k], alpha);
      av._qPrev[k].copy(b.quaternion);
    }
    wgM3dBreathe(av.B, WORLD.T || 0, av.slot === 'E');
    if (av.B.pelvis) av.B.pelvis.position.y = 0.92;  // 锁骨盆高度，脚始终落地
  }
  /* 整体重心变换只留很轻一层（击飞/受击的身体倾向），避免叠成「纸片乱晃」。 */
  let st = 'idle';
  try { if (typeof spriteStateOf === 'function') st = spriteStateOf(f); } catch (e){}
  let hp = { rot: 0, sx: 1, sy: 1, dx: 0, dy: 0, flip: false };
  try { if (typeof heroPose === 'function') hp = heroPose(f, st, WORLD.T || 0); } catch (e){}
  const k = rigged ? 0.22 : 1.0;
  av.pivot.rotation.z = -hp.rot * k;
  let sx = 1 + (hp.sx-1)*k, sy = 1 + (hp.sy-1)*k;
  /* v73：大动作包 —— 出招瞬间给 3D 角色一次「预压→伸展」脉冲，
     让烘焙动画在起手/命中两段更有张力；不改 clip 时长与判定，?big=0 关。 */
  try {
    if (window.__WG_V73_BIG && f && f.attack && f.attack.def){
      const a = f.attack, d0 = a.def;
      const su = Math.max(0.01, d0.startup || 0.2), ac = Math.max(0.01, d0.active || 0.2);
      let w = 0;
      if (a.phase === 'startup') w = 0.10 * (1 - Math.min(1, a.t/su));       // 预压收紧
      else if (a.phase === 'active') w = 0.16 * Math.max(0, 1 - a.t/(ac*2));  // 命中伸展
      sx *= 1 + w; sy *= 1 - w*0.45;
    }
    if (window.__WG_V73_BIG && f && !f.onGround){
      sx *= 1.05; sy *= 1.05;   // 腾空略放大，空中攻击更醒目
    }
  } catch(e){}
  av.pivot.scale.set(sx, sy, 1);
  av.pivot.position.set(hp.dx*0.6*k, -hp.dy*0.6*k, 0);
}
/* 主逻辑 render() 用它判断「这一位是否由 3D 接管，不画 2D」。 */
function wgHero3dShown(f){
  if (typeof SET === 'undefined' || !WORLD.ready || !WORLD.on) return false;
  if (SET.av3d === false) return false;                 // 火柴人
  if (SET.spriteHero === false) return true;            // ?spr=0 旧 3D 体块：不叠 2D
  /* v10：六侠全部分件精模，不再依赖「是否有图生 3D GLB」 */
  if (typeof wgV10Mode === 'function' && wgV10Mode()) return true;
  if (!wgM3dMode()) return false;                       // ?hero3d=0 → v7 立绘
  return wgM3dHas(f && f.char ? f.char.id : '');        // 无模型 → 回退立绘
}

const WG_ACCENT_DEFAULT = 0x6a6256;
const WG_ACC_VISIBLE = false;   // 2026-11-09 用户评审：不要斗篷 / 飘带 / 挂件
const WG_WEAPON_MAP = { '剑':'katana', '弓':'bow', '镖':'dart', '棍':'staff', '伞':'umbrella', '徒手':'none', 'none':'none' };

function wgToonGrad(){
  if (WG_TOON) return WG_TOON;
  const steps = new Uint8Array([64, 140, 205, 255]);   // 4 阶水墨分阶
  const t = new THREE.DataTexture(steps, steps.length, 1, THREE.RedFormat);
  t.minFilter = THREE.NearestFilter; t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true; WG_TOON = t; return t;
}
function wgInkMat(col, opts){
  const m = new THREE.MeshToonMaterial(Object.assign({ color: (col==null?0x1c1a16:col), gradientMap: wgToonGrad() }, opts||{}));
  if (WG_V46_INK){
    /* 角色墨线：视角掠射边缘（fresnel）向深墨混色，模拟毛笔勾边。
       只碰像素着色，不动顶点/骨架；对蒙皮 SkinnedMesh 同样生效。
       vNormal / vViewPosition 是 three r149 MeshToonMaterial 的内置 varying。 */
    m.onBeforeCompile = function(sh){
      const anchor = '#include <dithering_fragment>';
      if (sh.fragmentShader.indexOf(anchor) < 0) return;
      const rim = [
        '#ifdef WG_INK_RIM_GUARD', // 占位，永远不走；保持结构清晰
        '#endif',
        '{',
        '  vec3 wn = normalize( vNormal );',
        '  vec3 vv = normalize( vViewPosition );',
        '  float rimF = 1.0 - abs( dot( wn, vv ) );',
        '  rimF = smoothstep( 0.46, 0.86, rimF );',
        '  gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3(0.055,0.049,0.040), rimF * 0.42 * uWgRim );',
        '}',
        anchor
      ].join('\n');
      sh.fragmentShader = sh.fragmentShader.replace(anchor, rim);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>',
        '#include <common>\nuniform float uWgRim;');
      sh.uniforms.uWgRim = WG_V49_RIM_U;
    };
    // 让 three 为不同 onBeforeCompile 生成独立 program（此处所有角色共用同一注入）
    m.customProgramCacheKey = function(){ return 'wgInkRim46'; };
  }
  return m;
}

// ---------- 从 Blender 部件几何构建 THREE 网格 ----------
function wgMeshFromPart(p){
  try {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p.p, 3));
    g.setIndex(p.i);
    g.computeVertexNormals();
    const col = new THREE.Color(p.color).getHex();
    const m = new THREE.Mesh(g, wgInkMat(col, { side: THREE.DoubleSide }));
    m.frustumCulled = false;
    m.castShadow = false; m.receiveShadow = false;
    return m;
  } catch (e){ return null; }
}

/* ==========================================================
   v29 · P3 rig 部件精修（在之前的人物模型上改，不换模型）
   P3 = wuxia_rig.json 导出的 29 mesh / 1488 面 / 12 骨。
   这里只在原部件之上「轻收腰 + 叠细节」：骨骼、挂点、动作、判定、手感全不动。
   身份色仍只落在腰带 / 发带 / 袖口三处小面积，主体保持深墨。
   ========================================================== */
function wgPolishRigBody(B, cid, soft){
  const S = WG_BODY_SPEC[cid] || WG_BODY_SPEC.liu;
  const A = S.accent, T = S.trim, HAIR = 0x12100d;
  const put = (bn, m, x, y, z)=>{
    if (!B[bn] || !m) return null;
    m.position.set(x||0, y||0, z||0); B[bn].add(m); return m;
  };
  let charm = null, cloth = null;
  /* v30 (1)：原 P3 腰侧 accent 是 8 顶点硬方块，z 外凸 0.027 直接穿进白布片；
     而且挂在被锁成 QID 的骨盆上，动作时纹丝不动 → 隐藏，换成下面的贴体挂件。 */
  if (WG_V30_CHARM && B.pelvis){
    /* P3 骨盆只有两块：44 顶点白布片 + 8 顶点 accent 硬块（六侠颜色不同，
       不能按 WG_BODY_SPEC 的 accent 比色 —— rig 里的色号与它并不一致）。 */
    for (const m of B.pelvis.children.slice()){
      if (!m.isMesh || !m.geometry || !m.geometry.attributes.position) continue;
      if (m.geometry.attributes.position.count === 8) m.visible = false;
    }
    /* 白布片（44 顶点）连同腰头从骨盆移挂到胸骨下的腰枢轴：
       静息世界位置完全不变，胸骨转动时布片才会跟着摆。 */
    for (const m of B.pelvis.children.slice()){
      if (!m.isMesh || !m.geometry || !m.geometry.attributes.position) continue;
      if (m.geometry.attributes.position.count !== 44) continue;
      if (B.chest){
        const pv = new THREE.Group(); pv.position.set(0, -0.20, 0);
        B.chest.add(pv); B.pelvis.remove(m); m.position.set(0, -0.10, 0); pv.add(m); cloth = pv;
      }
      break;
    }
  }

  /* 1) 轻收腰：只改躯干主网格（26 顶点，y -0.20..0.34）。
     腰收 15%、肩略宽 5.5%；披肩与下摆不动，避免刚性部件之间脱节。 */
  if (B.chest){
    for (const m of B.chest.children){
      if (!m.isMesh || !m.geometry || !m.geometry.attributes.position) continue;
      const pa = m.geometry.attributes.position;
      if (pa.count !== 26) continue;
      let ymin = 1e9, ymax = -1e9;
      for (let i=0;i<pa.count;i++){
        const y = pa.getY(i); if (y < ymin) ymin = y; if (y > ymax) ymax = y;
      }
      if (ymin < -0.25 || ymin > -0.15 || ymax < 0.30) continue;
      for (let i=0;i<pa.count;i++){
        const y = pa.getY(i), t = Math.max(0, Math.min(1, (y-ymin)/(ymax-ymin)));
        const waist = 1 - 0.21*Math.exp(-Math.pow((t-0.45)/0.26, 2));
        const shoulder = 1 + 0.075*Math.max(0, (t-0.74)/0.26);
        const sc = waist*shoulder;
        pa.setX(i, pa.getX(i)*sc); pa.setZ(i, pa.getZ(i)*sc);
      }
      pa.needsUpdate = true; m.geometry.computeVertexNormals();
      break;
    }
  }

  /* 1b) 四肢锥形化：原 rig 四肢是等径圆柱（18 顶点），按骨骼局部 y 给轻微锥度，
       上粗下细像衣袖 / 裤腿。只改顶点，不动骨骼、挂点、姿态。 */
  for (const bn of ['shR','shL','elR','elL','hpR','hpL','knR','knL']){
    const bo = B[bn]; if (!bo) continue;
    for (const m of bo.children){
      if (!m.isMesh || !m.geometry || !m.geometry.attributes.position) continue;
      const pa = m.geometry.attributes.position;
      if (pa.count !== 18) continue;
      let ymin = 1e9, ymax = -1e9;
      for (let i=0;i<pa.count;i++){
        const y = pa.getY(i); if (y < ymin) ymin = y; if (y > ymax) ymax = y;
      }
      if (ymax - ymin < 0.15 || ymax - ymin > 0.50) continue;
      for (let i=0;i<pa.count;i++){
        const y = pa.getY(i), t = Math.max(0, Math.min(1, (y-ymin)/(ymax-ymin)));
        const sc = 0.88 + 0.17*t;
        pa.setX(i, pa.getX(i)*sc); pa.setZ(i, pa.getZ(i)*sc);
      }
      pa.needsUpdate = true; m.geometry.computeVertexNormals();
    }
  }

  /* 2) 交领右衽：两道贴前胸椭面的斜襟。主亮副暗，避免读成白色 Y 印花。 */
  const layerA = [
    [0.300,-0.072,-0.044,0.142,0.142],
    [0.230,-0.044,-0.014,0.132,0.132],
    [0.160,-0.014, 0.018,0.124,0.124],
    [0.090, 0.018, 0.054,0.117,0.117],
    [0.020, 0.054, 0.084,0.112,0.112]
  ];
  const layerB = layerA.map(L => [L[0], -L[2], -L[1], L[3], L[4]]);
  put('chest', wgBCollarBand(layerA, T, 0.014));
  put('chest', wgBCollarBand(layerB, 0x8a8377, 0.011));

  /* 3) 束腰：一道 accent 细环 + 正面玉扣（原 rig 只有腰侧一小块 accent）。 */
  put('chest', wgBRing(0.116, 0.013, A), 0, 0.018, 0);
  put('chest', new THREE.Mesh(
        new THREE.BoxGeometry(0.022, 0.032, 0.042), wgBMat(A)), 0.130, 0.018, 0);

  /* 4) 六侠发髻：头部原网格完全不动，只在头顶/后脑加一处标识。 */
  const hy = 0.372;
  if (S.hair === 'topknot'){
    const bun = put('neck', wgBMesh([
      [hy,0.048,0.048], [hy+0.055,0.072,0.072],
      [hy+0.105,0.030,0.030], [hy+0.115,0.010,0.010]
    ], 8, HAIR, true));
    if (bun) bun.rotation.x = Math.PI/2;
    const pin = put('neck', new THREE.Mesh(
      new THREE.CylinderGeometry(0.006, 0.006, 0.17, 5), wgBMat(T)), 0, hy+0.085, 0);
    if (pin) pin.rotation.x = Math.PI/2;
  } else if (S.hair === 'buns'){
    for (const zz of [-1,1]){
      put('neck', new THREE.Mesh(new THREE.SphereGeometry(0.058, 8, 6), wgBMat(HAIR)), 0, hy+0.030, zz*0.105);
    }
  } else if (S.hair === 'wrap'){
    put('neck', wgBRing(0.206, 0.030, A), 0, 0.245, 0);
  } else if (S.hair === 'tail'){
    put('neck', new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 6), wgBMat(HAIR)), 0, hy+0.020, 0);
    put('neck', wgBRing(0.190, 0.016, A, Math.PI*0.55, Math.PI*0.90), 0, 0.225, 0);
  } else if (S.hair === 'bald'){
    put('neck', wgBRing(0.200, 0.022, A, Math.PI*0.55, Math.PI*0.90), 0, 0.215, 0);
  } else {
    put('neck', wgBRing(0.198, 0.018, A, Math.PI*0.55, Math.PI*0.90), 0, 0.230, 0);
  }

  /* 4b) 披肩褶线：原 rig 披肩是几块大平面，叠三道贴面短弧做布料转折。
       只用短弧，不做贯穿竖条 —— Toon 下长条会读成条纹衫。 */
  if (B.chest){
    const folds = [
      [[-0.44, 0.28, 0.104], [-0.31, 0.22, 0.118], [-0.17, 0.12, 0.120]],
      [[-0.40, 0.04, 0.110], [-0.27,-0.02, 0.119], [-0.13,-0.09, 0.116]],
      [[-0.32,-0.12, 0.106], [-0.19,-0.06, 0.117], [-0.07, 0.02, 0.113]]
    ];
    for (const f of folds) put('chest', wgBStroke(f, 0.006, 0x3a332a, 10));
  }

  /* 5) 袖口 / 靴口：各一道细环，身份色小面积点缀。 */
  for (const bn of ['elR','elL']) put(bn, wgBRing(0.056, 0.009, A), 0, -0.245, 0);
  for (const bn of ['knR','knL']) put(bn, wgBRing(0.062, 0.009, T), 0, -0.415, 0);

  /* v30 (2)：贴体腰挂 —— 细绳 + 倒角小牌 + 三股短穗，挂在胸骨腰侧 z≈0.12，
     贴着布片外沿，不再有方块外凸穿模；配色降一档，仍是「墨中一点彩」。 */
  if (WG_V30_CHARM && B.chest){
    /* 镜头在角色背面(-X)，挂件放在后腰偏右：既贴在腰上，又不会被腿完全挡住 */
    charm = new THREE.Group(); charm.position.set(-0.135, -0.205, 0.075);
    const dark = new THREE.Color(A).multiplyScalar(0.72).getHex();
    /* 挂绳从腰面伸到牌上，用亮一档的 trim，暗色衣服上才看得见「挂」这个动作 */
    charm.add(wgBStroke([[0.035,-0.006,0.010],[0.014,-0.055,0.025],[0,-0.092,0.035]], 0.005, T, 9));
    /* 扁圆玉牌代替原来的立方块：宽:高:厚≈0.55:1:0.35，贴着布片外沿 */
    const tag = new THREE.Mesh(new THREE.SphereGeometry(0.040, 10, 8), wgBMat(dark));
    tag.scale.set(0.55, 1.25, 0.36); tag.position.set(0, -0.132, 0.035); charm.add(tag);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.007, 6, 5), wgBMat(T));
    dot.position.set(0, -0.132, 0.052); charm.add(dot);
    /* 三股长短不一的短穗，明显垂在牌下，不再是一整块色板 */
    for (let i=0;i<3;i++){
      const ts = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.062 + i*0.014, 5), wgBMat(i===1 ? T : dark));
      ts.position.set((i-1)*0.017, -0.200 - i*0.004, 0.040);
      ts.rotation.z = (i-1)*0.20; ts.rotation.x = Math.PI; charm.add(ts);
    }
    B.chest.add(charm);
  }

  /* v31：背面披肩三片错落叠布 + 肩线窄边。镜头在 -X，这是实机最显眼的大色块，
     用不对称、不等长、深浅交替的贴面片把它拆成"叠布"层次；本体网格不动。
     深浅只用低饱和灰阶，身份色仍只在挂件/腰带/发带，遵守「墨中一点彩」。 */
  if (WG_V31_DETAIL && B.chest){
    const LITE = 0xaba391, DARK = 0x514b42, MID = 0x6b6355;
    /* θ 在 (π/2,3π/2) 为背面(x<0)；三片首尾轻微重叠形成叠压，非等间距平行条。 */
    put('chest', wgBCapePanel(0.362, 0.010, 1.80, 2.70, LITE, 0.008));
    put('chest', wgBCapePanel(0.362, 0.140, 2.62, 3.54, DARK, 0.010));
    put('chest', wgBCapePanel(0.362, 0.065, 3.46, 4.42, MID,  0.009));
    /* 肩线两段错开窄边，暗示披肩有翻折厚度 */
    put('chest', wgBCapePanel(0.372, 0.326, 1.92, 2.56, DARK, 0.013));
    put('chest', wgBCapePanel(0.372, 0.334, 3.12, 3.94, DARK, 0.013));
  }
  return { charm: charm, cloth: cloth };
}

// ---------- 弓几何（程序化重建，建在 YZ 平面 → 正对沿前向镜头） ----------
function wgBuildBow(){
  const g = new THREE.Group();
  const ink = 0x4a2f1c, strc = 0xd9cfb2;
  // 弓身 C 形：在 YZ 平面（法线=+X）。相机沿前向(角色+X)看 → 弓面正对镜头，不再细杆。
  const Bt = new THREE.Vector3(0, -0.40, 0);   // 下弓梢
  const Tt = new THREE.Vector3(0,  0.40, 0);   // 上弓梢
  // 弓腹控制点：+Z 鼓出。**比例优先**——原始 rig 弓的「弓腹深/弓高」约 0.26，
  // 这里 0.21/0.80 ≈ 0.26，与原著一致；不要为了"看得清"把弓拉成 C 弧，那会变形成弩臂。
  const Bc = new THREE.Vector3(0,  0.00, 0.21);
  const curve = new THREE.QuadraticBezierCurve3(Bt, Bc, Tt);
  // 线径也按比例：弓臂半径 0.028 / 弦高 0.80 ≈ 3.5%，与真实弓(2.5~4%)相符。
  // 放大靠 g.scale（整体等比），**不要**再单独加粗，否则远看像木棍。
  const limb = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.028, 8, false), wgInkMat(ink));
  g.add(limb);
  // 握把(riser)
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.18, 8), wgInkMat(0x3a2418));
  g.add(grip);
  // 弓弦：上下弓梢的直线（YZ 平面内，沿 Y 连通）
  const str = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.80, 6), wgInkMat(strc));
  g.add(str);
  // 箭（仅拉弓时出现）：沿 +X（朝对手）细杆 + 箭头 + 尾羽；尾羽在 -X（靠镜头侧）可见
  const arrow = new THREE.Group();
  const sha = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.92, 8), wgInkMat(0x7a5630));
  sha.rotation.z = Math.PI/2; sha.position.x = 0.40;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 10), wgInkMat(0x33323a));
  tip.rotation.z = -Math.PI/2; tip.position.x = 0.90;
  const fletch = new THREE.Mesh(new THREE.ConeGeometry(0.052, 0.16, 6), wgInkMat(0xc23a2a));
  fletch.rotation.z = Math.PI/2; fletch.position.x = -0.06;
  arrow.add(sha); arrow.add(tip); arrow.add(fletch);
  // 再补两片尾羽（十字交叉），从镜头侧更易辨认箭尾
  const f2 = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.15, 6), wgInkMat(0xc23a2a));
  f2.rotation.z = Math.PI/2; f2.rotation.x = Math.PI/2; f2.position.x = -0.05; arrow.add(f2);
  arrow.visible = false;
  g.add(arrow);
  g.userData.arrow = arrow;
  g.name = 'WG_BOW';
  // 放大：玩家反馈弓显得偏小 → 整体放大 1.6x（含箭），形状不变。
  // 弓高 0.80*1.75 = 1.40，约为角色身高(2.07)的 68%，比真实弓更夸张一点，远看才醒目。
  g.scale.set(1.75, 1.75, 1.75);
  return g;
}

// ---------- 蒙皮精模身体 ----------
// 顶点在**模型空间**（bind pose 下的游戏坐标），每顶点 4 骨骼索引+权重。
// 骨骼树此时处于静置姿态，先 updateMatrixWorld 再 new Skeleton（自动算 bind 逆矩阵），
// 之后 wgApplyJ 逐骨解算局部四元数即可驱动连续曲面，无需任何预烘焙动画。
function wgBuildSkinnedBody(root, B, meshes){
  root.updateMatrixWorld(true);
  const boneList = WG_RIG.bones.map(b => B[b.name]);
  const skeleton = new THREE.Skeleton(boneList);
  for (const mp of meshes){
    try {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(mp.p, 3));
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(mp.s, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(mp.w, 4));
      g.setIndex(mp.i);
      g.computeVertexNormals();
      const col = new THREE.Color(mp.color).getHex();
      const m = new THREE.SkinnedMesh(g, wgInkMat(col, { side: THREE.DoubleSide }));
      m.frustumCulled = false;             // 蒙皮变形后包围球不再可靠，禁剔除防"消失"
      m.castShadow = false; m.receiveShadow = false;
      root.add(m);
      root.updateMatrixWorld(true);
      m.bind(skeleton, m.matrixWorld);
    } catch (e){ /* 单个材质失败不拖垮整角色 */ }
  }
}

/* ==========================================================
   11a · 角色建模 v2 —— 贴身实体体态（2026-11-09）
   美术评审：旧挂件是「双面、零厚度、高饱和」的彩片，任意机位都读成
   一块硬矩形板；彩片明度又高于本体，视觉重心落在布片上，人物成了挂架。
   删掉挂件后，旧本体（球头 + 半径 0.05 细杆 + 白圆盘肩 + 白腰布）
   会更空，所以同步重做本体：
     宽肩收腰躯干 / 交领 / 腰带 / 开衩短袍 / 锥形袖裤 / 靴 /
     面部留白 / 六套发髻头巾 / 护腕袖口 / 鞋口
   身份色只在「腰带 · 发带 · 袖口」三处小面积，主体保持深墨，
   沿用风格锚点「墨中一点彩」。全部是挂在既有 12 骨骼上的刚体，
   wgApplyJ 照旧驱动，不改任何姿态、判定与数值。
   ?body=old 可回退旧刚性 parts（对照用）。
   ========================================================== */
/* v29：恢复 P3 rig 部件为默认 —— 用户要「在之前的模型上面改」，不是换一套体态。
   精致 v2 体态仍保留为 ?body=fine 可选；?body=old 现在是默认等价空操作。
   P3 本体的细节提升由 wgPolishRigBody() 完成：只叠细节 + 轻收腰，不替换模型本体。 */
let WG_BODY_V2 = false;
try { if (typeof location !== 'undefined' && /[?&]body=fine/.test(location.search)) WG_BODY_V2 = true; } catch(_){}
/* v29：P3 细节精修开关。?polish=0 回到纯 P3 部件（对照用）。 */
let WG_V29_POLISH = true;
try { if (typeof location !== 'undefined' && /[?&]polish=0/.test(location.search)) WG_V29_POLISH = false; } catch(_){}
/* v30：腰侧挂件重做（?charm=0 精确回退原 P3 硬方块）。不改骨骼/动作/判定/手感。 */
let WG_V30_CHARM = true;
try { if (typeof location !== 'undefined' && /[?&]charm=0/.test(location.search)) WG_V30_CHARM = false; } catch(_){}
/* v31：背面可见的身上细节（披肩布片分层 / 袖口翻边 / 后腰衣褶）。
   战斗镜头在角色背面(-X)，v29 的正面交领看不到；这里只在背面锥面叠贴面片，
   本体网格一顶点不动、不动骨骼挂点/姿态/动作/判定。?detail=0 精确回退。 */
let WG_V31_DETAIL = true;
try { if (typeof location !== 'undefined' && /[?&]detail=0/.test(location.search)) WG_V31_DETAIL = false; } catch(_){}

/* 风格锚点 v4：低饱和矿物色六相 + 体型四参数（bulk 肩臂 / sleeve 袖宽 / hem 袍长 / chest 肩宽倍率）。
   色号见 outputs/水墨异人-角色建模v4美术评审与风格锚点.md，禁止凭感觉调。 */
const WG_BODY_SPEC = {
  liu:  { robe:0x1c1915, trim:0xbdb3a0, accent:0xa63a2c, hair:'loose',   shoulder:'soft',
          shape:{ bulk:1.00, sleeve:1.18, hem:1.12, chest:0.98 } },  // 宽袍大袖
  jian: { robe:0x27343b, trim:0xb9b4a8, accent:0x4a8f9e, hair:'topknot', shoulder:'plate',
          shape:{ bulk:0.92, sleeve:0.86, hem:0.94, chest:1.04 } },  // 窄袖劲装
  gong: { robe:0x2b2440, trim:0xb4acc0, accent:0x8a5fb4, hair:'tail',    shoulder:'soft',
          shape:{ bulk:0.94, sleeve:0.90, hem:0.88, chest:1.00 } },  // 短打
  biao: { robe:0x352a1a, trim:0xbfb093, accent:0xc2923a, hair:'wrap',    shoulder:'soft',
          shape:{ bulk:0.98, sleeve:0.92, hem:0.90, chest:1.00 } },  // 短褐
  gun:  { robe:0x26301f, trim:0xb0a78e, accent:0x6a9a4a, hair:'bald',    shoulder:'plate',
          shape:{ bulk:1.16, sleeve:1.04, hem:0.98, chest:1.12 } },  // 壮硕宽肩
  san:  { robe:0x38232c, trim:0xc3b6ae, accent:0xb34a6c, hair:'buns',    shoulder:'soft',
          shape:{ bulk:0.90, sleeve:1.10, hem:1.26, chest:0.94 } }   // 长衫
};

/* v5：角色不吃场景雾。FogExp2 的米黄纸色会把近墨色衣料再洗亮一档，
   人物与宣纸背景明度贴在一起；关掉后浓墨主体才从背景里立起来。 */

/* v6 · 宣纸墨韵：纯色 Toon 面片叠一层「渗化淡墨 / 纤维 / 飞白」。
   最暗只到 ~0.80 且无具体图案 → 是笔触肌理，不是印花贴图。
   固定 LCG 种子，P/E 两角色与跨帧完全一致。2D 上下文不可用则静默降级。 */
let WG_INK_TEX = undefined, WG_INK_TEX_TRIED = false;
function wgInkTex(){
  if (WG_INK_TEX_TRIED) return WG_INK_TEX || null;
  WG_INK_TEX_TRIED = true;
  try {
    let seed = 20261111;
    const rnd = ()=> (seed = (seed*1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d');
    if (!x) return null;
    x.fillStyle = '#ffffff'; x.fillRect(0,0,256,256);
    /* 大块淡墨渗化 */
    for(let i=0;i<30;i++){
      const px=rnd()*256, py=rnd()*256, r=16+rnd()*58;
      const g=x.createRadialGradient(px,py,0,px,py,r);
      g.addColorStop(0,'rgba(48,42,34,'+(0.05+rnd()*0.10).toFixed(3)+')');
      g.addColorStop(1,'rgba(48,42,34,0)');
      x.fillStyle=g; x.beginPath(); x.arc(px,py,r,0,Math.PI*2); x.fill();
    }
    /* 宣纸纤维 */
    x.lineWidth=0.7;
    for(let i=0;i<520;i++){
      const px=rnd()*256, py=rnd()*256;
      x.strokeStyle='rgba(58,50,40,'+(0.015+rnd()*0.045).toFixed(3)+')';
      x.beginPath(); x.moveTo(px,py);
      x.lineTo(px+3+rnd()*10, py+(rnd()-0.5)*2.2); x.stroke();
    }
    /* 干笔飞白 */
    for(let i=0;i<14;i++){
      const py=rnd()*256, px=rnd()*256, len=20+rnd()*70;
      x.strokeStyle='rgba(255,255,255,'+(0.05+rnd()*0.08).toFixed(3)+')';
      x.lineWidth=1+rnd()*2;
      x.beginPath(); x.moveTo(px,py); x.lineTo(px+len,py+(rnd()-0.5)*3); x.stroke();
    }
    const t=new THREE.CanvasTexture(c);
    t.wrapS=t.wrapT=THREE.RepeatWrapping;
    WG_INK_TEX=t; return t;
  } catch(e){ WG_INK_TEX=null; return null; }
}
function wgBMat(col, opts){
  return wgInkMat(col, Object.assign({ side:THREE.DoubleSide, fog:false, map:wgInkTex() }, opts||{}));
}
/* v6 · 贴面墨线：TubeGeometry 有真实厚度，任意机位都是「一笔墨」而非零厚度面片。
   pts 为骨骼局部坐标；用于衣纹、发丝、五官勾线。不吃墨韵纹理，保证墨线纯净。 */
function wgBStroke(pts, r, col, seg){
  const v=pts.map(p=>new THREE.Vector3(p[0],p[1],p[2]));
  const m=new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(v), seg||16, r, 5, false),
    wgInkMat(col, { side:THREE.DoubleSide, fog:false }));
  m.frustumCulled=false; return m;
}


/* 椭圆截面回转体：profile 自下而上 [y, rx(前后厚), rz(左右宽)]。
   给 a0/a1 则只生成一段扇面（开衩袍片），否则闭合成整圈。 */
function wgBMesh(profile, seg, col, cap, a0, a1){
  const full = (a0 == null);
  const st = full ? 0 : a0, en = full ? Math.PI*2 : a1;
  const cols = seg + (full ? 0 : 1);
  const rows = profile.length;
  const pos = [], idx = [], uv = [];
  for (let i=0;i<rows;i++){
    const p=profile[i], y=p[0], rx=p[1], rz=p[2];
    for (let j=0;j<cols;j++){
      const a = st + (en-st)*j/seg;
      pos.push(Math.cos(a)*rx, y, Math.sin(a)*rz);
      uv.push(j/seg, i/(rows-1));            /* v6：墨韵纹理 UV */
    }
  }
  const at = (i,j)=> i*cols+j;
  for (let i=0;i<rows-1;i++){
    for (let j=0;j<seg;j++){
      const j2 = full ? (j+1)%cols : j+1;
      const a=at(i,j), b=at(i,j2), c=at(i+1,j), d=at(i+1,j2);
      /* v4.5：法线必须朝外，否则 BackSide 墨边壳会盖住正面 = 纯黑围裙 */
      idx.push(a,c,b, b,c,d);
    }
  }
  if (cap && full){
    const top = pos.length/3; pos.push(0, profile[rows-1][0], 0);
    const bot = pos.length/3; pos.push(0, profile[0][0], 0);
    uv.push(0.5,1, 0.5,0);
    const L = rows-1;
    for (let j=0;j<seg;j++){
      const j2=(j+1)%cols;
      idx.push(at(L,j2), at(L,j), top);
      idx.push(at(0,j), at(0,j2), bot);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, wgBMat(col));
  m.frustumCulled = false; m.castShadow = false; m.receiveShadow = false;
  return m;
}

function wgBCyl(rTop, rBot, h, col, seg){
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg||10, 1, true);
  g.translate(0, -h/2, 0);
  const m = new THREE.Mesh(g, wgBMat(col));
  m.frustumCulled = false; return m;
}
function wgBBall(r, col, sx, sy, sz){
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), wgBMat(col));
  if (sx != null) m.scale.set(sx, sy, sz);
  m.frustumCulled = false; return m;
}
/* 水平环（XZ 平面）。给 a0/arc 只生成后脑一段，避免束发带横过额头读成「紧箍咒」。
   R = Rx(90°) · Rz(a0)：先在 XY 平面内转起始角，再放平。 */
function wgBRing(r, tube, col, a0, arc){
  const m = new THREE.Mesh(
    new THREE.TorusGeometry(r, tube, 6, 16, arc == null ? Math.PI*2 : arc), wgBMat(col));
  m.rotation.set(Math.PI/2, 0, a0||0);
  m.frustumCulled = false; return m;
}
// 束发带：贴在后脑左右的一段圆弧（正面看不到）。
// 用 Group 承载高度偏移，避免外层 put() 统一写 position 时把 y 抹掉。
function wgBHairBand(y, tube, col){
  const dy = (y-0.20)/0.178;
  const r = 0.168*0.96*Math.sqrt(Math.max(0.05, 1-dy*dy)) + 0.012;
  const g = new THREE.Group();
  const m = wgBRing(r, tube, col, Math.PI*0.60, Math.PI*0.80);
  m.position.y = y;
  g.add(m);
  return g;
}
function wgBQuad(pts, col){
  const p=[]; for(const q of pts) p.push(q[0],q[1],q[2]);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p,3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(
    pts.length===3 ? [0,0,1,0,0.5,1] : [0,0,1,0,1,1,0,1], 2));
  g.setIndex(pts.length===3 ? [0,1,2] : [0,1,2,0,2,3]);
  g.computeVertexNormals();
  const m=new THREE.Mesh(g, wgBMat(col)); m.frustumCulled=false; return m;
}

/* v31 · 背面披肩叠片：沿 P3 披肩锥面（顶点 (0,-0.07,0)、底 y=0.37 半径 0.29）
   只覆盖背面一段 θ（x<0）的贴面布片。行列顶点带轻微起伏，读成"几片布叠压"，
   而不是整块纯色三角硬板。lift 是沿半径外抬，避免与本体 z-fighting。 */
function wgBCapePanel(yTop, yBot, th0, th1, col, lift){
  const R = y => 0.291*(y+0.07)/0.44 + (lift==null?0.007:lift);
  const rows=5, cols=3, pos=[], idx=[], uv=[];
  for (let i=0;i<rows;i++){
    const y = yTop + (yBot-yTop)*i/(rows-1);
    for (let j=0;j<cols;j++){
      const th = th0 + (th1-th0)*j/(cols-1);
      const r = R(y)*(1 + 0.055*Math.sin(i*1.9 + j*1.1));
      pos.push(Math.cos(th)*r, y, Math.sin(th)*r);
      uv.push(j/(cols-1), i/(rows-1));
    }
  }
  for (let i=0;i<rows-1;i++) for (let j=0;j<cols-1;j++){
    const a=i*cols+j, b=a+1, c=a+cols, d=c+1;
    idx.push(a,c,b, b,c,d);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx); g.computeVertexNormals();
  const m=new THREE.Mesh(g, wgBMat(col)); m.frustumCulled=false; return m;
}

/* 贴合躯干椭圆面的斜襟带：layers = [y, zA, zB, rx(前后厚), rz(左右宽)]。
   x 由椭圆方程解出并外抬一点，带子贴着衣面走，不会像平面 quad 那样
   一半埋进身体、只露出零碎白三角。 */
function wgBCollarBand(layers, col, lift){
  const pos=[], idx=[], uv=[], off = (lift==null ? 0.020 : lift);
  const n=layers.length;
  for (let i=0;i<n;i++){
    const L=layers[i];
    const y=L[0], za=L[1], zb=L[2], rx=L[3], rz=L[4];
    const ua=za/rz, ub=zb/rz;
    const xa=rx*Math.sqrt(Math.max(0.02,1-ua*ua))+off;
    const xb=rx*Math.sqrt(Math.max(0.02,1-ub*ub))+off;
    pos.push(xa,y,za, xb,y,zb);
    uv.push(0, i/(n-1), 1, i/(n-1));
  }
  for (let i=0;i<n-1;i++){
    const a=i*2, b=a+1, c=a+2, d=a+3;
    idx.push(a,b,c, b,d,c);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx); g.computeVertexNormals();
  const m=new THREE.Mesh(g, wgBMat(col)); m.frustumCulled=false; return m;
}

// 背面放大墨边：只给躯干 / 头两处主体加，控制 draw call
function wgBOutline(mesh, k){
  const o = new THREE.Mesh(mesh.geometry,
    new THREE.MeshBasicMaterial({ color:0x0c0b09, side:THREE.BackSide }));
  o.scale.set(k,k,k); o.frustumCulled=false; mesh.add(o);
}

function wgBuildBodyV2_v3(B, cid, soft){
  const S = WG_BODY_SPEC[cid] || WG_BODY_SPEC.liu;
  const R=S.robe, T=S.trim, A=S.accent;
  const INK=0x171410, HAIR=0x12100d, HAND=0x2b2620;
  const seg = soft ? 9 : 13;
  const put = (bn, m, x, y, z)=>{
    if (!B[bn] || !m) return null;
    m.position.set(x||0, y||0, z||0);
    B[bn].add(m); return m;
  };

  /* --- 躯干：明显收腰（腰:肩 ≈ 0.47）+ 宽肩，六侠衣色 --- */
  const torso = put('chest', wgBMesh([
    [-0.30,0.108,0.150],[-0.20,0.120,0.172],[-0.04,0.148,0.215],
    [ 0.14,0.174,0.292],[ 0.30,0.180,0.318],[ 0.40,0.128,0.145]
  ], seg, R, true));
  if (torso && !soft) wgBOutline(torso, 1.045);
  // 衣纹：沿躯干曲面叠三道略深的窄墨面（背中缝 + 两侧缝），
  // 是贴身薄壳而非悬空布片，只做体积分层，不改变剪影。
  {
    const shade = new THREE.Color(R).multiplyScalar(0.60).getHex();
    const sp = [[-0.30,0.110,0.152],[-0.20,0.122,0.174],[-0.04,0.150,0.217],
                [ 0.14,0.176,0.294],[ 0.30,0.182,0.320],[ 0.40,0.130,0.147]];
    for (const c of [[Math.PI-0.10,Math.PI+0.10],
                     [Math.PI*0.5-0.085,Math.PI*0.5+0.085],
                     [Math.PI*1.5-0.085,Math.PI*1.5+0.085]])
      put('chest', wgBMesh(sp, soft?3:5, shade, false, c[0], c[1]));
  }

  // 交领（右衽 y 字）：两条贴合前胸曲面的斜襟带。
  // 主襟亮、副襟压暗（被叠在下面），两笔不等明度才读成「交叠衣襟」而不是白色 Y 印花。
  // 领缘与袖口不再用近纯白：纸白在浅场景里会把交领/袖口读成「制服描边」。
  // 统一压到暖灰，只让玉簪、侧结这类小体量金属/结饰保留纸白。
  const subCol  = new THREE.Color(R).lerp(new THREE.Color(T), 0.30).getHex();
  const leadCol = new THREE.Color(T).lerp(new THREE.Color(R), 0.26).getHex();
  const cuffCol = new THREE.Color(T).lerp(new THREE.Color(R), 0.40).getHex();
  const hemCol  = new THREE.Color(T).multiplyScalar(0.62).getHex();
  // 内襟：交叠处露出的暗色里衣（lift 小于领缘，被压在下面），Y 领才有「里外」层次
  put('chest', wgBCollarBand([
    [0.352,-0.062,-0.020, 0.158,0.217],
    [0.250,-0.038, 0.010, 0.184,0.313],
    [0.130, 0.006, 0.050, 0.182,0.291],
    [0.015, 0.060, 0.094, 0.170,0.252]
  ], INK, 0.013));
  put('chest', wgBCollarBand([
    [0.360,-0.132,-0.096, 0.158,0.217],
    [0.250,-0.072,-0.036, 0.184,0.313],
    [0.120,-0.002, 0.034, 0.182,0.291],
    [0.010, 0.058, 0.094, 0.170,0.252]
  ], leadCol));
  put('chest', wgBCollarBand([
    [0.360, 0.096, 0.132, 0.158,0.217],
    [0.250, 0.046, 0.082, 0.184,0.313],
    [0.150, 0.006, 0.042, 0.182,0.296]
  ], subCol));
  // 束腰：唯一一处大面积身份色，贴合收腰后的腰围；上下压边 + 扁玉扣收口
  put('chest', wgBMesh([[-0.245,0.116,0.163],[-0.170,0.126,0.178]], seg, A));
  put('chest', wgBMesh([[-0.253,0.118,0.165],[-0.247,0.117,0.164]], seg, hemCol));
  put('chest', wgBMesh([[-0.169,0.127,0.179],[-0.163,0.128,0.180]], seg, hemCol));
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.026,0.088,0.108), wgBMat(hemCol));
  buckle.frustumCulled=false;
  put('chest', buckle, 0.140,-0.208,0);
  put('chest', wgBBall(0.021, A, 0.60,1,1), 0.158,-0.208,0);

  /* --- 开衩短打：四片贴髋扇面，摆长与外扩都收住，不做裙/围裙轮廓 --- */
  const rp = [[-0.190,0.178,0.240],[-0.080,0.162,0.216],[0.100,0.140,0.185]];
  const cuts = [[-0.82,0.82],[Math.PI/2-0.70,Math.PI/2+0.70],
                [Math.PI-0.82,Math.PI+0.82],[Math.PI*1.5-0.70,Math.PI*1.5+0.70]];
  for (const c of cuts){
    put('pelvis', wgBMesh(rp, soft?5:7, R, false, c[0], c[1]));
    // 下摆一道细滚边，短打才有收口，不飘不散
    put('pelvis', wgBMesh([[-0.193,0.180,0.242],[-0.186,0.178,0.240]],
                          soft?4:6, hemCol, false, c[0], c[1]));
  }

  /* --- 头：纯墨头 + 后发 + 六套头饰（全部贴头实体，不飘）。
     不做面部留白：浅色面片在浅场景里会读成「白眼罩 / 补丁」。
     v3.1：正面也给出可辨的贴头小体积（碎发/发际/刘海/巾缘/短发/簪），
     一律在额头以上，避免再读成「紧箍咒」或白脸。 --- */
  const head = put('neck', wgBBall(0.168, INK, 0.96,1.06,1.00), 0,0.20,0);
  if (head && !soft) wgBOutline(head, 1.05);
  put('neck', wgBBall(1, HAIR, 0.052,0.140,0.145), -0.135,0.205,0);
  /* 面部结构：只用比墨头略亮的深灰（约 0x4a443c），两道短眉 + 一线眼窝 +
     极淡鼻梁，给纯墨头一个朝向。禁止浅色面片 —— 那会读成「白眼罩 / 补丁」。 */
  if (!soft){
    const FACE = new THREE.Color(INK).lerp(new THREE.Color(T), 0.22).getHex();
    for (const zz of [0.062,-0.062]){
      put('neck', wgBBall(1, FACE, 0.010,0.011,0.044), 0.151,0.246,zz);
      put('neck', wgBBall(1, FACE, 0.009,0.006,0.029), 0.156,0.220,zz);
    }
    put('neck', wgBBall(1, FACE, 0.010,0.034,0.008), 0.164,0.190,0);
  }
  if (S.hair === 'loose'){            // 墨客：散发 + 后脑朱砂束带 + 额前碎发鬓角
    put('neck', wgBBall(1, HAIR, 0.060,0.155,0.138), -0.140,0.105,0);
    put('neck', wgBHairBand(0.300, 0.014, A), 0,0,0);
    put('neck', wgBBall(1, HAIR, 0.030,0.050,0.056), 0.142,0.300, 0.058);
    put('neck', wgBBall(1, HAIR, 0.028,0.046,0.052), 0.144,0.298,-0.058);
    put('neck', wgBBall(1, HAIR, 0.026,0.078,0.038), 0.108,0.238, 0.128);
    put('neck', wgBBall(1, HAIR, 0.026,0.078,0.038), 0.108,0.238,-0.128);
  } else if (S.hair === 'topknot'){   // 白珪：高髻 + 斜玉簪 + 额前发际 + 冠檐
    put('neck', wgBBall(0.082, HAIR), -0.020,0.402,0);
    put('neck', wgBHairBand(0.310, 0.012, A), 0,0,0);
    put('neck', wgBBall(1, HAIR, 0.026,0.042,0.120), 0.140,0.318,0);
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.011,0.011,0.27,6), wgBMat(T));
    pin.rotation.z = Math.PI/2 - 0.34; pin.frustumCulled=false;
    put('neck', pin, -0.020,0.402,0);
    if (!soft) put('neck', wgBRing(0.120,0.010, subCol, Math.PI*0.62, Math.PI*0.76), -0.010,0.362,0);
  } else if (S.hair === 'tail'){      // 沈弦：束发根 + 斜刘海（贴头，不是飘带）
    put('neck', wgBBall(1, HAIR, 0.058,0.170,0.100), -0.148,0.080,0);
    put('neck', wgBHairBand(0.305, 0.014, A), 0,0,0);
    put('neck', wgBBall(0.066, HAIR, 0.90,0.62,1.00), -0.020,0.372,0);
    put('neck', wgBBall(1, HAIR, 0.032,0.052,0.100), 0.140,0.300,0.032);
  } else if (S.hair === 'wrap'){      // 聂七：包头巾 + 前缘巾角 + 侧结
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.176,14,8,0,Math.PI*2,0,Math.PI*0.56), wgBMat(R));
    cap.frustumCulled=false;
    put('neck', cap, 0,0.205,0);
    put('neck', wgBHairBand(0.285, 0.022, A), 0,0,0);
    put('neck', wgBBall(1, R, 0.030,0.056,0.126), 0.146,0.286,0);
    put('neck', wgBBall(0.044, T), -0.150,0.268,0.120);
    put('neck', wgBBall(1, R, 0.034,0.050,0.038), -0.118,0.245,0.140);
  } else if (S.hair === 'bald'){      // 铁山：贴头短发 + 后脑宽束带
    const crop = new THREE.Mesh(
      new THREE.SphereGeometry(0.171,12,6,0,Math.PI*2,0,Math.PI*0.32), wgBMat(HAIR));
    crop.frustumCulled=false;
    put('neck', crop, 0,0.205,0);
    put('neck', wgBHairBand(0.290, 0.024, A), 0,0,0);
  } else if (S.hair === 'buns'){      // 苏烟：双环髻 + 双簪 + 后脑胭脂带
    put('neck', wgBBall(0.070, HAIR), -0.040,0.370, 0.105);
    put('neck', wgBBall(0.070, HAIR), -0.040,0.370,-0.105);
    put('neck', wgBHairBand(0.300, 0.013, A), 0,0,0);
    if (!soft) for (const zz of [0.105,-0.105]){
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.007,0.007,0.135,5), wgBMat(T));
      p.rotation.z = Math.PI/2; p.frustumCulled=false;
      put('neck', p, 0.010,0.370,zz);
    }
  }

  /* --- 双臂：扁肩甲（非白圆球）/ 上臂 / 宽袖 / 袖口 / 前臂 / 护腕 / 手 --- */
  const plateCol = new THREE.Color(R).lerp(new THREE.Color(T), 0.16).getHex();
  for (const s of ['R','L']){
    const sh='sh'+s, el='el'+s;
    put(sh, wgBBall(0.104, S.shoulder==='plate'? plateCol : R, 0.92,0.62,1.00), 0,-0.005,0);
    put(sh, wgBCyl(0.082,0.066,0.32,R,10));
    put(sh, wgBCyl(0.123,0.100,0.270,R,12), 0,-0.020,0);
    put(sh, wgBRing(0.124,0.007,hemCol), 0,-0.016,0);   // 宽袖上缘收口
    put(sh, wgBRing(0.101,0.013,cuffCol), 0,-0.282,0);
    put(sh, wgBRing(0.101,0.006,A), 0,-0.293,0);
    put(el, wgBCyl(0.060,0.045,0.32,R,10));
    put(el, wgBCyl(0.058,0.055,0.075,cuffCol,10), 0,-0.245,0);
    put(el, wgBBall(0.054, HAND), 0,-0.350,0);
  }

  /* --- 双腿：锥形裤管 / 绑腿 / 靴 --- */
  for (const s of ['R','L']){
    const hp='hp'+s, kn='kn'+s;
    put(hp, wgBCyl(0.104,0.076,0.46,R,10));
    put(kn, wgBCyl(0.076,0.052,0.44,R,10));
    put(kn, wgBCyl(0.058,0.056,0.070,cuffCol,10), 0,-0.360,0);
    // 布靴：锥台靴筒 + 圆钝鞋头 + 靴口滚边（旧版方块靴读成砖头）
    put(kn, wgBCyl(0.072,0.084,0.105, INK, 8), 0.020,-0.435,0);
    put(kn, wgBBall(0.068, INK, 1.40,0.48,0.90), 0.078,-0.520,0);
    put(kn, wgBRing(0.072,0.008,hemCol), 0.020,-0.432,0);
  }
}

/* ==========================================================
   角色本体 v4（2026-11-10，结构级重做）
   依据：风格锚点 v4「修长武者 / 墨分五色 / 无亮色描边 / 六相矿物色」。
   v3.1b 的三个结构问题：无脸黑球（且软渲染省略）、白 Y 制服线、六侠同形。
   本版只重做外壳几何，12 骨骼挂点与 wgApplyJ 姿态驱动完全不动。
   ?body=v3 回退 v3.1b 对照；?body=old 回退最初刚性 parts。
   ========================================================== */
function wgBuildBodyV2(B, cid, soft){
  /* v6：?q=high 强制完整细节层（验证 / 截图用）。
     同时修正历史降级 bug —— 旧版把所有精致细节整层包进 !soft，
     软渲染 / 集显用户看到的就是「光板简模」。本版只削减数量，不整层砍。 */
  if (typeof location !== 'undefined' && /[?&]q=high/.test(location.search)) soft = false;
  if (typeof location !== 'undefined' && /[?&]body=v3/.test(location.search))
    return wgBuildBodyV2_v3(B, cid, soft);

  const S = WG_BODY_SPEC[cid] || WG_BODY_SPEC.liu;
  const R=S.robe, T=S.trim, A=S.accent;
  const P = Object.assign({ bulk:1, sleeve:1, hem:1, chest:1 }, S.shape||{});
  const INK=0x171410, HAIR=0x100e0b;
  /* v4.1：面庞必须是「深墨里的一阶」，不是浅灰面具。
     v4.0 用 lerp 0.17，Toon 光照下被提到 L≈60，配纯黑眉眼读成白脸黑洞眼。
     压到 0.06 / 0.12，眉眼用比墨头略深的 0.62 倍墨，全部落在 L 10–20。 */
  /* v5：v4 把脸压到接近纯黑且墨线埋在脸表面里，正面读成「无脸木偶」。
     仍全部留在深墨同族，只把脸提一阶、眉眼改成近纯黑细墨线并抬到脸表面外，
     靠「深墨脸 + 更深的墨线」给五官，不用任何浅色面片。 */
  /* v6.1：0.14/0.22 在 4 倍特写下把脸提成中灰「面具」，与深墨衣割裂。
     压到 0.09/0.15，五官靠「更深的墨线 + 几何起伏」读出来，不靠亮一档的面。 */
  const FACE  = new THREE.Color(INK).lerp(new THREE.Color(T),0.075).getHex();
  const FACE2 = new THREE.Color(INK).lerp(new THREE.Color(T),0.12).getHex();
  const BROW  = 0x080705;
  const EYELINE = new THREE.Color(INK).multiplyScalar(0.45).getHex(); // 比眉柔半阶的淡墨点目
  const light = new THREE.Color(R).lerp(new THREE.Color(T),0.17).getHex();
  const shade = new THREE.Color(R).multiplyScalar(0.82).getHex();  // v4.3: 0.60 在亮衣上=纯黑背带
  const cuff  = new THREE.Color(R).lerp(new THREE.Color(T),0.10).getHex();
  const hemC  = new THREE.Color(R).multiplyScalar(0.74).getHex();
  /* v4.8：0.70 在 910px 近景仍是一条比衣色亮 2–3 档的浅斜带。
     压到 0.82（更靠近衣色），交领改由「布襟起伏 + 暗滚边」给出，不靠亮线。 */
  const edgeT = new THREE.Color(T).lerp(new THREE.Color(R),0.82).getHex();
  /* v5.1：v4 的 HAND/BOOT 比衣色亮一档，正面读成「浅色手套 / 尖爪」。
     改成从衣色往下压，手与靴回到浓墨同族，靠形状起伏而不是明度分辨。 */
  const HAND  = new THREE.Color(R).multiplyScalar(0.96).getHex();
  const BOOT  = new THREE.Color(R).multiplyScalar(0.78).getHex();
  const seg = soft?9:13, bk=P.bulk, sl=P.sleeve, hm=P.hem, ch=P.chest;
  const put=(bn,m,x,y,z)=>{ if(!B[bn]||!m)return null;
    m.position.set(x||0,y||0,z||0); B[bn].add(m); return m; };

  /* 后脑束带：按 v4 头半径算，用 Group 承载 y（外层 put 会统一写 position） */
  const hairBand=(y,tube,col)=>{
    const dy=(y-0.205)/0.159;
    const r=0.141*Math.sqrt(Math.max(0.05,1-dy*dy))+0.010;
    const g=new THREE.Group(), m=wgBRing(r,tube,col,Math.PI*0.60,Math.PI*0.80);
    m.position.y=y; g.add(m); return g;
  };

  /* ① 躯干：宽肩收腰（腰:肩≈0.42），三阶同色墨面做体积；轮廓始终描边，不参与软渲染降级 */
  /* v4.7 P1-6：原 profile 在 y=0.400 直接封平顶 → 方砖肩、头像放在箱子上。
     顶行 rx 0.124→0.118，并加一行收向颈部；y=0.300 的肩宽行不动 = 剪影不变。 */
  /* v5.1：v4 的腰:肩≈0.42 是夸张倒三角，13 段棱柱 + 三段折线肩在正面
     读成「两块硬方板护肩 / 方形铠甲」。这里把肩收到 ≈0.55（接近真人），
     颈→肩→腰用 9 行连续剖面走圆，消掉折角；肩宽由 bk/chest 仍保留六侠差异。 */
  const tp=[[-0.300,0.104,0.152*bk],[-0.200,0.114,0.166*bk],[-0.040,0.142,0.198*bk],
            [ 0.120,0.166,0.246*bk*ch],[ 0.235,0.176,0.274*bk*ch],[ 0.300,0.172,0.268*bk*ch],
            [ 0.350,0.146,0.208*bk],[ 0.400,0.106,0.128*bk],
            [ 0.438,0.068,0.080*bk]];
  const torso=put('chest',wgBMesh(tp,seg,R,true));
  if(torso) wgBOutline(torso,1.040);
  /* v4.4：删掉「前胸受光面」—— 这是三轮不消失的「黑 V 背带」真正来源。
     它是 ±0.6 弧度、30 顶点的独立扇面，法线朝内，Toon 光照下比主体暗 3 档；
     profile 从肩 0.330 收到腰 0.140，正面投影正好上宽下窄 = V 形。
     运行时隔离诊断佐证：隐藏 >20 顶点网格 → 黑带消失；隐藏交领小网格 /
     隐藏 MeshBasic 轮廓 → 黑带仍在。体积只由主体 R 的明暗 + 轮廓描边给出。 */

  /* v6 · 笔描衣纹：沿躯干椭圆面走 8 道（软渲染 4 道）细墨线，
     由肩经胁下收到腰，浓淡交替；半径 0.005 有真实厚度，不是零厚度彩片。
     另给颈根→肩峰各一笔，把斜肩转折写出来。 */
  {
    const tpAt=(y)=>{
      for(let i=0;i<tp.length-1;i++){
        if(y>=tp[i][0] && y<=tp[i+1][0]){
          const k=(y-tp[i][0])/(tp[i+1][0]-tp[i][0]);
          return [tp[i][1]+(tp[i+1][1]-tp[i][1])*k,
                  tp[i][2]+(tp[i+1][2]-tp[i][2])*k];
        }
      }
      return [tp[0][1],tp[0][2]];
    };
    /* v6.2：±0.50 两条正落在交领上，与领缘叠成前胸「缝线 X」；删掉，
       衣纹只走胁下与侧后，正面留给交领当唯一主线。 */
    const ang = soft ? [0.86,-0.86,2.52,3.76] :
      [0.86,-0.86,1.42,1.72,4.56,4.86];
    for(let q=0;q<ang.length;q++){
      const a0=ang[q], pts=[];
      for(let k=0;k<5;k++){
        const y=0.298-k*0.118, pr=tpAt(y), a=a0+0.075*Math.sin(k*0.85+q*1.7);
        pts.push([Math.cos(a)*pr[0]*1.014, y, Math.sin(a)*pr[1]*1.014]);
      }
      put('chest',wgBStroke(pts,0.0048,(q%3===0)?hemC:shade,18));
    }
    /* v6.2：肩线同样与交领 / 袖线交叉成硬 X，删除；斜肩由躯干剖面本身给出。 */
  }

  /* ② 右衽交领：v3 贴合窄带几何 + 全同色阶三条带。
     v5.1：躯干收肩后领带必须同比收窄，否则会浮成悬空布片。CL 等比缩放
     layers，za/rz 比值不变，椭圆贴面方程仍成立。
     v4.9 定稿：主襟同衣色 R、副襟 shade 暗一档、领缘 edgeT 为暗滚边，不靠亮线。 */
  const CW = 0.86;
  const CL = a => a.map(q=>[q[0], q[1]*CW, q[2]*CW, q[3]*CW, q[4]*CW]);
  put('chest',wgBCollarBand(CL([
    [0.360,-0.132*bk,-0.096*bk,0.158*bk,0.217*bk],
    [0.250,-0.072*bk,-0.036*bk,0.184*bk,0.313*bk],
    [0.120,-0.002*bk, 0.034*bk,0.182*bk,0.291*bk],
    [0.010, 0.058*bk, 0.094*bk,0.170*bk,0.252*bk]
  ]),R,0.022));
  put('chest',wgBCollarBand(CL([
    [0.360, 0.096*bk, 0.132*bk,0.158*bk,0.217*bk],
    [0.250, 0.046*bk, 0.082*bk,0.184*bk,0.313*bk],
    [0.150, 0.006*bk, 0.042*bk,0.182*bk,0.296*bk]
  ]),shade,0.018));
  put('chest',wgBCollarBand(CL([
    [0.360,-0.132*bk,-0.120*bk,0.158*bk,0.217*bk],
    [0.250,-0.072*bk,-0.060*bk,0.184*bk,0.313*bk],
    [0.120,-0.002*bk, 0.010*bk,0.182*bk,0.291*bk],
    [0.010, 0.058*bk, 0.070*bk,0.170*bk,0.252*bk]
  ]),edgeT,0.028));

  /* ③ 束腰：身份色唯一大面积；压边用暗同色，去掉白方扣 */
  put('chest',wgBMesh([[-0.245,0.104*bk,0.152*bk],[-0.170,0.114*bk,0.166*bk]],seg,A));
  put('chest',wgBMesh([[-0.253,0.105*bk,0.154*bk],[-0.247,0.104*bk,0.153*bk]],seg,hemC));
  put('chest',wgBMesh([[-0.169,0.115*bk,0.167*bk],[-0.163,0.116*bk,0.168*bk]],seg,hemC));
  /* v4.7 P1-5：旧单球读成纽扣。托(暗) → 面(身份色) → 芯(半阶) 三层叠出厚度。
     v5.1：腰半径 +0.004，腰扣同步前移，否则埋进腰带里。 */
  put('chest',wgBBall(0.036,hemC,0.40,1.00,1.10),0.138*bk,-0.208,0);
  put('chest',wgBBall(0.026,A,0.42,0.86,0.92),0.144*bk,-0.208,0);
  put('chest',wgBBall(0.010,cuff,0.40,0.80,0.80),0.150*bk,-0.208,0);

  /* ④ 开衩短打：袍长 / 外扩按 hem，六侠下身剪影不同 */
  const rp=[[-0.190*hm,0.178*bk,0.240*bk],[-0.080*hm,0.162*bk,0.216*bk],
            [ 0.100,    0.140*bk,0.185*bk]];
  const cuts=[[-0.82,0.82],[Math.PI/2-0.70,Math.PI/2+0.70],
              [Math.PI-0.82,Math.PI+0.82],[Math.PI*1.5-0.70,Math.PI*1.5+0.70]];
  for(const c of cuts){
    const pm=put('pelvis',wgBMesh(rp,soft?5:7,R,false,c[0],c[1]));
    if(pm) wgBOutline(pm,1.028);          /* v6：袍摆勾边，剪影从背景里立起来 */
    put('pelvis',wgBMesh([[-0.193*hm,0.180*bk,0.242*bk],[-0.186*hm,0.178*bk,0.240*bk]],
                         soft?4:6,hemC,false,c[0],c[1]));
    /* v4.8 P2-8：开衩两侧 0.040 弧度 ≈ 0.009 宽的暗同色滚边，收住切片生硬边缘。
       极窄扇面，不是布片；用 shade 而非 cuff，避免 v4.7 翻边那种提亮。 */
    if(!soft){
      const ep=rp.map(q=>[q[0],q[1]*1.008,q[2]*1.008]);
      put('pelvis',wgBMesh(ep,3,shade,false,c[0],c[0]+0.040));
      put('pelvis',wgBMesh(ep,3,shade,false,c[1]-0.040,c[1]));
    }
  }

  /* ⑤ 头 v6：从「光滑椭球 + 两道横线」升级为有骨点的写意水墨脸。
     全部深墨同族（FACE → FACE2 → FACE3 只差半阶），禁任何浅色面片；
     五官 x ≥ 0.142（脸表面 0.144），埋进去就会变回无脸木偶。
     正面贴头体积一律 y ≥ 0.300，避开眼位（v4.6 墨镜眼教训）。 */
  const FACE3 = new THREE.Color(INK).lerp(new THREE.Color(T),0.17).getHex();
  /* v6.1：眼窝从近黑 0.55×INK 改「比脸暗一档的淡墨」，
     否则两只等长黑横条又读回 v4.6 的墨镜眼。 */
  const SOCKET= new THREE.Color(INK).lerp(new THREE.Color(T),0.04).getHex();
  /* 颈：补上头与躯干之间的过渡（旧版头直接插在肩上） */
  put('neck',wgBCyl(0.058,0.072,0.100,FACE,10),0,0.098,0);
  if(!soft) put('neck',wgBRing(0.068,0.005,shade),0,0.030,0);

  const head=put('neck',wgBBall(0.150,FACE,0.96,1.10,0.94),0,0.205,0);
  if(head) wgBOutline(head,1.045);
  put('neck',wgBBall(0.088,FACE,0.84,0.72,0.74),0.030,0.128,0);      // 下颌
  /* v6.2：任何沿 z 的扁椭在正面都会投影成横杠 —— v6.1 的眉弓 / 眼窝 /
     颧骨 / 耳廓叠出四条平行横杠，读成「闭眼佛脸」；凸起的鼻梁圆管在
     Toon 下法线朝光，直接变白三角。五官改纯「贴面细墨线 + 点瞳」，
     不叠任何有受光面的实体小片（法线朝向比色值更决定明度，v4.7 起的老坑）。 */
  /* v6.3：眼窝小球（沿 z 有厚度）与上眼睑线叠成「= 号眼」，
     鼻梁长墨线在正面成「十字脸」。写意脸一律一笔一结构，只删不加。 */
  for(const sgn of [1,-1]){
    put('neck',wgBStroke([
      [0.144,0.250,0.032*sgn],[0.147,0.255,0.058*sgn],[0.144,0.259,0.086*sgn]
    ],0.0024,EYELINE,10));                                    // 眉：一笔上扬
    put('neck',wgBStroke([
      [0.147,0.221,0.028*sgn],[0.152,0.229,0.056*sgn],[0.150,0.236,0.086*sgn]
    ],0.0032,BROW,12));                                      // 眼：一笔凤眼尾上挑
    put('neck',wgBBall(0.0042,BROW),0.153,0.227,0.050*sgn);  // 瞳：一点墨
    put('neck',wgBStroke([
      [0.000,0.226,0.136*sgn],[0.010,0.208,0.143*sgn],[0.000,0.186,0.136*sgn]
    ],0.0030,shade,10));                                     // 耳廓：一笔墨线
  }
  put('neck',wgBBall(0.0045,SOCKET,0.80,0.62,1.00),0.151,0.184,0);          // 鼻尖一点
  put('neck',wgBStroke([[0.147,0.163,-0.018],[0.150,0.161,0],[0.147,0.163,0.018]],0.0020,EYELINE,10));

  /* 后发 / 发际 / 鬓角：用「发际一笔 + 鬓角两束 + 后脑分束发丝」替掉
     一整块黑板与额前两颗对称球（v5.2 米老鼠耳朵教训）。 */
  put('neck',wgBBall(1,HAIR,0.058,0.152,0.116),-0.112,0.212,0);
  /* v6.1：整条横贯额头的粗弧读成「一字眉 / 紧箍咒」（v4 同坑）。
     改三段不连续碎笔、抬高到发际、线径 0.011→0.007；
     x 按椭圆表面解（y=0.330 时 x≈0.094，y=0.316 时 x≈0.107），不浮成头箍。 */
  for(const seg3 of [
    [[0.098,0.330,-0.086],[0.104,0.324,-0.058],[0.108,0.322,-0.034]],
    [[0.111,0.318,-0.020],[0.113,0.316,0],[0.111,0.318,0.020]],
    [[0.108,0.322,0.034],[0.104,0.324,0.058],[0.098,0.330,0.086]]
  ]) put('neck',wgBStroke(seg3,0.007,HAIR,10));
  /* 鬓角退到耳后侧轮廓（x 0.10→0.05），正面不再落在脸颊上像划痕 */
  for(const sgn of [1,-1]){
    put('neck',wgBStroke([
      [0.048,0.292,0.132*sgn],[0.030,0.246,0.140*sgn],[0.010,0.196,0.138*sgn]
    ],0.008,HAIR,12));
  }
  {
    const nd = soft?3:6;
    for(let k=0;k<nd;k++){
      const t = nd===1?0.5:k/(nd-1), zz=(t-0.5)*0.180;
      put('neck',wgBStroke([
        [-0.104,0.300,zz*0.62],[-0.140,0.206,zz],[-0.132,0.118,zz*1.06],
        [-0.118,0.070,zz*1.18]
      ],0.0088,HAIR,16));
    }
  }

  /* ⑥ 六套头饰 v6：剪影差异保留，补冠檐 / 编束 / 簪首 / 巾纹等可读细节。
     一律贴头实体或细墨线，不做零厚度飘带、不做眼位贴头大球。 */
  if(S.hair==='loose'){                 // 墨客：散发 + 后脑朱砂束带
    put('neck',wgBBall(1,HAIR,0.062,0.150,0.112),-0.132,0.100,0);
    put('neck',hairBand(0.300,0.014,A),0,0,0);
    if(!soft){
      put('neck',wgBBall(0.014,A,0.70,0.85,0.85),-0.150,0.294,0);  // v6.3：退到后脑，正面不读成「耳上红花」
      for(const sgn of [1,-1])
        put('neck',wgBStroke([[-0.146,0.286,0.028*sgn],[-0.158,0.232,0.052*sgn],
                              [-0.150,0.168,0.070*sgn]],0.006,HAIR,10));
    }
  } else if(S.hair==='topknot'){        // 白珪：高冠 + 斜玉簪 + 冠檐 + 冠顶朱砂
    put('neck',wgBBall(0.078,HAIR),-0.016,0.386,0);
    if(!soft) put('neck',wgBRing(0.078,0.008,shade),-0.016,0.386,0);
    put('neck',hairBand(0.306,0.012,A),0,0,0);
    const pin=new THREE.Mesh(new THREE.CylinderGeometry(0.010,0.010,0.25,6),wgBMat(T));
    pin.rotation.z=Math.PI/2-0.34; pin.frustumCulled=false;
    put('neck',pin,-0.016,0.386,0);
    if(!soft){
      put('neck',wgBBall(0.013,T,0.85,1.00,0.85),0.100,0.348,0);
      put('neck',wgBBall(0.010,A),-0.100,0.420,0);
    }
  } else if(S.hair==='tail'){           // 沈弦：束发根 + 斜刘海 + 两束发尾
    put('neck',wgBBall(1,HAIR,0.058,0.164,0.094),-0.140,0.086,0);
    put('neck',wgBBall(0.062,HAIR,0.90,0.62,0.94),-0.018,0.360,0);
    put('neck',hairBand(0.302,0.014,A),0,0,0);
    put('neck',wgBBall(1,HAIR,0.018,0.030,0.070),0.100,0.328,0.034);
    if(!soft){
      for(const zz of [-0.022,0.022])
        put('neck',wgBStroke([[-0.030,0.372,zz],[-0.070,0.300,zz*1.8],
                              [-0.086,0.220,zz*2.2]],0.007,HAIR,12));
    }
  } else if(S.hair==='wrap'){           // 聂七：包头巾 + 巾缘 + 侧结 + 巾纹
    const cap=new THREE.Mesh(
      new THREE.SphereGeometry(0.146,14,8,0,Math.PI*2,0,Math.PI*0.55),wgBMat(R));
    cap.frustumCulled=false;
    put('neck',cap,0,0.205,0);
    put('neck',hairBand(0.282,0.020,A),0,0,0);
    put('neck',wgBBall(1,R,0.018,0.030,0.092),0.108,0.320,0);
    put('neck',wgBBall(0.032,T),-0.138,0.262,0.098);
    if(!soft){
      put('neck',wgBStroke([[0.118,0.286,-0.090],[0.130,0.270,0],
                            [0.118,0.286,0.090]],0.005,shade,14));
      put('neck',wgBStroke([[0.120,0.312,-0.080],[0.134,0.298,0],
                            [0.120,0.312,0.080]],0.004,shade,14));
      put('neck',wgBBall(1,R,0.014,0.030,0.026),-0.150,0.292,0.104);
      put('neck',wgBBall(1,R,0.014,0.026,0.024),-0.156,0.236,0.106);
    }
  } else if(S.hair==='bald'){           // 铁山：短发 + 后脑宽束带 + 鬓角
    put('neck',hairBand(0.288,0.026,A),0,0,0);
    put('neck',wgBBall(1,HAIR,0.036,0.026,0.110),-0.070,0.320,0);
    if(!soft){
      for(const sgn of [1,-1])
        put('neck',wgBStroke([[0.090,0.306,0.104*sgn],[0.102,0.282,0.122*sgn]],0.006,HAIR,8));
    }
  } else if(S.hair==='buns'){           // 苏烟：双环髻 + 双簪 + 髻上编束
    for(const sgn of [1,-1]){
      put('neck',wgBBall(0.058,HAIR),-0.070,0.360,0.100*sgn);
      if(!soft) put('neck',wgBRing(0.052,0.006,shade),-0.070,0.360,0.100*sgn);
    }
    put('neck',hairBand(0.298,0.013,A),0,0,0);
    for(const zz of [0.096,-0.096]){
      const p=new THREE.Mesh(new THREE.CylinderGeometry(0.007,0.007,0.125,5),wgBMat(T));
      p.rotation.z=Math.PI/2; p.frustumCulled=false;
      put('neck',p,0.008,0.356,zz);
      if(!soft) put('neck',wgBBall(0.011,T,0.85,1.00,0.85),0.070,0.356,zz);
    }
  }

  /* ⑦ 双臂 v6：v5.3 已消掉肩骨上的方板袖（圆筒正面恒为矩形）。
     本版补上臂侧缝 / 袖口放射褶 / 轮廓勾边，手从三颗球升级为掌 + 四指 + 拇指。
     手坐标一格不动，握兵器不脱手。 */
  const plateCol=new THREE.Color(R).lerp(new THREE.Color(T),0.12).getHex();
  const cuffW = 0.078*sl;
  for(const s of ['R','L']){
    const sh='sh'+s, el='el'+s;
    put(sh,wgBBall(0.090*bk,S.shoulder==='plate'?plateCol:R,1.00,0.84,1.00),0,-0.014,0);
    put(sh,wgBCyl(0.086*bk,0.062*bk,0.32,R,14));
    if(!soft){
      put(sh,wgBRing(0.072*bk,0.003,shade),0,-0.170,0);
      put(sh,wgBStroke([[0.076*bk,-0.030,0.020],[0.070*bk,-0.160,0.026],
                        [0.062*bk,-0.290,0.020]],0.0042,shade,12));
    }
    put(el,wgBCyl(0.060*bk,0.045*bk,0.32,R,12));
    const bell=put(el,wgBCyl(0.060,0.076,0.140,R,14),0,-0.060,0);
    if(bell) wgBOutline(bell,1.035);
    const lip=put(el,wgBCyl(0.076,cuffW,0.040,R,14),0,-0.200,0);
    if(lip) wgBOutline(lip,1.035);
    put(el,wgBRing(cuffW,0.004,hemC),0,-0.238,0);
    if(!soft){
      for(const aa of [0.5,2.1,3.8,5.4])
        put(el,wgBStroke([
          [Math.cos(aa)*0.062,-0.075,Math.sin(aa)*0.062],
          [Math.cos(aa)*0.072,-0.160,Math.sin(aa)*0.072],
          [Math.cos(aa)*cuffW,-0.232,Math.sin(aa)*cuffW]
        ],0.0035,shade,10));
    }
    put(el,wgBCyl(0.058*bk,0.055*bk,0.075,shade,10),0,-0.245,0);
    put(el,wgBCyl(0.044,0.044,0.058,HAND,10),0,-0.300,0);
    put(el,wgBBall(0.046,HAND,0.82,0.92,0.86),0,-0.350,0);
    {
      const nf = soft?2:4;
      for(let k=0;k<nf;k++){
        const zz = nf===2 ? (k-0.5)*0.022 : (k-1.5)*0.014;
        const len = 0.046 + ((k===1||k===2)?0.008:0);
        const fg=new THREE.Mesh(new THREE.CylinderGeometry(0.0085,0.0065,len,6),wgBMat(HAND));
        fg.rotation.z=(k-(nf-1)/2)*0.05; fg.frustumCulled=false;
        put(el,fg,0.006,-0.383,zz);
      }
    }
    put(el,wgBBall(0.014,HAND,0.80,1.10,0.70),0.026,-0.352,0.030);
    if(soft) put(el,wgBBall(0.030,HAND,0.76,0.60,0.86),0.004,-0.380,0);
  }

  /* ⑧ 双腿 v6：锥裤 + 膝褶 + 侧缝墨线 + 布靴勾边与鞋面绑带 */
  for(const s of ['R','L']){
    const hp='hp'+s, kn='kn'+s;
    put(hp,wgBCyl(0.104*bk,0.080*bk,0.46,R,12));
    put(kn,wgBCyl(0.080*bk,0.052*bk,0.44,R,12));
    put(kn,wgBBall(0.088*bk,R,0.95,0.62,1.00),0,-0.030,0);
    if(!soft){
      put(kn,wgBRing(0.070*bk,0.004,shade),0,-0.062,0);
      put(kn,wgBRing(0.062*bk,0.004,shade),0,-0.190,0);
      put(kn,wgBRing(0.056*bk,0.004,light),0,-0.286,0);
      put(hp,wgBStroke([[0.098*bk,-0.020,0],[0.090*bk,-0.220,0],
                        [0.080*bk,-0.440,0]],0.0040,shade,12));
      put(kn,wgBStroke([[0.078*bk,-0.020,0],[0.064*bk,-0.200,0],
                        [0.052*bk,-0.400,0]],0.0038,shade,12));
    }
    put(kn,wgBCyl(0.058*bk,0.056*bk,0.070,cuff,10),0,-0.360,0);
    const boot=put(kn,wgBCyl(0.072,0.084,0.105,BOOT,8),0.020,-0.435,0);
    if(boot) wgBOutline(boot,1.035);
    put(kn,wgBBall(0.068,BOOT,1.40,0.48,0.90),0.078,-0.520,0);
    put(kn,wgBRing(0.072,0.007,cuff),0.020,-0.432,0);
    put(kn,wgBBall(0.070,hemC,1.42,0.16,0.92),0.078,-0.548,0);
    if(!soft){
      put(kn,wgBStroke([[0.092,-0.462,-0.040],[0.104,-0.470,0],
                        [0.092,-0.462,0.040]],0.004,hemC,10));
      put(kn,wgBStroke([[0.098,-0.494,-0.042],[0.110,-0.502,0],
                        [0.098,-0.494,0.042]],0.004,hemC,10));
    }
  }

}

// ---------- Blender 骨骼替身 ----------
function wgBuildBlenderAvatar(charId, isPlayer){
  if (!WG_RIG || !WG_RIG.chars || !WG_RIG.chars[charId]) return null;
  const data = WG_RIG.chars[charId];
  const root = new THREE.Group();
  const B = {};
  let _v30p = null;   // v30：精修返回的挂件/布片引用（函数作用域，return 处可见）
  // 骨骼（用 THREE.Bone 而非 Object3D：蒙皮角色的 SkinnedMesh/Skeleton 需要真正的 Bone；
  // Bone 继承 Object3D，旧刚性角色的挂点/旋转逻辑完全不受影响）
  for (const b of WG_RIG.bones){
    const o = new THREE.Bone();
    o.position.set(b.pos[0], b.pos[1], b.pos[2]);
    o.name = b.name;
    B[b.name] = o;
  }
  for (const b of WG_RIG.bones){
    if (b.parent) B[b.parent].add(B[b.name]); else root.add(B[b.name]);
  }
  // 身体：v2 贴身实体体态（默认）/ 旧刚性或蒙皮部件（?body=old 回退）
  const softGL = !!(typeof WORLD !== 'undefined' && WORLD.softGL);
  if (WG_BODY_V2 && typeof wgBuildBodyV2 === 'function'){
    wgBuildBodyV2(B, charId, softGL);
  } else if (data.skinned && data.meshes && data.meshes.length){
    wgBuildSkinnedBody(root, B, data.meshes);
  } else {
    for (const p of data.parts){ const m = wgMeshFromPart(p); if (m) B[p.bone].add(m); }
    /* v29：在 P3 原部件之上精修（收腰 / 交领 / 腰带 / 发髻 / 袖口），不换模型、不动骨架。 */
    if (WG_V29_POLISH && typeof wgPolishRigBody === 'function') _v30p = wgPolishRigBody(B, charId, softGL);
  }
  // 武器（独立资产，挂到手骨 weapon）
  const wt = data.weapon;
  let bowArrow = null;
  if (wt && wt !== 'none'){
    if (wt === 'bow'){
      // 弓：用程序化几何重建（弓身 C 形建在 YZ 平面 → 正对沿前向的镜头，不再细杆），并带一支拉弓时出现的箭。
      // Blender rig 的弓部件法线=Z，侧对镜头会变成细杆，故替换。
      const bw = wgBuildBow();
      B.weapon.add(bw);
      bowArrow = bw.userData.arrow;
    } else if (WG_RIG.weapons && WG_RIG.weapons[wt]){
      for (const p of WG_RIG.weapons[wt]){
        /* v4.9：katana 的 #8a8477 是剑镡护手（0.17×0.03 横向小条），
           Toon 下读成手边一块白色小方块 = 白手套感。
           只压这一档为深墨铜 #5a5449；剑刃 #3a3a40 长条与弓/伞/棍配色全不动。 */
        const src = (wt === 'katana' && String(p.color).toLowerCase() === '#8a8477')
                  ? Object.assign({}, p, { color:'#5a5449' }) : p;
        const m = wgMeshFromPart(src); if (m) B.weapon.add(m);
      }
    }
  }
  wgScaleWeaponBone(B, wt);   // 伞等偏小武器放大（弓在 wgBuildBow 内已放大）
  return { root, B, cid: charId, weaponType: wt, accent: new THREE.Color(data.accent).getHex(), blender: true, bowArrow: bowArrow,
           charm: _v30p && _v30p.charm, cloth: _v30p && _v30p.cloth };
}

// 偏小武器放大：弓/伞在玩家反馈里偏小，按比例放大武器骨（仅作用于该角色武器，不影响肢体）。
// 弓已在 wgBuildBow 内放大 1.75x；这里只处理来自 rig 部件的伞（统一 1.35x）。
// **只做等比缩放，不对任何部件单独加粗**——伞杆原设计 0.04 径 / 伞面 1.24 径 ≈ 1:31，
// 之前为了让"细杆可见"把杆 ×3.2，结果像铁棍，违反比例（玩家反馈"伞柄太粗了"）。
function wgScaleWeaponBone(B, wt){
  if (!B || !B.weapon) return;
  if (wt === 'umbrella'){ B.weapon.scale.set(1.35, 1.35, 1.35); }
}

// ---------- 程序化简笔回退（同骨骼命名/坐标约定） ----------
function wgLimb(len, rad, col){
  const g = new THREE.BoxGeometry(rad*2, len, rad*2); g.translate(0, -len/2, 0);
  const m = new THREE.Mesh(g, wgInkMat(col));
  const o = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color:0x0b0b0c, side:THREE.BackSide }));
  o.scale.set(1.10,1.10,1.10); m.add(o); return m;
}
function wgBuildAvatarProc(ink, isPlayer, f){
  const root = new THREE.Group(); const B = {};
  const pelvis = new THREE.Object3D(); pelvis.position.y = 0.92; root.add(pelvis); B.pelvis = pelvis;
  const chest = new THREE.Object3D(); chest.position.y = 0.30; pelvis.add(chest); B.chest = chest;
  chest.add(wgLimb(0.46, 0.14, ink));
  const neck = new THREE.Object3D(); neck.position.y = 0.42; chest.add(neck); B.neck = neck;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.165, 16, 12), wgInkMat(ink)); head.position.y = 0.16; neck.add(head);
  function arm(z){ const sh=new THREE.Object3D(); sh.position.set(0,0.36,z); chest.add(sh);
    sh.add(wgLimb(0.32,0.055,ink)); const el=new THREE.Object3D(); el.position.y=-0.32; sh.add(el);
    el.add(wgLimb(0.32,0.05,ink)); return {sh,el}; }
  const aR=arm(0.20), aL=arm(-0.20); B.shR=aR.sh; B.elR=aR.el; B.shL=aL.sh; B.elL=aL.el;
  function leg(z){ const hp=new THREE.Object3D(); hp.position.set(0,0,z); pelvis.add(hp);
    hp.add(wgLimb(0.46,0.07,ink)); const kn=new THREE.Object3D(); kn.position.y=-0.46; hp.add(kn);
    kn.add(wgLimb(0.46,0.06,ink)); return {hp,kn}; }
  const lR=leg(0.12), lL=leg(-0.12); B.hpR=lR.hp; B.knR=lR.kn; B.hpL=lL.hp; B.knL=lL.kn;
  const wm = new THREE.Object3D(); wm.position.y=-0.32; aR.el.add(wm); B.weapon = wm;
  // 回退武器
  const wt = WG_WEAPON_MAP[(f && f.char && f.char.weapon) || 'none'] || 'none';
  let bowArrow = null;
  if (wt !== 'none'){ const bw = wgBuildWeaponProc(wt); if (wt === 'bow') bw.scale.set(1.75,1.75,1.75); else if (wt === 'umbrella') bw.scale.set(1.35,1.35,1.35); wm.add(bw); if (bw.userData && bw.userData.arrow) bowArrow = bw.userData.arrow; }
  root.traverse(o=>{ if(o.isMesh){ o.castShadow=false; o.receiveShadow=false; } });
  return { root, B, cid: f && f.char ? f.char.id : null, weaponType: wt, accent: WG_ACCENT_DEFAULT, blender: false, bowArrow };
}
function wgBuildWeaponProc(type){
  const g = new THREE.Group();
  if (type==='katana'){ const b=new THREE.Mesh(new THREE.BoxGeometry(0.028,0.8,0.01), wgInkMat(0x3a3a40)); b.position.y=0.45; g.add(b);
    const gd=new THREE.Mesh(new THREE.BoxGeometry(0.16,0.03,0.03), wgInkMat(0x8a8477)); gd.position.y=0.06; g.add(gd); }
  else if (type==='staff'){ g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.04,0.04,1.5,8), wgInkMat(0x5a3a24))); }
  else if (type==='bow'){
    const grp = new THREE.Group();
    const R = 0.34, tube = 0.05;
    // 弓臂放进 arcG：最终落在 YZ 平面（法线=角色前向 X）。相机沿前向看 → 弓面正对镜头，不会变细杆。
    const arcG = new THREE.Group();
    const limb = new THREE.Mesh(new THREE.TorusGeometry(R, tube, 12, 48, Math.PI*1.18), wgInkMat(0x4a2f1c));
    limb.rotation.z = -Math.PI*0.09;            // XY 内居中于正上方，开口朝下、两端对称
    arcG.add(limb);
    const tipX = R*Math.cos(Math.PI*0.09);      // 两端在弓弧内的水平(X)坐标
    const tipY = -R*Math.sin(Math.PI*0.09);     // 两端 Y 坐标
    const str = new THREE.Mesh(new THREE.CylinderGeometry(0.008,0.008, tipX*2, 6), wgInkMat(0xd9cfb2));
    str.rotation.z = Math.PI/2; str.position.set(0, tipY, 0);   // 弦连接两端（弧内沿 X）
    arcG.add(str);
    arcG.rotation.y = Math.PI/2;                // 弓弧从 XY 转到 YZ（法线 X）
    arcG.position.y = 0.20;                     // 握把（弧底）抬到手部高度
    grp.add(arcG);
    // 箭（仅拉弓时出现）：沿 +X（朝对手）细杆 + 箭头 + 尾羽，置于握把高度
    const arrow = new THREE.Group();
    const sha = new THREE.Mesh(new THREE.CylinderGeometry(0.015,0.015,0.9,8), wgInkMat(0x6b4a2a));
    sha.rotation.z = Math.PI/2; sha.position.x = 0.40;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.04,0.14,10), wgInkMat(0x33323a));
    tip.rotation.z = -Math.PI/2; tip.position.x = 0.90;
    const fletch = new THREE.Mesh(new THREE.ConeGeometry(0.034,0.12,6), wgInkMat(0xb23a2a));
    fletch.rotation.z = Math.PI/2; fletch.position.x = -0.05;
    arrow.add(sha); arrow.add(tip); arrow.add(fletch);
    arrow.visible = false;
    arrow.position.y = -0.05;                    // 箭置于握把高度，沿前向贯穿弓身
    grp.add(arrow);
    grp.userData.arrow = arrow;
    grp.name = 'WG_BOW_P3';
    return grp;
  }
  else if (type==='dart'){ g.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.09), wgInkMat(0x3a3a40))); }
  else if (type==='umbrella'){ g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.02,0.02,0.95,6), wgInkMat(0x5a3a24)));
    const c=new THREE.Mesh(new THREE.ConeGeometry(0.44,0.24,14), wgInkMat(0x6a2b2b)); c.position.y=0.5; g.add(c); }
  return g;
}

/* 3D 姿态标量：直接复用原 2D poseOf 的最终标量（poseOf 已写回 f._sc），
   保证 3D 动作与原来 2D 完全同源，不再另算一套导致"不匹配/僵硬"。 */
function wgPoseScalars(f, T, dt){
  if (typeof poseOf === 'function'){ try { poseOf(f, T, dt); } catch(_){ } }
  const s = f._sc || {};
  const spd = Math.hypot(f.vel.x, f.vel.z);
  const moving = spd > 0.5;
  const runAmp = Math.min(1, spd / (CFG.moveSpeed || 4.2));
  const rp = f.runPhase || 0;
  const legSwing = (moving && !(s.tuck > 0.15)) ? Math.sin(rp*2) * runAmp : 0;
  return {
    crouch: s.crouch||0, lean: s.lean||0, twist: s.twist||0, arch: s.arch||0,
    headTilt: s.headTilt||0, kick: s.kick||0, tuck: s.tuck||0, knee: s.knee||0,
    armUp: s.armUp||0, lay: s.lay||0, armF: s.armF||0, armB: s.armB||0,
    ebF: (s.ebF==null?0.9:s.ebF), ebB: (s.ebB==null?0.9:s.ebB),
    bob: Math.sin(T*2.4 + (f===P?0:1.3)) * 0.012 * (moving ? 0.2 : 1),
    moving, runAmp, legSwing
  };
}

/* ---------- 关节 FK：让 3D 骨骼逐节指向 poseOf 输出的 J 关节 3D 坐标，
   动作与朝向和原来 2D 完全一致（解决"僵硬 / 朝向不对"）。 ---------- */
const QID = new THREE.Quaternion();
const _RD_UP = new THREE.Vector3(0, 1, 0);
const _RD_DN = new THREE.Vector3(0, -1, 0);
const _vT = new THREE.Vector3();
const _qI = new THREE.Quaternion();
const _qT = new THREE.Quaternion();
const _QW = {};
let _ALPHA = 1;
function _aim(bone, key, rd, dx, dy, dz, parentWQ){
  _vT.set(dx, dy, dz);
  if (_vT.lengthSq() < 1e-9) _vT.copy(rd);
  _qI.copy(parentWQ).invert();
  _vT.applyQuaternion(_qI);
  if (_vT.lengthSq() < 1e-9) _vT.copy(rd);
  _vT.normalize();
  _qT.setFromUnitVectors(rd, _vT);
  if (_ALPHA >= 1) bone.quaternion.copy(_qT);
  else bone.quaternion.slerp(_qT, _ALPHA);      // 平滑过渡，动作更流畅
  let w = _QW[key] || (_QW[key] = new THREE.Quaternion());
  w.copy(parentWQ).multiply(bone.quaternion);   // 世界旋转供子骨（用平滑后的局部）
  return w;
}
// 弓：每招瞄准朝向（恒竖基底 + 仅绕 X 俯仰 / Y 转向，杜绝滚转 → 弓身不歪斜）
// 与 poseOf 的招式分支同源：穿云举弓朝天、俯射压弓朝下、侧弓横送、回马拧身回头……
// p = 俯仰（正=弓口朝上/瞄高，负=朝下），y = 转向（正=向左回身，负=向右），单位弧度。
const WG_BOW_AIM = {
  j1:{p:-0.18, y:0.00},      // 腰射：压低平射、腰侧快抽
  j2:{p:0.06, y:0.55},      // 侧弓：拧身侧送、弓横在身侧
  j3:{p:0.14, y:0.00},      // 重射：开步沉桩、后仰满弓（身法为主）
  normal:{p:1.05, y:0.00},   // 穿云箭：举弓过顶仰射
  risk:{p:1.35, y:0.00},     // 箭雨：仰天拉满、五矢散射
  airj:{p:-0.85, y:0.00},    // 坠星射：凌空朝斜下方
  slam:{p:-1.18, y:0.00},    // 俯射：压弓朝下、一箭贯地
  counter:{p:0.16, y:1.45},  // 回马箭：拧身背对、弓随身转回身一箭
  chase:{p:-0.10, y:0.00},   // 追星：趋步追射、腰抽即放
  ult:{p:0.32, y:0.00}       // 贯日：满月硬拉、强力平射微上扬
};
function wgBowAimLocal(f){
  const k = f && f.attack && f.attack.def ? f.attack.def.key : null;
  const a = (k && WG_BOW_AIM[k]) || {p:0, y:0};
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(a.p, a.y, 0, 'YXZ'));
}

function wgApplyJ(av, J, f){
  const B = av.B;
  if (!J || !J.hip || !J.chest || !J.neck || !J.head ||
      !J.shF || !J.elF || !J.haF || !J.shB || !J.elB || !J.haB ||
      !J.knF || !J.ftF || !J.knB || !J.ftB) return false;
  const H = J.hip;
  const qP = _aim(B.pelvis, 'pelvis', _RD_UP, J.chest[0]-H[0], J.chest[1]-H[1], J.chest[2]-H[2], QID);
  const qC = _aim(B.chest,  'chest',  _RD_UP, J.neck[0]-J.chest[0], J.neck[1]-J.chest[1], J.neck[2]-J.chest[2], qP);
  _aim(B.neck, 'neck', _RD_UP, J.head[0]-J.neck[0], J.head[1]-J.neck[1], J.head[2]-J.neck[2], qC);
  // 手臂（F→右 / B→左）
  const qShR = _aim(B.shR, 'shR', _RD_DN, J.elF[0]-J.shF[0], J.elF[1]-J.shF[1], J.elF[2]-J.shF[2], qC);
  const qElR = _aim(B.elR, 'elR', _RD_DN, J.haF[0]-J.elF[0], J.haF[1]-J.elF[1], J.haF[2]-J.elF[2], qShR);
  const qShL = _aim(B.shL, 'shL', _RD_DN, J.elB[0]-J.shB[0], J.elB[1]-J.shB[1], J.elB[2]-J.shB[2], qC);
  _aim(B.elL, 'elL', _RD_DN, J.haB[0]-J.elB[0], J.haB[1]-J.elB[1], J.haB[2]-J.elB[2], qShL);
  // 腿
  const qHpR = _aim(B.hpR, 'hpR', _RD_DN, J.knF[0]-H[0], J.knF[1]-H[1], J.knF[2]-H[2], qP);
  _aim(B.knR, 'knR', _RD_DN, J.ftF[0]-J.knF[0], J.ftF[1]-J.knF[1], J.ftF[2]-J.knF[2], qHpR);
  const qHpL = _aim(B.hpL, 'hpL', _RD_DN, J.knB[0]-H[0], J.knB[1]-H[1], J.knB[2]-H[2], qP);
  _aim(B.knL, 'knL', _RD_DN, J.ftB[0]-J.knB[0], J.ftB[1]-J.knB[1], J.ftB[2]-J.knB[2], qHpL);
  if (B.weapon){
    const wt = av.weaponType;
    if (wt === 'bow'){
      // 弓：恒正对相机（世界 +Z），俯仰绕世界 Z（让箭上下瞄）；不受角色朝向/手臂姿态影响，
      // 否则会被 root.rotation.y 带成"朝向对手"→ 侧面视角下变成细杆（用户报"弓箭缺失"）。
      const kk = (f && f.attack && f.attack.def) ? f.attack.def.key : null;
      const a = (kk && WG_BOW_AIM[kk]) || {p:0,y:0};
      if (av.blender){
        // 弓：世界朝向 = 角色 yaw（forward=+X）→ 弓面(YZ,法线X)正对沿前向的镜头，不再细杆；
        // 再叠加每招 aim（俯仰 p 绕局部 X / 偏航 y 绕局部 Y）。弓几何已建在 YZ 平面。
        const aim = wgBowAimLocal(f); // Euler(p,y,0,'YXZ')
        const qElInv = qElR.clone().invert();   // clone 避免破坏共享的世界旋转缓存
        B.weapon.quaternion.copy(qElInv).multiply(av.root.quaternion).multiply(aim);
      } else {
        // 弓：世界朝向 = 角色 yaw（forward=X），弓面落在 YZ 平面 → 正对沿前向的镜头，不再细杆；
        // 俯仰绕角色局部 Z（屏幕水平）让箭头上下瞄，不做大偏航。
        const qRoot = av.root.quaternion;
        const qElWorld = qRoot.clone().multiply(qP).multiply(qC).multiply(qShR).multiply(qElR);
        const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1), -a.p*0.6);
        B.weapon.quaternion.copy(qElWorld.invert().multiply(qRoot).multiply(qPitch));
      }
      // 箭：拉弓（弓招进行中）即显示；命中表 WG_BOW_AIM 覆盖全部弓招 key，避免依赖 def.total
      if (av.bowArrow){
        const atk = (f && f.attack && f.attack.def) ? f.attack : null;
        const drawing = !!(atk && WG_BOW_AIM[atk.def.key]);
        av.bowArrow.visible = drawing;
      }
    } else {
      const attacking = !!(f && f.attack);
      // 伞：定场或待机均竖立（大伞盖若随入场招式横甩会遮面）；棍：保持原逻辑（细杆，仅待机竖立）
      const upright = (wt === 'umbrella')
        ? (!attacking || (f && f._cinePose))
        : ((wt === 'staff') && !attacking);
      if (upright){
        // 竖立：取消整条手臂+躯干的世界旋转，只保留角色 root 朝向，使兵器在"角色坐标系"内竖直，
        // 不再受 cinematic 手臂姿态牵连而横倒（此前 qElR.invert() 只抵消肘部，定场镜头里伞近水平）。
        const qRoot = av.root.quaternion;
        const qElWorld = qRoot.clone().multiply(qP).multiply(qC).multiply(qShR).multiply(qElR);
        B.weapon.quaternion.copy(qElWorld.invert().multiply(qRoot));
        if (f && f._cinePose){
          // 电影定场：竖直基础上整体后仰（朝角色背向=远离相机），伞盖避开门面
          const qTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1), 0.9);
          B.weapon.quaternion.multiply(qTilt);
        } else {
          const yaw = av.root.rotation.y;
          const ox = Math.sin(yaw), oz = Math.cos(yaw);
          const qTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(oz, 0, -ox), 0.26);
          B.weapon.quaternion.multiply(qTilt);
        }
      } else {
        B.weapon.quaternion.copy(QID);   // 沿小臂（剑/镖/挥舞中的棍伞）
      }
    }
  }
  if (isFinite(H[1])) B.pelvis.position.y = H[1];   // 蹲/跳时骨盆高度跟随 J
  return true;
}
function wgNeutral(av){
  const B = av.B;
  for (const k in B){ if (B[k] && B[k].quaternion) B[k].quaternion.copy(QID); }
  B.pelvis.position.y = 0.92;
}

/* ---------- 挂件 / 飘带（10g 同源：读主源 accStep 推进的 f._acc） ----------
   每侠按 ACC_SPEC 在对应骨骼下挂若干条 ribbon；两片互相垂直的薄带交叉，
   任意机位都能看到「面」而不是细杆。顶点色从水墨本色渐变到末梢身份色。
   每帧用 accChain 的节点链重写顶点（不预烘焙、不缓存成贴图），
   所以出招、腾空、落地、受击、风力都会沿链一节节传到末梢。 */
function wgBuildAccessories(av){
  if (!WG_ACC_VISIBLE) return;
  if (!av || typeof ACC_SPEC === 'undefined') return;
  const spec = ACC_SPEC[av.cid] || ACC_SPEC.liu;
  const soft = (typeof fxSoft === 'function') && fxSoft();
  const list = [];
  for (const it of spec){
    const bone = av.B[it.bone];
    if (!bone) continue;
    const g = new THREE.Group();
    const back = (typeof accBack === 'function') ? accBack(it) : (it.bone === 'weapon' ? 0.03 : 0.17);
    g.position.set(it.anchor[0] - back, it.anchor[1], it.anchor[2]);
    // 头带/披帛给一点静止后倾，避免贴脸；棍/伞布条略偏后，不与兵器同面
    if (it.bone === 'neck') g.rotation.x = -0.16;
    else if (it.bone === 'chest') g.rotation.x = -0.10;
    else if (it.bone === 'weapon') g.rotation.x = 0.08;
    bone.add(g);
    const n = it.seg;
    const slices = soft ? 1 : 2;      // 软渲染（SwiftShader）只画一片，省一半 draw call
    const c0 = new THREE.Color(it.ink), c1 = new THREE.Color(it.tip);
    const meshes = [];
    for (let sl=0; sl<slices; sl++){
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array((n+1)*2*3);
      const col = new Float32Array((n+1)*2*3);
      const idx = [];
      for (let i=0;i<n;i++){ const a=i*2, b=a+1, c=a+2, d=a+3; idx.push(a,b,c, b,d,c); }
      for (let i=0;i<=n;i++){
        const cc = c0.clone().lerp(c1, Math.pow(i/n, 3.2));   // 彩只落在最末梢，主体保持墨色
        for (let v=0; v<2; v++){
          const o = (i*2+v)*3;
          col[o] = cc.r; col[o+1] = cc.g; col[o+2] = cc.b;
        }
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color',    new THREE.BufferAttribute(col, 3));
      geo.setIndex(idx);
      const mat = new THREE.MeshBasicMaterial({ vertexColors:true, side:THREE.DoubleSide,
        transparent:true, opacity: it.kind === 'cloth' ? 0.90 : 0.94, depthWrite:false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false; mesh.renderOrder = 2;
      g.add(mesh);
      meshes.push({ mesh:mesh, pos:pos, sl:sl });
    }
    list.push({ it:it, g:g, meshes:meshes, n:n });
  }
  av.acc = list;
}
function wgUpdateAccessories(av, f){
  if (!WG_ACC_VISIBLE) return;
  if (!av.acc || !av.acc.length || !f) return;
  for (const A of av.acc){
    const it = A.it, n = A.n;
    let chain;
    try { chain = accChain(f, it); } catch(_){ return; }
    for (const M of A.meshes){
      const P = M.pos;
      for (let i=0;i<=n;i++){
        const c = chain[i], u = c.u;
        // 收腰：根细 → 中段最宽 → 梢收，避免整条等宽读成「硬直矩形板」
        const taper = 0.52 + 0.62*Math.sin(u*Math.PI);
        const w = it.w*2.15*taper*(M.sl === 1 ? 0.72 : 1)*(it.kind === 'cloth' ? 1.12 : 1);
        // 链切线 → 第二片的宽度轴（与第一片正交，保证交叉成面）
        const p0 = chain[Math.max(0,i-1)], p1 = chain[Math.min(n,i+1)];
        let tx = p1.x-p0.x, ty = p1.y-p0.y;
        const tl = Math.hypot(tx,ty) || 1; tx/=tl; ty/=tl;
        let ux=0, uy=0, uz=1;
        // 第一片沿链轻微翻卷，布面有卷边而不是一块平板
        const tw = Math.sin(u*3.1 + c.x*2.0)*0.34;
        ux = Math.sin(tw); uz = Math.cos(tw);
        if (M.sl === 1){ ux=ty; uy=-tx; uz=0; const l=Math.hypot(ux,uy)||1; ux/=l; uy/=l; }
        const o = i*6, o2 = o+3;
        P[o]   = c.x-ux*w*0.5; P[o+1] = c.y-uy*w*0.5; P[o+2] = c.z-uz*w*0.5;
        P[o2]  = c.x+ux*w*0.5; P[o2+1] = c.y+uy*w*0.5; P[o2+2] = c.z+uz*w*0.5;
      }
      M.mesh.geometry.attributes.position.needsUpdate = true;
    }
  }
}

function wgMakeAvatar(f, isPlayer){
  let av = null;
  if (WG_RIG && WG_RIG.chars && WG_RIG.chars[f.char.id]){   // Blender 程序化水墨骨骼
    av = wgBuildBlenderAvatar(f.char.id, isPlayer);
  }
  if (!av) av = wgBuildAvatarProc(isPlayer ? 0x14110d : 0x1b1813, isPlayer, f);
  if (typeof wgBuildAccessories === 'function') wgBuildAccessories(av);
  return av;
}

function wgSyncAvatars(dt){
  if (!WORLD.ready || !WORLD.on) return;
  if (WG_V20_LEGACY){ try { if (typeof SET !== 'undefined' && SET.spriteHero !== false) SET.spriteHero = false; } catch(e){} }
  if (typeof P === 'undefined' || !P || !E) return;
  // ?av3d=0 回退 2D 火柴人时，3D 替身必须一起隐藏，
  // 否则 2D 人物与 3D 人物叠成两层（挂件/兵器看起来重影）。
  const on = (typeof wgAvatarsOn === 'function') ? wgAvatarsOn() : true;
  if (!on){
    if (WG_AV) for (const k of ['P','E']){
      const av = WG_AV[k];
      if (av && av.root) av.root.visible = false;
      if (av && av.shadow) av.shadow.visible = false;
    }
    return;
  }
  try {
    if (!WG_AV) WG_AV = { P: null, E: null };
    syncAv(WG_AV, 'P', P, dt);
    syncAv(WG_AV, 'E', E, dt);
  } catch (e){ if (!WG_AV_ERR) WG_AV_ERR = String(e && e.stack || e); }
}
/* v53：接地影随画风换样式。原画风(-1)保持原本深墨影；六款 shader 各自
   给出颜色/浓淡/尺寸，避免同一枚深棕椭圆在所有画风下都突兀。读 WORLD.curStyle，
   逐帧更新（零额外 draw call，仍是原来那张 Mesh）。 */
const WG_V53_SHADOW_STYLES = {
  '-1': { c:0x29261f, o:1.00, s:1.00 },  // 原：与 v34 完全一致
  '0':  { c:0x4b4536, o:0.60, s:1.14 },  // 水墨：淡墨晕，略大更柔
  '1':  { c:0x5b564b, o:0.52, s:0.92 },  // 卡通：灰影小而实
  '2':  { c:0x302b24, o:0.66, s:0.96 },  // 浮世绘：平涂浓墨
  '3':  { c:0x35302a, o:0.72, s:0.80 },  // 像素：小方影
  '4':  { c:0x3a3226, o:0.58, s:1.06 },  // 油画：暖褐厚影
  '5':  { c:0x201e1a, o:0.36, s:0.86 }   // 线稿：几近无影
};
function wgV53ShadowStyle(){
  let st = -1;
  try { if (window.__WG_POST && typeof window.__WG_POST.style === 'number') st = window.__WG_POST.style; }
  catch(e){}
  if (st === -1){
    try { if (typeof WORLD !== 'undefined' && WORLD && typeof WORLD.curStyle === 'number') st = WORLD.curStyle; }
    catch(e){}
  }
  return WG_V53_SHADOW_STYLES[String(st)] || WG_V53_SHADOW_STYLES['-1'];
}

/* v70：所有画风统一固定四色 —— 防御黄 / 普攻白 / 平招蓝 / 险招红。
   闪避与大招不显示光环；骗招/无敌/受击不再另设颜色，避免引入第五种色。
   ?aurafixed=0 回退 v69 的逐画风配色。 */
const WG_AURA_FIXED_ON = (()=>{ try { return !/[?&]aurafixed=0/.test(location.search); } catch(_){ return true; } })();
const WG_AURA_STYLE_ON = (()=>{ try { return !/[?&]aurastyle=0/.test(location.search); } catch(_){ return true; } })();
/* 固定色表。未列出的槽位给中性值（实际会被隐藏，不会上屏）。 */
const WG_AURA_COLOR_FIXED = {
  guard:0xffd400,        /* 防御：黄 */
  light:0xffffff,        /* 普攻 J：白 */
  normal:0x2a7fd4,       /* 平招 K：蓝 */
  risk:0xe03024,         /* 险招 L：红 */
  counter:0xe03024, chase:0xe03024,
  ult:0xffffff, dodge:0xffffff, feint:0xffffff, inv:0xffffff,
  hurt:0xe03024, idle:0xffffff
};
/* v68：每款画风用截然不同的主色系，切画风一眼可辨。
   -1 原画风沿用 v66 原色；0 水墨暖褐墨 / 1 卡通明黄橙 / 2 浮世绘群青 /
   3 像素品红 / 4 油画赭石金 / 5 线稿纯黑灰。?aurastyle=0 可回退。 */
const WG_AURA_PALETTE = {
  '-1': { risk:0xe0482f, normal:0x4fc0e8, ult:0xe6b23c, feint:0x9a6ad0, inv:0xbfe8ff, hurt:0xc24630, guard:0x5bb8dc, dodge:0x9fb6c6, idle:0xcfc8b2 },
  '0':  { risk:0x5a3d24, normal:0x9a7d5c, ult:0x3a2818, feint:0x73553a, inv:0xbfae94, hurt:0x4a3020, guard:0xa88f70, dodge:0xb3a289, idle:0xc4b299 },
  '1':  { risk:0xff6a00, normal:0xffd400, ult:0xff2e00, feint:0xff90c8, inv:0xfff59a, hurt:0xd63c00, guard:0xffb300, dodge:0xffe08a, idle:0xffedb0 },
  '2':  { risk:0x113d8c, normal:0x2a7fd4, ult:0x00b0c8, feint:0x532a8a, inv:0x9fd8ef, hurt:0x0b2a6b, guard:0x3a6fb0, dodge:0x7ba6c8, idle:0xadc8dc },
  '3':  { risk:0xff007b, normal:0xd000ff, ult:0xff3000, feint:0x00e5ff, inv:0xff9ae0, hurt:0xff4d6d, guard:0x9b5cff, dodge:0xe000a0, idle:0xff9ce0 },
  '4':  { risk:0xc8642a, normal:0x3f7fb8, ult:0xe8b23c, feint:0x8a5a9e, inv:0xd8cfae, hurt:0xa8401e, guard:0x6f93b0, dodge:0xb9a888, idle:0xd9cfb4 },
  /* v69：线稿画面是黑白灰，黑灰光环会融进背景分不出来。九槽全改醒目彩色，
     仍按招式语义区分（朱红险 / 群青普 / 金黄绝 / 品紫骗 / 青白无敌…）。 */
  '5':  { risk:0xd8322a, normal:0x35c04a, ult:0xe8a820, feint:0xa040c8, inv:0x60d8e8, hurt:0xa82820, guard:0x2080c0, dodge:0x60a060, idle:0xa0b0a0 }
};
function wgAuraStyleIdx(){
  if (!WG_AURA_STYLE_ON) return -1;
  let st = -1;
  try { if (window.__WG_POST && typeof window.__WG_POST.style === 'number') st = window.__WG_POST.style; }
  catch(e){}
  return st;
}
function wgAuraColor(slot){
  if (WG_AURA_FIXED_ON){
    return typeof WG_AURA_COLOR_FIXED[slot] === 'number' ? WG_AURA_COLOR_FIXED[slot] : 0xffffff;
  }
  const pal = WG_AURA_PALETTE[String(wgAuraStyleIdx())] || WG_AURA_PALETTE['-1'];
  return typeof pal[slot] === 'number' ? pal[slot] : WG_AURA_PALETTE['-1'][slot];
}
/* v70：把当前两名角色的光环色写给着色器，使其在六款画风下都保住原色。
   下标 0 = 玩家，1 = 敌人；关闭的一方给 -2（不可能匹配的颜色）。 */
window.__wgAuraCols = [[-2,-2,-2], [-2,-2,-2]];
function wgAuraSetCol(which, col, visible){
  const c = which === 1 ? window.__wgAuraCols[1] : window.__wgAuraCols[0];
  if (!visible){ c[0] = -2; c[1] = -2; c[2] = -2; return; }
  c[0] = col.r; c[1] = col.g; c[2] = col.b;
}

/* v68：环线纹理也随画风变 —— 飞白 / 粗描边 / 套色波纹 / 方块点阵 / 厚涂油画 / 细线排线。
   纹理只有白色 alpha，颜色由 SpriteMaterial.color 乘上去；按画风缓存，切画风即时换图。 */
const WG_AURA_TEX = {};
function wgAuraTex(){
  const st = String(wgAuraStyleIdx());
  if (WG_AURA_TEX[st]) return WG_AURA_TEX[st];
  const c = wgCV(128, 256), g = c.getContext('2d');
  g.save(); g.translate(64, 128);
  g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#fff'; g.fillStyle = '#fff';
  const ring = (rx, ry, rot, alpha, lw, dash) => {
    g.save(); g.rotate(rot); g.globalAlpha = alpha; g.lineWidth = lw;
    if (dash) g.setLineDash(dash);
    g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); g.stroke();
    g.restore();
  };
  const arc = (rx, ry, s, e, alpha, lw) => {
    g.globalAlpha = alpha; g.lineWidth = lw;
    g.beginPath(); g.ellipse(0, 0, rx, ry, 0, s, e); g.stroke();
  };
  if (st === '-1'){
    // 原画风：v66 完整墨线环 + 回声弧 + 四段断笔
    ring(50, 106, 0, 0.92, 3.2, null);
    ring(45, 98, 0.03, 0.40, 1.6, [18, 12]);
    ring(54, 112, -0.035, 0.26, 1.4, [36, 20]);
    for (const s0 of [0.12, 1.62, 3.25, 4.78]) arc(50, 106, s0, s0 + 0.92, 0.66, 2.2);
  } else if (st === '0'){
    // 水墨：飞白断笔，粗细不匀 + 干笔细丝
    for (const [s, e, a, lw] of [[0.10,0.82,0.96,4.4],[1.00,1.55,0.70,2.6],[1.86,2.92,0.92,3.7],
                                  [3.10,3.58,0.58,2.0],[3.90,5.02,0.94,4.1],[5.22,6.14,0.74,2.9]])
      arc(50, 106, s, e, a, lw);
    for (const s of [0.32,1.20,2.24,3.34,4.42,5.52]) arc(47, 103, s, s + 0.24, 0.34, 0.9);
  } else if (st === '1'){
    // 卡通：粗黑描边 + 内亮线 + 环上圆点
    ring(50, 106, 0, 0.42, 9.0, null);
    ring(50, 106, 0, 1.00, 4.6, null);
    ring(44, 99, 0, 0.52, 2.0, null);
    for (let i = 0; i < 14; i++){
      const a = i * Math.PI * 2 / 14;
      g.globalAlpha = 0.92; g.beginPath(); g.arc(50 * Math.cos(a), 106 * Math.sin(a), 3.2, 0, Math.PI * 2); g.fill();
    }
  } else if (st === '2'){
    // 浮世绘：三重套色波纹 + 外扩潮线
    ring(50, 106, 0, 0.94, 3.6, null);
    ring(45.5, 101, 0.018, 0.56, 2.4, null);
    ring(54.5, 111, -0.022, 0.46, 2.0, null);
    for (let i = 0; i < 26; i++){
      const a = i * Math.PI * 2 / 26;
      g.globalAlpha = 0.58; g.lineWidth = 1.6;
      g.beginPath(); g.moveTo(56 * Math.cos(a), 113 * Math.sin(a));
      g.lineTo(60 * Math.cos(a + 0.045), 118 * Math.sin(a + 0.045)); g.stroke();
    }
  } else if (st === '3'){
    // 像素：方块点阵环（只走直角，不用曲线）
    for (let i = 0; i < 52; i++){
      const a = i * Math.PI * 2 / 52;
      g.globalAlpha = 0.90;
      g.fillRect(Math.round(50 * Math.cos(a) / 5) * 5 - 3, Math.round(106 * Math.sin(a) / 5) * 5 - 3, 6, 6);
    }
    for (let i = 0; i < 34; i++){
      const a = i * Math.PI * 2 / 34;
      g.globalAlpha = 0.48;
      g.fillRect(Math.round(44 * Math.cos(a) / 4) * 4 - 2, Math.round(98 * Math.sin(a) / 4) * 4 - 2, 4, 4);
    }
  } else if (st === '4'){
    // 油画：粗笔触堆叠的厚涂环
    for (const [a, lw] of [[0.88, 20], [0.50, 11], [0.24, 5]]) ring(50, 106, 0, a, lw, null);
    ring(46, 100, 0.015, 0.30, 9, null);
    for (const s of [0.6, 2.1, 3.7, 5.2]) arc(53, 109, s, s + 0.55, 0.32, 8);
  } else {
    // 线稿：v69.2 彩色保护已让环从黑白画面里跳出，线宽收细回细线笔触
    ring(50, 106, 0, 1.00, 1.4, null);
    ring(47, 102.5, 0, 0.55, 0.9, null);
    ring(53, 109.5, 0, 0.42, 0.8, null);
    for (let i = 0; i < 30; i++){
      const a = i * Math.PI * 2 / 30;
      const x = 54 * Math.cos(a), y = 112 * Math.sin(a);
      g.globalAlpha = 0.45; g.lineWidth = 0.8;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + 3.5 * Math.cos(a + 0.9), y + 6 * Math.sin(a + 0.9)); g.stroke();
    }
  }
  g.restore();
  WG_AURA_TEX[st] = wgDone(c);
  return WG_AURA_TEX[st];
}
// 轻量接地阴影：不开启昂贵的全场实时阴影，角色腾空时缩小变淡，落地仍有重量感。
function wgUpdateAvatarShadow(av, f){
  /* v34：旧影中心 alpha 0.72、整体 opacity 0.28，在宣纸底色上几乎看不见，
     人物像浮在地上。加浓 + 略放大 + 更贴地，?v34=0 回退到原淡影。 */
  const V34 = (typeof WG_V34_LOOK !== 'undefined') ? WG_V34_LOOK : true;
  if (!av.shadow){
    const c = wgCV(96, 96), g = c.getContext('2d');
    const rg = g.createRadialGradient(48, 48, 3, 48, 48, 46);
    rg.addColorStop(0, V34 ? 'rgba(255,255,255,0.90)' : 'rgba(255,255,255,0.72)');
    rg.addColorStop(0.42, V34 ? 'rgba(255,255,255,0.52)' : 'rgba(255,255,255,0.34)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 96, 96);
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(V34 ? 2.05 : 1.85, V34 ? 1.36 : 1.22),
      new THREE.MeshBasicMaterial({ color:0x29261f, map:wgDone(c), transparent:true,
        opacity:V34 ? 0.42 : 0.28, depthWrite:false, side:THREE.DoubleSide }));
    sh.rotation.x = -Math.PI/2;
    sh.renderOrder = 1;
    av.shadow = sh;
    WORLD.scene.add(sh);
  }
  const h = Math.max(0, f.pos.y || 0);
  const k = 1 / (1 + h*0.32);
  av.shadow.position.set(f.pos.x, 0.035, f.pos.z);
  av.shadow.scale.set(0.82 + k*0.24, 0.82 + k*0.24, 1);
  const st = wgV53ShadowStyle();
  av.shadow.material.color.setHex(st.c);
  av.shadow.material.opacity = (f.dead ? (V34 ? 0.24 : 0.16) : (V34 ? 0.46 : 0.29)) * k * st.o;
  const ss = st.s;
  if (ss !== 1) av.shadow.scale.set((0.82 + k*0.24) * ss, (0.82 + k*0.24) * ss, 1);
  const shadowOn = (typeof WG_V53_SHADOW_ON !== 'undefined') ? WG_V53_SHADOW_ON : true;
  av.shadow.visible = av.root.visible && shadowOn;
}

/* v70：把角色状态解析成光环槽位与透明度。独立成函数，便于确定性地验证四色映射。 */
function wgAuraResolve(f){
  let slot = 'idle', op = 0;
  const a = f.attack;
  if (a && a.warnTotal > 0 && a.warnT === 0 && a.phase === 'startup') a.warnSeen = true;
  if (a && a.phase !== 'recovery'){
    const t = a.def.tag;
    /* 固定四色：J 连招 light（普攻白），K normal（平招蓝），L/反击 risk（险招红）；
       大招与其它标签不出光环。 */
    if (t === 'light'){ slot = 'light'; op = 0.86; }
    else if (t === 'normal'){ slot = 'normal'; op = 0.82; }
    else if (t === 'risk' || t === 'counter' || t === 'chase'){ slot = 'risk'; op = 0.88; }
    else { slot = 'idle'; op = 0; }
    if (a.phase === 'startup'){
      if (a.warnT > 0){
        const wp = 0.88 + 0.12 * Math.sin((typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.02);
        op *= wp;
      } else if (typeof a.warnSeen !== 'undefined' && a.warnSeen){
        op *= 0.92 + 0.08 * Math.min(1, a.t / Math.max(0.01, a.def.startup));
      } else {
        op *= 0.86 + 0.14 * Math.min(1, a.t / Math.max(0.01, a.def.startup));
      }
    }
  } else if (f.guarding){ slot = 'guard'; op = 0.62; }
  /* 闪避、大招、受击、倒地一律无光环 */
  if (f.dodgeT > 0 || f.guardBreak > 0 || f.hitStun > 0 || f.dead){ slot = 'idle'; op = 0; }
  return { slot: slot, op: op };
}
/* v38 状态光 / v66 线条环：用一个竖长的 Sprite 包住整个人，纹理改为一圈墨线，
   颜色随招式与状态变化，代替过去「险 / 挡 / 骗 / 看破」等弹字。
   只在 startup 起手与关键状态出现，不改骨骼、动作、判定与伤害。 */
function wgV38Aura(av, f){
  const on = WG_V38_AURA && (typeof WG_V38 === 'undefined' || WG_V38.on);
  if (!on || !av || !av.root){
    if (av && av.aura) av.aura.visible = false;
    return;
  }
  if (!av.aura){
    // v68：环线纹理由 wgAuraTex() 按当前画风生成（中心全透明，只留线条）。
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: wgAuraTex(), color: 0xffffff, transparent: true,
      opacity: 0, depthWrite: false, depthTest: false
    }));
    sp.scale.set(2.90, 3.85, 1);
    sp.position.set(0, 1.28, 0);
    sp.renderOrder = 8;   // 盖在角色之上，形成真正"全身冒光"而不是被身体挡住
    /* v70b：放进 layer 1，主场景后处理时不渲染，等画风 shader 输出完再单独叠加，
       这样白/蓝/红/黄四色在任何画风下都保持原样，不会被线稿洗成灰阶。 */
    sp.layers.set(1);
    try { WORLD.auraLayerOn = true; } catch(e){}
    av.root.add(sp);
    av.aura = sp;
  }
  const r = wgAuraResolve(f);
  const slot = r.slot, op = r.op;
  const tms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.011;
  const pulse = 0.90 + 0.10 * Math.sin(tms + (av.yaw || 0));
  // v68：切画风时即时换环线纹理（纹理按画风缓存，不必每帧重建）
  const tex = wgAuraTex();
  if (av.aura.material.map !== tex) av.aura.material.map = tex;
  av.aura.material.color.setHex(wgAuraColor(slot));
  av.aura.material.opacity = Math.min(0.95, op * pulse);
  av.aura.visible = op > 0.01;
  wgAuraSetCol(av === WG_AV.E ? 1 : 0, av.aura.material.color, av.aura.visible);
}

function syncAv(store, key, f, dt){
  const v10on = (typeof wgV10Mode === 'function') && wgV10Mode();
  let ver = (typeof SET !== 'undefined' && SET.avVer === 'glb' && !WG_GLB_FAIL) ? 'glb' : 'p3';
  if (ver === 'p3' && v10on) ver = 'v10';                       // v10 分件精模（默认）
  else if (ver === 'p3' && wgM3dMode() && wgM3dHas(f.char.id)) ver = 'm3d';
  /* v8：该侠客没有可用 3D 模型（今日生成额度受限 / 解析失败）→ 回退 2D 立绘，
     同时隐藏可能残留的旧 3D 替身，避免两层重叠。v10 不依赖 GLB，跳过此回退。 */
  if (!v10on && wgM3dMode() && !wgM3dHas(f.char.id)){
    const old = store[key];
    if (old && old.root) old.root.visible = false;
    if (old && old.shadow) old.shadow.visible = false;
    return;
  }
  let av = store[key];
  if (!av || av.cid !== f.char.id || av.ver !== ver){     // 换人/切版本：重建
    if (av && av.root && av.root.parent) av.root.parent.remove(av.root);
    if (av && av.shadow && av.shadow.parent) av.shadow.parent.remove(av.shadow);
    av = null; store[key] = null;
    if (ver === 'glb'){
      // GLB 蒙皮版：异步解析（一次性），就绪后回调建角；_pend 防同角色重复触发
      const pend = store[key + '_pend'];
      if (!pend || pend.cid !== f.char.id){
        store[key + '_pend'] = { cid: f.char.id };
        wgGlbEnsure(key).then(g => {
          const nav = wgMakeGlbAvatar(key, g, f, key === 'P');
          store[key + '_pend'] = null;
          if (!nav) return;
          WORLD.scene.add(nav.root);
          store[key] = nav;
        }).catch(e => {
          store[key + '_pend'] = null;
          if (!WG_GLB_FAIL){ WG_GLB_FAIL = String(e && e.message || e); WG_AV_ERR = 'glb: ' + WG_GLB_FAIL; }
        });
      }
      return;   // 等异步就绪（本帧不显示）
    }
    if (ver === 'm3d'){
      const pend = store[key + '_pend'];
      if (!pend || pend.cid !== f.char.id){
        store[key + '_pend'] = { cid: f.char.id };
        wgM3dEnsure(f.char.id).then(sc => {
          const nav = wgMakeM3dAvatar(key, sc, f, key === 'P');
          store[key + '_pend'] = null;
          if (!nav) return;
          WORLD.scene.add(nav.root);
          store[key] = nav;
        }).catch(e => {
          store[key + '_pend'] = null;
          WG_M3D_FAIL[f.char.id] = String(e && e.message || e);
          WG_AV_ERR = 'm3d: ' + WG_M3D_FAIL[f.char.id];
        });
      }
      return;   // 等 GLB 异步解析（几百毫秒），本帧不显示
    }
    if (ver === 'v10') av = wgV10Build(f.char.id, f, key === 'P');
    else av = wgMakeAvatar(f, key === 'P');
    if (!av) return;
    WORLD.scene.add(av.root);
    store[key] = av;
    av.ver = ver; av.yaw = null; av._posed = false;
  }
  av.root.position.set(f.pos.x, f.pos.y || 0, f.pos.z);   // 竖直跟随跳跃
  av.root.visible = true;
  wgUpdateAvatarShadow(av, f);
  wgV38Aura(av, f);   // v38：全身状态气光（纯视觉）
  // v33：朝向以战斗层的 f.yaw 为权威——玩家由 WASD 移动方向决定，敌人由 autoFace
  // 指向玩家。旧做法用 faceYaw 恒指向对手，覆盖了主逻辑算好的朝向，导致移动时
  // 模型看不出转向。three 的 rotation.y 与战斗层 yaw 符号相反（战斗层 atan2(dz,dx)，
  // 绕 Y 正转为 atan2(-dz,dx)），故取负值；?face=auto 时 f.yaw 仍是指向对手，回退生效。
  // ?yaw 仍作为附加偏移：180=面朝镜头，90/270=侧身。
  const opp = (f === P) ? E : P;
  const dxo = opp.pos.x - f.pos.x, dzo = opp.pos.z - f.pos.z;
  const faceYaw = Math.atan2(-dzo, dxo);
  const yOff = (typeof SET !== 'undefined' && SET.avYaw != null) ? SET.avYaw : 0;
  const srcYaw = (typeof f.yaw === 'number' && isFinite(f.yaw)) ? (-f.yaw) : faceYaw;
  const targetYaw = srcYaw + yOff;
  if (av.yaw == null) av.yaw = targetYaw;
  let dy = targetYaw - av.yaw;
  while (dy > Math.PI) dy -= Math.PI * 2;
  while (dy < -Math.PI) dy += Math.PI * 2;
  av.yaw += dy * Math.min(1, (dt || 0.016) * 12);   // 平滑转向，消除翻面瞬跳
  av.root.rotation.y = av.yaw;
  // 战败也走 J 驱动：poseOf 里的"失衡→扑倒→落定→末路姿态"演出在 3D 上同样成立
  // （旧做法是把整具身体硬转 rotation.z=1.45 再 wgNeutral，等于放弃全部姿态）
  av.root.rotation.z = 0;
  if ((av.charm || av.cloth) && typeof wgV30CharmDrive === 'function') wgV30CharmDrive(av, f, dt);
  if (av.ver === 'glb'){ wgGlbDrive(av, f, dt); return; }   // 蒙皮版：clip 驱动
  if (av.ver === 'm3d'){ wgM3dDrive(av, f, dt); return; }   // v8：图生 3D 模型整体变换
  if (av.ver === 'v10'){ wgV10Drive(av, f, dt); return; }   // v10：分件精模 + 弹簧驱动
  // 差异化骨骼平滑：攻击招式稍快保留爆发打击感；待机/移动/受击/倒地更柔，整体更流畅
  const _attacking = !!(f && f.attack);
  _ALPHA = !av._posed ? 1.0 : (_attacking ? 0.50 : 0.32);
  av._posed = true;
  let J = null;
  try { if (typeof poseOf === 'function') J = poseOf(f, WORLD.T, 0.016); } catch(_){}
  if (!J || !wgApplyJ(av, J, f)) wgNeutral(av);
  // 挂件/飘带：只读 update(dt) 已推进的同一份 f._acc，3D 不另算物理
  if (av.acc && typeof wgUpdateAccessories === 'function') wgUpdateAccessories(av, f);
}

/* v30：挂件 / 布片的纯视觉惯性。只读 f.vel / f.attack / f.hitStun，
   不写回任何战斗状态、不参与判定；根骨随 root.yaw，故速度先投到角色局部轴。 */
function wgV30CharmDrive(av, f, dt){
  const c = av.charm, cl = av.cloth;
  if (!c && !cl) return;
  const yaw = av.root ? av.root.rotation.y : 0;
  const fw = Math.cos(yaw), fz = -Math.sin(yaw), rx = Math.sin(yaw), rz = Math.cos(yaw);
  const vx = (f && f.vel) ? f.vel.x || 0 : 0, vz = (f && f.vel) ? f.vel.z || 0 : 0;
  const vf = vx*fw + vz*fz, vs = vx*rx + vz*rz;
  const atk = (f && f.attack && f.attack.phase !== 'recovery') ? 1 : 0;
  const hrt = (f && f.hitStun > 0) ? 1 : 0;
  const t = WORLD.T || 0;
  const tz = Math.max(-0.22, Math.min(0.22, -vf*0.018 + atk*0.048 - hrt*0.055 + Math.sin(t*1.6)*0.012));
  const tx = Math.max(-0.18, Math.min(0.18, vs*0.016 + hrt*0.05));
  const k = Math.min(1, (dt || 0.016)*9);
  if (c){ c.rotation.z += (tz - c.rotation.z)*k; c.rotation.x += (tx - c.rotation.x)*k; }
  if (cl){ cl.rotation.z += (tz*0.42 - cl.rotation.z)*k*0.7; cl.rotation.x += (tx*0.32 - cl.rotation.x)*k*0.7; }
}

function wgAvatarsOn(){
  /* v8：默认图生 3D 模型；?hero3d=0 → v7 立绘；?spr=0 → 旧 3D 体块；
     ?av3d=0 → 纯 2D 火柴人。3D 山水 / 天气 / 雾始终照常渲染。 */
  if (typeof SET !== 'undefined' && SET.av3d === false) return false;
  /* v20：legacy 直接放行 P3 原始部件，不再经 wgM3dMode（m3d 在 legacy 下恒 false） */
  if (WG_V20_LEGACY) return !!(WORLD.ready && WORLD.on);
  if (typeof SET !== 'undefined' && SET.spriteHero === false) return !!(WORLD.ready && WORLD.on);
  return wgM3dMode();
}

// 调试访问器（供无头验证）
if (typeof window !== 'undefined'){
  window.__wgAvAura = function(which){ const av = (which === 'e') ? WG_AV.E : WG_AV.P; return av ? av.aura : null; };
  /* v70 确定性探针：按给定状态直接套用光环，避免游戏逐帧输入覆盖测试状态。 */
  window.__wgAuraTest = function(which, st){
    const av = (which === 'e') ? WG_AV.E : WG_AV.P;
    if (!av || !av.aura) return null;
    const r = wgAuraResolve(st);
    av.aura.material.color.setHex(wgAuraColor(r.slot));
    av.aura.material.opacity = Math.min(0.95, r.op);
    av.aura.visible = r.op > 0.01;
    wgAuraSetCol(which === 'e' ? 1 : 0, av.aura.material.color, av.aura.visible);
    return { slot:r.slot, v:av.aura.visible, op:av.aura.material.opacity,
             c:'#'+av.aura.material.color.getHexString() };
  };
  window.__wgAuraTexFP = function(){
    try {
      const im = WG_AV && WG_AV.P && WG_AV.P.aura && WG_AV.P.aura.material.map && WG_AV.P.aura.material.map.image;
      if (!im || !im.toDataURL) return '';
      const d = im.toDataURL(); let h = 0;
      for (let i = 0; i < d.length; i += 53) h = ((h * 33) ^ d.charCodeAt(i)) | 0;
      return (h >>> 0).toString(36);
    } catch(e){ return 'err'; }
  };
  window.__wgAvInfo = function(){
    return { ready: WORLD.ready, on: WORLD.on, avatarsOn: wgAvatarsOn(), err: WG_AV_ERR,
             rig: !!(WG_RIG && WG_RIG.chars), rigChars: WG_RIG ? Object.keys(WG_RIG.chars) : [],
             av: WG_AV ? {
               p: WG_AV.P ? { cid: WG_AV.P.cid, ver: WG_AV.P.ver || 'p3', blender: WG_AV.P.blender,
                              pos: [+WG_AV.P.root.position.x.toFixed(2), +WG_AV.P.root.position.z.toFixed(2)],
                              rootYaw: +WG_AV.P.root.rotation.y.toFixed(3),
                              rootY: +WG_AV.P.root.position.y.toFixed(3), py: +P.pos.y.toFixed(3),
                              hasSc: !!P._sc,
                              zrot: WG_AV.P.B ? +(WG_AV.P.B.chest.rotation.z||0).toFixed(3) : null,
                              bones: WG_AV.P.B ? Object.keys(WG_AV.P.B).length : 0,
                              skinned: !!(WG_AV.P.skeleton),
                              aura: WG_AV.P.aura ? { v:WG_AV.P.aura.visible, op:+WG_AV.P.aura.material.opacity.toFixed(2), c:'#'+WG_AV.P.aura.material.color.getHexString(), st:wgAuraStyleIdx(), tex:WG_AURA_TEX[String(wgAuraStyleIdx())] ? 'y' : 'n', tfp:window.__wgAuraTexFP() } : null,
                              elR: WG_AV.P.B ? WG_AV.P.B.elR.quaternion.toArray().map(v => +v.toFixed(3)) : null } : null,
               e: WG_AV.E ? { cid: WG_AV.E.cid, ver: WG_AV.E.ver || 'p3', blender: WG_AV.E.blender,
                              pos: [+WG_AV.E.root.position.x.toFixed(2), +WG_AV.E.root.position.z.toFixed(2)],
                              aura: WG_AV.E.aura ? { v:WG_AV.E.aura.visible, op:+WG_AV.E.aura.material.opacity.toFixed(2), c:'#'+WG_AV.E.aura.material.color.getHexString(), st:wgAuraStyleIdx() } : null } : null
             } : null };
  };
  // 美术诊断出口：把玩家 chest 骨交给 CDP，用于分组隐藏子网格定位叠层（只读，不影响游戏）
  window.__wgDiagChest = function(){
    return (WG_AV && WG_AV.P && WG_AV.P.B) ? WG_AV.P.B.chest : null;
  };
  // 跳跃跟随自检：把玩家置到高度 h，立即施加姿态，返回 root.y（应≈h）
  window.__wgPoseJump = function(h){
    if (!WG_AV || !WG_AV.P || typeof P === 'undefined') return null;
    P.pos.y = h; P.onGround = false;
    let J = null; try { J = poseOf(P, WORLD.T, 0.016); } catch(_){}
    WG_AV.P.root.position.set(P.pos.x, P.pos.y || 0, P.pos.z);
    if (J) wgApplyJ(WG_AV.P, J, P);
    const B = WG_AV.P.B;
    const hip = B.pelvis;
    return { py: +P.pos.y.toFixed(3), rootY: +WG_AV.P.root.position.y.toFixed(3),
             hipY: +(hip ? hip.position.y.toFixed(3) : 0) };
  };
  // v30 挂件自检：世界坐标与摆角，用于验证「跟着身体动」且未穿进布片
  window.__wgV30Charm = function(){
    if (!WG_AV || !WG_AV.P) return null;
    const av = WG_AV.P, g = av.charm, v = new THREE.Vector3();
    if (g) g.getWorldPosition(v);
    return { has: !!(g), cloth: !!av.cloth,
             pos: g ? v.toArray().map(function(n){ return +n.toFixed(3); }) : null,
             rot: g ? [+g.rotation.x.toFixed(3), +g.rotation.z.toFixed(3)] : null };
  };
  // 朝向自检：模型正面(+X 经 yaw) 与"指向对手"方向的点积（≈1 正确，≈-1 反了）
  window.__wgFace = function(){
    if (!WG_AV || !WG_AV.P || typeof P === 'undefined' || !E) return null;
    const fw = new THREE.Vector3(1,0,0).applyQuaternion(WG_AV.P.root.quaternion);
    const dx = E.pos.x - P.pos.x, dz = E.pos.z - P.pos.z, L = Math.hypot(dx,dz)||1;
    return { dot: +((fw.x*dx + fw.z*dz)/L).toFixed(3),
             fw: [+fw.x.toFixed(2), +fw.z.toFixed(2)], dir: [+(dx/L).toFixed(2), +(dz/L).toFixed(2)] };
  };
  // 双方朝向/前向量自检
  window.__wgBoth = function(){
    const mk = (f, av) => {
      if (!av || !f) return null;
      const fw = new THREE.Vector3(1,0,0).applyQuaternion(av.root.quaternion);
      return { pos:[+f.pos.x.toFixed(2), +f.pos.z.toFixed(2)],
               yaw:+av.root.rotation.y.toFixed(2), fw:[+fw.x.toFixed(2), +fw.z.toFixed(2)] };
    };
    return { p: mk(P, WG_AV && WG_AV.P), e: mk(E, WG_AV && WG_AV.E) };
  };
  // 直立自检：骨盆/颈/右膝 的世界坐标（颈 Y 应明显高于骨盆）
  window.__wgUp = function(){
    if (!WG_AV || !WG_AV.P) return null;
    const w = o => { const v = new THREE.Vector3(); o.getWorldPosition(v); return [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)]; };
    const B = WG_AV.P.B;
    const pelvis = B.pelvis, neck = B.neck, knR = B.knR;
    return { pelvis: w(pelvis), neck: w(neck), knR: w(knR) };
  };
  // 兵器朝向探针：weapon 骨世界矩阵 + 弓局部关键点世界坐标 + 相对竖直倾角
  // 弓关键点（build_wuxia 局部系）：弦端 (0,±0.48,-0.10)、握把 (0,0,0)、弓腹 (0,0,+0.06)
  window.__wgBow = function(){
    if (!WG_AV) return null;
    const mk = (av) => {
      if (!av || !av.B || !av.B.weapon) return null;
      const w = av.B.weapon;
      w.updateWorldMatrix(true, false);
      const m = w.matrixWorld.elements;
      const tp = (x,y,z) => [m[0]*x+m[4]*y+m[8]*z+m[12], m[1]*x+m[5]*y+m[9]*z+m[13], m[2]*x+m[6]*y+m[10]*z+m[14]];
      const r3 = a => a.map(v => Math.round(v*1000)/1000);
      const grip = r3(tp(0,0,0)), top = r3(tp(0,0.40,0)), bot = r3(tp(0,-0.40,0));
      const upv = [top[0]-grip[0], top[1]-grip[1], top[2]-grip[2]];
      const hL = Math.hypot(upv[0], upv[2]);
      return { type: av.weaponType,
        yaw: Math.round(av.root.rotation.y*1000)/1000,
        tiltDeg: Math.round(Math.atan2(hL, Math.abs(upv[1]))*180/Math.PI*10)/10,
        leanDir: r3([upv[0]/(hL||1), 0, upv[2]/(hL||1)]),
        grip, topTip: top, botTip: bot, belly: r3(tp(0,0,0.20)), strTop: r3(tp(0,0.40,0)) };
    };
    const out = { P: mk(WG_AV.P), E: mk(WG_AV.E) };
    try { out.cam = { eye: CAM.eye.map(v=>Math.round(v*100)/100), tgt: CAM.tgt.map(v=>Math.round(v*100)/100) }; } catch(_){}
    return out;
  };
}

/* ==========================================================
   水墨蒙皮版角色（heroes.glb）
   —— Blender build_heroes.py 建模 + bake_anim.py 烘焙 108 段动画（每角色 18 段，
     clip 名 = "<cid>_<key>"）。GLTFLoader.parse 解析内联 base64，每方各持一份 scene
     （同角色也不冲突），按 cid 切 Rig_<cid> 可见性，其余 5 套隐藏。
   —— AnimationMixer 逐帧手动驱动：action.paused=true + action.time=t + mixer.update(0)
     （setTime 对 paused action 无效，这是历史教训；crossFade 在 update(0) 下不推进故瞬切）。
   —— 状态→clip 时间轴与 export_poses.js 采样方式严格同源：attack.t 为相位内计时，
     active 段 t=d.startup+a.t、recovery 段 t=d.startup+d.active+a.t（否则弦/手会抽动）。
   —— 加载失败（WG_GLB_FAIL）后本局自动回退经典骨骼版，保证可玩。
   ========================================================== */
let WG_GLB_FAIL = null;                 // 非空 = GLB 加载失败，回退 p3
const WG_GLB_DONE = {};                 // slot('P'/'E') -> { scene, mixer, anims, clips:{cid:{key:clip}} }
const WG_GLB_PEND = {};

function wgGlbDecode(b64){
  const bin = atob(b64);
  const len = bin.length;
  const arr = new Uint8Array(len);
  for (let i = 0; i < len; i++) arr[i] = bin.charCodeAt(i);
  return arr.buffer;
}
function wgGlbEnsure(slot){
  if (WG_GLB_DONE[slot]) return Promise.resolve(WG_GLB_DONE[slot]);
  if (WG_GLB_PEND[slot]) return WG_GLB_PEND[slot];
  const p = new Promise((resolve, reject) => {
    try {
      if (!WG_GLB_B64) throw new Error('no glb data');
      if (typeof THREE === 'undefined' || !THREE.GLTFLoader) throw new Error('no GLTFLoader');
      const buf = wgGlbDecode(WG_GLB_B64);
      new THREE.GLTFLoader().parse(buf, '', (gltf) => {
        try {
          const scene = gltf.scene;
          scene.traverse(o => {
            if (o.isMesh || o.isSkinnedMesh){
              o.castShadow = false; o.receiveShadow = false; o.frustumCulled = false;
            }
          });
          const done = { scene: scene, mixer: new THREE.AnimationMixer(scene),
                         anims: gltf.animations, clips: {} };
          WG_GLB_DONE[slot] = done;
          resolve(done);
        } catch (e){ reject(e); }
      }, (e) => reject(e || new Error('glb parse failed')));
    } catch (e){ reject(e); }
  });
  WG_GLB_PEND[slot] = p;
  return p;
}
// 建角：scene 只显示 cid 的 Rig_<cid>；clip 表按 "<cid>_" 前缀过滤（懒建缓存）
function wgMakeGlbAvatar(slot, g, f, isPlayer){
  const cid = f.char.id;
  const rig = g.scene.getObjectByName('Rig_' + cid);
  if (!rig) return null;
  g.scene.children.forEach(ch => {
    if (ch.name.indexOf('Rig_') === 0) ch.visible = (ch.name === 'Rig_' + cid);
  });
  if (!g.clips[cid]){
    const m = {};
    for (const c of g.anims){ if (c.name.indexOf(cid + '_') === 0) m[c.name.slice(cid.length + 1)] = c; }
    g.clips[cid] = m;
  }
  // 弓骨（Bone，蒙皮绑定点）：clip 不驱动它的旋转时同样要每帧重置基底，防累乘
  let bowBone = null;
  rig.traverse(o => { if (!bowBone && o.isBone && o.name === cid + '_weapon') bowBone = o; });
  const bowRestLocal = bowBone ? bowBone.quaternion.clone() : null;
  return { root: g.scene, B: null, cid: cid, ver: 'glb', slot: slot, glb: g, rig: rig,
           bowBone: bowBone, bowRestLocal: bowRestLocal,
           clips: g.clips[cid], mixer: g.mixer, curKey: null, curAction: null,
           _idleT: 0, _runT: 0, _airT: null, _landT: null, _hurtT: null, _wasAir: false,
           _kdDone: false, _kdDoneAt: null, yaw: null, _posed: false };
}
function wgGlbClipDur(av, key){ const c = av.clips && av.clips[key]; return c ? c.duration : 0.001; }

/* 每帧驱动：状态机 → clip + 时间（与 export_poses.js 的采样时间轴同源） */
function wgGlbDrive(av, f, dt){
  const now = WORLD.T;
  // 落地沿：腾空→触地 记 landT0（播 land 冲击）
  if (!f.onGround) av._wasAir = true;
  else if (av._wasAir){ av._wasAir = false; av._airT = null; av._landT = now; }
  let st = null;
  // 1) 败亡
  if (f.dead || (f.deadT || 0) > 0){
    av._kdDone = false; av._kdDoneAt = null;
    st = { key: 'dead', t: Math.max(0, f.deadT || 0), loop: false };
  }
  // 2) 倒地（kd 递减 → time = kdMax-kd；kd 归零后再播 0.25s 撑地起身余量）
  else if ((f.kd || 0) > 0){
    av._airT = null; av._hurtT = null;
    if (!av._kdDone){ av._kdDone = true; av._kdDoneAt = null; }
    st = { key: 'down', t: Math.max(0, (f.kdMax || 1) - f.kd), loop: false };
  }
  else if (av._kdDone){
    if (av._kdDoneAt == null) av._kdDoneAt = now;
    const tt = (f.kdMax || 1) + (now - av._kdDoneAt);
    if (tt < wgGlbClipDur(av, 'down')) st = { key: 'down', t: tt, loop: false };
    else { av._kdDone = false; av._kdDoneAt = null; }
  }
  // 3) 招式（attack.t 为相位内计时 → 换算招式绝对时间）
  if (!st && f.attack && f.attack.def && av.clips[f.attack.def.key]){
    const d = f.attack.def;
    const tt = f.attack.phase === 'startup' ? f.attack.t
             : f.attack.phase === 'active'  ? (d.startup + f.attack.t)
             : (d.startup + d.active + f.attack.t);
    av._hurtT = null;
    st = { key: d.key, t: tt, loop: false };
  }
  // 4) 受击
  if (!st && (f.hitStun || 0) > 0){
    if (av._hurtT == null) av._hurtT = now;
    st = { key: 'hurt', t: now - av._hurtT, loop: false };
  } else if (!st) av._hurtT = null;
  // 5) 腾空（jump clip 覆盖上升+下落+触地；长时间滞空播完保持尾帧）
  if (!st && !f.onGround){
    if (av._airT == null) av._airT = now;
    st = { key: 'jump', t: now - av._airT, loop: false };
  }
  // 6) 落地冲击
  if (!st && av._landT != null){
    const tt = now - av._landT;
    if (tt < wgGlbClipDur(av, 'land')) st = { key: 'land', t: tt, loop: false };
    else av._landT = null;
  }
  // 7) 格挡（循环）
  if (!st && f.guarding){
    st = { key: 'block', t: now * 1.4, loop: true };
  }
  // 8) 移动 / 待机（循环，步频随速度微调）
  if (!st){
    const spd = Math.hypot(f.vel.x, f.vel.z);
    if (spd > 0.5){
      av._runT += dt * Math.min(1.6, spd / 4.6);
      st = { key: 'run', t: av._runT, loop: true };
    } else {
      av._idleT += dt;
      st = { key: 'idle', t: av._idleT, loop: true };
    }
  }
  if (!st || !av.clips[st.key]) return;
  const dur = wgGlbClipDur(av, st.key);
  const t = st.loop ? (st.t % dur) : Math.min(Math.max(0, st.t), dur);
  if (av.curKey !== st.key){
    const na = av.mixer.clipAction(av.clips[st.key]);
    na.reset(); na.enabled = true; na.paused = true; na.weight = 1;
    av.curAction = na; av.curKey = st.key;
  }
  if (av.curAction){ av.curAction.time = t; av.curAction.weight = 1; av.mixer.update(0); }
  // 弓：每招瞄准朝向（恒竖基底 + 俯仰/转向）。弓蒙皮绑在 <cid>_weapon 骨上（Blender 导出的
  // 是 Bone 而非同名 mesh），故在 mixer 归位后把该骨局部四元数重置为静息值再叠加每招 aim
  // （局部 X 俯仰 / Y 转向），弓身不歪斜。先 copy(rest) 再 multiply，避免逐帧累乘。
  if (av.bowBone && av.bowRestLocal){
    av.bowBone.quaternion.copy(av.bowRestLocal).multiply(wgBowAimLocal(f));
  }
}

// 蒙皮版状态探针（无头验证用）
if (typeof window !== 'undefined'){
  window.__wgGlbInfo = function(){
    const mk = (av) => av ? { cid: av.cid, ver: av.ver, key: av.curKey,
      t: av.curAction ? +av.curAction.time.toFixed(3) : null,
      clipN: av.clips ? Object.keys(av.clips).length : 0 } : null;
    return { ver: (typeof SET !== 'undefined' && SET.avVer) || 'p3',
             b64: WG_GLB_B64 ? WG_GLB_B64.length : 0,
             loader: !!(typeof THREE !== 'undefined' && THREE.GLTFLoader),
             glbP: !!WG_GLB_DONE.P, glbE: !!WG_GLB_DONE.E,
             fail: WG_GLB_FAIL, P: mk(WG_AV && WG_AV.P), E: mk(WG_AV && WG_AV.E),
             err: WG_AV_ERR };
  };
}
