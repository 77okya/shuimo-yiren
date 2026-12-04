# -*- coding: utf-8 -*-
"""把 style_shader.js 内联进画风实验室模板，产出单文件离线 HTML。"""
import io, os

ROOT = r'C:/Users/zjf/WorkBuddy/2026-10-19-08-21-23'
TPL = os.path.join(ROOT, '.tmp', 'style_lab_template.html')
SHADER = os.path.join(ROOT, '.tmp', 'style_shader.js')
DST = os.path.join(ROOT, 'outputs', '水墨异人_画风切换着色器.html')

h = io.open(TPL, encoding='utf-8').read()
s = io.open(SHADER, encoding='utf-8').read()
assert '</script' not in s.lower(), 'shader source contains </script'
assert '/*__STYLE_SHADER__*/' in h, 'anchor missing'
h = h.replace('/*__STYLE_SHADER__*/', s, 1)
io.open(DST, 'w', encoding='utf-8').write(h)
print('wrote', DST, round(os.path.getsize(DST)/1024), 'KB')
