"""
The owner's hair for the intro's traveller (imported by build_avatar.py): thick,
wavy, near-black hair down to the jaw, swept up and back off the forehead, as hair cards.

Several hundred narrow cards, each a clump of strands (a strand texture painted
here, in code), grow from the scalp of the MakeHuman head: they rise off it for
the volume, follow the fall of the hair away from the crown (up and back off
the forehead from a loose parting, a few locks falling forward, down over the
ears to the jaw, down to the nape at the back), wave as they go and curl at the
ends. An opaque shell just off
the scalp under them keeps any gap between the cards dark. Everything is tied
rigidly to the head bone.

Blender space, standing rest pose: the figure faces -Y, Z up, its left at +X.
"""

import math
import random

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

# The style, in meters (relative to the head's landmarks measured in build_avatar.py).
STYLE = {
    # Cards (and segments along each) on desktop.
    "cards": 1900,
    "segments": 10,
    # How far the hair stands off the scalp: on top, at the sides, at the back.
    "volume": {"top": 0.042, "side": 0.040, "back": 0.030},
    # Card width (a clump of strands), at the root.
    "width": (0.010, 0.019),
    # Waves: wavelength, amplitude in the middle and at the ends.
    "wave": {"length": (0.05, 0.075), "mid": 0.005, "end": 0.012},
    # The share of the front's locks that fall forward over the forehead.
    "falls": 0.0,
    # The parting, a little to the owner's left of the middle (+X).
    "part": 0.012,
    "seed": 20261221,
}


def smooth(a, b, x):
    t = min(max((x - a) / (b - a), 0.0), 1.0)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def table(points, x):
    """Piecewise-linear lookup in [(x, y), ...] (x ascending)."""
    if x <= points[0][0]:
        return points[0][1]
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        if x <= x1:
            return lerp(y0, y1, smooth(x0, x1, x))
    return points[-1][1]


class Head:
    """The head's landmarks and a surface to keep the hair off."""

    def __init__(self, skin, marks):
        self.m = marks
        self.center = Vector(marks["center"])
        dg = bpy.context.evaluated_depsgraph_get()
        self.bvh = BVHTree.FromObject(skin, dg)
        self.skin = skin

    def bearing(self, p):
        """0 at the front (-Y), +pi/2 at the figure's left (+X), pi at the back."""
        return math.atan2(p.x - self.center.x, -(p.y - self.center.y))

    def hairline(self, az):
        """The lowest height hair grows from at this bearing (the scalp's edge)."""
        z = self.m["atlas"][2]
        a = abs(az)
        return z + table([(0.0, 0.109), (0.45, 0.105), (0.85, 0.083), (1.2, 0.03), (1.45, 0.055), (1.8, 0.05), (2.1, -0.005), (2.6, -0.04), (3.2, -0.048)], a)

    def end(self, az):
        """Where the hair ends at this bearing (a height)."""
        z = self.m["atlas"][2]
        a = abs(az)
        return z + table([(0.0, 0.075), (0.5, 0.07), (0.95, 0.035), (1.3, -0.045), (1.9, -0.058), (2.5, -0.072), (3.2, -0.08)], a)

    def volume(self, az, z):
        v = STYLE["volume"]
        a = abs(az)
        top = smooth(self.m["atlas"][2] + 0.06, self.m["atlas"][2] + 0.14, z)
        side = lerp(v["side"], v["back"], smooth(1.8, 2.8, a))
        return lerp(side, v["top"], top) * lerp(0.55, 1.0, smooth(0.0, 0.9, a) if z > self.m["atlas"][2] + 0.09 else 1.0)

    def nearest(self, p):
        q, n, _, _ = self.bvh.find_nearest(p)
        return q, n

    def is_scalp(self, p, inset=0.0):
        """On the scalp (where hair grows); `inset` keeps a strip that far above the hairline out, round the face."""
        az = self.bearing(p)
        if p.z < self.hairline(az) + inset * smooth(1.3, 0.7, abs(az)):
            return False
        # Not the ears (they stick out at the sides).
        ear = self.m["ear"]
        if abs(p.x) > abs(ear[0]) - 0.012 and ear[2] - 0.06 < p.z < ear[2] + 0.018 and -0.085 < p.y - self.center.y + 0.06 < 0.075:
            return False
        # Not the face or the neck.
        return p.z > self.m["atlas"][2] - 0.075


def strand_texture(name, size=(512, 1024), columns=4, seed=1, strands=110):
    """A strand texture: `columns` clumps side by side, each a few dozen strands, roots at the top, tips tapering."""
    w, h = size
    rng = np.random.default_rng(seed)
    alpha = np.zeros((h, w), np.float32)
    shade = np.zeros((h, w), np.float32)
    ys = np.arange(h, dtype=np.float32)
    cw = w / columns
    for c in range(columns):
        for _ in range(strands):
            # More strands toward the clump's middle.
            x0 = c * cw + cw * (0.5 + 0.42 * np.clip(rng.normal(0, 0.45), -1, 1))
            reach = rng.uniform(0.62, 1.0)
            wobble = rng.uniform(0.6, 2.4)
            phase = rng.uniform(0, 6.3)
            wavel = rng.uniform(90, 200)
            # Toward the tip, the strands gather a little to the clump's middle.
            mid = c * cw + cw / 2
            t = ys / h
            x = x0 + wobble * np.sin(ys / wavel + phase) + (mid - x0) * 0.35 * t ** 1.5
            width = rng.uniform(0.45, 1.1) * (1 - 0.5 * t)
            # (Thin at the root, so the hairline reads as fine hairs rather than the cards' edges.)
            a = rng.uniform(0.55, 1.0) * np.clip((reach - t) / 0.18, 0, 1) * np.clip(t / 0.05 + 0.25, 0, 1)
            g = rng.uniform(0.55, 1.0)
            xi = np.floor(x).astype(int)
            for dx in range(-3, 4):
                cols = xi + dx
                ok = (cols >= 0) & (cols < w)
                d = np.abs(cols + 0.5 - x) / np.maximum(width, 0.35)
                v = a * np.exp(-d * d)
                rows = np.nonzero(ok)[0]
                cc = cols[ok]
                cur = alpha[rows, cc]
                upd = v[ok] > cur
                alpha[rows[upd], cc[upd]] = v[ok][upd]
                shade[rows[upd], cc[upd]] = g
    img = bpy.data.images.new(name, w, h, alpha=True)
    rgba = np.zeros((h, w, 4), np.float32)
    lum = np.clip(shade, 0, 1)
    rgba[..., 0] = lum
    rgba[..., 1] = lum
    rgba[..., 2] = lum
    rgba[..., 3] = np.clip(alpha * 1.15, 0, 1)
    # Blender's pixels run bottom row first: put the roots at the top of the image.
    img.pixels.foreach_set(rgba[::-1].ravel())
    img.pack()
    return img


def grow(head, root, normal, rng):
    """One card's path from `root`: off the scalp, along the hair's fall, waving; returns points or None."""
    m = head.m
    az = head.bearing(root)
    a = abs(az)
    crown = Vector(m["crown"])
    # Away from the crown, along the scalp.
    away = root - crown
    away -= normal * away.dot(normal)
    if away.length < 1e-4:
        away = Vector((0, 1, 0))
    away.normalize()
    # Over the forehead: up off the hairline and back, swept to either side of the parting;
    # a few locks fall forward over the forehead instead, on the owner's right of it.
    front = smooth(1.15, 0.6, a) * smooth(m["atlas"][2] + 0.05, m["atlas"][2] + 0.1, root.z)
    if front > 0:
        side = 1 if root.x > STYLE["part"] else -1
        if root.x < 0.01 and rng.random() < STYLE["falls"] * front:
            sweep = Vector((side * 0.6, -0.7, -0.4)).normalized()
        else:
            sweep = Vector((side * 0.22, 0.38, 0.9)).normalized()
        away = (away * (1 - front) + sweep * front).normalized()
    lo = head.end(az) + rng.uniform(-0.012, 0.01)
    vol = head.volume(az, root.z) * rng.uniform(0.75, 1.1)
    rise = lerp(0.62, 0.38, smooth(m["atlas"][2] + 0.03, m["atlas"][2] + 0.12, root.z))
    length = rng.uniform(0.11, 0.17) * lerp(0.75, 1.0, smooth(0.3, 1.2, a))
    n_seg = STYLE["segments"]
    step = length / n_seg
    pts = [root + normal * 0.002]
    t = (normal * rise + away * (1 - rise)).normalized()
    for i in range(1, n_seg + 1):
        s = i / n_seg
        p = pts[-1] + t * step
        q, n = head.nearest(p)
        off = (p - q).dot(n)
        want = vol * smooth(0.0, 0.35, s) * lerp(1.0, 0.8, s)
        p += n * (want - off) * 0.6
        # Hanging hair stays behind the cheek and the face.
        if p.z < m["atlas"][2] + 0.05:
            p.y = max(p.y, m["atlas"][1] - 0.045 - 0.02 * smooth(1.6, 1.2, a))
        if p.z < lo:
            p.z = lo + (p.z - lo) * 0.25
        t = (p - pts[-1]).normalized()
        # Gravity, more toward the ends; the top's hair lies over to the sides and back.
        t = (t + Vector((0, 0, -1)) * (0.18 + 0.35 * s)).normalized()
        pts.append(p)
    # Waves and curled ends.
    lam = rng.uniform(*STYLE["wave"]["length"])
    # Neighbours wave together (locks), with a little of their own.
    ph = az * 2.2 + root.z * 55.0 + rng.uniform(-0.45, 0.45)
    amp_mid = STYLE["wave"]["mid"] * rng.uniform(0.6, 1.4)
    amp_end = STYLE["wave"]["end"] * rng.uniform(0.6, 1.4)
    out = []
    acc = 0.0
    for i, p in enumerate(pts):
        if i:
            acc += (p - pts[i - 1]).length
        s = i / n_seg
        tan = (pts[min(i + 1, n_seg)] - pts[max(i - 1, 0)]).normalized()
        radial = (p - head.center).normalized()
        side = tan.cross(radial).normalized()
        amp = lerp(amp_mid, amp_end, smooth(0.5, 1.0, s)) * smooth(0.05, 0.3, s)
        ang = acc / lam * 6.2832 + ph
        out.append(p + side * (amp * math.sin(ang)) + radial * (amp * 0.6 * math.cos(ang)))
    return out


def card_mesh(head, paths, widths, cols, columns=4):
    """Strips along the paths, facing out from the head, UVs on one strand clump each."""
    verts, faces, uvs = [], [], []
    for path, w0, col in zip(paths, widths, cols):
        n = len(path)
        base = len(verts)
        # Round the face, the cards come out of the scalp narrow (a fine hairline).
        az = head.bearing(path[0])
        edge = smooth(0.015, 0.0, path[0].z - head.hairline(az)) * smooth(1.4, 0.8, abs(az))
        twist = random.uniform(-0.45, 0.45)
        for i, p in enumerate(path):
            s = i / (n - 1)
            tan = (path[min(i + 1, n - 1)] - path[max(i - 1, 0)]).normalized()
            radial = (p - head.center).normalized()
            side = tan.cross(radial).normalized()
            # A little twist along the card, so the clumps don't all lie flat.
            side = (side * math.cos(twist * s) + radial * math.sin(twist * s)).normalized()
            w = w0 * lerp(1.0, 0.45, s ** 1.3) * lerp(lerp(1.0, 0.5, edge), 1.0, smooth(0.0, 0.25, s))
            verts.append(p - side * (w / 2))
            verts.append(p + side * (w / 2))
            v = 1 - s
            u0 = (col + 0.04) / columns
            u1 = (col + 0.96) / columns
            uvs.append((u0, v))
            uvs.append((u1, v))
        for i in range(n - 1):
            a = base + 2 * i
            faces.append((a, a + 1, a + 3, a + 2))
    return verts, faces, uvs


def make_hair(rig, skin, marks, name="hair", cards=None, seed=None, segments=None):
    cards = cards or STYLE["cards"]
    if segments:
        STYLE["segments"] = segments
    rng = random.Random(seed or STYLE["seed"])
    random.seed(seed or STYLE["seed"])
    head = Head(skin, marks)
    # Roots: random points over the scalp's faces, by area.
    me = skin.data
    tris = []
    for poly in me.polygons:
        c = skin.matrix_world @ poly.center
        if head.is_scalp(c):
            tris.append(poly)
    areas = [p.area for p in tris]
    total = sum(areas)
    roots = []
    mw = skin.matrix_world
    for _ in range(cards):
        poly = rng.choices(tris, weights=areas)[0]
        vs = [mw @ me.vertices[i].co for i in poly.vertices]
        # A random point in the polygon (fan triangle).
        k = rng.randrange(1, len(vs) - 1)
        r1, r2 = rng.random(), rng.random()
        if r1 + r2 > 1:
            r1, r2 = 1 - r1, 1 - r2
        p = vs[0] + (vs[k] - vs[0]) * r1 + (vs[k + 1] - vs[0]) * r2
        n = (mw.to_3x3() @ poly.normal).normalized()
        roots.append((p, n))
    paths, widths, cols = [], [], []
    for p, n in roots:
        path = grow(head, p, n, rng)
        if path:
            paths.append(path)
            widths.append(rng.uniform(*STYLE["width"]))
            cols.append(rng.randrange(4))
    verts, faces, uvs = card_mesh(head, paths, widths, cols)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    uv = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            uv.data[li].uv = uvs[mesh.loops[li].vertex_index]
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    print("hair: %d cards on %d scalp faces (%.0f cm2), %d vertices" % (len(paths), len(tris), total * 1e4, len(verts)))
    return obj


def finish(locks, shell):
    """
    After posing: the hair shaded as one mass (its normals point out from the head, so the clumps
    don't light up as flat shards), and, for the strand highlights, each card's direction along the
    hair (rgb, 0.5 + 0.5 * the unit vector) and how far along it a point is (alpha, 0 at the root).
    """
    me = locks.data
    lo = Vector([min(v.co[i] for v in shell.data.vertices) for i in range(3)])
    hi = Vector([max(v.co[i] for v in shell.data.vertices) for i in range(3)])
    center = (lo + hi) / 2 - Vector((0, 0, (hi.z - lo.z) * 0.15))
    n = STYLE["segments"] + 1
    pts = [v.co.copy() for v in me.vertices]
    look = me.color_attributes.new("Look", "FLOAT_COLOR", "POINT")
    normals = []
    for c in range(len(pts) // (2 * n)):
        for i in range(n):
            a = 2 * (c * n + i)
            mid = (pts[a] + pts[a + 1]) / 2
            prev = (pts[2 * (c * n + max(i - 1, 0))] + pts[2 * (c * n + max(i - 1, 0)) + 1]) / 2
            nxt = (pts[2 * (c * n + min(i + 1, n - 1))] + pts[2 * (c * n + min(i + 1, n - 1)) + 1]) / 2
            t = (nxt - prev).normalized()
            s = i / (n - 1)
            for k in (a, a + 1):
                look.data[k].color = (0.5 + 0.5 * t.x, 0.5 + 0.5 * t.y, 0.5 + 0.5 * t.z, s)
                normals.append(tuple((pts[k] - center).normalized()))
    me.normals_split_custom_set_from_vertices(normals)
    me.color_attributes.active_color = look


def make_shell(skin, marks, name="hairbase", lift=0.006):
    """The scalp's faces under the hair, lifted a little: dark and opaque, so no gap shows skin or background."""
    head = Head(skin, marks)
    bm = bmesh.new()
    bm.from_mesh(skin.data)
    mw = skin.matrix_world
    # Round the face it stops short of the hairline (the hair rises off it there, and the shell's edge
    # would show as a dark band); behind the ears and at the nape it reaches a little past it.
    def keep_face(f):
        c = mw @ f.calc_center_median()
        if head.is_scalp(c, inset=0.008):
            return True
        return abs(head.bearing(c)) > 1.3 and head.is_scalp(c + Vector((0, 0, 0.012)))

    keep = [f for f in bm.faces if keep_face(f)]
    drop = [f for f in bm.faces if f not in set(keep)]
    bmesh.ops.delete(bm, geom=drop, context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.normal_update()
    for v in bm.verts:
        v.co += v.normal * lift
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for a in list(mesh.color_attributes):
        mesh.color_attributes.remove(a)
    mesh.validate()
    obj = bpy.data.objects.new(name, mesh)
    obj.matrix_world = mw.copy()
    bpy.context.collection.objects.link(obj)
    return obj
