"""The app's icon in every size: python icon.py [folder]. Needs Pillow. The drawing is src/assets/mark.svg, an F/A-18 from the front left; this only reads it."""
import os, re, sys
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
SVG = open(os.path.join(HERE, "..", "..", "..", "src", "assets", "mark.svg"), encoding="utf-8").read()
WIDE, HIGH, ROUND = 1000, 410, 7
PAPER, PEN = (255, 255, 255, 255), (11, 11, 12, 255)

def points(d):
    """The few path commands the drawing uses (M, L, C, z), as corners."""
    out, at = [], 0; t = re.findall(r"[MLCz]|-?[\d.]+", d); cmd = None
    while at < len(t):
        if t[at] in "MLCz": cmd = t[at]; at += 1
        if cmd == "z": break
        n = [float(v) for v in t[at:at + (6 if cmd == "C" else 2)]]; at += len(n)
        if cmd == "C":
            (x0, y0), (x1, y1, x2, y2, x3, y3) = out[-1], n
            for i in range(1, 41): k = i / 40; j = 1 - k; out.append((j**3 * x0 + 3 * j * j * k * x1 + 3 * j * k * k * x2 + k**3 * x3, j**3 * y0 + 3 * j * j * k * y1 + 3 * j * k * k * y2 + k**3 * y3))
        else: out.append(tuple(n))
    return out
SHAPES = {name: points(d) for name, d in re.findall(r'<path id="([\w-]+)" d="([^"]+)"', SVG)}

def ink(width, glass=True):
    """The silhouette, `width` pixels wide. Small ones are solid and a little bolder."""
    k = 4; q = width * k / WIDE; im = Image.new("L", (round(WIDE * q), round(HIGH * q) + 2 * k)); d = ImageDraw.Draw(im); pen = max(1, round((ROUND if width > 44 else ROUND + 260 / width) * q))
    for name, p in SHAPES.items():
        if name == "canopy": continue
        p = [(x * q, y * q + k) for x, y in p]; d.polygon(p, fill=255); d.line(p + p[:2], fill=255, width=pen, joint="curve")
    if glass: d.polygon([(x * q, y * q + k) for x, y in SHAPES["canopy"]], fill=0)
    return im

def tile(size):
    k = 4; s = size * k; im = Image.new("RGBA", (s, s)); d = ImageDraw.Draw(im); d.rounded_rectangle((0, 0, s - 1, s - 1), round(s * .18), fill=PAPER)
    i = ink(size * (.96 if size < 48 else .86), size >= 48); im.paste(PEN, ((s - i.width) // 2, (s - i.height) // 2), i)
    if size >= 32: d.rounded_rectangle((0, 0, s - 1, s - 1), round(s * .18), outline=(0, 0, 0, 60), width=max(1, round(s * .006)))
    return im.resize((size, size), Image.LANCZOS)

if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, ".."); sizes = {n: tile(n) for n in (16, 20, 24, 32, 40, 48, 64, 128, 256, 512)}
    for name, n in (("32x32", 32), ("64x64", 64), ("128x128", 128), ("128x128@2x", 256), ("icon", 512)): sizes[n].save(os.path.join(out, f"{name}.png"))
    small = (16, 20, 24, 32, 40, 48, 64, 128); sizes[256].save(os.path.join(out, "icon.ico"), sizes=[(n, n) for n in (*small, 256)], append_images=[sizes[n] for n in small])
