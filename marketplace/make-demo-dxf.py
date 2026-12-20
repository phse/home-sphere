#!/usr/bin/env python3
"""Builds marketplace/demo-project/demo-house.dxf: the ground floor of the demo house as a 2D CAD drawing in cm
(layers for walls, doors, windows, furniture, texts and dimensions; furniture as blocks, door swings as arcs).
Needs ezdxf: pip install ezdxf (in a venv). Run: python3 marketplace/make-demo-dxf.py"""
import os

import ezdxf
from ezdxf import units

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'demo-project', 'demo-house.dxf')

doc = ezdxf.new('R2010', setup=True)
doc.units = units.CM
msp = doc.modelspace()

for name, color in [('WALLS', 7), ('DOORS', 1), ('WINDOWS', 5), ('FURNITURE', 3), ('TEXT', 7), ('DIMENSIONS', 8), ('GARDEN', 94)]:
    doc.layers.add(name, color=color)

# Walls: outer and inner outline of the 25 cm outer walls, 12 cm inner wall, with gaps for door and windows
T = 25
msp.add_lwpolyline([(0, 0), (800, 0), (800, 600), (0, 600)], close=True, dxfattribs={'layer': 'WALLS'})
msp.add_lwpolyline([(T, T), (800 - T, T), (800 - T, 600 - T), (T, 600 - T)], close=True, dxfattribs={'layer': 'WALLS'})
msp.add_lwpolyline([(444, T), (456, T), (456, 255), (444, 255)], close=False, dxfattribs={'layer': 'WALLS'})
msp.add_lwpolyline([(444, 600 - T), (456, 600 - T), (456, 345), (444, 345)], close=False, dxfattribs={'layer': 'WALLS'})
# Wall hatching as a solid fill is left out; the walls are double lines as in most plans

# Windows: three lines in the wall
for x1, x2 in [(80, 220), (530, 670)]:
    for y in (0, T / 2, T):
        msp.add_line((x1, y), (x2, y), dxfattribs={'layer': 'WINDOWS'})
for y1, y2 in [(220, 380)]:
    for x in (800 - T, 800 - T / 2, 800):
        msp.add_line((x, y1), (x, y2), dxfattribs={'layer': 'WINDOWS'})

# Doors: leaf and swing (arc with a bulge polyline for the kitchen door)
msp.add_line((550, 600), (550, 500), dxfattribs={'layer': 'DOORS'})
msp.add_arc((550, 600), 100, 270, 0, dxfattribs={'layer': 'DOORS'})
msp.add_line((456, 255), (546, 255), dxfattribs={'layer': 'DOORS'})
# Quarter circle as a polyline bulge (tan(90°/4))
msp.add_lwpolyline([(546, 255, 0.414214), (456, 345, 0)], format='xyb', dxfattribs={'layer': 'DOORS'})

# Furniture as blocks
table = doc.blocks.new('TABLE')
table.add_lwpolyline([(-80, -45), (80, -45), (80, 45), (-80, 45)], close=True)
for x in (-50, 0, 50):
    for y in (-65, 65):
        table.add_circle((x, y), 18)
sofa = doc.blocks.new('SOFA')
sofa.add_lwpolyline([(-100, -42), (100, -42), (100, 42), (-100, 42)], close=True)
sofa.add_lwpolyline([(-80, -42), (-80, 20), (80, 20), (80, -42)])
sofa.add_text('Sofa', height=12, dxfattribs={'insert': (-14, -20)})
msp.add_blockref('TABLE', (220, 280), dxfattribs={'layer': 'FURNITURE'})
msp.add_blockref('SOFA', (220, 515), dxfattribs={'layer': 'FURNITURE', 'rotation': 180})
msp.add_lwpolyline([(470, 40), (770, 40), (770, 100), (470, 100)], close=True, dxfattribs={'layer': 'FURNITURE'})
msp.add_circle((620, 450), 55, dxfattribs={'layer': 'FURNITURE'})  # round kitchen table
msp.add_ellipse((620, 450), major_axis=(30, 0), ratio=0.5, dxfattribs={'layer': 'FURNITURE'})  # bowl

# Room names and a note with formatting
msp.add_text('Living room', height=20, dxfattribs={'layer': 'TEXT', 'insert': (150, 180)})
msp.add_text('Kitchen', height=20, dxfattribs={'layer': 'TEXT', 'insert': (580, 300)})
msp.add_mtext('Ground floor\\P{\\H0.7x;scale 1:50, cm}', dxfattribs={'layer': 'TEXT', 'char_height': 18, 'insert': (0, -60)})

DIM = {'dimtxt': 15, 'dimasz': 12, 'dimexe': 5, 'dimexo': 5, 'dimdec': 0, 'dimblk': 'ARCHTICK'}
# Dimensions (rendered by ezdxf into anonymous blocks, like CAD programs do)
dim = msp.add_linear_dim(base=(0, 640), p1=(0, 600), p2=(800, 600), dimstyle='Standard', override=DIM, dxfattribs={'layer': 'DIMENSIONS'})
dim.render()
dim = msp.add_linear_dim(base=(-40, 0), p1=(0, 0), p2=(0, 600), angle=90, dimstyle='Standard', override=DIM, dxfattribs={'layer': 'DIMENSIONS'})
dim.render()

# Garden path as a spline
msp.add_spline([(800, 300), (900, 260), (980, 350), (1060, 300)], dxfattribs={'layer': 'GARDEN'})

os.makedirs(os.path.dirname(OUT), exist_ok=True)
doc.saveas(OUT)
print(OUT)
