"""
Build the snow-exposure scene from data/warehouse/3d/<tripId>.json and render it.

    blender --background --factory-startup --python scripts/blender/build_scene.py -- <in.json> <out.png> <out.blend>

(npm run render:3d <tripId> runs this.) Everything comes from the JSON, which
holds get_snow_exposure's output, the terrain grids built from AWS Terrain
Tiles, and the coverage of each leg's ski days:

  - terrain: a mesh from the real heights, 10 km x 10 km around each resort's
    coordinates, at true horizontal scale, heights exaggerated x1.5 and labelled
    so. Faces above the leg's snow line are white.
  - contours at the snow line (dashed when estimated), the village level from the
    itinerary, and the lowest and highest lift points. dim_resort gives those as
    elevations only, so they are drawn as levels, not points. A level the area
    never reaches is stated, not drawn.
  - a pin at dim_resort's coordinates.
  - a strip of tiles in front of each leg: one tile per capability the leg's
    ski days need, coloured gap, covered or provided on site, with the counts.
  - one headline: what the trip is missing on its ski days, from the coverage
    page's own summary function.
  - a legend for every colour that is drawn.

A leg without terrain (no resort, or no tiles) keeps its place beside the
others: its strip, the old schematic band between dim_resort's lowest and
highest lift points when there is a resort, and always a label saying the
terrain is missing and why. Nothing is faked.

The legs stand in a row across the view, each terrain square still north-up.
The camera is a perspective three-quarter view from the south-east, moved to
where the geometry just fills the frame's width; the frame's height is then
cropped to the headline, the labels, the geometry and the legend. All text is
fixed to the camera and sized in output pixels, so no label is smaller than
MIN_PX whatever the terrain's distance. The per-level notes that used to be
small print in the image are on the conditions page, read from the same JSON.
"""

import json
import math
import sys

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:]
IN_JSON, OUT_PNG, OUT_BLEND = args[0], args[1], args[2]
data = json.load(open(IN_JSON))

RX = 1920             # output width in pixels; the height is cropped to the content
FIT_MARGIN = 0.035    # how far the camera backs off from a frame-filling fit
MARGIN = 44           # px, frame edge to text
HEAD_PX = 58          # headline
NAME_PX = 56          # leg names
MIN_PX = 40           # every other label: nothing in the image is smaller
LINE = 1.22           # line height, in text sizes

SPACING = 15.0            # km between leg centres, across the view
STRIP_LENGTH = 13.0       # km, the longest strip
STRIP_DEPTH = 1.2         # km, front to back
STRIP_HEIGHT = 0.5        # km
STRIP_OFFSET = 8.2        # km from a leg's centre towards the camera
AZIMUTH = 30.0            # degrees east of due south the camera sits
ELEVATION = 29.0          # degrees above the horizon

# The legs stand in a row across the view, each terrain square still north-up,
# so every leg is the same distance away and none hides another.
_az = math.radians(AZIMUTH)
RIGHT = Vector((math.cos(_az), math.sin(_az), 0.0))    # screen-right, on the ground
NEAR = Vector((math.sin(_az), -math.cos(_az), 0.0))    # towards the camera, on the ground
UP = Vector((0.0, 0.0, 1.0))


def srgb(hex_):
    """A page colour (#rrggbb, sRGB) as the linear value Blender wants."""
    def lin(c):
        c /= 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (lin(int(hex_[1:3], 16)), lin(int(hex_[3:5], 16)), lin(int(hex_[5:7], 16)), 1)


def mat(name, rgba):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.diffuse_color = rgba
    m.roughness = 1.0
    m.metallic = 0.0
    return m


SNOW = mat("snow", (0.97, 0.97, 0.98, 1))
ROCK = mat("rock", (0.55, 0.50, 0.42, 1))
SNOWLINE = mat("snowline", (0.10, 0.45, 0.95, 1))
VILLAGE = mat("village", (0.95, 0.55, 0.10, 1))
LIFT = mat("lift", (0.15, 0.15, 0.15, 1))
PIN = mat("pin", (0.80, 0.10, 0.10, 1))
INK = mat("ink", (0.02, 0.03, 0.05, 1))
BAND = mat("band", (0.80, 0.80, 0.78, 1))
# The coverage page's own colours (app/globals.css: --bad, --accent, --good).
STATUS = {
    "gap": mat("gap", srgb("#a3271f")),
    "covered": mat("covered", srgb("#1f5f8b")),
    "provided_on_site": mat("provided_on_site", srgb("#2c6e3f")),
}
STATUS_WORD = {"gap": "gap", "covered": "covered", "provided_on_site": "provided on site"}


def link(obj):
    bpy.context.collection.objects.link(obj)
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


def box(corner, width, depth, height, material, name="box"):
    """A box facing the camera: width across the view, depth away from it. Returns its corners."""
    a, b, c = RIGHT * width, -NEAR * depth, UP * height
    v = [corner, corner + a, corner + a + b, corner + b]
    v += [p + c for p in v]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(p) for p in v], [], f)
    me.materials.append(material)
    link(bpy.data.objects.new(name, me))
    return v


def contour(level_obj, o, exag, material, dashed=False, lift=0.02):
    ox, oy = o.x, o.y
    zz = level_obj["level_m"] / 1000.0 * exag + lift
    for s in level_obj["segments"]:
        x1, y1, x2, y2 = s
        mx, my = (x1 + x2) / 2000.0, (y1 + y2) / 2000.0
        if dashed and int(math.floor((mx + my) / 0.25)) % 2:
            continue
        segment((ox + x1 / 1000.0, oy + y1 / 1000.0, zz), (ox + x2 / 1000.0, oy + y2 / 1000.0, zz), 0.032, material)


def terrain_mesh(t, o, exag, white_above):
    ox, oy = o.x, o.y
    g = t["grid"]
    n, cell, half = g["n"], g["cell_m"] / 1000.0, g["half_m"] / 1000.0
    h = g["heights"]
    verts = [(ox - half + c * cell, oy - half + r * cell, h[r * n + c] / 1000.0 * exag) for r in range(n) for c in range(n)]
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
    return [Vector(v) for v in verts]


def strip(needs, o, z, tile):
    """One tile per capability the leg's ski days need, in the order the JSON gives, centred in front of the leg."""
    pts = []
    start = Vector((o.x, o.y, z)) + NEAR * STRIP_OFFSET - RIGHT * (len(needs) * tile / 2)
    for i, need in enumerate(needs):
        pts += box(start + RIGHT * ((i + 0.07) * tile), 0.86 * tile, STRIP_DEPTH, STRIP_HEIGHT, STATUS[need["status"]], "need")
    return pts


def snow_statement(t):
    """Where the leg's snow line sits against the area drawn, in a few words."""
    level = t["white_above_m"]
    if level is None:
        return "no snow line on file"
    g = t["grid"]
    est = "est. " if any(s["estimated"] for s in t["snow"]) else ""
    if level <= g["min_m"]:
        return "all above %ssnow line, %d m" % (est, level)
    if level >= g["max_m"]:
        return "all below %ssnow line, %d m" % (est, level)
    return "white above %ssnow line, %d m" % (est, level)


def counts_line(cov):
    c = cov["counts"]
    return "%d gap, %d covered, %d provided" % (c["gap"], c["covered"], c["provided_on_site"])


def wrap_chars(body, width):
    out, line = [], ""
    for word in body.split():
        if line and len(line) + 1 + len(word) > width:
            out.append(line)
            line = word
        else:
            line = (line + " " + word).strip()
    return out + [line] if line else out


# ---------------------------------------------------------------------------
# World geometry
# ---------------------------------------------------------------------------

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)

legs = data["legs"]
coverage = data["ski_day_coverage"]
shown = [l for l in legs if data["terrain"][l["leg_id"]]["status"] == "ok"]
missing = [l for l in legs if l not in shown]
exag = data["terrain"][shown[0]["leg_id"]]["vertical_exaggeration"] if shown else 1.5
# One tile width for every leg, so a longer strip means more needs.
tile = STRIP_LENGTH / max([len(c["needs"]) for c in coverage.values()] + [1])

fit = []      # every world point the frame has to hold
blocks = []   # per leg: what its labels say and the points they sit above and below
drawn = set() # which legend entries have something behind them

for i, leg in enumerate(shown):
    t = data["terrain"][leg["leg_id"]]
    cov = coverage[leg["leg_id"]]
    o = RIGHT * (i * SPACING)
    ox, oy = o.x, o.y
    g = t["grid"]
    top_pts = terrain_mesh(t, o, exag, t["white_above_m"])

    for s in t["snow"]:
        contour(s, o, exag, SNOWLINE, dashed=s["estimated"])
        drawn.add("snow_estimated" if s["estimated"] else "snow_measured")
    if t["village"]:
        contour(t["village"], o, exag, VILLAGE)
        if t["village"]["segments"]:
            drawn.add("village")
    for lv in (t["lowest_lift"], t["highest_lift"]):
        if lv:
            contour(lv, o, exag, LIFT, dashed=True)
            if lv["segments"]:
                drawn.add("lift")

    cz = g["center_m"] / 1000.0 * exag
    segment((ox, oy, cz), (ox, oy, cz + 1.3), 0.06, PIN)
    drawn.add("pin")
    top_pts.append(Vector((ox, oy, cz + 1.3)))

    strip_pts = strip(cov["needs"], o, g["min_m"] / 1000.0 * exag, tile)
    fit += top_pts + strip_pts
    blocks.append({
        "above": top_pts, "below": strip_pts or top_pts,
        "title": cov["label"], "notes": [snow_statement(t)],
        "under": ["%d ski days need:" % cov["ski_days"], counts_line(cov)],
    })

# A leg without terrain keeps its place after the real ones, saying why. Never
# a fake surface: its strip, and the lift band when dim_resort has one.
for j, leg in enumerate(missing):
    reason = data["terrain"][leg["leg_id"]]["reason"]
    cov = coverage[leg["leg_id"]]
    o = RIGHT * ((len(shown) + j) * SPACING)
    r = leg.get("resort")
    top_pts = []
    base = (leg["village_m"] or 0) / 1000.0 * exag
    if r and r.get("lowest_point_m") is not None:
        lo, hi = r["lowest_point_m"] / 1000.0 * exag, r["highest_point_m"] / 1000.0 * exag
        corners = [o - RIGHT * 3 + UP * lo, o + RIGHT * 3 + UP * lo, o + RIGHT * 0.6 + UP * hi, o - RIGHT * 0.6 + UP * hi]
        me = bpy.data.meshes.new("band")
        me.from_pydata([tuple(c) for c in corners], [], [(0, 1, 2, 3)])
        me.materials.append(BAND)
        link(bpy.data.objects.new("band", me))
        top_pts = corners
        base = lo
        notes = ["lift band only, no terrain:"] + wrap_chars(reason, 30)
    else:
        notes = ["no terrain drawn:"] + wrap_chars(reason, 30)
    strip_pts = strip(cov["needs"], o, base, tile)
    fit += top_pts + strip_pts
    blocks.append({
        "above": top_pts or strip_pts, "below": strip_pts or top_pts,
        "title": cov["label"], "notes": notes,
        "under": ["%d ski days need:" % cov["ski_days"], counts_line(cov)],
    })

# ---------------------------------------------------------------------------
# Text is measured before the camera exists: how much room the headline and the
# legend take decides how much of the frame the geometry gets.
# ---------------------------------------------------------------------------


def text_obj(body, material=INK, align="LEFT"):
    cu = bpy.data.curves.new("t", "FONT")
    cu.body = body
    cu.size = 1.0
    cu.align_x = align
    obj = link(bpy.data.objects.new("t", cu))
    obj.data.materials.append(material)
    return obj


_widths = {}


def width_px(body, px):
    """The width of a line of text at a pixel size, measured rather than guessed."""
    if body not in _widths:
        o = text_obj(body)
        bpy.context.view_layer.update()
        w = o.dimensions.x
        bpy.data.objects.remove(o, do_unlink=True)
        _widths[body] = w if w > 0 else 0.5 * len(body)
    return _widths[body] * px


def wrap_px(body, px, width):
    out, line = [], ""
    for word in body.split():
        trial = (line + " " + word).strip()
        if line and width_px(trial, px) > width:
            out.append(line)
            line = word
        else:
            line = trial
    return out + [line] if line else out


head_lines = wrap_px(data["headline"]["text"], HEAD_PX, RX - 2 * MARGIN)
sub_lines = wrap_px(" ".join(data["headline"]["sub"]), MIN_PX, RX - 2 * MARGIN)
top_h = MARGIN + len(head_lines) * HEAD_PX * LINE + len(sub_lines) * MIN_PX * LINE + 10

# The legend: (swatch, words). Coverage and the estimated snow line always;
# the rest only when the scene drew one.
legend = [("tile:gap", "gap"), ("tile:covered", "covered"), ("tile:provided_on_site", "provided on site"),
          ("dash:snowline", "estimated snow line")]
if "snow_measured" in drawn:
    legend.append(("line:snowline", "snow line"))
if "village" in drawn:
    legend.append(("line:village", "village level"))
if "lift" in drawn:
    legend.append(("dash:lift", "top / bottom lift"))
if "pin" in drawn:
    legend.append(("pin:pin", "resort coordinates"))
if shown:
    legend.append((None, "Terrain 10 x 10 km, heights x%.1f, EU-DEM (Copernicus)." % exag))

SWATCH, SWATCH_GAP, ITEM_GAP = 46, 12, 34
legend_rows, row, x = [], [], MARGIN
for kind, words in legend:
    w = (SWATCH + SWATCH_GAP if kind else 0) + width_px(words, MIN_PX)
    if row and x + w > RX - MARGIN:
        legend_rows.append(row)
        row, x = [], MARGIN
    row.append((kind, words, x))
    x += w + ITEM_GAP
legend_rows.append(row)
bottom_h = MARGIN * 0.6 + len(legend_rows) * MIN_PX * LINE + 24

above_h = max(NAME_PX * LINE + len(b["notes"]) * MIN_PX * LINE for b in blocks) + 14 if blocks else 0
under_h = max(len(b["under"]) for b in blocks) * MIN_PX * LINE + 14 if blocks else 0

# ---------------------------------------------------------------------------
# Camera: perspective, three-quarter view from the south-east. Its direction is
# fixed; its position is wherever the geometry just fills the band of the frame
# left between the headline and the legend, so no empty space is rendered.
# ---------------------------------------------------------------------------

scene = bpy.context.scene
cam = link(bpy.data.objects.new("camera", bpy.data.cameras.new("camera")))
cam.data.lens = 40
cam.data.sensor_fit = "HORIZONTAL"
scene.camera = cam
el = math.radians(ELEVATION)
to_cam = NEAR * math.cos(el) + UP * math.sin(el)
cam.rotation_euler = (-to_cam).to_track_quat("-Z", "Y").to_euler()

scene.render.resolution_x = RX
scene.render.resolution_y = RX // 3   # a wide band to fit into; the real height comes after
scene.render.resolution_percentage = 100
bpy.context.view_layer.update()
if fit:
    flat = [c for p in fit for c in p]
    loc, _ = cam.camera_fit_coords(bpy.context.evaluated_depsgraph_get(), flat)
    centre = sum(fit, Vector()) / len(fit)
    cam.location = loc + to_cam * (FIT_MARGIN * (loc - centre).length)
bpy.context.view_layer.update()

# Crop: the frame is exactly as tall as the headline, the labels, the geometry
# and the legend need. With a horizontal sensor fit the width fixes the scale,
# so the height can change without moving anything sideways.
rel = [(0.5 - world_to_camera_view(scene, cam, p).y) * scene.render.resolution_y for p in fit] or [0.0]
geo_top, geo_bottom = min(rel), max(rel)   # px above (negative) and below the optical centre
RY = int(math.ceil((top_h + above_h + (geo_bottom - geo_top) + under_h + bottom_h) / 2.0)) * 2
scene.render.resolution_y = RY
# The geometry is not in the middle of that frame: shift the lens so it sits
# between the labels. The shift is in frame widths.
cam.data.shift_y = (top_h + above_h - geo_top - RY / 2) / RX
bpy.context.view_layer.update()

frame = [v / -v.z for v in cam.data.view_frame(scene=scene)]
FX0, FX1 = min(v.x for v in frame), max(v.x for v in frame)
FY0, FY1 = min(v.y for v in frame), max(v.y for v in frame)
UNIT = (FX1 - FX0) / RX   # one output pixel, one unit in front of the lens


def cam_xy(px, py):
    """Output pixel (from the top left) to camera space, one unit in front of the lens."""
    return FX0 + (FX1 - FX0) * px / RX, FY1 - (FY1 - FY0) * py / RY


def to_px(p):
    co = world_to_camera_view(scene, cam, p)
    return co.x * RX, (1.0 - co.y) * RY


def on_lens(obj):
    # One unit in front of the lens: nothing in the scene is ever in front of
    # it, and it casts no shadow on the terrain.
    obj.parent = cam
    obj.display.show_shadows = False
    return obj


def hud_text(body, px, py, size_px, material=INK, align="LEFT"):
    """A line of text fixed to the camera. (px, py) is the top of the line, in output pixels."""
    o = on_lens(text_obj(body, material, align))
    x, y = cam_xy(px, py + 0.80 * size_px)
    o.location = (x, y, -1.0)
    o.scale = (size_px * UNIT,) * 3
    return o


def hud_quad(px0, py0, px1, py1, material):
    (x0, y0), (x1, y1) = cam_xy(px0, py1), cam_xy(px1, py0)
    me = bpy.data.meshes.new("swatch")
    me.from_pydata([(x0, y0, -1), (x1, y0, -1), (x1, y1, -1), (x0, y1, -1)], [], [(0, 1, 2, 3)])
    me.materials.append(material)
    on_lens(link(bpy.data.objects.new("swatch", me)))


MATS = {"gap": STATUS["gap"], "covered": STATUS["covered"], "provided_on_site": STATUS["provided_on_site"],
        "snowline": SNOWLINE, "village": VILLAGE, "lift": LIFT, "pin": PIN}

# Headline, top left.
y = MARGIN
for line in head_lines:
    hud_text(line, MARGIN, y, HEAD_PX)
    y += HEAD_PX * LINE
for line in sub_lines:
    hud_text(line, MARGIN, y, MIN_PX)
    y += MIN_PX * LINE

# Legend, bottom left.
y = RY - bottom_h + 24
for row in legend_rows:
    for kind, words, x in row:
        if kind:
            shape, m = kind.split(":")
            mid = y + MIN_PX * 0.52
            if shape == "tile":
                hud_quad(x + 8, mid - 15, x + 38, mid + 15, MATS[m])
            elif shape == "line":
                hud_quad(x, mid - 3, x + SWATCH, mid + 3, MATS[m])
            elif shape == "dash":
                for k in range(3):
                    hud_quad(x + k * 17, mid - 3, x + k * 17 + 11, mid + 3, MATS[m])
            elif shape == "pin":
                hud_quad(x + 20, mid - 17, x + 26, mid + 17, MATS[m])
            x += SWATCH + SWATCH_GAP
        hud_text(words, x, y, MIN_PX)
    y += MIN_PX * LINE

# Each leg's name and snow statement above it, its counts under its strip.
# Centred on the leg, kept inside the frame.
for b in blocks:
    above = [to_px(p) for p in b["above"]]
    below = [to_px(p) for p in b["below"]]
    lines = [(b["title"], NAME_PX)] + [(n, MIN_PX) for n in b["notes"]]
    widest = max(width_px(s, px) for s, px in lines)
    cx = (min(p[0] for p in above) + max(p[0] for p in above)) / 2
    cx = min(max(cx, MARGIN + widest / 2), RX - MARGIN - widest / 2)
    y = min(p[1] for p in above) - 10 - sum(px * LINE for _, px in lines)
    for s, px in lines:
        hud_text(s, cx, y, px, align="CENTER")
        y += px * LINE
    widest = max(width_px(s, MIN_PX) for s in b["under"])
    cx = (min(p[0] for p in below) + max(p[0] for p in below)) / 2
    cx = min(max(cx, MARGIN + widest / 2), RX - MARGIN - widest / 2)
    y = max(p[1] for p in below) + 10
    for s in b["under"]:
        hud_text(s, cx, y, MIN_PX, align="CENTER")
        y += MIN_PX * LINE

scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "MATERIAL"
scene.display.shading.show_specular_highlight = False
scene.display.shading.show_shadows = False
scene.display.shading.show_cavity = True
scene.display.shading.background_type = "VIEWPORT"
scene.display.shading.background_color = (0.45, 0.56, 0.70)
scene.view_settings.view_transform = "Standard"
scene.view_settings.exposure = 0.5
scene.render.filepath = OUT_PNG

bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
print("rendered", OUT_PNG, "saved", OUT_BLEND)
