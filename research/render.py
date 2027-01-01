"""Software-render the probe's triangle soup so the geometry can be judged by eye."""
import sys, numpy as np
from PIL import Image
def render(path, out, yaw, pitch, W=1100, H=700, uvview=False):
    t = np.fromfile(path, '<f4').reshape(-1, 3, 9)
    P, N, M = t[..., :3].astype(float), t[..., 3:6].astype(float), t[:, 0, 8].astype(int)
    y, p = np.radians([yaw, pitch])
    R = np.array([[1,0,0],[0,np.cos(p),-np.sin(p)],[0,np.sin(p),np.cos(p)]]) @ np.array([[np.cos(y),0,np.sin(y)],[0,1,0],[-np.sin(y),0,np.cos(y)]])
    c = (P.reshape(-1,3).min(0) + P.reshape(-1,3).max(0)) / 2
    V = (P - c) @ R.T; n = (N.mean(1)) @ R.T; n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9
    s = min(W / np.ptp(V[...,0]), H / np.ptp(V[...,1])) * .94
    X, Y, Z = V[...,0]*s + W/2, H/2 - V[...,1]*s, V[...,2]
    pal = np.array([[150,160,175],[230,170,90],[120,190,140],[200,120,130],[130,150,220],[210,210,120],[170,130,200]])
    zb = np.full((H, W), -1e9); im = np.full((H, W, 3), 18, np.uint8)
    lit = np.clip(n @ np.array([.35,.6,.72]), 0, 1) * .8 + .2
    # sample each triangle at a density that covers its pixels
    area = np.abs((X[:,1]-X[:,0])*(Y[:,2]-Y[:,0]) - (X[:,2]-X[:,0])*(Y[:,1]-Y[:,0])) / 2
    k = np.clip((area * 3 + 3).astype(int), 3, 4000); idx = np.repeat(np.arange(len(t)), k)
    r = np.random.default_rng(0); a, b = r.random(len(idx)), r.random(len(idx)); f = a + b > 1; a[f], b[f] = 1 - a[f], 1 - b[f]
    w = np.stack([1 - a - b, a, b], 1)
    x, yy, z = [(q[idx] * w).sum(1) for q in (X, Y, Z)]
    xi, yi = np.clip(x.astype(int), 0, W-1), np.clip(yy.astype(int), 0, H-1)
    o = np.argsort(z); col = (pal[M[idx] % 7] * lit[idx][:, None]).astype(np.uint8)
    im[yi[o], xi[o]] = col[o]
    Image.fromarray(im).save(out)
render(sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4]))
