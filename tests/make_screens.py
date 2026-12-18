#!/usr/bin/env python3
"""Synthesize small, low-contrast DHL scanner screens for the OCR accuracy test.

Writes PNGs and a ground-truth JSON file. Text is drawn sharp, then resampled
down so the glyphs look like a phone photo of a small LCD.
"""
import json
import os
import random
import sys

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
FONTB = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

SCREENS = {
    'typical': {
        'blocks': [
            ['ANDREW MINNELLI', '5 Pinewood Cir', 'Rancho Mirage, CA 92270'],
            ['MARIA ARIAS', 'Olancha Road, 68890 Apt A', 'Cathedral City, CA 92234'],
            ['JONATHAN KINDRON', '5300 E Waverly Dr, Apt N5101', 'Palm Springs, CA 92264'],
            ['MCLAREN RANCHO MIRAGE', '71387 Highway 111', 'Rancho Mirage, CA 92270'],
            ['RESICK LAWRENCE', '242 Via Padua', 'Rancho Mirage, CA 92270-5636'],
        ],
        'expect': [
            {'name': 'ANDREW MINNELLI', 'addr': '5 Pinewood Cir', 'city': 'Rancho Mirage', 'zip': '92270', 'notes': ''},
            {'name': 'MARIA ARIAS', 'addr': '68890 Olancha Rd', 'city': 'Cathedral City', 'zip': '92234', 'notes': 'Apt A'},
            {'name': 'JONATHAN KINDRON', 'addr': '5300 E Waverly Dr', 'city': 'Palm Springs', 'zip': '92264', 'notes': 'Apt N5101'},
            {'name': 'MCLAREN RANCHO MIRAGE', 'addr': '71387 Highway 111', 'city': 'Rancho Mirage', 'zip': '92270', 'notes': ''},
            {'name': 'RESICK LAWRENCE', 'addr': '242 Via Padua', 'city': 'Rancho Mirage', 'zip': '92270', 'notes': ''},
        ],
        'font': 28, 'width': 780, 'fg': (68, 70, 66), 'bg': (186, 186, 178),
        'blur': 0.6, 'contrast': 0.62, 'noise': 10, 'jpeg': 60, 'down': 0.55, 'glare': 0, 'dark': False,
    },
    'small': {
        'blocks': [
            ['ANDREW MINNELLI', '5 Pinewood Cir', 'Rancho Mirage, CA 92270'],
            ['MARIA ARIAS', 'Olancha Road, 68890 Apt A', 'Cathedral City, CA 92234'],
            ['RESICK LAWRENCE', '242 Via Padua', 'Rancho Mirage, CA 92270-5636'],
        ],
        'expect': [
            {'name': 'ANDREW MINNELLI', 'addr': '5 Pinewood Cir', 'city': 'Rancho Mirage', 'zip': '92270', 'notes': ''},
            {'name': 'MARIA ARIAS', 'addr': '68890 Olancha Rd', 'city': 'Cathedral City', 'zip': '92234', 'notes': 'Apt A'},
            {'name': 'RESICK LAWRENCE', 'addr': '242 Via Padua', 'city': 'Rancho Mirage', 'zip': '92270', 'notes': ''},
        ],
        'font': 24, 'width': 680, 'fg': (72, 74, 70), 'bg': (176, 176, 170),
        'blur': 0.4, 'contrast': 0.58, 'noise': 6, 'jpeg': 64, 'down': 0.55, 'glare': 0, 'dark': False,
    },
    'glare': {
        'blocks': [
            ['JONATHAN KINDRON', '5300 E Waverly Dr, Apt N5101', 'Palm Springs, CA 92264'],
            ['MCLAREN RANCHO MIRAGE', '71387 Highway 111', 'Rancho Mirage, CA 92270'],
        ],
        'expect': [
            {'name': 'JONATHAN KINDRON', 'addr': '5300 E Waverly Dr', 'city': 'Palm Springs', 'zip': '92264', 'notes': 'Apt N5101'},
            {'name': 'MCLAREN RANCHO MIRAGE', 'addr': '71387 Highway 111', 'city': 'Rancho Mirage', 'zip': '92270', 'notes': ''},
        ],
        'font': 26, 'width': 760, 'fg': (62, 64, 60), 'bg': (180, 180, 174),
        'blur': 0.4, 'contrast': 0.62, 'noise': 7, 'jpeg': 62, 'down': 0.58, 'glare': 150, 'dark': False,
    },
    'dark': {
        'blocks': [
            ['ANDREW MINNELLI', '5 Pinewood Cir', 'Rancho Mirage, CA 92270'],
            ['MARIA ARIAS', 'Olancha Road, 68890 Apt A', 'Cathedral City, CA 92234'],
            ['MCLAREN RANCHO MIRAGE', '71387 Highway 111', 'Rancho Mirage, CA 92270'],
        ],
        'expect': [
            {'name': 'ANDREW MINNELLI', 'addr': '5 Pinewood Cir', 'city': 'Rancho Mirage', 'zip': '92270', 'notes': ''},
            {'name': 'MARIA ARIAS', 'addr': '68890 Olancha Rd', 'city': 'Cathedral City', 'zip': '92234', 'notes': 'Apt A'},
            {'name': 'MCLAREN RANCHO MIRAGE', 'addr': '71387 Highway 111', 'city': 'Rancho Mirage', 'zip': '92270', 'notes': ''},
        ],
        'font': 26, 'width': 740, 'fg': (168, 172, 164), 'bg': (36, 40, 38),
        'blur': 0.45, 'contrast': 0.7, 'noise': 8, 'jpeg': 60, 'down': 0.55, 'glare': 0, 'dark': True,
    },
    'quirks': {
        'blocks': [
            ['MARIA ARIAS', 'Olancha Road, 6889O Apt A', 'Cathedral City, CA 92234'],
            ['JONATHAN KINDRON', '5O30 East Waverly Drive, Apt N5101', 'Palm Spr1ngs, CA 92264'],
            ['RESICK LAWRENCE', '242 Via Padua', 'Ranch0 Mirage, CA 9227O-5636'],
        ],
        'expect': [
            {'name': 'MARIA ARIAS', 'addr': '68890 Olancha Rd', 'city': 'Cathedral City', 'zip': '92234', 'notes': 'Apt A'},
            {'name': 'JONATHAN KINDRON', 'addr': '5030 E Waverly Dr', 'city': 'Palm Springs', 'zip': '92264', 'notes': 'Apt N5101'},
            {'name': 'RESICK LAWRENCE', 'addr': '242 Via Padua', 'city': 'Rancho Mirage', 'zip': '92270', 'notes': ''},
        ],
        'font': 26, 'width': 820, 'fg': (58, 60, 56), 'bg': (190, 190, 184),
        'blur': 0.35, 'contrast': 0.66, 'noise': 6, 'jpeg': 70, 'down': 0.6, 'glare': 0, 'dark': False,
    },
    'dups': {
        'blocks': [
            ['JEFFREY BRADLEY', '68 Dartmouth Drive', 'Rancho Mirage, CA 92270'],
            ['STEVEN LAKE', '68 Dartmouth Drive', 'Rancho Mirage, CA 92270'],
        ],
        'expect': [
            {'name': 'JEFFREY BRADLEY', 'addr': '68 Dartmouth Dr', 'city': 'Rancho Mirage', 'zip': '92270', 'notes': ''},
            {'name': 'STEVEN LAKE', 'addr': '68 Dartmouth Dr', 'city': 'Rancho Mirage', 'zip': '92270', 'notes': ''},
        ],
        'font': 26, 'width': 720, 'fg': (64, 66, 62), 'bg': (184, 184, 176),
        'blur': 0.5, 'contrast': 0.6, 'noise': 9, 'jpeg': 58, 'down': 0.55, 'glare': 0, 'dark': False,
    },
}


def noise(img, amount, seed):
    rnd = random.Random(seed)
    px = img.load()
    w, h = img.size
    for y in range(0, h, 1):
        for x in range(0, w, 1):
            if rnd.random() > 0.55:
                continue
            j = rnd.randint(-amount, amount)
            r, g, b = px[x, y]
            px[x, y] = (max(0, min(255, r + j)), max(0, min(255, g + j)), max(0, min(255, b + j)))
    return img


def glare(img, strength):
    # Phone-flash wash from the top-right. Text is still there, just faint.
    w, h = img.size
    mask = Image.new('L', (w, h), 0)
    px = mask.load()
    for y in range(h):
        for x in range(w):
            t = (x / w) * 0.85 + (1 - y / h) * 0.75 - 0.25
            if t < 0:
                continue
            px[x, y] = int(min(255, strength * t))
    overlay = Image.new('RGB', (w, h), (248, 248, 244))
    return Image.composite(overlay, img, mask)


def render(spec, seed):
    font = ImageFont.truetype(FONT, spec['font'])
    fontb = ImageFont.truetype(FONTB, spec['font'] + 1)
    width = spec['width']
    line_h = int(spec['font'] * 1.35)
    gap = int(spec['font'] * 0.85)
    y = int(spec['font'] * 0.8)
    height = y + len(spec['blocks']) * (line_h * 3 + gap) + int(spec['font'])
    img = Image.new('RGB', (width, height), spec['bg'])
    draw = ImageDraw.Draw(img)
    for block in spec['blocks']:
        draw.text((18, y), block[0], font=fontb, fill=spec['fg'])
        y += line_h
        draw.text((18, y), block[1], font=font, fill=spec['fg'])
        y += line_h
        draw.text((18, y), block[2], font=font, fill=spec['fg'])
        y += line_h + gap
    if spec['down'] and spec['down'] < 1:
        img = img.resize((max(1, int(img.width * spec['down'])), max(1, int(img.height * spec['down']))), Image.Resampling.LANCZOS)
    if spec['blur']:
        img = img.filter(ImageFilter.GaussianBlur(radius=spec['blur']))
    if spec['contrast'] and spec['contrast'] != 1:
        img = ImageEnhance.Contrast(img).enhance(spec['contrast'])
    if spec['glare']:
        img = glare(img, spec['glare'])
    if spec['noise']:
        img = noise(img, spec['noise'], seed)
    if spec['jpeg']:
        import io
        buf = io.BytesIO()
        img.save(buf, format='JPEG', quality=spec['jpeg'])
        buf.seek(0)
        img = Image.open(buf).convert('RGB')
    return img


def main():
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    manifest = []
    for i, (name, spec) in enumerate(SCREENS.items()):
        img = render(spec, 1000 + i)
        path = os.path.join(out, name + '.png')
        img.save(path, format='PNG')
        manifest.append({'name': name, 'file': path, 'w': img.width, 'h': img.height, 'expect': spec['expect']})
        print(f'{name} {img.width}x{img.height}', file=sys.stderr)
    json.dump(manifest, sys.stdout)


if __name__ == '__main__':
    main()
