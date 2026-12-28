import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { fakeReceipt } from '../testing/receipt.fixture';
import type { Receipt } from '../models/receipt.model';
import { RECEIPT_LOGO_URL } from '../utils/receipt-layout';
import { ReceiptPdfService, toPdfText } from './receipt-pdf.service';

const MM_PER_PT = 25.4 / 72;
/** Un PNG de 1 × 1. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';

/** Ancho y alto de cada hoja, en mm. */
async function pages(file: File): Promise<{ width: number; height: number }[]> {
  const content = new TextDecoder('latin1').decode(await file.arrayBuffer());
  return [...content.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => ({
    width: Math.round(Number(m[1]) * MM_PER_PT),
    height: Math.round(Number(m[2]) * MM_PER_PT),
  }));
}

describe('ReceiptPdfService', () => {
  let service: ReceiptPdfService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ReceiptPdfService);
    http = TestBed.inject(HttpTestingController);
  });

  /** Sin logo: el recibo tiene que salir igual. */
  function create(receipt: Receipt): Promise<File> {
    const file = service.create(receipt);
    http.expectOne(RECEIPT_LOGO_URL).error(new ProgressEvent('error'));
    return file;
  }

  it('es un PDF de una hoja de 80 mm, con el número de recibo en el nombre', async () => {
    const file = await create(fakeReceipt());

    expect(file.name).toBe('recibo-REC-001234.pdf');
    expect(file.type).toBe('application/pdf');
    const [page, ...others] = await pages(file);
    expect(page.width).toBe(80);
    expect(page.height).toBeGreaterThanOrEqual(100);
    expect(others).toEqual([]);
  });

  it('lleva el logo de la clínica', async () => {
    const creating = service.create(fakeReceipt());
    const png = Uint8Array.from(atob(PNG), (c) => c.codePointAt(0) ?? 0);
    http.expectOne(RECEIPT_LOGO_URL).flush(png.buffer);

    const content = new TextDecoder('latin1').decode(await (await creating).arrayBuffer());

    expect(content).toContain('/Subtype /Image');
  });

  it('con muchos tratamientos la hoja se alarga, sigue siendo una', async () => {
    const short = await pages(await create(fakeReceipt()));
    const long = await pages(
      await create(
        fakeReceipt({
          collectedByName: 'Dra. Un Nombre Tan Largo Que No Entra Nunca En Un Solo Renglón',
          notes: 'Pagó su hermana',
          lines: Array.from({ length: 15 }, (_, i) => ({
            treatmentName: `Tratamiento con un nombre largo número ${i + 1}`,
            toothNumbers: [11, 12, 13],
            amount: 1250.5,
            pendingAfter: 0,
          })),
        }),
      ),
    );

    expect(long).toHaveLength(1);
    expect(long[0].height).toBeGreaterThan(short[0].height + 100);
  });

  it('conserva las tildes y la ñ, y reemplaza lo que la letra del PDF no tiene', () => {
    expect(toPdfText('Íñigo Peña – «Ortodoncia»')).toBe('Íñigo Peña - «Ortodoncia»');
    expect(toPdfText('Dušan Ś.')).toBe('Dusan S.');
    expect(toPdfText('Ana 🦷')).toBe('Ana ?');
  });
});
