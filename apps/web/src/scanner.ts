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
  onError?: (error: unknown) => void;
}

function pageIsHidden(): boolean {
  return document.visibilityState === 'hidden';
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

  let stream: MediaStream | undefined;
  let stopped = false;
  let cameraStarting = false;
  let restartAfterStartup = false;
  let cameraSession = 0;
  let zxingControls: { stop: () => void } | undefined;
  let lastRead: { barcode: string; time: number } | undefined;
  let nativeFrame: number | undefined;
  let barcodeAccepted = false;

  const stopCamera = () => {
    cameraSession += 1;
    if (nativeFrame !== undefined) cancelAnimationFrame(nativeFrame);
    nativeFrame = undefined;
    zxingControls?.stop();
    zxingControls = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    video.pause();
    video.srcObject = null;
    torchButton.hidden = true;
    torchButton.textContent = 'Torch';
    torchButton.onclick = null;
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    stopCamera();
  };
  const close = () => {
    stop();
    if (dialog?.open) dialog.close();
  };
  closeButton.addEventListener('click', close);

  const handleBarcode = async (raw: string) => {
    const barcode = canonicalBarcode(raw);
    if (!barcode) {
      setStatus('That barcode is invalid. Check the digits and try again.');
      return;
    }
    if (barcodeAccepted || stopped) return;
    barcodeAccepted = true;
    stop();
    if (dialog?.open) dialog.close();
    try {
      await options.onBarcode(barcode);
    } catch (error) {
      console.error('Barcode lookup or processing failed', { barcode, error });
      options.onError?.(error);
    }
  };

  const acceptCameraBarcode = async (raw: string) => {
    const barcode = canonicalBarcode(raw);
    if (!barcode || stopped || pageIsHidden()) return;
    const now = Date.now();
    if (lastRead?.barcode === barcode && now - lastRead.time < 1000) {
      await handleBarcode(barcode);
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
    await handleBarcode(barcode);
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
      await handleBarcode(result.getText());
    } catch (error) {
      console.warn('Could not decode barcode from selected photo', error);
      setStatus('Could not read a barcode from that photo.');
    } finally {
      URL.revokeObjectURL(url);
    }
  });

  const startCamera = async () => {
    if (stopped || cameraStarting || stream || pageIsHidden()) return;
    cameraStarting = true;
    const session = ++cameraSession;
    try {
      const cameraStream = await navigator.mediaDevices?.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
      });
      if (!cameraStream) throw new Error('Camera unavailable');
      if (stopped || session !== cameraSession || pageIsHidden()) {
        cameraStream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = cameraStream;
      video.srcObject = cameraStream;
      await video.play();
      if (stopped || session !== cameraSession) return;

      const track = cameraStream.getVideoTracks()[0];
      const capabilities = track?.getCapabilities?.() as MediaTrackCapabilities & { torch?: boolean } | undefined;
      if (capabilities?.torch) {
        torchButton.hidden = false;
        let torchEnabled = false;
        torchButton.onclick = async () => {
          torchEnabled = !torchEnabled;
          try {
            await track.applyConstraints({ advanced: [{ torch: torchEnabled } as MediaTrackConstraintSet] });
            torchButton.textContent = torchEnabled ? 'Torch on' : 'Torch';
          } catch (error) {
            console.warn('Could not change scanner torch state', error);
            setStatus('The camera torch could not be changed.');
          }
        };
      }

      const detectorConstructor = (globalThis as unknown as {
        BarcodeDetector?: BarcodeDetectorConstructor;
      }).BarcodeDetector;
      const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (detectorConstructor && !isIOS) {
        const detector = new detectorConstructor({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e']
        });
        let lastDetection = 0;
        let detectionWarningLogged = false;
        const detectFrame = async () => {
          if (stopped || session !== cameraSession) return;
          const now = performance.now();
          if (now - lastDetection >= 100) {
            lastDetection = now;
            try {
              const detections = await detector.detect(video);
              if (!stopped && session === cameraSession && detections[0]?.rawValue) {
                await acceptCameraBarcode(detections[0].rawValue);
              }
            } catch (error) {
              if (!detectionWarningLogged && !stopped && session === cameraSession) {
                detectionWarningLogged = true;
                console.warn('Native barcode detection failed', error);
              }
            }
          }
          if (!stopped && session === cameraSession) nativeFrame = requestAnimationFrame(detectFrame);
        };
        nativeFrame = requestAnimationFrame(detectFrame);
      } else {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        const { BarcodeFormat } = await import('@zxing/library');
        const reader = new BrowserMultiFormatReader();
        reader.possibleFormats = [
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.UPC_E
        ];
        if (stopped || session !== cameraSession) return;
        zxingControls = await reader.decodeFromVideoElement(video, async (result) => {
          if (stopped || session !== cameraSession) return;
          if (result) await acceptCameraBarcode(result.getText());
        });
      }
      status.hidden = true;
    } catch (error) {
      if (stopped || session !== cameraSession) return;
      console.warn('Barcode scanner camera could not start', error);
      setStatus('Camera permission was denied or no camera is available. Use the manual or photo fallback.');
      stream?.getTracks().forEach((track) => track.stop());
      stream = undefined;
      video.pause();
      video.srcObject = null;
    } finally {
      cameraStarting = false;
      if (restartAfterStartup) {
        restartAfterStartup = false;
        if (!stopped && dialog?.open && !stream && !pageIsHidden()) void startCamera();
      }
    }
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      lastRead = undefined;
      stopCamera();
      setStatus('Camera paused while Pantry is in the background. Reconnecting when you return…');
    } else if (dialog?.open) {
      setStatus('Reconnecting to the camera…');
      if (cameraStarting) restartAfterStartup = true;
      else void startCamera();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  dialog.addEventListener('close', () => {
    stop();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    options.onClose?.();
  }, { once: true });

  await startCamera();
}
