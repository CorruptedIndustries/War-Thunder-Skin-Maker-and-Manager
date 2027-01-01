"""Probe a Dagor GRP pack: list resources, model headers, compression and vertex layouts. Read-only."""
import struct, sys, collections
CLS = {0xB4B7D9C4: 'DynModel', 0x77F8232F: 'RendInst', 0x56F81B6D: 'GeomNodeTree', 0xACE50000: 'Collision',
       0x855A1CE6: '?', 0x40C586F9: 'A2D/anim', 0x8F2A701A: 'PhysObj', 0xA6F87A9B: 'Character'}
def tab(d, o): return struct.unpack_from('<II', d, o)
def load(path):
    d = open(path, 'rb').read()
    label, desc, full, rest = struct.unpack_from('<4sIII', d, 0)
    assert label in (b'GRP2', b'GRP3'), label
    nm_o, nm_n = tab(d, 16); rt_o, rt_n = tab(d, 32); rd_o, rd_n = tab(d, 48)
    names = []
    for o in struct.unpack_from(f'<{nm_n}i', d, nm_o):
        names.append(None if o == -1 else d[o:d.index(b'\0', o)].decode())
    ents = [struct.unpack_from('<IIHH', d, rt_o + 12*i) for i in range(rt_n)]
    out = []
    for i, (c, ofs, rid, _) in enumerate(ents):
        end = ents[i+1][1] if i + 1 < rt_n else len(d)
        out.append((names[rid], c, ofs, end - ofs))
    return d, label, out
if __name__ == '__main__':
    d, label, res = load(sys.argv[1]); flt = sys.argv[2] if len(sys.argv) > 2 else ''
    print(label, len(d), 'resources', len(res), dict(collections.Counter(hex(r[1]) for r in res)))
    for n, c, o, s in res:
        if flt in n:
            head = struct.unpack_from('<8I', d, o) if s >= 32 else ()
            print(f'{n:52s} {CLS.get(c, hex(c)):12s} {s:10d}', ' '.join(f'{x:08x}' for x in head))
