import { createThumbnail } from './thumbnail.util';

describe('createThumbnail', () => {
  const close = vi.fn();
  let canvas: HTMLCanvasElement;

  beforeEach(() => {
    close.mockClear();
    canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never);
    vi.spyOn(canvas, 'toBlob').mockImplementation((done, type) =>
      done(new Blob(['mini'], { type })),
    );
    vi.spyOn(document, 'createElement').mockReturnValue(canvas);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('achica el lado mayor a 480 px, en JPEG, y suelta la foto original', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 4000, height: 3000, close }),
    );

    const blob = await createThumbnail(new Blob(['foto']));

    expect([canvas.width, canvas.height]).toEqual([480, 360]);
    expect(blob?.type).toBe('image/jpeg');
    expect(close).toHaveBeenCalled();
  });

  it('una imagen chica no se agranda', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 200, height: 100, close }),
    );

    await createThumbnail(new Blob(['foto']));

    expect([canvas.width, canvas.height]).toEqual([200, 100]);
  });

  it('si el navegador no puede leerla, null', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('no es una imagen')));

    await expect(createThumbnail(new Blob(['x']))).resolves.toBeNull();
  });
});
