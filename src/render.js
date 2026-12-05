function makeRenderer() {
  const limit = (value, min, max) => Math.max(min, Math.min(max, value));
  const r = value => Math.round(value);

  function geometry(w, h, settings) {
    const { frame, borderMode, spacing, border, footer } = settings;
    const base = Math.min(w, h);
    const ring = frame !== 'none' && borderMode === 'ring';
    const inward = frame === 'inside';
    const x = ring ? r((spacing === 'ratio' ? w : base) * border / 100) : 0;
    const y = ring ? r((spacing === 'ratio' ? h : base) * border / 100) : 0;
    const band = frame === 'none' ? 0 : r(base * footer / 100);
    const width = inward ? w : w + 2 * x;
    const height = inward ? h : h + 2 * y + band;
    return {
      base, ring, inward, width, height,
      photo: { x: inward ? 0 : x, y: inward ? 0 : y, w, h },
      footer: { x: inward ? x : 0, y: inward ? h - y - band : y + h,
        w: inward ? w - 2 * x : width, h: band + y },
      inset: { x, y, band },
    };
  }

  function outputGeometry(original, settings, maximum) {
    const full = geometry(original.w, original.h, settings);
    const long = Math.max(full.width, full.height);
    if (long <= maximum) return full;
    let scale = maximum / long;
    let result = geometry(Math.max(1, r(original.w * scale)), Math.max(1, r(original.h * scale)), settings);
    while (Math.max(result.width, result.height) > maximum) {
      scale -= 1 / long;
      result = geometry(Math.max(1, r(original.w * scale)), Math.max(1, r(original.h * scale)), settings);
    }
    return result;
  }

  function rounded(ctx, rect, radius = 0) {
    const { x, y, w, h } = rect;
    ctx.beginPath();
    if (radius && ctx.roundRect) ctx.roundRect(x, y, w, h, radius);
    else ctx.rect(x, y, w, h);
  }

  function cover(ctx, image, box, zoom = 1) {
    const scale = Math.max(box.w / image.width, box.h / image.height) * zoom;
    const w = image.width * scale;
    const h = image.height * scale;
    ctx.drawImage(image, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
  }

  function blurredBackground(ctx, image, geo, settings, makeCanvas) {
    const { width, height, base } = geo;
    const scale = Math.min(1, 660 / Math.max(width, height));
    const w = Math.max(1, r(width * scale));
    const h = Math.max(1, r(height * scale));
    const blur = base * settings.blur / 100 * scale;
    const pad = Math.ceil(blur * 3);
    const surface = makeCanvas(w + pad * 2, h + pad * 2);
    const brush = surface.getContext('2d');
    cover(brush, image, { x: pad, y: pad, w, h });
    if (pad) {
      // Extend edge pixels so the blur stays opaque without zooming the sample.
      brush.drawImage(surface, pad, pad, 1, h, 0, pad, pad, h);
      brush.drawImage(surface, pad + w - 1, pad, 1, h, pad + w, pad, pad, h);
      brush.drawImage(surface, 0, pad, surface.width, 1, 0, 0, surface.width, pad);
      brush.drawImage(surface, 0, pad + h - 1, surface.width, 1, 0, pad + h, surface.width, pad);
    }
    const softened = makeCanvas(surface.width, surface.height);
    const filter = softened.getContext('2d');
    if (blur > 0 && 'filter' in filter) {
      filter.filter = `blur(${blur}px)`;
      filter.drawImage(surface, 0, 0);
    } else if (blur > 0) {
      // Older Canvas implementations can approximate blur via resampling.
      const step = Math.max(2, r(blur * 2));
      const tiny = makeCanvas(Math.max(1, r(surface.width / step)), Math.max(1, r(surface.height / step)));
      tiny.getContext('2d').drawImage(surface, 0, 0, tiny.width, tiny.height);
      filter.drawImage(tiny, 0, 0, softened.width, softened.height);
    } else filter.drawImage(surface, 0, 0);
    ctx.drawImage(softened, pad, pad, w, h, 0, 0, width, height);
    surface.width = 0;
    softened.width = 0;
  }

  function outerEffects(ctx, geo, settings, radius, makeCanvas) {
    if (!geo.ring || !geo.photo.x || !geo.photo.y || geo.inward) return;
    if (!settings.glow && !settings.shadow) return;
    const { width, height, base, photo } = geo;
    const scale = Math.min(1, 1250 / Math.max(width, height));
    const layer = makeCanvas(Math.max(1, r(width * scale)), Math.max(1, r(height * scale)));
    const brush = layer.getContext('2d');
    const subject = Object.fromEntries(Object.entries(photo).map(([key, value]) => [key, value * scale]));
    for (const [enabled, strength, range, color, offset] of [
      [settings.shadow, settings.shadowStrength, settings.shadowRange, '0, 0, 0', 0.27],
      [settings.glow, settings.glowStrength, settings.glowRange, '255, 255, 255', 0],
    ]) {
      if (!enabled || !strength || !range) continue;
      const size = base * range * scale / 100;
      brush.fillStyle = 'black';
      brush.shadowColor = `rgba(${color}, ${strength / 100})`;
      brush.shadowBlur = size;
      brush.shadowOffsetY = size * offset;
      rounded(brush, subject, radius * scale);
      brush.fill();
    }
    brush.shadowColor = 'transparent';
    brush.globalCompositeOperation = 'destination-out';
    rounded(brush, subject, radius * scale);
    brush.fill();
    ctx.drawImage(layer, 0, 0, width, height);
    layer.width = 0;
  }

  function dateText(value, format) {
    if (!value) return '';
    const match = String(value).match(/^(\d{4})[-/:](\d\d?)[-/:](\d\d?)(?:[ T](\d\d?):(\d\d)(?::(\d\d))?)?/);
    if (!match) return String(value);
    const [, y, month, day, hour, minute, seconds] = match;
    const pad = n => String(n).padStart(2, '0');
    const m = pad(month);
    const d = pad(day);
    const time = hour == null ? '' : `${pad(hour)}:${minute}${seconds ? `:${seconds}` : ''}`;
    // Use EXIF's wall-clock time directly, without converting the time zone.
    const parts = { YYYY: y, MM: m, DD: d, M: String(+m), D: String(+d),
      HH: hour == null ? '' : pad(hour), mm: minute || '', ss: seconds || '', TIME: time };
    return (format || 'YYYY.MM.DD TIME').replace(/YYYY|TIME|MM|DD|HH|mm|ss|M|D/g, token => parts[token]).trim();
  }

  function shooting(meta) {
    return [meta.focal && (/mm/i.test(meta.focal) ? meta.focal : `${meta.focal}mm`),
      meta.aperture && (/^[ƒf]/i.test(meta.aperture) ? meta.aperture : `ƒ/${meta.aperture}`),
      meta.shutter && (/s$/i.test(meta.shutter) ? meta.shutter : `${meta.shutter}s`),
      meta.iso && (/^iso/i.test(meta.iso) ? meta.iso : `ISO ${meta.iso}`)].filter(Boolean).join('   ');
  }

  function paintOutline(ctx, logo, x, y, w, h, radius, opacity, color, makeCanvas) {
    const scale = Math.min(2, 900 / Math.max(w, h));
    const spread = radius * scale;
    const pad = Math.ceil(spread) + 2;
    const layer = makeCanvas(Math.ceil(w * scale) + 2 * pad, Math.ceil(h * scale) + 2 * pad);
    const brush = layer.getContext('2d', { willReadFrequently: true });
    const { width, height } = layer;
    brush.drawImage(logo, pad, pad, w * scale, h * scale);
    const pixels = brush.getImageData(0, 0, width, height);
    const distances = new Float32Array(width * height);
    for (let i = 0; i < distances.length; i++) {
      const alpha = pixels.data[i * 4 + 3];
      distances[i] = alpha ? 1 - alpha / 255 : Infinity;
    }
    // Distance to the alpha silhouette, including diagonal neighbours.
    for (const step of [1, -1]) {
      for (let i = step === 1 ? 0 : distances.length - 1; i >= 0 && i < distances.length; i += step) {
        const row = Math.floor(i / width);
        const col = i % width;
        const previousCol = col - step;
        const previousRow = row - step;
        if (previousCol >= 0 && previousCol < width) distances[i] = Math.min(distances[i], distances[i - step] + 1);
        if (previousRow < 0 || previousRow >= height) continue;
        const above = previousRow * width + col;
        distances[i] = Math.min(distances[i], distances[above] + 1);
        if (col > 0) distances[i] = Math.min(distances[i], distances[above - 1] + Math.SQRT2);
        if (col + 1 < width) distances[i] = Math.min(distances[i], distances[above + 1] + Math.SQRT2);
      }
    }
    // Colour only the generated effect layer, then draw the original artwork over it.
    const rgb = Number.parseInt(color.slice(1), 16);
    for (let i = 0; i < distances.length; i++) {
      pixels.data[i * 4] = (rgb >> 16) & 255;
      pixels.data[i * 4 + 1] = (rgb >> 8) & 255;
      pixels.data[i * 4 + 2] = rgb & 255;
      pixels.data[i * 4 + 3] = 255 * opacity * limit(spread + 0.5 - distances[i], 0, 1);
    }
    brush.putImageData(pixels, 0, 0);
    ctx.drawImage(layer, x - pad / scale, y - pad / scale, width / scale, height / scale);
    layer.width = 0;
  }

  function paintLogo(ctx, logo, w, h, fontSize, fit, settings, makeCanvas) {
    if (settings.logoFollowsText) {
      const layer = makeCanvas(Math.ceil(w * fit), Math.ceil(h * fit));
      const brush = layer.getContext('2d');
      brush.imageSmoothingQuality = 'high';
      brush.drawImage(logo, 0, 0, layer.width, layer.height);
      brush.globalCompositeOperation = 'source-in';
      brush.fillStyle = settings.textColor;
      brush.fillRect(0, 0, layer.width, layer.height);
      ctx.drawImage(layer, 0, -h / 2, w, h);
      layer.width = 0;
      return;
    }
    const radius = fontSize * settings.logoRange / 100;
    const opacity = settings.logoStrength / 100;
    const effect = settings.logoEffect;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    if (radius > 0 && opacity > 0 && effect === 'outline') {
      paintOutline(ctx, logo, 0, -h / 2, w, h, radius * 0.33, opacity, settings.logoOutlineColor, makeCanvas);
    }
    if (radius > 0 && opacity > 0 && (effect === 'shadow' || effect === 'glow')) {
      const color = effect === 'shadow' ? settings.logoShadowColor : settings.logoGlowColor;
      ctx.shadowColor = `${color}${Math.round(opacity * 255).toString(16).padStart(2, '0')}`;
      ctx.shadowBlur = radius * fit * (effect === 'shadow' ? 1.25 : 1.8);
      ctx.shadowOffsetY = effect === 'shadow' ? radius * fit * 0.55 : 0;
    }
    ctx.drawImage(logo, 0, -h / 2, w, h);
    ctx.restore();
  }

  function drawWatermark(ctx, geo, settings, meta, outputBase, logo, makeCanvas) {
    const logoImage = settings.showDevice ? logo?.image : null;
    if (settings.watermark === 'off' || (!settings.textOpacity && (settings.logoFollowsText || !logoImage))) return;
    const centered = settings.watermark === 'center';
    const useFooter = settings.watermarkArea === 'footer' ||
      (settings.watermarkArea === 'auto' && settings.watermark !== 'float');
    const { footer, photo, base, inward, inset } = geo;
    const onFooter = useFooter && footer.h > 2;
    const box = onFooter ? footer : photo;
    const size = Math.max(1, outputBase * settings.textSize / 100);
    const padX = onFooter ? Math.min(base * 0.055, box.w * 0.07) : Math.min(base * 0.054 + (inward ? inset.x : 0), box.w * 0.19);
    const padY = onFooter ? Math.min(size * 0.48, box.h * 0.15) : Math.min(base * 0.044 + (inward ? inset.y : 0), box.h * 0.22);
    const sans = 'Arial, "Microsoft YaHei", "PingFang SC", sans-serif';
    const showText = Boolean(settings.textOpacity);
    const brand = settings.showDevice && showText ? String(meta.make || '').trim() : '';
    const model = settings.showDevice && showText ? String(meta.model || '').trim() : '';
    const lens = settings.showDevice && showText && !centered ? String(meta.lens || '').trim() : '';
    let cleanModel = model;
    if (brand && model.toLowerCase().startsWith(`${brand.toLowerCase()} `)) cleanModel = model.slice(brand.length).trim();
    else if (logoImage && cleanModel.toLowerCase().startsWith(`${logo.brand} `)) cleanModel = cleanModel.slice(logo.brand.length).trim();
    const params = settings.showParams && showText ? shooting(meta) : '';
    const date = settings.showDate && showText ? dateText(meta.date, settings.dateFormat === 'custom' ? settings.customDate : settings.dateFormat) : '';
    const location = settings.showLocation && showText ? meta.location : '';
    const groups = new Map();

    function line(position, text, weight = 400, relativeSize = 1, opacity = 1) {
      if (!text) return;
      if (!groups.has(position)) groups.set(position, []);
      groups.get(position).push({ text: String(text), weight, relativeSize, opacity });
    }

    if (logoImage || brand || model || lens) {
      groups.set(settings.devicePosition, [{ brand, logo: logoImage, model: cleanModel, lens, device: true, relativeSize: centered ? 1.15 : 1.21 }]);
    }
    if (settings.watermark === 'float') {
      line(settings.datePosition, date, 500, 0.91);
      line(settings.paramsPosition, params, 500, 0.91);
    } else {
      line(settings.paramsPosition, params, centered ? 400 : 600, centered ? 0.80 : 1);
      line(settings.datePosition, date, 400, 0.89, 0.76);
    }
    line(settings.locationPosition, location, 400, 0.83, 0.82);
    if (!groups.size) return;

    const slots = [...groups.entries()];
    const columns = new Set(slots.map(([key]) => key[1]));
    const rows = new Set(slots.map(([key]) => key[0]));
    const innerW = Math.max(1, box.w - padX * 2);
    const innerH = Math.max(1, box.h - padY * 2);
    const horizontalSlots = columns.has('c') && columns.size > 1 ? 3 : columns.size;
    const verticalSlots = rows.has('m') && rows.size > 1 ? 3 : rows.size;
    const maxWidth = innerW / horizontalSlots * (columns.size === 1 ? 1 : 0.93);
    const rowHeight = innerH / verticalSlots;
    const gap = size * (centered ? 0.38 : 0.24);

    ctx.save();
    ctx.fillStyle = settings.textColor;
    ctx.strokeStyle = settings.textColor;
    ctx.textBaseline = 'middle';
    if (settings.textShadow && settings.textShadowStrength && settings.textShadowRange) {
      ctx.shadowColor = `rgba(0, 0, 0, ${settings.textShadowStrength / 100})`;
    }

    for (const [key, entries] of slots) {
      const [row, col] = key;
      const naturalHeight = entries.reduce((height, entry) => height + size * entry.relativeSize * 1.18, 0)
        + gap * (entries.length - 1);
      const verticalScale = Math.min(1, rowHeight / naturalHeight);
      const height = naturalHeight * verticalScale;
      const top = row === 't' ? box.y + padY : row === 'b' ? box.y + box.h - padY - height : box.y + (box.h - height) / 2;
      const x = col === 'l' ? box.x + padX : col === 'r' ? box.x + box.w - padX : box.x + box.w / 2;
      let y = top;

      for (const entry of entries) {
        const fontSize = size * entry.relativeSize * verticalScale;
        ctx.globalAlpha = settings.textOpacity / 100 * (entry.opacity ?? 1);
        const shadow = fontSize * settings.textShadowRange / 100;
        ctx.shadowBlur = shadow * 2;
        ctx.shadowOffsetY = shadow * 0.8;
        if (entry.device) {
          const brandFont = `800 ${fontSize * (centered ? 1 : 1.36)}px ${sans}`;
          const modelFont = `600 ${fontSize * (centered ? .92 : .72)}px ${sans}`;
          const lensFont = `400 ${fontSize * .61}px ${sans}`;
          ctx.font = brandFont;
          const aspect = entry.logo ? entry.logo.width / entry.logo.height : 1;
          const logoHeight = fontSize * Math.min(aspect >= 2.3 ? (centered ? .75 : .92) : 1.12, 6.6 / aspect);
          const brandWidth = entry.logo ? logoHeight * aspect : ctx.measureText(entry.brand).width;
          ctx.font = modelFont;
          const modelWidth = ctx.measureText(entry.model).width;
          ctx.font = lensFont;
          const lensWidth = ctx.measureText(entry.lens).width;
          const detailWidth = Math.max(modelWidth, lensWidth);
          const spacing = brandWidth && detailWidth ? fontSize * (centered ? .42 : .85) : 0;
          const contentWidth = brandWidth + spacing + detailWidth;
          const fit = Math.min(1, maxWidth / Math.max(1, contentWidth));
          const left = col === 'l' ? x : col === 'r' ? x - contentWidth * fit : x - contentWidth * fit / 2;
          ctx.save();
          ctx.translate(left, y + fontSize * .59);
          ctx.scale(fit, fit);
          ctx.textAlign = 'left';
          ctx.font = brandFont;
          if (entry.logo) paintLogo(ctx, entry.logo, brandWidth, logoHeight, fontSize, fit, settings, makeCanvas);
          else if (entry.brand) ctx.fillText(entry.brand, 0, 0);
          if (spacing && !centered) {
            ctx.lineWidth = Math.max(.6, fontSize * .025);
            ctx.beginPath();
            ctx.moveTo(brandWidth + spacing / 2, -fontSize * .52);
            ctx.lineTo(brandWidth + spacing / 2, fontSize * .52);
            ctx.stroke();
          }
          ctx.font = modelFont;
          if (entry.model) ctx.fillText(entry.model, brandWidth + spacing, entry.lens ? -fontSize * .33 : 0);
          if (entry.lens) {
            ctx.globalAlpha *= .74;
            ctx.font = lensFont;
            ctx.fillText(entry.lens, brandWidth + spacing, entry.model ? fontSize * .34 : 0);
          }
          ctx.restore();
        } else {
          ctx.font = `${entry.weight} ${fontSize}px ${sans}`;
          ctx.textAlign = col === 'l' ? 'left' : col === 'r' ? 'right' : 'center';
          ctx.fillText(entry.text, x, y + fontSize * .59, maxWidth);
        }
        y += fontSize * 1.18 + gap * verticalScale;
      }
    }
    ctx.restore();
  }

  function render(canvas, image, original, settings, meta, maximum, makeCanvas, logo = null) {
    const geo = outputGeometry(original, settings, maximum);
    const { w, h } = geo.photo;
    if (geo.width * geo.height > 180_000_000 || Math.max(geo.width, geo.height) > 32767) {
      throw new Error('输出尺寸超过画布上限，请选择较短的导出长边。');
    }
    canvas.width = geo.width;
    canvas.height = geo.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器无法分配此图像所需的画布。');
    ctx.imageSmoothingQuality = 'high';
    if (settings.format === 'image/jpeg') {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, geo.width, geo.height);
    }
    if (settings.frame === 'blur') {
      blurredBackground(ctx, image, geo, settings, makeCanvas);
      if (settings.blurTint) {
        ctx.fillStyle = settings.frameColor;
        ctx.globalAlpha = settings.blurTint / 100;
        ctx.fillRect(0, 0, geo.width, geo.height);
        ctx.globalAlpha = 1;
      }
      if (geo.ring && settings.zoom < 100) {
        const scaledW = w * settings.zoom / 100;
        const scaledH = h * settings.zoom / 100;
        geo.photo.x += (w - scaledW) / 2;
        geo.photo.y += (h - scaledH) / 2;
        geo.photo.w = scaledW;
        geo.photo.h = scaledH;
      }
    }
    if (settings.frame === 'solid') {
      ctx.fillStyle = settings.frameColor;
      ctx.fillRect(0, 0, geo.width, geo.height);
    }
    const radius = geo.ring && geo.photo.x && geo.photo.y && !geo.inward ? limit(geo.base * settings.radius / 100, 0, geo.base / 2) : 0;
    outerEffects(ctx, geo, settings, radius, makeCanvas);
    ctx.save();
    rounded(ctx, geo.photo, radius);
    ctx.clip();
    cover(ctx, image, geo.photo, settings.frame === 'blur' ? Math.max(1, settings.zoom / 100) : 1);
    ctx.restore();
    if (geo.inward) {
      const { x, y, band } = geo.inset;
      ctx.fillStyle = settings.frameColor;
      ctx.globalAlpha = settings.frameOpacity / 100;
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.rect(x, y, w - 2 * x, h - 2 * y - band);
      ctx.fill('evenodd');
      ctx.globalAlpha = 1;
    }
    drawWatermark(ctx, geo, settings, meta, Math.min(w, h), logo, makeCanvas);
    return { w: geo.width, h: geo.height };
  }

  return { geometry, outputGeometry, dateText, render };
}
