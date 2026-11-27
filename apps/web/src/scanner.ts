import { canonicalBarcode } from '@food-expiry/core';

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
}

interface BarcodeDetectorConstructor {
  new (options: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

export interface BarcodeScannerOptions {
  batch?: boolean;
  onBarcode: (barcode: string) => void | Promise<void>;
  onClose?: () => void;
}

export async function openBarcodeScanner(options: BarcodeScannerOptions): Promise<void> {
  let dialog = document.querySelector<HTMLDialogElement>('#barcode-scanner-dialog');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'barcode-scanner-dialog';
    document.body.append(dialog);
  }
  dialog.innerHTML = `
    <section class="scanner-panel">
      <div class="dialog-heading">
        <div><p class="eyebrow">BARCODE SCANNER</p><h2>${options.batch ? 'Keep scanning' : 'Scan a barcode'}</h2></div>
        <button type="button" class="close-button" data-action="close-scanner" aria-label="Close">×</button>
      </div>
      <label class="scanner-batch"><input id="scanner-batch-toggle" type="checkbox" ${options.batch ? 'checked' : ''} /> Keep scanning after save</label>
      <video id="barcode-video" autoplay muted playsinline></video>
      <p id="scanner-status" class="scanner-status" role="status" hidden></p>
      <div class="scanner-actions">
        <button type="button" class="button secondary" id="scanner-torch" hidden>Torch</button>
      </div>
      <details class="scanner-fallback" open>
        <summary>Enter barcode or choose a photo</summary>
        <label class="field-label" for="barcode-manual">Barcode digits</label>
        <div class="inline-field">
          <input id="barcode-manual" class="text-field" inputmode="numeric" maxlength="14" />
          <button type="button" class="button secondary" id="barcode-manual-submit">Use</button>
        </div>
        <label class="field-label" for="barcode-photo">Scan from photo</label>
        <input id="barcode-photo" class="text-field" type="file" accept="image/*" capture="environment" />
      </details>
    </section>`;
  dialog.showModal();

  const video = dialog.querySelector<HTMLVideoElement>('#barcode-video')!;
  const status = dialog.querySelector<HTMLElement>('#scanner-status')!;
  const closeButton = dialog.querySelector<HTMLElement>('[data-action="close-scanner"]')!;
  const manualInput = dialog.querySelector<HTMLInputElement>('#barcode-manual')!;
  const manualSubmit = dialog.querySelector<HTMLButtonElement>('#barcode-manual-submit')!;
  const photoInput = dialog.querySelector<HTMLInputElement>('#barcode-photo')!;
  const torchButton = dialog.querySelector<HTMLButtonElement>('#scanner-torch')!;
  const setStatus = (message: string) => {
    status.textContent = message;
    status.hidden = false;
  };
  const orientation = screen.orientation as ScreenOrientation & {
    lock?: (orientation: 'portrait') => Promise<void>;
  };
  let orientationLocked = false;
  const releaseOrientationLock = () => {
    if (!orientationLocked) return;
    orientation.unlock();
    orientationLocked = false;
  };
  if (orientation.lock) {
    void orientation.lock('portrait').then(() => {
      if (dialog?.open) orientationLocked = true;
      else orientation.unlock();
    }).catch(() => {
      setStatus('Orientation lock is unavailable here. You can still scan normally.');
    });
  } else {
    setStatus('Orientation lock is unavailable here. You can still scan normally.');
  }

  let stream: MediaStream | undefined;
  let stopped = false;
  let zxingControls: { stop: () => void } | undefined;
  let lastRead: { barcode: string; time: number } | undefined;
  let nativeFrame: number | undefined;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (nativeFrame !== undefined) cancelAnimationFrame(nativeFrame);
    zxingControls?.stop();
    stream?.getTracks().forEach((track) => track.stop());
  };
  const close = () => {
    stop();
    if (dialog?.open) dialog.close();
    options.onClose?.();
  };
  closeButton.addEventListener('click', close);

  const acceptBarcode = async (raw: string) => {
    const barcode = canonicalBarcode(raw);
    if (!barcode) return;
    const now = Date.now();
    if (lastRead?.barcode === barcode && now - lastRead.time < 1000) {
      stop();
      if (dialog?.open) dialog.close();
      await options.onBarcode(barcode);
    } else {
      lastRead = { barcode, time: now };
    }
  };

  const rejectInvalid = () => {
    setStatus('That barcode is invalid. Check the digits and try again.');
  };

  manualSubmit.addEventListener('click', async () => {
    const barcode = canonicalBarcode(manualInput.value.trim());
    if (!barcode) {
      rejectInvalid();
      return;
    }
    stop();
    if (dialog.open) dialog.close();
    await options.onBarcode(barcode);
  });
  manualInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      manualSubmit.click();
    }
  });

  photoInput.addEventListener('change', async () => {
    const file = photoInput.files?.[0];
    if (!file) return;
    setStatus('Decoding photo…');
    const url = URL.createObjectURL(file);
    try {
      const { BrowserMultiFormatReader } = await import('@zxing/browser');
      const { BarcodeFormat } = await import('@zxing/library');
      const reader = new BrowserMultiFormatReader();
      reader.possibleFormats = [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E
      ];
      const result = await reader.decodeFromImageUrl(url);
      const barcode = canonicalBarcode(result.getText());
      if (!barcode) rejectInvalid();
      else await acceptBarcode(barcode);
    } catch {
      setStatus('Could not read a barcode from that photo.');
    } finally {
      URL.revokeObjectURL(url);
    }
  });

  try {
    stream = await navigator.mediaDevices?.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    });
    if (!stream) throw new Error('Camera unavailable');
    if (stopped) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    video.srcObject = stream;
    await video.play();
  } catch {
    setStatus('Camera permission was denied or no camera is available. Use the manual or photo fallback.');
    stream?.getTracks().forEach((track) => track.stop());
    return;
  }

  const track = stream.getVideoTracks()[0];
  const capabilities = track?.getCapabilities?.() as MediaTrackCapabilities & { torch?: boolean } | undefined;
  if (capabilities?.torch) {
    torchButton.hidden = false;
    let torchEnabled = false;
    torchButton.addEventListener('click', async () => {
      torchEnabled = !torchEnabled;
      await track.applyConstraints({ advanced: [{ torch: torchEnabled } as MediaTrackConstraintSet] });
      torchButton.textContent = torchEnabled ? 'Torch on' : 'Torch';
    });
  }

  const detectorConstructor = (globalThis as unknown as {
    BarcodeDetector?: BarcodeDetectorConstructor;
  }).BarcodeDetector;

  if (detectorConstructor) {
    const detector = new detectorConstructor({
      formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e']
    });
    let lastDetection = 0;
    const detectFrame = async () => {
      if (stopped) return;
      const now = performance.now();
      if (now - lastDetection >= 100) {
        lastDetection = now;
        try {
          const detections = await detector.detect(video);
          if (detections[0]?.rawValue) await acceptBarcode(detections[0].rawValue);
        } catch {
          // A single frame may not contain a readable barcode.
        }
      }
      nativeFrame = requestAnimationFrame(detectFrame);
    };
    nativeFrame = requestAnimationFrame(detectFrame);
  } else {
    try {
      const { BrowserMultiFormatReader } = await import('@zxing/browser');
      const { BarcodeFormat } = await import('@zxing/library');
      const reader = new BrowserMultiFormatReader();
      reader.possibleFormats = [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E
      ];
      zxingControls = await reader.decodeFromVideoElement(video, async (result, error) => {
        if (stopped) return;
        if (result) await acceptBarcode(result.getText());
      });
    } catch {
      setStatus('Fallback scanner is unavailable. Use the manual or photo option.');
    }
  }

  document.addEventListener('visibilitychange', closeWhenHidden);
  function closeWhenHidden() {
    if (document.visibilityState === 'hidden') close();
  }
  dialog.addEventListener('close', () => {
    document.removeEventListener('visibilitychange', closeWhenHidden);
    releaseOrientationLock();
  }, { once: true });
}
