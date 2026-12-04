# -*- coding: utf-8 -*-
"""统一实验室：style_shader.js + v46 四款特效定义 → 单文件离线 HTML。"""
import io, os, re

ROOT = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23'
TPL = os.path.join(ROOT, '.tmp', 'style_hub_template.html')
SHADER = os.path.join(ROOT, '.tmp', 'style_shader.js')
OLD46 = os.path.join(ROOT, 'outputs', '水墨异人_着色器实验室.html')
DST = os.path.join(ROOT, 'outputs', '水墨异人_画风与着色器实验室.html')

h = io.open(TPL, encoding='utf-8').read()
s = io.open(SHADER, encoding='utf-8').read()
assert '</script' not in s.lower(), 'shader source contains </script'
assert '/*__STYLE_SHADER__*/' in h, 'style anchor missing'
h = h.replace('/*__STYLE_SHADER__*/', s, 1)

# 从 v46 页面精确抽取 COMMON 常量与 EFFECTS 数组（含四个效果的 GLSL 与参数）
old = io.open(OLD46, encoding='utf-8').read()
m1 = re.search(r'  const COMMON = `.*?`;\n\n  const EFFECTS = \[.*?\n  \];\n', old, re.S)
assert m1, 'cannot extract COMMON/EFFECTS from v46 lab'
fx = m1.group(0)
assert '</script' not in fx.lower()
assert '/*__FX_DEFS__*/' in h, 'fx anchor missing'
h = h.replace('/*__FX_DEFS__*/', fx, 1)

io.open(DST, 'w', encoding='utf-8').write(h)
print('wrote', DST, round(os.path.getsize(DST)/1024), 'KB; fx defs', len(fx), 'chars')
