"""Lay out a local video still as a three-by-four social cover."""

import json
import math
import os
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from random import Random

from PIL import Image, ImageChops, ImageColor, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps


ASSETS = Path(__file__).resolve().parent.parent / "assets"
BRUSH = ASSETS / "MaShanZheng-Regular.ttf"
SIZE = (1080, 1440)
STAGE_DARK = (5, 7, 11)


def load_style(filename):
    style = json.loads((ASSETS / "stage.json").read_text(encoding="utf-8"))
    if filename:
        settings = json.loads(filename.read_text(encoding="utf-8"))
        if not isinstance(settings, dict) or settings.keys() - (style.keys() | {"title_font", "subtitle_font", "layout"}):
            raise ValueError("封面风格里有无法识别的设置，请按模板填写。")
        for key in ("title_font", "subtitle_font"):
            if key in settings:
                font = Path(settings[key]).expanduser()
                settings[key] = (filename.parent / font).resolve(strict=True)
        style.update(settings)
    if style.get("layout", "stage") not in {"stage", "amber-folk"}:
        raise ValueError("未知的封面版式。")
    if style["position"] not in {"top", "middle", "bottom"} or type(style["accent"]) is not bool:
        raise ValueError("封面位置用 top、middle 或 bottom，装饰用 true 或 false。")
    if style["lettering"] not in {"handwritten", "centered"}:
        raise ValueError("大字版式用 handwritten 或 centered。")
    if not (0 <= style["shade"] <= 0.92 and 0.65 <= style["title_scale"] <= 1.15):
        raise ValueError("明暗和主字大小超过封面风格的可用范围。")
    validate_subtitle(style["subtitle"])
    return style


def validate_subtitle(subtitle):
    if not isinstance(subtitle, str) or len(subtitle) > 20 or any(char in subtitle for char in "\n\r"):
        raise ValueError("封面小字请在一行内填写 20 个字以内。")
    return subtitle.strip()


def text_font(text, size, choices):
    if any(unicodedata.category(char) in {"Cc", "Cf", "Cs"} or "\ufe00" <= char <= "\ufe0f" for char in text):
        raise ValueError("封面字含不支持的手机表情样式或不可见字符，请改用普通文字。")
    for path in choices:
        if not path or not path.is_file():
            continue
        face = ImageFont.truetype(str(path), size)
        missing_shape = bytes(face.getmask("\u0378"))
        if all(char.isspace() or bytes(face.getmask(char)) != missing_shape for char in set(text)):
            return face
    raise ValueError("随包字库缺少封面中的字，请换用带该字形的本机字体或缩短封面字。")


def available_sans():
    windows = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    return (Path("/System/Library/Fonts/STHeiti Light.ttc"), windows / "msyh.ttc",
            Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"), BRUSH)


def title_layout(text, scale, choices):
    lines = tuple(line.strip() for line in text.splitlines())
    if not 1 <= len(lines) <= 2 or not all(lines) or sum(map(len, lines)) > 32:
        raise ValueError("封面大字请填一行或两行，每行非空，合计最多 32 个字。")
    max_width = 914
    if len(lines) == 1:
        (single,) = lines
        for size in range(round(230 * scale), round(114 * scale) - 1, -6):
            font = text_font(single, size, choices)
            if font.getlength(single) <= max_width:
                return lines, font
        divisions = sorted(range(1, len(single)), key=lambda index: abs(len(single) - 2 * index))
        candidates = [(single[:i].rstrip(), single[i:].lstrip()) for i in divisions]
        candidates = [(first, second) for first, second in candidates if first and second
                      and second[0] not in "，。！？；、：）》】"]
    else:
        candidates = [lines]
    for size in range(round(150 * scale), round(46 * scale) - 1, -5):
        font = text_font("".join(lines), size, choices)
        for candidate in candidates:
            if max(map(font.getlength, candidate)) <= max_width:
                return candidate, font
    raise ValueError("封面字排不进两行，请缩短标题。")


def source_subject(subject, size):
    if subject is None:
        return None
    if (len(subject) != 4 or any(not isinstance(value, (int, float)) or not math.isfinite(value)
                                 or not 0 <= value <= 1 for value in subject)
            or subject[0] >= subject[2] or subject[1] >= subject[3]):
        raise ValueError("主体范围请用四个从 0 到 1 的数字，按左、上、右、下填写。")
    width, height = size
    # Keep a little breathing room around the protected face or other subject.
    padding = 0.015
    return (math.floor(max(0, subject[0] - padding) * width),
            math.floor(max(0, subject[1] - padding) * height),
            math.ceil(min(1, subject[2] + padding) * width),
            math.ceil(min(1, subject[3] + padding) * height))


def crop_box(size, focus, zoom, subject):
    width, height = size
    target = SIZE[0] / SIZE[1]
    crop_width = max(1, round(min(width, height * target) / zoom))
    crop_height = max(1, round(min(height, width / target) / zoom))
    left = round((width - crop_width) * focus[0])
    top = round((height - crop_height) * focus[1])
    if subject:
        x0, y0, x1, y1 = subject
        min_left, max_left = max(0, x1 - crop_width), min(x0, width - crop_width)
        min_top, max_top = max(0, y1 - crop_height), min(y0, height - crop_height)
        if min_left > max_left or min_top > max_top:
            return None
        left = max(min_left, min(left, max_left))
        top = max(min_top, min(top, max_top))
    return left, top, left + crop_width, top + crop_height


def projected_subject(subject, crop):
    x, y, right, bottom = crop
    x0, y0, x1, y1 = subject
    return ((x0 - x) * SIZE[0] / (right - x), (y0 - y) * SIZE[1] / (bottom - y),
            (x1 - x) * SIZE[0] / (right - x), (y1 - y) * SIZE[1] / (bottom - y))


def intersects(first, second, margin=20):
    x0, y0, x1, y1 = first
    u0, v0, u1, v1 = second
    return x0 < u1 + margin and x1 > u0 - margin and y0 < v1 + margin and y1 > v0 - margin


def contain_frame(frame, text_bounds, position):
    width, height = SIZE
    top, bottom = (28, text_bounds[1] - 28) if position == "bottom" else (text_bounds[3] + 28, height - 28)
    thumbnail = ImageOps.contain(frame, (width - 56, bottom - top), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", SIZE, STAGE_DARK)
    canvas.paste(thumbnail, ((width - thumbnail.width) // 2, (top + bottom - thumbnail.height) // 2))
    return canvas


def shade(image, strength, position):
    midpoint = {"top": 0.05, "middle": 0.48, "bottom": 0.88}[position]
    alpha = [round(255 * strength * (1 - min(1, abs(y / (SIZE[1] - 1) - midpoint) / 0.43)) ** 1.18)
             for y in range(SIZE[1])]
    mask = Image.new("L", (1, SIZE[1]))
    mask.putdata(alpha)
    return Image.composite(Image.new("RGB", SIZE, STAGE_DARK), image, mask.resize(SIZE))


def linear_channel(channel):
    value = channel / 255
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4


def gray_value(luminance):
    if luminance <= 0.0031308:
        return round(255 * 12.92 * luminance)
    return round(255 * (1.055 * luminance ** (1 / 2.4) - 0.055))


def enhance_text_contrast(image, placement, ink_color, ratio):
    # Limit compensation to the area behind the text. Dark stage frames look the same.
    luminance = sum(weight * linear_channel(channel) for weight, channel in zip((0.2126, 0.7152, 0.0722), ink_color))
    darken = luminance >= 0.18
    target_luminance = (luminance + 0.05) / ratio - 0.05 if darken else ratio * (luminance + 0.05) - 0.05
    target = gray_value(max(0, min(1, target_luminance)))
    left, top, right, bottom = placement
    photo = image.crop((max(0, left), max(0, top), min(SIZE[0], right), min(SIZE[1], bottom)))
    histogram = photo.convert("L").histogram()
    quantile = sum(histogram) * (0.94 if darken else 0.06)
    seen = 0
    for value, frequency in enumerate(histogram):
        seen += frequency
        if seen >= quantile:
            break
    if (darken and value <= target) or (not darken and value >= target):
        return image
    opacity = (value - target) / value if darken else (target - value) / (255 - value)
    strength = min(255, round(255 * opacity * 1.11))
    near_top = bottom < SIZE[1] * 0.43
    near_bottom = top > SIZE[1] * 0.57
    if near_top or near_bottom:
        mask = Image.new("L", (1, SIZE[1]))
        fade = []
        for y in range(SIZE[1]):
            distance = y - bottom if near_top else top - y
            weight = 1 - min(1, max(0, distance - 12) / 147)
            fade.append(round(strength * weight ** 1.4))
        mask.putdata(fade)
        mask = mask.resize(SIZE)
    else:
        mask = Image.new("L", SIZE)
        ImageDraw.Draw(mask).rounded_rectangle((left - 63, top - 45, right + 63, bottom + 45), radius=45,
                                               fill=strength)
        mask = mask.filter(ImageFilter.GaussianBlur(25))
    backing = (0, 0, 0) if darken else (255, 255, 255)
    return Image.composite(Image.new("RGB", SIZE, backing), image, mask)


def brush_rules(canvas, label_width, color):
    draw = ImageDraw.Draw(canvas)
    center = canvas.width / 2
    top = canvas.height / 2
    gap = label_width / 2 + 25
    for sign in (-1, 1):
        x = center + sign * gap
        draw.polygon([(x, top), (x + sign * 48, top - 6), (x + sign * 84, top - 1),
                      (x + sign * 53, top + 1), (x + sign * 6, top + 3)], fill=color)


def ink_mask(text, face, stroke=0):
    left, top, right, bottom = face.getbbox(text, stroke_width=stroke)
    mask = Image.new("L", (max(1, right - left), max(1, bottom - top)))
    ImageDraw.Draw(mask).text((-left, -top), text, font=face, fill=255,
                              stroke_width=stroke, stroke_fill=255)
    box = mask.getbbox()
    return mask.crop(box) if box else mask


def dry_brush(mask, seed):
    width, height = mask.size
    paper = Image.new("L", mask.size, 255)
    fiber = ImageDraw.Draw(paper)
    random = Random(seed)
    for _ in range(max(12, width * height // 2400)):
        x = random.randrange(width)
        y = random.randrange(height)
        length = random.randint(4, max(7, width // 4))
        rise = random.uniform(0.05, 0.3)
        fiber.line(((x, y), (x + length, y - length * rise)),
                   fill=random.randint(30, 195), width=random.choice((1, 1, 2)))
    return ImageChops.multiply(mask, paper)


def put_mask(canvas, mask, color, x, y):
    canvas.paste(color, (round(x - mask.width / 2), round(y - mask.height / 2)), mask)


def is_wide_letter(char):
    return unicodedata.category(char) == "Lo" and unicodedata.east_asian_width(char) in "WF"


def brush_row(text, scale, choices):
    canvas = Image.new("RGBA", (1020, 410))
    face = text_font(text, 334, choices)
    if len(text) > 7 or not all(map(is_wide_letter, text)):
        mask = ink_mask(text, face)
        ratio = min(836 / mask.width, 216 / mask.height) * scale
        mask = mask.resize((max(1, round(mask.width * ratio)), max(1, round(mask.height * ratio))),
                           Image.Resampling.LANCZOS)
        mask = dry_brush(mask, len(text)).rotate(6, Image.Resampling.BICUBIC, expand=True)
        put_mask(canvas, mask, (255, 255, 255, 255), 510, 205)
        return canvas.crop(canvas.getbbox())

    count = len(text)
    envelope = min(838, 240 * count + 80) * scale
    cell = envelope / count
    step = cell * 0.94
    left = 510 - step * (count - 1) / 2
    if count == 3:
        widths, heights, angles = (1.14, 0.82, 1.11), (1.12, 0.68, 0.87), (7, -5, 9)
        lift = (-26, -5, -10)
    else:
        widths, heights, angles = (1.06, 0.92, 1.02, 0.98), (1.02, 0.88, 0.99, 0.9), (7, -2, 5, 9)
        lift = (0, 0, 0, 0)
    nominal_height = min(268, cell * 1.40)
    for index, char in enumerate(text):
        x = left + index * step
        pattern = index % len(angles)
        y = 205 - (x - 510) * 0.105 + lift[pattern]
        mask = ink_mask(char, face, stroke=1)
        width = round(min(cell * 1.19, 260) * widths[pattern] * min(1, mask.width / (face.size * 0.69)))
        height = round(nominal_height * heights[pattern] * min(1, mask.height / (face.size * 0.74)))
        mask = mask.resize((max(1, width), max(1, height)), Image.Resampling.LANCZOS)
        mask = dry_brush(mask, ord(char) + index).rotate(angles[pattern], Image.Resampling.BICUBIC, expand=True)
        put_mask(canvas, mask, (255, 255, 255, 255), x, y)
    return canvas.crop(canvas.getbbox())


def label_mark(label, face, style, palette):
    mask = ink_mask(label, face)
    if mask.width > 710:
        mask = mask.resize((710, max(1, round(mask.height * 710 / mask.width))), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (mask.width + 192, mask.height + 24))
    put_mask(canvas, mask, palette["subtitle_color"], canvas.width / 2, canvas.height / 2)
    if style["accent"]:
        draw = ImageDraw.Draw(canvas)
        center = canvas.height / 2
        for x in (49, canvas.width - 49):
            draw.arc((x - 30, center - 8, x + 28, center + 5), 12, 331, fill=palette["accent_color"], width=2)
            draw.arc((x - 19, center - 4, x + 24, center + 8), 145, 302, fill=palette["accent_color"], width=2)
        draw.ellipse((76, center - 7, 84, center + 1), fill=palette["accent_color"])
    return canvas.rotate(6, Image.Resampling.BICUBIC, expand=True)


@dataclass(frozen=True)
class Ink:
    graphic: Image.Image
    left: int
    top: int
    color: tuple
    contrast: float

    def bounds(self, offset):
        x0, y0, x1, y1 = self.graphic.getbbox()
        return self.left + x0, self.top + offset + y0, self.left + x1, self.top + offset + y1

    def paint(self, image, offset):
        point = (self.left, self.top + offset)
        if self.graphic.mode == "L":
            image.paste(self.color, point, self.graphic)
        else:
            image.paste(self.graphic, point, self.graphic)


def handwritten_ink(lines, style, palette, choices, label):
    rows = [brush_row(line, style["title_scale"], choices) for line in lines]
    if len(rows) == 2:
        rows = [row.resize((round(row.width * 0.80), round(row.height * 0.64)), Image.Resampling.LANCZOS)
                for row in rows]
    parts = []
    top = 0
    for line, row in zip(lines, rows):
        wide_letters = sum(map(is_wide_letter, line))
        if wide_letters >= 8 and row.width / wide_letters < 52:
            raise ValueError("封面大字在手机小图里会太小。请缩成歌名或关键词，或重新分成两行。")
        left = round((SIZE[0] - row.width) / 2 - 8)
        parts.append(Ink(row.getchannel("A"), left, top, palette["title_color"], 3.2))
        top += row.height + 2
    if label:
        subtitle = text_font(label, 50, (style.get("subtitle_font"), *available_sans()))
        mark = label_mark(label, subtitle, style, palette)
        parts.append(Ink(mark, round((SIZE[0] - mark.width) / 2), top - 27, palette["subtitle_color"], 4.5))
    return parts


def paper_label(label, font, color):
    mask = ink_mask(label, font)
    if mask.width > 710:
        mask = mask.resize((710, round(mask.height * 710 / mask.width)), Image.Resampling.LANCZOS)
    width, height = max(248, mask.width + 98), max(68, mask.height + 34)
    random = Random(16)
    edge = [(x, random.randint(3, 9)) for x in range(15, width - 14, 15)]
    edge += [(width - random.randint(4, 15), y) for y in range(10, height - 6, 7)]
    edge += [(x, height - random.randint(3, 10)) for x in range(width - 15, 14, -15)]
    edge += [(random.randint(4, 15), y) for y in range(height - 10, 6, -7)]
    alpha = Image.new("L", (width, height))
    ImageDraw.Draw(alpha).polygon(edge, fill=255)
    paper = ImageOps.colorize(Image.effect_noise(alpha.size, 18), "#c99d76", "#fff2d5")
    paper.putalpha(alpha)
    cooler = Image.new("L", (mask.width, 1))
    cooler.putdata([round(208 * (1 - x / max(1, mask.width - 1)) ** 3) for x in range(mask.width)])
    pigment = Image.composite(Image.new("RGB", mask.size, "#484a86"),
                              Image.new("RGB", mask.size, color), cooler.resize(mask.size))
    paper.paste(pigment, ((width - mask.width) // 2, (height - mask.height) // 2), mask)
    return paper.rotate(3, Image.Resampling.BICUBIC, expand=True)


def amber_ink(lines, style, palette, choices, label):
    parts = handwritten_ink(lines, style, palette, choices, "")
    bottom = max(part.bounds(0)[3] for part in parts)
    if style["accent"]:
        strokes = Image.new("RGBA", (828, 39))
        pen = ImageDraw.Draw(strokes)
        pen.polygon([(2, 32), (99, 22), (207, 15), (365, 10), (533, 5), (712, 6),
                     (825, 12), (686, 12), (505, 11), (347, 17), (195, 22)], fill="#e6ceaa")
        pen.polygon([(41, 37), (86, 27), (187, 20), (160, 29), (91, 34)],
                    fill=palette["accent_color"])
        pen.polygon([(706, 27), (793, 14), (818, 16), (778, 25)], fill=palette["accent_color"])
        parts.append(Ink(strokes, (SIZE[0] - strokes.width) // 2, bottom + 5, palette["title_color"], 3.2))
    if label:
        face = text_font(label, 55, (style.get("subtitle_font"), BRUSH, *available_sans()))
        paper = paper_label(label, face, palette["subtitle_color"])
        parts.append(Ink(paper, (SIZE[0] - paper.width) // 2, bottom + 41, palette["title_color"], 3.2))
    return parts


def amber_stage(image):
    # Keep the live frame and add a soft amber pool of light within the darker midtones.
    width, height = SIZE
    adjusted = Image.merge("RGB", tuple(
        channel.point([round(value * scale) for value in range(256)])
        for channel, scale in zip(image.split(), (1.0, 0.89, 0.77))
    ))
    light = Image.new("L", (180, 240))
    ImageDraw.Draw(light).ellipse((19, 77, 163, 204), fill=97)
    light = light.filter(ImageFilter.GaussianBlur(13)).resize((width, height), Image.Resampling.BICUBIC)
    luma = adjusted.convert("L")
    midtones = luma.point([min(255, 110 + 7 * value, (255 - value) * 3) for value in range(256)])
    glow = ImageChops.multiply(light, midtones)
    warm = Image.composite(Image.new("RGB", SIZE, (201, 94, 35)), adjusted, glow)
    edge = Image.new("L", (180, 240), 97)
    ImageDraw.Draw(edge).ellipse((-12, -22, 192, 252), fill=0)
    edge = edge.filter(ImageFilter.GaussianBlur(22)).resize(SIZE, Image.Resampling.BICUBIC)
    return Image.composite(Image.new("RGB", SIZE, (19, 10, 6)), warm, edge)


def centered_ink(lines, style, palette, font, label):
    parts = []
    top = 0
    for line in lines:
        mask = ink_mask(line, font)
        parts.append(Ink(mask, round((SIZE[0] - mask.width) / 2), top, palette["title_color"], 3.2))
        top += mask.height + 12
    if label:
        subtitle = text_font(label, 44, (style.get("subtitle_font"), *available_sans()))
        mask = ink_mask(label, subtitle)
        tag = Image.new("RGBA", (mask.width + 230, mask.height + 24))
        put_mask(tag, mask, palette["subtitle_color"], tag.width / 2, tag.height / 2)
        if style["accent"]:
            brush_rules(tag, mask.width, palette["accent_color"])
        parts.append(Ink(tag, round((SIZE[0] - tag.width) / 2), top + 2, palette["subtitle_color"], 4.5))
    return parts


def text_placement(parts, position, handwritten):
    local = [part.bounds(0) for part in parts]
    text_bottom = max(rect[3] for rect in local)
    offset = {
        "top": 69 if handwritten else 94,
        "middle": (SIZE[1] - text_bottom) // 2,
        "bottom": SIZE[1] - text_bottom - 112,
    }[position]
    bounds = (min(rect[0] for rect in local), offset + min(rect[1] for rect in local),
              max(rect[2] for rect in local), offset + text_bottom)
    return offset, bounds


def choose_composition(frame, parts, position, handwritten, focus, zoom, fit, subject):
    crop = crop_box(frame.size, focus, zoom, subject) if fit == "crop" else None
    if fit == "crop" and crop is None and zoom > 1:
        crop = crop_box(frame.size, focus, 1, subject)
    if crop:
        if not subject:
            return frame.crop(crop).resize(SIZE, Image.Resampling.LANCZOS), position
        protected = projected_subject(subject, crop)
        for candidate in dict.fromkeys((position, "bottom", "top", "middle")):
            _, bounds = text_placement(parts, candidate, handwritten)
            if not intersects(bounds, protected):
                return frame.crop(crop).resize(SIZE, Image.Resampling.LANCZOS), candidate
    position = "bottom" if position == "bottom" else "top"
    _, bounds = text_placement(parts, position, handwritten)
    return contain_frame(frame, bounds, position), position


def render(image_path, text, output, style_path=None, position=None, focus=(0.5, 0.5), zoom=1.0,
           fit="crop", subject=None, subtitle=None):
    style = load_style(style_path)
    position = position or style["position"]
    if position not in {"top", "middle", "bottom"} or fit not in {"crop", "contain"}:
        raise ValueError("封面位置用 top、middle 或 bottom，取景用 crop 或 contain。")
    if len(focus) != 2 or any(not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 <= value <= 1 for value in focus):
        raise ValueError("构图位置需要两个 0 到 1 之间的数字。")
    if not math.isfinite(zoom) or not 1 <= zoom <= 1.6:
        raise ValueError("裁切放大倍率需在 1 到 1.6 之间。")
    palette = {key: ImageColor.getrgb(style[key]) for key in ("title_color", "subtitle_color", "accent_color")}
    title_choices = (style.get("title_font"), BRUSH, *available_sans())
    lines, font = title_layout(text, style["title_scale"], title_choices)
    label = validate_subtitle(style["subtitle"] if subtitle is None else subtitle)
    amber = style.get("layout") == "amber-folk"
    handwritten = amber or style["lettering"] == "handwritten"
    if amber:
        parts = amber_ink(lines, style, palette, title_choices, label)
    elif handwritten:
        parts = handwritten_ink(lines, style, palette, title_choices, label)
    else:
        parts = centered_ink(lines, style, palette, font, label)
    with Image.open(image_path) as source:
        frame = ImageOps.exif_transpose(source).convert("RGB")
    protected = source_subject(subject, frame.size)
    base, position = choose_composition(frame, parts, position, handwritten, focus, zoom, fit, protected)
    image = ImageEnhance.Contrast(base).enhance(1.045)
    if amber:
        image = amber_stage(image)
    image = shade(image, style["shade"], position)
    offset, _ = text_placement(parts, position, handwritten)
    for part in parts:
        image = enhance_text_contrast(image, part.bounds(offset), part.color, part.contrast)
    for part in parts:
        part.paint(image, offset)
    image.save(output, "JPEG", quality=94, subsampling=0, optimize=True)
