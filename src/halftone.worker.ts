// Worker que dibuja los retratos en halftone fuera del hilo principal y devuelve un ImageBitmap.

import { paintPortrait, type PortraitRequest } from './portrait.ts';

type Job = { id: number; W: number; H: number; req: PortraitRequest };

self.onmessage = async (e: MessageEvent<Job>) => {
  const { id, W, H, req } = e.data;
  try {
    const surface = (await paintPortrait(W, H, req)) as OffscreenCanvas;
    const bmp = surface.transferToImageBitmap();
    self.postMessage({ id, bmp }, { transfer: [bmp] });
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
