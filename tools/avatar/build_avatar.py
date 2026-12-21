"""
The intro's traveller (the owner), made with MPFB, MakeHuman for Blender.

Run it headless (nothing is rendered in Blender), with MPFB installed in a
Blender user folder of its own and the MakeHuman asset packs in MPFB's user
data there (the setup is in the header of pack.mjs):

  set BLENDER_USER_RESOURCES=<that folder>
  blender -b --python tools/avatar/build_avatar.py -- --out <work folder>
  node tools/avatar/pack.mjs <work folder>

It writes <work folder>/traveller-raw.glb; pack.mjs compresses it into
public/intro/traveller.glb (desktop) and traveller-low.glb (phones).

What it makes: a MakeHuman man shaped after the owner (a slim young man,
1.78 m; the face's proportions from their photos), with MakeHuman's CC0 skin,
eyes, brows and lashes, a white T-shirt and dark jeans, white sneakers, a
black zip hoodie worn open (CC-BY), and hair of our own (hair.py), seated on
the bench as the intro needs him, then made the rest pose: the intro turns
only the head, the chest and the spine at runtime.
"""

import bmesh
import bpy
import math
import os
import sys

from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    if name in ARGS:
        return ARGS[ARGS.index(name) + 1]
    return default


OUT = arg("--out", os.path.join(os.path.dirname(__file__), "out"))
os.makedirs(OUT, exist_ok=True)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# MPFB, as an extension in the user repository.
import addon_utils  # noqa: E402

addon_utils.enable("bl_ext.user_default.mpfb", default_set=True)
from bl_ext.user_default.mpfb.services.humanservice import HumanService  # noqa: E402
from bl_ext.user_default.mpfb.services.exportservice import ExportService  # noqa: E402
from bl_ext.user_default.mpfb.services.locationservice import LocationService  # noqa: E402
from bl_ext.user_default.mpfb.services.targetservice import TargetService  # noqa: E402

import hair  # noqa: E402

# The owner: a slim young man, about 1.78 m; the face after their photos.
HUMAN = {
    "phenotype": {
        "gender": 1.0,
        "age": 0.47,
        "muscle": 0.5,
        "weight": 0.42,
        "proportions": 0.6,
        "height": 0.56,
        "cupsize": 0.5,
        "firmness": 0.5,
        "race": {"asian": 0.04, "caucasian": 0.9, "african": 0.06},
    },
    "rig": "game_engine",
    "eyes": "high-poly/high-poly.mhclo",
    "eyebrows": "eyebrow009/eyebrow009.mhclo",
    "eyelashes": "eyelashes02/eyelashes02.mhclo",
    "tongue": "",
    "teeth": "",
    "hair": "",
    "proxy": "",
    "targets": [],
    "clothes": [
        "male_casualsuit06/male_casualsuit06.mhclo",
        "shoes05/shoes05.mhclo",
        "elvs_hooded_sweat_jacket1/elvs_hooded_sweat_jacket1.mhclo",
    ],
    "skin_mhmat": "young_caucasian_male/young_caucasian_male.mhmat",
    "skin_material_type": "MAKESKIN",
    "eyes_material_type": "MAKESKIN",
    "skin_material_settings": {},
    "eyes_material_settings": {},
    "expressions": [],
    "name": "traveller",
}

# What each piece is called in the glTF (the intro picks its materials by these).
ROLE = {
    "body": "skin",
    "high-poly": "eyes",
    "eyebrow009": "brows",
    "eyelashes02": "lashes",
    "male_casualsuit06": "suit",
    "shoes05": "shoes",
    "elvs_hooded_sweat_jacket1": "hoodie",
}

# Seated on the bench, leaning back a little, looking out of the window (Blender space: the figure faces -Y, Z up).
# Each entry aims a bone (its head to tail) along a direction (parents first).
POSE = [
    ("pelvis", (0, 0.2, 1)),
    ("spine_01", (0, 0.12, 1)),
    ("spine_02", (0, 0.1, 1)),
    ("spine_03", (0, 0.12, 1)),
    ("neck_01", (0, -0.08, 1)),
    ("head", (0, -0.06, 1)),
    ("thigh_l", (0.1, -1, -0.04)),
    ("thigh_r", (-0.1, -1, -0.04)),
    ("calf_l", (0.03, -0.12, -1)),
    ("calf_r", (-0.03, -0.12, -1)),
    ("foot_l", (0.04, -1, -0.45)),
    ("foot_r", (-0.04, -1, -0.45)),
    ("upperarm_l", (0.22, -0.42, -1)),
    ("upperarm_r", (-0.22, -0.42, -1)),
    ("lowerarm_l", (-0.12, -1, -0.32)),
    ("lowerarm_r", (0.12, -1, -0.32)),
    ("hand_l", (-0.12, -1, -0.45)),
    ("hand_r", (0.12, -1, -0.45)),
]


def clear_scene():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)


def role_of(obj):
    key = obj.name.split(".", 1)[1] if "." in obj.name else obj.name
    return ROLE.get(key, key)


def images_of(obj):
    """The texture images the asset's own material uses: (diffuse, normal)."""
    diffuse = normal = None
    for slot in obj.material_slots:
        mat = slot.material
        if not mat or not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image:
                name = os.path.basename(node.image.filepath).lower()
                if "normal" in name or "nrm" in name:
                    normal = normal or node.image
                elif name.split(".")[0].endswith("_ao"):
                    pass
                else:
                    diffuse = diffuse or node.image
    return diffuse, normal


def asset_image(subpath):
    """An image from MPFB's user data (where the asset packs are)."""
    return bpy.data.images.load(os.path.join(LocationService.get_user_data(), subpath), check_existing=True)


def plain_material(obj, role, diffuse=None, normal=None, alpha=False):
    """A plain Principled material with the piece's textures, so the glTF exporter finds them; named by role."""
    mat = bpy.data.materials.new(role)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    if diffuse:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = diffuse
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if alpha:
            nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    if normal:
        ntex = nt.nodes.new("ShaderNodeTexImage")
        ntex.image = normal
        normal.colorspace_settings.name = "Non-Color"
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    obj.data.materials.clear()
    obj.data.materials.append(mat)


def dress(obj, role):
    diffuse, normal = images_of(obj)
    if role == "eyes":
        diffuse = asset_image("eyes/materials/brown_eye.png")
    if role == "brows":
        normal = None
    plain_material(obj, role, diffuse, normal, alpha=role in ("brows", "lashes", "eyes"))


def delete_faces(obj, doomed):
    """Deletes the faces for which doomed(list of their vertex positions) is true (and vertices left loose)."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    kill = [f for f in bm.faces if doomed([obj.matrix_world @ v.co for v in f.verts])]
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return len(kill)


def open_hoodie(hoodie, marks):
    """The black hoodie worn open over the white T-shirt: a V cut away down the zip from the collar."""
    atlas = Vector(marks["atlas"])

    def doomed(ps):
        for q in ps:
            h = atlas.z - q.z  # below the head's pivot
            half = 0.065 * (1 - smooth(0.1, 0.36, h))
            if not (q.y < atlas.y - 0.03 and abs(q.x) < half and h > 0.06):
                return False
        return True

    print("hoodie: cut", delete_faces(hoodie, doomed), "faces")


def smooth(a, b, x):
    t = min(max((x - a) / (b - a), 0.0), 1.0)
    return t * t * (3 - 2 * t)


def landmarks(rig, skin):
    """The head's landmarks (standing rest pose, world space)."""
    atlas = rig.matrix_world @ rig.data.bones["head"].head_local
    pts = [skin.matrix_world @ v.co for v in skin.data.vertices]
    head = [p for p in pts if p.z > atlas.z - 0.03 and abs(p.x) < 0.12]
    lo = Vector([min(p[i] for p in head) for i in range(3)])
    hi = Vector([max(p[i] for p in head) for i in range(3)])
    ear = max((p for p in pts if abs(p.z - atlas.z) < 0.05 and p.x > 0.06), key=lambda p: p.x)
    center = Vector((0.0, (lo.y + 0.02 + hi.y) / 2, atlas.z + 0.06))
    nose = min(head, key=lambda p: p.y)
    chin = min((p for p in pts if abs(p.x) < 0.015 and p.y < nose.y + 0.06 and p.z < nose.z), key=lambda p: p.z)
    return {
        "nose": tuple(nose),
        "chin": tuple(chin),
        "atlas": tuple(atlas),
        "center": tuple(center),
        "top": hi.z,
        "crown": (0.0, center.y + 0.055, hi.z - 0.012),
        "ear": tuple(ear),
    }


def stubble(skin, marks):
    """
    The owner's dark stubble, as a weight per vertex (the intro's skin shader draws it): along the jaw
    and over the chin, the cheeks below the cheekbones, a moustache over the lip, fading down the neck
    under the jaw and before the ear; none on the lips.
    """
    nose, chin, ear = Vector(marks["nose"]), Vector(marks["chin"]), Vector(marks["ear"])
    look = skin.data.color_attributes.new("Look", "FLOAT_COLOR", "POINT")
    for i, v in enumerate(skin.data.vertices):
        p = skin.matrix_world @ v.co
        ax = abs(p.x)
        # The beard's upper edge: from the sideburn before the ear down across the cheek to the
        # mouth's corners, and just under the nose in the middle (a moustache).
        top = lerp(nose.z - 0.009, ear.z - 0.005, smooth(0.04, 0.085, ax))
        w = smooth(top + 0.004, top - 0.006, p.z)
        # Before the ear, not behind it; the front of the face only.
        w *= smooth(ear.y - 0.002, ear.y - 0.02, p.y)
        # Down the neck under the jaw: fading out a few centimeters below it.
        jaw = lerp(chin.z, ear.z - 0.07, smooth(0.0, 0.07, ax))
        w *= smooth(jaw - 0.035, jaw - 0.008, p.z)
        # Not the lips (from 2 to 4.6 cm under the nose's tip, as wide as the mouth).
        lips = smooth(0.029, 0.022, ax) * smooth(nose.z - 0.049, nose.z - 0.045, p.z) * smooth(nose.z - 0.018, nose.z - 0.022, p.z) * smooth(nose.y + 0.035, nose.y + 0.025, p.y)
        w *= 1 - lips
        # Thinner in the groove over the lip.
        w *= lerp(1.0, 0.7, smooth(0.007, 0.0, ax) * smooth(nose.z - 0.006, nose.z - 0.012, p.z) * smooth(nose.z - 0.024, nose.z - 0.018, p.z))
        look.data[i].color = (w, 0.0, 0.0, 1.0)
    skin.data.color_attributes.active_color = look


def lerp(a, b, t):
    return a + (b - a) * t


def earbud(skin, marks):
    """
    The owner's white earbud in the left ear (+X): a rounded bud in the bowl of the ear, found by
    looking into the ear from the side, and its short stem down from it.
    """
    ear = Vector(marks["ear"])
    bvh = BVHTree.FromObject(skin, bpy.context.evaluated_depsgraph_get())
    hit, _, _, _ = bvh.ray_cast(Vector((ear.x + 0.05, ear.y - 0.007, ear.z - 0.013)), Vector((-1, 0, 0)), 0.1)
    at = (hit or Vector((ear.x - 0.012, ear.y - 0.007, ear.z - 0.013))) + Vector((0.003, 0, 0))
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=0.0082, matrix=Matrix.Translation(at) @ Matrix.Diagonal((0.72, 1.0, 0.9, 1.0)))
    # The stem: down and a little forward, along the jaw.
    stem = Matrix.Translation(at + Vector((0.001, -0.005, -0.016))) @ Matrix.Rotation(-0.3, 4, "X")
    bmesh.ops.create_cone(bm, cap_ends=True, segments=8, radius1=0.0027, radius2=0.0031, depth=0.026, matrix=stem)
    mesh = bpy.data.meshes.new("earbud")
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = bpy.data.objects.new("earbud", mesh)
    bpy.context.collection.objects.link(obj)
    print("earbud at", tuple(round(x, 3) for x in at), "found" if hit else "guessed")
    return obj


def rig_rigid(obj, rig, bone):
    """Parents a new mesh to the rig, all on one bone."""
    obj.parent = rig
    obj.matrix_parent_inverse = rig.matrix_world.inverted()
    vg = obj.vertex_groups.new(name=bone)
    vg.add(list(range(len(obj.data.vertices))), 1.0, "REPLACE")
    mod = obj.modifiers.new("Armature", "ARMATURE")
    mod.object = rig


def aim(rig, name, direction):
    """Turns a pose bone so it points along `direction` (world space)."""
    pb = rig.pose.bones[name]
    bpy.context.view_layer.update()
    m = rig.matrix_world @ pb.matrix
    cur = (m.to_3x3() @ Vector((0, 1, 0))).normalized()
    rot = cur.rotation_difference(Vector(direction).normalized()).to_matrix()
    world = Matrix.Translation(m.to_translation()) @ (rot @ m.to_3x3()).to_4x4()
    pb.matrix = rig.matrix_world.inverted() @ world
    bpy.context.view_layer.update()


def pose_as_rest(rig):
    """Bakes the pose into every piece, makes it the rest pose, and binds the pieces again."""
    for obj in rig.children:
        if obj.type != "MESH":
            continue
        bpy.context.view_layer.objects.active = obj
        for mod in list(obj.modifiers):
            if mod.type == "ARMATURE":
                bpy.ops.object.modifier_move_to_index(modifier=mod.name, index=0)
                bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="POSE")
    bpy.ops.pose.armature_apply(selected=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    for obj in rig.children:
        if obj.type == "MESH":
            mod = obj.modifiers.new("Armature", "ARMATURE")
            mod.object = rig


def build():
    clear_scene()
    settings = HumanService.get_default_deserialization_settings()
    settings["subdiv_levels"] = 0
    body = HumanService.deserialize_from_dict(dict(HUMAN), settings)
    rig = body.parent
    # Bake the shape (targets), cut the helpers and the skin hidden under the clothes.
    ExportService.bake_modifiers_remove_helpers(body, bake_masks=True, bake_subdiv=False, remove_helpers=True)
    TargetService.bake_targets(body)
    bpy.context.view_layer.update()
    marks = landmarks(rig, body)
    print("standing: top of the head %.3f, the feet %.3f" % (marks["top"], min((body.matrix_world @ v.co).z for v in body.data.vertices)))
    if os.environ.get("AVATAR_DEBUG"):
        print("marks", {k: tuple(round(x, 3) for x in v) if isinstance(v, tuple) else round(v, 3) for k, v in marks.items()})
    for obj in list(rig.children):
        if obj.type != "MESH":
            continue
        role = role_of(obj)
        if role == "hoodie":
            open_hoodie(obj, marks)
        dress(obj, role)
        obj.name = obj.data.name = role
        if role == "skin":
            stubble(obj, marks)
    # The hair (ours) and the dark shell under it, on the head bone.
    low = "--low" in ARGS
    locks = hair.make_hair(rig, body, marks, cards=int(arg("--cards", 1000 if low else hair.STYLE["cards"])), segments=6 if low else None)
    shell = hair.make_shell(body, marks)
    strands = hair.strand_texture("hair-strands", seed=hair.STYLE["seed"])
    plain_material(locks, "hair", strands, alpha=True)
    plain_material(shell, "hairbase")
    bud = earbud(body, marks)
    plain_material(bud, "earbud")
    for obj in (locks, shell, bud):
        rig_rigid(obj, rig, "head")
    # Seated, by the window: aim the bones parent first, then make the pose the rest pose.
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="POSE")
    for name, direction in POSE:
        aim(rig, name, direction)
    bpy.ops.object.mode_set(mode="OBJECT")
    pose_as_rest(rig)
    hair.finish(locks, shell)
    rig.name = "traveller"
    # Put the origin where the figure sits: between the hips, on the seat under them
    # (the skin under the jeans is cut away: the jeans sit on the bench).
    bpy.context.view_layer.update()
    hips = (rig.matrix_world @ rig.data.bones["thigh_l"].head_local + rig.matrix_world @ rig.data.bones["thigh_r"].head_local) / 2
    suit = next(o for o in rig.children if o.name == "suit")
    under = [suit.matrix_world @ v.co for v in suit.data.vertices]
    seat = min(p.z for p in under if abs(p.y - hips.y) < 0.12 and abs(p.x) < 0.16)
    rig.location -= Vector((hips.x, hips.y, seat))
    bpy.context.view_layer.update()
    print("seat below the hips", round(hips.z - seat, 3))
    return rig


def export(rig, path):
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    for c in rig.children:
        c.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_skins=True,
        export_animations=False,
        export_morph=False,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_attributes=True,
        export_vertex_color="NAME",
        export_vertex_color_name="Look",
        export_all_vertex_colors=False,
    )


if __name__ == "__main__":
    rig = build()
    for o in rig.children:
        print(o.name, len(o.data.vertices), len(o.data.polygons), [m.type for m in o.modifiers])
    export(rig, os.path.join(OUT, arg("--name", "traveller-low-raw.glb" if "--low" in ARGS else "traveller-raw.glb")))
