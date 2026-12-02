"""
Build the snow-exposure scene from data/warehouse/3d/<tripId>.json and render it.

    blender --background --factory-startup --python scripts/blender/build_scene.py -- <in.json> <out.png> <out.blend>

(npm run render:3d <tripId> runs this.) Everything comes from the JSON, which
holds get_snow_exposure's output and the terrain grids built from AWS Terrain
Tiles:

  - terrain: a mesh from the real heights, 10 km x 10 km around each resort's
    coordinates, at true horizontal scale, heights exaggerated x1.5 and labelled
    so. Faces above the leg's snow line are white.
  - contours at the snow line (dashed when estimated), the village level from the
    itinerary, and the lowest and highest lift points. dim_resort gives those as
    elevations only, so they are drawn as levels, not points. A level the area
    never reaches is stated, not drawn.
  - a pin at dim_resort's coordinates, labelled as exactly that.
  - one headline: what the trip has nothing for on its snow days.

A leg without terrain (no resort, or no tiles) keeps the old schematic in its
own place beside the others: the band between dim_resort's lowest and highest
lift points when there is a resort, and always a label saying the terrain is
missing and why. Nothing is faked.
"""

import json
import math
import sys

import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:]
IN_JSON, OUT_PNG, OUT_BLEND = args[0], args[1], args[2]
data = json.load(open(IN_JSON))

SPACING = 13.0    # km between resort centres
SCHEMATIC_GAP = 10.5      # km from the last terrain centre to the first schematic
SCHEMATIC_SPACING = 7.5   # km between schematics
labels = []       # billboarded to the camera at the end
captions = []     # per-resort notes, drawn fixed to the camera where they stay readable


def mat(name, rgba):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.diffuse_color = rgba
    return m


SNOW = mat("snow", (0.97, 0.97, 0.98, 1))
ROCK = mat("rock", (0.55, 0.50, 0.42, 1))
SNOWLINE = mat("snowline", (0.10, 0.45, 0.95, 1))
VILLAGE = mat("village", (0.95, 0.55, 0.10, 1))
LIFT = mat("lift", (0.15, 0.15, 0.15, 1))
PIN = mat("pin", (0.80, 0.10, 0.10, 1))
INK = mat("ink", (0.08, 0.08, 0.08, 1))
BAND = mat("band", (0.80, 0.80, 0.78, 1))


def link(obj):
    bpy.context.collection.objects.link(obj)
    return obj


def text(body, loc, size, material=INK, align="CENTER", billboard=True):
    cu = bpy.data.curves.new("t", "FONT")
    cu.body = body
    cu.size = size
    cu.align_x = align
    obj = link(bpy.data.objects.new("t", cu))
    obj.location = loc
    obj.data.materials.append(material)
    if billboard:
        labels.append(obj)
    return obj


def segment(a, b, radius, material, name="seg"):
    """A thin box from a to b."""
    a, b = Vector(a), Vector(b)
    d = b - a
    if d.length < 1e-6:
        return
    me = bpy.data.meshes.new(name)
    r = radius
    v = [(-r, -r, 0), (r, -r, 0), (r, r, 0), (-r, r, 0), (-r, -r, d.length), (r, -r, d.length), (r, r, d.length), (-r, r, d.length)]
    f = [(0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    me.from_pydata(v, [], f)
    obj = link(bpy.data.objects.new(name, me))
    obj.location = a
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d.normalized())
    obj.data.materials.append(material)


def contour(level_obj, ox, exag, material, dashed=False, lift=0.012):
    zz = level_obj["level_m"] / 1000.0 * exag + lift
    for s in level_obj["segments"]:
        x1, y1, x2, y2 = s
        mx, my = (x1 + x2) / 2000.0, (y1 + y2) / 2000.0
        if dashed and int(math.floor((mx + my) / 0.18)) % 2:
            continue
        segment((ox + x1 / 1000.0, y1 / 1000.0, zz), (ox + x2 / 1000.0, y2 / 1000.0, zz), 0.018, material)


def terrain_mesh(t, ox, exag, white_above):
    g = t["grid"]
    n, cell, half = g["n"], g["cell_m"] / 1000.0, g["half_m"] / 1000.0
    h = g["heights"]
    verts = [(ox - half + c * cell, -half + r * cell, h[r * n + c] / 1000.0 * exag) for r in range(n) for c in range(n)]
    faces, idx = [], []
    for r in range(n - 1):
        for c in range(n - 1):
            a = r * n + c
            faces.append((a, a + 1, a + n + 1, a + n))
            mean = (h[a] + h[a + 1] + h[a + n + 1] + h[a + n]) / 4.0
            idx.append(0 if (white_above is not None and mean >= white_above) else 1)
    me = bpy.data.meshes.new("terrain")
    me.from_pydata(verts, [], faces)
    me.materials.append(SNOW)
    me.materials.append(ROCK)
    for p, i in zip(me.polygons, idx):
        p.material_index = i
        p.use_smooth = True
    link(bpy.data.objects.new("terrain", me))


def schematic(leg, ox, exag, reason):
    r = leg.get("resort")
    if r and r.get("lowest_point_m") is not None:
        lo, hi = r["lowest_point_m"] / 1000.0 * exag, r["highest_point_m"] / 1000.0 * exag
        me = bpy.data.meshes.new("band")
        me.from_pydata([(ox - 3, 0, lo), (ox + 3, 0, lo), (ox + 0.6, 0, hi), (ox - 0.6, 0, hi)], [], [(0, 1, 2, 3)])
        me.materials.append(BAND)
        link(bpy.data.objects.new("band", me))
        top = hi
    else:
        top = 2.0
    text("%s\nno terrain drawn: %s" % (leg["leg_id"], reason), (ox, 0, top + 0.8), 0.42)


# ---------------------------------------------------------------------------

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)

legs = data["legs"]
shown = [l for l in legs if data["terrain"][l["leg_id"]]["status"] == "ok"]
missing = [l for l in legs if l not in shown]
exag = data["terrain"][shown[0]["leg_id"]]["vertical_exaggeration"] if shown else 1.5
peak = 0.0

for i, leg in enumerate(shown):
    t = data["terrain"][leg["leg_id"]]
    ox = i * SPACING
    terrain_mesh(t, ox, exag, t["white_above_m"])
    g = t["grid"]
    top = g["max_m"] / 1000.0 * exag
    peak = max(peak, top)
    r = leg["resort"]

    for s in t["snow"]:
        contour(s, ox, exag, SNOWLINE, dashed=s["estimated"])
    if t["village"]:
        contour(t["village"], ox, exag, VILLAGE)
    for lv in (t["lowest_lift"], t["highest_lift"]):
        if lv:
            contour(lv, ox, exag, LIFT, dashed=True)

    cz = g["center_m"] / 1000.0 * exag
    segment((ox, 0, cz), (ox, 0, cz + 1.1), 0.03, PIN)
    text("resort coordinates (ground %d m)" % g["center_m"], (ox, 0, cz + 1.4), 0.42, PIN)

    notes = ["white above %s" % ("%d m (estimated snow line)" % t["white_above_m"] if t["white_above_m"] is not None else "nothing: no snow line")]
    for lv in t["snow"] + [t["village"], t["lowest_lift"], t["highest_lift"]]:
        if lv:
            notes.append(lv["note"])
    captions.append("%s: %s." % (r["resort_name"], "; ".join(notes)))
    text(r["resort_name"], (ox, 0, top + 1.2), 0.62)

# A leg without terrain keeps the schematic, in its own place after the real
# ones, saying why. Never a fake surface. The schematic is 6 km wide, not 10,
# so it sits closer than a terrain block would.
last = (len(shown) - 1) * SPACING if shown else None
for leg in missing:
    reason = data["terrain"][leg["leg_id"]]["reason"]
    last = 0.0 if last is None else last + (SCHEMATIC_GAP if leg is missing[0] and shown else SCHEMATIC_SPACING)
    schematic(leg, last, exag, reason)
    r = leg.get("resort")
    if r and r.get("lowest_point_m") is not None:
        peak = max(peak, r["highest_point_m"] / 1000.0 * exag)
        captions.append("%s: schematic band between the lowest and highest lift point only, no terrain drawn (%s)." % (leg["leg_id"], reason))
    else:
        captions.append("%s: nothing drawn but its label, no terrain and no lift elevations (%s)." % (leg["leg_id"], reason))

# Camera: perspective, three-quarter view from the south-east, looking at the middle.
span = last or 0.0
target = link(bpy.data.objects.new("target", None))
target.location = (span / 2, 1.0, peak * 0.42)
cam = link(bpy.data.objects.new("camera", bpy.data.cameras.new("camera")))
cam.data.lens = 35
cam.location = (span / 2 + 6.5, -(span * 0.62 + 22.5), peak + 13.0)
track = cam.constraints.new("TRACK_TO")
track.target = target
track.track_axis = "TRACK_NEGATIVE_Z"
track.up_axis = "UP_Y"
bpy.context.view_layer.update()
cam_rot = cam.matrix_world.to_euler()
for obj in labels:
    obj.rotation_euler = cam_rot


def hud(body, x, y, size):
    """Text fixed to the camera, for the headline and the provenance line."""
    o = text(body, (0, 0, 0), size, INK, align="LEFT", billboard=False)
    # One unit in front of the lens, scaled to match: close enough that no
    # terrain is ever in front of it, and nothing casts its shadow on the scene.
    o.parent = cam
    o.location = (x / 10.0, y / 10.0, -1.0)
    o.scale = (0.1, 0.1, 0.1)
    o.rotation_euler = (0, 0, 0)
    return o


def wrap(body, width):
    out, line = [], ""
    for word in body.split():
        if line and len(line) + 1 + len(word) > width:
            out.append(line)
            line = word
        else:
            line = (line + " " + word).strip()
    return out + [line] if line else out


y = 2.6
for line in wrap(data["headline"]["text"], 78):
    hud(line, -4.95, y, 0.21)
    y -= 0.29

foot = []
for c in captions:
    foot += wrap(c, 150)
foot += wrap("Terrain: AWS Terrain Tiles (EU-DEM, Copernicus; tiles and hashes on the dataset card), 10 x 10 km around each resort's coordinates, true horizontal scale, heights x%.1f. Blue: snow line, dashed when estimated. Orange: village level from the itinerary. Dark dashed: highest and lowest lift point, as elevations only (dim_resort has no positions)." % exag, 150)
y = -2.78 + 0.165 * (len(foot) - 1)
for line in foot:
    hud(line, -4.95, y, 0.105)
    y -= 0.165

scene = bpy.context.scene
scene.camera = cam
scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "MATERIAL"
scene.display.shading.show_shadows = False
scene.display.shading.show_cavity = True
scene.display.shading.background_type = "VIEWPORT"
scene.display.shading.background_color = (0.86, 0.90, 0.95)
scene.render.resolution_x = 1920
scene.render.resolution_y = 1080
scene.view_settings.view_transform = "Standard"
scene.render.filepath = OUT_PNG

bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
print("rendered", OUT_PNG, "saved", OUT_BLEND)
