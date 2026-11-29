// =============================================================================
// PAPER EDGE — paints the torn edge of the paper sheets where mask-border is missing
// =============================================================================
'use strict';

// Firefox has no mask-border, and repaints a live SVG filter or any CSS mask on
// every scroll. So there the tear is one border-image laid over a plain
// rectangle of paper (inventory.css): the desk outside the tear, the burn inside
// it and the shadow it casts, all in one picture. The desk colour is the user's
// to pick, so the picture is painted here from the live palette, not shipped.

const PAPER_TEAR_SRC = 'img/paper-tear.png';     // alpha of the torn sheet
const PAPER_RIM_SRC = 'img/paper-tear-rim.png';  // alpha of the burn and cast shadow
const PAPER_OUTSET = 28; // image px (2×) past the box; no paper lies there to hide, only shadow
const IS_PAPER_COVER_NEEDED = !CSS.supports('-webkit-mask-box-image', 'none');

let paperMasksPromise = null;
let paperCoverKey = '';     // the colours the current (or in-flight) picture was painted in
let paperCoverUrl = null;
let isPaperCoverQueued = false;

// Repaints the paper edge in the current palette. Cheap to call on every colour
// change: runs once a frame, and only when the colours it uses have changed.
function schedulePaperCoverRender() {
  if (!IS_PAPER_COVER_NEEDED || isPaperCoverQueued) return;
  isPaperCoverQueued = true;
  requestAnimationFrame(() => {
    isPaperCoverQueued = false;
    _renderPaperCover();
  });
}

async function _renderPaperCover() {
  const desk = _getResolvedColor('--desk');
  const edge = _getResolvedColor('--paper-edge');
  const key = `${desk}|${edge}`;
  if (key === paperCoverKey) return;
  paperCoverKey = key;

  // Until the picture is ready (or if it never is) the SVG filter stands in.
  paperMasksPromise ??= Promise.all([_loadImage(PAPER_TEAR_SRC), _loadImage(PAPER_RIM_SRC)]);
  let blob;
  try {
    const [tear, rim] = await paperMasksPromise;
    if (key !== paperCoverKey) return; // a newer palette arrived while loading
    blob = await _drawPaperCover(tear, rim, desk, edge);
  } catch (e) {
    paperMasksPromise = null;
    paperCoverKey = '';
    return;
  }
  if (!blob || key !== paperCoverKey) return;

  const oldUrl = paperCoverUrl;
  paperCoverUrl = URL.createObjectURL(blob);
  document.documentElement.style.setProperty('--paper-cover', `url("${paperCoverUrl}")`);
  document.documentElement.classList.add('paper-cover');
  // Kept a moment so the old picture is never pulled out before the new one decodes.
  if (oldUrl) setTimeout(() => URL.revokeObjectURL(oldUrl), 2000);
}

// A colour token resolved to rgb()/rgba(), which a canvas can always read.
function _getResolvedColor(token) {
  const probe = document.createElement('span');
  probe.style.color = `var(${token})`;
  document.body.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

function _loadImage(src) {
  const img = new Image();
  img.src = src;
  return img.decode().then(() => img);
}

// The desk where the sheet isn't (inside the box only), then the burn and cast
// shadow in the edge colour over both. Resolves to a PNG blob.
function _drawPaperCover(tear, rim, desk, edge) {
  const size = tear.naturalWidth;
  const canvas = _createSquareCanvas(size);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = desk;
  ctx.fillRect(PAPER_OUTSET, PAPER_OUTSET, size - 2 * PAPER_OUTSET, size - 2 * PAPER_OUTSET);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.drawImage(tear, 0, 0);

  const rimCanvas = _createSquareCanvas(size);
  const rimCtx = rimCanvas.getContext('2d');
  rimCtx.fillStyle = edge;
  rimCtx.fillRect(0, 0, size, size);
  rimCtx.globalCompositeOperation = 'destination-in';
  rimCtx.drawImage(rim, 0, 0);

  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(rimCanvas, 0, 0);
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}

function _createSquareCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}
