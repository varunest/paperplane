"""The dog, sculpted: a small scruffy terrier lying like a sphinx, head half raised (the
rest pose sits midway between chin-on-paws and looking about, so neither end stretches far).

    python sculpt.py out.glb        needs bpy, numpy, scipy, scikit-image

Game space throughout: metres, +X forward, +Y up, +Z his right (the camera's side); floor y = 0.
Every form is a signed distance field tied to a bone. The fields are blended into one skin,
polygonised, thinned in Blender, and the same fields then give the skin weights, the lie of
the coat and the ambient shade. Writes three skinned meshes on one skeleton:
  coat   the body; `_fur` = flow (xyz) and coat length (m). The game grows fur shells on it
  tufts  ribbons of long hair (beard, brows, ears, tail, the outline); `_lock` = each one's number
  hard   nose, eyes, lids, claws, collar and tag; `_surf` = roughness (1: the light in his eye)
pack.mjs compresses the result."""
import sys, json, struct
import numpy as np
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as Rot
from skimage.measure import marching_cubes
import bpy

F = np.float32
rng = np.random.default_rng(7)
V = lambda *a: np.array(a, F)
norm = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)
def sstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k; return np.minimum(a, b) - h * h * k * 0.25
def smax(a, b, k): return -smin(-a, -b, k)

def ell(p, c, r, rot=None):
    """Ellipsoid; rot = (yaw about y, pitch about z, roll about x) in radians."""
    q = p - V(*c); r = V(*r)
    if rot is not None: q = q @ Rot.from_euler('yzx', rot).as_matrix().astype(F)
    k0 = np.linalg.norm(q / r, axis=-1); k1 = np.linalg.norm(q / (r * r), axis=-1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)
def cap(p, a, b, ra, rb, flat=1.0):
    """Tapered capsule a -> b; flat < 1 squeezes it across z."""
    a, b = V(*a), V(*b); s = V(1, 1, 1 / flat); q = (p - a) * s; d = (b - a) * s
    t = np.clip((q @ d) / (d @ d), 0, 1)
    return np.linalg.norm(q - t[..., None] * d, axis=-1) - (ra + (rb - ra) * t)

# ------------------------------------------------------------------ skeleton (rest, world)
HEAD = V(0.268, 0.262, 0)
def h(x, y, z=0): return tuple(HEAD + V(x, y, z))
EYE = (0.0955, 0.020, 0.0302); EYE_R = 0.0122
B = [  # name, parent, position
    ('root', None, (0, 0, 0)), ('hips', 'root', (-0.22, 0.15, 0)),
    ('spine1', 'hips', (-0.13, 0.165, 0)), ('spine2', 'spine1', (-0.03, 0.17, 0)), ('chest', 'spine2', (0.07, 0.175, 0)),
    ('neck1', 'chest', (0.15, 0.19, 0)), ('neck2', 'neck1', (0.212, 0.226, 0)), ('head', 'neck2', tuple(HEAD)),
    ('jaw', 'head', h(0.045, -0.028)), ('nose', 'head', h(0.178, 0.0)),
    ('belly', 'spine1', (-0.08, 0.12, 0)), ('tag', 'neck1', (0.226, 0.150, 0)),
]
for s, n in ((1, 'R'), (-1, 'L')):
    B += [('rib' + n, 'chest', (0.02, 0.14, s * 0.05)),
          ('brow' + n, 'head', h(0.098, 0.043, s * 0.027)),
          ('lidU' + n, 'head', h(EYE[0], EYE[1], s * EYE[2])), ('lidD' + n, 'head', h(EYE[0], EYE[1], s * EYE[2])), ('eye' + n, 'head', h(EYE[0], EYE[1], s * EYE[2])),
          ('ear1' + n, 'head', h(0.030, 0.052, s * 0.040)), ('ear2' + n, 'ear1' + n, h(0.038, 0.066, s * 0.064)), ('ear3' + n, 'ear2' + n, h(0.050, 0.030, s * 0.079)),
          ('arm' + n, 'chest', (0.14, 0.135, s * 0.066)), ('fore' + n, 'arm' + n, (0.095, 0.048, s * 0.088)),
          ('paw' + n, 'fore' + n, (0.292, 0.030, s * 0.070)), ('toes' + n, 'paw' + n, (0.345, 0.020, s * 0.066)),
          ('thigh' + n, 'hips', (-0.215, 0.135, s * 0.062)), ('shin' + n, 'thigh' + n, (-0.09, 0.072, s * 0.108)),
          ('hock' + n, 'shin' + n, (-0.245, 0.036, s * 0.112)), ('foot' + n, 'hock' + n, (-0.120, 0.022, s * 0.122))]
TAIL = [(-0.300, 0.150, 0), (-0.338, 0.118, 0.006), (-0.366, 0.078, 0.022), (-0.376, 0.044, 0.054), (-0.366, 0.030, 0.094), (-0.342, 0.026, 0.132), (-0.312, 0.024, 0.164)]
for i in range(6): B.append((f'tail{i+1}', 'hips' if i == 0 else f'tail{i}', TAIL[i]))
BI = {b[0]: i for i, b in enumerate(B)}
BP = np.array([b[2] for b in B], F)

# ------------------------------------------------------------------ the body's fields
def fields(p):
    """[(bone, distance, blend k)] in the order they are joined."""
    x, y, z = p[:, 0], p[:, 1], p[:, 2]; az = np.abs(z); m = np.stack([x, y, az], -1)
    o = []
    add = lambda b, d, k: o.append((b, d, k))
    # trunk: a deep oval ribcage, a tucked loin, a rounded croup
    add('chest', smin(ell(m, (0.055, 0.143, 0), (0.135, 0.100, 0.079), (0, 0.08, 0)), ell(m, (0.150, 0.128, 0), (0.062, 0.076, 0.058)), 0.05), 0.05)
    add('spine2', ell(m, (-0.03, 0.142, 0), (0.12, 0.092, 0.078)), 0.05)
    add('spine1', ell(m, (-0.13, 0.145, 0), (0.11, 0.084, 0.072)), 0.05)
    add('hips', ell(m, (-0.225, 0.138, 0), (0.092, 0.084, 0.076), (0, 0.2, 0)), 0.05)
    # withers, neck: thick at the shoulders, arched into the skull
    add('neck1', cap(m, (0.118, 0.168, 0), (0.208, 0.224, 0), 0.062, 0.051, 0.92), 0.045)
    add('neck2', cap(m, (0.204, 0.220, 0), (0.274, 0.274, 0), 0.054, 0.047, 0.92), 0.03)
    # ---- head
    q = m - HEAD
    sk = ell(q, (0.050, 0.020, 0), (0.066, 0.050, 0.053))                                             # braincase, wide and slightly flat
    sk = smin(sk, ell(q, (0.052, -0.006, 0.034), (0.040, 0.030, 0.024), (0.25, 0, 0)), 0.022)         # cheeks (masseter, zygoma)
    sk = smin(sk, ell(q, (0.092, 0.036, 0.024), (0.018, 0.013, 0.017)), 0.018)                        # brow ridges
    mz = cap(q, (0.090, -0.001, 0), (0.166, -0.007, 0), 0.031, 0.0215, 0.90)                          # muzzle, with a stop before it
    mz = smin(mz, ell(q, (0.156, -0.014, 0.0115), (0.021, 0.0155, 0.0125)), 0.010)                    # the flews' two cushions
    sk = smin(sk, mz, 0.022)
    sk = smax(sk, -ell(q, (EYE[0] + 0.007, EYE[1], EYE[2] + 0.005), (0.0135, 0.0125, 0.0125)), 0.010)  # sockets
    sk = smax(sk, -cap(q, (0.090, 0.0555, 0), (0.118, 0.032, 0), 0.006, 0.004), 0.016)                 # furrow between the brows
    add('head', sk, 0.028)
    add('jaw', cap(q, (0.045, -0.030, 0), (0.150, -0.0335, 0), 0.0190, 0.0125, 1.15), 0.0055)
    # ---- fore leg, laid out in front
    add('arm', smin(ell(m, (0.150, 0.125, 0.064), (0.050, 0.062, 0.030), (0, -0.5, 0)), cap(m, (0.150, 0.105, 0.070), (0.092, 0.052, 0.086), 0.036, 0.029), 0.03), 0.035)
    add('fore', smin(ell(m, (0.080, 0.043, 0.088), (0.026, 0.024, 0.019)), cap(m, (0.098, 0.046, 0.087), (0.285, 0.031, 0.071), 0.0265, 0.0185, 0.92), 0.02), 0.022)
    pw = smin(cap(m, (0.285, 0.030, 0.071), (0.330, 0.026, 0.067), 0.0195, 0.0205, 1.1), ell(m, (0.334, 0.024, 0.066), (0.026, 0.021, 0.027)), 0.015)
    add('paw', pw, 0.014)
    ts = None
    for i, (dz, fx) in enumerate(((-0.0205, 0.346), (-0.0072, 0.357), (0.0072, 0.357), (0.0205, 0.346))):
        t = ell(m, (fx, 0.0165, 0.066 + dz), (0.0185, 0.0150, 0.0088), (-dz * 9, 0, 0)); ts = t if ts is None else smin(ts, t, 0.0025)
    add('toes', ts, 0.007)
    # ---- hind leg, folded: the great curve of the thigh, the hock behind, the foot forward
    add('thigh', smin(ell(m, (-0.190, 0.112, 0.082), (0.098, 0.072, 0.040), (0.05, -0.32, 0)), cap(m, (-0.215, 0.13, 0.078), (-0.104, 0.074, 0.106), 0.052, 0.030, 0.8), 0.03), 0.034)
    add('shin', cap(m, (-0.096, 0.066, 0.108), (-0.236, 0.040, 0.112), 0.027, 0.018, 0.85), 0.016)
    add('hock', smin(ell(m, (-0.250, 0.036, 0.112), (0.019, 0.020, 0.013)), cap(m, (-0.244, 0.026, 0.113), (-0.126, 0.022, 0.121), 0.0155, 0.0180, 0.95), 0.012), 0.012)
    ts = None
    for dz, fx in ((-0.0190, -0.094), (-0.0066, -0.084), (0.0066, -0.084), (0.0190, -0.094)):
        t = ell(m, (fx, 0.0158, 0.124 + dz), (0.0185, 0.0145, 0.0084), (-dz * 9, 0, 0)); ts = t if ts is None else smin(ts, t, 0.0025)
    add('foot', smin(ell(m, (-0.112, 0.022, 0.122), (0.026, 0.019, 0.025)), ts, 0.007), 0.012)
    # ---- tail
    tl = [cap(p, TAIL[i], TAIL[i + 1], 0.021 - i * 0.0022, 0.021 - (i + 1) * 0.0022) for i in range(6)]
    for i, d in enumerate(tl): add(f'tail{i+1}', d, 0.022 if i == 0 else 0.008)
    return o

def join(fs, y):
    d = None
    for _, f, k in fs: d = f if d is None else smin(d, f, k)
    return smax(d, 0.003 - y, 0.012)            # he lies on the floor: flat underneath
def field(p):
    out = np.empty(len(p), F)
    for i in range(0, len(p), 400000): c = p[i:i + 400000]; out[i:i + 400000] = join(fields(c), c[:, 1])
    return out
def grad(p, e=0.0012):
    g = np.stack([field(p + V(*(e * np.eye(3)[i]))) - field(p - V(*(e * np.eye(3)[i]))) for i in range(3)], -1)
    return norm(g)

def polygonise(step=0.0032):
    lo, hi = V(-0.42, -0.004, -0.17), V(0.47, 0.36, 0.2)
    ax = [np.arange(lo[i], hi[i], step, F) for i in range(3)]
    # coarse pass first: only cells near the surface are worth the full field
    c = 4; cx = [a[::c] for a in ax]
    G = np.stack(np.meshgrid(*cx, indexing='ij'), -1).reshape(-1, 3)
    d = field(G).reshape([len(a) for a in cx])
    vol = np.repeat(np.repeat(np.repeat(d, c, 0), c, 1), c, 2)[:len(ax[0]), :len(ax[1]), :len(ax[2])].copy()
    I = np.argwhere(np.abs(vol) < step * c * 2.4)
    vol[tuple(I.T)] = field(np.stack([ax[i][I[:, i]] for i in range(3)], -1))
    v, f, _, _ = marching_cubes(vol, 0.0, spacing=(step,) * 3)
    return v.astype(F) + lo, f[:, ::-1].astype(np.int32)

def decimate(v, f, target):
    """Blender's collapse: the triangles stay where the form turns (the head, the feet)."""
    me = bpy.data.meshes.new('d'); me.from_pydata(v.tolist(), [], f.tolist()); me.update()
    ob = bpy.data.objects.new('d', me); bpy.context.scene.collection.objects.link(ob)
    m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = target / len(f); m.use_collapse_triangulate = True
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    V2 = np.array([q.co[:] for q in ev.vertices], F); T = np.array([list(p.vertices) for p in ev.polygons], np.int32)
    return V2, T

def orient(v, f, n):
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    flip = (fn * n[f].mean(1)).sum(-1) < 0
    f = f.copy(); f[flip] = f[flip][:, ::-1]; return f

# ------------------------------------------------------------------ weights, flow, coat, colour
def sided(b, z): return b if b in BI else b + ('R' if z >= 0 else 'L')
def weights(p, sharp=0.011):
    fs = fields(p); W = np.zeros((len(p), len(B)), F)
    D = np.stack([f for _, f, _ in fs], -1); D = D - D.min(-1, keepdims=True)
    for j, (b, _, _) in enumerate(fs):
        s = sharp if b not in ('chest', 'spine1', 'spine2', 'hips', 'neck1', 'neck2') else 0.017
        if b in ('jaw',): s = 0.005
        w = np.exp(-(D[:, j] / s))
        if b in BI: W[:, BI[b]] += w
        else:
            r = p[:, 2] >= 0; W[r, BI[b + 'R']] += w[r]; W[~r, BI[b + 'L']] += w[~r]
    W /= W.sum(-1, keepdims=True)
    x, y, z = p.T; az = np.abs(z)
    # small movers take a share from the bone they ride on
    def lend(src, dst, k):
        t = W[:, BI[src]] * np.clip(k, 0, 1); W[:, BI[src]] -= t; W[:, BI[dst]] += t
    for s, n in ((1, 'R'), (-1, 'L')):
        on = (z * s > 0)
        for src in ('chest', 'spine2'): lend(src, 'rib' + n, on * 0.9 * np.exp(-((x + 0.0) / 0.10) ** 2 - ((y - 0.15) / 0.07) ** 2) * sstep(0.015, 0.06, az))
        lend('head', 'brow' + n, on * 0.9 * np.exp(-(np.linalg.norm(p - V(*h(0.096, 0.042, s * 0.027)), axis=1) / 0.017) ** 2))
    for src in ('spine1', 'spine2'): lend(src, 'belly', 0.8 * np.exp(-((x + 0.09) / 0.07) ** 2) * sstep(0.16, 0.08, y))
    lend('head', 'nose', 0.9 * np.exp(-(np.linalg.norm(p - V(*h(0.178, 0.0, 0)), axis=1) / 0.016) ** 2))
    return W

def smoothW(W, f, n, it):
    a = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]); a = np.concatenate([a, a[:, ::-1]])
    for _ in range(it):
        S = np.zeros_like(W); np.add.at(S, a[:, 0], W[a[:, 1]]); c = np.bincount(a[:, 0], minlength=n)[:, None]
        W = 0.5 * W + 0.5 * S / np.maximum(c, 1)
    return W

def group(W, *names):
    return sum(W[:, BI[n]] if n in BI else W[:, BI[n + 'L']] + W[:, BI[n + 'R']] for n in names)

NOSE = HEAD + V(0.186, -0.002, 0)
def flow(p, n, W):
    x, y, z = p.T; s = np.sign(z); one = np.ones(len(p), F)
    d = np.zeros((len(p), 3), F)
    def on(w, v): d[:] += w[:, None] * v
    on(group(W, 'hips', 'spine1', 'spine2', 'chest', 'rib', 'belly'), norm(np.stack([-one, -0.45 - 0.7 * sstep(0.2, 0.1, y), s * 0.15], -1)))
    on(group(W, 'neck1', 'neck2'), norm(np.stack([-0.75 * one, -0.85 * one, s * 0.12], -1)))
    # the face: away from the nose, over the skull and down the cheeks
    away = norm(p - NOSE); q = p - HEAD
    on(group(W, 'head', 'brow', 'nose'), norm(away + np.stack([0 * one, -0.9 * sstep(0.012, 0.045, np.abs(z)) - 0.5 * sstep(0.0, -0.02, q[:, 1]), 0 * one], -1)))
    on(group(W, 'jaw'), norm(np.stack([-0.6 * one, -1.0 * one, s * 0.1], -1)))
    on(group(W, 'arm'), norm(np.stack([-0.35 * one, -one, s * 0.1], -1)))
    on(group(W, 'fore', 'paw', 'toes'), V(1, -0.25, 0))
    on(group(W, 'thigh'), norm(np.stack([-0.35 * one, -one, s * 0.2], -1)))
    on(group(W, 'shin'), V(-1, -0.4, 0))
    on(group(W, 'hock', 'foot'), V(1, -0.2, 0))
    for i in range(6): on(W[:, BI[f'tail{i+1}']], norm(V(*TAIL[i + 1]) - V(*TAIL[i])))
    d = d - n * (d * n).sum(-1, keepdims=True)
    return norm(d + 1e-6)

def noise(p, f, seed=0):
    r = np.random.default_rng(seed); o = 0
    for i in range(5): k = r.normal(size=3) * f; o = o + np.sin(p @ k + r.uniform(0, 6.28))
    return o / 5

def lin(hexv):
    c = np.array([(hexv >> 16) & 255, (hexv >> 8) & 255, hexv & 255]) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(F)
TAN, SADDLE, CREAM, EAR, DARK = lin(0xbf9c70), lin(0x76593f), lin(0xe0d0b4), lin(0x5e412b), lin(0x3e2b1e)
CC, CAX = V(0.197, 0.206, 0), norm(V(0.80, 0.60, 0))
def collar(p):
    d = p - CC; a = d @ CAX; return sstep(0.017, 0.008, np.abs(a)) * (np.linalg.norm(d - a[:, None] * CAX, axis=1) < 0.075)
def coat(p, n, W):
    """(colour, fur length)"""
    x, y, z = p.T; az = np.abs(z); q = p - HEAD; N = noise(p, 60, 1) * 0.5 + noise(p, 25, 2) * 0.5
    trunk = group(W, 'hips', 'spine1', 'spine2', 'chest', 'rib', 'belly', 'neck1', 'neck2'); hd = group(W, 'head', 'brow', 'nose', 'jaw')
    c = np.tile(TAN, (len(p), 1))
    def to(col, k): c[:] = c + (col - c) * np.clip(k, 0, 1)[:, None]
    to(SADDLE, (trunk + group(W, 'thigh') * 0.5) * sstep(0.150, 0.225, y + N * 0.03) * (1 - 0.6 * sstep(0.12, 0.2, x)) * 0.85)
    to(SADDLE, sum(W[:, BI[f'tail{i+1}']] for i in range(4)) * 0.6)
    to(CREAM, W[:, BI['tail6']] * 0.8)
    to(CREAM, 0.8 * trunk * sstep(0.13, 0.06, y + N * 0.03))
    to(CREAM, 0.85 * group(W, 'neck1', 'neck2', 'chest') * sstep(0.02, 0.055, x - 0.10 + (0.2 - y) * 0.9) * sstep(0.055, 0.02, az))   # bib
    to(CREAM, group(W, 'toes', 'paw', 'foot') * 0.9 + group(W, 'fore', 'hock') * 0.35)
    # face: pale muzzle and brows, a warm mask round the eyes, a darker crown
    to(SADDLE, hd * 0.75 * sstep(0.030, 0.055, q[:, 1] + N * 0.012) * sstep(0.10, 0.07, q[:, 0]))
    to(CREAM, hd * 0.95 * sstep(0.098, 0.128, q[:, 0] + N * 0.012))
    to(CREAM, hd * 0.8 * sstep(-0.012, -0.034, q[:, 1]))
    to(CREAM, hd * 0.5 * np.exp(-(z / 0.009) ** 2) * sstep(0.05, 0.09, q[:, 0]))                                 # blaze
    eye = np.linalg.norm(np.stack([q[:, 0] - EYE[0] - 0.003, q[:, 1] - EYE[1], az - EYE[2]], -1), axis=1)
    to(DARK, hd * 0.85 * sstep(0.022, 0.0135, eye)); to(DARK, hd * 0.35 * np.exp(-((q[:, 0] - 0.108) / 0.014) ** 2 - ((q[:, 1] - 0.006) / 0.010) ** 2 - ((az - 0.022) / 0.012) ** 2))
    c *= (1 + 0.10 * noise(p, 130, 3))[:, None]
    L = 0.024 * trunk + 0.016 * group(W, 'arm', 'thigh') + 0.011 * group(W, 'fore', 'shin') + 0.0075 * group(W, 'paw', 'hock') + 0.0045 * group(W, 'toes', 'foot')
    L = L + sum(W[:, BI[f'tail{i+1}']] for i in range(6)) * 0.022
    face = 0.0125 + 0.007 * sstep(0.05, 0.0, q[:, 0]) + 0.004 * sstep(0.02, 0.045, az)
    face = face * (1 - 0.62 * sstep(0.095, 0.150, q[:, 0])) * (0.12 + 0.88 * sstep(0.0125, 0.026, eye))
    face = face * (0.15 + 0.85 * sstep(0.010, 0.026, np.linalg.norm(p - NOSE, axis=1)))
    L = L + hd * face
    L = L * (1 - 0.8 * collar(p))
    L = L * (1 + 0.28 * noise(p, 45, 4)) * (0.35 + 0.65 * sstep(0.004, 0.03, y))
    return np.clip(c, 0, 1), np.clip(L, 0.0012, 0.032)

def shade(p, n):
    a = np.zeros(len(p), F)
    for d, w in ((0.012, 0.35), (0.03, 0.35), (0.06, 0.3)): a += w * np.clip(1 - field(p + n * d) / d, 0, 1)
    a = a + 0.5 * sstep(0.05, 0.0, p[:, 1]) * np.clip(0.3 - n[:, 1], 0, 1)
    return np.clip(1 - 0.75 * a, 0.25, 1)

def top4(W):
    j = np.argsort(-W, 1)[:, :4]; w = np.take_along_axis(W, j, 1); w[w < 0.01] = 0; w /= w.sum(1, keepdims=True); return j.astype(np.uint8), w.astype(F)

# ------------------------------------------------------------------ meshes
class Mesh:
    def __init__(s): s.p, s.n, s.c, s.W, s.x, s.uv, s.f, s.k = [], [], [], [], [], [], [], 0
    def add(s, p, n, c, W, x, f, uv=None):
        m = len(p); c = np.broadcast_to(c, (m, 3)); s.p.append(np.round(np.asarray(p, F) * 16384) / 16384); s.n.append(np.asarray(n, F)); s.c.append(c.astype(F))
        s.W.append(np.asarray(W, F)); s.x.append(np.asarray(x, F).reshape(m, -1)); s.f.append(np.asarray(f, np.int32) + s.k); s.uv.append(np.zeros((m, 2), F) if uv is None else uv.astype(F)); s.k += m
    def done(s): return {k: np.concatenate(getattr(s, k)) for k in ('p', 'n', 'c', 'W', 'x', 'uv', 'f')}
def rigid(m, bone): W = np.zeros((m, len(B)), F); W[:, BI[bone]] = 1; return W

def ear_sheet(s):
    """A button ear: up out of the skull, folded over, hanging forward beside the cheek."""
    n = 'R' if s > 0 else 'L'
    ctl = np.array([h(0.022, 0.026, 0.030), h(0.027, 0.050, 0.044), h(0.035, 0.059, 0.060), h(0.044, 0.043, 0.0715), h(0.053, 0.018, 0.074), h(0.060, -0.008, 0.072), h(0.064, -0.027, 0.069)], F)
    from scipy.interpolate import make_interp_spline
    t = np.linspace(0, 1, len(ctl)); S = make_interp_spline(t, ctl, 3); nu, nv = 13, 8
    P, N, U, Wt = [], [], [], []
    wid = lambda u: 0.0285 * np.clip(np.sin(np.pi * (0.10 + 0.90 * u) ** 0.80) ** 0.75, 0, 1)
    for i in range(nu):
        u = i / (nu - 1); c = S(u); T = norm(S(min(1, u + 0.01)) - S(max(0, u - 0.01)))
        across = norm(V(0.93, 0.0, -0.36) - T * (V(0.93, 0.0, -0.36) @ T)); out = norm(np.cross(T, across))   # the ear's back: up and in at the root, outward once it has folded over
        for j in range(nv):
            v = j / (nv - 1) * 2 - 1
            P.append(c + across * v * max(wid(u), 0.002) - out * (v * v) * 0.011 * (0.5 + u)); N.append(norm(out + across * v * 0.45)); U.append(u)
    P, N, U = np.array(P, F), np.array(N, F), np.array(U)
    W = np.zeros((len(P), len(B)), F)
    W[:, BI['ear3' + n]] = sstep(0.42, 0.72, U); W[:, BI['ear2' + n]] = sstep(0.18, 0.42, U) - W[:, BI['ear3' + n]]; W[:, BI['ear1' + n]] = sstep(-0.05, 0.12, U) * (1 - sstep(0.18, 0.42, U)); W[:, BI['head']] = 1 - W.sum(1)
    f = [[i * nv + j, i * nv + j + 1, (i + 1) * nv + j] for i in range(nu - 1) for j in range(nv - 1)] + [[i * nv + j + 1, (i + 1) * nv + j + 1, (i + 1) * nv + j] for i in range(nu - 1) for j in range(nv - 1)]
    fl = np.gradient(P.reshape(nu, nv, 3), axis=0).reshape(-1, 3); fl = norm(fl - N * (fl * N).sum(-1, keepdims=True))
    M = V(1, 1, s); P, N, fl = P * M, N * M, fl * M
    f = orient(P, np.array(f), N)
    c = EAR * (1 + 0.12 * noise(P, 120, 5))[:, None] * (0.85 + 0.35 * U)[:, None]
    outer = (P, N, c, W, np.concatenate([fl, (0.0150 - 0.004 * U)[:, None]], 1), f, U)
    inner = (P - N * 0.003, -N, EAR * 0.55 + lin(0x8a5a48) * 0.25, W, np.concatenate([fl, np.full((len(P), 1), 0.004)], 1), f[:, ::-1], U)
    return outer, inner

def ribbon(out, root, nr, d, L, w, W, col, tipcol, seg=3, droop=0.35, lift=0.35, curl=0.0, seed=0.0):
    """One lock: leaves along the coat, lifts off it, falls under its own weight. uv: across, along ; the extra value is the lock's own number, 0..1."""
    side = norm(np.cross(nr, d)); P = [root - nr * 0.002]; v = norm(d * (1 - lift) + nr * lift)
    for i in range(seg): v = norm(v + V(0, -1, 0) * droop / seg + side * curl / seg + d * 0.1); P.append(P[-1] + v * L / seg)
    P = np.array(P, F); t = np.linspace(0, 1, seg + 1); wd = w * np.array([0.75, 1, 0.8, 0.45, 0.3][:seg + 1])
    ps = np.stack([P - side * wd[:, None] / 2, P + side * wd[:, None] / 2], 1).reshape(-1, 3)
    uv = np.stack([np.tile([0.0, 1.0], seg + 1), np.repeat(t, 2)], -1)
    n = norm(np.repeat((nr + V(0, 0.15, 0))[None], len(ps), 0)); cc = col + (tipcol - col) * np.repeat(t, 2)[:, None]
    f = [[2 * i, 2 * i + 1, 2 * i + 2] for i in range(seg)] + [[2 * i + 1, 2 * i + 3, 2 * i + 2] for i in range(seg)]
    out.add(ps, n, cc, np.repeat(W[None], len(ps), 0), np.full((len(ps), 1), seed), f, uv)

def sphere(c, r, col, nu=16, nv=10, warp=None):
    th, ph = np.meshgrid(np.linspace(0, np.pi, nv + 1), np.linspace(0, 2 * np.pi, nu + 1), indexing='ij')
    d = np.stack([np.sin(th) * np.cos(ph), np.cos(th), np.sin(th) * np.sin(ph)], -1).reshape(-1, 3)
    p = d * V(*r) if warp is None else warp(d)
    f = [q for i in range(nv) for j in range(nu) for a in [i * (nu + 1) + j] for q in ([a, a + 1, a + nu + 1], [a + 1, a + nu + 2, a + nu + 1])]
    n = norm(d / V(*r)); p = p + V(*c); return p.astype(F), n.astype(F), orient(p, np.array(f), n)

def hard():
    H = Mesh(); black = lin(0x14100f)
    # nose leather: a rounded T-shaped pad, the nostrils commas cut into its sides
    def pad(d):
        x, y, z = d.T; p = d * V(0.0125, 0.0108, 0.0150); p[:, 0] = np.where(x > 0, 0.0125 * x ** 1.0 * (1 - 0.25 * x), p[:, 0]); p[:, 2] *= 0.70 + 0.36 * sstep(-0.7, 0.3, y); p[:, 0] -= 0.004 * sstep(-0.1, 1, y)
        for s in (1, -1):
            k = np.exp(-(((y - 0.02 - 0.5 * (np.abs(z) - 0.5)) / 0.19) ** 2 + ((z * s - 0.56) / 0.19) ** 2)) * (x > -0.1); p[:, 0] -= 0.0075 * k 
        p[:, 0] -= 0.0022 * np.exp(-(z / 0.07) ** 2) * sstep(0.35, -0.2, y) * (x > 0); return p
    p, n, f = sphere(tuple(NOSE + V(-0.002, 0.003, 0)), (0.0125, 0.0112, 0.0145), None, 36, 26, pad)
    fn = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]]); n = np.zeros_like(p); np.add.at(n, f.ravel(), np.repeat(fn, 3, 0))
    key = np.round(p * 2e5).astype(int); _, inv = np.unique(key, axis=0, return_inverse=True); acc = np.zeros((inv.max() + 1, 3)); np.add.at(acc, inv.ravel(), n); n = norm(acc[inv.ravel()])
    q = p - NOSE; nost = np.exp(-(((q[:, 1] - 0.0032) / 0.0026) ** 2 + ((np.abs(q[:, 2]) - 0.0078) / 0.0032) ** 2)) * (q[:, 0] > 0)
    H.add(p, n, lin(0x1d1716) * (1 - 0.9 * nost)[:, None], rigid(len(p), 'nose'), 0.44 + 0.4 * nost, f)
    p, n, f = sphere(h(0.176, -0.0155), (0.0045, 0.0075, 0.0022), None, 8, 6); H.add(p, n, black, rigid(len(p), 'nose'), np.full(len(p), 0.5), f)   # philtrum
    # the mouth line, a dark lip between muzzle and jaw
    for s, nm in ((1, 'R'), (-1, 'L')):
        pts = np.array([h(0.171, -0.0235, 0.002 * s), h(0.160, -0.0262, 0.0120 * s), h(0.135, -0.0262, 0.0192 * s), h(0.105, -0.0245, 0.0255 * s), h(0.082, -0.0190, 0.0305 * s)], F)
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]; c = (a + b) / 2; L = np.linalg.norm(b - a); p, n, f = sphere((0, 0, 0), (L * 0.6, 0.0019, 0.0024), None, 8, 5)
            R = Rot.from_euler('y', -np.arctan2((b - a)[2], (b - a)[0])).as_matrix(); H.add(p @ R.T + c, n @ R.T, black, rigid(len(p), 'head'), np.full(len(p), 0.45), f)
        # eyeball: deep brown, almost no white; he looks forward and a little out
        g = norm(V(0.86, 0.06, 0.50 * s)); E = V(*h(EYE[0], EYE[1], EYE[2] * s));
        # a sphere whose pole looks out: iris and pupil are rings of it
        A = Rot.align_vectors([g], [[0, 1, 0]])[0].as_matrix().astype(F); p0, n0, f = sphere((0, 0, 0), (EYE_R,) * 3, None, 18, 20); k = n0[:, 1]
        col = lin(0x43332a) * np.ones((len(p0), 1)); col[k > 0.60] = lin(0x1c100a); ir = (k > 0.68); col[ir] = lin(0x4a2a14) * (0.5 + 1.5 * (0.93 - k[ir]))[:, None]; col[k > 0.915] = black * 0.2
        H.add(p0 @ A.T + E, n0 @ A.T, col, rigid(len(p0), 'eye' + nm), np.full(len(p0), 0.06), f)
        hl = norm(g + V(0.05, 0.42, -0.10 * s)); p, n, f = sphere(tuple(E + hl * (EYE_R - 0.0004)), (0.0011, 0.0011, 0.0011), None, 8, 6); H.add(p, n, V(1, 1, 1), rigid(len(p), 'eye' + nm), np.full(len(p), 1.0), f)
        # lids: shells over the ball, dark-rimmed; they turn about the axis across the eye
        axis = norm(np.cross(V(0, 1, 0), g))          # across the eye
        up = norm(np.cross(g, axis))
        for bone, th0, th1 in (('lidU', -0.35, 1.02), ('lidD', 2.02, 3.2)):   # angle from "up" toward the gaze
            nu, nv = 7, 11; P, N, C, R = [], [], [], []
            for i in range(nu):
                th = th0 + (th1 - th0) * i / (nu - 1)
                for j in range(nv):
                    ph = (j / (nv - 1) * 2 - 1) * 1.45; d = (up * np.cos(th) + g * np.sin(th)) * np.cos(ph) + axis * np.sin(ph)
                    rim = sstep(0.80, 0.97, (i / (nu - 1)) if bone == 'lidU' else 1 - i / (nu - 1))
                    P.append(E + d * (EYE_R + 0.0011 + 0.0006 * rim)); N.append(d); C.append(lin(0x7d5c3e) * (1 - rim) + black * rim); R.append(0.88 - 0.3 * rim)
            f = [[a, a + 1, a + nv] for i in range(nu - 1) for j in range(nv - 1) for a in [i * nv + j]] + [[a + 1, a + nv + 1, a + nv] for i in range(nu - 1) for j in range(nv - 1) for a in [i * nv + j]]
            P, N = np.array(P, F), np.array(N, F); H.add(P, N, np.array(C), rigid(len(P), bone + nm), np.array(R), orient(P, np.array(f), N))
        # claws
        for bone, z0, xs in (('toes', 0.066, (0.363, 0.374, 0.374, 0.363)), ('foot', 0.124, (-0.077, -0.067, -0.067, -0.077))):
            for dz, fx in zip((-0.0205, -0.0072, 0.0072, 0.0205), xs):
                p, n, f = sphere((fx, 0.0105, s * (z0 + dz)), (0.0066, 0.0027, 0.0022), None, 8, 6); p[:, 1] -= 14 * np.maximum(p[:, 0] - fx, 0) ** 2 * 3
                H.add(p, n, lin(0x3a2c26), rigid(len(p), bone + nm), np.full(len(p), 0.4), f)
    # collar: a worn red leather strap round the neck, buckle, ring, brass tag
    c0, ax = CC, CAX; u = V(0, 0, 1); v = norm(np.cross(ax, u)); NU = 40
    ang = np.linspace(0, 2 * np.pi, NU + 1)
    ray = []
    for a in ang:                                    # it sits on the coat, not on the skin
        d = u * np.cos(a) + v * np.sin(a); t = 0.03
        for _ in range(24): t += float(field((c0 + d * t)[None])[0])
        ray.append(t + 0.0165)
    prof = [(-0.0085, 0), (-0.0078, 0.0024), (0.0078, 0.0024), (0.0085, 0), (-0.0085, 0)]; P, N, C = [], [], []
    for a, r in zip(ang, ray):
        d = u * np.cos(a) + v * np.sin(a)
        for k, (w, o) in enumerate(prof): P.append(c0 + d * (r + o) + ax * w); N.append(norm(d + ax * np.sign(w) * (0.5 if o == 0 else 0.25))); C.append(lin(0x8e2f28) * (0.8 if o == 0 else 1))
    m = len(prof); f = [q for i in range(NU) for j in range(m - 1) for a in [i * m + j] for q in ([a, a + 1, a + m], [a + 1, a + m + 1, a + m])]
    P, N = np.array(P, F), np.array(N, F); W = np.zeros((len(P), len(B)), F); W[:, BI['neck1']] = 0.75; W[:, BI['neck2']] = 0.25
    H.add(P, N, np.array(C), W, np.full(len(P), 0.55), orient(P, np.array(f), N))
    def torus(c, R, r, nrm, col, bone, rough, sc=(1, 1)):
        a, b = np.meshgrid(np.linspace(0, 2 * np.pi, 21), np.linspace(0, 2 * np.pi, 9), indexing='ij'); a, b = a.ravel(), b.ravel(); e1 = norm(np.cross(nrm, V(0.1, 1, 0.05))); e2 = np.cross(nrm, e1)
        rad = e1 * np.cos(a)[:, None] * sc[0] + e2 * np.sin(a)[:, None] * sc[1]; n = norm(rad * np.cos(b)[:, None] + nrm * np.sin(b)[:, None]); p = V(*c) + rad * R + n * r
        f = np.array([q for i in range(20) for j in range(8) for k in [i * 9 + j] for q in ([k, k + 1, k + 9], [k + 1, k + 10, k + 9])]); H.add(p, n, col, rigid(len(p), bone), np.full(len(p), rough), orient(p, f, n))
    low = int(np.argmin([(c0 + (u * np.cos(a) + v * np.sin(a)) * r)[1] for a, r in zip(ang, ray)])); T = c0 + (u * np.cos(ang[low]) + v * np.sin(ang[low])) * (ray[low] + 0.006)
    globals()['TAG'] = T; brass = lin(0xd2a552)
    torus(T + V(0, -0.004, 0), 0.0062, 0.0013, V(0, 0, 1), brass, 'tag', 0.3)
    p, n, f = sphere((0, 0, 0), (0.0022, 0.0150, 0.0150), None, 20, 10); p[:, 0] = np.clip(p[:, 0], -0.0014, 0.0014); H.add(p + T + V(0, -0.0245, 0), n, brass, rigid(len(p), 'tag'), np.full(len(p), 0.28), f)
    torus(T + V(0.0014, -0.0245, 0), 0.0118, 0.0008, V(1, 0, 0), lin(0x9a7434), 'tag', 0.35)
    i = 4; d = u * np.cos(ang[i]) + v * np.sin(ang[i]); torus(c0 + d * (ray[i] + 0.0032), 0.0092, 0.0015, d, lin(0xb9b4a8), 'neck1', 0.3, (1.0, 0.85))
    return H.done()

def tufts(cp, cn, cW, cc, ears):
    """cp...: the dense surface to root on."""
    T = Mesh(); W4 = cW; q = cp - HEAD; x, y, z = cp.T; az = np.abs(z); fl = flow(cp, cn, cW); s = np.sign(z)
    hd = group(cW, 'head', 'brow', 'jaw', 'nose')
    def grow(mask, count, L, w, tip, d=None, seg=3, dark=0.95, **kw):
        idx = np.flatnonzero(mask)
        if not len(idx): return
        for i in rng.choice(idx, count, replace=len(idx) < count):
            k = rng.uniform(0.55, 1.35); dd = fl[i] if d is None else d(cp[i]); a = rng.normal(0, 0.28); sd = np.cross(cn[i], dd)
            dd = norm(dd * np.cos(a) + sd * np.sin(a)); col = cc[i] * rng.uniform(0.68, 1.15) * dark; W = W4[i]
            ribbon(T, cp[i], cn[i], dd, L * k, w * rng.uniform(0.7, 1.2), W, col, np.clip(col * 0.62 + tip * 0.42, 0, 1), seg, curl=rng.normal(0, 0.5), seed=rng.uniform(), **kw)
    eye = np.linalg.norm(np.stack([q[:, 0] - EYE[0], q[:, 1] - EYE[1], az - EYE[2]], -1), axis=1)
    # beard and moustache: from the muzzle's side and the jaw, down and back
    grow((hd > 0.8) & (q[:, 0] > 0.108) & (q[:, 0] < 0.176) & (q[:, 1] < 0.002) & (q[:, 1] > -0.030) & (az > 0.010), 330, 0.036, 0.0075, CREAM, d=lambda p: norm(V(-0.35, -1, 0.35 * np.sign(p[2]))), droop=0.5, lift=0.30)
    grow((cW[:, BI['jaw']] > 0.45) & (q[:, 0] > 0.085) & (cn[:, 1] < 0.2), 240, 0.040, 0.008, CREAM, d=lambda p: norm(V(-0.10, -1, 0.10 * np.sign(p[2]))), droop=0.6, lift=0.35)
    grow((hd > 0.8) & (q[:, 0] > 0.118) & (q[:, 0] < 0.168) & (q[:, 1] > 0.004), 150, 0.019, 0.006, CREAM, d=lambda p: norm(V(-0.55, -0.1, 0.9 * np.sign(p[2]))), droop=0.35, lift=0.30)
    # brows: forward and out over the eyes
    grow((hd > 0.8) & (np.abs(q[:, 0] - 0.098) < 0.012) & (np.abs(q[:, 1] - 0.044) < 0.009) & (np.abs(az - 0.028) < 0.013), 150, 0.026, 0.006, CREAM, d=lambda p: norm(V(0.75, 0.15, 0.50 * np.sign(p[2]))), droop=0.55, lift=0.50)
    # crown, cheeks, ruff
    grow((hd > 0.8) & (q[:, 0] < 0.085) & (q[:, 1] > 0.035), 210, 0.026, 0.007, TAN, droop=0.15, lift=0.45)
    grow((hd > 0.8) & (q[:, 0] < 0.050) & (q[:, 0] > 0.0) & (q[:, 1] > 0.030) & (az > 0.012), 130, 0.034, 0.008, TAN, d=lambda p: norm(V(0.15, 0.1, np.sign(p[2]))), droop=0.5, lift=0.35)
    grow((hd > 0.6) & (q[:, 0] < 0.075) & (q[:, 1] < 0.02) & (az > 0.03), 260, 0.032, 0.008, TAN, d=lambda p: norm(V(-0.7, -0.8, 0.2 * np.sign(p[2]))), droop=0.4, lift=0.28)
    nk = group(cW, 'neck1', 'neck2'); grow((nk > 0.5) & (collar(cp - 0.012 * fl) < 0.05) & (collar(cp + 0.02 * fl) < 0.05), 420, 0.042, 0.0095, TAN, droop=0.35, lift=0.26)
    # the coat's own locks, thicker along the outline
    tr = group(cW, 'hips', 'spine1', 'spine2', 'chest', 'rib', 'belly'); grow((tr > 0.5) & (y > 0.06), 620, 0.046, 0.0110, TAN, droop=0.32, lift=0.26)
    grow((tr > 0.5) & (y > 0.10), 330, 0.062, 0.0085, TAN, droop=0.5, lift=0.36)
    grow((tr > 0.5) & (y > 0.02) & (y < 0.10), 260, 0.045, 0.0100, CREAM, droop=0.5, lift=0.22)
    grow((group(cW, 'arm', 'thigh') > 0.5) & (y > 0.04), 420, 0.034, 0.0090, TAN, droop=0.4, lift=0.24)
    grow((group(cW, 'fore') > 0.5) & (cn[:, 1] > -0.4), 230, 0.024, 0.0070, CREAM, d=lambda p: norm(V(0.75, -0.8, 0.5 * np.sign(p[2]))), droop=0.4, lift=0.25)
    grow((group(cW, 'paw', 'shin', 'hock') > 0.5) & (cn[:, 1] > -0.3), 170, 0.016, 0.0055, CREAM, droop=0.4, lift=0.22)
    grow(sum(cW[:, BI[f'tail{i+1}']] for i in range(6)) > 0.6, 420, 0.046, 0.0095, CREAM * 0.8, droop=0.35, lift=0.34)
    # ears: a fringe along the edge and tip
    for (P, N, C, W, X, f, U) in ears:
        idx = np.flatnonzero(U > 0.25)
        for i in rng.choice(idx, 210):
            k = rng.uniform(0.6, 1.2); a = rng.normal(0, 0.35); d = norm(X[i, :3] * np.cos(a) + np.cross(N[i], X[i, :3]) * np.sin(a)); col = C[i] * rng.uniform(0.8, 1.2)
            ribbon(T, P[i], N[i], d, 0.026 * k, 0.0070, W[i], col, col * 1.5, 3, droop=0.3, lift=0.16, curl=rng.normal(0, 0.4), seed=rng.uniform())
    return T.done()

# ------------------------------------------------------------------ .glb
def write(path, meshes):
    J = {'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [], 'skins': [], 'accessors': [], 'bufferViews': [], 'buffers': [], 'materials': [{'name': m[0]} for m in meshes]}
    buf = bytearray()
    def acc(a, typ, ct, target=None, mm=False, normd=False):
        while len(buf) % 4: buf.append(0)
        bv = {'buffer': 0, 'byteOffset': len(buf), 'byteLength': a.nbytes}
        if target: bv['target'] = target
        J['bufferViews'].append(bv); buf.extend(a.tobytes()); o = {'bufferView': len(J['bufferViews']) - 1, 'componentType': ct, 'count': len(a), 'type': typ}
        if mm: o['min'] = a.min(0).tolist(); o['max'] = a.max(0).tolist()
        J['accessors'].append(o); return len(J['accessors']) - 1
    for n, par, p in B:
        o = np.array(p, F) - (np.array(B[BI[par]][2], F) if par else 0); J['nodes'].append({'name': n, 'translation': [float(t) for t in o]})
    for i, (n, par, p) in enumerate(B):
        if par: J['nodes'][BI[par]].setdefault('children', []).append(i)
    J['scenes'][0]['nodes'].append(0)
    ib = np.tile(np.eye(4, dtype=F), (len(B), 1, 1)); ib[:, 3, :3] = -np.array([b[2] for b in B], F)
    J['skins'].append({'joints': list(range(len(B))), 'skeleton': 0, 'inverseBindMatrices': acc(ib.reshape(-1, 16), 'MAT4', 5126)})
    for i, (name, m, xname, xtype) in enumerate(meshes):
        j, w = top4(m['W']); at = {'POSITION': acc(m['p'].astype(F), 'VEC3', 5126, 34962, True), 'NORMAL': acc(m['n'].astype(F), 'VEC3', 5126, 34962), 'COLOR_0': acc(m['c'].astype(F), 'VEC3', 5126, 34962),
             'JOINTS_0': acc(j, 'VEC4', 5121, 34962), 'WEIGHTS_0': acc(w, 'VEC4', 5126, 34962)}
        if name == 'tufts': at['TEXCOORD_0'] = acc(m['uv'], 'VEC2', 5126, 34962)
        at[xname] = acc(m['x'].astype(F), xtype, 5126, 34962)
        J['meshes'].append({'name': name, 'primitives': [{'attributes': at, 'indices': acc(m['f'].astype(np.uint32).ravel(), 'SCALAR', 5125, 34963), 'material': i}]})
        J['nodes'].append({'name': name, 'mesh': i, 'skin': 0}); J['scenes'][0]['nodes'].append(len(J['nodes']) - 1)
        print(name, len(m['p']), 'verts', len(m['f']), 'tris')
    while len(buf) % 4: buf.append(0)
    J['buffers'].append({'byteLength': len(buf)}); js = json.dumps(J).encode(); js += b' ' * (-len(js) % 4)
    with open(path, 'wb') as fh: fh.write(struct.pack('<4sII', b'glTF', 2, 28 + len(js) + len(buf)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(buf), b'BIN\0') + buf)

if __name__ == '__main__':
    dv, df = polygonise(); print('dense', len(dv), len(df))
    v, f = decimate(dv, df, 7600)
    n = grad(v); f = orient(v, f, n); W = smoothW(weights(v), f, len(v), 3)
    c, L = coat(v, n, W); c = c * shade(v, n)[:, None]
    ears = [ear_sheet(1), ear_sheet(-1)]
    C = Mesh(); C.add(v, n, c, W, np.concatenate([flow(v, n, W), L[:, None]], 1), f)
    for pair in ears:
        for (P, N, col, w, X, fe, U) in pair: C.add(P, N, col, w, X, fe)
    hd = hard()
    sub = rng.choice(len(dv), 26000, replace=False); sp = dv[sub]; sn = grad(sp); near = cKDTree(v).query(sp)[1]; sW = weights(sp); sW = 0.5 * sW + 0.5 * W[near]
    sc, _ = coat(sp, sn, sW); sc = sc * shade(sp, sn)[:, None]
    tf = tufts(sp, sn, sW, sc, [e[0] for e in ears])
    i = BI['tag']; B[i] = ('tag', 'neck1', tuple(float(t) for t in TAG))
    write(sys.argv[1], [('coat', C.done(), '_FUR', 'VEC4'), ('tufts', tf, '_LOCK', 'SCALAR'), ('hard', hd, '_SURF', 'SCALAR')])
