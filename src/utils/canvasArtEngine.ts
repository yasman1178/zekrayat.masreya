import { formatTimecode } from './audioProcessor.ts';

export interface CoverRenderOptions {
  backdropImage: HTMLImageElement | null;
  seriesTitle: string;
  episodeNumber: number;
  episodeTitle: string;
  hookTitle: string;
  castText: string;
  genre: string;
  channelName: string;
}

export interface VideoFrameRenderOptions {
  backdropImage: HTMLImageElement | null;
  seriesTitle: string;
  episodeNumber: number;
  episodeTitle: string;
  channelName: string;
  currentTime: number;
  duration: number;
  frequencyData: Uint8Array;
  isEnhanced: boolean;
}

export function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawCoverFit(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  width: number,
  height: number,
  scale = 1,
  offsetXRatio = 0
) {
  if (!img || !img.naturalWidth) {
    const fallbackGrad = ctx.createLinearGradient(0, 0, width, height);
    fallbackGrad.addColorStop(0, '#1F1710');
    fallbackGrad.addColorStop(0.5, '#120E0B');
    fallbackGrad.addColorStop(1, '#2C2012');
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(0, 0, width, height);
    return;
  }

  const imgRatio = img.naturalWidth / img.naturalHeight;
  const canvasRatio = width / height;
  let drawW = width;
  let drawH = height;

  if (imgRatio > canvasRatio) {
    drawH = height * scale;
    drawW = drawH * imgRatio;
  } else {
    drawW = width * scale;
    drawH = drawW / imgRatio;
  }

  const dx = (width - drawW) / 2 + width * offsetXRatio;
  const dy = (height - drawH) / 2;
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

function wrapArabicLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function drawBroadcastEmblem(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.save();
  ctx.strokeStyle = '#D4AF37';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 13, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 8, -Math.PI * 0.35, Math.PI * 0.35);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 8, Math.PI * 0.65, Math.PI * 1.35);
  ctx.stroke();

  ctx.fillStyle = '#F5D061';
  ctx.beginPath();
  ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawCornerBrackets(ctx: CanvasRenderingContext2D, width: number, height: number, pad: number) {
  const len = 34;
  ctx.save();
  ctx.strokeStyle = '#E5C158';
  ctx.lineWidth = 3;

  // Top-left
  ctx.beginPath();
  ctx.moveTo(pad, pad + len);
  ctx.lineTo(pad, pad);
  ctx.lineTo(pad + len, pad);
  ctx.stroke();

  // Top-right
  ctx.beginPath();
  ctx.moveTo(width - pad - len, pad);
  ctx.lineTo(width - pad, pad);
  ctx.lineTo(width - pad, pad + len);
  ctx.stroke();

  // Bottom-left
  ctx.beginPath();
  ctx.moveTo(pad, height - pad - len);
  ctx.lineTo(pad, height - pad);
  ctx.lineTo(pad + len, height - pad);
  ctx.stroke();

  // Bottom-right
  ctx.beginPath();
  ctx.moveTo(width - pad - len, height - pad);
  ctx.lineTo(width - pad, height - pad);
  ctx.lineTo(width - pad, height - pad - len);
  ctx.stroke();
  ctx.restore();
}

/**
 * Renders Image 1: High-Contrast Dramatic YouTube Poster (1280x720 / 16:9)
 */
export function renderCoverImage(
  canvas: HTMLCanvasElement,
  opts: CoverRenderOptions
): void {
  const width = 1280;
  const height = 720;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.direction = 'rtl';

  // 1. Dramatic Scene Backdrop shifted slightly left so visual subject breathes on the left side
  drawCoverFit(ctx, opts.backdropImage, width, height, 1.06, -0.06);

  // 2. Asymmetric High-Contrast Editorial Poster Scrim (Deep obsidian right -> luminous scene left)
  const horizScrim = ctx.createLinearGradient(width, 0, 0, 0);
  horizScrim.addColorStop(0, 'rgba(9, 7, 5, 0.96)');
  horizScrim.addColorStop(0.42, 'rgba(11, 9, 7, 0.88)');
  horizScrim.addColorStop(0.72, 'rgba(13, 10, 8, 0.50)');
  horizScrim.addColorStop(1, 'rgba(13, 10, 8, 0.25)');
  ctx.fillStyle = horizScrim;
  ctx.fillRect(0, 0, width, height);

  // Bottom cinema anchor scrim
  const bottomScrim = ctx.createLinearGradient(0, height * 0.55, 0, height);
  bottomScrim.addColorStop(0, 'rgba(9, 7, 5, 0)');
  bottomScrim.addColorStop(1, 'rgba(7, 5, 4, 0.96)');
  ctx.fillStyle = bottomScrim;
  ctx.fillRect(0, height * 0.55, width, height * 0.45);

  // Warm radial golden spotlight glow behind the title block
  const glow = ctx.createRadialGradient(width * 0.72, height * 0.44, 30, width * 0.72, height * 0.44, 420);
  glow.addColorStop(0, 'rgba(212, 175, 55, 0.16)');
  glow.addColorStop(1, 'rgba(212, 175, 55, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // 3. Precision Maspero Double Frame + Corner Art-Deco Brackets
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.48)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(24, 24, width - 48, height - 48);
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.16)';
  ctx.lineWidth = 1;
  ctx.strokeRect(32, 32, width - 64, height - 64);
  drawCornerBrackets(ctx, width, height, 24);

  // 4. Top-Right Channel Seal ("قناة زكريات مصرية")
  ctx.fillStyle = 'rgba(16, 13, 10, 0.92)';
  ctx.strokeStyle = '#D4AF37';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(width - 360, 52, 298, 56, 8);
  ctx.fill();
  ctx.stroke();

  drawBroadcastEmblem(ctx, width - 92, 80);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#F5D061';
  ctx.font = '700 26px "Amiri", "IBM Plex Sans Arabic", serif';
  ctx.fillText(`قناة ${opts.channelName}`, width - 120, 81);

  // 5. Top-Left Metallic Gold Episode Plate
  const epGrad = ctx.createLinearGradient(58, 52, 290, 118);
  epGrad.addColorStop(0, '#F7D774');
  epGrad.addColorStop(0.55, '#D4AF37');
  epGrad.addColorStop(1, '#B3861F');
  ctx.fillStyle = epGrad;
  ctx.beginPath();
  ctx.roundRect(58, 52, 240, 66, 8);
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0D0B09';
  ctx.font = '700 34px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(`الحلقة ${String(opts.episodeNumber).padStart(2, '0')}`, 178, 86);

  // 6. Main Poster Typography Block (Right-Aligned High Impact)
  const rightEdge = width - 66;
  const maxTextW = width * 0.68;
  ctx.textAlign = 'right';

  // Genre Kicker with sharp golden rule
  ctx.fillStyle = '#E5C158';
  ctx.font = '600 22px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(`دراما إذاعية مصرية خالدة · ${opts.genre}`, rightEdge, 198);

  ctx.fillStyle = '#D4AF37';
  ctx.fillRect(rightEdge - 140, 222, 140, 3);

  // Oversized Series Name with Gold-Ivory Gradient
  const titleGrad = ctx.createLinearGradient(0, 245, 0, 410);
  titleGrad.addColorStop(0, '#FFF9ED');
  titleGrad.addColorStop(0.6, '#F5EFE6');
  titleGrad.addColorStop(1, '#E5C158');

  ctx.fillStyle = titleGrad;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 4;
  ctx.font = '700 72px "Amiri", "IBM Plex Sans Arabic", serif';

  const seriesLines = wrapArabicLines(ctx, opts.seriesTitle, maxTextW, 2);
  let yCursor = 285;
  for (const line of seriesLines) {
    ctx.fillText(line, rightEdge, yCursor);
    yCursor += 82;
  }

  // Dramatic Hook Strip
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 2;
  const hookDisplay = opts.hookTitle || opts.episodeTitle;
  ctx.font = '700 42px "IBM Plex Sans Arabic", sans-serif';
  const hookLines = wrapArabicLines(ctx, hookDisplay, maxTextW - 36, 2);

  const stripTop = yCursor - 24;
  const stripHeight = hookLines.length * 54 + 22;
  ctx.fillStyle = 'rgba(212, 175, 55, 0.14)';
  ctx.beginPath();
  ctx.roundRect(rightEdge - maxTextW, stripTop, maxTextW, stripHeight, 8);
  ctx.fill();

  // Sharp golden vertical bar on right edge of hook strip
  ctx.fillStyle = '#F5D061';
  ctx.fillRect(rightEdge - 5, stripTop + 8, 5, stripHeight - 16);

  ctx.fillStyle = '#F7D774';
  let hookY = yCursor + 12;
  for (const line of hookLines) {
    ctx.fillText(line, rightEdge - 22, hookY);
    hookY += 54;
  }

  // 7. Bottom Cast & Quality Footer
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = 'rgba(212, 175, 55, 0.35)';
  ctx.fillRect(58, height - 108, width - 116, 1.5);

  ctx.fillStyle = '#F5EFE6';
  ctx.font = '600 24px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(`بطولة: ${opts.castText}`, rightEdge, height - 66);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#D4AF37';
  ctx.font = '600 20px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText('صوت نقي محسّن · HD 16:9', 62, height - 66);

  ctx.restore();
}

/**
 * Renders Image 2: Atmospheric 16:9 Full Video Backdrop (1280x720)
 */
export function renderVideoBackdrop(
  canvas: HTMLCanvasElement,
  backdropImage: HTMLImageElement | null,
  seriesTitle: string,
  episodeNumber: number,
  channelName: string
): void {
  const width = 1280;
  const height = 720;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.direction = 'rtl';

  drawCoverFit(ctx, backdropImage, width, height, 1.02, 0);

  // Warm cinematic depth grading
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, 'rgba(10, 8, 6, 0.65)');
  grad.addColorStop(0.45, 'rgba(13, 11, 9, 0.16)');
  grad.addColorStop(1, 'rgba(8, 6, 4, 0.92)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = 'rgba(212, 175, 55, 0.36)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(20, 20, width - 40, height - 40);
  drawCornerBrackets(ctx, width, height, 20);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#F5D061';
  ctx.font = '700 24px "Amiri", serif';
  ctx.fillText(`قناة ${channelName} · ${seriesTitle} · الحلقة ${episodeNumber}`, width - 50, 60);

  ctx.restore();
}

/**
 * Renders a single animated 16:9 video frame with the full backdrop + live voice-inflection audio player.
 */
export function renderVideoPlayerFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: VideoFrameRenderOptions
): void {
  ctx.save();
  ctx.direction = 'rtl';

  // 1. Gentle Ken Burns breathing zoom on Image 2
  const kenBurnsScale = 1.02 + 0.025 * Math.sin(opts.currentTime * 0.22);
  drawCoverFit(ctx, opts.backdropImage, width, height, kenBurnsScale, 0);

  // 2. Cinema contrast scrims
  const topScrim = ctx.createLinearGradient(0, 0, 0, 155);
  topScrim.addColorStop(0, 'rgba(10, 8, 6, 0.88)');
  topScrim.addColorStop(1, 'rgba(10, 8, 6, 0)');
  ctx.fillStyle = topScrim;
  ctx.fillRect(0, 0, width, 155);

  const bottomScrim = ctx.createLinearGradient(0, height * 0.48, 0, height);
  bottomScrim.addColorStop(0, 'rgba(10, 8, 6, 0)');
  bottomScrim.addColorStop(0.45, 'rgba(12, 10, 8, 0.80)');
  bottomScrim.addColorStop(1, 'rgba(8, 6, 5, 0.96)');
  ctx.fillStyle = bottomScrim;
  ctx.fillRect(0, height * 0.48, width, height * 0.52);

  // 3. Outer subtle broadcast frame + brackets
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(22, 22, width - 44, height - 44);
  drawCornerBrackets(ctx, width, height, 22);

  // 4. Top Broadcast Bar
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  ctx.fillStyle = '#F5D061';
  ctx.font = '700 28px "Amiri", serif';
  ctx.fillText(`قناة ${opts.channelName}`, width - 54, 66);

  ctx.fillStyle = '#F5EFE6';
  ctx.font = '600 24px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(`${opts.seriesTitle} — الحلقة ${String(opts.episodeNumber).padStart(2, '0')}`, width - 54, 106);

  ctx.textAlign = 'left';
  ctx.fillStyle = opts.isEnhanced ? '#F5D061' : '#A69D8E';
  ctx.font = '600 18px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(opts.isEnhanced ? 'نقاء صوتي محسّن' : 'التسجيل الأصلي', 54, 66);

  // 5. Embedded Voice-Reactive Audio Player Stage
  const playerX = 56;
  const playerW = width - 112;
  const playerY = height - 212;
  const playerH = 160;

  ctx.fillStyle = 'rgba(16, 13, 10, 0.86)';
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.38)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(playerX, playerY, playerW, playerH, 12);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'right';
  ctx.fillStyle = '#F5EFE6';
  ctx.font = '600 22px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(opts.episodeTitle, playerX + playerW - 28, playerY + 32);

  const bins = opts.frequencyData;
  let energySum = 0;
  const speechBins = Math.min(bins.length, 48);
  for (let i = 0; i < speechBins; i++) {
    energySum += bins[i];
  }
  const avgEnergy = speechBins > 0 ? energySum / (speechBins * 255) : 0;

  const barCount = 44;
  const spectrumAreaX = playerX + 28;
  const spectrumAreaW = playerW - 56;
  const barGap = 6;
  const barW = (spectrumAreaW - barGap * (barCount - 1)) / barCount;
  const baseLineY = playerY + 106;
  const maxBarH = 54;

  for (let i = 0; i < barCount; i++) {
    const distFromCenter = Math.abs(i - (barCount - 1) / 2) / ((barCount - 1) / 2);
    const binIndex = Math.min(
      bins.length - 1,
      Math.floor(distFromCenter * Math.min(bins.length * 0.65, 42))
    );
    const rawVal = bins.length > 0 ? bins[binIndex] / 255 : 0;
    const envelope = Math.max(0.08, rawVal * (1 - distFromCenter * 0.25));
    const barH = Math.max(4, envelope * maxBarH);

    const bx = spectrumAreaX + i * (barW + barGap);
    const by = baseLineY - barH;

    const barGrad = ctx.createLinearGradient(0, by, 0, baseLineY);
    barGrad.addColorStop(0, '#FFF8E7');
    barGrad.addColorStop(0.35, '#F5D061');
    barGrad.addColorStop(1, 'rgba(212, 175, 55, 0.45)');

    ctx.fillStyle = barGrad;
    ctx.beginPath();
    ctx.roundRect(bx, by, barW, barH, 3);
    ctx.fill();

    ctx.fillStyle = 'rgba(212, 175, 55, 0.14)';
    ctx.fillRect(bx, baseLineY + 2, barW, Math.max(2, barH * 0.22));
  }

  ctx.beginPath();
  ctx.strokeStyle = `rgba(245, 239, 230, ${0.25 + avgEnergy * 0.5})`;
  ctx.lineWidth = 1.5;
  for (let x = 0; x <= spectrumAreaW; x += 12) {
    const progressRatio = x / spectrumAreaW;
    const idx = Math.min(bins.length - 1, Math.floor(progressRatio * 36));
    const amp = bins.length > 0 ? (bins[idx] / 255) * 16 : 0;
    const waveY =
      baseLineY -
      14 -
      Math.sin(progressRatio * Math.PI * 6 + opts.currentTime * 7) * amp;
    if (x === 0) ctx.moveTo(spectrumAreaX + x, waveY);
    else ctx.lineTo(spectrumAreaX + x, waveY);
  }
  ctx.stroke();

  const progressY = playerY + 134;
  const progressRatio = opts.duration > 0 ? Math.min(1, opts.currentTime / opts.duration) : 0;
  const trackX = playerX + 165;
  const trackW = playerW - 195;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.roundRect(trackX, progressY - 3, trackW, 6, 3);
  ctx.fill();

  ctx.fillStyle = '#F5D061';
  ctx.beginPath();
  ctx.roundRect(trackX, progressY - 3, Math.max(6, trackW * progressRatio), 6, 3);
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#F5D061';
  ctx.font = '600 17px "IBM Plex Mono", monospace';
  ctx.fillText(
    `${formatTimecode(opts.currentTime)} / ${formatTimecode(opts.duration)}`,
    playerX + 28,
    progressY
  );

  ctx.restore();
}
