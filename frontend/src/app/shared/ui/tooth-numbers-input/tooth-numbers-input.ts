import { ChangeDetectionStrategy, Component, input, model, signal } from '@angular/core';
import { isFdiToothNumber } from '../../validation/tooth.validator';

/**
 * Varias piezas en un solo campo: se escribe el número y a los dos dígitos
 * queda como ficha (36, 37). También acepta pegar "36, 37 y 46".
 */
@Component({
  selector: 'app-tooth-numbers-input',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tooth-numbers-input.html',
  styleUrl: './tooth-numbers-input.scss',
})
export class ToothNumbersInputComponent {
  /** Único en la página: une la etiqueta y la ayuda con el campo. */
  readonly inputId = input.required<string>();
  readonly label = input('Piezas');
  readonly hint = input('');
  readonly disabled = input(false);

  readonly teeth = model<number[]>([]);
  /** Lo que falta corregir en lo escrito; null si está bien. Quien guarda lo mira. */
  readonly problem = model<string | null>(null);

  /** Lo que todavía no es una ficha. */
  protected readonly text = signal('');

  protected onInput(event: Event): void {
    const field = event.target as HTMLInputElement;
    const digits = field.value.replace(/\D/g, '');
    const added: number[] = [];
    let problem: string | null = null;
    let at = 0;
    while (problem === null && digits.length - at >= 2) {
      const tooth = Number(digits.slice(at, at + 2));
      if (isFdiToothNumber(tooth)) {
        added.push(tooth);
        at += 2;
      } else {
        problem = `La pieza ${tooth} no existe.`;
      }
    }
    if (added.length > 0) {
      this.teeth.update((teeth) => [...new Set([...teeth, ...added])]);
    }
    this.problem.set(problem);
    // Directo al campo: si ya valía '' antes de escribir, el enlace no lo vacía.
    field.value = digits.slice(at);
    this.text.set(field.value);
  }

  protected onBlur(): void {
    if (this.text().length === 1) {
      this.problem.set('Escribe los dos números de la pieza, por ejemplo 36.');
    }
  }

  /** Borrar con el campo vacío quita la última ficha. */
  protected onBackspace(): void {
    if (this.text() === '') {
      this.teeth.update((teeth) => teeth.slice(0, -1));
    }
  }

  protected remove(tooth: number): void {
    this.teeth.update((teeth) => teeth.filter((t) => t !== tooth));
  }
}
