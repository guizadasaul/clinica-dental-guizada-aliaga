import { TestBed } from '@angular/core/testing';
import {
  ChatActionEvents,
  changesAgenda,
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
