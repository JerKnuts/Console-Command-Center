import { createPreviewController, type PreviewGamepadEvent } from './preview-controller.ts';
import { thumbnailUrl } from './preview-thumbnails.ts';
import { previewOrientation, orientPreviewMeshes } from './preview-orientation.ts';
import { errorReportGuidance } from './error-guidance.ts';
import { createLoadingRing } from './loading-ring.ts';
import { isDevModeEnabled } from './dev-feedback.ts';
import { PREVIEW_BACKGROUNDS, previewBackground, type PreviewBackgroundId } from './preview-backgrounds.ts';
const previewModelPaths = new WeakMap<ArrayBuffer, string>();

type RecordForPreview = { value: string; label: string; type: string; available?: boolean; source?: string; category?: string };
type RequestPreview = (name: string, payload: Record<string, string | number | boolean>) => Promise<unknown>;
export function canPreviewModel(entry: RecordForPreview, _advanced?: boolean): boolean {
  return (
    entry.category !== 'Ships' &&
    entry.available !== false &&
    /^[\dA-F]{8}$/i.test(entry.value) &&
    ['BOOK', 'MISC', 'WEAP', 'ARMO', 'AMMO', 'ALCH', 'FURN', 'STAT', 'MSTT', 'ACTI', 'CONT', 'DOOR', 'GBFM', 'PKIN', 'COBJ'].includes(
      entry.type.toUpperCase(),
    )
  );
}
// Stand thin reading items on their long edge before generating a still image.
// Existing upright inventory book art keeps its authored orientation.
export function orientReadingPreview(meshes: import('./preview-renderer.ts').PreviewMesh[]): void {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of meshes)
    for (let i = 0; i < mesh.positions.length; i++) {
      const axis = i % 3;
      min[axis] = Math.min(min[axis], mesh.positions[i]);
      max[axis] = Math.max(max[axis], mesh.positions[i]);
    }
  const size = max.map((v, i) => v - min[i]);
  if (size[1] < Math.min(size[0], size[2])) {
    for (const mesh of meshes)
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const [x, y, z] = mesh.positions.subarray(i, i + 3);
        if (size[0] >= size[2]) {
          mesh.positions[i] = z;
          mesh.positions[i + 1] = x;
          mesh.positions[i + 2] = y;
        } else {
          mesh.positions[i + 1] = -z;
          mesh.positions[i + 2] = y;
        }
      }
  } else if (size[2] < size[0] && size[0] > size[1]) {
    for (const mesh of meshes)
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const x = mesh.positions[i];
        mesh.positions[i] = -mesh.positions[i + 1];
        mesh.positions[i + 1] = x;
      }
  }
}
export function previewMannequinFit(label: string, category = ''): 'standard' | 'outfit' | 'suit' {
  if (category === 'Spacesuits' || /\bspace[ -]?suit\b/i.test(label)) return 'suit';
  return ['Helmets', 'Packs'].includes(category) || /\b(helmet|hat|cap|backpack|pack)\b/i.test(label) ? 'standard' : 'outfit';
}
export function defaultPreviewMannequin(_type: string, _label: string, _category = ''): boolean {
  return false;
}
export async function fetchPreview(
  request: RequestPreview,
  formId: string,
  current: () => boolean,
  mannequin = false,
  quality: 'low' | 'medium' | 'high' | 'ultra' = 'high',
  sex: 'male' | 'female' = 'female',
  geometryOnly: boolean | 'color' = false,
  mannequinSex: 'auto' | 'female' | 'male' = 'auto',
  mannequinFit: 'standard' | 'outfit' | 'suit' = 'outfit',
): Promise<ArrayBuffer> {
  const transferLimit = (quality === 'ultra' ? 256 : 64) * 1024 * 1024;
  const reply = (await request('console.command-center.previewModel', {
    formId,
    mannequin: mannequin ? 1 : 0,
    quality,
    sex,
    mannequinSex,
    mannequinFit,
    stage: geometryOnly === 'color' ? 'color' : geometryOnly ? 'geometry' : 'complete',
  })) as {
    ok?: boolean;
    ticket?: string;
    bytes?: number;
    compression?: string;
    decodedBytes?: number;
    maxChunkBytes?: number;
    modelPath?: string;
  };
  if (!reply?.ok || typeof reply.ticket !== 'string' || !Number.isInteger(reply.bytes) || reply.bytes! < 12 || reply.bytes! > transferLimit)
    throw new Error('The native plugin returned an invalid model response.');
  const finish = (buffer: ArrayBuffer): ArrayBuffer => {
    if (typeof reply.modelPath === 'string' && reply.modelPath.length <= 1024) {
      previewModelPaths.set(buffer, reply.modelPath);
    }
    return buffer;
  };
  if (
    reply.maxChunkBytes !== undefined &&
    (!Number.isInteger(reply.maxChunkBytes) || reply.maxChunkBytes < 4096 || reply.maxChunkBytes > 262144)
  )
    throw new Error('Invalid model transfer capability.');
  const ticket = reply.ticket;
  const chunkSize = reply.maxChunkBytes ?? 65536,
    parallel = 4;
  const data = new Uint8Array(reply.bytes!);
  const range = async (start: number, end: number) => {
    for (let offset = start; offset < end;) {
      if (!current()) throw new Error('Preview closed.');
      let chunk: { ok?: boolean; data?: string; offset?: number } | undefined,
        receivedLimit = chunkSize;
      for (let attempt = 0; attempt < 3; ++attempt) {
        try {
          receivedLimit = Math.min(
            end - offset,
            attempt === 0
              ? chunkSize
              : attempt === 1
                ? Math.max(4096, Math.min(65536, Math.floor(chunkSize / 2)))
                : Math.max(4096, Math.min(16384, Math.floor(chunkSize / 4))),
          );
          chunk = (await request('console.command-center.previewChunk', { ticket, offset, maxBytes: receivedLimit })) as typeof chunk;
          break;
        } catch (error) {
          if (!current()) throw new Error('Preview closed.');
          if (attempt === 2) throw error;
        }
      }
      if (!chunk?.ok || chunk.offset !== offset || typeof chunk.data !== 'string' || chunk.data.length > Math.ceil(receivedLimit / 3) * 4)
        throw new Error('Invalid model transfer chunk.');
      const bytes = atob(chunk.data);
      if (!bytes.length || bytes.length > receivedLimit || offset + bytes.length > end) throw new Error('Model transfer size mismatch.');
      for (let i = 0; i < bytes.length; ++i) data[offset + i] = bytes.charCodeAt(i);
      offset += bytes.length;
    }
  };
  // Four bounded negotiated ranges stay below the native per-reply cap. Drain
  // every outstanding reply on failure before another preview can take over.
  // Pace batches below the host's 128 page-messages/sec cap, leaving room for UI requests.
  for (let start = 0; start < data.length; start += parallel * chunkSize) {
    const batchStarted = performance.now();
    const results = await Promise.allSettled(
      Array.from({ length: Math.min(parallel, Math.ceil((data.length - start) / chunkSize)) }, (_, i) =>
        range(start + i * chunkSize, Math.min(data.length, start + (i + 1) * chunkSize)),
      ),
    );
    const failure = results.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    if (start + parallel * chunkSize < data.length)
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 70 - (performance.now() - batchStarted))));
  }

  if (reply.compression) {
    if (
      reply.compression !== 'deflate' ||
      !Number.isInteger(reply.decodedBytes) ||
      reply.decodedBytes! < 12 ||
      reply.decodedBytes! > transferLimit
    )
      throw new Error('Invalid compressed model response.');
    const decoded = new Uint8Array(reply.decodedBytes!);
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    let offset = 0;
    try {
      while (true) {
        if (!current()) throw new Error('Preview closed.');
        const part = await reader.read();
        if (part.done) break;
        if (offset + part.value.length > decoded.length) throw new Error('Model decompression size mismatch.');
        decoded.set(part.value, offset);
        offset += part.value.length;
      }
      if (offset !== decoded.length) throw new Error('Model decompression size mismatch.');
      return finish(decoded.buffer);
    } finally {
      await reader.cancel();
    }
  }
  return finish(data.buffer);
}
export function installModelPreview(
  request: RequestPreview,
  options?: {
    advanced?: () => boolean;
    quality: () => 'low' | 'medium' | 'high' | 'ultra';
    setQuality?: (quality: 'low' | 'medium' | 'high' | 'ultra') => void;
    background?: () => PreviewBackgroundId;
    setBackground?: (background: PreviewBackgroundId) => void;
    livePreviews?: () => boolean;
  },
): void {
  document.documentElement.style.setProperty('--ccc-preview-background', previewBackground(options?.background?.()).css);
  const renderers = new Set<ReturnType<(typeof import('./preview-renderer'))['createPreviewRenderer']>>();
  const track = (renderer: ReturnType<(typeof import('./preview-renderer'))['createPreviewRenderer']>) => {
    renderers.add(renderer);
    renderer.showMissingTextures(isDevModeEnabled());
    const dispose = renderer.dispose;
    renderer.dispose = () => {
      renderers.delete(renderer);
      dispose();
    };
    return renderer;
  };
  document.addEventListener('ccc-dev-mode-change', () => {
    for (const renderer of renderers) renderer.showMissingTextures(isDevModeEnabled());
  });
  let rememberedMannequin: boolean | undefined;
  let transfer: Promise<unknown> = Promise.resolve();
  const queuedPreview = (...args: Parameters<typeof fetchPreview> extends [unknown, ...infer Rest] ? Rest : never) => {
    const result = transfer
      .catch(() => {})
      .then(() => {
        if (!args[1]()) throw new Error('Preview closed.');
        return fetchPreview(request, ...args);
      });
    transfer = result.catch(() => {});
    return result;
  };
  const inlineCache = new Map<string, ArrayBuffer>();
  const fullCache = new Map<string, ArrayBuffer>();
  const remember = (cacheKey: string, buffer: ArrayBuffer) => {
    if (buffer.byteLength <= 256 * 1024 * 1024) {
      fullCache.delete(cacheKey);
      let bytes = buffer.byteLength;
      for (const value of fullCache.values()) bytes += value.byteLength;
      while (fullCache.size && (fullCache.size >= 4 || bytes > 256 * 1024 * 1024)) {
        const oldest = fullCache.keys().next().value!;
        bytes -= fullCache.get(oldest)!.byteLength;
        fullCache.delete(oldest);
      }
      fullCache.set(cacheKey, buffer);
    }
  };
  document.addEventListener('click', async (event) => {
    const trigger = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-preview-model]');
    if (!trigger || trigger.dataset.previewType?.toUpperCase() === 'BOOK' || document.querySelector('dialog.model-preview-dialog[open]'))
      return;
    const id = trigger.dataset.previewModel;
    if (!id || !/^[\dA-F]{8}$/i.test(id)) return;
    if (!trigger.isConnected || document.querySelector('dialog.model-preview-dialog[open]')) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'model-preview-dialog osf-card';
    dialog.tabIndex = -1;
    const title = document.createElement('h3');
    title.textContent = trigger.dataset.previewLabel ?? 'Item model';
    dialog.setAttribute('aria-label', title.textContent + ' Model Viewer');
    const close = document.createElement('button');
    close.className = 'osf-btn osf-btn--sm';
    close.type = 'button';
    close.textContent = 'Close';
    const header = document.createElement('header');
    header.append(title, close);
    const status = document.createElement('p');
    status.className = 'model-preview-status';
    status.setAttribute('role', 'status');
    status.textContent = 'Loading the installed item model…';
    const canvas = document.createElement('canvas');
    canvas.className = 'model-preview-canvas';
    canvas.hidden = true;
    canvas.tabIndex = 0;
    canvas.setAttribute(
      'aria-label',
      'Left-drag to move the model. Hold the mouse wheel and drag to orbit. Hold right mouse and drag up/down to zoom. Scroll to zoom. Shift plus arrow keys also moves the model.',
    );
    const controls = document.createElement('div');
    controls.className = 'model-preview-controls';
    const stage = document.createElement('div');
    stage.className = 'model-preview-stage';
    stage.append(canvas);
    const supportsMannequin = trigger.dataset.previewType === 'ARMO';
    let mannequin = supportsMannequin
      ? (rememberedMannequin ??
        defaultPreviewMannequin(trigger.dataset.previewType ?? '', trigger.dataset.previewLabel ?? '', trigger.dataset.previewCategory))
      : false;
    let sex: 'male' | 'female' = trigger.dataset.previewSex === 'male' ? 'male' : 'female';
    const sexButton = document.createElement('button');
    sexButton.type = 'button';
    sexButton.className = 'osf-btn osf-btn--sm';
    const mannequinButton = document.createElement('button');
    mannequinButton.type = 'button';
    mannequinButton.className = 'osf-btn osf-btn--sm';
    let mannequinSex: 'auto' | 'female' | 'male' = 'auto';
    const mannequinSexButton = document.createElement('button');
    mannequinSexButton.type = 'button';
    mannequinSexButton.className = 'osf-btn osf-btn--sm';
    mannequinSexButton.title = 'Choose the mannequin independently from the outfit body';
    if (supportsMannequin) controls.append(mannequinButton, sexButton, mannequinSexButton);
    let renderer: ReturnType<(typeof import('./preview-renderer'))['createPreviewRenderer']> | undefined;
    const qualityLabel = document.createElement('label');
    qualityLabel.className = 'model-preview-quality';
    qualityLabel.textContent = 'Quality ';
    const qualitySelect = document.createElement('select');
    qualitySelect.className = 'osf-input';
    qualitySelect.setAttribute('aria-label', '3D preview quality');
    for (const value of ['low', 'medium', 'high', 'ultra']) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value[0].toUpperCase() + value.slice(1);
      qualitySelect.append(option);
    }
    qualitySelect.value = options?.quality() ?? 'high';
    qualityLabel.append(qualitySelect);
    controls.append(qualityLabel);
    const backgroundLabel = document.createElement('label');
    backgroundLabel.className = 'model-preview-background';
    backgroundLabel.textContent = 'Background ';
    const backgroundSelect = document.createElement('select');
    backgroundSelect.className = 'osf-input';
    backgroundSelect.setAttribute('aria-label', 'Model Viewer background');
    for (const background of PREVIEW_BACKGROUNDS) {
      const option = document.createElement('option');
      option.value = background.id;
      option.textContent = background.label;
      backgroundSelect.append(option);
    }
    backgroundSelect.value = previewBackground(options?.background?.()).id;
    backgroundLabel.append(backgroundSelect);
    controls.append(backgroundLabel);
    backgroundSelect.addEventListener('change', () => {
      const background = previewBackground(backgroundSelect.value);
      backgroundSelect.value = background.id;
      document.documentElement.style.setProperty('--ccc-preview-background', background.css);
      options?.setBackground?.(background.id);
    });
    let lightMode = false,
      texturesEnabled = true;
    const textureButton = document.createElement('button');
    textureButton.type = 'button';
    textureButton.className = 'osf-btn osf-btn--sm';
    textureButton.textContent = 'Textures: On';
    textureButton.setAttribute('aria-pressed', 'true');
    controls.append(textureButton);
    textureButton.addEventListener('click', () => {
      texturesEnabled = !texturesEnabled;
      textureButton.textContent = `Textures: ${texturesEnabled ? 'On' : 'Off'}`;
      textureButton.setAttribute('aria-pressed', String(texturesEnabled));
      renderer?.showTextures(texturesEnabled);
    });
    const updateLightMarker = () => renderer?.showLightMarker(lightMode && !lighting.hidden);
    const loading = document.createElement('div');
    loading.className = 'model-preview-loading';
    loading.hidden = true;
    loading.setAttribute('role', 'status');
    loading.setAttribute('aria-label', 'Loading preview textures');
    loading.append(createLoadingRing());
    stage.append(loading);
    const lighting = document.createElement('div');
    lighting.className = 'model-preview-lighting';
    lighting.hidden = true;
    const moveLight = document.createElement('button');
    moveLight.type = 'button';
    moveLight.className = 'osf-btn osf-btn--sm';
    moveLight.textContent = 'Move Light';
    moveLight.setAttribute('aria-pressed', 'false');
    const brightness = document.createElement('label');
    brightness.textContent = 'Brightness ';
    const power = document.createElement('input');
    power.type = 'range';
    power.min = '0.1';
    power.max = '3';
    power.step = '0.1';
    power.value = '1';
    power.setAttribute('aria-label', 'Preview light brightness');
    brightness.append(power);
    const hint = document.createElement('span');
    hint.textContent = 'Left-drag places the light under the cursor. Hold Shift for the far side. Arrow keys also move it.';
    lighting.append(moveLight, brightness, hint);
    moveLight.addEventListener('click', () => {
      lightMode = !lightMode;
      moveLight.setAttribute('aria-pressed', String(lightMode));
      moveLight.classList.toggle('osf-btn--osf-accent', lightMode);
      updateLightMarker();
      canvas.setAttribute(
        'aria-label',
        lightMode
          ? 'Left-drag or arrow keys move the light. Middle-drag orbits. Right-drag up/down zooms. Scroll zooms.'
          : 'Left-drag pans. Middle-drag orbits. Right-drag up/down zooms. Scroll zooms.',
      );
    });
    power.addEventListener('input', () => renderer?.lightStrength(Number(power.value)));
    const toolbar = document.createElement('div');
    toolbar.className = 'model-preview-toolbar';
    toolbar.append(controls, lighting);
    header.replaceChildren(title, toolbar, close);
    const controllerHint = document.createElement('p');
    controllerHint.className = 'model-preview-controller-hint';
    const qualityMenu = document.createElement('div');
    qualityMenu.className = 'model-preview-controller-quality osf-card';
    qualityMenu.hidden = true;
    qualityMenu.setAttribute('role', 'status');
    qualityMenu.setAttribute('aria-label', 'Controller quality settings');
    dialog.append(header, status, controllerHint, qualityMenu, stage);
    document.body.append(dialog);
    close.dataset.controllerHint = 'B';
    mannequinButton.dataset.controllerHint = 'LB';
    sexButton.dataset.controllerHint = 'RB';
    qualityLabel.dataset.controllerHint = 'Y';
    textureButton.dataset.controllerHint = 'X';
    moveLight.dataset.controllerHint = 'R3';
    brightness.dataset.controllerHint = 'L3';
    let qualityIndex = qualitySelect.selectedIndex,
      controllerMode = 'object';
    const setControllerHint = () => {
      controllerHint.textContent = qualityMenu.hidden
        ? `LB mannequin · RB body · Y quality · D-pad ←/→ background · X textures · R3 light · L3 brightness · LS ${controllerMode === 'light' ? 'move light' : controllerMode === 'brightness' ? 'up/down brightness' : 'move object'} · RS rotate · L2/R2 zoom · B close`
        : 'Quality: D-pad or left stick to choose · A apply · B cancel';
    };
    const pad = createPreviewController({
      mannequin: () => {
        if (supportsMannequin) mannequinButton.click();
      },
      body: () => {
        if (supportsMannequin) sexButton.click();
      },
      textures: () => textureButton.click(),
      close: () => dialog.close(),
      background: (delta) => {
        backgroundSelect.selectedIndex =
          (backgroundSelect.selectedIndex + delta + backgroundSelect.options.length) % backgroundSelect.options.length;
        backgroundSelect.dispatchEvent(new Event('change'));
      },
      lightingAvailable: () => !lighting.hidden && Boolean(renderer),
      quality: (open, delta = 0, apply = false) => {
        if (open && qualityMenu.hidden) qualityIndex = qualitySelect.selectedIndex;
        qualityIndex = Math.max(0, Math.min(qualitySelect.options.length - 1, qualityIndex + delta));
        qualityMenu.hidden = !open;
        qualityMenu.replaceChildren(
          ...Array.from(qualitySelect.options, (option, index) => {
            const item = document.createElement('span');
            item.textContent = option.textContent;
            item.className = index === qualityIndex ? 'is-active' : '';
            return item;
          }),
        );
        if (apply && qualitySelect.selectedIndex !== qualityIndex) {
          qualitySelect.selectedIndex = qualityIndex;
          qualitySelect.dispatchEvent(new Event('change'));
        }
        setControllerHint();
      },
      mode: (mode) => {
        controllerMode = mode;
        lightMode = mode === 'light';
        moveLight.setAttribute('aria-pressed', String(lightMode));
        moveLight.classList.toggle('osf-btn--osf-accent', lightMode);
        updateLightMarker();
        setControllerHint();
      },
      pan: (x, y) => renderer?.pan(x, y),
      rotate: (x, y) => renderer?.move(x, y),
      zoom: (factor) => renderer?.move(0, 0, factor),
      light: (x, y) => {
        renderer?.moveLight(x, y);
        updateLightMarker();
      },
      brightness: (delta) => {
        const next = Math.max(0.1, Math.min(3, (renderer?.getView().lightPower ?? Number(power.value)) + delta));
        power.value = String(Math.round(next * 100) / 100);
        renderer?.lightStrength(next);
      },
    });
    const receiveGamepad = (event: Event) => {
      pad.handle((event as CustomEvent<PreviewGamepadEvent>).detail);
    };
    dialog.addEventListener('ccc-preview-gamepad', receiveGamepad);
    const resetPad = () => pad.reset();
    window.addEventListener('blur', resetPad);
    window.addEventListener('gamepaddisconnected', resetPad);
    document.addEventListener('visibilitychange', resetPad);
    dialog.addEventListener('pointerdown', resetPad);
    let triggerWatchStopped = false,
      triggerWatchPending = false;
    const watchTriggers = () => {
      if (triggerWatchStopped || triggerWatchPending || !dialog.open) return;
      triggerWatchPending = true;
      void request('console.command-center.previewTriggerWatch', { watch: true })
        .catch(() => {
          triggerWatchStopped = true;
        })
        .finally(() => {
          triggerWatchPending = false;
        });
    };
    const triggerWatchTimer = window.setInterval(watchTriggers, 750);
    const controllerVisibility = (event: Event) => {
      pad.reset();
      if ((event as CustomEvent<boolean>).detail) watchTriggers();
    };
    document.addEventListener('ccc-controller-visibility', controllerVisibility);
    dialog.addEventListener('close', () => {
      triggerWatchStopped = true;
      window.clearInterval(triggerWatchTimer);
      document.removeEventListener('ccc-controller-visibility', controllerVisibility);
      void request('console.command-center.previewTriggerWatch', { watch: false }).catch(() => {});
      if (!mannequin) window.dispatchEvent(new CustomEvent('ccc-preview-updated', { detail: id }));
    });
    let controllerFrame = 0,
      previousFrame = performance.now();
    const animateController = (time: number) => {
      if (!dialog.isConnected || !dialog.open) return;
      pad.step((time - previousFrame) / 1000);
      previousFrame = time;
      controllerFrame = requestAnimationFrame(animateController);
    };
    dialog.addEventListener('close', () => {
      cancelAnimationFrame(controllerFrame);
      pad.reset();
      window.removeEventListener('blur', resetPad);
      window.removeEventListener('gamepaddisconnected', resetPad);
      document.removeEventListener('visibilitychange', resetPad);
    });
    setControllerHint();
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      renderer?.dispose();
      dialog.remove();
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    });
    let dragButton: number | null = null,
      dragPointer: number | null = null,
      lastX = 0,
      lastY = 0;
    const stopDrag = () => {
      dragButton = dragPointer = null;
      canvas.style.cursor = '';
    };
    canvas.addEventListener('pointerdown', (e) => {
      if ((e.button !== 0 && e.button !== 1 && e.button !== 2) || dragPointer !== null) return;
      e.preventDefault();
      dragButton = e.button;
      dragPointer = e.pointerId;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      canvas.focus();
      canvas.style.cursor = 'grabbing';
      if (lightMode && e.button === 0) renderer?.placeLight(e.clientX, e.clientY, e.shiftKey);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== dragPointer) return;
      if (!(e.buttons & (dragButton === 1 ? 4 : dragButton === 2 ? 2 : 1))) {
        stopDrag();
        return;
      }
      const dx = e.clientX - lastX,
        dy = e.clientY - lastY;
      if (dragButton === 0) {
        if (lightMode) renderer?.placeLight(e.clientX, e.clientY, e.shiftKey);
        else renderer?.pan(dx, dy);
      } else if (dragButton === 1) renderer?.move(dx * 0.008, dy * 0.008);
      else renderer?.move(0, 0, Math.exp(-dy * 0.012));
      lastX = e.clientX;
      lastY = e.clientY;
      updateLightMarker();
    });
    canvas.addEventListener('pointerup', stopDrag);
    canvas.addEventListener('pointercancel', stopDrag);
    canvas.addEventListener('lostpointercapture', stopDrag);
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault();
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('auxclick', (e) => {
      if (e.button === 1) e.preventDefault();
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        renderer?.zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 1 / 1.12);
        updateLightMarker();
      },
      { passive: false },
    );
    canvas.addEventListener('dblclick', () => {
      renderer?.reset();
      updateLightMarker();
    });
    canvas.addEventListener('keydown', (e) => {
      const key = e.key;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '-', '0'].includes(key)) {
        e.preventDefault();
        e.stopPropagation();
        if (key === '0') renderer?.reset();
        else if (lightMode && key.startsWith('Arrow'))
          renderer?.moveLight(
            key === 'ArrowLeft' ? -12 : key === 'ArrowRight' ? 12 : 0,
            key === 'ArrowUp' ? -12 : key === 'ArrowDown' ? 12 : 0,
          );
        else if (e.shiftKey && key.startsWith('Arrow'))
          renderer?.pan(key === 'ArrowLeft' ? -20 : key === 'ArrowRight' ? 20 : 0, key === 'ArrowUp' ? -20 : key === 'ArrowDown' ? 20 : 0);
        else
          renderer?.move(
            key === 'ArrowLeft' ? -0.15 : key === 'ArrowRight' ? 0.15 : 0,
            key === 'ArrowUp' ? -0.12 : key === 'ArrowDown' ? 0.12 : 0,
            key === '+' ? 1.15 : key === '-' ? 1 / 1.15 : 1,
          );
        updateLightMarker();
      }
    });
    dialog.showModal();
    dialog.focus();
    watchTriggers();
    controllerFrame = requestAnimationFrame(animateController);
    let loadSequence = 0,
      renderedKey = '',
      geometryStage = false;
    const load = async () => {
      const sequence = ++loadSequence,
        current = () => dialog.isConnected && dialog.open && sequence === loadSequence;
      try {
        loading.hidden = false;
        stage.setAttribute('aria-busy', 'true');
        const previousView = renderer?.getView();
        status.textContent = renderer ? 'Updating preview quality…' : 'Loading the installed item model…';
        controls.querySelectorAll('button').forEach((button) => {
          button.disabled = !renderer;
        });
        lighting.querySelectorAll<HTMLInputElement | HTMLButtonElement>('button,input').forEach((control) => {
          control.disabled = !renderer;
        });
        mannequinButton.textContent = `Mannequin: ${mannequin ? 'On' : 'Off'}`;
        mannequinButton.setAttribute('aria-pressed', String(mannequin));
        sexButton.textContent = `Body: ${sex === 'male' ? 'Male' : 'Female'}`;
        const quality = qualitySelect.value as 'low' | 'medium' | 'high' | 'ultra';
        lighting.hidden = false;
        if (lighting.hidden) {
          lightMode = false;
          moveLight.setAttribute('aria-pressed', 'false');
          moveLight.classList.remove('osf-btn--osf-accent');
        }
        renderer?.setQuality(quality);
        updateLightMarker();
        setControllerHint();
        mannequinSexButton.textContent = 'Mannequin body: ' + mannequinSex[0].toUpperCase() + mannequinSex.slice(1);
        const mannequinFit = previewMannequinFit(trigger.dataset.previewLabel ?? '', trigger.dataset.previewCategory);
        const mannequinSuffix = mannequin ? ':' + mannequinSex + ':' + mannequinFit : '';
        const geometryKey = `${id}:${mannequin}:${sex}${mannequinSuffix}`,
          cacheKey = `${id}:${mannequin}:${quality}:${sex}${mannequinSuffix}`,
          lowKey = `${id}:${mannequin}:low:${sex}${mannequinSuffix}`,
          colorKey = `${id}:${mannequin}:color:${sex}${mannequinSuffix}`;
        const selectedMannequin = mannequin,
          selectedSex = sex,
          selectedMannequinSex = mannequinSex;
        const { decodePreview, createPreviewRenderer } = await import('./preview-renderer');
        if (!current()) return;
        const paint = (buffer: ArrayBuffer, packetQuality: typeof quality, geometryOnly = false) => {
          geometryStage = geometryOnly;
          const orientation = previewOrientation(
            trigger.dataset.previewType ?? '',
            trigger.dataset.previewCategory,
            trigger.dataset.previewLabel,
            trigger.dataset.previewEditorId,
            previewModelPaths.get(buffer),
          );
          const meshes = decodePreview(buffer, packetQuality);
          orientPreviewMeshes(meshes, orientation);
          canvas.hidden = false;
          if (!renderer || renderedKey !== geometryKey || !renderer.updateMaterials(meshes, geometryOnly ? 'low' : packetQuality)) {
            const view = renderer?.getView() ?? previousView;
            renderer?.dispose();
            renderer = track(
              createPreviewRenderer(
                canvas,
                meshes,
                geometryOnly ? 'low' : packetQuality,
                orientation.yawOffset,
                orientation.pitch,
                orientation.yaw,
              ),
            );
            if (view) renderer.restoreView(view);
          }
          renderedKey = geometryKey;
          renderer.showMissingTextures(!geometryOnly && isDevModeEnabled());
          renderer.setQuality(geometryOnly ? 'low' : packetQuality);
          renderer.showTextures(texturesEnabled);
          updateLightMarker();
          controls.querySelectorAll('button').forEach((button) => {
            button.disabled = false;
          });
          lighting.querySelectorAll<HTMLInputElement | HTMLButtonElement>('button,input').forEach((control) => {
            control.disabled = false;
          });
          return meshes;
        };
        let buffer = fullCache.get(cacheKey);
        const cachedColor =
          fullCache.get(lowKey) ?? fullCache.get(colorKey) ?? (!selectedMannequin ? inlineCache.get(id + ':' + selectedSex) : undefined);
        if (!buffer && cachedColor && (!renderer || renderedKey !== geometryKey)) {
          paint(cachedColor, 'low');
          status.textContent = 'Color preview ready • Loading sharper textures… You can move and zoom now.';
        }
        if (!buffer && (!renderer || renderedKey !== geometryKey)) {
          const geometryCacheKey = `${id}:${mannequin}:geometry:${sex}${mannequinSuffix}`;
          const geometry =
            fullCache.get(geometryCacheKey) ??
            (await queuedPreview(id, current, selectedMannequin, 'low', selectedSex, true, selectedMannequinSex, mannequinFit));
          if (!current()) return;
          paint(geometry, 'low', true);
          remember(geometryCacheKey, geometry);
          status.textContent = 'Model ready • Loading textures… You can move and zoom now.';
          await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          if (!current()) return;
        }
        if (!buffer && geometryStage) {
          const low =
            fullCache.get(colorKey) ??
            (!selectedMannequin ? inlineCache.get(id + ':' + selectedSex) : undefined) ??
            (await queuedPreview(id, current, selectedMannequin, 'low', selectedSex, 'color', selectedMannequinSex, mannequinFit));
          if (!current()) return;
          const lowMeshes = paint(low, 'low');
          remember(colorKey, low);
          if (low.byteLength <= 16 * 1024 * 1024) {
            while (inlineCache.size >= 2) inlineCache.delete(inlineCache.keys().next().value!);
            if (!selectedMannequin && selectedSex === 'male') inlineCache.set(`${id}:male`, low);
          }
          status.textContent =
            'Color preview ready • Loading sharper textures… You can move and zoom now.' +
            (lowMeshes.some((mesh) => mesh.incompleteMaterial) ? ' • Some material layers are unavailable.' : '');
        }
        buffer ??= await queuedPreview(id, current, selectedMannequin, quality, selectedSex, false, selectedMannequinSex, mannequinFit);
        if (!current()) return;
        remember(cacheKey, buffer);
        const meshes = paint(buffer, quality);
        lighting.querySelectorAll<HTMLInputElement | HTMLButtonElement>('button,input').forEach((control) => {
          control.disabled = false;
        });
        const textured = meshes.filter((mesh) => mesh.texture).length;
        const incomplete = meshes.filter((mesh) => mesh.incompleteMaterial && !mesh.mannequin).length;
        status.textContent = `Left: move • Hold wheel: orbit • Right up/down: zoom • Scroll: zoom • ${textured} textured ${textured === 1 ? 'piece' : 'pieces'}${incomplete ? ' • Some material layers are unavailable.' : ''}${mannequin && !meshes.some((mesh) => mesh.mannequin) ? ' • Mannequin unavailable' : ''}`;
        controls.querySelectorAll('button').forEach((button) => {
          button.disabled = false;
        });
      } catch (error) {
        if (current()) {
          canvas.hidden = !renderer;
          controls.querySelectorAll('button').forEach((button) => {
            button.disabled = false;
          });
          lighting.querySelectorAll<HTMLInputElement | HTMLButtonElement>('button,input').forEach((control) => {
            control.disabled = !renderer;
          });
          const message = error instanceof Error ? error.message : 'This item cannot be previewed yet.';
          status.textContent = errorReportGuidance(renderer ? 'Preview retained • Texture upgrade unavailable: ' + message : message);
        }
      } finally {
        if (current()) {
          loading.hidden = true;
          stage.setAttribute('aria-busy', 'false');
        }
      }
    };
    qualitySelect.addEventListener('change', () => {
      const quality = qualitySelect.value as 'low' | 'medium' | 'high' | 'ultra';
      options?.setQuality?.(quality);
      void load();
    });
    mannequinButton.addEventListener('click', () => {
      mannequin = !mannequin;
      rememberedMannequin = mannequin;
      void load();
    });
    mannequinSexButton.addEventListener('click', () => {
      mannequinSex = mannequinSex === 'auto' ? 'female' : mannequinSex === 'female' ? 'male' : 'auto';
      void load();
    });
    sexButton.addEventListener('click', () => {
      sex = sex === 'female' ? 'male' : 'female';
      void load();
    });
    await load();
  });
  const thumbnailImages = new Map<string, Blob>();
  const active = new Map<HTMLElement, () => void>();
  const mount = (host: HTMLElement) => {
    let disposed = false,
      objectUrl: string | undefined;
    const previewOnly = host.dataset.previewType?.toUpperCase() === 'BOOK';
    const current = () => !disposed && host.isConnected;
    const image = document.createElement('img');
    image.className = 'inline-model-image';
    image.hidden = true;
    image.draggable = false;
    image.alt = (host.dataset.previewLabel ?? 'Item') + ' preview';
    const status = document.createElement('p');
    status.className = 'inline-model-status';
    status.textContent = 'Loading preview…';
    status.setAttribute('role', 'status');
    const fullButton = document.createElement('button');
    fullButton.type = 'button';
    fullButton.className = 'osf-btn osf-btn--sm';
    fullButton.textContent = 'Model Viewer';
    fullButton.dataset.controllerHint = 'Y';
    fullButton.dataset.previewModel = host.dataset.inlinePreview;
    fullButton.dataset.previewLabel = host.dataset.previewLabel ?? 'Item model';
    fullButton.dataset.previewType = host.dataset.previewType;
    fullButton.dataset.previewSex = 'male';
    fullButton.dataset.previewCategory = host.dataset.previewCategory;
    fullButton.dataset.previewEditorId = host.dataset.previewEditorId;
    const loading = createLoadingRing('small');
    host.prepend(image, loading, status);
    if (!previewOnly) host.append(fullButton);
    const url = thumbnailUrl(
      host.dataset.previewPlugin ?? 'Starfield.esm',
      host.dataset.previewLocalId ?? host.dataset.inlinePreview ?? '',
    );
    const dynamic = host.dataset.previewSource === 'mod' || host.dataset.previewType === 'BOOK' || Boolean(options?.livePreviews?.());
    const snapshotOrientation = previewOrientation(
      host.dataset.previewType ?? '',
      host.dataset.previewCategory,
      host.dataset.previewLabel,
      host.dataset.previewEditorId,
    );
    const snapshotKey =
      host.dataset.inlinePreview +
      ':' +
      host.dataset.previewPlugin +
      ':' +
      snapshotOrientation.yawOffset +
      ':' +
      snapshotOrientation.pitch +
      ':' +
      (snapshotOrientation.roll ?? 0) +
      ':' +
      (snapshotOrientation.yaw ?? '') +
      ':' +
      (snapshotOrientation.modelPitch ?? 0);
    image.addEventListener('load', () => {
      if (!current()) return;
      image.hidden = false;
      loading.hidden = true;
      status.textContent = previewOnly ? 'Item preview' : 'Open Model Viewer to rotate and zoom';
    });
    let snapshotLoading = false;
    const loadDynamic = async (force = false) => {
      if (snapshotLoading || !current()) return;
      snapshotLoading = true;
      let renderer: ReturnType<(typeof import('./preview-renderer'))['createPreviewRenderer']> | undefined;
      let canvas: HTMLCanvasElement | undefined;
      try {
        const id = host.dataset.inlinePreview!,
          orientation = previewOrientation(
            host.dataset.previewType ?? '',
            host.dataset.previewCategory,
            host.dataset.previewLabel,
            host.dataset.previewEditorId,
          ),
          yaw = orientation.yawOffset,
          key =
            id +
            ':' +
            host.dataset.previewPlugin +
            ':' +
            yaw +
            ':' +
            orientation.pitch +
            ':' +
            (orientation.roll ?? 0) +
            ':' +
            (orientation.yaw ?? '') +
            ':' +
            (orientation.modelPitch ?? 0);
        let blob = force ? undefined : thumbnailImages.get(key);
        if (!blob) {
          status.textContent = image.naturalWidth ? 'Updating preview to match the installed game…' : 'Loading preview…';
          loading.hidden = Boolean(image.naturalWidth);
          const previewKey = `${id}:false:low:male`;
          const liveBuffer = ['ultra', 'high', 'medium', 'low']
            .map((level) => fullCache.get(`${id}:false:${level}:male`))
            .find((buffer) => buffer && buffer.byteLength <= 64 * 1024 * 1024);
          const buffer = liveBuffer ?? (await queuedPreview(id, current, false, 'low', 'male', false));
          if (!current()) return;
          if (!liveBuffer) remember(previewKey, buffer);
          const { decodePreview, createPreviewRenderer } = await import('./preview-renderer');
          if (!current()) return;
          const drawOrientation = previewOrientation(
            host.dataset.previewType ?? '',
            host.dataset.previewCategory,
            host.dataset.previewLabel,
            host.dataset.previewEditorId,
            previewModelPaths.get(buffer),
          );
          canvas = document.createElement('canvas');
          canvas.className = 'inline-model-capture';
          canvas.setAttribute('aria-hidden', 'true');
          host.append(canvas);
          const meshes = decodePreview(buffer, 'low');
          if (previewOnly) orientReadingPreview(meshes);
          orientPreviewMeshes(meshes, drawOrientation);
          renderer = createPreviewRenderer(canvas, meshes, 'low', drawOrientation.yawOffset, drawOrientation.pitch, drawOrientation.yaw);
          const captured = new Promise<Blob>((resolve, reject) =>
            canvas!.toBlob((value) => (value ? resolve(value) : reject(new Error('Preview unavailable.'))), 'image/png'),
          );
          renderer.dispose();
          renderer = undefined;
          canvas.remove();
          canvas = undefined;
          blob = await captured;
          if (!current()) return;
          if (blob.size <= 2 * 1024 * 1024) {
            let bytes = blob.size;
            for (const image of thumbnailImages.values()) bytes += image.size;
            while (thumbnailImages.size && (thumbnailImages.size >= 12 || bytes > 2 * 1024 * 1024)) {
              const first = thumbnailImages.keys().next().value!;
              bytes -= thumbnailImages.get(first)!.size;
              thumbnailImages.delete(first);
            }
            thumbnailImages.set(key, blob);
          }
        }
        if (!current()) return;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = URL.createObjectURL(blob);
        image.src = objectUrl;
      } catch {
        if (current()) {
          loading.hidden = true;
          status.textContent = image.naturalWidth
            ? 'Preview retained. Open Model Viewer for live details.'
            : previewOnly
              ? 'Preview unavailable.'
              : 'Preview unavailable. Open Model Viewer for details.';
        }
      } finally {
        snapshotLoading = false;
        renderer?.dispose();
        canvas?.remove();
      }
    };
    let observer: IntersectionObserver | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const startDynamic = () => {
      if (observer) return;
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer!.disconnect();
          refreshTimer = setTimeout(
            () => {
              if (current() && !document.querySelector('dialog.model-preview-dialog[open]')) void loadDynamic();
            },
            url ? 1000 : 0,
          );
        }
      });
      observer.observe(host);
    };
    const refreshFromViewer = (event: Event) => {
      if ((event as CustomEvent<string>).detail === host.dataset.inlinePreview && current()) void loadDynamic(true);
    };
    window.addEventListener('ccc-preview-updated', refreshFromViewer);
    image.addEventListener(
      'error',
      () => {
        if (!current()) return;
        if (dynamic && !objectUrl) startDynamic();
        else {
          image.hidden = true;
          loading.hidden = true;
          status.textContent = previewOnly ? 'Preview unavailable.' : 'Open Model Viewer for a 3D preview';
        }
      },
      { once: true },
    );
    const savedSnapshot = thumbnailImages.get(snapshotKey);
    if (savedSnapshot) {
      objectUrl = URL.createObjectURL(savedSnapshot);
      image.src = objectUrl;
    } else if (url) {
      image.src = url;
      if (dynamic) startDynamic();
    } else if (dynamic) startDynamic();
    else {
      loading.hidden = true;
      status.textContent = previewOnly ? 'Preview unavailable.' : 'Open Model Viewer for a 3D preview';
    }
    active.set(host, () => {
      disposed = true;
      observer?.disconnect();
      clearTimeout(refreshTimer);
      window.removeEventListener('ccc-preview-updated', refreshFromViewer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      image.removeAttribute('src');
    });
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const sync = () => {
    for (const [host, cleanup] of active)
      if (!host.isConnected) {
        cleanup();
        active.delete(host);
      }
    const hosts = [...document.querySelectorAll<HTMLElement>('[data-inline-preview]')].filter((host) => !active.has(host));
    if (!hosts.length) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const host of hosts) if (host.isConnected && !active.has(host)) mount(host);
    }, 250);
  };
  new MutationObserver(sync).observe(document.body, { childList: true, subtree: true });
  sync();
}
