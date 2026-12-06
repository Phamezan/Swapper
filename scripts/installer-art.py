"""Generate the NSIS RGB bitmaps with Pillow and the bundled Swapper icon."""
from pathlib import Path
from PIL import Image

icons = Path(__file__).resolve().parents[1] / "src-tauri" / "icons"
with Image.open(icons / "128x128@2x.png") as source:
    for name, size, bg, mark, origin in [
        ("header", (150, 57), "#ffffff", 42, (98, 7)),
        ("sidebar", (164, 314), "#141a1b", 88, (38, 72)),
    ]:
        canvas = Image.new("RGB", size, bg)
        logo = source.convert("RGBA").resize((mark, mark), Image.Resampling.LANCZOS)
        canvas.paste(logo, origin, logo)
        canvas.save(icons / f"installer-{name}.bmp")
