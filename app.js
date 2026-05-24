const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
const uploadButton = document.getElementById("uploadButton");
const zoomOutButton = document.getElementById("zoomOutButton");
const zoomInButton = document.getElementById("zoomInButton");
const zoomResetButton = document.getElementById("zoomResetButton");
const undoButton = document.getElementById("undoButton");
const resetButton = document.getElementById("resetButton");
const exportButton = document.getElementById("exportButton");
const fileInput = document.getElementById("fileInput");
const modeButtons = [...document.querySelectorAll(".mode-button")];

const layer = document.createElement("canvas");
const layerCtx = layer.getContext("2d", { willReadFrequently: true });
const scratch = document.createElement("canvas");
const scratchCtx = scratch.getContext("2d");
const gestureBase = document.createElement("canvas");
const gestureBaseCtx = gestureBase.getContext("2d");
const upper = document.createElement("canvas");
const upperCtx = upper.getContext("2d");
const trace = document.createElement("canvas");
const traceCtx = trace.getContext("2d");

const state = {
  width: 1,
  height: 1,
  dpr: 1,
  imageLoaded: false,
  originalImage: null,
  demoObject: false,
  imageName: "knife-glitch.png",
  knife: null,
  interaction: null,
  hover: null,
  toolMode: "rotator",
  traceWidth: 1,
  history: [],
  view: {
    scale: 1,
    x: 0,
    y: 0,
  },
  viewGesture: null,
};

const HANDLE_RADIUS = 18;
const HANDLE_HIT_RADIUS = 30;
const LINE_HIT_RADIUS = 18;
const MIN_KNIFE_LENGTH = 24;
const BIG = 10000;
const DEFAULT_IMAGE_SRC = "./default-photo.jpg";

function configureContexts() {
  for (const drawingContext of [ctx, layerCtx, scratchCtx, gestureBaseCtx, upperCtx, traceCtx]) {
    drawingContext.imageSmoothingEnabled = true;
    drawingContext.imageSmoothingQuality = "high";
  }
}

function fitCanvas() {
  const rect = canvas.getBoundingClientRect();
  state.dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
  state.width = Math.max(1, Math.round(rect.width));
  state.height = Math.max(1, Math.round(rect.height));

  canvas.width = Math.round(state.width * state.dpr);
  canvas.height = Math.round(state.height * state.dpr);
  configureContexts();
  ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);

  for (const item of [layer, scratch, gestureBase, upper, trace]) {
    item.width = state.width;
    item.height = state.height;
  }
  configureContexts();

  if (state.originalImage) {
    drawLoadedImage(state.originalImage);
  } else if (state.demoObject) {
    drawDemoLayer();
  }

  render();
}

function drawLoadedImage(image) {
  layerCtx.clearRect(0, 0, state.width, state.height);

  const maxW = state.width * 0.58;
  const maxH = state.height * 0.68;
  const scale = Math.min(maxW / image.naturalWidth, maxH / image.naturalHeight, 1.8);
  const w = Math.max(1, image.naturalWidth * scale);
  const h = Math.max(1, image.naturalHeight * scale);
  const x = (state.width - w) / 2;
  const y = (state.height - h) / 2;

  scratchCtx.clearRect(0, 0, state.width, state.height);
  scratchCtx.drawImage(image, x, y, w, h);

  const imageData = scratchCtx.getImageData(0, 0, state.width, state.height);
  const data = imageData.data;
  let hasTransparency = false;

  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 245) {
      hasTransparency = true;
      break;
    }
  }

  if (!hasTransparency) {
    for (let i = 0; i < data.length; i += 4) {
      const isNearWhite = data[i] > 246 && data[i + 1] > 246 && data[i + 2] > 246;
      if (isNearWhite) {
        data[i + 3] = 0;
      }
    }
  }

  layerCtx.putImageData(imageData, 0, 0);
  state.imageLoaded = true;
  state.demoObject = false;
  state.knife = null;
  clearHistory();
}

function getPointer(event) {
  const rect = canvas.getBoundingClientRect();
  const screenPoint = {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };

  return screenToWorld(screenPoint);
}

function getScreenPointer(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
}

function screenToWorld(point) {
  return {
    x: (point.x - state.view.x) / state.view.scale,
    y: (point.y - state.view.y) / state.view.scale,
  };
}

function worldToScreen(point) {
  return {
    x: point.x * state.view.scale + state.view.x,
    y: point.y * state.view.scale + state.view.y,
  };
}

function clampView() {
  state.view.scale = Math.max(0.35, Math.min(5, state.view.scale));
}

function zoomAt(screenPoint, nextScale) {
  const before = screenToWorld(screenPoint);
  state.view.scale = Math.max(0.35, Math.min(5, nextScale));
  state.view.x = screenPoint.x - before.x * state.view.scale;
  state.view.y = screenPoint.y - before.y * state.view.scale;
  clampView();
  render();
}

function resetViewIfNeeded() {
  if (!state.imageLoaded) {
    state.view.scale = 1;
    state.view.x = 0;
    state.view.y = 0;
  }
}

function resetView() {
  state.view.scale = 1;
  state.view.x = 0;
  state.view.y = 0;
  render();
}

function clonePoint(point) {
  return { x: point.x, y: point.y };
}

function cloneKnife(knife) {
  if (!knife) return null;

  return {
    a: clonePoint(knife.a),
    b: clonePoint(knife.b),
  };
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function lineLength(line) {
  return dist(line.a, line.b);
}

function captureHistoryEntry() {
  return {
    imageData: layerCtx.getImageData(0, 0, state.width, state.height),
    knife: cloneKnife(state.knife),
    imageLoaded: state.imageLoaded,
  };
}

function pushHistory(entry) {
  if (!entry) return;

  state.history.push(entry);
  if (state.history.length > 40) {
    state.history.shift();
  }
  updateUndoState();
}

function clearHistory() {
  state.history = [];
  updateUndoState();
}

function updateUndoState() {
  undoButton.disabled = state.history.length === 0;
}

function undoLastStep() {
  const entry = state.history.pop();
  if (!entry) return;

  state.interaction = null;
  state.imageLoaded = entry.imageLoaded;
  state.knife = cloneKnife(entry.knife);
  layerCtx.clearRect(0, 0, state.width, state.height);
  layerCtx.putImageData(entry.imageData, 0, 0);
  updateUndoState();
  render();
}

function activePointers() {
  if (!state.interaction) return [];
  return [...state.interaction.pointers.values()];
}

function shouldUseViewGesture(point) {
  if (!state.knife) return false;

  const hit = hitTest(point);
  if (!hit) return true;
  if (hit === "line") return false;

  return isHandleClaimed(hit);
}

function startViewGesture(pointerId, screenPoint) {
  state.viewGesture = {
    pointers: new Map([[pointerId, clonePoint(screenPoint)]]),
    startView: { ...state.view },
    startCenter: clonePoint(screenPoint),
    startDistance: 1,
  };
}

function updateViewGestureMetrics() {
  const gesture = state.viewGesture;
  if (!gesture) return;

  const points = [...gesture.pointers.values()];
  gesture.startView = { ...state.view };

  if (points.length >= 2) {
    gesture.startCenter = {
      x: (points[0].x + points[1].x) / 2,
      y: (points[0].y + points[1].y) / 2,
    };
    gesture.startDistance = Math.max(1, dist(points[0], points[1]));
  } else if (points[0]) {
    gesture.startCenter = clonePoint(points[0]);
    gesture.startDistance = 1;
  }
}

function addViewGesturePointer(pointerId, screenPoint) {
  if (!state.viewGesture) {
    startViewGesture(pointerId, screenPoint);
    return;
  }

  state.viewGesture.pointers.set(pointerId, clonePoint(screenPoint));
  updateViewGestureMetrics();
}

function updateViewGesture(pointerId, screenPoint) {
  const gesture = state.viewGesture;
  if (!gesture || !gesture.pointers.has(pointerId)) return false;

  gesture.pointers.set(pointerId, clonePoint(screenPoint));
  const points = [...gesture.pointers.values()];

  if (points.length >= 2) {
    const center = {
      x: (points[0].x + points[1].x) / 2,
      y: (points[0].y + points[1].y) / 2,
    };
    const nextScale = Math.max(
      0.35,
      Math.min(5, gesture.startView.scale * (dist(points[0], points[1]) / gesture.startDistance)),
    );
    const worldAtStartCenter = {
      x: (gesture.startCenter.x - gesture.startView.x) / gesture.startView.scale,
      y: (gesture.startCenter.y - gesture.startView.y) / gesture.startView.scale,
    };

    state.view.scale = nextScale;
    state.view.x = center.x - worldAtStartCenter.x * state.view.scale;
    state.view.y = center.y - worldAtStartCenter.y * state.view.scale;
  } else if (points[0]) {
    state.view.x = gesture.startView.x + points[0].x - gesture.startCenter.x;
    state.view.y = gesture.startView.y + points[0].y - gesture.startCenter.y;
  }

  clampView();
  render();
  return true;
}

function endViewGesture(pointerId) {
  if (!state.viewGesture) return;

  state.viewGesture.pointers.delete(pointerId);
  if (state.viewGesture.pointers.size === 0) {
    state.viewGesture = null;
    return;
  }

  updateViewGestureMetrics();
}

function lineMidpoint(line) {
  return {
    x: (line.a.x + line.b.x) / 2,
    y: (line.a.y + line.b.y) / 2,
  };
}

function pointLineDistance(point, line) {
  const vx = line.b.x - line.a.x;
  const vy = line.b.y - line.a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1) return dist(point, line.a);
  const t = Math.max(0, Math.min(1, ((point.x - line.a.x) * vx + (point.y - line.a.y) * vy) / lenSq));
  const x = line.a.x + vx * t;
  const y = line.a.y + vy * t;
  return Math.hypot(point.x - x, point.y - y);
}

function hitTest(point) {
  if (!state.knife) return null;
  if (dist(point, state.knife.a) <= HANDLE_HIT_RADIUS) return "a";
  if (dist(point, state.knife.b) <= HANDLE_HIT_RADIUS) return "b";
  if (pointLineDistance(point, state.knife) <= LINE_HIT_RADIUS) return "line";
  return null;
}

function isHandleClaimed(handle, exceptPointerId = null) {
  if (!state.interaction) return false;

  for (const pointer of state.interaction.pointers.values()) {
    if (pointer.id !== exceptPointerId && pointer.mode === handle) {
      return true;
    }
  }

  return false;
}

function normalizedLine(line) {
  const vx = line.b.x - line.a.x;
  const vy = line.b.y - line.a.y;
  const len = Math.max(1, Math.hypot(vx, vy));
  const ux = vx / len;
  const uy = vy / len;
  let nx = -uy;
  let ny = ux;

  if (ny > 0 || (Math.abs(ny) < 0.0001 && nx < 0)) {
    nx *= -1;
    ny *= -1;
  }

  return { ux, uy, nx, ny, len };
}

function clipHalfPlane(context, line, side) {
  const info = normalizedLine(line);
  const nx = info.nx * side;
  const ny = info.ny * side;
  const ax = line.a.x - info.ux * BIG;
  const ay = line.a.y - info.uy * BIG;
  const bx = line.b.x + info.ux * BIG;
  const by = line.b.y + info.uy * BIG;

  context.beginPath();
  context.moveTo(ax, ay);
  context.lineTo(bx, by);
  context.lineTo(bx + nx * BIG, by + ny * BIG);
  context.lineTo(ax + nx * BIG, ay + ny * BIG);
  context.closePath();
  context.clip();
}

function transformForLines(from, to) {
  const oldInfo = normalizedLine(from);
  const newInfo = normalizedLine(to);
  const scale = newInfo.len / oldInfo.len;
  const oldWx = -oldInfo.uy;
  const oldWy = oldInfo.ux;
  const newWx = -newInfo.uy;
  const newWy = newInfo.ux;
  const a = scale * (newInfo.ux * oldInfo.ux + newWx * oldWx);
  const b = scale * (newInfo.uy * oldInfo.ux + newWy * oldWx);
  const c = scale * (newInfo.ux * oldInfo.uy + newWx * oldWy);
  const d = scale * (newInfo.uy * oldInfo.uy + newWy * oldWy);
  const e = to.a.x - a * from.a.x - c * from.a.y;
  const f = to.a.y - b * from.a.x - d * from.a.y;

  return { a, b, c, d, e, f };
}

function sideForMovement(from, to) {
  const info = normalizedLine(from);
  const start = lineMidpoint(from);
  const end = lineMidpoint(to);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const normalDot = dx * info.nx + dy * info.ny;

  if (Math.abs(normalDot) > 0.05) {
    return normalDot >= 0 ? 1 : -1;
  }

  return interactionSideFromEndpointMotion(from, to);
}

function interactionSideFromEndpointMotion(from, to) {
  const info = normalizedLine(from);
  const ax = to.a.x - from.a.x;
  const ay = to.a.y - from.a.y;
  const bx = to.b.x - from.b.x;
  const by = to.b.y - from.b.y;
  const aDot = ax * info.nx + ay * info.ny;
  const bDot = bx * info.nx + by * info.ny;
  const strongest = Math.abs(aDot) >= Math.abs(bDot) ? aDot : bDot;

  if (Math.abs(strongest) > 0.05) {
    return strongest >= 0 ? 1 : -1;
  }

  return 1;
}

function pointAt(line, t) {
  return {
    x: line.a.x + (line.b.x - line.a.x) * t,
    y: line.a.y + (line.b.y - line.a.y) * t,
  };
}

function samplePixel(imageData, x, y) {
  const px = Math.max(0, Math.min(imageData.width - 1, Math.round(x)));
  const py = Math.max(0, Math.min(imageData.height - 1, Math.round(y)));
  const index = (py * imageData.width + px) * 4;
  const data = imageData.data;

  return {
    r: data[index],
    g: data[index + 1],
    b: data[index + 2],
    a: data[index + 3],
  };
}

function drawQuad(context, a, b, c, d) {
  context.beginPath();
  context.moveTo(a.x, a.y);
  context.lineTo(b.x, b.y);
  context.lineTo(c.x, c.y);
  context.lineTo(d.x, d.y);
  context.closePath();
  context.fill();
}

function drawSweptTrace(interaction, sourceCanvas) {
  const path = interaction.path;
  const sourceLine = interaction.baseKnife;
  const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
  const sourcePixels = sourceContext.getImageData(0, 0, state.width, state.height);

  traceCtx.clearRect(0, 0, state.width, state.height);
  traceCtx.save();

  for (let i = 1; i < path.length; i += 1) {
    const prev = path[i - 1];
    const next = path[i];
    const segments = Math.max(1, Math.ceil(Math.max(lineLength(prev), lineLength(next))));

    for (let j = 0; j < segments; j += 1) {
      const overlap = 0.85 / segments;
      const t0 = Math.max(0, j / segments - overlap);
      const t1 = Math.min(1, (j + 1) / segments + overlap);
      const sampleAt = pointAt(sourceLine, (t0 + t1) / 2);
      const pixel = samplePixel(sourcePixels, sampleAt.x, sampleAt.y);

      if (pixel.a < 4) continue;

      traceCtx.fillStyle = `rgba(${pixel.r}, ${pixel.g}, ${pixel.b}, ${pixel.a / 255})`;
      drawQuad(
        traceCtx,
        pointAt(prev, t0),
        pointAt(prev, t1),
        pointAt(next, t1),
        pointAt(next, t0),
      );
    }
  }

  traceCtx.restore();
}

function applyKnifeGesture(interaction, to) {
  const from = interaction.baseKnife;
  if (!state.imageLoaded || lineLength(from) < MIN_KNIFE_LENGTH || lineLength(to) < MIN_KNIFE_LENGTH) return;

  const movingSide = sideForMovement(from, to);
  const sourceCanvas = interaction.baseCanvas;

  upperCtx.clearRect(0, 0, state.width, state.height);
  upperCtx.save();
  clipHalfPlane(upperCtx, from, movingSide);
  upperCtx.drawImage(sourceCanvas, 0, 0);
  upperCtx.restore();

  layerCtx.clearRect(0, 0, state.width, state.height);
  layerCtx.save();
  clipHalfPlane(layerCtx, from, -movingSide);
  layerCtx.drawImage(sourceCanvas, 0, 0);
  layerCtx.restore();

  drawSweptTrace(interaction, sourceCanvas);
  layerCtx.drawImage(trace, 0, 0);

  const matrix = transformForLines(from, to);
  layerCtx.save();
  layerCtx.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
  layerCtx.drawImage(upper, 0, 0);
  layerCtx.restore();
}

function applyBrushGesture(interaction, to) {
  const from = interaction.baseKnife;
  if (!state.imageLoaded || lineLength(from) < MIN_KNIFE_LENGTH || lineLength(to) < MIN_KNIFE_LENGTH) return;

  const sourceCanvas = interaction.baseCanvas;

  layerCtx.clearRect(0, 0, state.width, state.height);
  layerCtx.drawImage(sourceCanvas, 0, 0);

  drawSweptTrace(interaction, sourceCanvas);
  layerCtx.drawImage(trace, 0, 0);
}

function renderEmptyHint() {
  const cx = state.width / 2;
  const cy = state.height / 2;
  ctx.save();
  ctx.fillStyle = "rgba(20, 20, 18, 0.48)";
  ctx.font = "500 16px Inter, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("Загрузите растровый объект", cx, cy);
  ctx.restore();
}

function drawKnife() {
  if (!state.knife) return;

  const active = Boolean(state.interaction);
  const lineColor = active ? "rgba(23, 91, 255, 0.78)" : "rgba(70, 70, 66, 0.42)";
  const handleFill = active ? "rgba(255, 255, 255, 0.96)" : "rgba(255, 255, 255, 0.86)";
  const handleStroke = active ? "rgba(23, 91, 255, 0.92)" : "rgba(92, 92, 86, 0.48)";

  ctx.save();
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = lineColor;
  ctx.beginPath();
  ctx.moveTo(state.knife.a.x, state.knife.a.y);
  ctx.lineTo(state.knife.b.x, state.knife.b.y);
  ctx.stroke();

  for (const handle of [state.knife.a, state.knife.b]) {
    ctx.beginPath();
    ctx.arc(handle.x, handle.y, HANDLE_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = handleFill;
    ctx.fill();
    ctx.strokeStyle = handleStroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();
}

function render() {
  ctx.clearRect(0, 0, state.width, state.height);
  ctx.fillStyle = "#fbfbf8";
  ctx.fillRect(0, 0, state.width, state.height);

  ctx.save();
  ctx.translate(state.view.x, state.view.y);
  ctx.scale(state.view.scale, state.view.scale);

  if (state.imageLoaded) {
    ctx.drawImage(layer, 0, 0);
  } else {
    renderEmptyHint();
  }

  drawKnife();
  ctx.restore();
}

function beginInteraction(point, pointerId) {
  if (!state.imageLoaded) return;

  const hit = hitTest(point);

  if (state.interaction && state.knife) {
    if ((hit === "a" || hit === "b") && !isHandleClaimed(hit, pointerId)) {
      state.interaction.pointers.set(pointerId, {
        id: pointerId,
        mode: hit,
        previous: clonePoint(point),
      });
    }
    return;
  }

  if (!state.knife || !hit) {
    state.knife = {
      a: clonePoint(point),
      b: clonePoint(point),
    };
    state.interaction = {
      mode: "create",
      pointers: new Map([
        [
          pointerId,
          {
            id: pointerId,
            mode: "create",
            previous: clonePoint(point),
          },
        ],
      ]),
      previousKnife: cloneKnife(state.knife),
      historyEntry: null,
      changed: false,
    };
    render();
    return;
  }

  state.interaction = {
    mode: hit,
    pointers: new Map([
      [
        pointerId,
        {
          id: pointerId,
          mode: hit,
          previous: clonePoint(point),
        },
      ],
    ]),
    baseKnife: cloneKnife(state.knife),
    baseCanvas: gestureBase,
    path: [cloneKnife(state.knife)],
    historyEntry: captureHistoryEntry(),
    changed: false,
  };
  gestureBaseCtx.clearRect(0, 0, state.width, state.height);
  gestureBaseCtx.drawImage(layer, 0, 0);
}

function updateInteraction(point, pointerId) {
  const interaction = state.interaction;
  if (!interaction || !state.knife) return;

  const pointer = interaction.pointers.get(pointerId);
  if (!pointer) return;

  if (interaction.mode === "create") {
    state.knife.b = clonePoint(point);
    pointer.previous = clonePoint(point);
    render();
    return;
  }

  if (pointer.mode === "a") {
    state.knife.a = clonePoint(point);
  } else if (pointer.mode === "b") {
    state.knife.b = clonePoint(point);
  } else {
    const dx = point.x - pointer.previous.x;
    const dy = point.y - pointer.previous.y;
    state.knife.a.x += dx;
    state.knife.a.y += dy;
    state.knife.b.x += dx;
    state.knife.b.y += dy;
  }

  const lastPathItem = interaction.path[interaction.path.length - 1];
  const movedEnough =
    dist(lastPathItem.a, state.knife.a) + dist(lastPathItem.b, state.knife.b) >= 0.5;

  if (movedEnough) {
    interaction.path.push(cloneKnife(state.knife));
    interaction.changed = true;
  }

  if (state.toolMode === "brush") {
    applyBrushGesture(interaction, state.knife);
  } else {
    applyKnifeGesture(interaction, state.knife);
  }
  pointer.previous = clonePoint(point);
  render();
}

function endInteraction(pointerId = null) {
  if (state.interaction && pointerId !== null) {
    state.interaction.pointers.delete(pointerId);
  }

  if (state.interaction && state.interaction.pointers.size > 0) {
    render();
    return;
  }

  if (state.interaction && state.interaction.changed) {
    pushHistory(state.interaction.historyEntry);
  }

  if (state.knife && lineLength(state.knife) < MIN_KNIFE_LENGTH) {
    state.knife = null;
  }
  state.interaction = null;
  render();
}

function loadImageFromFile(file) {
  if (!file) return;

  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    state.originalImage = image;
    state.imageName = file.name.replace(/\.[^.]+$/, "") + "-knife-glitch.png";
    drawLoadedImage(image);
    URL.revokeObjectURL(url);
    render();
  };
  image.src = url;
}

function loadImageFromSrc(src, imageName = "default-photo-knife-glitch.png") {
  const image = new Image();
  image.onload = () => {
    state.originalImage = image;
    state.imageName = imageName;
    drawLoadedImage(image);
    render();
  };
  image.src = src;
}

function exportPng() {
  const output = document.createElement("canvas");
  output.width = state.width;
  output.height = state.height;
  const outputCtx = output.getContext("2d");
  outputCtx.fillStyle = "#fbfbf8";
  outputCtx.fillRect(0, 0, state.width, state.height);
  outputCtx.drawImage(layer, 0, 0);

  const link = document.createElement("a");
  link.download = state.imageName || "knife-glitch.png";
  link.href = output.toDataURL("image/png");
  link.click();
}

function setToolMode(mode) {
  state.toolMode = mode === "brush" ? "brush" : "rotator";

  for (const button of modeButtons) {
    const isActive = button.dataset.mode === state.toolMode;
    button.classList.toggle("active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  }
}

function drawDemoLayer() {
  const unit = Math.min(state.width, state.height) * 0.1;
  const barWidth = Math.max(34, unit * 0.52);
  const barHeight = Math.max(180, unit * 4.2);
  const bridgeHeight = Math.max(42, unit * 0.72);
  const gap = Math.max(34, unit * 0.64);
  const totalWidth = barWidth * 2 + gap;
  const x = (state.width - totalWidth) / 2;
  const y = (state.height - barHeight) / 2;

  layerCtx.clearRect(0, 0, state.width, state.height);
  layerCtx.fillStyle = "#000";
  layerCtx.fillRect(x, y, barWidth, barHeight);
  layerCtx.fillRect(x + barWidth + gap, y, barWidth, barHeight);
  layerCtx.fillRect(x + barWidth - 1, y + barHeight * 0.42, gap + 2, bridgeHeight);
  state.imageLoaded = true;
  clearHistory();
}

function loadDemoObject() {
  drawDemoLayer();
  state.imageLoaded = true;
  state.imageName = "demo-knife-glitch.png";
  state.originalImage = null;
  state.demoObject = true;
  state.knife = null;
  render();
}

uploadButton.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", (event) => loadImageFromFile(event.target.files[0]));

for (const button of modeButtons) {
  button.addEventListener("click", () => setToolMode(button.dataset.mode));
}

zoomOutButton.addEventListener("click", () => {
  zoomAt({ x: state.width / 2, y: state.height / 2 }, state.view.scale / 1.25);
});

zoomInButton.addEventListener("click", () => {
  zoomAt({ x: state.width / 2, y: state.height / 2 }, state.view.scale * 1.25);
});

zoomResetButton.addEventListener("click", resetView);

undoButton.addEventListener("click", undoLastStep);

resetButton.addEventListener("click", () => {
  if (state.originalImage) {
    drawLoadedImage(state.originalImage);
  } else if (state.demoObject) {
    drawDemoLayer();
    state.knife = null;
  } else {
    layerCtx.clearRect(0, 0, state.width, state.height);
    state.imageLoaded = false;
    state.knife = null;
    clearHistory();
  }
  render();
});

exportButton.addEventListener("click", exportPng);

canvas.addEventListener("pointerdown", (event) => {
  canvas.setPointerCapture(event.pointerId);
  const screenPoint = getScreenPointer(event);
  const worldPoint = screenToWorld(screenPoint);
  beginInteraction(worldPoint, event.pointerId);

  event.preventDefault();
});

canvas.addEventListener("pointermove", (event) => {
  if (updateViewGesture(event.pointerId, getScreenPointer(event))) {
    event.preventDefault();
    return;
  }

  if (state.interaction && state.interaction.pointers.has(event.pointerId)) {
    updateInteraction(getPointer(event), event.pointerId);
    event.preventDefault();
  }
});

canvas.addEventListener("pointerup", (event) => {
  endViewGesture(event.pointerId);

  if (state.interaction && state.interaction.pointers.has(event.pointerId)) {
    endInteraction(event.pointerId);
    event.preventDefault();
  }
  if (canvas.hasPointerCapture(event.pointerId)) {
    canvas.releasePointerCapture(event.pointerId);
  }
});

canvas.addEventListener("pointercancel", (event) => {
  endViewGesture(event.pointerId);
  endInteraction(event.pointerId);
  if (canvas.hasPointerCapture(event.pointerId)) {
    canvas.releasePointerCapture(event.pointerId);
  }
});
window.addEventListener("resize", fitCanvas);

setToolMode("rotator");
updateUndoState();
fitCanvas();

const query = new URLSearchParams(window.location.search);

if (query.has("demo")) {
  loadDemoObject();
} else {
  loadImageFromSrc(DEFAULT_IMAGE_SRC);
}
