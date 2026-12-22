"""The birds of the story, modelled from numbers: a feral pigeon and a robin.
  python build.py pigeon|robin <out dir>     -> <name>-raw.glb, <name>-body.png, -body-n.png, -feather.png, -feather-n.png
(build.sh runs it, then compresses.) Authored in centimetres, y up, facing +X, right side +Z; written in metres.

  body      one loft through hand-placed stations (back line, belly line, half width): rump to bill
  feathers  every wing and tail feather is its own small shaped vane on its own bone. Its node's rest pose
            is where it lies in the FOLDED wing (laid over the flank, row upon row); its extras say where it
            sits on the OPEN wing (bird.js poses the arm and interpolates)
  hard      bill, cere, eyes, lids, legs, toes: vertex colours
All vertices of a feather are in the feather's own space: root at 0, lying along -X, upper side +Y.
"""
import sys
import numpy as np
from PIL import Image
from gltf import write_glb

NAME, OUT = sys.argv[1], sys.argv[2]
ROBIN = NAME == 'robin'
rng = np.random.default_rng(5)
CM = 0.01


def srgb(h):
    c = np.array([(h >> 16) & 255, (h >> 8) & 255, h & 255]) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def hexs(h):
    return np.array([(h >> 16) & 255, (h >> 8) & 255, h & 255], float) / 255


def sstep(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def unit(v):
    v = np.asarray(v, float)
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-12)


def quat(R):
    """3x3 rotation (columns = axes) -> xyzw."""
    t = np.trace(R)
    if t > 0:
        s = np.sqrt(t + 1) * 2
        q = [(R[2, 1] - R[1, 2]) / s, (R[0, 2] - R[2, 0]) / s, (R[1, 0] - R[0, 1]) / s, s / 4]
    else:
        i = int(np.argmax(np.diag(R)))
        j, k = (i + 1) % 3, (i + 2) % 3
        s = np.sqrt(1 + R[i, i] - R[j, j] - R[k, k]) * 2
        q = [0, 0, 0, 0]
        q[i], q[j], q[k], q[3] = s / 4, (R[j, i] + R[i, j]) / s, (R[k, i] + R[i, k]) / s, (R[k, j] - R[j, k]) / s
    return np.array(q)


def frame(d, n):
    """Columns X = -d (d: root to tip), Y = n made square, Z = X x Y."""
    X = -unit(d)
    Y = unit(n - X * np.dot(n, X))
    return np.stack([X, Y, np.cross(X, Y)], 1)


def spline(P, n_per):
    """Centripetal-ish Catmull-Rom through rows P; returns (samples, station parameter)."""
    P = np.asarray(P, float)
    Q = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    out, par = [], []
    for i in range(len(P) - 1):
        a, b, c, d = Q[i:i + 4]
        for j in range(n_per):
            t = j / n_per
            out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
            par.append(i + t)
    return np.vstack(out + [P[-1]]), np.array(par + [len(P) - 1.0])


# ---------------------------------------------------------------- the two species
# stations: back line x y, belly line x y, half width
if not ROBIN:
    ST = [
        (-15.0, 9.9, -15.0, 9.5, 0.5), (-13.8, 10.9, -13.9, 8.7, 1.5), (-11.4, 12.6, -11.6, 7.7, 2.6), (-8.0, 14.8, -8.6, 6.7, 3.75),
        (-4.0, 16.8, -4.4, 6.0, 4.55), (-0.6, 18.2, 0.3, 6.1, 4.9), (1.7, 19.4, 4.6, 7.4, 4.85), (3.0, 20.6, 7.4, 9.9, 4.45),
        (3.9, 21.6, 8.6, 12.7, 3.85), (4.45, 22.6, 8.85, 15.1, 3.25), (4.9, 23.45, 8.85, 17.1, 2.65), (5.25, 24.2, 8.8, 18.8, 2.12),
        (5.65, 24.95, 8.95, 20.2, 1.72), (6.25, 25.6, 9.4, 21.4, 1.5), (7.0, 26.1, 9.85, 22.25, 1.42), (7.95, 26.3, 10.2, 22.75, 1.32),
        (8.95, 26.05, 10.5, 23.05, 1.1), (9.85, 25.4, 10.8, 23.35, 0.82), (10.45, 24.75, 11.0, 23.75, 0.5),
    ]
    PAL = dict(back=0x9aa1ae, belly=0x868d9b, breast=0x757b8c, rump=0xdadde1, neck=0x4e5a68, head=0x626b7b,
               prim=0x5d5f66, sec=0xa6adb8, bar=0x25262c, cov=0xa2a9b5, tail=0x7e8592, tailband=0x2c2e35, tailpale=0xa3a9b5, scap=0x9da4b1, under=0xd9dce0,
               bill=0x3b3639, cere=0xe9e4df, eye=0xe0701f, eye2=0xf0b045, ring=0xa9a3ab, leg=0xa8453f, leg2=0x8a332d, claw=0x2b2526, lid=0x9a97a2)
else:
    # an upright, round little thing: the same bird drawn plumper, in the pigeon's scale (scaled at the end)
    ST = [
        (-13.2, 11.6, -13.2, 11.2, 0.5), (-12.0, 12.6, -12.0, 10.2, 1.5), (-9.8, 14.4, -9.8, 8.6, 2.8), (-6.8, 16.8, -7.0, 7.0, 4.1),
        (-3.4, 19.2, -3.0, 5.8, 5.2), (-0.6, 21.0, 1.4, 5.7, 5.75), (0.8, 22.1, 6.0, 7.0, 5.85), (1.2, 23.0, 9.0, 9.4, 5.7),
        (1.3, 23.9, 10.8, 12.4, 5.45), (1.2, 24.8, 11.3, 14.8, 5.15), (1.2, 25.8, 11.2, 16.7, 4.9), (1.5, 26.9, 11.0, 18.1, 4.65),
        (2.3, 28.0, 11.0, 19.3, 4.35), (3.6, 29.0, 11.2, 20.3, 3.95), (5.2, 29.5, 11.6, 21.2, 3.45), (6.9, 29.3, 12.0, 22.1, 2.85),
        (8.5, 28.4, 12.3, 23.0, 2.15), (9.9, 27.1, 12.5, 23.7, 1.45), (10.9, 26.0, 12.65, 24.3, 0.8),
    ]
    PAL = dict(back=0x6c5a44, belly=0xe0d6c6, breast=0xd0602a, rump=0x74624a, neck=0x6c5a44, head=0x665440,
               prim=0x4c4032, sec=0x63523e, bar=0x5b4b38, cov=0x6a5944, tail=0x5a4a38, tailband=0x4c3f30, tailpale=0x605140, scap=0x6b5a45, under=0xcdbba0,
               bill=0x2f2826, cere=0x3a322f, eye=0x140e0c, eye2=0x2a1c16, ring=0x5a4636, leg=0x8a5f4c, leg2=0x6b4738, claw=0x2e2422, lid=0x8a765e)
P = {k: hexs(v) for k, v in PAL.items()}
L = {k: srgb(v) for k, v in PAL.items()}

# ---------------------------------------------------------------- bones
bones = []


def T4(t):
    m = np.eye(4)
    m[:3, 3] = t
    return m


def bone(name, t, parent='root', q=(0, 0, 0, 1), feather=False, extras=None):
    """t in cm, model space. Everything hangs off root (bird.js places each bone itself); rest axes = the model's."""
    par = None if parent is None else next(i for i, b in enumerate(bones) if b['name'] == parent)
    t = np.asarray(t, float) * CM
    bones.append(dict(name=name, parent=par, t=t, q=q, ibm=np.eye(4) if feather else T4(-t), extras=extras))
    return len(bones) - 1


ROOT = bone('root', (0, 0, 0), None)
SP, SPS = spline(ST, 4)


def station(s):
    i = np.interp(s, SPS, np.arange(len(SPS)))
    a = int(min(np.floor(i), len(SPS) - 2))
    return SP[a] + (SP[a + 1] - SP[a]) * (i - a)


def mid(s, k=0.5):
    r = station(s)
    return np.array([r[0] * k + r[2] * (1 - k), r[1] * k + r[3] * (1 - k), 0])


B_BODY = bone('body', mid(4.5))
NECK_S = [7.2, 9.0, 10.6, 12.0]
B_NECK = [bone(f'neck{i}', mid(s)) for i, s in enumerate(NECK_S)]
HEAD_S = 13.2
B_HEAD = bone('head', mid(HEAD_S))
B_TAIL = bone('tail', mid(0.8, 0.6))

# ---------------------------------------------------------------- mesh bag


class Bag:
    def __init__(self):
        self.p, self.n, self.uv, self.c, self.j, self.w, self.i, self.count = [], [], [], [], [], [], [], 0

    def add(self, p, n, uv, c, j, w, i):
        m = len(p)
        c = np.broadcast_to(np.asarray(c, float), (m, 4))
        if np.ndim(j) == 0:
            j = np.tile([j, 0, 0, 0], (m, 1)); w = np.tile([1., 0, 0, 0], (m, 1))
        for a, b in ((self.p, p), (self.n, n), (self.uv, uv), (self.c, c), (self.j, j), (self.w, w)):
            a.append(np.asarray(b))
        self.i.append(np.asarray(i).reshape(-1) + self.count)
        self.count += m

    def mesh(self, name, skinned=True):
        return dict(name=name, skinned=skinned, pos=np.vstack(self.p) * CM, nrm=unit(np.vstack(self.n)), uv=np.vstack(self.uv), col=np.vstack(self.c),
                    joints=np.vstack(self.j), weights=np.vstack(self.w), idx=np.concatenate(self.i))


def grid_idx(nu, nv, flip=False):
    """(nu+1) x (nv+1) points, row-major by u."""
    a = (np.arange(nu)[:, None] * (nv + 1) + np.arange(nv)[None]).ravel()
    q = np.stack([a, a + nv + 1, a + 1, a + 1, a + nv + 1, a + nv + 2], 1).reshape(-1, 3)
    return q[:, ::-1] if flip else q


def grid_normals(G, closed=False):
    """Normals of a (U, V, 3) grid; closed: V wraps (last column repeats the first)."""
    du = np.gradient(G, axis=0)
    dv = np.gradient(G, axis=1)
    if closed:
        e = (G[:, 1] - G[:, -2]) / 2
        dv[:, 0] = e; dv[:, -1] = e
    return unit(np.cross(dv, du))


def tube(bag, pts, radii, col, joint, n=10, squash=None, up=(0, 1, 0), cap=True):
    """A round (or squashed: height factor along `up`) tube through pts; colours may be per ring; joint: a bone, or (ring joints, ring weights)."""
    pts = np.asarray(pts, float); radii = np.asarray(radii, float)
    m = len(pts)
    t = unit(np.gradient(pts, axis=0))
    U = np.asarray(up, float)
    N = unit(U - t * (t @ U)[:, None]); Bn = np.cross(t, N)
    a = np.linspace(0, 2 * np.pi, n + 1)
    sq = np.ones(m) if squash is None else np.broadcast_to(squash, (m,))
    G = pts[:, None] + radii[:, None, None] * (np.cos(a)[None, :, None] * Bn[:, None] + np.sin(a)[None, :, None] * (N * sq[:, None])[:, None])
    nrm = grid_normals(G, True)
    if np.sum(nrm[m // 2, 0] * (G[m // 2, 0] - pts[m // 2])) < 0:
        nrm = -nrm; flip = True
    else:
        flip = False
    idx = grid_idx(m - 1, n)
    # orient the faces like the normals
    A, B, C = G.reshape(-1, 3)[idx[n // 2 * 2]]
    if np.dot(np.cross(B - A, C - A), nrm.reshape(-1, 3)[idx[n // 2 * 2][0]]) < 0:
        idx = idx[:, ::-1]
    c = np.asarray(col, float)
    c = np.tile(c, (m, 1)) if c.ndim == 1 else c
    c = np.repeat(np.hstack([c, np.zeros((m, 1))]), n + 1, 0)
    uv = np.zeros((m * (n + 1), 2))
    if isinstance(joint, tuple):
        j, w = np.repeat(joint[0], n + 1, 0), np.repeat(joint[1], n + 1, 0)
    else:
        j, w = joint, None
    bag.add(G.reshape(-1, 3), nrm.reshape(-1, 3), uv, c, j, w, idx)


# ---------------------------------------------------------------- the body
bodyB = Bag()
NR = 44
R = SP
TB = np.stack([np.stack([R[:, 0], R[:, 1]], 1), np.stack([R[:, 2], R[:, 3]], 1)], 1)
c0, hh = (TB[:, 0] + TB[:, 1]) / 2, (TB[:, 0] - TB[:, 1]) / 2
ang = np.linspace(0, 2 * np.pi, NR + 1)
sq = 1 + 0.05 * np.sin(2 * ang) ** 2       # a little squarer than an ellipse
G = np.zeros((len(R), NR + 1, 3))
G[..., 0] = c0[:, None, 0] + hh[:, None, 0] * np.cos(ang) * sq
G[..., 1] = c0[:, None, 1] + hh[:, None, 1] * np.cos(ang) * sq
G[..., 2] = R[:, None, 4] * np.sin(ang) * sq
if not ROBIN:   # the pigeon's crop: two soft halves with a shallow furrow
    s = SPS[:, None]
    fur = np.exp(-((s - 7.5) / 1.6) ** 2) * np.exp(-((ang[None] - np.pi) / 0.3) ** 2)
    G[..., 0] -= 0.28 * fur
nB = grid_normals(G, True)
if nB[len(R) // 2, NR // 4, 2] < 0:
    nB = -nB
idx = grid_idx(len(R) - 1, NR)
A, B, C = G.reshape(-1, 3)[idx[len(idx) // 2]]
if np.dot(np.cross(B - A, C - A), nB.reshape(-1, 3)[idx[len(idx) // 2][0]]) < 0:
    idx = idx[:, ::-1]
mids = np.vstack([c0])
seg = np.r_[0, np.cumsum(np.linalg.norm(np.diff(mids, axis=0), axis=1))]
VLEN = seg[-1]
V = seg / VLEN
half = np.abs((ang / np.pi + 1) % 2 - 1)   # 0 on the back, 1 on the belly
half = np.where(ang <= np.pi, ang / np.pi, 2 - ang / np.pi)
uvB = np.stack([np.broadcast_to(half, G.shape[:2]), np.broadcast_to(V[:, None], G.shape[:2])], -1)
# which bones hold each ring
CH = [(B_TAIL, -0.5), (B_BODY, 2.2), (B_BODY, 6.6)] + list(zip(B_NECK, [7.9, 9.4, 10.9, 12.2])) + [(B_HEAD, 13.3), (B_HEAD, 30)]
CH[0] = (B_TAIL, 0.2)
jr, wr = np.zeros((len(R), 4), int), np.zeros((len(R), 4))
for r, s in enumerate(SPS):
    k = max(0, min(len(CH) - 2, sum(1 for c in CH if c[1] <= s) - 1))
    f = float(sstep(CH[k][1], CH[k + 1][1], s))
    jr[r, :2] = CH[k][0], CH[k + 1][0]; wr[r, :2] = 1 - f, f
    if jr[r, 0] == jr[r, 1]:
        wr[r, :2] = 1, 0; jr[r, 1] = 0
irid = np.zeros(G.shape[:2])
if not ROBIN:
    irid = sstep(6.6, 9.4, SPS)[:, None] * sstep(13.2, 11.4, SPS)[:, None] * (0.75 + 0.25 * np.sin(ang) ** 2)
colB = np.ones(G.shape[:2] + (4,)); colB[..., 3] = irid
bodyB.add(G.reshape(-1, 3), nB.reshape(-1, 3), uvB.reshape(-1, 2), colB.reshape(-1, 4), np.repeat(jr, NR + 1, 0), np.repeat(wr, NR + 1, 0), idx)


def vof(s):
    return float(np.interp(s, SPS, V))


# ---------------------------------------------------------------- hard parts: bill, cere, eyes, lids
hard = Bag()
bk = station(17.4)
base = mid(17.2, 0.5)
if not ROBIN:
    up = np.array([[-0.6, 0.22], [0.1, 0.17], [0.75, 0.08], [1.3, -0.02], [1.68, -0.15], [1.86, -0.34], [1.88, -0.46]])
    upr = np.array([0.40, 0.36, 0.27, 0.235, 0.20, 0.10, 0.02]); BILL_W = 1.05
    lo = np.array([[-0.6, 0.02], [0.2, -0.02], [0.9, -0.08], [1.4, -0.16], [1.62, -0.20]])
    lor = np.array([0.36, 0.30, 0.22, 0.14, 0.02])
    tilt = np.deg2rad(-15)
else:
    up = np.array([[-0.6, 0.35], [0.3, 0.3], [1.2, 0.2], [2.1, 0.04], [2.9, -0.2], [3.1, -0.3]])
    upr = np.array([0.55, 0.48, 0.36, 0.24, 0.1, 0.02]); BILL_W = 1.0
    lo = np.array([[-0.6, 0.0], [0.4, -0.06], [1.5, -0.14], [2.5, -0.25], [2.8, -0.29]])
    lor = np.array([0.45, 0.38, 0.26, 0.12, 0.02])
    tilt = np.deg2rad(-6)
rot = np.array([[np.cos(tilt), -np.sin(tilt)], [np.sin(tilt), np.cos(tilt)]])
B_JAW = bone('jaw', base + np.r_[rot @ [-0.5, -0.15], 0])


def bill(pts, rad, joint, sq):
    q, _ = spline(np.hstack([pts, rad[:, None]]), 4)
    p3 = np.hstack([(rot @ q[:, :2].T).T + base[:2], np.zeros((len(q), 1))])
    t = np.linspace(0, 1, len(q))
    col = L['bill'] * (1 + 0.25 * sstep(0.7, 1, t))[:, None]
    tube(hard, p3, np.maximum(q[:, 2], 0.01), col, joint, 14, sq, up=(0.2, 1, 0))
    return p3[-1]


tipU = bill(up, upr, B_HEAD, 0.95)
bill(lo, lor, B_JAW, 0.62)


def ball(bag, c, r, col, joint, ax=None, n=14, m=10, cap=np.pi, colfn=None):
    """Ellipsoid (radii r) about c, polar axis `ax`; cap: how far down from the pole it goes."""
    ax = unit(np.array([0, 1, 0.]) if ax is None else np.asarray(ax, float))
    e1 = unit(np.cross(ax, [0.31, 0.2, 0.93])); e2 = np.cross(ax, e1)
    th, ph = np.linspace(1e-3, cap, m + 1), np.linspace(0, 2 * np.pi, n + 1)
    D = np.cos(th)[:, None, None] * ax + np.sin(th)[:, None, None] * (np.cos(ph)[None, :, None] * e1 + np.sin(ph)[None, :, None] * e2)
    r = np.broadcast_to(np.asarray(r, float), (3,))
    p, nr = (c + D * r).reshape(-1, 3), (D / r).reshape(-1, 3)
    i = grid_idx(m, n)
    A, B, C = p[i[len(i) // 2]]
    if np.dot(np.cross(B - A, C - A), nr[i[len(i) // 2][0]]) < 0:
        i = i[:, ::-1]
    cc = np.tile(np.r_[col, 0], (len(p), 1)) if colfn is None else np.hstack([colfn(np.repeat(th, n + 1)), np.zeros((len(p), 1))])
    bag.add(p, nr, np.zeros((len(p), 2)), cc, joint, None, i)


if not ROBIN:
    for sz in (1, -1):   # the cere: two chalky lobes over the nostrils
        c = base + np.r_[rot @ [-0.02, 0.36], sz * 0.16]
        ball(hard, c, (0.42, 0.18, 0.20), L['cere'], B_HEAD, n=12, m=8)
EYE = dict(s=15.05, k=0.60, r=0.45) if not ROBIN else dict(s=14.6, k=0.56, r=0.72)
em = mid(EYE['s'], EYE['k'])
er = station(EYE['s'])
ez = er[4] * np.sqrt(max(0, 1 - ((EYE['k'] - 0.5) * 2) ** 2)) * 1.02
for sz, nm in ((1, 'R'), (-1, 'L')):
    g = unit([0.26, 0.05, sz])
    r = EYE['r']
    c = np.array([em[0], em[1], sz * ez]) - g * r * 0.52

    def iris(th):
        t = th / np.pi
        k = sstep(0.150, 0.165, t)[:, None]          # pupil edge
        o = sstep(0.29, 0.33, t)[:, None]
        c = L['eye2'] * (1 - sstep(0.17, 0.27, t)[:, None]) + L['eye'] * sstep(0.17, 0.27, t)[:, None]
        return np.array([0.004, 0.003, 0.003]) * (1 - k) + (c * (1 - o) + 0.02 * o) * k
    ball(hard, c, r, None, B_HEAD, g, 20, 22, np.pi * 0.62, iris)
    # orbital ring: pale bare skin
    e1 = unit(np.cross(g, [0, 1, 0])); e2 = np.cross(g, e1)
    a = np.linspace(0, 2 * np.pi, 25)
    ro = r * 0.93
    ring = c + g * r * 0.40 + ro * (np.cos(a)[:, None] * e1 + 0.94 * np.sin(a)[:, None] * e2)
    tube(hard, ring, np.full(25, r * (0.17 if not ROBIN else 0.1)), L['ring'], B_HEAD, 7, up=g)
    # lids: two caps that turn about the eye's front-back axis to meet
    for part, sg in (('Up', 1), ('Lo', -1)):
        b = bone(f'lid{part}{nm}', c)
        ax = unit(np.array([0, sg, 0]) - g * np.dot([0, sg, 0], g) - g * 0.35)
        ball(hard, c, r * 1.05, L['lid'], b, ax, 16, 8, np.pi * 0.47)
# ---------------------------------------------------------------- legs
legs = {}
HIP = np.array([0.9, 9.0, 1.9]) if not ROBIN else np.array([1.0, 9.2, 2.2])
ANK = np.array([-0.6, 3.5, 1.9]) if not ROBIN else np.array([-1.2, 5.0, 2.1])
FOOT = np.array([0.9, 0.38, 1.9]) if not ROBIN else np.array([1.2, 0.3, 2.1])
kL = 1.0 if not ROBIN else 0.62
for sz, nm in ((1, 'R'), (-1, 'L')):
    m = np.array([1, 1, sz])
    h, a, f = HIP * m, ANK * m, FOOT * m
    bT, bS, bF = bone(f'thigh{nm}', h), bone(f'shank{nm}', a), bone(f'foot{nm}', f)
    # feathered thigh: part of the body's skin, painted from the belly
    q, _ = spline([[*(h + [0.4, 1.4, -0.5 * sz]), 1.9], [*(h * 0.7 + a * 0.3), 1.5], [*(h * 0.38 + a * 0.62), 1.05], [*(h * 0.16 + a * 0.84), 0.72], [*(a + [0.05, 0.1, 0]), 0.42], [*(a + [0.12, -0.45, 0]), 0.26]] if not ROBIN else
                  [[*(h + [0.4, 1.4, -0.3 * sz]), 2.0], [*(h * 0.7 + a * 0.3), 1.35], [*(h * 0.35 + a * 0.65), 0.7], [*(h * 0.1 + a * 0.9), 0.4], [*(a + [0.12, -0.3, 0]), 0.22]], 4)
    tmp = Bag(); tube(tmp, q[:, :3], q[:, 3], [1, 1, 1], bT, 16, up=(1, 0, 0))
    tm = [np.vstack(x) for x in (tmp.p, tmp.n)]
    n1 = 17; rows = len(q)
    uvt = np.stack([np.tile(0.72 + 0.2 * np.abs(np.linspace(-1, 1, n1)), rows), np.repeat(np.linspace(vof(4.6), vof(3.0), rows), n1)], 1)
    ct = np.ones((len(tm[0]), 4)); ct[:, :3] = (0.98 if not ROBIN else 1.0); ct[:, 3] = 0
    bodyB.add(tm[0], tm[1], uvt, ct, bT, None, np.concatenate(tmp.i))
    # shank: scutes down the front
    n = 30
    t = np.linspace(-0.06, 1, n)
    p = a + (f - a) * t[:, None]
    sc = (t * 13) % 1
    rad = kL * ((0.27 - 0.03 * np.sin(np.pi * np.clip(t, 0, 1))) * (1 + 0.10 * (sc - 0.5)) + 0.07 * np.exp(-((t - 0.02) / 0.09) ** 2) + 0.05 * np.exp(-((t - 1) / 0.08) ** 2))
    col = L['leg'] * (1 - 0.35 * sstep(0.75, 1, sc))[:, None] + 0 * L['leg2']
    tube(hard, p, rad, col, bS, 10, up=(1, 0, 0))
    # toes: three forward, one back, each with two joints, pads and a claw
    TO = [('A', 24, 2.6), ('B', 2, 3.3), ('C', -26, 2.7), ('D', 176, 1.6)]
    for tn, deg, ln in TO:
        ln *= (1.0 if not ROBIN else 1.05)
        d = np.array([np.cos(np.deg2rad(deg)), 0, np.sin(np.deg2rad(deg)) * sz])
        k1 = f + d * ln * 0.42
        b1 = bone(f'toe{tn}{nm}', f + d * 0.1)
        b2 = bone(f'tip{tn}{nm}', k1)
        n = 22
        t = np.linspace(0, 1, n)
        hgt = 0.30 * kL + 0.10 * kL * np.sin(np.pi * np.clip(t * 1.15, 0, 1)) - 0.10 * kL * t
        p = f * [1, 0, 1] + d * (t * ln)[:, None] + np.stack([0 * t, hgt, 0 * t], 1)
        sc = (t * 9) % 1
        pads = 0.045 * np.cos(t * 3 * 2 * np.pi)
        rad = kL * (0.30 - 0.09 * t + pads * 0.7 - 0.02 * sstep(0.7, 1, sc)) * np.sqrt(np.clip(1.02 - t ** 10, 0.04, 1))
        col = L['leg'] * (1.04 - 0.36 * sstep(0.72, 1, sc))[:, None]
        w2 = sstep(0.32, 0.52, t)
        jj = np.tile([b1, b2, 0, 0], (n, 1)); ww = np.stack([1 - w2, w2, 0 * t, 0 * t], 1)
        tube(hard, p, rad, col, (jj, ww), 9, 0.86)
        cq, _ = spline([[ln * 0.95, 0.27 * kL, 0.16 * kL], [ln + 0.3 * kL, 0.24 * kL, 0.12 * kL], [ln + 0.62 * kL, 0.05 * kL, 0.02 * kL]], 4)
        cp = f * [1, 0, 1] + d * cq[:, :1] + np.array([0, 1, 0]) * cq[:, 1:2]
        tube(hard, cp, cq[:, 2], L['claw'], b2, 7)
# ---------------------------------------------------------------- feathers
fe = Bag()
KIND = dict(prim=0, sec=1, bar=2, cov=3, tail=4, scap=5, under=6, soft=7)


def feather_geo(ln, wid, kind, lead=0.5, rows=8, camber=0.10, curl=0.03, tint=1.0, tip=0.22, side=1, point=2.0):
    """Vertices in feather space. lead: the share of the width on the outer (leading) vane, which is +Z*side."""
    r = np.r_[np.linspace(0, 1 - tip, rows - 3), 1 - tip * np.array([0.62, 0.3, 0.1]), 1.0][:rows + 1]
    c = np.array([-1, -0.55, 0, 0.55, 1.0])
    W = (0.16 + 0.84 * sstep(0, 0.32, r)) * np.where(r > 1 - tip, np.power(np.clip(1 - np.power(np.clip((r - (1 - tip)) / tip, 0, 1), point), 0, 1), 0.5), 1) + 0.015
    cc, rr = np.meshgrid(c, r)
    WW = W[:, None]
    z = np.where(cc > 0, cc * lead, cc * (1 - lead)) * wid * WW
    y = -camber * wid * cc ** 2 * WW - curl * ln * rr ** 2 + 0.012 * (np.abs(cc) < 0.1)
    G = np.stack([-rr * ln, y, z * side], -1)
    n = grid_normals(G)
    if n[2, 2, 1] < 0:
        n = -n
    idx = grid_idx(len(r) - 1, 4)
    A, B, C = G.reshape(-1, 3)[idx[len(idx) // 2]]
    if np.dot(np.cross(B - A, C - A), [0, 1, 0]) < 0:
        idx = idx[:, ::-1]
    # texture: one column of the atlas per kind; the shaft sits where the vane divides
    sh = lead if lead < 0.5 else 0.5
    u = np.where(cc > 0, sh * (1 - cc), sh + (1 - sh) * (-cc))      # 0 outer edge .. 1 inner edge
    uv = np.stack([(KIND[kind] + 0.03 + 0.94 * u) / 8, 0.004 + 0.992 * rr], -1)
    col = np.ones(G.shape[:2] + (4,)); col[..., :3] = tint; col[..., 3] = 0
    return G.reshape(-1, 3), n.reshape(-1, 3), uv.reshape(-1, 2), col.reshape(-1, 4), idx


TAU = np.deg2rad(17 if not ROBIN else 27)
AX, HX = np.array([-np.cos(TAU), -np.sin(TAU)]), np.array([-np.sin(TAU), np.cos(TAU)])
C0 = np.array([3.0, 14.6]) if not ROBIN else np.array([1.8, 16.8])
if not ROBIN:
    WA, WZ = [-4, -1, 3, 8, 12, 16, 20, 26], [4.3, 5.0, 5.2, 4.6, 3.75, 2.85, 2.05, 1.2]
    HH = [4.9, 5.2, 5.1, 4.6, 3.9, 3.1, 2.4, 1.6]
else:
    WA, WZ = [-4, -1, 3, 8, 12, 16, 20, 26], [5.4, 6.0, 6.05, 4.9, 3.3, 2.0, 1.3, 0.8]
    HH = [6.2, 6.6, 6.4, 5.2, 3.9, 2.7, 1.9, 1.4]


def lay(a, h, off=0.0):
    """A point of the flank the folded wing lies on: a cm back from the shoulder, h above the axis."""
    w, H = np.interp(a, WA, WZ), np.interp(a, WA, HH)
    s = np.clip(h / H, -0.985, 0.985)
    p = np.array([*(C0 + a * AX + h * HX), w * np.sqrt(1 - s * s)])
    n = unit([*(HX * s / H * w), np.sqrt(1 - s * s)])
    return p + n * off, n


def folded(ra, rh, ta, th, off, offt=None):
    p0, _ = lay(ra, rh, off)
    p1, _ = lay(ta, th, off if offt is None else offt)
    _, n = lay(ra * 0.55 + ta * 0.45, rh * 0.55 + th * 0.45)
    return p0, p1 - p0, n


FID = [0]


def wing_feather(row, sd, k, ln, wid, kind, fold, opn, lead=0.5, rows=8, tint=1.0, **kw):
    """fold: (root a, root h, tip a, tip h, off[, tip off]); opn: dict for bird.js."""
    for sz, nm in ((1, 'R'), (-1, 'L')):
        p, d, n = folded(*fold)
        m = np.array([1, 1, sz])
        F = frame(d * m, n * m)
        b = bone(f'f{nm}{FID[0]}', p * m, q=quat(F), feather=True, extras=dict(w=nm, r=row, k=round(float(k), 4), **{a: round(float(v), 4) for a, v in opn.items()}))
        g = feather_geo(ln, wid, kind, lead, rows, tint=tint, side=sz, **kw)
        fe.add(*g[:4], b, None, g[4])
    FID[0] += 1


def lerp(a, b, k):
    return a + (b - a) * k


def row(name, n, fn):
    for i in range(n):
        k = i / (n - 1) if n > 1 else 0.0
        fn(i, k, 1 + (rng.random() - 0.5) * 0.10)


# open wing: at = where along the arm (0 shoulder, 1 elbow, 2 wrist, 3 fingertip), fwd = how far toward the leading
# edge (0 on the bone, 1 on the propatagium), ang = heading in the wing's plane (degrees; -90 straight back, 0 out along the span), n = height over it
if not ROBIN:
    PL = [10.2, 10.9, 11.7, 12.6, 13.5, 14.4, 15.3, 16.0, 16.2, 15.6]
    row('prim', 10, lambda i, k, t: wing_feather('prim', 1, k, PL[i], lerp(2.7, 2.1, k), 'prim', (lerp(2.6, 4.1, k), lerp(-0.7, -1.9, k), lerp(13.4, 20.8, k), lerp(0.75, 0.15, k), 0.30 - 0.012 * i, 0.42 - 0.02 * i),
                                            dict(at=lerp(2.02, 3.0, k), fwd=0, ang=lerp(-80, -9, k ** 1.15), n=-0.028 * i), lead=lerp(0.36, 0.2, k), rows=10, tint=t * lerp(1.06, 0.94, k), curl=0.05, camber=0.07, tip=0.26, point=1.8))
    row('sec', 11, lambda i, k, t: wing_feather('sec', 1, k, lerp(9.6, 9.0, k), 2.6, 'sec', (lerp(3.4, 1.6, k), lerp(2.9, -2.0, k), lerp(13.1, 10.7, k), lerp(1.75, -1.75, k), 0.62 - 0.02 * i, 0.60 - 0.02 * i),
                                           dict(at=lerp(1.06, 1.98, k), fwd=0, ang=lerp(-91, -83, k), n=0.03 * (10 - i) + 0.02), lead=0.42, rows=9, tint=t, curl=0.045, camber=0.09, tip=0.18))
    row('tert', 4, lambda i, k, t: wing_feather('sec', 1, 0, lerp(8.2, 9.4, k), 3.0, 'sec', (lerp(3.2, 3.4, k), lerp(4.1, 3.2, k), lerp(11.2, 12.7, k), lerp(3.0, 2.1, k), 0.86 - 0.05 * i, 0.72 - 0.03 * i),
                                           dict(at=lerp(0.35, 0.95, k), fwd=0, ang=lerp(-97, -92, k), n=0.34 + 0.03 * (4 - i)), lead=0.48, rows=9, tint=t, curl=0.05, camber=0.10, tip=0.2))
    row('gcov', 12, lambda i, k, t: wing_feather('gcov', 1, k, lerp(5.0, 4.6, k), 2.15, 'bar', (lerp(2.8, 0.3, k), lerp(3.8, -2.8, k), lerp(7.7, 4.9, k), lerp(3.0, -2.95, k), 0.90 - 0.012 * i, 0.86 - 0.012 * i),
                                            dict(at=lerp(0.5, 1.97, k), fwd=0.1, ang=lerp(-95, -82, k), n=0.52 + 0.012 * (12 - i)), rows=7, tint=t, curl=0.04))
    row('mcov', 11, lambda i, k, t: wing_feather('mcov', 1, k, lerp(3.7, 3.2, k), 1.95, 'cov', (lerp(1.7, -0.9, k), lerp(4.1, -2.7, k), lerp(5.2, 2.2, k), lerp(3.6, -3.0, k), 1.04, 1.02),
                                            dict(at=lerp(0.45, 1.95, k), fwd=0.38, ang=lerp(-95, -82, k), n=0.70), rows=6, tint=t, curl=0.05))
    row('lcov', 10, lambda i, k, t: wing_feather('lcov', 1, k, 2.6, 1.8, 'cov', (lerp(0.3, -1.9, k), lerp(4.2, -2.3, k), lerp(2.8, 0.6, k), lerp(3.9, -2.6, k), 1.12, 1.14),
                                            dict(at=lerp(0.4, 1.95, k), fwd=0.62, ang=lerp(-95, -80, k), n=0.80), rows=6, tint=t * 0.98, curl=0.07))
    row('lcov', 9, lambda i, k, t: wing_feather('lcov', 1, k, 2.1, 1.6, 'cov', (lerp(-0.9, -2.8, k), lerp(4.0, -1.5, k), lerp(1.1, -0.8, k), lerp(4.0, -1.8, k), 1.05, 1.18),
                                           dict(at=lerp(0.4, 1.95, k), fwd=0.84, ang=lerp(-95, -78, k), n=0.76), rows=6, tint=t * 0.95, curl=0.1))
    row('lcov', 9, lambda i, k, t: wing_feather('marg', 1, k, 1.8, 1.5, 'cov', (lerp(-1.9, -3.7, k), lerp(3.6, -1.0, k), lerp(-0.2, -2.1, k), lerp(3.8, -1.3, k), 0.70, 1.10),
                                           dict(at=lerp(0.35, 1.98, k), fwd=1.05, ang=lerp(-95, -75, k), n=0.50), rows=6, tint=t * 0.92, curl=0.14))
    row('pcov', 9, lambda i, k, t: wing_feather('pcov', 1, k, lerp(4.4, 4.9, k), lerp(1.7, 1.2, k), 'cov', (lerp(0.1, -0.5, k), lerp(-2.6, -3.3, k), lerp(4.4, 4.8, k), lerp(-2.4, -3.2, k), 0.50 - 0.01 * i, 0.44),
                                           dict(at=lerp(2.0, 2.95, k), fwd=0, ang=lerp(-78, -12, k ** 1.1), n=0.36), lead=0.4, rows=7, tint=t * 0.72, curl=0.04))
    row('alula', 3, lambda i, k, t: wing_feather('alula', 1, k, lerp(3.2, 4.4, k), 1.1, 'prim', (lerp(-1.3, -1.7, k), lerp(-2.4, -2.7, k), lerp(1.9, 2.4, k), lerp(-2.7, -3.1, k), 0.62, 0.55),
                                            dict(at=lerp(2.15, 2.25, k), fwd=0, ang=lerp(-32, -20, k), n=0.55), lead=0.35, rows=6, tint=t * 1.15))
    # the pale lining, seen when the wing lifts
    row('ucov', 11, lambda i, k, t: wing_feather('ucov', 1, k, 5.6, 2.3, 'under', (lerp(2.6, 0.8, k), lerp(2.4, -0.9, k), lerp(7.4, 5.6, k), lerp(1.8, -0.9, k), -0.25, -0.2),
                                            dict(at=lerp(0.4, 1.97, k), fwd=0.3, ang=lerp(-94, -82, k), n=-0.30), rows=6, tint=t, curl=-0.02, camber=-0.05))
    row('ucov', 11, lambda i, k, t: wing_feather('ucov', 1, k, 3.2, 2.1, 'under', (lerp(0.8, -1.2, k), lerp(2.6, -1.2, k), lerp(3.8, 1.8, k), lerp(2.2, -1.3, k), -0.08, -0.02),
                                            dict(at=lerp(0.4, 1.97, k), fwd=0.85, ang=lerp(-94, -80, k), n=-0.36), rows=6, tint=t, curl=-0.03, camber=-0.05))
    row('upcov', 9, lambda i, k, t: wing_feather('upcov', 1, k, 5.4, 1.7, 'under', (lerp(1.4, 1.0, k), lerp(-0.4, -1.0, k), lerp(6.2, 6.4, k), lerp(-0.4, -0.9, k), -0.22, -0.2),
                                             dict(at=lerp(2.0, 2.95, k), fwd=0, ang=lerp(-79, -14, k ** 1.1), n=-0.34), rows=6, tint=t * 0.95, curl=-0.02, camber=-0.05))
    TAILN, TAILL, TAILW = 12, 11.6, 2.7
    SCAP = [(6, 4.6, 2.9, (0.6, 4.5, 5.2, 3.8), 1.05), (6, 3.9, 2.6, (-1.0, 4.6, 2.8, 4.3), 0.95), (5, 3.2, 2.3, (-2.4, 4.4, 0.8, 4.6), 0.70)]
else:
    PL = [8.6, 9.2, 9.9, 10.6, 11.2, 11.6, 11.7, 11.4, 10.4, 7.6]
    row('prim', 10, lambda i, k, t: wing_feather('prim', 1, k, PL[i], lerp(2.4, 1.7, k), 'prim', (lerp(3.0, 4.2, k), lerp(-0.9, -2.0, k), lerp(11.4, 15.2, k), lerp(-0.2, -1.0, k), 0.22 - 0.012 * i, 0.30 - 0.016 * i),
                                            dict(at=lerp(2.02, 3.0, k), fwd=0, ang=lerp(-82, -16, k ** 1.1), n=-0.028 * i), lead=lerp(0.36, 0.24, k), rows=9, tint=t, curl=0.05, camber=0.07, tip=0.28))
    row('sec', 10, lambda i, k, t: wing_feather('sec', 1, k, 8.0, 2.5, 'sec', (lerp(3.6, 1.8, k), lerp(3.2, -1.8, k), lerp(11.6, 9.6, k), lerp(1.8, -1.8, k), 0.62 - 0.02 * i, 0.58 - 0.02 * i),
                                           dict(at=lerp(0.4, 1.98, k), fwd=0, ang=lerp(-94, -84, k), n=0.03 * (10 - i) + 0.02), lead=0.42, rows=8, tint=t, curl=0.05, tip=0.2))
    row('gcov', 10, lambda i, k, t: wing_feather('gcov', 1, k, 4.4, 2.2, 'bar', (lerp(2.8, 0.3, k), lerp(4.2, -2.9, k), lerp(7.0, 4.5, k), lerp(3.4, -2.9, k), 0.88, 0.84),
                                            dict(at=lerp(0.4, 1.97, k), fwd=0.12, ang=lerp(-95, -82, k), n=0.52), rows=6, tint=t, curl=0.05))
    row('mcov', 9, lambda i, k, t: wing_feather('mcov', 1, k, 3.2, 2.1, 'cov', (lerp(1.2, -1.0, k), lerp(4.8, -2.8, k), lerp(4.2, 2.0, k), lerp(4.2, -3.0, k), 1.0, 1.0),
                                           dict(at=lerp(0.4, 1.95, k), fwd=0.45, ang=lerp(-95, -82, k), n=0.68), rows=6, tint=t, curl=0.07))
    row('lcov', 8, lambda i, k, t: wing_feather('lcov', 1, k, 2.6, 2.0, 'cov', (lerp(-0.4, -2.5, k), lerp(4.8, -2.2, k), lerp(2.0, 0.0, k), lerp(4.6, -2.5, k), 1.0, 1.12),
                                           dict(at=lerp(0.4, 1.95, k), fwd=0.75, ang=lerp(-95, -80, k), n=0.74), rows=6, tint=t, curl=0.1))
    row('lcov', 8, lambda i, k, t: wing_feather('marg', 1, k, 2.2, 1.9, 'cov', (lerp(-1.8, -3.9, k), lerp(4.4, -1.5, k), lerp(0.2, -1.8, k), lerp(4.6, -1.8, k), 0.6, 1.06),
                                           dict(at=lerp(0.35, 1.98, k), fwd=1.05, ang=lerp(-95, -75, k), n=0.50), rows=6, tint=t, curl=0.14))
    row('pcov', 7, lambda i, k, t: wing_feather('pcov', 1, k, 3.8, 1.5, 'prim', (lerp(0.3, -0.3, k), lerp(-2.6, -3.2, k), lerp(4.0, 3.9, k), lerp(-2.4, -3.1, k), 0.46, 0.42),
                                           dict(at=lerp(2.0, 2.95, k), fwd=0, ang=lerp(-78, -20, k), n=0.36), lead=0.4, rows=6, tint=t, curl=0.04))
    row('ucov', 10, lambda i, k, t: wing_feather('ucov', 1, k, 4.6, 2.3, 'under', (lerp(2.6, 0.8, k), lerp(2.4, -1.0, k), lerp(6.8, 5.0, k), lerp(1.8, -1.0, k), -0.25, -0.2),
                                            dict(at=lerp(0.4, 1.97, k), fwd=0.5, ang=lerp(-94, -82, k), n=-0.30), rows=6, tint=t, curl=-0.02, camber=-0.05))
    row('upcov', 7, lambda i, k, t: wing_feather('upcov', 1, k, 4.4, 1.7, 'under', (lerp(1.4, 1.0, k), lerp(-0.5, -1.0, k), lerp(5.4, 5.4, k), lerp(-0.5, -0.9, k), -0.22, -0.2),
                                            dict(at=lerp(2.0, 2.95, k), fwd=0, ang=lerp(-79, -18, k), n=-0.34), rows=6, tint=t * 0.95, curl=-0.02, camber=-0.05))
    TAILN, TAILL, TAILW = 12, 11.4, 2.3
    SCAP = [(6, 4.4, 3.0, (0.6, 5.3, 5.0, 4.4), 1.05), (5, 3.8, 2.8, (-1.2, 5.4, 2.6, 5.0), 0.95), (5, 3.2, 2.4, (-2.8, 5.2, 0.4, 5.5), 0.70)]

# the arm under them: leading edge muscle and skin, on three bones (posed like feathers: along -X from the joint)
if not ROBIN:
    ARM = [('hum', 4.6, (-0.6, 1.8), (3.6, 1.2), 0.75, 0.5), ('fore', 5.6, (3.6, 1.2), (-1.8, -0.9), 0.5, 0.42), ('hand', 3.8, (-1.8, -0.9), (2.0, -1.8), 0.42, 0.14)]
else:
    ARM = [('hum', 3.8, (-0.6, 1.8), (3.0, 1.2), 0.75, 0.5), ('fore', 4.6, (3.0, 1.2), (-1.6, -1.0), 0.5, 0.42), ('hand', 3.0, (-1.6, -1.0), (1.4, -2.0), 0.42, 0.14)]
for nm, ln, p0, p1, r0, r1 in ARM:
    for sz, sd in ((1, 'R'), (-1, 'L')):
        a, n = lay(*p0, -0.35); b_, _ = lay(*p1, -0.35)
        m = np.array([1, 1, sz])
        b = bone(f'{nm}{sd}', a * m, q=quat(frame((b_ - a) * m, n * m)), feather=True, extras=dict(w=sd, r=nm, len=ln))
        t = np.linspace(0, 1, 7)
        tmp = Bag(); tube(tmp, np.stack([-t * ln, 0 * t, 0 * t], 1), lerp(r0, r1, t), [1, 1, 1], b, 8, 0.7)
        u = np.zeros((len(tmp.p[0]), 2)); u[:, 0] = (6 + 0.3) / 8; u[:, 1] = 0.5
        fe.add(tmp.p[0], tmp.n[0], u, tmp.c[0], b, None, np.concatenate(tmp.i))

# scapulars: over the root of the wing, part of the back
for n_, ln, wid, (ra, rh, ta, th), off in SCAP:
    for i in range(n_):
        k = i / (n_ - 1)
        for sz in (1, -1):
            p, d, n = folded(ra + 0.4 * k, rh - 3.0 * k, ta - 0.5 * k, th - 2.6 * k, off, off * 0.98)
            m = np.array([1, 1, sz])
            F = frame(d * m, n * m)
            g = feather_geo(ln, wid, 'scap', 0.5, 6, tint=1 + (rng.random() - 0.5) * 0.08, curl=0.05, camber=0.13, side=sz)
            fe.add(g[0] @ F.T + p * m, g[1] @ F.T, g[2], g[3], B_BODY, None, g[4])
# tail: twelve quills, the middle pair on top; bird.js fans them
tb = mid(1.0, 0.62)
for i in range(TAILN):
    x = (i - (TAILN - 1) / 2) / ((TAILN - 1) / 2)
    ax = abs(x)
    p = tb + np.array([-0.5, 0.30 - 0.34 * ax, x * 0.55])
    a = np.deg2rad(7.0) * x
    d = np.array([-np.cos(a) * np.cos(np.deg2rad(13)), -np.sin(np.deg2rad(13)), np.sin(a)])
    b = bone(f'tail{i}', p, q=quat(frame(d, np.array([0, 1, 0.10 * x]))), feather=True, extras=dict(r='tail', k=round(float(x), 4)))
    g = feather_geo(TAILL * (1 - 0.03 * ax), TAILW, 'tail', 0.5 - 0.14 * ax, 10, tint=1 + (rng.random() - 0.5) * 0.06, curl=0.015, camber=0.05, tip=0.10, side=1 if x > 0 else -1, point=2.4)
    fe.add(*g[:4], b, None, g[4])
# tail coverts, above and below: they carry the body's line into the tail
for y, sgn, kind, n_, ln, rx in ((0.62, 1, 'soft', 6, 5.6, 1.6), (0.95, 1, 'soft', 5, 4.6, 4.0), (-0.75, -1, 'under' if ROBIN else 'scap', 6, 5.6, 1.6), (-1.0, -1, 'under' if ROBIN else 'scap', 5, 4.8, 3.6)):
    for i in range(n_):
        x = (i - (n_ - 1) / 2) / ((n_ - 1) / 2)
        a = np.deg2rad(8) * x
        pit = np.deg2rad(20 if sgn > 0 else 6)
        d = np.array([-np.cos(a) * np.cos(pit), -np.sin(pit), np.sin(a)])
        p = tb + np.array([rx, y - 0.4 * x * x * sgn + (0.35 * rx if sgn > 0 else -0.12 * rx), x * ((0.55 if sgn > 0 else 0.45) + 0.12 * rx)])
        F = frame(d, np.array([0, sgn, 0.55 * x]))
        g = feather_geo(ln, 2.5, kind, 0.5, 6, tint=1 + (rng.random() - 0.5) * 0.06, curl=0.03, camber=0.12)
        fe.add(g[0] @ F.T + p, g[1] @ F.T, g[2], g[3], B_TAIL, None, g[4])

# one loose covert, to drift down after him
loose = Bag()
g = feather_geo(4.2, 1.7, 'cov', 0.45, 9, curl=0.12, camber=0.14)
loose.add(*g[:4], 0, None, g[4])

SC = 1.0
extras_root = dict(foot=[round(float(x) * CM, 5) for x in FOOT], ankle=[round(float(x) * CM, 5) for x in ANK], hip=[round(float(x) * CM, 5) for x in HIP], beak=[round(float(x) * CM, 5) for x in tipU],
                   shoulder=[round(float(x) * CM, 5) for x in lay(-0.6, 2.0, -0.4)[0]])
bones[ROOT]['extras'] = extras_root
meshes = [bodyB.mesh('body'), fe.mesh('feathers'), hard.mesh('hard'), loose.mesh('loose', False)]
write_glb(f'{OUT}/{NAME}-raw.glb', bones, meshes)
print(NAME, 'bones', len(bones), {m['name']: (len(m['pos']), len(m['idx']) // 3) for m in meshes})

# ================================================================ textures
S = 1024


def save(a, name):
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(f'{OUT}/{NAME}-{name}.png')


def normals(h, sx, sy):
    """Height (cm) -> tangent-space normal map; sx, sy: cm per texel across and down."""
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * sx)
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * sy)
    n = unit(np.stack([-gx, -gy, np.ones_like(h)], -1))
    return n * 0.5 + 0.5


def smooth_noise(shape, cell, rg):
    g = rg.random((shape[0] // cell + 3, shape[1] // cell + 3))
    im = Image.fromarray((g * 255).astype(np.uint8)).resize(((shape[1] // cell + 3) * cell, (shape[0] // cell + 3) * cell), Image.BICUBIC)
    return np.asarray(im, float)[cell:cell + shape[0], cell:cell + shape[1]] / 255


# ---- the body: contour feathers laid like slates from the tail to the head
v = (np.arange(S) + 0.5) / S
s_v = np.interp(v, V, SPS)
circ = np.interp(v, V, np.pi * np.sqrt((np.linalg.norm(hh, axis=1) ** 2 + R[:, 4] ** 2) / 2))   # cm, half way round
size = np.interp(s_v, [0, 2, 5, 7, 9, 11, 12.5, 14, 18], [1.7, 1.9, 1.7, 1.35, 0.95, 0.7, 0.5, 0.38, 0.28])
vv, uu = np.meshgrid(v, (np.arange(S) + 0.5) / S, indexing='ij')
ss = np.interp(vv, V, SPS)


def mixc(a, b, k):
    return a + (b - a) * np.asarray(k)[..., None]


wob = smooth_noise((S, S), 64, rng) - 0.5
if not ROBIN:
    base_c = mixc(P['back'], P['belly'], sstep(0.35, 0.62, uu + wob * 0.1))
    base_c = mixc(base_c, P['rump'], sstep(3.4, 2.4, ss + wob) * sstep(0.45, 0.3, uu) * sstep(0.5, 1.2, ss))
    base_c = mixc(base_c, P['breast'], sstep(5.6, 7.6, ss + wob + 1.4 * (uu - 0.5)))
    base_c = mixc(base_c, P['neck'], sstep(7.6, 9.0, ss + wob * 1.2))
    base_c = mixc(base_c, P['head'], sstep(11.4, 12.8, ss + wob * 0.6))
    base_c = mixc(base_c, P['head'] * 1.14, sstep(14.0, 16.5, ss) * 0.7)
else:
    base_c = mixc(P['back'], P['belly'], sstep(0.50, 0.62, uu + wob * 0.08))
    face = sstep(0.36, 0.44, uu + wob * 0.05 + 0.30 * sstep(13.6, 16.5, ss) - 0.10 * sstep(9.5, 7, ss)) * sstep(6.0, 7.4, ss + 1.2 * (uu - 0.5) + wob)
    grey = np.exp(-((uu + wob * 0.05 + 0.30 * sstep(13.6, 16.5, ss) - 0.10 * sstep(9.5, 7, ss) - 0.37) / 0.045) ** 2) * sstep(6.5, 8.5, ss)
    base_c = mixc(base_c, hexs(0x9a9c9c), grey * 0.75)
    base_c = mixc(base_c, P['breast'], face)
img = base_c * 0.93
hgt = np.zeros((S, S))
stamps = []
vp = 0.002
rowi = 0
while vp < 0.998:
    sz_ = np.interp(vp, v, size); ci = np.interp(vp, v, circ)
    n_ = max(4, int(round(ci / (sz_ * 0.62))))
    for i in range(-1, n_ + 2):
        stamps.append((vp + (rng.random() - 0.5) * 0.3 * sz_ / VLEN, (i + 0.5 * (rowi % 2) + (rng.random() - 0.5) * 0.35) / n_, sz_ * (0.9 + rng.random() * 0.25), rng.random()))
    vp += 0.36 * sz_ / VLEN
    rowi += 1
stamps.sort(key=lambda a: a[0])
for v0, u0, sz_, rd in stamps:
    ci = np.interp(v0, v, circ)
    ln_, w_ = sz_ * 1.25 / VLEN, sz_ * 0.52 / ci
    y0, y1 = int((v0 - ln_) * S), int(v0 * S) + 1
    x0, x1 = int((u0 - w_) * S), int((u0 + w_) * S) + 1
    y0, x0, y1, x1 = max(0, y0), max(0, x0), min(S, y1), min(S, x1)
    if y1 <= y0 or x1 <= x0:
        continue
    X = ((np.arange(x0, x1) + 0.5) / S - u0)[None] / w_
    Y = (v0 - (np.arange(y0, y1) + 0.5) / S)[:, None] / ln_         # 0 root .. 1 tip
    e = X ** 2 + (np.clip(Y - 0.42, 0, 1) / 0.58) ** 2
    m = sstep(1.0, 0.80, e)
    barb = np.sin((Y * 1.6 - np.abs(X) * 0.7) * sz_ * 26 + rd * 9)
    shade = 1 + (rd - 0.5) * 0.10 - 0.16 * sstep(0.55, 0.0, Y) + 0.07 * sstep(0.55, 0.95, e) + 0.022 * barb
    col = base_c[y0:y1, x0:x1] * shade[..., None]
    img[y0:y1, x0:x1] += (col - img[y0:y1, x0:x1]) * m[..., None]
    H_ = 0.030 * sz_ * (0.4 + 0.9 * Y) - 0.022 * sz_ * X ** 2 + 0.0015 * barb
    hgt[y0:y1, x0:x1] += (H_ - hgt[y0:y1, x0:x1]) * m
# fine down everywhere: strokes along the lie of the feathers
fine = np.asarray(Image.fromarray((rng.random((S // 6, S)) * 255).astype(np.uint8)).resize((S, S), Image.BICUBIC), float) / 255 - 0.5
img *= (1 + 0.07 * fine)[..., None]
hgt += 0.0016 * fine
save(img, 'body')
nm = normals(hgt, 1, VLEN / S)
gx = (np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)) / (2 * circ[:, None] / S)
gy = (np.roll(hgt, -1, 0) - np.roll(hgt, 1, 0)) / (2 * VLEN / S)
nm = unit(np.stack([-np.clip(gx, -1.2, 1.2), -np.clip(gy, -1.2, 1.2), np.ones_like(hgt)], -1)) * 0.5 + 0.5
save(nm, 'body-n')

# ---- the feathers: eight kinds side by side, root at the top
W8 = S // 8
fr = (np.arange(S) + 0.5) / S
fc = ((np.arange(W8) + 0.5) / W8 - 0.03) / 0.94       # 0 outer edge .. 1 inner
RR, CC = np.meshgrid(fr, fc, indexing='ij')
atlas, fh = np.zeros((S, S, 3)), np.zeros((S, S))
SPEC = dict(prim=(0.27, 15, 2.3), sec=(0.42, 9, 2.6), bar=(0.5, 5, 2.1), cov=(0.5, 3, 1.9), tail=(0.42, 11.6, 2.7), scap=(0.5, 4.4, 2.8), under=(0.5, 5, 2.2), soft=(0.5, 5, 2.5))
for kind, j in KIND.items():
    shp, ln, wid = SPEC[kind]
    side = np.where(CC < shp, (shp - CC) / shp, (CC - shp) / (1 - shp))      # 0 at the shaft, 1 at the edge
    dist = np.where(CC < shp, shp - CC, CC - shp) * wid                      # cm from the shaft
    along = RR * ln - dist * 1.25                                            # barbs slant to the tip
    # each barb its own faint tone, and here and there a split
    bn = np.interp(along, np.arange(-5, 20, 0.045), rng.random(len(np.arange(-5, 20, 0.045))))
    lowf = np.interp(along, np.arange(-5, 20, 0.35), rng.random(len(np.arange(-5, 20, 0.35))))
    split = sstep(0.93, 1.0, np.interp(along, np.arange(-5, 20, 0.12), rng.random(len(np.arange(-5, 20, 0.12))))) * sstep(0.45, 1, side)
    c = np.broadcast_to(P[dict(prim='prim', sec='sec', bar='cov', cov='cov', tail='tail', scap='scap', under='under', soft='rump')[kind]], RR.shape + (3,)).copy()
    edge = RR + 0.05 * (lowf - 0.5) - 0.035 * side
    if kind == 'prim':
        c = mixc(c, P['prim'] * 1.55, sstep(shp, 1, CC) * sstep(0.62, 0.2, RR) * 0.8)
        c = mixc(c, P['prim'] * 0.78, sstep(0.55, 0.95, RR) * 0.7)
    if kind == 'sec':
        lo, hi = (0.70, 0.90)
        c = mixc(c, P['bar'], sstep(lo - 0.015, lo + 0.015, edge) * sstep(hi + 0.012, hi - 0.012, edge))
    if kind == 'bar':
        c = mixc(c, P['bar'], sstep(0.60, 0.64, edge) * sstep(0.955, 0.925, edge))
    if kind == 'tail':
        c = mixc(c, P['tailpale'], sstep(0.62, 0.68, edge) * sstep(0.80, 0.76, edge) * 0.8)
        c = mixc(c, P['tailband'], sstep(0.77, 0.80, edge) * sstep(1.0, 0.965, edge))
    if kind == 'soft' and not ROBIN:
        c = mixc(c, P['tail'], sstep(0.3, 0.8, edge) * 0.55)
    shade = (0.95 + 0.10 * bn + 0.06 * (lowf - 0.5)) * (1 - 0.22 * split) * (1 - 0.22 * sstep(0.28, 0.0, RR))
    fringe = sstep(0.86, 0.99, side) + sstep(0.965, 0.995, RR)
    c = c * shade[..., None]
    c = mixc(c, np.minimum(1, c * 1.25 + 0.03), np.clip(fringe, 0, 1) * (0.55 if kind != 'under' else 0.2))
    sw = (0.055 * (1 - 0.75 * RR) + 0.012) * (1 if ln > 6 else 0.6)
    shaft = np.exp(-(dist / sw) ** 2)
    c = mixc(c, c * 0.55 if kind in ('sec', 'bar', 'cov', 'under', 'soft', 'scap') else c * 0.6 + 0.12, shaft * (1 - 0.5 * RR) * (0.75 if ln > 6 else 0.4))
    x0 = j * W8
    atlas[:, x0:x0 + W8] = c
    h = 0.030 * shaft + 0.0035 * np.sin(along / 0.045 * 2 * np.pi * 0.5) + 0.004 * bn - 0.012 * split
    gx = np.gradient(h, axis=1) / (wid / W8); gy = np.gradient(h, axis=0) / (ln / S)
    nn = unit(np.stack([-np.clip(gx, -0.8, 0.8), -np.clip(gy, -0.8, 0.8), np.ones_like(h)], -1)) * 0.5 + 0.5
    if j == 0:
        fn = np.zeros((S, S, 3))
    fn[:, x0:x0 + W8] = nn
save(atlas, 'feather')
save(np.asarray(Image.fromarray((fn * 255).astype(np.uint8)), float) / 255, 'feather-n')
