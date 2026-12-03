# Contact sheet: python3 trailer/sheet.py out.jpg img1 img2 ... (labels = file names)
import sys, os
from PIL import Image, ImageDraw
out, files = sys.argv[1], sys.argv[2:]
ims = [Image.open(f).convert('RGB') for f in files]
portrait = ims[0].height > ims[0].width
cols = 6 if portrait else (3 if len(files) > 4 else 2)
w = 320 if portrait else 640; h = int(ims[0].height * w / ims[0].width)
rows = (len(ims) + cols - 1) // cols
sheet = Image.new('RGB', (cols * w, rows * (h + 22)), (20, 20, 20))
d = ImageDraw.Draw(sheet)
for i, (f, im) in enumerate(zip(files, ims)):
    x, y = (i % cols) * w, (i // cols) * (h + 22)
    sheet.paste(im.resize((w, h)), (x, y + 22))
    d.text((x + 6, y + 5), os.path.basename(f), fill=(255, 255, 255))
sheet.save(out, quality=85)
