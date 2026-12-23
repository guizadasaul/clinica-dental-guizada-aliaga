import { xrayFileProblem } from './xray-file.util';

function file(type: string, size: number): File {
  const f = new File(['x'], 'molar', { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
}

describe('xrayFileProblem', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])(
    'acepta %s hasta 25 MB',
    (type) => {
      expect(xrayFileProblem(file(type, 25 * 1024 * 1024))).toBeNull();
    },
  );

  it('explica por qué no se puede subir', () => {
    expect(xrayFileProblem(file('video/mp4', 10))).toContain('Usa JPG, PNG, WebP o PDF');
    expect(xrayFileProblem(file('image/png', 0))).toBe('El archivo está vacío.');
    expect(xrayFileProblem(file('image/png', 40 * 1024 * 1024))).toBe(
      'Pesa 40 MB; el máximo es 25 MB.',
    );
    expect(xrayFileProblem(file('image/png', 25 * 1024 * 1024 + 1))).toBe(
      'Pesa 26 MB; el máximo es 25 MB.',
    );
  });
});
