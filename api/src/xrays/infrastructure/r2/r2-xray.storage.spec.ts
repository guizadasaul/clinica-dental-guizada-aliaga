import { R2XrayStorage } from './r2-xray.storage';

const KEY = 'patients/p1/xrays/x1/original';
const VARIABLES = {
  R2_ENDPOINT: 'https://cuenta.r2.cloudflarestorage.com',
  R2_XRAYS_BUCKET: 'radiografias',
  R2_ACCESS_KEY_ID: 'AKID',
  R2_SECRET_ACCESS_KEY: 'secreto',
};

describe('R2XrayStorage', () => {
  const savedEnv = process.env;
  const storage = new R2XrayStorage();
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    process.env = { ...savedEnv, ...VARIABLES };
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    process.env = savedEnv;
    fetchMock.mockRestore();
  });

  function sentRequest(): Request {
    return fetchMock.mock.calls[0][0] as Request;
  }

  it.each(Object.keys(VARIABLES))('sin %s queda apagado', (name) => {
    delete process.env[name];

    expect(storage.isEnabled()).toBe(false);
  });

  it('con un endpoint que no es una URL queda apagado', () => {
    process.env['R2_ENDPOINT'] = 'cuenta.r2.cloudflarestorage.com';

    expect(storage.isEnabled()).toBe(false);
  });

  it('firmar sin configurar es un error, no una URL rota', async () => {
    delete process.env['R2_ENDPOINT'];

    await expect(storage.signDownload(KEY, 60)).rejects.toThrow('R2');
  });

  it('la URL de subida lleva firmados el tipo y ngsw-bypass', async () => {
    const url = new URL(await storage.signUpload(KEY, 'image/png', 900));

    expect(url.origin + url.pathname).toBe(
      `https://cuenta.r2.cloudflarestorage.com/radiografias/${KEY}`,
    );
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe(
      'content-type;host',
    );
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(url.searchParams.has('ngsw-bypass')).toBe(true);
    expect(url.searchParams.get('X-Amz-Credential')).toContain('/auto/s3/');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(url.href).not.toContain('secreto');
  });

  it('acepta el endpoint copiado del panel, con el bucket al final', async () => {
    process.env['R2_ENDPOINT'] += '/radiografias';

    const url = new URL(await storage.signDownload(KEY, 3600));

    expect(url.pathname).toBe(`/radiografias/${KEY}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');
  });

  it('inspect pide solo el inicio y saca el tamaño de Content-Range', async () => {
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
        status: 206,
        headers: { 'Content-Range': 'bytes 0-11/52311' },
      }),
    );

    await expect(storage.inspect(KEY)).resolves.toEqual({
      sizeBytes: 52311,
      head: new Uint8Array([0xff, 0xd8, 0xff]),
    });
    expect(sentRequest().headers.get('Range')).toBe('bytes=0-11');
    expect(sentRequest().headers.get('Authorization')).toContain(
      'AWS4-HMAC-SHA256',
    );
  });

  it('inspect sin Content-Range usa lo que llegó', async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array(20)));

    const stored = await storage.inspect(KEY);

    expect(stored?.sizeBytes).toBe(20);
    expect(stored?.head).toHaveLength(12);
  });

  it('inspect: null si no existe, 0 bytes si está vacío', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(storage.inspect(KEY)).resolves.toBeNull();

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 416 }));
    await expect(storage.inspect(KEY)).resolves.toMatchObject({ sizeBytes: 0 });
  });

  it('inspect lanza si R2 rechaza el pedido', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 403 }));

    await expect(storage.inspect(KEY)).rejects.toThrow('403');
  });

  it('borrar algo que ya no está no es un error; un 403 sí', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(storage.delete(KEY)).resolves.toBeUndefined();
    expect(sentRequest().method).toBe('DELETE');

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(storage.delete(KEY)).resolves.toBeUndefined();

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(storage.delete(KEY)).rejects.toThrow('403');
  });
});
