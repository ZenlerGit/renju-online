"""从《漱星阁开局指南2026.4.3.pdf》按页码 1:1 导出变例棋盘图到 WebP + manifest.json。

用法（在仓库根目录）：
  pip install -q pypdfium2 pillow numpy
  # 只补缺失的 27 张图（保留现有 manifest.json 与已有 webp）：
  python scripts/extract-sxg-2026-imgs.py "D:\\path\\to\\漱星阁开局指南2026.4.3.pdf" --missing-only
  # 或者全量重新导出全部 249 张：
  python scripts/extract-sxg-2026-imgs.py "D:\\path\\to\\漱星阁开局指南2026.4.3.pdf"
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pypdfium2 as pdfium
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BOOK_PATH = ROOT / "apps" / "web" / "public" / "opening-book" / "sxg-v1.json"
OUT_DIR = ROOT / "apps" / "web" / "public" / "opening-book" / "imgs"
MANIFEST_PATH = OUT_DIR / "manifest.json"


def trim_white(img: Image.Image, thresh: int = 248, pad: int = 18) -> Image.Image:
    arr = np.asarray(img.convert("RGB"))
    mask = (arr < thresh).any(axis=2)
    if not mask.any():
        return img
    ys, xs = np.where(mask)
    y0, y1 = max(0, int(ys.min()) - pad), min(arr.shape[0], int(ys.max()) + pad)
    x0, x1 = max(0, int(xs.min()) - pad), min(arr.shape[1], int(xs.max()) + pad)
    return img.crop((x0, y0, x1, y1))


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    missing_only = "--missing-only" in sys.argv[1:]

    if not args:
        print("用法: python scripts/extract-sxg-2026-imgs.py <漱星阁开局指南2026.4.3.pdf路径> [--missing-only]")
        sys.exit(1)

    pdf_path = Path(args[0]).expanduser().resolve()
    if not pdf_path.is_file():
        print(f"找不到 PDF 文件: {pdf_path}")
        sys.exit(1)

    book = json.loads(BOOK_PATH.read_text(encoding="utf-8"))
    pdf = pdfium.PdfDocument(str(pdf_path))
    if len(pdf) < 251:
        print(f"警告: PDF 页数为 {len(pdf)}，预期至少 251 页（第 3–251 页为 249 个变例）")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if missing_only and MANIFEST_PATH.is_file():
        manifest: dict[str, str] = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    else:
        manifest = {}
        for old in OUT_DIR.glob("*.webp"):
            old.unlink()

    exported = 0
    for op in book["openings"]:
        code = op["code"]
        for var in op["vars"]:
            page_num = var["page"]
            name = var["name"]
            key = f"{code}:{name}"
            if missing_only and key in manifest and (OUT_DIR / manifest[key]).is_file():
                continue

            pil = pdf[page_num - 1].render(scale=2.0).to_pil()
            pil = trim_white(pil)
            if pil.width > 1200:
                h = int(pil.height * (1200 / pil.width))
                pil = pil.resize((1200, h), Image.Resampling.LANCZOS)
            fname = f"{code}_p{page_num:03d}.webp"
            pil.save(OUT_DIR / fname, "WEBP", quality=82, method=6)
            manifest[key] = fname
            exported += 1
            if exported % 10 == 0 or not missing_only and exported % 25 == 0:
                print(f"已导出 {exported} 张 ...")

    sorted_manifest = dict(sorted(manifest.items()))
    MANIFEST_PATH.write_text(
        json.dumps(sorted_manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"完成: 本次导出 {exported} 张，manifest 总计 {len(sorted_manifest)} 张 -> {OUT_DIR}")


if __name__ == "__main__":
    main()
