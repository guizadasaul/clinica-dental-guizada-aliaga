import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

/** Una acción del asistente que el doctor confirmó y ya terminó, bien o mal. */
export interface ChatActionSettled {
  /** El tipo de acción: `appointment_create`, `time_block_delete`... */
  kind: string;
}

/**
 * Avisa a las pantallas abiertas detrás del chat que el asistente terminó una
 * acción, para que vuelvan a cargar sus datos: la agenda no se entera sola de
 * una cita que se agendó desde la tarjeta. También avisa cuando no se pudo
 * guardar, porque casi siempre es que lo que se ve ya está viejo (el horario
 * se ocupó, la cita cambió).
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
