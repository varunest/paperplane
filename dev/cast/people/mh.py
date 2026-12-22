"""Reads the CC0 MakeHuman data of the npm package ara3d-data (assets/*.pack).

A pack is gzip: 'MHP1', u32 header length, JSON {meta, arrays:[{name,type,offset,length}]}, then the arrays.
Get it with:  npm pack ara3d-data@1.4.0  and unpack into MH_DATA (see build.py). None of the package's code is used.
"""
import gzip, json, os
import numpy as np

DATA = os.environ.get('MH_DATA', '/tmp/pk/ara3d-data/x/package/assets')
TYPES = dict(Uint32Array='<u4', Int32Array='<i4', Float32Array='<f4', Uint16Array='<u2', Int16Array='<i2', Uint8Array='u1', Int8Array='i1')


def pack(name):
    b = gzip.decompress(open(os.path.join(DATA, name), 'rb').read())
    n = int.from_bytes(b[4:8], 'little')
    h = json.loads(b[8:8 + n])
    o = 8 + n
    return h['meta'], {a['name']: np.frombuffer(b, TYPES[a['type']], a['length'], o + a['offset']).copy() for a in h['arrays']}


class Targets:
    """Shape targets: sparse vertex offsets in decimetres. Vertex indices and offsets are
    delta-coded along the rows; an offset is an int16 split in two bytes."""

    def __init__(self):
        meta, a = pack('targets.pack')
        self.t, self.a = meta['targets'], a

    def __contains__(self, name):
        return name in self.t

    def get(self, name, n=19158):
        o, c, k = self.t[name]
        a = self.a
        idx = np.cumsum(a['idx'][o:o + c].astype(np.int64))
        d = np.zeros((n, 3))
        for j, ax in enumerate('xyz'):
            v = a[ax + 'lo'][o:o + c].astype(np.int32) | (a[ax + 'hi'][o:o + c].astype(np.int32) << 8)
            d[idx, j] = np.cumsum(v).astype(np.uint16).astype(np.int16) * k
        return d


class Base:
    def __init__(self):
        m, a = pack('base.pack')
        self.meta = m
        self.pos = a['positions'].reshape(-1, 3).astype(float)
        self.quads = a['faceVerts'].reshape(-1, 4)
        self.quadUV = a['faceUVs'].reshape(-1, 4)
        self.uv = a['uvs'].reshape(-1, 2)
        self.bones = m['bones']
        off, b, w = a['wOff'], a['wBone'], a['wVal']
        W = np.zeros((len(self.pos), len(self.bones)))
        W[np.repeat(np.arange(len(self.pos)), np.diff(off.astype(np.int64))), b] = w
        self.W = W

    def joints(self, pos):
        return {k: pos[v].mean(0) for k, v in self.meta['joints'].items()}


class Proxy:
    """A garment, hair or eyes: every vertex hangs on three base vertices, plus a scaled offset."""

    def __init__(self, name):
        m, a = pack(f'proxies/{name}.pack')
        self.meta = m
        self.ref = a['refs'].reshape(-1, 3)
        self.w = a['weights'].reshape(-1, 3).astype(float)
        self.off = a['offsets'].reshape(-1, 3).astype(float)
        self.sizes = a['faceSizes']
        self.fv, self.fu = a['faceVerts'], a['faceUVs']
        self.uv = a['uvs'].reshape(-1, 2)
        self.hide = a['deleteVerts']
        # four slots a face, triangles use three
        self.faces = [(self.fv[4 * i:4 * i + k], self.fu[4 * i:4 * i + k]) for i, k in enumerate(self.sizes.tolist())]

    def fit(self, pos):
        s = [abs(pos[a][i] - pos[b][i]) / k for i, (a, b, k) in enumerate(self.meta['scale'])]
        return (pos[self.ref] * self.w[..., None]).sum(1) + self.off * s

    def weights(self, W):
        return (W[self.ref] * np.clip(self.w, 0, None)[..., None]).sum(1)
