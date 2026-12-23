import { detectContentType, xrayObjectKey } from './xray-file';

describe('detectContentType', () => {
  it.each([
    ['image/jpeg', [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]],
    ['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]],
    [
      'image/webp',
      [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50],
    ],
    ['application/pdf', [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]],
  ])('reconoce %s por sus primeros bytes', (type, bytes) => {
    expect(detectContentType(new Uint8Array(bytes))).toBe(type);
  });

  it.each([
    ['un HTML', Buffer.from('<html><body>')],
    ['un RIFF que no es WebP', Buffer.from('RIFF1234WAVE')],
    ['un archivo vacío', new Uint8Array()],
  ])('rechaza %s', (_name, bytes) => {
    expect(detectContentType(bytes)).toBeNull();
  });
});

describe('xrayObjectKey', () => {
  it('arma la clave solo con ids', () => {
    expect(xrayObjectKey('p1', 'x1', 'thumbnail')).toBe(
      'patients/p1/xrays/x1/thumbnail',
    );
  });
});
