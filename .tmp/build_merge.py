# -*- coding: utf-8 -*-
"""把「体素江湖_天气」沙盘与主壳 + 「水墨异人_群侠传」格斗合并为单文件。
体素江湖做主入口（three r170 已用 esbuild 打成离线 IIFE），
点击「进入战斗」后在全屏 iframe 中启动完整水墨异人游戏。
"""
import io, os, base64

VOXEL = r'D:/3D/体素江湖_天气.html'
BUNDLE = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/.tmp/wx_voxel_bundle.js'
BATTLE = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/outputs/水墨异人_群侠传_v3.0.html'
DST = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23/outputs/水墨异人_体素江湖_合并版.html'

def rd(p):
    b = open(p, 'rb').read()
    return b.decode('utf-8-sig').replace('\r\n', '\n'), (b'\r\n' in b[:4096])

def wr(p, s, crlf):
    if crlf: s = s.replace('\n', '\r\n')
    open(p, 'wb').write(s.encode('utf-8'))

h, crlf = rd(VOXEL)
bundle = rd(BUNDLE)[0]
battle_html = rd(BATTLE)[0]
print('voxel chars', len(h), 'bundle', len(bundle), 'battle', len(battle_html))

# 1) 去掉 importmap（离线，不再引用 CDN）
a = h.index('<script type="importmap">')
b = h.index('</script>', a) + len('</script>')
h = h[:a] + h[b:]
h = h.replace('<!-- merged: three r170 bundled offline -->', '')

# 2) 用离线 IIFE 替换 module 脚本
a = h.index('<script type="module">')
b = h.rindex('</script>') + len('</script>')
assert bundle.lower().count('</script') == 0
h = h[:a] + '<script>\n' + bundle + '\n</script>' + h[b:]

# 3) 移除开发期本地回报 fetch（避免离线环境无谓网络请求）
h = h.replace("  try { fetch('http://127.0.0.1:8765/r', { method: 'POST', body: 'JSERR ' + (e.message || e) + ' @' + (e.filename || '') + ':' + (e.lineno || '') }).catch(() => { }); } catch (_) { }\n", '')
h = h.replace("  try { fetch('http://127.0.0.1:8765/r', { method: 'POST', body: 'REJECT ' + (e.reason && e.reason.message ? e.reason.message : e.reason) }).catch(() => { }); } catch (_) { }\n", '')

# 4) 注入战斗层样式
CSS = r'''
<style id="battleCss">
  #battleLayer{position:fixed;inset:0;z-index:200;background:#0b0b0c;display:none;}
  #battleLayer.on{display:block;}
  #battleFrame{position:absolute;inset:0;width:100%;height:100%;border:0;background:#0b0b0c;}
  #battleBar{position:absolute;left:0;right:0;top:0;height:42px;z-index:3;
    display:flex;align-items:center;justify-content:space-between;padding:0 18px;
    background:linear-gradient(180deg,rgba(10,10,11,.94),rgba(10,10,11,.62));
    border-bottom:1px solid rgba(200,190,160,.20);color:#d8cfb8;
    font:12.5px/1 "Songti SC","STSong","SimSun",serif;letter-spacing:.18em;}
  #battleBar .bt{color:#e8c98a;letter-spacing:.30em;font-size:13px;}
  #battleBack{cursor:pointer;user-select:none;padding:7px 14px;border:1px solid rgba(200,190,160,.32);
    border-radius:3px;background:rgba(24,24,24,.72);color:#e2d8bf;letter-spacing:.14em;}
  #battleBack:hover{border-color:#e8c98a;color:#fff;}
  #battleEntry{position:fixed;right:18px;bottom:20px;z-index:30;cursor:pointer;user-select:none;
    width:60px;height:60px;border-radius:50%;border:2px solid #a73a2e;
    background:radial-gradient(circle at 40% 35%,#b4473a,#7f261e);color:#f4e6cf;
    box-shadow:0 4px 18px rgba(0,0,0,.55),inset 0 0 12px rgba(0,0,0,.28);
    display:flex;flex-direction:column;align-items:center;justify-content:center;
    font:15px/1.15 "STKaiti","KaiTi","Songti SC",serif;letter-spacing:.06em;
    transition:transform .15s,box-shadow .15s;}
  #battleEntry:hover{transform:translateY(-3px) scale(1.04);box-shadow:0 8px 24px rgba(0,0,0,.65);}
  #battleEntry small{font-size:9px;letter-spacing:.10em;opacity:.72;margin-top:2px;}
  #battleToast{position:fixed;left:50%;top:22%;transform:translateX(-50%);z-index:40;
    pointer-events:none;opacity:0;transition:opacity .25s;color:#f1e3cd;
    font:15px/1.6 "Songti SC","STSong",serif;letter-spacing:.24em;
    text-shadow:0 2px 8px #000,0 0 20px rgba(167,58,46,.5);}
</style>
'''
assert h.count('</style>') == 1
h = h.replace('</style>', '</style>\n' + CSS, 1)

# 5) 注入战斗层 DOM
DOM = '''
<div id="battleEntry" title="进入战斗（B）"><span>入<br>战</span><small>B 键</small></div>
<div id="battleToast"></div>
<div id="battleLayer">
  <div id="battleBar"><span class="bt">水 墨 异 人 · 群 侠 传</span>
    <span id="battleBack">← 返 回 江 湖 （Esc）</span></div>
  <iframe id="battleFrame" title="水墨异人" allow="autoplay; fullscreen"></iframe>
</div>
'''
assert h.count('</body>') == 1
h = h.replace('</body>', DOM + '\n</body>', 1)

# 6) 暂停沙盘主循环与键盘守卫已打进 bundle 源码（wx_voxel_entry.mjs），
#    因为 animate/keydown 在 esbuild 后不再是 HTML 中的字面文本。
assert '__battleActive' in bundle, 'bundle missing battle guard'

# 8) 更新底部提示
h = h.replace('案上 <b>镇纸</b> 缓急', '按 <b>B</b> 或右下角「入战」进入格斗 · 案上 <b>镇纸</b> 缓急', 1)

# 9) 在「内嵌副本」里追加 Esc → 父窗口消息桥（独立成品不变，仅合并版内嵌副本带）
ESC_BRIDGE = '''<script>
window.addEventListener('keydown', function(e){
  if (e.code === 'Escape') {
    try { window.parent.postMessage({ wgCmd: 'exitBattle' }, '*'); } catch(_){}
  }
}, true);
</script>
'''
assert battle_html.count('</body>') == 1
battle_html = battle_html.replace('</body>', ESC_BRIDGE + '\n</body>', 1)
B64 = base64.b64encode(battle_html.encode('utf-8')).decode('ascii')
BRIDGE = r'''
<script id="battleSrc" type="text/plain">__BATTLE_B64__</script>
<script>
(function(){
'use strict';
var layer = document.getElementById('battleLayer');
var frame = document.getElementById('battleFrame');
var entry = document.getElementById('battleEntry');
var toast = document.getElementById('battleToast');
var back  = document.getElementById('battleBack');
var blobUrl = null, toastT = 0;
window.__battleActive = false;
function say(msg){
  toast.textContent = msg; toast.style.opacity = '1';
  clearTimeout(toastT); toastT = setTimeout(function(){ toast.style.opacity='0'; }, 1600);
}
window.__enterBattle = function(){
  if (window.__battleActive) return;
  try { if (window.__WG_EXIT_FP) window.__WG_EXIT_FP(); } catch(_){}
  // 懒解码：首次进入才把 13MB 格斗游戏还原为 Blob，避免首页加载卡顿
  if (!blobUrl){
    var b64 = document.getElementById('battleSrc').textContent;
    var bin = atob(b64), n = bin.length, arr = new Uint8Array(n);
    for (var i=0;i<n;i++) arr[i] = bin.charCodeAt(i);
    blobUrl = URL.createObjectURL(new Blob([arr], {type:'text/html;charset=utf-8'}));
    frame.src = blobUrl;
  }
  window.__battleActive = true;
  layer.classList.add('on');
  entry.style.display = 'none';
  say('入 江 湖 · 群 侠 传');
  setTimeout(function(){ try{ frame.contentWindow.focus(); }catch(_){} }, 60);
};
// v50：把沙盘当前画风带入格斗层（原色 -1 对应格斗默认水墨 0）
function wgSendStyle(){
  try {
    var st = window.__WG_VOX_STYLE ? window.__WG_VOX_STYLE.style : 0;
    // v52：-1 原样传入，格斗层会关闭画风 shader、直出原始场景。
    frame.contentWindow.postMessage({ wgStyle: st }, '*');
  } catch(_){}
}
frame.addEventListener('load', function(){ wgSendStyle(); wgSendShadow(); });
window.addEventListener('wgvoxstylechange', function(){
  if (window.__battleActive) wgSendStyle();
});
// v54：主壳阴影开关同步到格斗层（含非原始画风自动关影）
function wgSendShadow(){
  try {
    var v = window.__WG_VOX_SHADOW || {};
    // v56：主壳没显式碰过「影」时，进战斗默认关掉跟随角色的脚底影。
    var on = (typeof v.touched === 'boolean' && v.touched) ? !!v.on : false;
    frame.contentWindow.postMessage({ wgShadow: on }, '*');
  } catch(_){}
}
window.addEventListener('wgvoxshadowchange', function(){
  if (window.__battleActive) wgSendShadow();
});
window.__exitBattle = function(){
  if (!window.__battleActive) return;
  window.__battleActive = false;
  layer.classList.remove('on');
  entry.style.display = 'flex';
  try { frame.contentWindow.postMessage({wgCmd:'pause'}, '*'); } catch(_){}
  say('返 回 江 湖');
};
entry.addEventListener('click', function(e){ e.stopPropagation(); window.__enterBattle(); });
back.addEventListener('click', function(e){ e.stopPropagation(); window.__exitBattle(); });
// 格斗游戏内部若发出 wgExit 消息（可选退出通道），回到沙盘
window.addEventListener('message', function(e){
  if (e.data && (e.data.wgExit === true || e.data.wgCmd === 'exitBattle')) window.__exitBattle();
  // v54：格斗层初始化完成后重发当前画风与阴影，避免首帧消息丢失
  if (e.data && e.data.wgShadowReady === true){ wgSendStyle(); wgSendShadow(); }
  // v54：格斗层「影」按钮回写主壳（只在值变化时写，避免消息往返死循环）
  if (e.data && typeof e.data.wgShadow === 'boolean' && window.__WG_VOX_SHADOW
      && e.data.wgShadow !== window.__WG_VOX_SHADOW.on)
    window.__WG_VOX_SHADOW.set(e.data.wgShadow);
});
// 支持 ?battle=1 直接进战斗，便于自动化验证
if (new URLSearchParams(location.search).get('battle') === '1') {
  setTimeout(function(){ window.__enterBattle(); }, 400);
}
})();
</script>
'''.replace('__BATTLE_B64__', B64)
assert h.count('</body>') == 1
h = h.replace('</body>', BRIDGE + '\n</body>', 1)

# 10) 标题
h = h.replace('<title>体素江湖 · 水墨沙盘</title>',
              '<title>水墨异人 · 体素江湖｜群侠传</title>', 1)

wr(DST, h, crlf)
print('wrote', DST, round(os.path.getsize(DST)/1048576, 2), 'MB')
