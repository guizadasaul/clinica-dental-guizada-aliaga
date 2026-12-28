import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { jsPDF } from 'jspdf';
import { catchError, firstValueFrom, map, of } from 'rxjs';
import type { Receipt } from '../models/receipt.model';
import { RECEIPT_LOGO_URL, receiptRows, type ReceiptRow } from '../utils/receipt-layout';

// Las mismas medidas que el recibo impreso (receipt-paper.scss), en mm.
const PAPER_WIDTH = 80;
const MARGIN = 4;
const CONTENT_WIDTH = PAPER_WIDTH - MARGIN * 2;
const RIGHT = PAPER_WIDTH - MARGIN;
const CENTER = PAPER_WIDTH / 2;
/** Más alto que ancho siempre: si no, el PDF sale apaisado. */
const MIN_HEIGHT = 100;
/** Para la primera pasada, que solo mide. */
const MEASURE_HEIGHT = 3000;
const LOGO_WIDTH = 48;
const LOGO_HEIGHT = (LOGO_WIDTH * 152) / 649;
const VALUE_GAP = 3;

const BODY_PT = 10;
const SMALL_PT = 9;
const HEADING_PT = 12;
const TOTAL_PT = 13;
const LINE_HEIGHT = 1.3;
const MM_PER_PT = 25.4 / 72;

const REPLACEMENTS: Record<string, string> = {
  '–': '-',
  '—': '-',
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
  '…': '...',
};

/**
 * Las letras propias del PDF llegan hasta Latin-1: alcanza para el español.
 * Lo demás pierde el adorno ("Š" → "S") o queda como "?".
 */
export function toPdfText(text: string): string {
  return Array.from(text.normalize('NFC'), (char) => {
    if ((char.codePointAt(0) ?? 0) <= 0xff) {
      return char;
    }
    const plain = REPLACEMENTS[char] ?? char.normalize('NFD').replaceAll(/[\u0300-\u036f]/g, '');
    return Array.from(plain).every((c) => (c.codePointAt(0) ?? 0) <= 0xff) ? plain : '?';
  }).join('');
}

/** Dibuja de arriba hacia abajo, llevando la cuenta del alto. */
class ReceiptPen {
  private y = MARGIN;

  constructor(private readonly doc: jsPDF) {}

  get height(): number {
    return this.y + MARGIN;
  }

  logo(image: Uint8Array): void {
    this.doc.addImage(image, 'PNG', CENTER - LOGO_WIDTH / 2, this.y, LOGO_WIDTH, LOGO_HEIGHT);
    this.y += LOGO_HEIGHT + 2;
  }

  row(row: ReceiptRow): void {
    switch (row.kind) {
      case 'rule':
        this.y += 2.5;
        this.doc.setLineWidth(0.35);
        this.doc.line(MARGIN, this.y, RIGHT, this.y);
        this.y += 2.5;
        break;
      case 'gap':
        this.y += 2;
        break;
      case 'center':
        this.y += this.text(row.text, SMALL_PT, { align: 'center' });
        break;
      case 'heading':
        this.y += this.text(row.text, HEADING_PT, { bold: true });
        break;
      case 'text':
        this.y += this.text(row.text, BODY_PT);
        break;
      case 'item':
        if (row.value === null) {
          this.y += this.text(row.label, BODY_PT);
        } else {
          this.pair(row.label, row.value, BODY_PT);
        }
        if (row.detail) {
          this.y += this.text(row.detail, SMALL_PT);
        }
        this.y += 1;
        break;
      case 'total':
        this.pair(row.label, row.value, TOTAL_PT, true);
        this.y += 1;
        break;
      case 'pair':
        this.pair(row.label, row.value, BODY_PT);
        this.y += 1;
        break;
    }
  }

  /** Etiqueta a la izquierda y valor a la derecha; el más largo de los dos baja de renglón. */
  private pair(label: string, value: string, size: number, bold = false): void {
    this.font(size, bold);
    const labelWidth = this.doc.getTextWidth(toPdfText(label));
    const valueWidth = this.doc.getTextWidth(toPdfText(value));
    const room = CONTENT_WIDTH - VALUE_GAP;
    // Un monto entra siempre entero: solo un nombre muy largo se parte.
    const valueSpace = Math.min(valueWidth, Math.max(room / 2, room - labelWidth));
    const labelHeight = this.text(label, size, { bold, width: room - valueSpace });
    const valueHeight = this.text(value, size, { bold, width: valueSpace, align: 'right' });
    this.y += Math.max(labelHeight, valueHeight);
  }

  /** Devuelve cuánto ocupó; no mueve `y`, así dos textos pueden ir en el mismo renglón. */
  private text(
    text: string,
    size: number,
    {
      bold = false,
      width = CONTENT_WIDTH,
      align = 'left',
    }: { bold?: boolean; width?: number; align?: 'left' | 'center' | 'right' } = {},
  ): number {
    this.font(size, bold);
    // Un pelo más de ancho: medir y cortar redondean distinto.
    const lines = this.doc.splitTextToSize(toPdfText(text), width + 0.1) as string[];
    const x = { left: MARGIN, center: CENTER, right: RIGHT }[align];
    this.doc.text(lines, x, this.y, { align, baseline: 'top', lineHeightFactor: LINE_HEIGHT });
    return lines.length * size * MM_PER_PT * LINE_HEIGHT;
  }

  private font(size: number, bold: boolean): void {
    this.doc.setFont('helvetica', bold ? 'bold' : 'normal');
    this.doc.setFontSize(size);
  }
}

/**
 * El recibo como PDF de una hoja del rollo de 80 mm, para compartirlo o
 * mandarlo a la app de la impresora desde el celular. jsPDF se baja recién
 * con el primer recibo que se abre.
 */
@Injectable({ providedIn: 'root' })
export class ReceiptPdfService {
  private readonly http = inject(HttpClient);

  async create(receipt: Receipt): Promise<File> {
    const [{ jsPDF }, logo] = await Promise.all([import('jspdf'), this.loadLogo()]);
    const rows = receiptRows(receipt);
    const draw = (height: number) => {
      const doc = new jsPDF({ unit: 'mm', format: [PAPER_WIDTH, height], compress: true });
      const pen = new ReceiptPen(doc);
      if (logo) {
        pen.logo(logo);
      }
      for (const row of rows) {
        pen.row(row);
      }
      return { doc, height: pen.height };
    };

    // Dos pasadas: la hoja se crea con su alto, y el alto se sabe al dibujar.
    const { height } = draw(MEASURE_HEIGHT);
    const { doc } = draw(Math.max(MIN_HEIGHT, Math.ceil(height)));
    doc.setProperties({ title: `Recibo ${receipt.number}` });
    return new File([doc.output('blob')], `recibo-${receipt.number}.pdf`, {
      type: 'application/pdf',
    });
  }

  /** Sin conexión al logo el recibo sale igual, sin él. */
  private loadLogo(): Promise<Uint8Array | null> {
    return firstValueFrom(
      this.http.get(RECEIPT_LOGO_URL, { responseType: 'arraybuffer' }).pipe(
        map((buffer) => new Uint8Array(buffer)),
        catchError(() => of(null)),
      ),
    );
  }
}
