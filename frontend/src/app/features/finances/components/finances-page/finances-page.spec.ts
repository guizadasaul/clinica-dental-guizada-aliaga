import { Component, input, output } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { DecimalPipe } from '@angular/common';
import { provideRouter, Router, RouterLink } from '@angular/router';
import { NEVER, of, throwError } from 'rxjs';
import { FinancesPageComponent } from './finances-page';
import { FinancesService } from '../../services/finances.service';
import { ChatActionEvents } from '../../../chatbot/services/chat-action-events.service';
import { PaginationComponent } from '../../../../shared/ui/pagination/pagination';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import type { PatientBalance } from '../../models/finance.model';

@Component({ selector: 'app-patient-finance-panel', standalone: true, template: 'cuentas' })
class FinancePanelStub {
  readonly patientId = input.required<string>();
  readonly showHeader = input(false);
  readonly paid = output<void>();
}

const PATIENTS: PatientBalance[] = [
  {
    patientId: 'p1',
    patientName: 'Ana Pérez',
    quoteId: 'quote-1',
    totalAmount: 700,
    totalPaid: 200,
    balance: 500,
    sharedAt: null,
    lastTreatmentAt: '2026-10-03T10:00:00Z',
  },
];


function setup(list = of(PATIENTS), inputs: { paciente?: string } = {}) {
  vi.useFakeTimers();
  const finances = { listPatients: vi.fn().mockReturnValue(list) };
  TestBed.configureTestingModule({
    imports: [FinancesPageComponent],
    providers: [provideRouter([]), { provide: FinancesService, useValue: finances }],
  });
  TestBed.overrideComponent(FinancesPageComponent, {
    set: { imports: [PageHeaderComponent, DecimalPipe, RouterLink, FinancePanelStub, PaginationComponent] },
  });
  const fixture = TestBed.createComponent(FinancesPageComponent);
  if (inputs.paciente) {
    fixture.componentRef.setInput('paciente', inputs.paciente);
  }
  const root = fixture.nativeElement as HTMLElement;
  const tick = () => {
    fixture.detectChanges();
    vi.advanceTimersByTime(300);
    fixture.detectChanges();
  };
  tick();
  return { fixture, root, finances, tick };
}

describe('FinancesPageComponent', () => {
  afterEach(() => vi.useRealTimers());

  it('lleva a los recibos guardados', () => {
    const { root } = setup();

    expect(root.querySelector('.fin__receipts')?.getAttribute('href')).toBe('/dashboard/finanzas/recibos');
  });

  it('lista los pacientes con lo que deben', () => {
    const { root, finances } = setup();

    expect(finances.listPatients).toHaveBeenCalledWith('');
    expect(root.querySelector('.fin__patient')?.textContent).toContain('Ana Pérez');
    expect(root.querySelector('.fin__patient-balance')?.textContent).toContain('Bs. 500.00');
    expect(root.textContent).toContain('Elige un paciente');
  });

  it('mientras carga y si falla la lista', () => {
    expect(setup(NEVER).root.textContent).toContain('Cargando pacientes');
    TestBed.resetTestingModule();
    vi.useRealTimers();
    expect(setup(throwError(() => new Error('500'))).root.textContent).toContain(
      'No se pudo cargar la lista',
    );
  });

  // CLI-190: aparecen todos los pacientes, también los que no deben nada.
  it('un paciente sin presupuesto activo aparece como "Al día", sin monto', () => {
    const { root } = setup(
      of([
        ...PATIENTS,
        {
          patientId: 'p2',
          patientName: 'Beto Bravo',
          quoteId: null,
          totalAmount: 0,
          totalPaid: 0,
          balance: 0,
          sharedAt: null,
          lastTreatmentAt: null,
        },
      ]),
    );

    const rows = [...root.querySelectorAll('.fin__patient')];
    expect(rows).toHaveLength(2);
    expect(rows[1].textContent).toContain('Beto Bravo');
    expect(rows[1].textContent).toContain('Al día');
    expect(rows[1].textContent).not.toContain('Debe');
  });

  it('respeta el orden que manda la API (últimos con tratamiento primero)', () => {
    const { root } = setup(
      of([
        { ...PATIENTS[0], patientId: 'p9', patientName: 'Reciente Z' },
        { ...PATIENTS[0], patientId: 'p8', patientName: 'Antiguo A', lastTreatmentAt: '2026-01-01T00:00:00Z' },
      ]),
    );

    expect([...root.querySelectorAll('.fin__patient-name')].map((n) => n.textContent?.trim())).toEqual([
      'Reciente Z',
      'Antiguo A',
    ]);
  });

  describe('paginación (CLI-204)', () => {
    const many = Array.from({ length: 23 }, (_, i) => ({
      ...PATIENTS[0],
      patientId: `p${i}`,
      patientName: `Paciente ${String(i + 1).padStart(2, '0')}`,
    }));
    const names = (root: HTMLElement) =>
      [...root.querySelectorAll('.fin__patient-name')].map((n) => n.textContent?.trim());

    it('muestra 10 por página y avanza y retrocede', () => {
      const { root, tick } = setup(of(many));

      expect(names(root)).toHaveLength(10);
      expect(names(root)[0]).toBe('Paciente 01');
      expect(root.textContent).toContain('Página 1 de 3');

      root.querySelector<HTMLButtonElement>('button[aria-label="Página siguiente"]')!.click();
      tick();
      expect(names(root)[0]).toBe('Paciente 11');

      root.querySelector<HTMLButtonElement>('button[aria-label="Página siguiente"]')!.click();
      tick();
      expect(names(root)).toEqual(['Paciente 21', 'Paciente 22', 'Paciente 23']);

      root.querySelector<HTMLButtonElement>('button[aria-label="Página anterior"]')!.click();
      tick();
      expect(names(root)[0]).toBe('Paciente 11');
    });

    it('con 10 o menos no muestra la paginación', () => {
      const { root } = setup(of(many.slice(0, 10)));

      expect(names(root)).toHaveLength(10);
      expect(root.querySelector('.pagination')).toBeNull();
    });

    it('al buscar vuelve a la página 1', () => {
      const { root, tick } = setup(of(many));
      root.querySelector<HTMLButtonElement>('button[aria-label="Página siguiente"]')!.click();
      tick();
      expect(names(root)[0]).toBe('Paciente 11');

      const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
      input.value = 'Paciente';
      input.dispatchEvent(new Event('input'));
      tick();

      expect(names(root)[0]).toBe('Paciente 01');
    });
  });

  it('sin pacientes muestra el vacío', () => {
    const { root } = setup(of([]));

    expect(root.textContent).toContain('Todavía no hay pacientes registrados');
  });

  it('buscar consulta con el término después del debounce', () => {
    const { root, finances, tick } = setup();
    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;

    input.value = 'ana';
    input.dispatchEvent(new Event('input'));
    tick();

    expect(finances.listPatients).toHaveBeenLastCalledWith('ana');
  });

  describe('elegir un paciente', () => {
    const panel = (fixture: ReturnType<typeof setup>['fixture']) =>
      fixture.debugElement.query(By.directive(FinancePanelStub))?.componentInstance as FinancePanelStub | undefined;

    it('abre sus cuentas al instante y lo deja en la URL', () => {
      const { fixture, root, tick } = setup();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

      root.querySelector<HTMLButtonElement>('.fin__patient')!.click();
      tick();

      expect(panel(fixture)?.patientId()).toBe('p1');
      expect(panel(fixture)?.showHeader()).toBe(true);
      expect(root.querySelector('.fin__patient')?.getAttribute('aria-current')).toBe('true');
      expect(navigate).toHaveBeenCalledWith([], { queryParams: { paciente: 'p1' }, queryParamsHandling: 'merge' });
    });

    it('con ?paciente= en la URL (recarga o Atrás) lo muestra abierto', () => {
      const { fixture } = setup(of(PATIENTS), { paciente: 'p1' });

      expect(panel(fixture)?.patientId()).toBe('p1');
    });

    it('"Volver a la lista" lo cierra', () => {
      const { fixture, root, tick } = setup(of(PATIENTS), { paciente: 'p1' });
      vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

      root.querySelector<HTMLButtonElement>('.fin__back')!.click();
      tick();

      expect(panel(fixture)).toBeUndefined();
    });

    it('al registrar un pago recarga la lista (cambió lo que debe)', () => {
      const { fixture, finances, tick } = setup(of(PATIENTS), { paciente: 'p1' });

      panel(fixture)!.paid.emit();
      tick();

      expect(finances.listPatients).toHaveBeenCalledTimes(2);
    });
  });

  describe('cuando el asistente cambia algo desde el chat', () => {
    const panel = (fixture: ReturnType<typeof setup>['fixture']) =>
      fixture.debugElement.query(By.directive(FinancePanelStub))?.componentInstance as FinancePanelStub | undefined;

    it.each(['qr_charge_paid', 'treatment_record', 'quote_item_remove'])(
      '%s: la lista vuelve a pedir quién debe, con la misma búsqueda y sin cerrar al paciente abierto',
      (kind) => {
        const { fixture, root, finances, tick } = setup(of(PATIENTS), { paciente: 'p1' });
        const search = root.querySelector<HTMLInputElement>('input[type="search"]')!;
        search.value = 'ana';
        search.dispatchEvent(new Event('input'));
        tick();
        finances.listPatients.mockClear();
        finances.listPatients.mockReturnValue(of([{ ...PATIENTS[0], totalPaid: 400, balance: 300 }]));

        TestBed.inject(ChatActionEvents).notifySettled(kind);
        tick();

        expect(finances.listPatients).toHaveBeenCalledTimes(1);
        expect(finances.listPatients).toHaveBeenCalledWith('ana');
        expect(root.querySelector('.fin__patient-balance')?.textContent).toContain('Bs. 300.00');
        expect(panel(fixture)?.patientId()).toBe('p1');
      },
    );

    it('lo que no cambia las cuentas (una cita) no recarga', () => {
      const { finances, tick } = setup();
      finances.listPatients.mockClear();

      TestBed.inject(ChatActionEvents).notifySettled('appointment_cancel');
      tick();

      expect(finances.listPatients).not.toHaveBeenCalled();
    });
  });

  it('primero quien más debe; los que están al día, después', () => {
    const { root } = setup(
      of([
        { ...PATIENTS[0], patientId: 'a', patientName: 'Debe poco', balance: 50 },
        { ...PATIENTS[0], patientId: 'b', patientName: 'Al día', balance: 0 },
        { ...PATIENTS[0], patientId: 'c', patientName: 'Debe mucho', balance: 900 },
      ]),
    );

    expect([...root.querySelectorAll('.fin__patient-name')].map((n) => n.textContent?.trim())).toEqual([
      'Debe mucho',
      'Debe poco',
      'Al día',
    ]);
  });
});
