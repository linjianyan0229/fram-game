#!/usr/bin/env python3
"""
创世界 (Create World) — 2.5D Pixel Asset Processing Pipeline
Processes raw 2K Google Flow assets into crisp, transparent, bottom-aligned PNG sprites
and seamless textures ready for Three.js (NearestFilter) and React UI.
"""

from __future__ import annotations

import json
from collections import deque
from pathlib import Path
from typing import Literal

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "public" / "assets" / "raw"
OUT_BASE = ROOT / "public" / "assets"
MANIFEST_PATH = ROOT / "ASSET_MANIFEST.json"


def remove_chroma_green(rgba: np.ndarray) -> np.ndarray:
    """Remove solid #00FF00 background (exterior + interior holes) and clean JPEG fringes."""
    arr = rgba.copy()
    r = arr[:, :, 0].astype(np.int16)
    g = arr[:, :, 1].astype(np.int16)
    b = arr[:, :, 2].astype(np.int16)
    max_rb = np.maximum(r, b)

    # Pass 1: Core neon-green chroma mask (catches exterior + rigging/fence interior holes)
    bg = (g > 135) & ((g - max_rb) > 52)
    arr[bg, 3] = 0

    # Pass 2: Iterative edge fringe erosion (removes 1-3px JPEG green halo around outlines)
    for _ in range(3):
        alpha = arr[:, :, 3]
        opaque = alpha > 0
        # 4-connected neighbors of transparent pixels
        trans = ~opaque
        near_trans = np.zeros_like(trans)
        near_trans[1:, :] |= trans[:-1, :]
        near_trans[:-1, :] |= trans[1:, :]
        near_trans[:, 1:] |= trans[:, :-1]
        near_trans[:, :-1] |= trans[:, 1:]

        fringe = opaque & near_trans & (g > 75) & ((g - max_rb) > 22)
        if not np.any(fringe):
            break
        arr[fringe, 3] = 0

    # Pass 3: Edge de-spill on remaining 1px rim touching transparency
    alpha = arr[:, :, 3]
    opaque = alpha > 0
    trans = ~opaque
    near_trans = np.zeros_like(trans)
    near_trans[1:, :] |= trans[:-1, :]
    near_trans[:-1, :] |= trans[1:, :]
    near_trans[:, 1:] |= trans[:, :-1]
    near_trans[:, :-1] |= trans[:, 1:]

    rim = opaque & near_trans & (g > max_rb)
    arr[rim, 1] = np.clip(max_rb[rim], 0, 255).astype(np.uint8)

    # Clean RGB of fully transparent pixels to prevent WebGL bilinear bleed
    arr[arr[:, :, 3] == 0, :3] = 0
    return arr


def remove_chroma_magenta(rgba: np.ndarray) -> np.ndarray:
    """Remove solid #FF00FF background via border flood-fill + strict interior neon-magenta."""
    arr = rgba.copy()
    h, w, _ = arr.shape
    r = arr[:, :, 0].astype(np.int16)
    g = arr[:, :, 1].astype(np.int16)
    b = arr[:, :, 2].astype(np.int16)
    min_rb = np.minimum(r, b)

    # Candidate exterior magenta pixels (flood-fill only so interior pink flowers are untouched)
    candidate_ext = (min_rb > 105) & ((min_rb - g) > 38)
    visited = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()

    # Seed from all 4 borders
    for x in range(w):
        if candidate_ext[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if candidate_ext[h - 1, x]:
            visited[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if candidate_ext[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if candidate_ext[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            q.append((y, w - 1))

    while q:
        cy, cx = q.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and candidate_ext[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    # Also catch pure neon-magenta holes between palm fronds / roots
    pure_neon = (r > 195) & (b > 195) & (g < 70) & ((min_rb - g) > 130)
    bg = visited | pure_neon
    arr[bg, 3] = 0

    # Pass 2: Iterative edge fringe erosion (only adjacent to transparency)
    for _ in range(3):
        opaque = arr[:, :, 3] > 0
        trans = ~opaque
        near_trans = np.zeros_like(trans)
        near_trans[1:, :] |= trans[:-1, :]
        near_trans[:-1, :] |= trans[1:, :]
        near_trans[:, 1:] |= trans[:, :-1]
        near_trans[:, :-1] |= trans[:, 1:]

        fringe = opaque & near_trans & (min_rb > 80) & ((min_rb - g) > 25)
        if not np.any(fringe):
            break
        arr[fringe, 3] = 0

    # Pass 3: Edge magenta de-spill on remaining 1px rim
    opaque = arr[:, :, 3] > 0
    trans = ~opaque
    near_trans = np.zeros_like(trans)
    near_trans[1:, :] |= trans[:-1, :]
    near_trans[:-1, :] |= trans[1:, :]
    near_trans[:, 1:] |= trans[:, :-1]
    near_trans[:, :-1] |= trans[:, 1:]

    rim = opaque & near_trans & ((min_rb - g) > 12)
    if np.any(rim):
        excess = (min_rb[rim] - g[rim]) * 0.75
        arr[rim, 0] = np.clip(r[rim] - excess, 0, 255).astype(np.uint8)
        arr[rim, 2] = np.clip(b[rim] - excess, 0, 255).astype(np.uint8)

    arr[arr[:, :, 3] == 0, :3] = 0
    return arr


def remove_chroma_white(
    rgba: np.ndarray,
    remove_interior_holes: bool = True,
    ext_min: int = 228,
    ext_sat: int = 26,
) -> np.ndarray:
    """Remove solid #FFFFFF background via border flood-fill + pure-white enclosed holes."""
    arr = rgba.copy()
    h, w, _ = arr.shape
    r = arr[:, :, 0].astype(np.int16)
    g = arr[:, :, 1].astype(np.int16)
    b = arr[:, :, 2].astype(np.int16)
    min_rgb = np.minimum(np.minimum(r, g), b)
    max_rgb = np.maximum(np.maximum(r, g), b)
    sat = max_rgb - min_rgb

    # Pass 1: Border flood-fill on near-white background (catches soft glow halos too)
    candidate_ext = (min_rgb >= ext_min) & (sat <= ext_sat)
    visited = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()

    for x in range(w):
        if candidate_ext[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if candidate_ext[h - 1, x]:
            visited[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if candidate_ext[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if candidate_ext[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            q.append((y, w - 1))

    while q:
        cy, cx = q.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and candidate_ext[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    bg = visited.copy()

    # Pass 2: Enclosed pure-white background holes (e.g. inside fence rails, scrollwork, medal loop)
    if remove_interior_holes:
        pure_seeds = (~bg) & (min_rgb >= 246) & (sat <= 8)
        hole_candidate = (~bg) & (min_rgb >= 232) & (sat <= 18)
        ys, xs = np.where(pure_seeds)
        hq: deque[tuple[int, int]] = deque()
        for y0, x0 in zip(ys.tolist(), xs.tolist()):
            if not bg[y0, x0]:
                bg[y0, x0] = True
                hq.append((y0, x0))
        while hq:
            cy, cx = hq.popleft()
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < h and 0 <= nx < w and not bg[ny, nx] and hole_candidate[ny, nx]:
                    bg[ny, nx] = True
                    hq.append((ny, nx))

    arr[bg, 3] = 0

    # Pass 3: Iterative edge white-fringe cleanup (removes 1-2px JPEG white halo)
    for _ in range(2):
        opaque = arr[:, :, 3] > 0
        trans = ~opaque
        near_trans = np.zeros_like(trans)
        near_trans[1:, :] |= trans[:-1, :]
        near_trans[:-1, :] |= trans[1:, :]
        near_trans[:, 1:] |= trans[:, :-1]
        near_trans[:, :-1] |= trans[:, 1:]

        fringe = opaque & near_trans & (min_rgb >= max(175, ext_min - 18)) & (sat <= ext_sat + 8)
        if not np.any(fringe):
            break
        arr[fringe, 3] = 0

    arr[arr[:, :, 3] == 0, :3] = 0
    return arr


def remove_small_specks(rgba: np.ndarray, min_pixels: int = 80) -> np.ndarray:
    """Remove tiny disconnected JPEG noise islands so bounding boxes stay tight."""
    arr = rgba.copy()
    opaque = arr[:, :, 3] > 0
    h, w = opaque.shape
    visited = np.zeros((h, w), dtype=bool)
    ys, xs = np.where(opaque)
    for y0, x0 in zip(ys.tolist(), xs.tolist()):
        if visited[y0, x0]:
            continue
        comp: list[tuple[int, int]] = []
        q: deque[tuple[int, int]] = deque([(y0, x0)])
        visited[y0, x0] = True
        while q:
            cy, cx = q.popleft()
            comp.append((cy, cx))
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < h and 0 <= nx < w and opaque[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True
                    q.append((ny, nx))
        if len(comp) < min_pixels:
            for py, px in comp:
                arr[py, px, :] = 0
    return arr


def get_alpha_bbox(rgba: np.ndarray) -> tuple[int, int, int, int]:
    ys, xs = np.where(rgba[:, :, 3] > 0)
    if len(xs) == 0:
        raise ValueError("Empty alpha mask — no foreground pixels found!")
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def place_in_canvas(
    crop_img: Image.Image,
    canvas_size: int,
    align: Literal["bottom", "center"],
    pad: int,
    forced_scale: float | None = None,
) -> tuple[Image.Image, dict]:
    """Scale crisp pixel sprite and place into square canvas with bottom or center alignment."""
    cw, ch = crop_img.size
    avail = canvas_size - pad * 2
    scale = forced_scale if forced_scale is not None else min(avail / cw, avail / ch)
    new_w = max(1, int(round(cw * scale)))
    new_h = max(1, int(round(ch * scale)))

    # Use NEAREST for crisp pixel-art edges without semi-transparent alpha halo
    resized = crop_img.resize((new_w, new_h), Image.Resampling.NEAREST)
    canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    paste_x = (canvas_size - new_w) // 2
    if align == "bottom":
        paste_y = canvas_size - pad - new_h
    else:
        paste_y = (canvas_size - new_h) // 2
    canvas.paste(resized, (paste_x, paste_y))

    meta = {
        "width": canvas_size,
        "height": canvas_size,
        "contentBox": {"x": paste_x, "y": paste_y, "w": new_w, "h": new_h},
        "anchor": "bottom-center" if align == "bottom" else "center",
        "bottomPaddingPx": pad if align == "bottom" else None,
    }
    return canvas, meta


def find_clean_splits(mask_fg: np.ndarray, count: int, axis: int) -> list[int]:
    """Find optimal split indices along an axis (0=rows/Y, 1=cols/X) inside empty valleys."""
    length = mask_fg.shape[axis]
    # Project foreground pixel counts along the chosen axis
    proj = mask_fg.sum(axis=1 - axis)
    splits = [0]
    for i in range(1, count):
        approx = int(round(length * i / count))
        search_lo = max(1, int(length * (i - 0.35) / count))
        search_hi = min(length - 1, int(length * (i + 0.35) / count))
        window = proj[search_lo:search_hi]
        zero_indices = np.where(window == 0)[0]
        if len(zero_indices) > 0:
            # Pick the center of the widest contiguous zero-foreground gap
            runs = np.split(zero_indices, np.where(np.diff(zero_indices) != 1)[0] + 1)
            best_run = max(runs, key=len)
            split_idx = search_lo + int(best_run[len(best_run) // 2])
        else:
            split_idx = search_lo + int(np.argmin(window))
        splits.append(split_idx)
    splits.append(length)
    return splits


def process_grid_sheet(
    raw_filename: str,
    cols: int,
    rows: int,
    chroma: Literal["green", "magenta", "white"],
    cell_specs: list[dict],
    shared_scale: bool = False,
    min_speck_pixels: int = 80,
) -> list[dict]:
    """Slice a grid sheet using smart empty-valley detection, remove chroma, and export PNGs."""
    img = Image.open(RAW_DIR / raw_filename).convert("RGBA")
    full_arr = np.array(img)
    if chroma == "green":
        full_keyed = remove_chroma_green(full_arr)
    elif chroma == "white":
        full_keyed = remove_chroma_white(full_arr)
    else:
        full_keyed = remove_chroma_magenta(full_arr)

    fg_mask = full_keyed[:, :, 3] > 0
    col_splits = find_clean_splits(fg_mask, cols, axis=1)
    row_splits = find_clean_splits(fg_mask, rows, axis=0)

    cleaned_cells: list[tuple[dict, Image.Image, tuple[int, int]]] = []
    for spec in cell_specs:
        c = spec["col"]
        r = spec["row"]
        x0, x1 = col_splits[c], col_splits[c + 1]
        y0, y1 = row_splits[r], row_splits[r + 1]

        if chroma == "white" and ("white_min" in spec or "white_sat" in spec or "remove_interior_holes" in spec):
            cell_keyed = remove_chroma_white(
                full_arr[y0:y1, x0:x1],
                remove_interior_holes=spec.get("remove_interior_holes", True),
                ext_min=spec.get("white_min", 228),
                ext_sat=spec.get("white_sat", 26),
            )
        else:
            cell_keyed = full_keyed[y0:y1, x0:x1]
        keyed = remove_small_specks(cell_keyed, min_pixels=min_speck_pixels)
        bx0, by0, bx1, by1 = get_alpha_bbox(keyed)
        cropped = Image.fromarray(keyed[by0:by1, bx0:bx1], mode="RGBA")
        cleaned_cells.append((spec, cropped, (bx1 - bx0, by1 - by0)))

    forced_scale: float | None = None
    if shared_scale:
        # Compute one shared scale factor so baby vs adult natural proportions stay exact
        max_dim = max(max(cw, ch) for _, _, (cw, ch) in cleaned_cells)
        target_size = cell_specs[0]["size"]
        target_pad = cell_specs[0]["pad"]
        forced_scale = (target_size - target_pad * 2) / max_dim

    results: list[dict] = []
    for spec, cropped, _ in cleaned_cells:
        out_img, meta = place_in_canvas(
            cropped,
            canvas_size=spec["size"],
            align=spec["align"],
            pad=spec["pad"],
            forced_scale=forced_scale,
        )
        rel_path = spec["out"]
        out_path = OUT_BASE / rel_path
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_img.save(out_path, format="PNG", optimize=True)

        results.append(
            {
                "id": spec["id"],
                "category": spec["category"],
                "path": f"/assets/{rel_path}",
                "sourceRaw": f"/assets/raw/{raw_filename}",
                "usage": spec["usage"],
                "recommendedWorldScale": spec.get("worldScale"),
                **meta,
            }
        )
        print(f"  [OK] {spec['id']:22s} -> public/assets/{rel_path} ({meta['width']}x{meta['height']})")
    return results


def process_seamless_texture(
    raw_filename: str,
    out_rel: str,
    asset_id: str,
    usage: str,
    size: int = 512,
    smooth: bool = False,
) -> dict:
    img = Image.open(RAW_DIR / raw_filename).convert("RGB")
    resampling = Image.Resampling.LANCZOS if smooth else Image.Resampling.NEAREST
    resized = img.resize((size, size), resampling)
    out_path = OUT_BASE / out_rel
    out_path.parent.mkdir(parents=True, exist_ok=True)
    resized.save(out_path, format="PNG", optimize=True)
    print(f"  [OK] {asset_id:26s} -> public/assets/{out_rel} ({size}x{size})")
    return {
        "id": asset_id,
        "category": "texture",
        "path": f"/assets/{out_rel}",
        "sourceRaw": f"/assets/raw/{raw_filename}",
        "usage": usage,
        "width": size,
        "height": size,
        "seamless": True,
        "threeFilter": "THREE.LinearMipmapLinearFilter" if smooth else "THREE.NearestFilter",
        "threeWrap": "THREE.RepeatWrapping",
    }


def process_quadrant_textures(
    raw_filename: str,
    quads: list[dict],
    size: int = 512,
    inset: int = 8,
) -> list[dict]:
    """Slice a full-bleed 2x2 material atlas with slight seam inset to avoid cross-quadrant bleed."""
    img = Image.open(RAW_DIR / raw_filename).convert("RGB")
    w, h = img.size
    hw, hh = w // 2, h // 2
    results: list[dict] = []
    for spec in quads:
        c, r = spec["col"], spec["row"]
        x0 = c * hw + (inset if c == 1 else 0)
        x1 = (c + 1) * hw - (inset if c == 0 else 0)
        y0 = r * hh + (inset if r == 1 else 0)
        y1 = (r + 1) * hh - (inset if r == 0 else 0)
        crop = img.crop((x0, y0, x1, y1)).resize((size, size), Image.Resampling.LANCZOS)
        out_path = OUT_BASE / spec["out"]
        out_path.parent.mkdir(parents=True, exist_ok=True)
        crop.save(out_path, format="PNG", optimize=True)
        print(f"  [OK] {spec['id']:26s} -> public/assets/{spec['out']} ({size}x{size})")
        results.append(
            {
                "id": spec["id"],
                "category": "texture",
                "path": f"/assets/{spec['out']}",
                "sourceRaw": f"/assets/raw/{raw_filename}",
                "usage": spec["usage"],
                "width": size,
                "height": size,
                "seamless": True,
                "threeFilter": "THREE.LinearMipmapLinearFilter",
                "threeWrap": "THREE.RepeatWrapping",
            }
        )
    return results


def process_multiview_walk_sheet(
    raw_filename: str,
    entity_key: str,
    category: str,
    world_scale: float,
    description: str,
) -> list[dict]:
    """Slice a 4-column x 3-row (front/back/side x 4 frames) walk-cycle sheet with unified scale."""
    views = ("front", "back", "side")
    cell_specs: list[dict] = []
    for row_idx, view in enumerate(views):
        for col_idx in range(4):
            cell_specs.append(
                {
                    "id": f"{entity_key}_{view}_walk_{col_idx}",
                    "col": col_idx,
                    "row": row_idx,
                    "size": 256,
                    "pad": 8,
                    "align": "bottom",
                    "category": category,
                    "out": f"sprites/anim/{entity_key}/{view}_walk_{col_idx}.png",
                    "worldScale": world_scale,
                    "usage": f"{description} — {view} view walk frame {col_idx}",
                }
            )
    entries = process_grid_sheet(
        raw_filename,
        cols=4,
        rows=3,
        chroma="green",
        shared_scale=True,
        cell_specs=cell_specs,
    )
    entries.append(build_multiview_atlas(entity_key, category, world_scale))
    return entries


def build_multiview_atlas(entity_key: str, category: str, world_scale: float) -> dict:
    atlas = Image.new("RGBA", (1024, 768), (0, 0, 0, 0))
    for row, view in enumerate(("front", "back", "side")):
        for frame in range(4):
            cell = Image.open(OUT_BASE / f"sprites/anim/{entity_key}/{view}_walk_{frame}.png").convert("RGBA")
            atlas.paste(cell, (frame * 256, row * 256))
    out = OUT_BASE / f"sprites/anim/{entity_key}/atlas_4x3.png"
    atlas.save(out, optimize=True)
    return {"id": f"{entity_key}_atlas_4x3", "path": f"/assets/sprites/anim/{entity_key}/atlas_4x3.png",
            "width": 1024, "height": 768, "category": category, "batch": 3,
            "worldScale": world_scale, "bottomPaddingPx": 8, "spriteTo3DMode": "multiview-hd2d",
            "usage": "Shared 4x3 atlas: rows front/back/side, columns stride frames 0-3"}


def process_turn16_atlas(
    raw_filename: str,
    entity_key: str,
    category: str,
    world_scale: float,
    description: str,
    chroma: Literal["green", "magenta"] = "green",
) -> dict:
    """Slice a 3x3 (9 semicircle angles 0..180 deg) sheet and pack into a 768x768 atlas_16dir.png."""
    img = Image.open(RAW_DIR / raw_filename).convert("RGBA")
    full_arr = np.array(img)
    full_keyed = remove_chroma_green(full_arr) if chroma == "green" else remove_chroma_magenta(full_arr)
    fg_mask = full_keyed[:, :, 3] > 0
    col_splits = find_clean_splits(fg_mask, 3, axis=1)
    row_splits = find_clean_splits(fg_mask, 3, axis=0)

    crops: list[tuple[int, int, Image.Image, tuple[int, int]]] = []
    for r in range(3):
        for c in range(3):
            x0, x1 = col_splits[c], col_splits[c + 1]
            y0, y1 = row_splits[r], row_splits[r + 1]
            keyed = remove_small_specks(full_keyed[y0:y1, x0:x1], min_pixels=80)
            bx0, by0, bx1, by1 = get_alpha_bbox(keyed)
            cropped = Image.fromarray(keyed[by0:by1, bx0:bx1], mode="RGBA")
            crops.append((c, r, cropped, (bx1 - bx0, by1 - by0)))

    cell_size = 256
    pad = 8
    max_dim = max(max(cw, ch) for _, _, _, (cw, ch) in crops)
    forced_scale = (cell_size - pad * 2) / max_dim

    atlas = Image.new("RGBA", (cell_size * 3, cell_size * 3), (0, 0, 0, 0))
    for c, r, cropped, _ in crops:
        cell_img, _ = place_in_canvas(cropped, canvas_size=cell_size, align="bottom", pad=pad, forced_scale=forced_scale)
        atlas.paste(cell_img, (c * cell_size, r * cell_size))

    rel_path = f"sprites/anim/{entity_key}/atlas_16dir.png"
    out_path = OUT_BASE / rel_path
    out_path.parent.mkdir(parents=True, exist_ok=True)
    atlas.save(out_path, format="PNG", optimize=True)
    print(f"  [OK] {entity_key + '_atlas_16dir':26s} -> public/assets/{rel_path} (768x768, 9 dirs + mirror = 16-dir)")
    return {
        "id": f"{entity_key}_atlas_16dir",
        "category": category,
        "batch": 4,
        "path": f"/assets/{rel_path}",
        "sourceRaw": f"/assets/raw/{raw_filename}",
        "width": cell_size * 3,
        "height": cell_size * 3,
        "cols": 3,
        "rows": 3,
        "cellSize": cell_size,
        "dirs": 9,
        "mirrorSide": True,
        "atlasType": "16dir",
        "anchor": "bottom-center",
        "bottomPaddingPx": pad,
        "recommendedWorldScale": world_scale,
        "worldScale": world_scale,
        "spriteTo3DMode": "multiview-16dir",
        "usage": f"{description} — 3x3 atlas of 9 semicircle angles (0..180 deg, step 22.5 deg; mirror for 16 directions)",
    }


def process_states_sheet(
    raw_filename: str,
    rows_spec: list[dict],
    chroma: Literal["green", "magenta"] = "green",
) -> list[dict]:
    """Slice a 4xN multi-entity pose sheet and pack one 1024x256 (4x1) atlas_states.png per entity row."""
    img = Image.open(RAW_DIR / raw_filename).convert("RGBA")
    full_arr = np.array(img)
    full_keyed = remove_chroma_green(full_arr) if chroma == "green" else remove_chroma_magenta(full_arr)
    fg_mask = full_keyed[:, :, 3] > 0
    num_rows = len(rows_spec)
    col_splits = find_clean_splits(fg_mask, 4, axis=1)
    row_splits = find_clean_splits(fg_mask, num_rows, axis=0)

    cell_size = 256
    pad = 8
    entries: list[dict] = []
    for r, spec in enumerate(rows_spec):
        entity_key = spec["entity"]
        crops: list[tuple[int, Image.Image, tuple[int, int]]] = []
        for c in range(4):
            x0, x1 = col_splits[c], col_splits[c + 1]
            y0, y1 = row_splits[r], row_splits[r + 1]
            keyed = remove_small_specks(full_keyed[y0:y1, x0:x1], min_pixels=80)
            bx0, by0, bx1, by1 = get_alpha_bbox(keyed)
            cropped = Image.fromarray(keyed[by0:by1, bx0:bx1], mode="RGBA")
            crops.append((c, cropped, (bx1 - bx0, by1 - by0)))

        max_dim = max(max(cw, ch) for _, _, (cw, ch) in crops)
        forced_scale = (cell_size - pad * 2) / max_dim
        atlas = Image.new("RGBA", (cell_size * 4, cell_size), (0, 0, 0, 0))
        for c, cropped, _ in crops:
            cell_img, _ = place_in_canvas(cropped, canvas_size=cell_size, align="bottom", pad=pad, forced_scale=forced_scale)
            atlas.paste(cell_img, (c * cell_size, 0))

        rel_path = f"sprites/anim/{entity_key}/atlas_states.png"
        out_path = OUT_BASE / rel_path
        out_path.parent.mkdir(parents=True, exist_ok=True)
        atlas.save(out_path, format="PNG", optimize=True)
        states_str = ", ".join(spec["states"])
        print(f"  [OK] {entity_key + '_atlas_states':26s} -> public/assets/{rel_path} (1024x256: {states_str})")
        entries.append(
            {
                "id": f"{entity_key}_atlas_states",
                "category": spec["category"],
                "batch": 4,
                "path": f"/assets/{rel_path}",
                "sourceRaw": f"/assets/raw/{raw_filename}",
                "width": cell_size * 4,
                "height": cell_size,
                "cols": 4,
                "rows": 1,
                "cellSize": cell_size,
                "states": spec["states"],
                "atlasType": "states",
                "anchor": "bottom-center",
                "bottomPaddingPx": pad,
                "recommendedWorldScale": spec["worldScale"],
                "worldScale": spec["worldScale"],
                "spriteTo3DMode": "multiview-16dir",
                "usage": f"{spec['description']} — 4x1 state pose atlas: [{states_str}]",
            }
        )
    return entries


def process_batch4() -> list[dict]:
    """Process Batch 4 (v4.0): 12 equip/gate/chat icons + 11 16-dir atlases + 11 multi-state atlases."""
    print("\n--- Batch 4 (v4.0: 12 Equip/Gate/Chat Icons + 11x 16-Dir Turnarounds + 11x State Atlases) ---\n")
    batch4_assets: list[dict] = []

    # B4-00. 10 Equipment Icons + Fence Gate + Harbor Chat (4x3 on magenta)
    batch4_assets.extend(
        process_grid_sheet(
            "icons_equip_gate_4x3.jpg",
            cols=4,
            rows=3,
            chroma="magenta",
            cell_specs=[
                {"id": "equip_oak_crook", "col": 0, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/equip_oak_crook.png", "usage": "Oak shepherd crook equipment icon (common rancher weapon)"},
                {"id": "equip_golden_shears", "col": 1, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/equip_golden_shears.png", "usage": "Golden wool shears equipment icon (rare rancher weapon)"},
                {"id": "equip_copper_can", "col": 2, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/equip_copper_can.png", "usage": "Copper watering can equipment icon (uncommon gardener weapon)"},
                {"id": "equip_spirit_can", "col": 3, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/equip_spirit_can.png", "usage": "Spirit dewdrop watering can equipment icon (epic gardener weapon)"},
                {"id": "equip_iron_sword", "col": 0, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/equip_iron_sword.png", "usage": "Forged iron broadsword equipment icon (uncommon guard weapon)"},
                {"id": "equip_pirate_cutlass", "col": 1, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/equip_pirate_cutlass.png", "usage": "Pirate king cutlass equipment icon (epic guard weapon)"},
                {"id": "equip_straw_hat", "col": 2, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/equip_straw_hat.png", "usage": "Straw sunhat equipment icon (common universal hat)"},
                {"id": "equip_captain_hat", "col": 3, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/equip_captain_hat.png", "usage": "Naval captain tricorne hat equipment icon (rare universal hat)"},
                {"id": "equip_oak_shield", "col": 0, "row": 2, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/equip_oak_shield.png", "usage": "Oak round shield equipment icon (uncommon guard accessory)"},
                {"id": "equip_clover_charm", "col": 1, "row": 2, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/equip_clover_charm.png", "usage": "Lucky four-leaf clover charm equipment icon (rare universal accessory)"},
                {"id": "icon_fence_gate", "col": 2, "row": 2, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_fence_gate.png", "usage": "Wooden fence gate build tool icon (allows workers inside enclosed pastures)"},
                {"id": "icon_harbor_chat", "col": 3, "row": 2, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_harbor_chat.png", "usage": "Online harbor social & chat channel icon"},
            ],
        )
    )

    # B4-01 ~ B4-11. All 11 Core Entities 16-Direction Turnaround Atlases (3x3 = 9 angles + mirror)
    turn16_specs: list[tuple[str, str, str, float, str, Literal["green", "magenta"]]] = [
        ("turn16_chicken.jpg", "chicken", "animal_anim", 1.05, "Adult farm hen 16-direction turnaround", "green"),
        ("turn16_pig.jpg", "pig", "animal_anim", 1.35, "Adult truffle pig 16-direction turnaround", "green"),
        ("turn16_alpaca.jpg", "alpaca", "animal_anim", 1.55, "Adult cloud alpaca 16-direction turnaround", "green"),
        ("turn16_deer.jpg", "deer", "animal_anim", 1.65, "Adult starlight deer 16-direction turnaround", "green"),
        ("turn16_sheep.jpg", "sheep", "animal_anim", 1.35, "Adult fluffy sheep 16-direction turnaround", "green"),
        ("turn16_cow.jpg", "cow", "animal_anim", 1.55, "Adult dairy cow 16-direction turnaround", "green"),
        ("turn16_rancher.jpg", "rancher", "worker_anim", 1.35, "Island rancher 16-direction turnaround", "green"),
        ("turn16_gardener.jpg", "gardener", "worker_anim", 1.35, "Orchard gardener 16-direction turnaround", "magenta"),
        ("turn16_guard.jpg", "guard", "worker_anim", 1.35, "Island guard 16-direction turnaround", "green"),
        ("turn16_pirate.jpg", "pirate", "pirate_anim", 1.8, "Pirate raider 16-direction turnaround", "green"),
        ("turn16_pirate_boss.jpg", "pirate_boss", "pirate_anim", 2.35, "Pirate captain boss 16-direction turnaround", "green"),
    ]
    for raw_file, entity_key, cat, scale, desc, chroma in turn16_specs:
        batch4_assets.append(process_turn16_atlas(raw_file, entity_key, cat, scale, desc, chroma=chroma))

    # B4-12 ~ B4-15. All 11 Core Entities Multi-State Pose Atlases (4x1 = 4 states per entity)
    batch4_assets.extend(
        process_states_sheet(
            "states_animals_a.jpg",
            [
                {"entity": "chicken", "category": "animal_anim", "worldScale": 1.05, "states": ["eat", "happy", "scared", "sleep"], "description": "Adult farm hen"},
                {"entity": "sheep", "category": "animal_anim", "worldScale": 1.35, "states": ["eat", "happy", "scared", "sleep"], "description": "Adult fluffy sheep"},
                {"entity": "cow", "category": "animal_anim", "worldScale": 1.55, "states": ["eat", "happy", "scared", "sleep"], "description": "Adult dairy cow"},
            ],
            chroma="green",
        )
    )
    batch4_assets.extend(
        process_states_sheet(
            "states_animals_b.jpg",
            [
                {"entity": "pig", "category": "animal_anim", "worldScale": 1.35, "states": ["dig", "happy", "scared", "sleep"], "description": "Adult truffle pig"},
                {"entity": "alpaca", "category": "animal_anim", "worldScale": 1.55, "states": ["eat", "happy", "scared", "sleep"], "description": "Adult cloud alpaca"},
                {"entity": "deer", "category": "animal_anim", "worldScale": 1.65, "states": ["eat", "happy", "scared", "sleep"], "description": "Adult starlight deer"},
            ],
            chroma="green",
        )
    )
    batch4_assets.extend(
        process_states_sheet(
            "states_workers.jpg",
            [
                {"entity": "rancher", "category": "worker_anim", "worldScale": 1.35, "states": ["work", "harvest", "cheer", "rest"], "description": "Island rancher"},
                {"entity": "gardener", "category": "worker_anim", "worldScale": 1.35, "states": ["water", "fertilize", "harvest", "rest"], "description": "Orchard gardener"},
                {"entity": "guard", "category": "worker_anim", "worldScale": 1.35, "states": ["fight", "rally", "patrol_safe", "rest"], "description": "Island guard"},
            ],
            chroma="magenta",
        )
    )
    batch4_assets.extend(
        process_states_sheet(
            "states_pirates.jpg",
            [
                {"entity": "pirate", "category": "pirate_anim", "worldScale": 1.8, "states": ["attack", "loot", "hit", "defeat"], "description": "Pirate raider"},
                {"entity": "pirate_boss", "category": "pirate_anim", "worldScale": 2.35, "states": ["attack", "loot", "hit", "defeat"], "description": "Pirate captain boss"},
            ],
            chroma="green",
        )
    )

    for item in batch4_assets:
        item["batch"] = 4
        if item["category"] == "icon":
            item["spriteTo3DMode"] = "none"

    build_preview_contact_sheet([a for a in batch4_assets if a["category"] == "icon"], ROOT / "docs" / "ASSET_PREVIEW_BATCH4_ICONS.png", cols=4)
    build_preview_contact_sheet([a for a in batch4_assets if a.get("atlasType") == "16dir"], ROOT / "docs" / "ASSET_PREVIEW_BATCH4_16DIR.png", cols=4)
    build_preview_contact_sheet([a for a in batch4_assets if a.get("atlasType") == "states"], ROOT / "docs" / "ASSET_PREVIEW_BATCH4_STATES.png", cols=2, tile_w=520, tile_h=150)
    return batch4_assets


def process_batch5a() -> list[dict]:
    """Process Batch 5A (v5.0): 8 UI icons (daily orders & medal shop) + 2 exclusive props."""
    print("\n--- Batch 5A (v5.0: 8 Daily Order & Medal Shop Icons + 2 Exclusive Building Props) ---\n")
    batch5a_assets: list[dict] = []

    batch5a_assets.extend(
        process_grid_sheet(
            "flow_batch5a_icons.jpg",
            cols=4,
            rows=2,
            chroma="white",
            min_speck_pixels=25,
            cell_specs=[
                {"id": "icon_medal", "col": 0, "row": 0, "size": 256, "pad": 16, "align": "center", "category": "icon", "out": "icons/icon_medal.png", "usage": "Harbor defense medal currency icon for Medal Shop & pirate rewards"},
                {"id": "icon_order_board", "col": 1, "row": 0, "size": 256, "pad": 16, "align": "center", "category": "icon", "out": "icons/icon_order_board.png", "usage": "Daily harbor orders notice board tab & banner icon"},
                {"id": "icon_daily_chest", "col": 2, "row": 0, "size": 256, "pad": 16, "align": "center", "category": "icon", "out": "icons/icon_daily_chest.png", "usage": "Daily 3/3 harbor orders completion bonus treasure chest icon"},
                {"id": "icon_promote_scroll", "col": 3, "row": 0, "size": 256, "pad": 16, "align": "center", "category": "icon", "out": "icons/icon_promote_scroll.png", "usage": "Worker rarity promotion scroll consumable icon (Medal Shop)"},
                {"id": "icon_golden_feed", "col": 0, "row": 1, "size": 256, "pad": 16, "align": "center", "category": "icon", "out": "icons/icon_golden_feed.png", "usage": "Starlight golden animal feed sack consumable icon (Medal Shop)"},
                {"id": "icon_hearth_rune", "col": 1, "row": 1, "size": 256, "pad": 16, "align": "center", "category": "icon", "out": "icons/icon_hearth_rune.png", "white_min": 195, "white_sat": 68, "remove_interior_holes": False, "usage": "Island hearth blessing rune permanent perk icon (Medal Shop)"},
                {"id": "icon_lighthouse_mini", "col": 2, "row": 1, "size": 256, "pad": 16, "align": "center", "category": "icon", "out": "icons/icon_lighthouse_mini.png", "usage": "Miniature coastal lighthouse build & blueprint icon (Medal Shop)"},
                {"id": "icon_golden_gate", "col": 3, "row": 1, "size": 256, "pad": 16, "align": "center", "category": "icon", "out": "icons/icon_golden_gate.png", "usage": "Gilded honor fence gate build & blueprint icon (Medal Shop)"},
            ],
        )
    )

    batch5a_assets.extend(
        process_grid_sheet(
            "flow_batch5a_props.jpg",
            cols=2,
            rows=1,
            chroma="white",
            min_speck_pixels=50,
            cell_specs=[
                {"id": "prop_lighthouse_mini", "col": 0, "row": 0, "size": 384, "pad": 10, "align": "bottom", "category": "prop", "out": "sprites/props/prop_lighthouse_mini.png", "worldScale": 2.3, "usage": "Medal Shop exclusive miniature coastal stone lighthouse prop (+50% animal mood recovery within 2 tiles)"},
                {"id": "prop_golden_gate", "col": 1, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "prop", "out": "sprites/props/prop_golden_gate.png", "worldScale": 1.35, "usage": "Medal Shop exclusive gilded honor fence gate prop (worker passable, +10% enclosed animal production)"},
            ],
        )
    )

    for item in batch5a_assets:
        item["batch"] = 5
        item["spriteTo3DMode"] = "none" if item["category"] == "icon" else "sculpt-rounded"

    build_preview_contact_sheet(batch5a_assets, ROOT / "docs" / "ASSET_PREVIEW_BATCH5A.png", cols=5)
    return batch5a_assets


def build_preview_contact_sheet(entries: list[dict], out_path: Path, cols: int = 6, tile_w: int = 220, tile_h: int | None = None) -> None:
    """Render a visual QA sheet showing every processed PNG over sky-blue & dark-slate."""
    tile_h = tile_h or tile_w
    rows = (len(entries) + cols - 1) // cols
    header = 28
    sheet = Image.new("RGB", (cols * tile_w, rows * (tile_h + header)), (32, 38, 48))
    draw = ImageDraw.Draw(sheet)

    for idx, entry in enumerate(entries):
        c = idx % cols
        r = idx // cols
        x0 = c * tile_w
        y0 = r * (tile_h + header)

        # Split background: left half sky-blue (in-game sea/sky), right half dark slate (reveals bright fringes)
        draw.rectangle([x0, y0, x0 + tile_w // 2, y0 + tile_h], fill=(116, 196, 232))
        draw.rectangle([x0 + tile_w // 2, y0, x0 + tile_w, y0 + tile_h], fill=(38, 44, 58))
        draw.rectangle([x0, y0 + tile_h, x0 + tile_w, y0 + tile_h + header], fill=(24, 28, 36))
        draw.rectangle([x0, y0, x0 + tile_w - 1, y0 + tile_h + header - 1], outline=(70, 80, 96))

        asset_path = ROOT / "public" / entry["path"].lstrip("/")
        im = Image.open(asset_path).convert("RGBA")
        scale = min((tile_w - 16) / im.width, (tile_h - 16) / im.height)
        fit_w = max(1, int(round(im.width * scale)))
        fit_h = max(1, int(round(im.height * scale)))
        im_fit = im.resize((fit_w, fit_h), Image.Resampling.NEAREST)
        sheet.paste(im_fit, (x0 + (tile_w - fit_w) // 2, y0 + (tile_h - fit_h) // 2), im_fit)
        draw.text((x0 + 8, y0 + tile_h + 6), entry["id"], fill=(240, 235, 210))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, format="PNG")
    print(f"Preview contact sheet saved to: {out_path}")


def main() -> None:
    print("Processing 创世界 (Create World) MVP Pixel Assets...\n")
    manifest_assets: list[dict] = []

    # 1. Seamless 3D Textures
    manifest_assets.append(
        process_seamless_texture(
            "tile_grass.jpg",
            "textures/tile_grass.png",
            "tile_grass",
            "3D island top grass ground texture (repeat per grid tile)",
            size=512,
        )
    )
    manifest_assets.append(
        process_seamless_texture(
            "tile_wood_plank.jpg",
            "textures/tile_wood_plank.png",
            "tile_wood_plank",
            "3D wooden fences, piers, and inter-island wooden bridges texture",
            size=512,
        )
    )

    # 2. Sheep Sprites (shared species scale so baby < adult naturally!)
    manifest_assets.extend(
        process_grid_sheet(
            "sprite_sheep_sheet.jpg",
            cols=2,
            rows=2,
            chroma="green",
            shared_scale=True,
            cell_specs=[
                {"id": "sheep_baby_idle", "col": 0, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/sheep_baby_idle.png", "worldScale": 1.35, "usage": "Baby lamb idle billboard sprite (faces right; flipX for left)"},
                {"id": "sheep_baby_walk", "col": 1, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/sheep_baby_walk.png", "worldScale": 1.35, "usage": "Baby lamb hopping/walking frame"},
                {"id": "sheep_adult_idle", "col": 0, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/sheep_adult_idle.png", "worldScale": 1.35, "usage": "Adult fluffy sheep idle billboard sprite"},
                {"id": "sheep_adult_eat", "col": 1, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/sheep_adult_eat.png", "worldScale": 1.35, "usage": "Adult sheep grazing / eating frame"},
            ],
        )
    )

    # 3. Cow Sprites (shared species scale so calf < adult cow naturally!)
    manifest_assets.extend(
        process_grid_sheet(
            "sprite_cow_sheet.jpg",
            cols=2,
            rows=2,
            chroma="green",
            shared_scale=True,
            cell_specs=[
                {"id": "cow_baby_idle", "col": 0, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/cow_baby_idle.png", "worldScale": 1.55, "usage": "Baby calf idle billboard sprite (faces right; flipX for left)"},
                {"id": "cow_baby_walk", "col": 1, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/cow_baby_walk.png", "worldScale": 1.55, "usage": "Baby calf walking frame"},
                {"id": "cow_adult_idle", "col": 0, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/cow_adult_idle.png", "worldScale": 1.55, "usage": "Adult spotted dairy cow with golden bell idle sprite"},
                {"id": "cow_adult_eat", "col": 1, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/cow_adult_eat.png", "worldScale": 1.55, "usage": "Adult dairy cow grazing / eating frame"},
            ],
        )
    )

    # 4. Merchant Ship (1x1 high-detail sprite)
    manifest_assets.extend(
        process_grid_sheet(
            "sprite_merchant_ship.jpg",
            cols=1,
            rows=1,
            chroma="green",
            cell_specs=[
                {"id": "merchant_ship", "col": 0, "row": 0, "size": 512, "pad": 12, "align": "bottom", "category": "prop", "out": "sprites/props/merchant_ship.png", "worldScale": 4.2, "usage": "Sea merchant sailboat sprite bobbing beside island pier (clickable to open trade modal)"},
            ],
        )
    )

    # 5. Props & Merchant Captain Portrait (2x2)
    manifest_assets.extend(
        process_grid_sheet(
            "sprite_props_merchant.jpg",
            cols=2,
            rows=2,
            chroma="green",
            cell_specs=[
                {"id": "fence_segment", "col": 0, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "prop", "out": "sprites/props/fence_segment.png", "worldScale": 1.15, "usage": "2.5D fence preview / UI card illustration (in-world fences can use 3D posts+rails textured with tile_wood_plank.png)"},
                {"id": "hay_trough", "col": 1, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "prop", "out": "sprites/props/hay_trough.png", "worldScale": 1.2, "usage": "Lv.2 wooden hay feeding trough prop (boosts livestock growth speed)"},
                {"id": "barn_shed", "col": 0, "row": 1, "size": 384, "pad": 10, "align": "bottom", "category": "prop", "out": "sprites/props/barn_shed.png", "worldScale": 2.4, "usage": "Lv.3 island barn / workshop building billboard"},
                {"id": "merchant_captain", "col": 1, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "npc", "out": "sprites/npcs/merchant_captain.png", "worldScale": None, "usage": "Sea-merchant captain NPC portrait for trade dialog & market news banners"},
            ],
        )
    )

    # 6. UI & Resource Icons (3x2)
    manifest_assets.extend(
        process_grid_sheet(
            "icons_items_sheet.jpg",
            cols=3,
            rows=2,
            chroma="green",
            cell_specs=[
                {"id": "icon_milk", "col": 0, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_milk.png", "usage": "Fresh milk produce icon (inventory, floating harvest bubble, merchant UI)"},
                {"id": "icon_wool", "col": 1, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_wool.png", "usage": "Fluffy wool produce icon (inventory, floating harvest bubble, merchant UI)"},
                {"id": "icon_coin", "col": 2, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_coin.png", "usage": "Gold coin currency icon (HUD, prices, floating coin particles)"},
                {"id": "icon_fence", "col": 0, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_fence.png", "usage": "Wooden fence build tool button icon"},
                {"id": "icon_hay", "col": 1, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_hay.png", "usage": "Hay feed / Lv.2 feeding trough icon"},
                {"id": "icon_map", "col": 2, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_map.png", "usage": "Sea chart / buy new island expansion button icon"},
            ],
        )
    )

    # 7. Island Nature Props (2x2 on magenta #FF00FF)
    manifest_assets.extend(
        process_grid_sheet(
            "sprite_nature_sheet.jpg",
            cols=2,
            rows=2,
            chroma="magenta",
            cell_specs=[
                {"id": "tree_oak", "col": 0, "row": 0, "size": 384, "pad": 10, "align": "bottom", "category": "nature", "out": "sprites/props/tree_oak.png", "worldScale": 2.4, "usage": "Lush meadow oak tree prop for main & flower islands"},
                {"id": "tree_palm", "col": 1, "row": 0, "size": 384, "pad": 10, "align": "bottom", "category": "nature", "out": "sprites/props/tree_palm.png", "worldScale": 2.5, "usage": "Tropical coconut palm tree prop for Lv.3 tropical island & coastlines"},
                {"id": "bush_flower", "col": 0, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "nature", "out": "sprites/props/bush_flower.png", "worldScale": 1.15, "usage": "Flowering meadow bush decoration (Lv.2 Flower Island signature prop)"},
                {"id": "rock_mossy", "col": 1, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "nature", "out": "sprites/props/rock_mossy.png", "worldScale": 1.15, "usage": "Mossy coastal island boulder decoration"},
            ],
        )
    )

    for item in manifest_assets:
        item["batch"] = 1
    batch1_assets = list(manifest_assets)

    print("\n--- Batch 2 (v2.0 Expansion: 4 Animals, Orchard, Pirates, Workers, Icons, Snow) ---\n")
    batch2_assets: list[dict] = []

    # B2-01. Chicken Sprites (shared species scale)
    batch2_assets.extend(
        process_grid_sheet(
            "sprite_chicken_sheet.jpg",
            cols=2,
            rows=2,
            chroma="green",
            shared_scale=True,
            cell_specs=[
                {"id": "chicken_baby_idle", "col": 0, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/chicken_baby_idle.png", "worldScale": 1.05, "usage": "Baby yellow chick idle sprite (faces right; flipX for left)"},
                {"id": "chicken_baby_walk", "col": 1, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/chicken_baby_walk.png", "worldScale": 1.05, "usage": "Baby chick hopping/walking frame"},
                {"id": "chicken_adult_idle", "col": 0, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/chicken_adult_idle.png", "worldScale": 1.05, "usage": "Adult plump farm hen idle sprite"},
                {"id": "chicken_adult_eat", "col": 1, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/chicken_adult_eat.png", "worldScale": 1.05, "usage": "Adult hen pecking ground frame"},
            ],
        )
    )

    # B2-02. Pig Sprites (shared species scale)
    batch2_assets.extend(
        process_grid_sheet(
            "sprite_pig_sheet.jpg",
            cols=2,
            rows=2,
            chroma="green",
            shared_scale=True,
            cell_specs=[
                {"id": "pig_baby_idle", "col": 0, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/pig_baby_idle.png", "worldScale": 1.35, "usage": "Baby rosy piglet idle sprite"},
                {"id": "pig_baby_walk", "col": 1, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/pig_baby_walk.png", "worldScale": 1.35, "usage": "Baby piglet trotting frame"},
                {"id": "pig_adult_idle", "col": 0, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/pig_adult_idle.png", "worldScale": 1.35, "usage": "Adult truffle pig idle sprite"},
                {"id": "pig_adult_eat", "col": 1, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/pig_adult_eat.png", "worldScale": 1.35, "usage": "Adult pig sniffing ground for truffles frame"},
            ],
        )
    )

    # B2-03. Alpaca Sprites (shared species scale)
    batch2_assets.extend(
        process_grid_sheet(
            "sprite_alpaca_sheet.jpg",
            cols=2,
            rows=2,
            chroma="green",
            shared_scale=True,
            cell_specs=[
                {"id": "alpaca_baby_idle", "col": 0, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/alpaca_baby_idle.png", "worldScale": 1.55, "usage": "Baby cloud alpaca idle sprite"},
                {"id": "alpaca_baby_walk", "col": 1, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/alpaca_baby_walk.png", "worldScale": 1.55, "usage": "Baby alpaca prancing frame"},
                {"id": "alpaca_adult_idle", "col": 0, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/alpaca_adult_idle.png", "worldScale": 1.55, "usage": "Adult fluffy cream alpaca idle sprite"},
                {"id": "alpaca_adult_eat", "col": 1, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/alpaca_adult_eat.png", "worldScale": 1.55, "usage": "Adult alpaca grazing frame"},
            ],
        )
    )

    # B2-04. Deer Sprites (shared species scale)
    batch2_assets.extend(
        process_grid_sheet(
            "sprite_deer_sheet.jpg",
            cols=2,
            rows=2,
            chroma="green",
            shared_scale=True,
            cell_specs=[
                {"id": "deer_baby_idle", "col": 0, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/deer_baby_idle.png", "worldScale": 1.65, "usage": "Baby spotted fawn idle sprite"},
                {"id": "deer_baby_walk", "col": 1, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/deer_baby_walk.png", "worldScale": 1.65, "usage": "Baby fawn leaping frame"},
                {"id": "deer_adult_idle", "col": 0, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/deer_adult_idle.png", "worldScale": 1.65, "usage": "Adult meadow deer with golden antlers idle sprite"},
                {"id": "deer_adult_eat", "col": 1, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "animal", "out": "sprites/animals/deer_adult_eat.png", "worldScale": 1.65, "usage": "Adult deer bowing/drinking frame"},
            ],
        )
    )

    # B2-05. Orchard Fruiting Trees (2x2 on magenta)
    batch2_assets.extend(
        process_grid_sheet(
            "sprite_orchard_trees.jpg",
            cols=2,
            rows=2,
            chroma="magenta",
            cell_specs=[
                {"id": "tree_apple_fruiting", "col": 0, "row": 0, "size": 384, "pad": 10, "align": "bottom", "category": "orchard", "out": "sprites/orchard/tree_apple_fruiting.png", "worldScale": 2.35, "usage": "Fruiting apple orchard tree"},
                {"id": "tree_orange_fruiting", "col": 1, "row": 0, "size": 384, "pad": 10, "align": "bottom", "category": "orchard", "out": "sprites/orchard/tree_orange_fruiting.png", "worldScale": 2.35, "usage": "Fruiting sweet orange orchard tree"},
                {"id": "tree_coconut_fruiting", "col": 0, "row": 1, "size": 384, "pad": 10, "align": "bottom", "category": "orchard", "out": "sprites/orchard/tree_coconut_fruiting.png", "worldScale": 2.5, "usage": "Fruiting golden coconut palm orchard tree"},
                {"id": "tree_peach_fruiting", "col": 1, "row": 1, "size": 384, "pad": 10, "align": "bottom", "category": "orchard", "out": "sprites/orchard/tree_peach_fruiting.png", "worldScale": 2.45, "usage": "Fruiting golden peach mystical orchard tree"},
            ],
        )
    )

    # B2-06. Orchard Growth Stages & Smithy Forge (2x2 on magenta)
    batch2_assets.extend(
        process_grid_sheet(
            "sprite_orchard_stages.jpg",
            cols=2,
            rows=2,
            chroma="magenta",
            cell_specs=[
                {"id": "orchard_sapling", "col": 0, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "orchard", "out": "sprites/orchard/orchard_sapling.png", "worldScale": 1.15, "usage": "Orchard seedling stage (staked sapling)"},
                {"id": "orchard_growing", "col": 1, "row": 0, "size": 384, "pad": 10, "align": "bottom", "category": "orchard", "out": "sprites/orchard/orchard_growing.png", "worldScale": 1.75, "usage": "Orchard young leafy growing tree stage"},
                {"id": "orchard_blooming", "col": 0, "row": 1, "size": 384, "pad": 10, "align": "bottom", "category": "orchard", "out": "sprites/orchard/orchard_blooming.png", "worldScale": 2.25, "usage": "Orchard flowering/blooming stage before fruiting"},
                {"id": "smithy_forge", "col": 1, "row": 1, "size": 384, "pad": 10, "align": "bottom", "category": "prop", "out": "sprites/props/smithy_forge.png", "worldScale": 2.3, "usage": "Lv.2 Island Blacksmith Smithy Workshop building for crafting worker equipment"},
            ],
        )
    )

    # B2-07. Pirates & Watchtower (2x2 on green)
    batch2_assets.extend(
        process_grid_sheet(
            "sprite_pirates_sheet.jpg",
            cols=2,
            rows=2,
            chroma="green",
            cell_specs=[
                {"id": "pirate_ship", "col": 0, "row": 0, "size": 512, "pad": 12, "align": "bottom", "category": "pirate", "out": "sprites/pirates/pirate_ship.png", "worldScale": 4.2, "usage": "Dark wooden pirate sloop with skull sail for raid warnings & landings"},
                {"id": "pirate_raider", "col": 1, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "pirate", "out": "sprites/pirates/pirate_raider.png", "worldScale": 1.3, "usage": "Pirate raider unit carrying wooden club (faces right)"},
                {"id": "pirate_boss", "col": 0, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "pirate", "out": "sprites/pirates/pirate_boss.png", "worldScale": 1.55, "usage": "Pirate captain boss unit with tricorne hat and cutlass"},
                {"id": "watchtower", "col": 1, "row": 1, "size": 384, "pad": 10, "align": "bottom", "category": "pirate", "out": "sprites/pirates/watchtower.png", "worldScale": 2.4, "usage": "Lv.2 Coastal wooden watchtower with coconut catapult defense"},
            ],
        )
    )

    # B2-08. Island Workers (3x2 on green, shared scale across all 3 roles & poses)
    batch2_assets.extend(
        process_grid_sheet(
            "sprite_workers_sheet.jpg",
            cols=3,
            rows=2,
            chroma="green",
            shared_scale=True,
            cell_specs=[
                {"id": "worker_rancher_idle", "col": 0, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "worker", "out": "sprites/workers/rancher_idle.png", "worldScale": 1.35, "usage": "Rancher island worker idle sprite"},
                {"id": "worker_gardener_idle", "col": 1, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "worker", "out": "sprites/workers/gardener_idle.png", "worldScale": 1.35, "usage": "Orchard gardener island worker idle sprite"},
                {"id": "worker_guard_idle", "col": 2, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "worker", "out": "sprites/workers/guard_idle.png", "worldScale": 1.35, "usage": "Island guard worker idle sprite"},
                {"id": "worker_rancher_action", "col": 0, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "worker", "out": "sprites/workers/rancher_action.png", "worldScale": 1.35, "usage": "Rancher brushing/feeding active pose"},
                {"id": "worker_gardener_action", "col": 1, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "worker", "out": "sprites/workers/gardener_action.png", "worldScale": 1.35, "usage": "Gardener pouring watering can active pose"},
                {"id": "worker_guard_action", "col": 2, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "worker", "out": "sprites/workers/guard_action.png", "worldScale": 1.35, "usage": "Guard swinging sword combat pose"},
            ],
        )
    )

    # B2-09. Produce & Fruit UI Icons (4x2 on magenta)
    batch2_assets.extend(
        process_grid_sheet(
            "icons_produce_fruits.jpg",
            cols=4,
            rows=2,
            chroma="magenta",
            cell_specs=[
                {"id": "icon_egg", "col": 0, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_egg.png", "usage": "Farm egg produce UI icon"},
                {"id": "icon_truffle", "col": 1, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_truffle.png", "usage": "Black truffle produce UI icon"},
                {"id": "icon_alpaca_wool", "col": 2, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_alpaca_wool.png", "usage": "Fluffy cloud alpaca wool yarn UI icon"},
                {"id": "icon_dewdrop", "col": 3, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_dewdrop.png", "usage": "Crystal dewdrop vial produce UI icon"},
                {"id": "icon_apple", "col": 0, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_apple.png", "usage": "Red apple fruit UI icon"},
                {"id": "icon_orange", "col": 1, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_orange.png", "usage": "Sweet orange fruit UI icon"},
                {"id": "icon_coconut", "col": 2, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_coconut.png", "usage": "Tropical coconut fruit UI icon"},
                {"id": "icon_peach", "col": 3, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_peach.png", "usage": "Golden peach fruit UI icon"},
            ],
        )
    )

    # B2-10. Tools, Equipment & Misc Icons (4x2 on green)
    batch2_assets.extend(
        process_grid_sheet(
            "icons_equipment_misc.jpg",
            cols=4,
            rows=2,
            chroma="green",
            cell_specs=[
                {"id": "icon_crook", "col": 0, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_crook.png", "usage": "Shepherd staff crook equipment icon"},
                {"id": "icon_watercan", "col": 1, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_watercan.png", "usage": "Golden watering can equipment / orchard watering icon"},
                {"id": "icon_sword", "col": 2, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_sword.png", "usage": "Pirate cutlass / iron sword weapon icon"},
                {"id": "icon_shield", "col": 3, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_shield.png", "usage": "Oak-and-iron round shield defense icon"},
                {"id": "icon_hat", "col": 0, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_hat.png", "usage": "Straw sunhat headgear equipment icon"},
                {"id": "icon_chest", "col": 1, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_chest.png", "usage": "Pirate treasure chest reward icon"},
                {"id": "icon_fertilizer", "col": 2, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_fertilizer.png", "usage": "Organic pasture fertilizer sack icon"},
                {"id": "icon_brush", "col": 3, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_brush.png", "usage": "Animal grooming brush interaction icon"},
            ],
        )
    )

    # B2-11. Snow Island Seamless Texture
    batch2_assets.append(
        process_seamless_texture(
            "tile_snow_ice.jpg",
            "textures/tile_snow.png",
            "tile_snow",
            "3D Snow Pine Island (island_snow) seamless winter snow & frost ground texture",
            size=512,
        )
    )

    # B2-12. Pirate Raid Damage, Memorial & Island Core Lighthouse (2x2 on magenta)
    batch2_assets.extend(
        process_grid_sheet(
            "sprite_raid_damage_sheet.jpg",
            cols=2,
            rows=2,
            chroma="magenta",
            cell_specs=[
                {"id": "ruin_damaged", "col": 0, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "pirate", "out": "sprites/pirates/ruin_damaged.png", "worldScale": 1.6, "usage": "Damaged wooden structure rubble left after normal/danger pirate raids (repairable at 40% cost)"},
                {"id": "tree_stump_damaged", "col": 1, "row": 0, "size": 256, "pad": 8, "align": "bottom", "category": "pirate", "out": "sprites/pirates/tree_stump_damaged.png", "worldScale": 1.4, "usage": "Charred orchard tree stump left when pirates destroy a fruit tree"},
                {"id": "memorial_marker", "col": 0, "row": 1, "size": 256, "pad": 8, "align": "bottom", "category": "pirate", "out": "sprites/pirates/memorial_marker.png", "worldScale": 1.15, "usage": "Gentle wooden memorial marker left when an animal or guard falls in normal/danger pirate raids"},
                {"id": "island_hearth", "col": 1, "row": 1, "size": 384, "pad": 10, "align": "bottom", "category": "prop", "out": "sprites/props/island_hearth.png", "worldScale": 2.9, "usage": "Main island core lighthouse landmark (survival HP target in normal/danger pirate raids)"},
            ],
        )
    )

    # B2-13. Pirate Difficulty Badges & Survival UI Icons (4x2 on magenta)
    batch2_assets.extend(
        process_grid_sheet(
            "icons_survival_modes.jpg",
            cols=4,
            rows=2,
            chroma="magenta",
            cell_specs=[
                {"id": "icon_mode_cozy", "col": 0, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_mode_cozy.png", "usage": "Cozy pirate difficulty mode badge (0% destroy/kill; online days 0-7)"},
                {"id": "icon_mode_normal", "col": 1, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_mode_normal.png", "usage": "Normal pirate difficulty mode badge (probabilistic destroy/kill; online days 7-30)"},
                {"id": "icon_mode_danger", "col": 2, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_mode_danger.png", "usage": "Danger pirate difficulty mode badge (100% destroy/kill; online days 30+)"},
                {"id": "icon_hourglass", "col": 3, "row": 0, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_hourglass.png", "usage": "Online island survival time leaderboard tab & HUD timer icon"},
                {"id": "icon_repair_hammer", "col": 0, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_repair_hammer.png", "usage": "Repair damaged ruins and island core lighthouse button icon"},
                {"id": "icon_warning_bell", "col": 1, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_warning_bell.png", "usage": "Pirate raid incoming 30s warning banner & rally bell icon"},
                {"id": "icon_fire_damage", "col": 2, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_fire_damage.png", "usage": "Building damage / fire alert bubble & raid report icon"},
                {"id": "icon_skull_cross", "col": 3, "row": 1, "size": 128, "pad": 10, "align": "center", "category": "icon", "out": "icons/icon_skull_cross.png", "usage": "Pirate threat / casualty / island fall report icon"},
            ],
        )
    )

    for item in batch2_assets:
        item["batch"] = 2

    print("\n--- Batch 3 Tier 1 (v3.0 Visual Overhaul: Realistic Water/Env Textures & 4x3 Multi-View Walk Cycles) ---\n")
    batch3_assets: list[dict] = []

    # B3-01. Sunlit Ocean Water Caustics Texture
    batch3_assets.append(
        process_seamless_texture(
            "tile_water_caustics.jpg",
            "textures/tile_water_caustics.png",
            "tile_water_caustics",
            "Stylized sunlit turquoise ocean caustics & ripple overlay for Ocean v3 shader",
            size=512,
            smooth=True,
        )
    )

    # B3-02. 2x2 Island Shore & 3D Building Material Atlas
    batch3_assets.extend(
        process_quadrant_textures(
            "tile_sand_cliff_atlas.jpg",
            quads=[
                {"id": "tile_sand_shore", "col": 0, "row": 0, "out": "textures/tile_sand_shore.png", "usage": "Warm golden beach sand with shells for 3D island shoreline edges"},
                {"id": "tile_cliff_rock", "col": 1, "row": 0, "out": "textures/tile_cliff_rock.png", "usage": "Rugged coastal cliff rock & soil texture for 3D island base cliffs"},
                {"id": "tile_roof_shingles", "col": 0, "row": 1, "out": "textures/tile_roof_shingles.png", "usage": "Terracotta & oak roof shingles texture for true 3D barn/smithy/watchtower roofs"},
                {"id": "tile_stone_brick", "col": 1, "row": 1, "out": "textures/tile_stone_brick.png", "usage": "Whitewashed coastal stone bricks texture for true 3D lighthouse & smithy walls"},
            ],
            size=512,
            inset=10,
        )
    )

    # B3-03 ~ B3-06. Core 4x3 Multi-View Walk-Cycle Sprite Sheets
    batch3_assets.extend(process_multiview_walk_sheet("anim_sheep_multiview.jpg", "sheep", "animal_anim", 1.35, "Fluffy white sheep multi-view walk cycle"))
    batch3_assets.extend(process_multiview_walk_sheet("anim_cow_multiview.jpg", "cow", "animal_anim", 1.55, "Spotted dairy cow multi-view walk cycle"))
    batch3_assets.extend(process_multiview_walk_sheet("anim_rancher_multiview.jpg", "rancher", "worker_anim", 1.35, "Island rancher multi-view walk cycle"))
    batch3_assets.extend(process_multiview_walk_sheet("anim_guard_multiview.jpg", "guard", "worker_anim", 1.35, "Island guard multi-view walk cycle"))

    for item in batch3_assets:
        item["batch"] = 3

    manifest_assets.extend(batch2_assets)
    manifest_assets.extend(batch3_assets)
    batch4_assets = process_batch4()
    manifest_assets.extend(batch4_assets)

    # Annotate recommended rendering hint
    for item in manifest_assets:
        if item.get("batch") == 4:
            continue
        cat = item["category"]
        if cat in ("animal_anim", "worker_anim"):
            item["spriteTo3DMode"] = "multiview-hd2d"
        elif cat in ("animal", "worker", "pirate", "orchard", "nature", "prop"):
            item["spriteTo3DMode"] = "flat-extrude" if item["id"] == "fence_segment" else "sculpt-rounded"
        else:
            item["spriteTo3DMode"] = "none"

    manifest = {
        "project": "创世界 (Create World)",
        "style": "HD-2D Multi-View Cozy Pixel Island + True 3D Textured Buildings & Stylized Realistic Ocean",
        "generatedWith": "Google Flow (Nano Banana 3, 2K Original -> Crisp PNGs) + Built-in Image Generator (B2-12/B2-13)",
        "threeJsRenderingHints": {
            "colorSpace": "THREE.SRGBColorSpace",
            "magFilter": "THREE.NearestFilter (pixel sprites) / THREE.LinearMipmapLinearFilter (painterly ocean & env textures)",
            "minFilter": "THREE.NearestFilter (pixel sprites) / THREE.LinearMipmapLinearFilter (painterly ocean & env textures)",
            "generateMipmaps": False,
            "alphaTest": 0.5,
            "spriteFacingDefault": "MultiViewSprite prefers 16-dir atlas_16dir.png (9 semicircle angles + flipX) & atlas_states.png, falling back to 4x3 or static sprites",
        },
        "totalProcessedAssets": len(manifest_assets),
        "batchCounts": {"batch1": len(batch1_assets), "batch2": len(batch2_assets), "batch3": len(batch3_assets), "batch4": len(batch4_assets)},
        "assets": manifest_assets,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"\nManifest written to: {MANIFEST_PATH} ({len(manifest_assets)} total assets: {len(batch1_assets)} Batch 1 + {len(batch2_assets)} Batch 2 + {len(batch3_assets)} Batch 3 + {len(batch4_assets)} Batch 4)")

    build_preview_contact_sheet(batch1_assets, ROOT / "docs" / "ASSET_PREVIEW.png", cols=6)
    build_preview_contact_sheet(batch2_assets, ROOT / "docs" / "ASSET_PREVIEW_BATCH2.png", cols=8)
    build_preview_contact_sheet(batch3_assets, ROOT / "docs" / "ASSET_PREVIEW_BATCH3_TIER1.png", cols=8)


if __name__ == "__main__":
    import sys
    if "--atlases-only" in sys.argv:
        manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        for key in ("sheep", "cow", "rancher", "guard"):
            entry = build_multiview_atlas(key, "animal_anim" if key in ("sheep", "cow") else "worker_anim", 1.55 if key == "cow" else 1.35)
            manifest["assets"] = [item for item in manifest["assets"] if item["id"] != entry["id"]] + [entry]
        manifest["totalProcessedAssets"] = len(manifest["assets"])
        manifest["batchCounts"]["batch3"] = sum(item.get("batch") == 3 for item in manifest["assets"])
        MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    elif "--batch4-only" in sys.argv:
        manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        batch4_assets = process_batch4()
        b4_ids = {item["id"] for item in batch4_assets}
        manifest["assets"] = [item for item in manifest["assets"] if item.get("batch") != 4 and item["id"] not in b4_ids] + batch4_assets
        manifest["totalProcessedAssets"] = len(manifest["assets"])
        manifest["batchCounts"]["batch4"] = len(batch4_assets)
        manifest["threeJsRenderingHints"]["spriteFacingDefault"] = "MultiViewSprite prefers 16-dir atlas_16dir.png (9 semicircle angles + flipX) & atlas_states.png, falling back to 4x3 or static sprites"
        MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"\nManifest updated (--batch4-only): {manifest['totalProcessedAssets']} total assets (+{len(batch4_assets)} Batch 4)")
    elif "--batch5a-only" in sys.argv:
        manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        batch5a_assets = process_batch5a()
        b5_ids = {item["id"] for item in batch5a_assets}
        manifest["assets"] = [item for item in manifest["assets"] if item.get("batch") != 5 and item["id"] not in b5_ids] + batch5a_assets
        manifest["totalProcessedAssets"] = len(manifest["assets"])
        manifest["batchCounts"]["batch5a"] = len(batch5a_assets)
        MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"\nManifest updated (--batch5a-only): {manifest['totalProcessedAssets']} total assets (+{len(batch5a_assets)} Batch 5A)")
    else:
        main()
