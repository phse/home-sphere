#!/usr/bin/env python3
"""Builds marketplace/demo-project/demo-house.sh3d: a small two-level house with own simple models
(no models from the Sweet Home 3D catalog). Run: python3 marketplace/make-demo.py"""
import os
import zipfile
from xml.dom import minidom

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'demo-project', 'demo-house.sh3d')


def box_obj(material):
    """Unit box as OBJ with one material (the plugin scales it to the size of the piece)."""
    v = [(x, y, z) for x in (0, 1) for y in (0, 1) for z in (0, 1)]
    faces = [(1, 2, 4, 3), (5, 7, 8, 6), (1, 5, 6, 2), (3, 4, 8, 7), (1, 3, 7, 5), (2, 6, 8, 4)]
    lines = ['mtllib box.mtl', f'usemtl {material}'] + [f'v {x} {y} {z}' for x, y, z in v]
    lines += ['f ' + ' '.join(map(str, f)) for f in faces]
    return '\n'.join(lines) + '\n'


MTL = """newmtl wood
Kd 0.62 0.45 0.28
newmtl fabric
Kd 0.30 0.45 0.62
newmtl frame
Kd 0.95 0.95 0.95
newmtl glass
Kd 0.70 0.85 0.95
d 0.4
"""

MODELS = {'0/box.obj': box_obj('wood'), '1/box.obj': box_obj('fabric'), '2/box.obj': box_obj('frame')}


def walls(level, points, thickness, prefix):
    """Closed ring of walls through the points, joined at the corners."""
    n = len(points)
    out = []
    for i in range(n):
        (x1, y1), (x2, y2) = points[i], points[(i + 1) % n]
        out.append(f"<wall id='{prefix}{i}' level='{level}' wallAtStart='{prefix}{(i - 1) % n}' "
                   f"wallAtEnd='{prefix}{(i + 1) % n}' xStart='{x1}' yStart='{y1}' xEnd='{x2}' yEnd='{y2}' "
                   f"height='250' thickness='{thickness}' leftSideColor='FFE8E2D6' rightSideColor='FFF4F1EA'/>")
    return out


def room(level, name, points, color):
    pts = ''.join(f"<point x='{x}' y='{y}'/>" for x, y in points)
    return f"<room level='{level}' name='{name}' floorColor='{color}'>{pts}</room>"


def piece(tag, level, name, model, x, y, w, d, h, elevation=0, angle=0, extra=''):
    return (f"<{tag} level='{level}' name='{name}' model='{model}' x='{x}' y='{y}' elevation='{elevation}' "
            f"angle='{angle}' width='{w}' depth='{d}' height='{h}'{extra}/>")


outer = [(0, 0), (800, 0), (800, 600), (0, 600)]
items = [
    "<level id='eg' name='Ground floor' elevation='0' floorThickness='12' height='250' elevationIndex='0'/>",
    "<level id='og' name='Upper floor' elevation='262' floorThickness='12' height='250' elevationIndex='1'/>",
]
items += walls('eg', outer, 25, 'a')
items += walls('og', outer, 25, 'b')
items.append("<wall id='i0' level='eg' xStart='450' yStart='12.5' xEnd='450' yEnd='587.5' height='250' thickness='12'/>")
items.append("<wall id='i1' level='og' xStart='12.5' yStart='300' xEnd='787.5' yEnd='300' height='250' thickness='12'/>")
items.append(room('eg', 'Living room', [(12.5, 12.5), (444, 12.5), (444, 587.5), (12.5, 587.5)], 'FFC8B08A'))
items.append(room('eg', 'Kitchen', [(456, 12.5), (787.5, 12.5), (787.5, 587.5), (456, 587.5)], 'FFD9D4CC'))
items.append(room('og', 'Bedroom', [(12.5, 12.5), (787.5, 12.5), (787.5, 294), (12.5, 294)], 'FFB9C6B0'))
items.append(room('og', 'Office', [(12.5, 306), (787.5, 306), (787.5, 587.5), (12.5, 587.5)], 'FFC8B08A'))
# Doors reach the floor (cut from below), windows sit in the wall
items.append(piece('doorOrWindow', 'eg', 'Front door', '2/box.obj', 200, 600, 100, 25, 210))
items.append(piece('doorOrWindow', 'eg', 'Kitchen door', '2/box.obj', 450, 300, 90, 12, 205, angle='1.5707964'))
items.append(piece('doorOrWindow', 'og', 'Office door', '2/box.obj', 400, 300, 90, 12, 205))
for x in (150, 600):
    items.append(piece('doorOrWindow', 'eg', 'Window', '2/box.obj', x, 0, 140, 25, 130, elevation=90))
    items.append(piece('doorOrWindow', 'og', 'Window', '2/box.obj', x, 0, 140, 25, 130, elevation=90))
    items.append(piece('doorOrWindow', 'og', 'Window', '2/box.obj', x, 600, 120, 25, 120, elevation=90))
items.append(piece('doorOrWindow', 'eg', 'Window', '2/box.obj', 800, 300, 160, 25, 130, elevation=90, angle='1.5707964'))
items.append(piece('pieceOfFurniture', 'eg', 'Table', '0/box.obj', 220, 280, 160, 90, 75))
items.append(piece('pieceOfFurniture', 'eg', 'Sofa', '1/box.obj', 220, 520, 200, 85, 80))
items.append(piece('pieceOfFurniture', 'eg', 'Counter', '0/box.obj', 620, 45, 300, 60, 90))
items.append(piece('pieceOfFurniture', 'og', 'Bed', '1/box.obj', 400, 140, 160, 200, 50, angle='1.5707964'))
items.append(piece('pieceOfFurniture', 'og', 'Desk', '0/box.obj', 600, 520, 140, 70, 75))

xml = "<?xml version='1.0'?>\n<home version='7400' name='demo-house.sh3d' wallHeight='250'>\n" + '\n'.join(items) + '\n</home>\n'
minidom.parseString(xml)  # check before writing

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('Home.xml', xml)
    for path, text in MODELS.items():
        z.writestr(path, text)
        z.writestr(os.path.dirname(path) + '/box.mtl', MTL)
print(OUT)
