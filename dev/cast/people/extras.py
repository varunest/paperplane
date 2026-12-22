"""What the wardrobe lacks, built on the body it will sit on: a turned hem, a shirt collar, a beanie, a moustache."""
from collections import defaultdict
import numpy as np
from scipy.spatial import cKDTree
from mesh import Part, merge


def loops(p):
    """The open edges of a mesh as ordered rings of vertex ids, with a uv id for each."""
    n = defaultdict(int); uvof = {}; nxt = {}
    for v, u in p.faces:
        for i in range(len(v)):
            a, b = int(v[i]), int(v[(i + 1) % len(v)]); n[min(a, b), max(a, b)] += 1
    for v, u in p.faces:
        for i in range(len(v)):
            a, b = int(v[i]), int(v[(i + 1) % len(v)])
            if n[min(a, b), max(a, b)] == 1: nxt[a] = b; uvof[a, b] = (int(u[i]), int(u[(i + 1) % len(v)]))
    out = []
    while nxt:
        a = next(iter(nxt)); ring = [a]
        while nxt.get(ring[-1]) not in (None, a): ring.append(nxt.pop(ring[-1]))
        nxt.pop(ring[-1], None); out.append(ring)
    return out, uvof


def turn_in(p, depth=.022, thick=.005, only=lambda P: True):
    """Every open edge gets a thickness: the cloth turns under and runs back up inside."""
    N = p.normals(); rings, uvof = loops(p); rings = [r for r in rings if only(p.P[r].mean(0))]
    nb = defaultdict(set)
    for v, _ in p.faces:
        for x in v: nb[int(x)].update(int(y) for y in v)
    P, W, F = [p.P], [p.W], list(p.faces); n = len(p.P)
    for r in rings:
        s = set(r); back = np.array([p.P[[y for y in nb[a] if y not in s] or [a]].mean(0) - p.P[a] for a in r])
        back /= np.maximum(np.linalg.norm(back, axis=1, keepdims=True), 1e-6)
        k = len(r); A = p.P[r] - N[r] * thick * .5 - back * thick * .5; B = p.P[r] - N[r] * thick; C = B + back * depth - N[r] * .002
        for q in (A, B, C): P.append(q); W.append(p.W[r])
        ids = [np.array(r), n + np.arange(k), n + k + np.arange(k), n + 2 * k + np.arange(k)]; n += 3 * k
        for i in range(k):
            j = (i + 1) % k; u = uvof.get((r[i], r[j]))
            if u is None: continue
            for a, b in zip(ids, ids[1:]): F.append((np.array([a[j], a[i], b[i], b[j]]), np.array([u[1], u[0], u[0], u[1]])))
    P = np.vstack(P); W = np.vstack(W)
    return Part(P, F, p.uv, W, {}, None)


def tree(parts):
    import bpy  # brings mathutils along
    from mathutils.bvhtree import BVHTree
    V, F = [], []; n = 0
    for p in parts:
        V += p.P.tolist(); F += [[int(x) + n for x in f] for f, _ in p.faces]; n += len(p.P)
    return BVHTree.FromPolygons(V, F)


def ray(t, o, d, reach):
    from mathutils import Vector
    h = t.ray_cast(Vector(o), Vector(d), reach)
    return None if h[0] is None else h[3]


def smooth_ring(r, s):
    """Gaussian round a closed ring."""
    n = len(r); f = np.fft.fft(r, axis=0); k = np.fft.fftfreq(n) * n
    g = np.exp(-(k * s) ** 2 / 2)
    return np.real(np.fft.ifft(f * (g if r.ndim == 1 else g[:, None]), axis=0))


def grid(P, U, close=False):
    """A sheet from rows of points (rows, cols, 3) and uvs."""
    a, b = P.shape[:2]; F = []
    for i in range(a - 1):
        for j in range(b - (0 if close else 1)):
            q = np.array([i * b + j, i * b + (j + 1) % b, (i + 1) * b + (j + 1) % b, (i + 1) * b + j])
            u = np.array([i * (b + 1) + j, i * (b + 1) + j + 1, (i + 1) * (b + 1) + j + 1, (i + 1) * (b + 1) + j]) if close else q
            F.append((q, u))
    return Part(P.reshape(-1, 3), F, U.reshape(-1, 2), None)


def ride(p, body, k=4, only=None):
    """Weights and morphs from the nearest skin."""
    d, i = cKDTree(body.P).query(p.P, k); w = 1 / (d + 1e-3); w /= w.sum(1, keepdims=True)
    p.W = (body.W[i] * w[..., None]).sum(1); p.M = {m: (v[i] * w[..., None]).sum(1) for m, v in body.M.items()}
    return p


def collar(sw, body, axis_z):
    """A shirt's collar over a crew neck: stand, fold and fall; the points lie on the knit."""
    r, _ = loops(sw); r = max(r, key=lambda q: sw.P[q, 1].mean()); L = sw.P[r]
    c = np.array([0, axis_z]); th = np.arctan2(L[:, 0], -(L[:, 2] - c[1]))        # 0 behind, +-pi in front
    o = np.argsort(th); th, L = th[o], L[o]; rad = np.hypot(L[:, 0], L[:, 2] - c[1])
    n = 49; T = np.linspace(-1, 1, n) * (np.pi - .13)
    per = lambda v: np.interp(T, np.r_[th - 2 * np.pi, th, th + 2 * np.pi], np.tile(v, 3))
    Rl, Yl = per(rad), per(L[:, 1]); f = (np.abs(T) / np.pi) ** 2                 # 1 at the front
    skin, all_ = tree([body]), tree([body, sw]); rows = []
    def row(y, near, push, floor=0.):
        out = []
        for t, yy, fl in zip(T, y, np.broadcast_to(floor, T.shape)):
            d = np.array([np.sin(t), 0, -np.cos(t)]); O = np.array([0, yy, c[1]]) + d * .3
            h = ray(near, O, -d, .3); out.append(max(.3 - h if h is not None else 0, fl) + push)
        g = np.exp(-(np.arange(-8, 9) / 3.2) ** 2 / 2); R = np.convolve(np.pad(np.array(out), 8, 'edge'), g / g.sum(), 'valid')
        return np.stack([np.sin(T) * R, y, c[1] - np.cos(T) * R], 1)
    top = Yl + .021 - .012 * f
    pt = np.clip((np.abs(T) - 2.1) / .9, 0, 1) ** 2                                # the points hang lower
    rows = [row(Yl - .012, skin, .004), row((Yl + top) / 2, skin, .005), row(top - .001, skin, .0055), row(top + .0015, skin, .0085), row(top - .003, skin, .012),
            row(Yl + .007, all_, .006, Rl - .004), row(Yl - .004 - .02 * pt, all_, .006), row(Yl - .006 - .026 * pt, all_, .003)]
    P = np.array(rows)
    v = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=2).mean(1))]
    U = np.stack(np.broadcast_arrays(.955 + T[None] * .006, .5 + v[:, None] / .12 * .08), 2)
    g = grid(P, U); g = Part(g.P, [(a[::-1], b[::-1]) for a, b in g.faces], g.uv, None)
    if (g.normals()[4 * n + n // 2] @ [0, 0, -1]) < 0: g = Part(g.P, [(a[::-1], b[::-1]) for a, b in g.faces], g.uv, None)
    back = Part(g.P - g.normals() * .0012, [(a[::-1], b[::-1]) for a, b in g.faces], g.uv, None)
    ride(g, body); ride(back, body); g.M = {}; back.M = {}
    return merge([g, back])


def beanie(body, hair, eye, crown):
    """A knitted hat with a turned-up cuff, pulled down to the top of the ears. eye, crown: heights and z of the head."""
    n = 72; T = np.linspace(0, 2 * np.pi, n, endpoint=False); s = tree([body]); zc = eye[2] - .085
    d = np.stack([np.sin(T), np.zeros(n), np.cos(T)], 1); f = (1 + np.cos(T)) / 2     # 1 in front
    brim = eye[1] + .012 + .036 * f + .003 * np.cos(2 * T)
    top = crown + .02
    def ring(y, push, k=3.):
        R = []
        for t, dd, yy in zip(T, d, np.broadcast_to(y, T.shape)):
            h = ray(s, np.array([0, yy, zc]) + dd * .3, -dd, .3); R.append(np.nan if h is None else .3 - h)
        R = np.array(R); ok = ~np.isnan(R)
        if not ok.all(): R = np.interp(np.arange(n), np.where(ok)[0], R[ok]) if ok.any() else np.zeros(n)
        # the ears are no part of a head's outline
        ear = np.abs(np.abs(np.sin(T)) - 1) < .06; R[ear] = np.minimum(R[ear], np.median(R[np.abs(np.abs(np.sin(T)) - .9) < .06]) + .002)
        R = smooth_ring(R, 1 / k) + push
        return R
    rows = []
    def add(R, y): rows.append(np.stack([np.sin(T) * R, np.broadcast_to(y, T.shape), zc + np.cos(T) * R], 1))
    b0 = ring(brim + .004, 0); cuff = .05
    add(b0 + .001, brim + .016); add(b0 + .002, brim + .003); add(b0 + .0055, brim - .001); add(b0 + .0095, brim + .002)
    for q in (.3, .6, .88): add(b0 * .55 + ring(brim + cuff * q, 0) * .45 + .011 + .0015 * np.sin(q * np.pi), brim + cuff * q)
    b1 = b0 * .55 + ring(brim + cuff, 0) * .45; add(b1 + .0095, brim + cuff + .0008); add(b1 + .005, brim + cuff - .003)
    b1 = b1 + .006
    for q in np.linspace(0, 1, 11)[1:]:                                             # the crown: a dome, a little full at the back
        a = q * np.pi / 2; y0 = brim + cuff - .004; y = y0 + (top + .006 * (1 - f) - y0) * np.sin(a)
        R = b1 * (np.cos(a) ** .7) * (1 + .03 * np.sin(2 * a)); add(np.maximum(R, .0008), y)
        rows[-1][:, 2] -= .012 * np.sin(a) ** 2
    P = np.array(rows)
    wob = np.random.default_rng(5).standard_normal(P.shape[:2]); wob = np.array([smooth_ring(w, .35) for w in wob])
    P[10:-1, :, 0] *= 1 + .02 * wob[10:-1]; P[10:-1, :, 2] += .0022 * wob[10:-1]
    v = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=2).mean(1))]
    U = np.stack(np.broadcast_arrays(np.linspace(0, 6, n + 1)[None], v[:, None] / .095), 2)
    g = grid(P, U, True)
    if (g.normals()[6 * n] @ [0, 0, 1]) < 0: g = Part(g.P, [(a[::-1], b[::-1]) for a, b in g.faces], g.uv, None)
    return g, brim, T, zc


def under(hat, p):
    """How far below the hat's edge each vertex lies (> 0: in the open)."""
    _, brim, T, zc = hat
    th = np.arctan2(p.P[:, 0], p.P[:, 2] - zc) % (2 * np.pi)
    return np.interp(th, np.r_[T, 2 * np.pi], np.r_[brim, brim[0]]) - p.P[:, 1]


def moustache(body, nose, lip, half=.031):
    """Layers of brow hair laid out from under the nose, combed down and out. nose, lip: points on the midline."""
    s = tree([body]); out = []; nu, nv = 9, 4
    for sd in (1, -1):
        for k, (lift, drop, w) in enumerate(((.0008, 0, 1), (.0022, .0008, .97), (.0036, .0014, .9), (.0046, .0022, .8))):
            P = np.zeros((nv, nu, 3)); U = np.zeros((nv, nu, 2))
            for i in range(nv):
                for j in range(nu):
                    u, v = j / (nu - 1), i / (nv - 1)
                    x = sd * (-.0022 + u * (half + .002) * w); mid = nose[1] - .004 - .008 * u ** 2 - drop
                    h = (.0125 - .006 * u ** 2) * (1 if k < 2 else .85); y = mid + (.5 - v) * h - .002
                    q = ray(s, (x, y, .4), (0, 0, -1), .4); z = .4 - q if q else lip[2]
                    a = np.sin(np.pi * min(1, .25 + v * .75)) * (1 - .75 * u)
                    P[i, j] = (x, y, z + lift * (.35 + a)); U[i, j] = (.015 + .47 * (.1 + .85 * u), 1 - (.325 + v * .12 + .0 * k))
            g = grid(P, U); out.append(ride(g, body, 3))
    return merge(out)


def beard(body, mouth, nose, zc=.04):
    """0..1 per vertex: where a beard grows, and 0..1 where the moustache does."""
    x, y, z = np.abs(body.P[:, 0]), body.P[:, 1] - mouth[1], body.P[:, 2]
    a = np.degrees(np.arctan2(x, z - zc)); lip = nose[1] - mouth[1]
    hi = np.interp(a, [0, 13, 20, 32, 48, 65, 80, 92, 100], [lip - .003, lip - .004, .004, -.006, -.004, .008, .034, .075, .075])
    lo = np.interp(a, [0, 40, 75, 95], [-.07, -.068, -.05, -.01])
    w = np.clip((hi - y) / .011 + .4, 0, 1) * np.clip((y - lo) / .02, 0, 1) * np.clip((104 - a) / 9, 0, 1)
    mouth_ = np.clip(np.hypot(x / .027, y / .0105) - 1, 0, .35) / .35
    m = np.clip(1 - np.abs(y - lip * .55) / .008, 0, 1) * (x < .03)
    return w * mouth_, m * mouth_
