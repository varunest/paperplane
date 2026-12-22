"""Mesh helpers: subdivision as sparse matrices (so weights and morphs follow), and a small .glb writer."""
import json
import numpy as np
import scipy.sparse as sp


class Part:
    """verts P (n,3 metres), polys [(vertex ids, uv ids)], uv, W (n, bones), M {morph: (n,3)}, C optional vertex colours."""

    def __init__(self, P, faces, uv, W, M=None, C=None):
        self.P, self.faces, self.uv, self.W, self.M, self.C = np.asarray(P, float), faces, np.asarray(uv, float), W, M or {}, C

    def normals(self):
        T = np.array([(f[0], f[i], f[i + 1]) for f, _ in self.faces for i in range(1, len(f) - 1)])
        a, b, c = (self.P[T[:, i]] for i in range(3))
        fn = np.cross(b - a, c - a)
        N = np.zeros_like(self.P)
        for i in range(3):
            np.add.at(N, T[:, i], fn)
        return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)

    def keep(self, fn):
        """Only the faces for which fn(vertex ids) is true; unused vertices go."""
        F = [f for f in self.faces if fn(f[0])]
        used = np.unique(np.concatenate([f for f, _ in F]))
        mp = np.full(len(self.P), -1); mp[used] = np.arange(len(used))
        return Part(self.P[used], [(mp[f], u) for f, u in F], self.uv, self.W[used], {k: v[used] for k, v in self.M.items()}, None if self.C is None else self.C[used])

    def subdivide(self, smooth=True):
        """One Catmull-Clark step (uvs split linearly)."""
        n = len(self.P); F = self.faces; nf = len(F)
        edges, ef = {}, {}
        for fi, (f, _) in enumerate(F):
            for i in range(len(f)):
                k = (min(f[i], f[(i + 1) % len(f)]), max(f[i], f[(i + 1) % len(f)]))
                edges.setdefault(k, len(edges)); ef.setdefault(k, []).append(fi)
        ne = len(edges)
        S = sp.lil_matrix((n + nf + ne, n))
        val = np.zeros(n)
        for fi, (f, _) in enumerate(F):
            for v in f:
                S[n + fi, v] += 1 / len(f)
        S = S.tocsr()
        FP = S[n:n + nf]
        E = sp.lil_matrix((ne, n)); border = {}
        rows = []
        for (a, b), e in edges.items():
            fs = ef[(a, b)]
            if len(fs) == 2 and smooth:
                rows.append((e, a, .25)); rows.append((e, b, .25))
            else:
                rows.append((e, a, .5)); rows.append((e, b, .5))
                if len(fs) != 2:
                    border.setdefault(a, []).append(b); border.setdefault(b, []).append(a)
        r, c, v = zip(*rows)
        E = sp.csr_matrix((v, (r, c)), (ne, n))
        if smooth:
            r, c, v = [], [], []
            for k, e in edges.items():
                if len(ef[k]) == 2:
                    for fi in ef[k]:
                        r.append(e); c.append(fi); v.append(.25)
            E = E + sp.csr_matrix((v, (r, c)), (ne, nf)) @ FP
            # vertex rule: (Q + 2R + (k-3)P)/k ; borders 1/8 3/4 1/8
            r, c, v = [], [], []
            for fi, (f, _) in enumerate(F):
                for x in f:
                    r.append(x); c.append(fi); v.append(1.)
            VF = sp.csr_matrix((v, (r, c)), (n, nf)); k = np.maximum(np.asarray(VF.sum(1)).ravel(), 1)
            r, c = [], []
            for a, b in edges:
                r += [a, b]; c += [b, a]
            VV = sp.csr_matrix((np.ones(len(r)), (r, c)), (n, n)); kv = np.maximum(np.asarray(VV.sum(1)).ravel(), 1)
            Q = sp.diags(1 / k) @ VF @ FP
            R = .5 * sp.eye(n) + .5 * sp.diags(1 / kv) @ VV
            inner = np.ones(n); inner[list(border)] = 0
            V = sp.diags(inner / kv) @ (Q + 2 * R + sp.diags(kv - 3) @ sp.eye(n))
            r, c, v = [], [], []
            for a, bs in border.items():
                if len(bs) == 2:
                    r += [a, a, a]; c += [a, bs[0], bs[1]]; v += [.75, .125, .125]
                else:
                    r.append(a); c.append(a); v.append(1.)
            V = V + sp.csr_matrix((v, (r, c)), (n, n))
        else:
            V = sp.eye(n)
        S = sp.vstack([V, FP, E]).tocsr()
        # uvs
        U = list(self.uv); ue = {}; out = []
        for fi, (f, u) in enumerate(F):
            m = len(f); cu = len(U); U.append(self.uv[u].mean(0)); mids = []
            for i in range(m):
                a, b = u[i], u[(i + 1) % m]; k = (min(a, b), max(a, b))
                if k not in ue:
                    ue[k] = len(U); U.append((self.uv[a] + self.uv[b]) / 2)
                mids.append(ue[k])
            ee = [n + nf + edges[(min(f[i], f[(i + 1) % m]), max(f[i], f[(i + 1) % m]))] for i in range(m)]
            for i in range(m):
                out.append((np.array([f[i], ee[i], n + fi, ee[i - 1]]), np.array([u[i], mids[i], cu, mids[i - 1]])))
        return Part(S @ self.P, out, np.array(U), S @ self.W, {k: S @ d for k, d in self.M.items()}, None if self.C is None else S @ self.C)


def merge(parts):
    P, F, U, W, C = [], [], [], [], []; nv = nu = 0
    keys = {k for p in parts for k in p.M}; M = {k: [] for k in keys}
    for p in parts:
        P.append(p.P); U.append(p.uv); W.append(p.W); C.append(p.C if p.C is not None else np.ones((len(p.P), 3)))
        F += [(f + nv, u + nu) for f, u in p.faces]
        for k in keys: M[k].append(p.M.get(k, np.zeros_like(p.P)))
        nv += len(p.P); nu += len(p.uv)
    return Part(np.vstack(P), F, np.vstack(U), np.vstack(W), {k: np.vstack(v) for k, v in M.items()}, np.vstack(C))


def write_glb(path, bones, joints, parts):
    """bones [(name, parent index)], joints (n,3) world; every bone's rest rotation is the identity, so a pose is
    simply each bone's turn from the rest pose. parts {name: Part}."""
    buf = bytearray(); views = []; acc = []

    def add(a, typ, comp, target=None, mm=False):
        while len(buf) % 4: buf.append(0)
        v = dict(buffer=0, byteOffset=len(buf), byteLength=a.nbytes)
        if target: v['target'] = target
        views.append(v); buf.extend(a.tobytes())
        d = dict(bufferView=len(views) - 1, componentType=comp, count=len(a), type=typ)
        if mm: d['min'], d['max'] = a.min(0).tolist(), a.max(0).tolist()
        acc.append(d); return len(acc) - 1

    nodes = [dict(name=n, translation=(joints[i] - (joints[p] if p >= 0 else 0)).tolist()) for i, (n, p) in enumerate(bones)]
    for i, (n, p) in enumerate(bones):
        if p >= 0: nodes[p].setdefault('children', []).append(i)
    ibm = np.tile(np.eye(4, dtype='<f4'), (len(bones), 1, 1)); ibm[:, 3, :3] = -joints
    skin = dict(inverseBindMatrices=add(ibm.reshape(-1, 16).astype('<f4'), 'MAT4', 5126), joints=list(range(len(bones))), skeleton=0)
    meshes = []; tris = {}
    for name, p in parts.items():
        N = p.normals(); key = {}; idx = []; vs = []
        for f, u in p.faces:
            loc = []
            for a, b in zip(f, u):
                k = (int(a), int(b))
                if k not in key: key[k] = len(vs); vs.append(k)
                loc.append(key[k])
            for i in range(1, len(loc) - 1): idx += [loc[0], loc[i], loc[i + 1]]
        vi, ui = np.array(vs).T
        W = p.W[vi]; top = np.argsort(-W, 1)[:, :4]; w = np.take_along_axis(W, top, 1); w = w / w.sum(1, keepdims=True)
        top = np.where(w > 0, top, 0)
        uv = p.uv[ui].copy(); uv[:, 1] = 1 - uv[:, 1]
        at = dict(POSITION=add(p.P[vi].astype('<f4'), 'VEC3', 5126, 34962, True), NORMAL=add(N[vi].astype('<f4'), 'VEC3', 5126, 34962),
                  TEXCOORD_0=add(uv.astype('<f4'), 'VEC2', 5126, 34962),
                  JOINTS_0=add(top.astype('u1'), 'VEC4', 5121, 34962), WEIGHTS_0=add(w.astype('<f4'), 'VEC4', 5126, 34962))
        if p.C is not None: at['COLOR_0'] = add(p.C[vi].astype('<f4'), 'VEC3', 5126, 34962)
        pr = dict(attributes=at, indices=add(np.array(idx, '<u4'), 'SCALAR', 5125, 34963), material=0)
        m = dict(name=name, primitives=[pr])
        if p.M:
            ks = sorted(p.M); ts = []
            for k in ks:
                q = Part(p.P + p.M[k], p.faces, p.uv, p.W)
                ts.append(dict(POSITION=add(p.M[k][vi].astype('<f4'), 'VEC3', 5126, 34962, True), NORMAL=add((q.normals() - N)[vi].astype('<f4'), 'VEC3', 5126, 34962)))
            pr['targets'] = ts; m['weights'] = [0.] * len(ks); m['extras'] = dict(targetNames=ks)
        meshes.append(m); nodes.append(dict(name=name, mesh=len(meshes) - 1, skin=0)); tris[name] = len(idx) // 3
    g = dict(asset=dict(version='2.0', generator='paperplane dev/cast'), scene=0, scenes=[dict(nodes=[0] + list(range(len(bones), len(nodes))))], nodes=nodes,
             meshes=meshes, skins=[skin], accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(buf))], materials=[dict(name='m', doubleSided=True)])
    j = json.dumps(g).encode(); j += b' ' * (-len(j) % 4)
    while len(buf) % 4: buf.append(0)
    with open(path, 'wb') as f:
        f.write(b'glTF' + (2).to_bytes(4, 'little') + (28 + len(j) + len(buf)).to_bytes(4, 'little'))
        f.write(len(j).to_bytes(4, 'little') + b'JSON' + j + len(buf).to_bytes(4, 'little') + b'BIN\0' + bytes(buf))
    return tris
