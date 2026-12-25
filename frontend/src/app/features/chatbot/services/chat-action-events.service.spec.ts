import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ChatActionEvents,
  QR_CHARGE_PAID,
  changesAgenda,
  changesClinicalRecord,
  changesDiagnosis,
  changesPatientAccount,
  changesPatientContact,
  changesTreatments,
  onAssistantAction,
  type ChatActionSettled,
} from './chat-action-events.service';

describe('ChatActionEvents', () => {
  it('avisa a quien esté escuchando cada acción terminada, con su tipo', () => {
    const events = TestBed.inject(ChatActionEvents);
    const seen: ChatActionSettled[] = [];
    const subscription = events.settled$.subscribe((settled) => seen.push(settled));

    events.notifySettled('appointment_create');
    events.notifySettled('time_block_delete');

    expect(seen).toEqual([{ kind: 'appointment_create' }, { kind: 'time_block_delete' }]);
    subscription.unsubscribe();
  });

  it('quien se suscribe después no recibe lo anterior', () => {
    const events = TestBed.inject(ChatActionEvents);
    events.notifySettled('appointment_create');
    const seen: ChatActionSettled[] = [];

    const subscription = events.settled$.subscribe((settled) => seen.push(settled));

    expect(seen).toEqual([]);
    subscription.unsubscribe();
  });
});

describe('changesAgenda', () => {
  it.each([
    'appointment_create',
    'appointment_reschedule',
    'appointment_cancel',
    'appointment_no_show',
    'appointment_undo_no_show',
    'time_block_create',
    'time_block_delete',
  ])('%s cambia la agenda', (kind) => {
    expect(changesAgenda(kind)).toBe(true);
  });

  it.each(['qr_charge_create', 'treatment_record', 'patient_update', ''])(
    '"%s" no la cambia',
    (kind) => {
      expect(changesAgenda(kind)).toBe(false);
    },
  );
});

describe('changesPatientAccount', () => {
  it.each([
    'qr_charge_create',
    QR_CHARGE_PAID,
    'treatment_record',
    'quote_item_add',
    'quote_item_remove',
    'quote_share',
  ])('%s cambia lo que debe el paciente o su presupuesto', (kind) => {
    expect(changesPatientAccount(kind)).toBe(true);
  });

  it.each(['appointment_create', 'time_block_delete', 'patient_update', ''])(
    '"%s" no lo cambia',
    (kind) => {
      expect(changesPatientAccount(kind)).toBe(false);
    },
  );
});

describe('changesTreatments', () => {
  it('solo registrar un tratamiento cambia el historial', () => {
    expect(changesTreatments('treatment_record')).toBe(true);
    for (const kind of ['quote_item_add', 'qr_charge_create', 'appointment_create', '']) {
      expect(changesTreatments(kind)).toBe(false);
    }
  });
});

describe('changesClinicalRecord', () => {
  it.each(['medical_history_update', 'diagnosis_update', 'patient_contact_update'])(
    '%s cambia lo que muestra la ficha',
    (kind) => {
      expect(changesClinicalRecord(kind)).toBe(true);
    },
  );

  // La invitación no cambia nada de lo que se ve en la ficha.
  it.each(['patient_invite_send', 'treatment_record', 'appointment_create', 'quote_share', ''])(
    '"%s" no la cambia',
    (kind) => {
      expect(changesClinicalRecord(kind)).toBe(false);
    },
  );

  it('el diagnóstico y el contacto se distinguen: no toda pantalla necesita los dos', () => {
    expect(changesDiagnosis('diagnosis_update')).toBe(true);
    expect(changesPatientContact('patient_contact_update')).toBe(true);
    for (const kind of ['medical_history_update', 'patient_invite_send', 'treatment_record', '']) {
      expect(changesDiagnosis(kind)).toBe(false);
      expect(changesPatientContact(kind)).toBe(false);
    }
    expect(changesDiagnosis('patient_contact_update')).toBe(false);
    expect(changesPatientContact('diagnosis_update')).toBe(false);
  });
});

describe('onAssistantAction', () => {
  @Component({ standalone: true, template: '' })
  class ScreenComponent {
    readonly refreshed: string[] = [];

    constructor() {
      onAssistantAction(changesTreatments, (kind) => this.refreshed.push(kind));
    }
  }

  it('llama a la pantalla solo con las acciones que le importan', () => {
    const screen = TestBed.createComponent(ScreenComponent).componentInstance;
    const events = TestBed.inject(ChatActionEvents);

    events.notifySettled('appointment_create');
    events.notifySettled('treatment_record');
    events.notifySettled('quote_share');

    expect(screen.refreshed).toEqual(['treatment_record']);
  });

  it('cuando la pantalla se destruye deja de escuchar', () => {
    const fixture = TestBed.createComponent(ScreenComponent);

    fixture.destroy();
    TestBed.inject(ChatActionEvents).notifySettled('treatment_record');

    expect(fixture.componentInstance.refreshed).toEqual([]);
  });
});
