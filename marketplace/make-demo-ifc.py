#!/usr/bin/env python3
"""Builds marketplace/demo-project/demo-house.ifc: the demo house of make-demo.py as IFC4 (two storeys, walls with
openings, doors, windows, slabs, spaces, furniture). Needs IfcOpenShell: pip install ifcopenshell (in a venv).
Run: python3 marketplace/make-demo-ifc.py"""
import os

import numpy as np
import ifcopenshell
import ifcopenshell.api as api
import ifcopenshell.api.aggregate
import ifcopenshell.api.context
import ifcopenshell.api.feature
import ifcopenshell.api.geometry
import ifcopenshell.api.project
import ifcopenshell.api.root
import ifcopenshell.api.spatial
import ifcopenshell.api.style
import ifcopenshell.api.unit

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'demo-project', 'demo-house.ifc')

f = api.project.create_file(version='IFC4')
project = api.root.create_entity(f, ifc_class='IfcProject', name='Demo house')
api.unit.assign_unit(f, length={'is_metric': True, 'raw': 'METERS'})
model = api.context.add_context(f, context_type='Model')
body = api.context.add_context(f, context_type='Model', context_identifier='Body', target_view='MODEL_VIEW', parent=model)

site = api.root.create_entity(f, ifc_class='IfcSite', name='Site')
building = api.root.create_entity(f, ifc_class='IfcBuilding', name='Demo house')
api.aggregate.assign_object(f, products=[site], relating_object=project)
api.aggregate.assign_object(f, products=[building], relating_object=site)


def placement(product, x=0.0, y=0.0, z=0.0, angle=0.0):
    matrix = np.eye(4)
    c, s = np.cos(angle), np.sin(angle)
    matrix[:3, :3] = [[c, -s, 0], [s, c, 0], [0, 0, 1]]
    matrix[:3, 3] = [x, y, z]
    api.geometry.edit_object_placement(f, product=product, matrix=matrix)


def colour(name, rgb, transparency=0.0):
    style = api.style.add_style(f, name=name)
    api.style.add_surface_style(f, style=style, ifc_class='IfcSurfaceStyleShading', attributes={
        'SurfaceColour': {'Name': None, 'Red': rgb[0], 'Green': rgb[1], 'Blue': rgb[2]},
        'Transparency': transparency})
    return style


WALL = colour('Wall', (0.91, 0.89, 0.85))
SLAB = colour('Slab', (0.78, 0.69, 0.54))
WOOD = colour('Wood', (0.62, 0.45, 0.28))
FABRIC = colour('Fabric', (0.30, 0.45, 0.62))
GLASS = colour('Glass', (0.70, 0.85, 0.95), 0.5)
FRAME = colour('Frame', (0.95, 0.95, 0.95))
SPACE = colour('Space', (0.6, 0.8, 0.6), 0.85)


def styled(product, representation, style):
    api.geometry.assign_representation(f, product=product, representation=representation)
    api.style.assign_representation_styles(f, shape_representation=representation, styles=[style])


def box(x, y, z, sx, sy, sz):
    """Mesh of a box, corners (x, y, z) and (x + sx, y + sy, z + sz), in the local system of its product."""
    v = [(x + dx * sx, y + dy * sy, z + dz * sz) for dz in (0, 1) for dy in (0, 1) for dx in (0, 1)]
    faces = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]
    return [list(map(list, v))], [[list(face) for face in faces]]


def mesh(product, boxes, style):
    vertices, faces = [], []
    for b in boxes:
        v, fc = box(*b)
        offset = len(vertices)
        vertices += v[0]
        faces += [[i + offset for i in face] for face in fc[0]]
    representation = api.geometry.add_mesh_representation(f, context=body, vertices=[vertices], faces=[faces])
    styled(product, representation, style)


def storey(name, elevation):
    s = api.root.create_entity(f, ifc_class='IfcBuildingStorey', name=name)
    s.Elevation = elevation
    api.aggregate.assign_object(f, products=[s], relating_object=building)
    placement(s, z=elevation)
    return s


AXES = {}


def wall(container, z, x1, y1, x2, y2, thickness, height=2.5, extend=0.0):
    """Wall on the axis (x1, y1)-(x2, y2); extend lengthens both ends (closed corners of the outer walls)."""
    w = api.root.create_entity(f, ifc_class='IfcWall', name='Wall')
    angle = float(np.arctan2(y2 - y1, x2 - x1))
    AXES[w.id()] = (x1, y1, angle, thickness, z, container)  # openings are measured from the axis start
    x1, y1 = x1 - np.cos(angle) * extend, y1 - np.sin(angle) * extend
    x2, y2 = x2 + np.cos(angle) * extend, y2 + np.sin(angle) * extend
    length = float(np.hypot(x2 - x1, y2 - y1))
    # The wall runs along local x, centred on its axis in local y
    nx, ny = -np.sin(angle) * thickness / 2, np.cos(angle) * thickness / 2
    placement(w, x1 - nx, y1 - ny, z, angle)
    representation = api.geometry.add_wall_representation(f, context=body, length=length, height=height, thickness=thickness)
    styled(w, representation, WALL)
    api.spatial.assign_container(f, products=[w], relating_structure=container)
    return w


def opening_in(w, along, bottom, width, height, filler_class, name):
    x1, y1, angle, thickness, z, container = AXES[w.id()]
    c, s = np.cos(angle), np.sin(angle)
    nx, ny = -s * (thickness / 2 + 0.05), c * (thickness / 2 + 0.05)
    opening = api.root.create_entity(f, ifc_class='IfcOpeningElement')
    placement(opening, x1 + c * (along - width / 2) - nx, y1 + s * (along - width / 2) - ny, z + bottom, angle)
    representation = api.geometry.add_wall_representation(f, context=body, length=width, height=height, thickness=thickness + 0.1)
    api.geometry.assign_representation(f, product=opening, representation=representation)
    api.feature.add_feature(f, feature=opening, element=w)
    # Frame and glass/leaf inside the opening
    filler = api.root.create_entity(f, ifc_class=filler_class, name=name)
    fx, fy = -s * thickness / 2, c * thickness / 2
    placement(filler, x1 + c * (along - width / 2) - fx, y1 + s * (along - width / 2) - fy, z + bottom, angle)
    t = thickness
    if filler_class == 'IfcDoor':
        mesh(filler, [(0, t * 0.4, 0, 0.05, t * 0.2, height), (width - 0.05, t * 0.4, 0, 0.05, t * 0.2, height),
                      (0, t * 0.4, height - 0.05, width, t * 0.2, 0.05)], FRAME)
    else:
        mesh(filler, [(0, t * 0.4, 0, width, t * 0.2, 0.06), (0, t * 0.4, height - 0.06, width, t * 0.2, 0.06),
                      (0, t * 0.4, 0, 0.06, t * 0.2, height), (width - 0.06, t * 0.4, 0, 0.06, t * 0.2, height)], FRAME)
    api.feature.add_filling(f, opening=opening, element=filler)
    api.spatial.assign_container(f, products=[filler], relating_structure=container)
    if filler_class == 'IfcWindow':
        glass = api.root.create_entity(f, ifc_class='IfcBuildingElementProxy', name=name + ' glass')
        placement(glass, x1 + c * (along - width / 2) - fx, y1 + s * (along - width / 2) - fy, z + bottom, angle)
        mesh(glass, [(0.06, t * 0.48, 0.06, width - 0.12, 0.01, height - 0.12)], GLASS)
        api.spatial.assign_container(f, products=[glass], relating_structure=container)


def slab(container, z, points, thickness, name='Floor slab'):
    s = api.root.create_entity(f, ifc_class='IfcSlab', name=name)
    placement(s, z=z - thickness)
    representation = api.geometry.add_slab_representation(f, context=body, depth=thickness, polyline=points)
    styled(s, representation, SLAB)
    api.spatial.assign_container(f, products=[s], relating_structure=container)


def space(container, z, points, name, long_name):
    sp = api.root.create_entity(f, ifc_class='IfcSpace', name=name)
    sp.LongName = long_name
    placement(sp, z=z)
    representation = api.geometry.add_slab_representation(f, context=body, depth=2.4, polyline=points)
    styled(sp, representation, SPACE)
    api.aggregate.assign_object(f, products=[sp], relating_object=container)


def furniture(container, z, name, x, y, sx, sy, sz, style):
    p = api.root.create_entity(f, ifc_class='IfcFurniture', name=name)
    placement(p, x - sx / 2, y - sy / 2, z)
    mesh(p, [(0, 0, 0, sx, sy, sz)], style)
    api.spatial.assign_container(f, products=[p], relating_structure=container)


OUTER = [(0, 0), (8, 0), (8, 6), (0, 6)]
# Decken bis an die Außenkante der Wände (Achse ± halbe Wanddicke), sonst sieht man eine Stufe
SLAB_OUTLINE = [(-0.125, -0.125), (8.125, -0.125), (8.125, 6.125), (-0.125, 6.125)]
for index, (name, z) in enumerate([('Ground floor', 0.0), ('Upper floor', 2.62)]):
    level = storey(name, z)
    slab(level, z, SLAB_OUTLINE, 0.12 if index else 0.2)
    walls = [wall(level, z, *OUTER[i], *OUTER[(i + 1) % 4], 0.25, extend=0.125) for i in range(4)]
    # South (y = 0) and north (y = 6) walls get windows, the ground floor a front door in the north wall
    for along in (1.5, 6.0):
        opening_in(walls[0], along, 0.9, 1.4, 1.3, 'IfcWindow', 'Window')
        opening_in(walls[2], 8 - along, 0.9, 1.2, 1.2, 'IfcWindow', 'Window')
    if index == 0:
        opening_in(walls[2], 6.0, 0.0, 1.0, 2.1, 'IfcDoor', 'Front door')
        opening_in(walls[1], 3.0, 0.9, 1.6, 1.3, 'IfcWindow', 'Window')
        inner = wall(level, z, 4.5, 0.125, 4.5, 5.875, 0.12)
        opening_in(inner, 3.0, 0.0, 0.9, 2.05, 'IfcDoor', 'Kitchen door')
        space(level, z, [(0.125, 0.125), (4.44, 0.125), (4.44, 5.875), (0.125, 5.875)], '0.01', 'Living room')
        space(level, z, [(4.56, 0.125), (7.875, 0.125), (7.875, 5.875), (4.56, 5.875)], '0.02', 'Kitchen')
        furniture(level, z, 'Table', 2.2, 3.2, 1.6, 0.9, 0.75, WOOD)
        furniture(level, z, 'Sofa', 2.2, 0.8, 2.0, 0.85, 0.8, FABRIC)
        furniture(level, z, 'Counter', 6.2, 5.55, 3.0, 0.6, 0.9, WOOD)
    else:
        inner = wall(level, z, 0.125, 3.0, 7.875, 3.0, 0.12)
        opening_in(inner, 4.0, 0.0, 0.9, 2.05, 'IfcDoor', 'Office door')
        space(level, z, [(0.125, 3.06), (7.875, 3.06), (7.875, 5.875), (0.125, 5.875)], '1.01', 'Bedroom')
        space(level, z, [(0.125, 0.125), (7.875, 0.125), (7.875, 2.94), (0.125, 2.94)], '1.02', 'Office')
        furniture(level, z, 'Bed', 4.0, 4.6, 2.0, 1.6, 0.5, FABRIC)
        furniture(level, z, 'Desk', 6.0, 0.8, 1.4, 0.7, 0.75, WOOD)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
f.write(OUT)
print(OUT)
