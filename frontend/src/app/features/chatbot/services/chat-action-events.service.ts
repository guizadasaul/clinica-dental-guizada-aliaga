import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, filter } from 'rxjs';

/** Una acción del asistente que el doctor confirmó y ya terminó, bien o mal. */
export interface ChatActionSettled {
  /** El tipo de acción: `appointment_create`, `time_block_delete`... */
  kind: string;
}

/** El QR que el doctor generó desde el chat se pagó: no es una propuesta, pero cambia el saldo. */
export const QR_CHARGE_PAID = 'qr_charge_paid';

/**
 * Avisa a las pantallas abiertas detrás del chat que el asistente terminó una
 * acción, para que vuelvan a cargar sus datos: la agenda no se entera sola de
 * una cita que se agendó desde la tarjeta, ni Finanzas de un tratamiento que
 * se registró. También avisa cuando no se pudo guardar, porque casi siempre
 * es que lo que se ve ya está viejo (el horario se ocupó, la cita cambió).
 */
@Injectable({ providedIn: 'root' })
export class ChatActionEvents {
  private readonly settledSubject = new Subject<ChatActionSettled>();
  readonly settled$ = this.settledSubject.asObservable();

  notifySettled(kind: string): void {
    this.settledSubject.next({ kind });
  }
}

/** Las acciones que cambian lo que muestra la agenda: citas y horarios reservados. */
export function changesAgenda(kind: string): boolean {
  return kind.startsWith('appointment_') || kind.startsWith('time_block_');
}

/**
 * Las que cambian lo que debe un paciente o su presupuesto: un cobro con QR,
 * un tratamiento registrado (cumple el presupuesto o se suma a lo que debe) y
 * los cambios al presupuesto.
 */
export function changesPatientAccount(kind: string): boolean {
  return kind.startsWith('qr_charge_') || kind.startsWith('quote_') || changesTreatments(kind);
}

/** Las que cambian lo que se le hizo a un paciente: su historial de tratamientos. */
export function changesTreatments(kind: string): boolean {
  return kind === 'treatment_record';
}

/** El diagnóstico de un paciente: cada cambio guarda una versión nueva. */
export function changesDiagnosis(kind: string): boolean {
  return kind === 'diagnosis_update';
}

/** Sus datos de contacto: teléfono, correo, dirección, contacto de emergencia. */
export function changesPatientContact(kind: string): boolean {
  return kind === 'patient_contact_update';
}

/**
 * Las que cambian lo que muestra la ficha de un paciente: sus antecedentes
 * médicos, su diagnóstico y sus datos de contacto. Mandarle la invitación no
 * cambia nada de lo que se ve.
 */
export function changesClinicalRecord(kind: string): boolean {
  return kind === 'medical_history_update' || changesDiagnosis(kind) || changesPatientContact(kind);
}

/**
 * Para el constructor de una pantalla: llama a `refresh` cada vez que el
 * asistente termina una acción de las que le importan, hasta que la pantalla
 * se destruye.
 */
export function onAssistantAction(
  matters: (kind: string) => boolean,
  refresh: (kind: string) => void,
): void {
  inject(ChatActionEvents)
    .settled$.pipe(
      filter(({ kind }) => matters(kind)),
      takeUntilDestroyed(),
    )
    .subscribe(({ kind }) => refresh(kind));
}
