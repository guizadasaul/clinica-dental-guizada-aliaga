import { TestBed } from '@angular/core/testing';
import { ReceiptPrintService } from './receipt-print.service';

const PX_PER_MM = 96 / 25.4;

function paperOf(heightMm: number): HTMLElement {
  const paper = document.createElement('div');
  paper.textContent = 'Recibo REC-001234';
  Object.defineProperty(paper, 'offsetHeight', { value: heightMm * PX_PER_MM });
  return paper;
}

const pageRule = () =>
  [...document.head.querySelectorAll('style')]
    .map((s) => /@page \{[^}]+\}/.exec(s.textContent ?? '')?.[0])
    .find(Boolean);

describe('ReceiptPrintService', () => {
  let service: ReceiptPrintService;

  beforeEach(() => {
    service = TestBed.inject(ReceiptPrintService);
  });

  afterEach(() => service.clear());

  it('arma una hoja de 80 mm con el alto del recibo, y al cerrar no deja nada', async () => {
    await expect(service.prepare(paperOf(150))).resolves.toBe(true);

    expect(pageRule()).toBe('@page { size: 80mm 152mm; margin: 0; }');
    expect(document.querySelector('.receipt-print')?.textContent).toBe('Recibo REC-001234');

    service.clear();
    expect(pageRule()).toBeUndefined();
    expect(document.querySelector('.receipt-print')).toBeNull();
  });

  it('uno corto sigue siendo más alto que ancho: si no, saldría girado', async () => {
    await service.prepare(paperOf(60));

    expect(pageRule()).toContain('80mm 100mm');
  });

  it('abrir otro reemplaza al anterior', async () => {
    await service.prepare(paperOf(150));
    await service.prepare(paperOf(200));

    expect(document.querySelectorAll('.receipt-print')).toHaveLength(1);
    expect(pageRule()).toContain('80mm 202mm');
  });

  it('si se cerró antes de que cargue el logo, no queda preparado', async () => {
    const paper = paperOf(150);
    const image = document.createElement('img');
    let loaded = () => {};
    image.decode = () => new Promise<void>((resolve) => (loaded = resolve));
    paper.append(image);

    const preparing = service.prepare(paper);
    service.clear();
    loaded();

    await expect(preparing).resolves.toBe(false);
    expect(document.querySelector('.receipt-print')).toBeNull();
  });

  it('sin el logo se imprime igual', async () => {
    const paper = paperOf(150);
    const image = document.createElement('img');
    image.decode = () => Promise.reject(new Error('sin conexión'));
    paper.append(image);

    await expect(service.prepare(paper)).resolves.toBe(true);
  });

  it('print abre la impresión del navegador', () => {
    const print = vi.spyOn(globalThis, 'print').mockImplementation(() => {});

    service.print();

    expect(print).toHaveBeenCalledOnce();
    print.mockRestore();
  });
});
