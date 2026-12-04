# -*- coding: utf-8 -*-
"""把最新的 style_shader.js 同步进已打 v47 补丁的 world3d.js。"""
import io, os
ROOT = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23'
WORLD = os.path.join(ROOT, '.tmp', 'world3d.js')
SHADER = os.path.join(ROOT, '.tmp', 'style_shader.js')

b = open(WORLD, 'rb').read()
crlf = b'\r\n' in b[:4096]
w = b.decode('utf-8-sig').replace('\r\n', '\n')
start = w.find('/* ===== v47 画风切换 shader 核心（与独立实验室共用） ===== */')
end = w.find('/* ==========================================================\n   17.5 江湖世界')
assert start == 0 and end > start, 'v47 shader block anchors missing'
sh = io.open(SHADER, encoding='utf-8').read()
w = '/* ===== v47 画风切换 shader 核心（与独立实验室共用） ===== */\n' + sh + '\n' + w[end:]
if crlf:
    w = w.replace('\n', '\r\n')
open(WORLD, 'wb').write(w.encode('utf-8'))
print('synced style shader into world3d.js', round(len(sh)/1024), 'KB')
