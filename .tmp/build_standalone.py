# -*- coding: utf-8 -*-
import io, os, glob, base64, json

SRC = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/outputs/水墨异人_火柴人格斗_v2.0.html'
DST = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/outputs/水墨异人_群侠传_v3.0.html'
MODEL = r'D:/3D/model'
THREE_LIB = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/.tmp/three.min.js'
WORLD_JS  = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/.tmp/world3d.js'
AVATAR_JS = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/.tmp/avatar3d.js'
AVATAR_V10 = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/.tmp/avatar_v10.js'

html = io.open(SRC, encoding='utf-8').read()

# 遍历每个角色子目录 model/<id>/*.png，键名 = "<id>:<state_az>"
# 2026-10-19：全角色（含 5 兵器）已恢复为程序化火柴人，ROSTER 全部 spr:null，
# 不再需要任何模型精灵 —— SPRITE_DATA 置空，单文件仅剩游戏本体。
SKIP = {'liu', 'jian', 'gong', 'biao', 'gun', 'san', 'web'}   # web = 预览截图，非角色精灵
data = {}
total_files = 0
for sub in sorted(os.listdir(MODEL)):
    if sub in SKIP:
        continue
    sd = os.path.join(MODEL, sub)
    if not os.path.isdir(sd):
        continue
    for f in sorted(glob.glob(os.path.join(sd, '*.png'))):
        k = sub + ':' + os.path.splitext(os.path.basename(f))[0]
        b = open(f, 'rb').read()
        data[k] = 'data:image/png;base64,' + base64.b64encode(b).decode('ascii')
        total_files += 1

# v7 水墨立绘精灵：六侠各一张透明底 PNG，按 "<cid>:base" 注册，
# 与 sprKey()='base' 对应；纯色底/缩略图版本不内联。
HERO_DIR = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/outputs/art_v7/heroes'
HERO_IDS = {'liu', 'jian', 'gong', 'biao', 'gun', 'san'}
if os.path.isdir(HERO_DIR):
    for hf in sorted(glob.glob(os.path.join(HERO_DIR, '*.png'))):
        bn = os.path.splitext(os.path.basename(hf))[0]
        if bn not in HERO_IDS:          # 跳过纯色底/缩略图/接触表等交付用图
            continue
        data[bn + ':base'] = 'data:image/png;base64,' + base64.b64encode(
            open(hf, 'rb').read()).decode('ascii')
        total_files += 1
    print('embedded v7 hero portraits',
          len([k for k in data if k.endswith(':base')]))

blob = json.dumps(data, separators=(',', ':'), ensure_ascii=False)

# 注入 SPRITE_DATA 字典（精灵以 base64 内联，离线可用）
old = "const SPRITE = {};        // \"charId:state_az\" -> Image"
assert old in html, 'anchor1 missing'
new = ('const SPRITE_DATA = ' + blob + ';\n'
       'const SPRITE = {};        // "state_az" -> Image')
html = html.replace(old, new, 1)

# 让 loadSprite 优先用内联数据，找不到再回退到外部 model/<id>/ 路径
old2 = "im.src = 'model/' + f.char.id + '/' + sprKey(st, az) + '.png';"
assert old2 in html, 'anchor2 missing'
new2 = ("im.src = SPRITE_DATA[f.char.id + ':' + sprKey(st, az)] || "
        "('model/' + f.char.id + '/' + sprKey(st, az) + '.png');")
html = html.replace(old2, new2, 1)

# 注入首页/加载页水墨样张（1280x725 JPEG data URI，离线可用）
ART = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/.tmp/art_bg.json'
if os.path.exists(ART):
    arts = json.load(io.open(ART, encoding='utf-8'))
    blob2 = json.dumps(arts, separators=(',', ':'))
    old3 = "const ART_BGS = [];        // build 注入：水墨样张 data URI（竹林/烟雨/山水舞台）"
    assert old3 in html, 'anchor3 missing'
    html = html.replace(old3, 'const ART_BGS = ' + blob2 + ';', 1)
    print('embedded', len(arts), 'art backgrounds')
else:
    print('WARN: art_bg.json missing, ART_BGS stays empty')

# v89：内嵌《墨染江湖》标题版 + 战斗循环，自动播放；music 模块必须在主脚本之前。
MUSIC_JS = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/.tmp/wg_music.js'
TITLE_MP3 = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/outputs/水墨异人_标题音乐_墨染江湖.mp3'
BATTLE_MP3 = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/outputs/水墨异人_战斗循环_墨染江湖.mp3'
MUSIC_MARK = '<!--__WG_MUSIC__-->'
assert MUSIC_MARK in html, 'music anchor missing'
if os.path.exists(MUSIC_JS) and os.path.exists(TITLE_MP3) and os.path.exists(BATTLE_MP3):
    mjs = io.open(MUSIC_JS, encoding='utf-8').read()
    t64 = base64.b64encode(open(TITLE_MP3, 'rb').read()).decode('ascii')
    b64 = base64.b64encode(open(BATTLE_MP3, 'rb').read()).decode('ascii')
    assert '</script' not in mjs.lower()
    mjs = mjs.replace('__WG_TITLE_B64__', t64).replace('__WG_BATTLE_B64__', b64)
    html = html.replace(MUSIC_MARK, '<script>\n' + mjs + '\n</script>', 1)
    print('inlined music', round((len(t64)+len(b64))/1048576, 2), 'MB base64')
else:
    html = html.replace(MUSIC_MARK, '', 1)
    print('WARN: music files missing -> WG_MUSIC undefined')

# 注入 Three.js（r149 UMD，内联保证单文件离线可用）
lib = io.open(THREE_LIB, encoding='utf-8').read()
assert '</script' not in lib.lower(), 'three lib contains </script'
old4 = '<script id="threeLib">/*__THREE_LIB__*/</script>'
assert old4 in html, 'anchor4 missing'
html = html.replace(old4, '<script>' + lib + '</script>', 1)
print('inlined three.js', round(len(lib)/1024), 'KB')

# 注入 GLTFLoader（UMD 全局版，挂 THREE.GLTFLoader；供「写实蒙皮版」角色解析内联 GLB）
# 注意：three149/GLTFLoader.js 是 ESM（import 语句）不能进普通 <script>；
# 用 three147 的 UMD IIFE 版（检视页同款，与 r149 主体的 API 兼容）
GLTF_JS = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/.tmp/three147/GLTFLoader.js'
if os.path.exists(GLTF_JS):
    gltf = io.open(GLTF_JS, encoding='utf-8').read()
    assert '</script' not in gltf.lower(), 'gltf loader contains </script'
    anchor = '<script>' + lib + '</script>'
    assert anchor in html, 'three script anchor missing'
    html = html.replace(anchor, anchor + '\n<script>' + gltf + '</script>', 1)
    print('inlined GLTFLoader', round(len(gltf)/1024), 'KB')
else:
    print('WARN: GLTFLoader missing -> glb avatar version unavailable')

# 注入 3D 江湖世界模块 + 3D 角色替身（P2 程序化水墨骨骼）
# v88：自研程序化材质内核（wg_pbr.js）必须在 world3d.js 之前内联 —— wgMat 会读 window.WG_PBR。
PBR_JS = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/.tmp/wg_pbr.js'
wjs = io.open(WORLD_JS, encoding='utf-8').read()
if os.path.exists(PBR_JS):
    pbrjs = io.open(PBR_JS, encoding='utf-8').read()
    assert '</script' not in pbrjs.lower(), 'wg_pbr.js contains </script'
    wjs = pbrjs + '\n' + wjs
    print('inlined wg_pbr.js', round(len(pbrjs)/1024), 'KB')
else:
    print('WARN: wg_pbr.js missing -> wgMat falls back to MeshLambertMaterial')
if os.path.exists(AVATAR_JS):
    avjs = io.open(AVATAR_JS, encoding='utf-8').read()
    wjs = wjs + '\n' + avjs
    print('inlined avatar3d.js', round(len(avjs)/1024), 'KB')
# v10 分件精模：必须拼在 avatar3d.js 之后（复用 wgBMesh/wgApplyJ/wgBuildBow 等），
# 同一 <script> 内共享 _ALPHA / QID / poseOf 等词法作用域。
if os.path.exists(AVATAR_V10):
    v10js = io.open(AVATAR_V10, encoding='utf-8').read()
    assert '</script' not in v10js.lower(), 'avatar_v10.js contains </script'
    wjs = wjs + '\n' + v10js
    print('inlined avatar_v10.js', round(len(v10js)/1024), 'KB')
else:
    print('WARN: avatar_v10.js missing -> v10 rig unavailable')
# v8 图生 3D 模型：只内联 models/ 下的紧凑 GLB；
# 缺哪个角色，游戏会自动回退到该侠的 v7 水墨立绘（无需改代码）。
M3D_DIR = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/outputs/art_v8/models'
m3d = {}
if os.path.isdir(M3D_DIR):
    for mf in sorted(glob.glob(os.path.join(M3D_DIR, '*.glb'))):
        cid = os.path.splitext(os.path.basename(mf))[0]
        m3d[cid] = base64.b64encode(open(mf, 'rb').read()).decode('ascii')
assert '/*__MODEL3D__*/ {}' in wjs, 'MODEL3D anchor missing in avatar3d.js'
wjs = wjs.replace('/*__MODEL3D__*/ {}',
                  json.dumps(m3d, separators=(',', ':')), 1)
print('embedded v8 3d models', sorted(m3d.keys()),
      round(sum(len(v) for v in m3d.values())/1048576, 2), 'MB base64')
# 注入 Blender 骨骼几何到 avatar3d.js 的占位符。
# 2026-11-06：恢复白珪为精模之前的 P3 水墨骨骼（用户要求"恢复白圭之前的角色模型"，
# 消除蒙皮版在大幅动作下的穿模扭曲）。六人统一 P3。
# 如需切回白珪精模蒙皮版，把 RIG_JSON 改回 wuxia_rig_hero.json 即可（文件仍在 D:/3D/model）。
RIG_JSON = r'D:/3D/model/wuxia_rig.json'
if os.path.exists(RIG_JSON) and '/*__WG_RIG__*/ null' in wjs:
    import json as _json
    rigdata = _json.loads(io.open(RIG_JSON, encoding='utf-8').read())
    # 蒙皮角色不再需要旧刚性部件，删掉以减小单文件体积
    for _cid, _c in list(rigdata.get('chars', {}).items()):
        if _c.get('skinned') and 'parts' in _c:
            del _c['parts']
    rig = _json.dumps(rigdata, separators=(',', ':'))
    wjs = wjs.replace('/*__WG_RIG__*/ null', rig, 1)
    print('injected', os.path.basename(RIG_JSON), round(len(rig)/1024), 'KB',
          'skinned=', [k for k, v in rigdata.get('chars', {}).items() if v.get('skinned')])
else:
    print('WARN: wuxia_rig.json missing -> avatars fall back to procedural')

# 注入 heroes.glb（蒙皮模型 + 108 段动画）：已弃用（用户要求移除蒙皮角色版本），
# 不再内联到游戏；游戏仅保留 P3 水墨骨骼。如需恢复，把下面这行 False 改回条件即可。
GLB = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/outputs/heroes.glb'
if False and os.path.exists(GLB) and "/*__WG_GLB__*/ ''" in wjs:
    b64 = base64.b64encode(open(GLB, 'rb').read()).decode('ascii')
    assert "'" not in b64 and '\\' not in b64
    wjs = wjs.replace("/*__WG_GLB__*/ ''", "'" + b64 + "'", 1)
    print('inlined heroes.glb base64', round(len(b64)/1024), 'KB')
else:
    print('SKIP: heroes.glb injection disabled (蒙皮角色版本已弃用)')

old5 = '/*__WORLD3D__*/'
assert old5 in html, 'anchor5 missing'
html = html.replace(old5, wjs, 1)
print('inlined world3d.js', round(len(wjs)/1024), 'KB')

# 标题
html = html.replace('水墨异人 · 群侠传｜v2.2', '水墨异人 · 群侠传｜v3.0', 1)

io.open(DST, 'w', encoding='utf-8').write(html)
print('embedded', total_files, 'sprites; wrote', DST,
      round(os.path.getsize(DST)/1048576, 2), 'MB')
