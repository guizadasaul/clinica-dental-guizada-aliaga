import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { TreatmentHistoryComponent } from './treatment-history';
import { ChatActionEvents } from '../../../chatbot/services/chat-action-events.service';
import { TreatmentsService } from '../../services/treatments.service';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import type { PatientAppointmentsOverview } from '../../../appointments/models/appointment.model';
import type { ToothProcedure, Treatment } from '../../models/treatment.model';

function procedure(overrides: Partial<ToothProcedure> = {}): ToothProcedure {
  return {
    id: 'proc-1',
    patientId: 'patient-1',
    toothNumber: 16,
    applicationGroupId: null,
    treatmentId: 'resina',
    treatmentName: 'Resina',
    applicationType: 'single_tooth',
    categoryCode: 'rest',
    categoryName: 'Restauración',
    categoryColor: '#1d4ed8',
    priceCharged: 150,
    quantity: 1,
    procedureDate: '2026-09-20T10:00:00.000Z',
    surfaces: [],
    notes: null,
    performedBy: 'doctor-1',
    performedByName: 'Dr. Saul',
    quoteItemId: null,
    createdAt: '2026-09-20T10:00:00.000Z',
    ...overrides,
  };
}

const TREATMENTS = [
  { id: 'resina', name: 'Resina', currency: 'BOB', basePriceBob: null },
  { id: 'carilla', name: 'Carilla', currency: 'USD', basePriceBob: 1392 },
] as Treatment[];

const NO_APPOINTMENTS: PatientAppointmentsOverview = { upcoming: [], past: [] };

function setup(
  procedures: ToothProcedure[] | Error,
  mine = false,
  appointments: PatientAppointmentsOverview = NO_APPOINTMENTS,
) {
  const respond = () =>
    procedures instanceof Error ? throwError(() => procedures) : of(procedures);
  const service = {
    getAll: () => of(TREATMENTS),
    getToothProcedures: vi.fn(respond),
    getMyToothProcedures: vi.fn(respond),
  };
  const appointmentsService = { getPatientAppointments: vi.fn(() => of(appointments)) };
  TestBed.configureTestingModule({
    imports: [TreatmentHistoryComponent],
    providers: [
      { provide: TreatmentsService, useValue: service },
      { provide: AppointmentsService, useValue: appointmentsService },
    ],
  });
  const fixture = TestBed.createComponent(TreatmentHistoryComponent);
  fixture.componentRef.setInput('patientId', 'patient-1');
  fixture.componentRef.setInput('mine', mine);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const rows = () =>
    [...root.querySelectorAll('.th__table tbody tr')].map((r) => r.textContent ?? '');
  return { fixture, root, rows, service, appointmentsService };
}

describe('TreatmentHistoryComponent', () => {
  it('desde el panel del doctor pide el historial por id de paciente', () => {
    const { service } = setup([]);
    expect(service.getToothProcedures).toHaveBeenCalledWith('patient-1');
    expect(service.getMyToothProcedures).not.toHaveBeenCalled();
  });

  it('desde el panel del paciente pide su propio historial por sesión (CLI-102)', () => {
    const { service, rows } = setup([procedure()], true);
    expect(service.getMyToothProcedures).toHaveBeenCalled();
    expect(service.getToothProcedures).not.toHaveBeenCalled();
    expect(rows()[0]).toContain('Resina');
  });

  // CLI-260
  it('el doctor ve las citas próximas y pasadas del paciente, con las "No asistió" marcadas', () => {
    const { root, appointmentsService } = setup([], false, {
      upcoming: [
        { id: 'a-3', appointmentDatetime: '2026-10-30T14:00:00.000Z', durationMinutes: 30, doctorName: 'Lucía Mamani', doctorWhatsapp: null, treatmentName: 'Resina', status: 'confirmed' },
      ],
      past: [
        { id: 'a-2', appointmentDatetime: '2026-10-01T14:00:00.000Z', durationMinutes: 30, doctorName: null, doctorWhatsapp: null, treatmentName: null, status: 'no_show' },
      ],
    });
    const citas = root.querySelector('.th__appointments')!.textContent!;

    expect(appointmentsService.getPatientAppointments).toHaveBeenCalledWith('patient-1');
    expect(citas).toContain('30/10/2026 10:00');
    expect(citas).toContain('Resina · Lucía Mamani');
    expect(citas).toContain('Consulta odontológica');
    expect(root.querySelector('.th__appointment--missed')?.textContent).toContain('No asistió');
  });

  it('el paciente no pide citas acá: las ve en "Mis citas"', () => {
    const { root, appointmentsService } = setup([], true);
    expect(appointmentsService.getPatientAppointments).not.toHaveBeenCalled();
    expect(root.querySelector('.th__appointments')).toBeNull();
  });

  it('muestra el nombre que trae el API aunque el tratamiento ya no esté en el catálogo (CLI-260)', () => {
    const { rows } = setup([procedure({ treatmentId: 'retirado', treatmentName: 'Blanqueamiento' })]);
    expect(rows()[0]).toContain('Blanqueamiento');
  });

  it('sin tratamientos lo avisa', () => {
    expect(setup([]).root.textContent).toContain('Este paciente no tiene tratamientos registrados');
  });

  it('si no carga, muestra el error', () => {
    expect(setup(new Error('500')).root.textContent).toContain('No se pudo cargar el historial');
  });

  it('muestra cada tratamiento con fecha, pieza, superficies, precio y notas, y el total cobrado', () => {
    const { root, rows } = setup([
      procedure({ surfaces: ['occlusal', 'mesial'], notes: 'Control en 6 meses' }),
      procedure({ id: 'proc-2', toothNumber: null, treatmentId: 'carilla', treatmentName: 'Carilla', priceCharged: 700 }),
    ]);

    expect(root.textContent).toContain('2 tratamientos');
    expect(root.textContent).toContain('Bs. 850.00');
    expect(rows()[0]).toContain('20/09/2026');
    expect(rows()[0]).toContain('#16');
    expect(rows()[0]).toContain('Resina');
    expect(rows()[0]).toContain('Ocl., Mes.');
    expect(rows()[0]).toContain('Control en 6 meses');
    expect(rows()[1]).toContain('Carilla');
    expect(rows()[1]).toContain('$ 700.00');
    expect(rows()[1]).toContain('aprox. Bs 1,392.00');
  });

  it('agrupa las filas de una misma aplicación en varias piezas, sumando su precio', () => {
    const { root, rows } = setup([
      procedure({
        id: 'a',
        toothNumber: 16,
        applicationGroupId: 'g1',
        priceCharged: 300,
        surfaces: ['occlusal'],
      }),
      procedure({ id: 'b', toothNumber: 17, applicationGroupId: 'g1', priceCharged: 0 }),
    ]);

    expect(root.textContent).toContain('1 tratamiento');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain('#16');
    expect(rows()[0]).toContain('#17');
    expect(rows()[0]).toContain('300.00');
  });

  it('un tratamiento que ya no existe en el catálogo se muestra con guion', () => {
    const { rows } = setup([procedure({ treatmentId: 'borrado' })]);

    expect(rows()[0]).toContain('—');
    expect(rows()[0]).toContain('Bs.');
  });

  it('volver cierra el historial', () => {
    const { fixture, root } = setup([]);
    let closed = 0;
    fixture.componentInstance.closed.subscribe(() => closed++);

    root.querySelector<HTMLButtonElement>('app-page-header button')!.click();

    expect(closed).toBe(1);
  });

  describe('cuando el asistente registra un tratamiento desde el chat', () => {
    const assistant = (kind: string) => TestBed.inject(ChatActionEvents).notifySettled(kind);

    it('lo muestra sin volver a pasar por «cargando» ni pedir de nuevo las citas', () => {
      const { fixture, root, rows, service, appointmentsService } = setup([procedure()]);
      const reading = new Subject<ToothProcedure[]>();
      service.getToothProcedures.mockReturnValue(reading);

      assistant('treatment_record');
      fixture.detectChanges();

      expect(service.getToothProcedures).toHaveBeenCalledTimes(2);
      expect(service.getToothProcedures).toHaveBeenLastCalledWith('patient-1');
      // Mientras llega la respuesta sigue a la vista lo que había.
      expect(rows()).toHaveLength(1);

      reading.next([
        procedure(),
        procedure({ id: 'proc-2', toothNumber: 24, treatmentName: 'Endodoncia', priceCharged: 800 }),
      ]);
      fixture.detectChanges();

      expect(rows()).toHaveLength(2);
      expect(root.textContent).toContain('Endodoncia');
      expect(appointmentsService.getPatientAppointments).toHaveBeenCalledTimes(1);
    });

    it.each(['quote_item_add', 'qr_charge_paid', 'appointment_create'])(
      '%s no cambia el historial: no vuelve a pedir nada',
      (kind) => {
        const { service } = setup([procedure()]);

        assistant(kind);

        expect(service.getToothProcedures).toHaveBeenCalledTimes(1);
      },
    );

    it('si la actualización falla, queda lo que se veía', () => {
      const { fixture, root, rows, service } = setup([procedure()]);
      service.getToothProcedures.mockReturnValue(throwError(() => new Error('500')));

      assistant('treatment_record');
      fixture.detectChanges();

      expect(rows()).toHaveLength(1);
      expect(root.querySelector('.th__state--error')).toBeNull();
    });

    it('si el historial no había cargado y ahora sí llega, saca el error', () => {
      const { fixture, root, rows, service } = setup(new Error('500'));
      service.getToothProcedures.mockReturnValue(of([procedure()]));

      assistant('treatment_record');
      fixture.detectChanges();

      expect(root.querySelector('.th__state--error')).toBeNull();
      expect(rows()).toHaveLength(1);
    });

    it('en el panel del paciente no escucha al asistente del doctor', () => {
      const { service } = setup([procedure()], true);

      assistant('treatment_record');

      expect(service.getMyToothProcedures).toHaveBeenCalledTimes(1);
      expect(service.getToothProcedures).not.toHaveBeenCalled();
    });

    it('al salir de la pantalla deja de escuchar', () => {
      const { fixture, service } = setup([procedure()]);

      fixture.destroy();
      assistant('treatment_record');

      expect(service.getToothProcedures).toHaveBeenCalledTimes(1);
    });
  });
});
