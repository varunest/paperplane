"""Lets a garment hang on the body with Blender's cloth solver (bpy), so its folds are real ones."""
import bpy
import numpy as np


def drape(P, faces, body, body_faces, pin, grow=.06, frames=45, thick=.004, bend=.6, gap=.004):
    """P metres (y up); pin (n,) 0..1 how firmly each vertex keeps its place; grow: how much cloth there is to spare."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    z = lambda p: np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)
    def add(name, P, F):
        me = bpy.data.meshes.new(name); me.from_pydata(z(P).tolist(), [], [list(map(int, f)) for f in F]); me.update()
        ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob); return ob
    b = add('body', body, body_faces)
    c = b.modifiers.new('c', 'COLLISION'); b.collision.thickness_outer = gap; b.collision.cloth_friction = 12
    g = add('cloth', P, faces)
    vg = g.vertex_groups.new(name='pin')
    for i, w in enumerate(pin):
        if w > 0: vg.add([i], float(w), 'REPLACE')
    m = g.modifiers.new('cloth', 'CLOTH'); s = m.settings
    s.quality = 10; s.mass = .35; s.tension_stiffness = s.compression_stiffness = 25; s.shear_stiffness = 12; s.bending_stiffness = bend
    s.tension_damping = s.compression_damping = 12; s.air_damping = 3
    s.vertex_group_mass = 'pin'; s.pin_stiffness = 1
    s.use_dynamic_mesh = False
    s.shrink_min = -grow
    m.collision_settings.distance_min = thick; m.collision_settings.collision_quality = 4
    m.collision_settings.use_self_collision = True; m.collision_settings.self_distance_min = .003
    m.point_cache.frame_end = frames
    sc = bpy.context.scene; sc.frame_end = frames
    for f in range(1, frames + 1): sc.frame_set(f)
    e = g.evaluated_get(bpy.context.evaluated_depsgraph_get())
    q = np.empty(len(P) * 3); e.data.vertices.foreach_get('co', q); q = q.reshape(-1, 3)
    return np.stack([q[:, 0], q[:, 2], -q[:, 1]], 1)


def occlusion(parts, reach=.12, rays=48):
    """Ambient occlusion per vertex for {name: Part}, each against everything together."""
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    V, F = [], []; n = 0
    for p in parts.values():
        V += p.P.tolist(); F += [[int(x) + n for x in f] for f, _ in p.faces]; n += len(p.P)
    t = BVHTree.FromPolygons(V, F)
    i = np.arange(rays) + .5; ph = i * 2.399963; ct = np.sqrt(1 - i / rays); st = np.sqrt(1 - ct ** 2)
    H = np.stack([st * np.cos(ph), st * np.sin(ph), ct], 1)
    out = {}
    for k, p in parts.items():
        N = p.normals(); a = np.empty(len(N))
        for j, (P, nn) in enumerate(zip(p.P, N)):
            u = np.cross(nn, [0, 1, 0] if abs(nn[1]) < .9 else [1, 0, 0]); u /= np.linalg.norm(u) or 1; v = np.cross(nn, u)
            D = H @ np.stack([u, v, nn]); o = Vector(P + nn * .002); s = 0.
            for d in D:
                h = t.ray_cast(o, Vector(d), reach)
                if h[0] is not None: s += 1 - (h[3] / reach) ** .5 * .8
            a[j] = 1 - s / rays
        out[k] = a
    return out
