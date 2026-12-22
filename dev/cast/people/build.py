"""Builds the thrower and the window cleaner: python build.py [thrower|cleaner ...]
Needs numpy, scipy, pillow (bpy for bake.py), MH_DATA (see mh.py) and npx gltfpack. Writes public/cast/."""
import os, subprocess, sys
import numpy as np
from mh import Base, Proxy, Targets
from mesh import Part, merge, write_glb
import extras

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '../../../public/cast')

# ---- the skeleton: MakeHuman's, without the bones nobody will move
KEEP = ['root', 'spine05', 'spine04', 'spine03', 'spine02', 'spine01', 'neck01', 'neck02', 'neck03', 'head', 'eye.L', 'eye.R']
for s in 'LR':
    KEEP += [f'{b}.{s}' for b in ('clavicle', 'shoulder01', 'upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist')]
    KEEP += [f'finger{f}-{j}.{s}' for f in range(1, 6) for j in range(1, 4)]
    KEEP += [f'{b}.{s}' for b in ('upperleg01', 'upperleg02', 'lowerleg01', 'lowerleg02', 'foot', 'toe2-1')]

EXPR = 'expression/units/caucasian/'
MORPHS = {
    'blink': {'eye-left-closure': 1, 'eye-right-closure': 1},
    'smile': {'mouth-corner-puller': .75, 'mouth-part-later': .12, 'eye-left-slit': .22, 'eye-right-slit': .22},
    'brow': {'eyebrows-left-up': .7, 'eyebrows-right-up': .7, 'eyebrows-left-inner-up': .3, 'eyebrows-right-inner-up': .3},
    'open': {'mouth-open': .45},
}


def macro(age, muscle, weight, height, prop, race):
    """MakeHuman's macro targets for a man: age 0 young .. 1 old, muscle/weight -1..1, height -1..1, race {caucasian: .6, ...}."""
    t = {}
    ages = {'young': 1 - age, 'old': age}
    mix = lambda k, x: {f'average{k}': 1 - abs(x), f'max{k}': max(x, 0), f'min{k}': max(-x, 0)}
    for a, wa in ages.items():
        for r, wr in race.items():
            t[f'macrodetails/{r}-male-{a}'] = wa * wr
        for m, wm in mix('muscle', muscle).items():
            for w, ww in mix('weight', weight).items():
                k = f'male-{a}-{m}-{w}'
                t[f'macrodetails/universal-{k}'] = wa * wm * ww
                t[f"macrodetails/height/{k}-{'max' if height > 0 else 'min'}height"] = wa * wm * ww * abs(height)
                t[f'macrodetails/proportions/{k}-idealproportions'] = wa * wm * ww * prop
    return t


FIG = {
    'thrower': dict(
        shape={**macro(.0, .12, -.22, -.04, .75, {'caucasian': .62, 'asian': .18, 'african': .2}),
               'chin/chin-width-incr': .15, 'chin/chin-prominent-incr': .15, 'nose/nose-hump-decr': .2, 'nose/nose-scale-horiz-decr': .15,
               'head/head-oval': .3, 'eyes/l-eye-scale-incr': .12, 'eyes/r-eye-scale-incr': .12, 'neck/neck-scale-horiz-decr': .1, 'eyebrows/eyebrows-angle-up': .35, 'mouth/mouth-angles-up': .3},
        outfit='outfit_male_casualsuit02', shoes='shoes_shoes02', hair='hair_short02', brows='eyebrows_eyebrow001', lashes='eyelashes_eyelashes01', hair_colour=(0x1d1510, 0x6b5140), brow_colour=0x33241b, shoe_grade=1),
    'cleaner': dict(
        shape={**macro(.62, .15, .3, -.1, .3, {'caucasian': .7, 'african': .3}),
               'nose/nose-scale-horiz-incr': .25, 'nose/nose-volume-incr': .2, 'cheek/l-cheek-volume-incr': .4, 'cheek/r-cheek-volume-incr': .4,
               'ears/l-ear-scale-incr': .15, 'ears/r-ear-scale-incr': .15, 'chin/chin-width-incr': .2,
               'eyebrows/eyebrows-angle-up': .8, 'mouth/mouth-angles-up': .5, 'eyes/l-eye-corner2-down': .4, 'eyes/r-eye-corner2-down': .4},
        outfit='outfit_male_worksuit01', shoes='shoes_shoes01', hair='hair_short04', brows='eyebrows_eyebrow002', lashes='eyelashes_eyelashes01', hair_colour=(0x2b2725, 0x8d8780), brow_colour=0x4a403a, shoe_grade=.7),
}


def collapse(B):
    """Weights for the kept bones: a dropped bone gives its weight to its nearest kept ancestor."""
    names = [b['name'] for b in B.bones]; par = {b['name']: b['parent'] for b in B.bones}
    W = np.zeros((len(B.W), len(KEEP)))
    for i, n in enumerate(names):
        while n not in KEEP: n = par[n]
        W[:, KEEP.index(n)] += B.W[:, i]
    bones = []
    for k in KEEP:
        p = par[k]
        while p is not None and p not in KEEP: p = par[p]
        bones.append((k, KEEP.index(p) if p else -1))
    return W, bones


class Figure:
    def __init__(self, name):
        self.name, self.spec = name, FIG[name]
        self.B, self.T = Base(), Targets()
        pos = self.B.pos.copy()
        for k, w in self.spec['shape'].items():
            if abs(w) > 1e-6: pos += w * self.T.get(k)
        self.pos = pos
        self.W, self.bones = collapse(self.B)
        self.morph = {m: sum(w * self.T.get(EXPR + k) for k, w in d.items()) for m, d in MORPHS.items()}
        J = self.B.joints(pos)
        head = {b['name']: b['head'] for b in self.B.bones}
        self.J = np.array([J[head[k]] for k in KEEP])
        self.ground = pos[:13380, 1].min()

    def m(self, p):
        """decimetres to metres, feet on the floor"""
        return (p - [0, self.ground, 0]) / 10

    def spot(self, bone):
        return self.m(self.B.joints(self.pos)[next(b['head'] for b in self.B.bones if b['name'] == bone)])

    def body(self):
        P = self.pos
        F = list(zip(self.B.quads.astype(int), self.B.quadUV.astype(int)))
        return Part(self.m(P), F, self.B.uv, self.W, {k: d / 10 for k, d in self.morph.items()})

    def proxy(self, name, morphs=False):
        p = Proxy(name); P = p.fit(self.pos)
        M = {k: (p.fit(self.pos + d) - P) / 10 for k, d in self.morph.items()} if morphs else {}
        q = Part(self.m(P), [(f.astype(int), u.astype(int)) for f, u in p.faces], p.uv, p.weights(self.W), M)
        q.hide = p.hide
        return q


def components(p):
    """Which loose piece each vertex belongs to."""
    r = list(range(len(p.P)))
    def f(x):
        while r[x] != x: r[x] = r[r[x]]; x = r[x]
        return x
    for v, _ in p.faces:
        for w in v[1:]: r[f(int(w))] = f(int(v[0]))
    return np.array([f(i) for i in range(len(r))])


def reuv(p, fn):
    p.uv = fn(p.uv); return p


def cached(key, fn):
    """The slow steps (cloth, occlusion) are kept in /tmp between runs; delete to redo."""
    f = f'/tmp/cast_{key}.npy'
    if not os.path.exists(f): np.save(f, fn())
    return np.load(f)


def eyes_of(f):
    e = f.proxy('eyes_high-poly')
    # the clear cornea is mapped to the transparent corner of the eye's texture: the wet look comes from the material
    e.faces = [(v, u) for v, u in e.faces if not (e.uv[u, 0] > .85).all() or not (e.uv[u, 1] < .16).all()]
    for i, sd in enumerate('LR'):   # each eyeball rides its own bone
        side = e.P[:, 0] > 0 if sd == 'L' else e.P[:, 0] <= 0
        e.W[side] = 0; e.W[side, KEEP.index(f'eye.{sd}')] = 1
    return e


def face_hair(f):
    """Brows and lashes share one texture (left half, right half)."""
    b, l = f.proxy(f.spec['brows'], True), f.proxy(f.spec['lashes'], True)
    b.uv = b.uv * [.5, 1]; l.uv = l.uv * [.5, 1] + [.5, 0]
    return merge([b, l])


def thrower(f):
    s = f.spec
    c, shoes = f.proxy(s['outfit']), f.proxy(s['shoes'])
    hide = np.zeros(len(f.pos), bool); hide[c.hide] = True; hide[shoes.hide] = True
    comp = components(c); top = comp[c.P[:, 1].argmax()]
    sw = c.keep(lambda v: comp[v[0]] == top).subdivide()
    jeans = c.keep(lambda v: comp[v[0]] != top)
    body = f.body(); J = f.m(f.J); at = lambda n: J[KEEP.index(n)]
    # the sleeves were cut wide: closer to the arm, below the shoulder
    ax = np.abs(sw.P[:, 0]); Q = np.c_[ax, sw.P[:, 1:]]
    for a, b in (('upperarm01.L', 'lowerarm01.L'), ('lowerarm01.L', 'wrist.L')):
        d = at(b) - at(a); n = np.linalg.norm(d); d /= n; t = (Q - at(a)) @ d
        c0 = at(a) + np.outer(np.clip(t, 0, n), d); w = np.clip((t - .05 * (a[0] == 'u')) / .08, 0, 1) * (t < n + .04) * (ax > .2)
        if a[0] == 'l': w *= t > 0
        Q += (c0 - Q) * (w * .16)[:, None]
    sw.P = np.c_[Q[:, 0] * np.where(sw.P[:, 0] < 0, -1, 1), Q[:, 1:]]

    def hang():
        from drape import drape
        ax, y = np.abs(sw.P[:, 0]), sw.P[:, 1]
        d = at('wrist.L') - at('lowerarm01.L'); d /= np.linalg.norm(d)
        along = np.where(ax > .2, (np.c_[ax, y, sw.P[:, 2]] - at('wrist.L')) @ d, -1)
        pin = np.clip((along + .1) / .05, 0, 1)      # the cuffs hold on to the wrist
        r = np.linalg.norm(sw.P[:, [0, 2]] - [0, at('neck01')[2]], axis=1)
        pin = np.maximum(pin, (y > y.max() - .045) & (r < .1))
        return drape(sw.P, [v for v, _ in sw.faces], body.P[:13380], [v for v, _ in body.faces], pin)
    sw.P = cached('drape', hang)
    # the ribbed hem holds on to the hips, the knit above it falls over a little
    y0 = sw.P[np.abs(sw.P[:, 0]) < .25][:, 1].min(); trunk = np.abs(sw.P[:, 0]) < .3
    rings, _ = extras.loops(sw); hem = min(rings, key=lambda r: sw.P[r, 1].mean()); hc = sw.P[hem].mean(0)
    k = np.clip(1 - (sw.P[:, 1] - y0 - .02) / .06, 0, 1) * trunk; k = k * k * (3 - 2 * k)
    sw.P[:, [0, 2]] += (hc[[0, 2]] - sw.P[:, [0, 2]]) * (k * .02)[:, None]
    # the cuffs close on the wrist
    ax = np.abs(sw.P[:, 0]); w0, e0 = at('wrist.L'), at('lowerarm01.L'); d = (w0 - e0) / np.linalg.norm(w0 - e0); Q = np.c_[ax, sw.P[:, 1:]]
    t = (Q - w0) @ d; r = Q - w0 - np.outer(t, d); k = np.clip((t + .055) / .05, 0, 1) * (ax > .3); k = k * k * (3 - 2 * k)
    Q -= r * (k * .03)[:, None]; sw.P = np.c_[Q[:, 0] * np.where(sw.P[:, 0] < 0, -1, 1), Q[:, 1:]]
    # no skin where the knit covers it: from just inside the neckline down
    nl = sw.P[max(rings, key=lambda r: sw.P[r, 1].mean())]; nz = nl[:, 2].mean(); ang = lambda P: np.arctan2(P[:, 0], P[:, 2] - nz); o = np.argsort(ang(nl))
    b = body.P; ny = np.interp(ang(b), ang(nl)[o], nl[o, 1], period=2 * np.pi)
    hide |= (b[:, 1] < ny - .014) & (np.abs(b[:, 0]) < .34) & (b[:, 1] > .95)
    sw = extras.turn_in(sw, only=lambda P: abs(P[0]) < .3)      # (the cuffs are sewn already)
    # what the sweater covers of the jeans is cut away, and the rest of the waist keeps clear of it
    ang = lambda P: np.arctan2(P[:, 0], P[:, 2] - hc[2]); o = np.argsort(ang(sw.P[hem])); hy = np.interp(ang(jeans.P), ang(sw.P[hem])[o], sw.P[hem][o, 1], period=2 * np.pi)
    over = jeans.P[:, 1] - hy
    jeans.P[:, [0, 2]] += (hc[[0, 2]] - jeans.P[:, [0, 2]]) * (np.clip((over + .055) / .06, 0, 1) * .15)[:, None]
    jeans = jeans.keep(lambda v: (over[v] < .06).any())
    from textures import sweater_uv, jeans_uv
    jeans = merge([reuv(jeans, jeans_uv), extras.collar(sw, body, at('neck02')[2])])
    return dict(skin=body.keep(lambda v: not hide[v].any()), eyes=eyes_of(f), sweater=reuv(sw, sweater_uv), jeans=jeans,
                shoes=shoes, hair=f.proxy(s['hair']), facehair=face_hair(f))


def cleaner(f):
    s = f.spec
    c, shoes = f.proxy(s['outfit']), f.proxy(s['shoes'])
    hide = np.zeros(len(f.pos), bool); hide[c.hide] = True; hide[shoes.hide] = True
    body = f.body(); skin = body.keep(lambda v: not hide[v].any()); at = f.spot
    face = skin.keep(lambda v: (skin.P[v, 1] > at('jaw')[1] - .2).all())
    hair = f.proxy(s['hair']); hat = extras.beanie(face, hair, at('eye.L'), face.P[:, 1].max())
    b = extras.under(hat, hair); hair = hair.keep(lambda v: (b[v] > -.012).any())
    b = extras.under(hat, hair); hair.P[:, [0, 2]] += (np.array([0, hat[3]]) - hair.P[:, [0, 2]]) * (np.clip((.012 - b) / .02, 0, 1) * .05)[:, None]
    yh = at('oris05')[1] - .006; low = hair.P[:, 1] < yh; hair.P[low, 1] = yh + (hair.P[low, 1] - yh) * .45     # neatly cut at the nape
    cap = hat[0]; cap.W = np.zeros((len(cap.P), len(KEEP))); cap.W[:, KEEP.index('head')] = 1
    fh = face_hair(f); m = extras.moustache(face, at('oris06') + [0, .003, 0], at('oris05'))
    return dict(skin=skin, eyes=eyes_of(f), clothes=c, shoes=shoes, hair=hair, facehair=merge([fh, m]), cap=cap)


def build(name):
    f = Figure(name)
    parts = {'thrower': thrower, 'cleaner': cleaner}[name](f)
    print(name, 'height', f.m(f.pos[:13380])[:, 1].max())

    def shade():
        from drape import occlusion
        return np.concatenate(list(occlusion(parts).values()))
    ao = cached(f'ao_{name}', shade); i = 0
    for k, p in parts.items():
        a = ao[i:i + len(p.P)]; i += len(p.P)
        k_ = np.clip(.25 + .85 * a, 0, 1)[:, None]
        tint = np.array([1, 1.12, 1.2]) if k == 'skin' else np.ones(3)       # skin's shade is warm
        p.C = (p.C if p.C is not None else 1) * k_ ** tint
        if k == 'skin':      # the scalp and the roots are dark under the hair
            from scipy.spatial import cKDTree
            d = cKDTree(parts['hair'].P).query(p.P)[0]; e = f.spot('eye.L'); y, z = p.P[:, 1] - e[1], p.P[:, 2]
            w = np.clip((.02 - d) / .012, 0, 1) if name == 'thrower' else np.clip((y + .02) / .02, 0, 1) * np.clip((e[2] - .075 - z) / .015, 0, 1)
            ear = np.abs(p.P[:, 0]) > .073; w = w * ~ear * np.clip((y + .06) / .03, 0, 1) * np.clip((e[2] - .02 - z + np.clip(y - .045, 0, .05)) / .02, 0, 1)
            p.C = p.C * (1 - w[:, None] * [.62, .6, .55])
        if k in ('eyes', 'facehair'): p.C = np.ones((len(p.P), 3))
    raw = f'/tmp/cast_{name}.glb'
    t = write_glb(raw, f.bones, f.m(f.J), parts)
    print(t, 'triangles', sum(t.values()))
    paint(name, parts, f)
    return raw


def paint(name, parts, f):
    import textures as t
    print('textures')
    spec = FIG[name]
    shoe = spec['shoes'].split('_')[1]
    t.save(t.load(f'outfit_{shoe}.jpg', 512) * spec.get('shoe_grade', 1), f'{name}-shoes.webp', 76)
    t.hair(spec['hair'] + '.png', f'{name}-hair.webp', spec['hair_colour'])
    t.save(t.load('eyes_brownlight.png', 512) * [.62, .55, .5], 'eyes.webp', 84)
    t.face_hair(spec['brows'] + '.png', 'eyelashes_eyelashes01.png', f'{name}-facehair.webp', spec['brow_colour'])
    grow = extras.beard(parts['skin'], f.spot('oris02') * [0, .5, 0] + f.spot('oris06') * [0, .5, 0], f.spot('oris06') + [0, .012, 0])
    if name == 'thrower':
        t.save(t.knit_tile(), 'knit.webp', 88)
        col, nrm, _ = t.sweater(parts['sweater'])
        m = t.uvmask(parts['sweater'], 1024)
        t.save(t.fill(col, m), 'thrower-sweater.webp', 90); t.save(t.fill(nrm, m), 'thrower-sweater-n.webp', 92)
        t.skin(parts['skin'], name, 'skin_young_caucasian_male.jpg', 'thrower-skin.webp', (.93, .9, .88), grow, .22)
        t.jeans(parts['jeans'], 'thrower-jeans')
    else:
        t.skin(parts['skin'], name, 'skin_middleage_caucasian_male.jpg', 'cleaner-skin.webp', (.93, .86, .82), grow, 1.)
        t.beanie_tile('cleaner-cap')
        t.clothes(parts['clothes'], 'cleaner-clothes')


if __name__ == '__main__':
    for n in sys.argv[1:] or FIG:
        raw = build(n)
        subprocess.run(['npx', '--yes', 'gltfpack@1.3.0', '-i', raw, '-o', f'{OUT}/{n}.glb', '-cc', '-kn', '-ke', '-kv', '-vpf', '-noq'], check=True, cwd='/tmp')
        print(os.path.getsize(f'{OUT}/{n}.glb'))
