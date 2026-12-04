p='.tmp/world3d.js'
s=open(p,encoding='utf-8').read()
def rep(a,b,label):
    global s
    if a not in s: raise SystemExit('MISS '+label)
    s=s.replace(a,b,1); print('OK',label)

old = """/* 草叶：根固定在地面，弯曲前后弧长不变；阵风 + 两名角色移动形成的尾涡。 */
function wgV78GrassField(sceneName){
  let roots;
  const rnd = wgRng(778812);
  if (sceneName === 'arena'){
    roots = [];
    for (let i=0; i<1500; i++){
      const a = rnd()*6.283, r = 8.6 + rnd()*5.2;
      roots.push([Math.cos(a)*r, 0.02, Math.sin(a)*r]);
    }
  } else if (sceneName === 'river'){
    roots = [];
    for (let i=0; i<1300; i++){
      const side = rnd()<0.5 ? -1 : 1;
      roots.push([-46 + rnd()*92, 0.02, -31 + side*(11.2 + rnd()*3.4)]);
    }
    for (let i=0; i<420; i++){
      const side = rnd()<0.5 ? -1 : 1;
      roots.push([33 + side*(12.4 + rnd()*3.0), 0.02, -46 + rnd()*92]);
    }
  } else {
    roots = [];
    for (let i=0; i<1200; i++){
      const a = rnd()*6.283, r = 11.0 + rnd()*5.0;
      roots.push([Math.cos(a)*r, 0.02, Math.sin(a)*r]);
    }
  }
"""
new = """/* v80：草只长在该长的地方——按场景地貌写死可用地块。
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
"""
rep(old,new,'grass root zones')

rep("""  const grass = wgV78GrassField(name || 'arena');
  root.add(grass);
  WG_V78_STAT.grass += grass.geometry.instanceCount;
  return WG_V78_STAT.water;""",
    """  const grass = wgV78GrassField(name || 'arena');
  if (grass){
    root.add(grass);
    WG_V78_STAT.grass += grass.geometry.instanceCount;
  }
  return WG_V78_STAT.water;""",'dress null grass')

rep("""    v78: { on: WG_V78_ON, stat: WG_V78_STAT, u: WG_V78_U, dress: wgV78Dress,
           texSize: function(){ return WG_V78_STAT.tex; } },""",
    """    v78: { on: WG_V78_ON, stat: WG_V78_STAT, u: WG_V78_U, dress: wgV78Dress,
           texSize: function(){ return WG_V78_STAT.tex; },
           grassInfo: function(){ return { scene:WG_V80_GRASS.scene, count:WG_V80_GRASS.count,
             patches:WG_V80_GRASS.patches }; } },""",'debug grassInfo')

open(p,'w',encoding='utf-8').write(s)
print('DONE')
