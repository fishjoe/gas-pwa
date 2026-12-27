const photoInput = document.querySelector("#photo-input");
const cameraButton = document.querySelector("#camera-button");
const scanControls = document.querySelector("#scan-controls");
const sourceCanvas = document.querySelector("#source-canvas");
const correctedCanvas = document.querySelector("#corrected-canvas");
const cropOverlay = document.querySelector("#crop-overlay");
const results = document.querySelector("#results");
const statusMessage = document.querySelector("#status");
const recognizeButton = document.querySelector("#recognize-button");
const corners = [];
let currentObjectUrl;
let draggedCorner = -1;
let lastConfidence = NaN;

const canvasContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
const correctedContext = correctedCanvas.getContext("2d");
const cornerNames = ["Top left", "Top right", "Bottom right", "Bottom left"];

function setStatus(message, isError = false) {
  statusMessage.textContent = message;
  statusMessage.classList.toggle("error", isError);
}

function setBusy(isBusy) {
  document.querySelectorAll("#camera-button, #scan-controls button, #results button").forEach((button) => {
    button.disabled = isBusy;
  });
  cropOverlay.style.pointerEvents = isBusy ? "none" : "";
  cropOverlay.setAttribute("aria-disabled", String(isBusy));
}

function distance(first, second) {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function isConvex(points) {
  for (let index = 0; index < points.length; index += 1) {
    const first = points[index];
    const second = points[(index + 1) % points.length];
    const third = points[(index + 2) % points.length];
    const cross =
      (second.x - first.x) * (third.y - second.y) -
      (second.y - first.y) * (third.x - second.x);
    if (cross < 1) {
      return false;
    }
  }
  return true;
}

function renderCropOverlay() {
  const { width, height } = sourceCanvas;
  const pointList = corners.map((point) => `${point.x},${point.y}`).join(" ");
  const path = cropOverlay.querySelector(".crop-shade");
  const outline = cropOverlay.querySelector(".crop-outline");
  path.setAttribute(
    "d",
    `M0 0H${width}V${height}H0Z M${pointList.replaceAll(" ", "L")}Z`
  );
  outline.setAttribute("points", pointList);
  cropOverlay.querySelectorAll(".crop-handle").forEach((handle, index) => {
    const point = corners[index];
    handle.setAttribute("cx", point.x);
    handle.setAttribute("cy", point.y);
  });
}

function findReceiptBounds() {
  const maxDimension = 320;
  const scale = Math.min(1, maxDimension / Math.max(sourceCanvas.width, sourceCanvas.height));
  const sampleCanvas = document.createElement("canvas");
  sampleCanvas.width = Math.max(1, Math.round(sourceCanvas.width * scale));
  sampleCanvas.height = Math.max(1, Math.round(sourceCanvas.height * scale));
  const sampleContext = sampleCanvas.getContext("2d", { willReadFrequently: true });
  sampleContext.drawImage(sourceCanvas, 0, 0, sampleCanvas.width, sampleCanvas.height);

  const { data } = sampleContext.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height);
  const width = sampleCanvas.width;
  const height = sampleCanvas.height;
  const size = width * height;
  const light = new Uint8Array(size);
  for (let pixel = 0; pixel < size; pixel += 1) {
    const offset = pixel * 4;
    const brightness =
      data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114;
    light[pixel] = brightness >= 180 ? 1 : 0;
  }

  const visited = new Uint8Array(size);
  const queue = new Int32Array(size);
  let best = null;
  for (let start = 0; start < size; start += 1) {
    if (!light[start] || visited[start]) {
      continue;
    }

    let head = 0;
    let tail = 0;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    let touchesEdge = false;
    visited[start] = 1;
    queue[tail] = start;
    tail += 1;

    while (head < tail) {
      const current = queue[head];
      head += 1;
      const x = current % width;
      const y = Math.floor(current / width);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      touchesEdge ||= x === 0 || y === 0 || x === width - 1 || y === height - 1;

      const neighbors = [current - 1, current + 1, current - width, current + width];
      for (const neighbor of neighbors) {
        if (
          neighbor < 0 ||
          neighbor >= size ||
          visited[neighbor] ||
          !light[neighbor] ||
          (Math.abs((neighbor % width) - x) + Math.abs(Math.floor(neighbor / width) - y) !== 1)
        ) {
          continue;
        }
        visited[neighbor] = 1;
        queue[tail] = neighbor;
        tail += 1;
      }
    }

    const area = tail;
    if (touchesEdge || area < size * 0.04 || area > size * 0.9 || (best && area <= best.area)) {
      continue;
    }
    best = { area, minX, minY, maxX, maxY };
  }

  if (!best) {
    return null;
  }
  const padX = Math.max(2, (best.maxX - best.minX) * 0.015);
  const padY = Math.max(2, (best.maxY - best.minY) * 0.015);
  return [
    { x: Math.max(0, (best.minX - padX) / scale), y: Math.max(0, (best.minY - padY) / scale) },
    { x: Math.min(sourceCanvas.width, (best.maxX + padX) / scale), y: Math.max(0, (best.minY - padY) / scale) },
    { x: Math.min(sourceCanvas.width, (best.maxX + padX) / scale), y: Math.min(sourceCanvas.height, (best.maxY + padY) / scale) },
    { x: Math.max(0, (best.minX - padX) / scale), y: Math.min(sourceCanvas.height, (best.maxY + padY) / scale) }
  ];
}

function setCorners(points) {
  corners.splice(0, corners.length, ...points);
  renderCropOverlay();
  results.classList.remove("visible");
  correctedCanvas.width = 0;
  correctedCanvas.height = 0;
  recognizeButton.disabled = false;
}

function initializeCropOverlay() {
  const { width, height } = sourceCanvas;
  cropOverlay.setAttribute("viewBox", `0 0 ${width} ${height}`);
  cropOverlay.replaceChildren();

  const shade = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shade.setAttribute("class", "crop-shade");
  cropOverlay.append(shade);

  const outline = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
  outline.setAttribute("class", "crop-outline");
  cropOverlay.append(outline);

  const radius = Math.max(28, Math.min(width, height) * 0.035);
  for (let index = 0; index < 4; index += 1) {
    const handle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    handle.setAttribute("class", "crop-handle");
    handle.setAttribute("r", radius);
    handle.setAttribute("tabindex", "0");
    handle.setAttribute("role", "button");
    handle.setAttribute("aria-label", `${cornerNames[index]} crop corner; use arrow keys to adjust`);
    handle.dataset.index = index;
    cropOverlay.append(handle);
  }

  const detected = findReceiptBounds();
  if (detected) {
    setCorners(detected);
    setStatus("Receipt area detected. Check and drag the corners to adjust.");
  } else {
    resetCorners();
    setStatus("No clear receipt edge found. Drag the corners to align it manually.");
  }
}

function resetCorners() {
  const insetX = sourceCanvas.width * 0.08;
  const insetY = sourceCanvas.height * 0.08;
  setCorners(
    [
      { x: insetX, y: insetY },
      { x: sourceCanvas.width - insetX, y: insetY },
      { x: sourceCanvas.width - insetX, y: sourceCanvas.height - insetY },
      { x: insetX, y: sourceCanvas.height - insetY }
    ]
  );
  setStatus("Drag the corners to align the receipt before correction.");
}

function autoLocateReceipt() {
  const detected = findReceiptBounds();
  if (!detected) {
    resetCorners();
    setStatus("Auto locate failed. The default crop frame was restored; drag the corners manually.", true);
    return;
  }
  setCorners(detected);
  setStatus("Receipt area detected. Check and drag the corners to adjust.");
}

function rotatePhoto() {
  const rotated = document.createElement("canvas");
  rotated.width = sourceCanvas.height;
  rotated.height = sourceCanvas.width;
  const context = rotated.getContext("2d");
  context.translate(rotated.width, 0);
  context.rotate(Math.PI / 2);
  context.drawImage(sourceCanvas, 0, 0);
  sourceCanvas.width = rotated.width;
  sourceCanvas.height = rotated.height;
  canvasContext.drawImage(rotated, 0, 0);
  initializeCropOverlay();
}

function moveCorner(index, point) {
  const margin = 2;
  const candidate = corners.map((corner) => ({ ...corner }));
  candidate[index] = {
    x: Math.max(margin, Math.min(sourceCanvas.width - margin, point.x)),
    y: Math.max(margin, Math.min(sourceCanvas.height - margin, point.y))
  };
  if (isConvex(candidate)) {
    corners[index] = candidate[index];
    renderCropOverlay();
    results.classList.remove("visible");
    correctedCanvas.width = 0;
    correctedCanvas.height = 0;
  }
}

function pointerPosition(event) {
  const bounds = cropOverlay.getBoundingClientRect();
  return {
    x: ((event.clientX - bounds.left) / bounds.width) * sourceCanvas.width,
    y: ((event.clientY - bounds.top) / bounds.height) * sourceCanvas.height
  };
}

cropOverlay.addEventListener("pointerdown", (event) => {
  const handle = event.target.closest(".crop-handle");
  if (!handle) {
    return;
  }
  event.preventDefault();
  draggedCorner = Number(handle.dataset.index);
  handle.setPointerCapture(event.pointerId);
});

cropOverlay.addEventListener("pointermove", (event) => {
  if (draggedCorner !== -1) {
    moveCorner(draggedCorner, pointerPosition(event));
  }
});

cropOverlay.addEventListener("pointerup", () => {
  draggedCorner = -1;
});

cropOverlay.addEventListener("pointercancel", () => {
  draggedCorner = -1;
});

cropOverlay.addEventListener("keydown", (event) => {
  if (cropOverlay.getAttribute("aria-disabled") === "true") {
    return;
  }
  const handle = event.target.closest(".crop-handle");
  if (!handle || !event.key.startsWith("Arrow")) {
    return;
  }
  event.preventDefault();
  const index = Number(handle.dataset.index);
  const step = Math.max(1, Math.round(Math.min(sourceCanvas.width, sourceCanvas.height) * (event.shiftKey ? 0.02 : 0.005)));
  const delta = {
    x: event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0,
    y: event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0
  };
  moveCorner(index, { x: corners[index].x + delta.x, y: corners[index].y + delta.y });
});

function loadPhoto(file) {
  if (!file) {
    return;
  }
  if (!file.type.startsWith("image/")) {
    setStatus("Choose a photo or use the camera.", true);
    return;
  }

  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
  }
  const objectUrl = URL.createObjectURL(file);
  currentObjectUrl = objectUrl;
  const image = new Image();
  image.onload = () => {
    if (currentObjectUrl !== objectUrl) {
      URL.revokeObjectURL(objectUrl);
      return;
    }
    const maxDimension = 1800;
    const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
    sourceCanvas.width = Math.round(image.naturalWidth * scale);
    sourceCanvas.height = Math.round(image.naturalHeight * scale);
    canvasContext.drawImage(image, 0, 0, sourceCanvas.width, sourceCanvas.height);
    scanControls.classList.add("visible");
    results.classList.remove("visible");
    initializeCropOverlay();
    URL.revokeObjectURL(objectUrl);
    currentObjectUrl = null;
  };
  image.onerror = () => {
    URL.revokeObjectURL(objectUrl);
    if (currentObjectUrl === objectUrl) {
      currentObjectUrl = null;
    }
    setStatus("Could not read this photo. Please choose another.", true);
  };
  image.src = currentObjectUrl;
}

function solveHomography(destinationPoints, sourcePoints) {
  const matrix = [];
  destinationPoints.forEach((point, index) => {
    const { x, y } = sourcePoints[index];
    matrix.push([point.x, point.y, 1, 0, 0, 0, -x * point.x, -x * point.y, x]);
    matrix.push([0, 0, 0, point.x, point.y, 1, -y * point.x, -y * point.y, y]);
  });

  for (let column = 0; column < 8; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < 8; row += 1) {
      if (Math.abs(matrix[row][column]) > Math.abs(matrix[pivot][column])) {
        pivot = row;
      }
    }
    [matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]];
    const divisor = matrix[column][column];
    if (Math.abs(divisor) < 1e-10) {
      throw new Error("Could not correct the current crop area. Adjust the corners.");
    }
    for (let cell = column; cell <= 8; cell += 1) {
      matrix[column][cell] /= divisor;
    }
    for (let row = 0; row < 8; row += 1) {
      if (row === column) {
        continue;
      }
      const factor = matrix[row][column];
      for (let cell = column; cell <= 8; cell += 1) {
        matrix[row][cell] -= factor * matrix[column][cell];
      }
    }
  }
  return matrix.map((row) => row[8]);
}

function rectifyReceipt() {
  const [topLeft, topRight, bottomRight, bottomLeft] = corners;
  const outputWidth = Math.round(Math.max(distance(topLeft, topRight), distance(bottomLeft, bottomRight)));
  const outputHeight = Math.round(Math.max(distance(topLeft, bottomLeft), distance(topRight, bottomRight)));
  if (outputWidth < 40 || outputHeight < 40) {
    throw new Error("The crop area is too small. Adjust the four corners.");
  }
  correctedCanvas.width = outputWidth;
  correctedCanvas.height = outputHeight;
  const homography = solveHomography(
    [
      { x: 0, y: 0 },
      { x: outputWidth, y: 0 },
      { x: outputWidth, y: outputHeight },
      { x: 0, y: outputHeight }
    ],
    [topLeft, topRight, bottomRight, bottomLeft]
  );
  const source = canvasContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
  const target = correctedContext.createImageData(outputWidth, outputHeight);

  for (let y = 0; y < outputHeight; y += 1) {
    for (let x = 0; x < outputWidth; x += 1) {
      const denominator = homography[6] * x + homography[7] * y + 1;
      const sourceX = (homography[0] * x + homography[1] * y + homography[2]) / denominator;
      const sourceY = (homography[3] * x + homography[4] * y + homography[5]) / denominator;
      if (
        sourceX < 0 ||
        sourceY < 0 ||
        sourceX >= sourceCanvas.width - 1 ||
        sourceY >= sourceCanvas.height - 1
      ) {
        continue;
      }

      const left = Math.floor(sourceX);
      const top = Math.floor(sourceY);
      const xWeight = sourceX - left;
      const yWeight = sourceY - top;
      const targetOffset = (y * outputWidth + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const topLeftIndex = (top * sourceCanvas.width + left) * 4 + channel;
        const topRightIndex = topLeftIndex + 4;
        const bottomLeftIndex = topLeftIndex + sourceCanvas.width * 4;
        const bottomRightIndex = bottomLeftIndex + 4;
        const topValue =
          source.data[topLeftIndex] * (1 - xWeight) +
          source.data[topRightIndex] * xWeight;
        const bottomValue =
          source.data[bottomLeftIndex] * (1 - xWeight) +
          source.data[bottomRightIndex] * xWeight;
        target.data[targetOffset + channel] =
          topValue * (1 - yWeight) + bottomValue * yWeight;
      }
    }
  }
  correctedContext.putImageData(target, 0, 0);
}

function parseReceipt(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const merchant = lines.find((line) => !/^(\d{4}[-/.]|\d{1,2}[:/-]\d{1,2})/.test(line)) || "";
  let date = "";
  const yearFirst = text.match(/\b(20\d{2})[./-](\d{1,2})[./-](\d{1,2})\b/);
  const monthFirst = text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b/);
  if (yearFirst) {
    date = `${yearFirst[1]}-${yearFirst[2].padStart(2, "0")}-${yearFirst[3].padStart(2, "0")}`;
  } else if (monthFirst) {
    date = `${monthFirst[3]}-${monthFirst[1].padStart(2, "0")}-${monthFirst[2].padStart(2, "0")}`;
  }
  let total = "";
  for (const line of lines) {
    if (!/(amount\s*due|grand\s*total|balance\s*due|total)/i.test(line)) {
      continue;
    }
    const matches = [...line.matchAll(/\$?\s*(\d[\d,]*(?:\.\d{1,2})?)/g)];
    if (matches.length > 0) {
      total = matches[matches.length - 1][1].replace(/,/g, "");
      break;
    }
  }
  return {
    merchant,
    date,
    total
  };
}

function showReceiptFields(text, confidence) {
  const fields = parseReceipt(text);
  document.querySelector("#merchant-value").textContent = fields.merchant || "Not found";
  document.querySelector("#date-value").textContent = fields.date || "Not found";
  document.querySelector("#total-value").textContent = fields.total ? `$${fields.total}` : "Not found";
  document.querySelector("#confidence-value").textContent =
    Number.isFinite(confidence) ? `${Math.round(confidence)}%` : "-";
}

async function recognizeReceipt() {
  try {
    rectifyReceipt();
  } catch (error) {
    setStatus(error.message, true);
    return;
  }

  results.classList.add("visible");
  setBusy(true);
  document.querySelector("#ocr-text").value = "";
  lastConfidence = NaN;
  showReceiptFields("", NaN);

  if (!window.Tesseract) {
    setStatus("The OCR engine failed to load. Check your connection and refresh.", true);
    setBusy(false);
    return;
  }

  let worker;
  try {
    setStatus("Starting local OCR and downloading the English recognition model...");
    worker = await window.Tesseract.createWorker("eng", 1, {
      langPath: "https://tessdata.projectnaptha.com/4.0.0",
      gzip: true,
      logger: (progress) => {
        if (progress.status === "recognizing text") {
          setStatus(`Recognizing receipt text locally: ${Math.round(progress.progress * 100)}%`);
        } else if (progress.status) {
          setStatus(`Preparing OCR: ${progress.status}`);
        }
      }
    });
    const { data } = await worker.recognize(correctedCanvas);
    document.querySelector("#ocr-text").value = data.text.trim();
    lastConfidence = data.confidence;
    showReceiptFields(data.text, data.confidence);
    setStatus(data.text.trim() ? "Recognition complete. Review and correct the text." : "No text found. Adjust the crop area or retake the photo.");
  } catch (error) {
    console.error("Local receipt OCR failed:", error);
    setStatus("Recognition failed. Check the network and photo quality, then retry.", true);
  } finally {
    if (worker) {
      await worker.terminate();
    }
    setBusy(false);
  }
}

cameraButton.addEventListener("click", () => photoInput.click());
photoInput.addEventListener("change", () => {
  loadPhoto(photoInput.files[0]);
  photoInput.value = "";
});
document.querySelector("#retake-button").addEventListener("click", () => photoInput.click());
document.querySelector("#auto-locate-button").addEventListener("click", autoLocateReceipt);
document.querySelector("#reset-corners-button").addEventListener("click", resetCorners);
document.querySelector("#rotate-button").addEventListener("click", rotatePhoto);
recognizeButton.addEventListener("click", recognizeReceipt);
document.querySelector("#new-scan-button").addEventListener("click", () => {
  scanControls.classList.remove("visible");
  results.classList.remove("visible");
  sourceCanvas.width = 0;
  sourceCanvas.height = 0;
  setStatus("");
  photoInput.click();
});
document.querySelector("#copy-button").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(document.querySelector("#ocr-text").value);
    setStatus("Recognized text copied.");
  } catch (error) {
    setStatus("Clipboard access failed. Long-press the text to copy it manually.", true);
  }
});
document.querySelector("#ocr-text").addEventListener("input", (event) => {
  showReceiptFields(event.currentTarget.value, lastConfidence);
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./service-worker.js").catch((error) => {
      console.error("Service worker registration failed:", error);
    });
  });
}
