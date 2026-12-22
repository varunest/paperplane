"""A very small .glb writer for one skinned figure: float data in, gltfpack squeezes it afterwards."""
import json, struct
import numpy as np

CT = {np.dtype('float32'): 5126, np.dtype('uint32'): 5125, np.dtype('uint16'): 5123}


def write_glb(path, bones, meshes):
    """bones: [{name, parent (index or None), t, q, ibm (4x4 row-major), extras}]
    meshes: [{name, skinned, pos, nrm, uv, col (rgba 0..1), joints, weights, idx}]"""
    blob, views, acc = bytearray(), [], []

    def add(a, typ, target=None, minmax=False):
        a = np.ascontiguousarray(a)
        while len(blob) % 4:
            blob.append(0)
        v = {'buffer': 0, 'byteOffset': len(blob), 'byteLength': a.nbytes}
        if target:
            v['target'] = target
        blob.extend(a.tobytes())
        views.append(v)
        d = {'bufferView': len(views) - 1, 'componentType': CT[a.dtype], 'count': a.shape[0] if typ != 'SCALAR' else a.size, 'type': typ}
        if minmax:
            d['min'], d['max'] = a.min(0).tolist(), a.max(0).tolist()
        acc.append(d)
        return len(acc) - 1

    nodes, top = [], []
    for i, b in enumerate(bones):
        n = {'name': b['name'], 'translation': [float(x) for x in b['t']], 'rotation': [float(x) for x in b.get('q', (0, 0, 0, 1))]}
        if b.get('extras'):
            n['extras'] = b['extras']
        nodes.append(n)
        if b['parent'] is None:
            top.append(i)
        else:
            nodes[b['parent']].setdefault('children', []).append(i)
    ibm = add(np.array([b['ibm'].T.reshape(16) for b in bones], np.float32), 'MAT4')
    gm, mats = [], []
    for m in meshes:
        at = {'POSITION': add(m['pos'].astype(np.float32), 'VEC3', 34962, True), 'NORMAL': add(m['nrm'].astype(np.float32), 'VEC3', 34962),
              'TEXCOORD_0': add(m['uv'].astype(np.float32), 'VEC2', 34962), 'COLOR_0': add(m['col'].astype(np.float32), 'VEC4', 34962)}
        if m['skinned']:
            at['JOINTS_0'] = add(m['joints'].astype(np.uint16), 'VEC4', 34962)
            at['WEIGHTS_0'] = add(m['weights'].astype(np.float32), 'VEC4', 34962)
        mats.append({'name': m['name'], 'pbrMetallicRoughness': {'metallicFactor': 0}})
        gm.append({'name': m['name'], 'primitives': [{'attributes': at, 'indices': add(m['idx'].astype(np.uint32), 'SCALAR', 34963), 'material': len(mats) - 1}]})
        nodes.append({'name': m['name'], 'mesh': len(gm) - 1, **({'skin': 0} if m['skinned'] else {})})
        top.append(len(nodes) - 1)
    doc = {'asset': {'version': '2.0', 'generator': 'paperplane dev/cast/bird'}, 'scene': 0, 'scenes': [{'nodes': top}], 'nodes': nodes, 'meshes': gm,
           'materials': mats, 'skins': [{'inverseBindMatrices': ibm, 'joints': list(range(len(bones)))}], 'accessors': acc, 'bufferViews': views, 'buffers': [{'byteLength': len(blob)}]}
    js = json.dumps(doc, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    blob.extend(b'\0' * (-len(blob) % 4))
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(blob)))
        f.write(struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(blob), 0x004E4942) + bytes(blob))
