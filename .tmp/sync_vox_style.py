# -*- coding: utf-8 -*-
"""把 .tmp/style_shader.js 同步为体素主壳可 import 的 ES 模块（v50）。"""
import io, os
ROOT = os.path.dirname(os.path.abspath(__file__))
src = io.open(os.path.join(ROOT, 'style_shader.js'), encoding='utf-8').read()
assert src.count('const WG_STYLE_FRAG =') == 1
out = """/* 自动由 .tmp/style_shader.js 同步，勿手改。 */
""" + src.replace('const WG_STYLE_VERT =', 'export const WG_STYLE_VERT =', 1) \
         .replace('const WG_STYLE_FRAG =', 'export const WG_STYLE_FRAG =', 1) + "\n"
io.open(os.path.join(ROOT, 'wg_style_frag.mjs'), 'w', encoding='utf-8').write(out)
print('synced wg_style_frag.mjs', len(out))
