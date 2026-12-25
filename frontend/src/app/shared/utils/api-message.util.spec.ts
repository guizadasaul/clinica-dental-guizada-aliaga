import { HttpErrorResponse } from '@angular/common/http';
import { apiMessage } from './api-message.util';

const failure = (message: unknown) => new HttpErrorResponse({ status: 409, error: { message } });

describe('apiMessage', () => {
  it('devuelve el motivo de la API, también si vienen varios', () => {
    expect(apiMessage(failure('Ese número ya está en otra ficha.'))).toBe('Ese número ya está en otra ficha.');
    expect(apiMessage(failure(['Falta el teléfono.', 'Falta el correo.']))).toBe(
      'Falta el teléfono. Falta el correo.',
    );
  });

  it('sin motivo, null: quien llama pone su propio texto', () => {
    expect(apiMessage(failure('  '))).toBeNull();
    expect(apiMessage(failure([]))).toBeNull();
    expect(apiMessage(new HttpErrorResponse({ status: 0 }))).toBeNull();
    expect(apiMessage(new Error('sin red'))).toBeNull();
  });
});
