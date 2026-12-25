import { TestBed } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import type { ChatActionProposal } from '../../models/chat.model';
import {
  ChatActionCardComponent,
  type ChatActionCardState,
  type ChatActionCardStatus,
} from './chat-action-card';

const PROPOSAL: ChatActionProposal = {
  type: 'action',
  actionId: '0b9d2c0e-5a43-4f0e-9d27-1f6b6f1f2a11',
  kind: 'appointment_create',
  title: 'Cita nueva',
  lines: [
    { label: 'Paciente', value: 'Ana Rojas' },
    { label: 'Día y hora', value: 'martes, 29 de diciembre, 10:30' },
  ],
  note: 'Se le avisa al paciente si tiene activados los avisos.',
  confirmLabel: 'Agendar cita',
  // 14:42 UTC son las 10:42 en la clínica.
  expiresAt: '2026-12-29T14:42:00.000Z',
};

function cardState(
  status: ChatActionCardStatus = 'pending',
  extra: Partial<ChatActionCardState> = {},
): ChatActionCardState {
  return { proposal: PROPOSAL, status, message: null, messageKey: null, ...extra };
}

function setup(initial: ChatActionCardState = cardState()) {
  TestBed.configureTestingModule({
    imports: [ChatActionCardComponent],
    providers: [provideTranslateService({ defaultLanguage: 'es' })],
  });
  const fixture = TestBed.createComponent(ChatActionCardComponent);
  fixture.componentRef.setInput('card', initial);
  const confirm = vi.fn();
  const discard = vi.fn();
  fixture.componentInstance.confirm.subscribe(confirm);
  fixture.componentInstance.discard.subscribe(discard);
  const root = fixture.nativeElement as HTMLElement;
  const q = <T extends Element = HTMLElement>(selector: string) => root.querySelector<T>(selector);
  const render = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const set = async (next: ChatActionCardState) => {
    fixture.componentRef.setInput('card', next);
    await render();
  };
  const text = (selector: string) => q(selector)?.textContent?.trim().replace(/\s+/g, ' ');
  return { fixture, root, q, text, render, set, confirm, discard };
}

describe('ChatActionCardComponent', () => {
  describe('pendiente', () => {
    it('muestra qué se haría, con cada dato, la consecuencia y hasta cuándo se puede confirmar', async () => {
      const { root, q, text, render } = setup();
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('es', {
        chatbot: { action: { expiresAt: 'Puedes confirmarla hasta las {{time}}.' } },
      });
      translate.use('es');
      await render();

      expect(q('.action-card')?.dataset['status']).toBe('pending');
      expect(text('.action-card__title')).toBe('Cita nueva');
      const lines = [...root.querySelectorAll('.action-card__line')].map((line) => [
        line.querySelector('dt')?.textContent,
        line.querySelector('dd')?.textContent,
      ]);
      expect(lines).toEqual([
        ['Paciente', 'Ana Rojas'],
        ['Día y hora', 'martes, 29 de diciembre, 10:30'],
      ]);
      expect(text('.action-card__note')).toBe(PROPOSAL.note);
      expect(text('.action-card__hint')).toBe('Puedes confirmarla hasta las 10:42.');
      expect(q('.action-card__result')).toBeNull();
      expect(q('.action-card__problem')).toBeNull();
    });

    it('el botón principal dice la acción (verbo y objeto) y el otro siempre «Descartar»', async () => {
      const { q, text, render } = setup();
      await render();

      const visible = q('.action-card__confirm .action-card__label:not(.action-card__label--off)');
      expect(visible?.textContent).toBe('Agendar cita');
      expect(text('.action-card__discard')).toBe('chatbot.action.discard');
      expect(q('.action-card__confirm')?.getAttribute('aria-disabled')).toBe('false');
    });

    it('sin consecuencia que avisar no deja un renglón vacío', async () => {
      const { q, render } = setup(cardState('pending', { proposal: { ...PROPOSAL, note: null } }));
      await render();

      expect(q('.action-card__note')).toBeNull();
    });

    it('una fecha de vencimiento ilegible no rompe la tarjeta: no muestra la hora', async () => {
      const { q, render } = setup(
        cardState('pending', { proposal: { ...PROPOSAL, expiresAt: 'no-es-una-fecha' } }),
      );
      await render();

      expect(q('.action-card__hint')).toBeNull();
      expect(q('.action-card__confirm')).not.toBeNull();
    });

    it('cada botón avisa una vez al chat', async () => {
      const { q, render, confirm, discard } = setup();
      await render();

      q<HTMLButtonElement>('.action-card__confirm')!.click();
      q<HTMLButtonElement>('.action-card__discard')!.click();

      expect(confirm).toHaveBeenCalledTimes(1);
      expect(discard).toHaveBeenCalledTimes(1);
    });

    it('si no se pudo confirmar, el motivo queda en la tarjeta junto a los botones para reintentar', async () => {
      const { q, text, render, set } = setup(
        cardState('pending', { messageKey: 'chatbot.action.errors.confirm' }),
      );
      await render();

      expect(text('.action-card__problem')).toBe('chatbot.action.errors.confirm');
      expect(q('.action-card__problem')?.getAttribute('role')).toBe('alert');
      expect(q('.action-card__confirm')?.getAttribute('aria-disabled')).toBe('false');

      // El texto que manda el servidor gana sobre el propio.
      await set(cardState('pending', { message: 'Falta que confirmes.', messageKey: 'x' }));
      expect(text('.action-card__problem')).toBe('Falta que confirmes.');
    });
  });

  describe('mientras espera la respuesta', () => {
    it.each<ChatActionCardStatus>(['confirming', 'discarding'])(
      '%s: los botones no responden a más toques',
      async (status) => {
        const { q, render, confirm, discard } = setup(cardState(status));
        await render();

        const confirmButton = q<HTMLButtonElement>('.action-card__confirm')!;
        const discardButton = q<HTMLButtonElement>('.action-card__discard')!;
        expect(confirmButton.getAttribute('aria-disabled')).toBe('true');
        expect(discardButton.getAttribute('aria-disabled')).toBe('true');
        // Siguen enfocables: el foco no se pierde mientras guarda.
        expect(confirmButton.disabled).toBe(false);

        for (let i = 0; i < 5; i++) {
          confirmButton.click();
          discardButton.click();
        }

        expect(confirm).not.toHaveBeenCalled();
        expect(discard).not.toHaveBeenCalled();
      },
    );

    it('al confirmar, el botón dice «Guardando…» sin cambiar de tamaño', async () => {
      const { root, render } = setup(cardState('confirming'));
      await render();

      const labels = [...root.querySelectorAll('.action-card__confirm .action-card__label')];
      const visible = labels.filter(
        (label) => !label.classList.contains('action-card__label--off'),
      );
      // Los dos textos siguen en el botón (ocupan la misma celda); se ve uno.
      expect(labels).toHaveLength(2);
      expect(visible.map((label) => label.textContent)).toEqual(['chatbot.action.saving']);
    });

    it('al descartar, el botón principal conserva su texto', async () => {
      const { q, render } = setup(cardState('discarding'));
      await render();

      const visible = q('.action-card__confirm .action-card__label:not(.action-card__label--off)');
      expect(visible?.textContent).toBe('Agendar cita');
    });
  });

  describe('cómo terminó', () => {
    it('hecha: una sola línea con lo que quedó guardado, sin botones ni datos repetidos', async () => {
      const { q, text, render } = setup(
        cardState('done', { message: 'Cita agendada: martes, 29 de diciembre, 10:30 · Ana Rojas' }),
      );
      await render();

      expect(text('.action-card__result span:last-child')).toBe(
        'Cita agendada: martes, 29 de diciembre, 10:30 · Ana Rojas',
      );
      expect(q('.action-card__result .material-symbols-outlined')?.textContent).toBe(
        'check_circle',
      );
      expect(q('.action-card__result')?.tagName).toBe('OUTPUT');
      expect(q('.action-card__result')?.getAttribute('aria-live')).toBeNull();
      expect(q('.action-card__title')).toBeNull();
      expect(q('.action-card__lines')).toBeNull();
      expect(q('.action-card__actions')).toBeNull();
      expect(q('.action-card__hint')).toBeNull();
    });

    it('falló: el motivo se avisa enseguida y los datos quedan a la vista para hacerlo a mano', async () => {
      const { q, text, render } = setup(
        cardState('failed', { message: 'Ya tienes una cita en ese horario. No se guardó nada.' }),
      );
      await render();

      expect(text('.action-card__result span:last-child')).toBe(
        'Ya tienes una cita en ese horario. No se guardó nada.',
      );
      expect(q('.action-card__result .material-symbols-outlined')?.textContent).toBe('error');
      expect(q('.action-card__result')?.getAttribute('aria-live')).toBe('assertive');
      expect(text('.action-card__title')).toBe('Cita nueva');
      expect(q('.action-card__lines')).not.toBeNull();
      expect(q('.action-card__actions')).toBeNull();
    });

    it('vencida: lo dice con palabras, conserva qué era y ya no se puede confirmar', async () => {
      const { q, text, render } = setup(
        cardState('expired', { messageKey: 'chatbot.action.expired' }),
      );
      await render();

      expect(text('.action-card__result')).toBe('chatbot.action.expired');
      expect(q('.action-card__result .material-symbols-outlined')).toBeNull();
      expect(text('.action-card__title')).toBe('Cita nueva');
      expect(q('.action-card__actions')).toBeNull();
    });

    it('descartada: una línea que dice cuál era', async () => {
      const { q, text, render } = setup(cardState('discarded', { message: 'Descartada.' }));
      await render();

      expect(text('.action-card__result')).toBe('Cita nueva · Descartada.');
      expect(q('.action-card__lines')).toBeNull();
      expect(q('.action-card__actions')).toBeNull();
    });

    it('una tarjeta resuelta sin texto no muestra un renglón inventado', async () => {
      const { q, text, render } = setup(cardState('expired'));
      await render();

      expect(text('.action-card__result')).toBe('');
      expect(q('.action-card__actions')).toBeNull();
    });
  });

  describe('la tarjeta queda a la vista cuando llega la respuesta', () => {
    function trackScroll() {
      const scroll = vi.fn();
      // jsdom no lo trae.
      HTMLElement.prototype.scrollIntoView = scroll;
      onTestFinished(() => {
        delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
      });
      return scroll;
    }

    it('después de confirmar, se acomoda lo justo para verse entera', async () => {
      const scroll = trackScroll();
      const { q, render, set } = setup();
      await render();
      q<HTMLButtonElement>('.action-card__confirm')!.click();

      await set(cardState('confirming'));
      expect(scroll).not.toHaveBeenCalled();

      await set(cardState('done', { message: 'Cita agendada' }));
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    });

    it('si no se pudo confirmar, el aviso y los botones también quedan a la vista', async () => {
      const scroll = trackScroll();
      const { q, render, set } = setup();
      await render();
      const button = q<HTMLButtonElement>('.action-card__confirm')!;
      button.focus();
      button.click();

      await set(cardState('pending', { messageKey: 'chatbot.action.errors.confirm' }));

      expect(scroll).toHaveBeenCalledTimes(1);
      // El foco sigue en el botón, listo para reintentar.
      expect(document.activeElement).toBe(button);
    });

    it('una que vence sola no le mueve la conversación al doctor', async () => {
      const scroll = trackScroll();
      const { render, set } = setup();
      await render();

      await set(cardState('expired', { messageKey: 'chatbot.action.expired' }));

      expect(scroll).not.toHaveBeenCalled();
    });

    it('lo que pase después de mostrar la respuesta ya no mueve nada', async () => {
      const scroll = trackScroll();
      const { q, render, set } = setup();
      await render();
      const button = q<HTMLButtonElement>('.action-card__confirm')!;
      button.focus();
      button.click();
      await set(cardState('pending', { messageKey: 'chatbot.action.errors.confirm' }));
      button.blur();

      await set(cardState('expired', { messageKey: 'chatbot.action.expired' }));

      expect(scroll).toHaveBeenCalledTimes(1);
      expect(document.activeElement).not.toBe(q('.action-card__result'));
    });
  });

  describe('el foco (teclado y lector de pantalla)', () => {
    it('si el foco estaba en el botón, al terminar pasa al resultado', async () => {
      const { q, render, set } = setup();
      await render();
      const button = q<HTMLButtonElement>('.action-card__confirm')!;
      button.focus();
      button.click();

      await set(cardState('confirming'));
      expect(document.activeElement).toBe(button);

      await set(cardState('done', { message: 'Cita agendada' }));
      expect(document.activeElement).toBe(q('.action-card__result'));
    });

    it('al descartar con el teclado también', async () => {
      const { q, render, set } = setup();
      await render();
      const button = q<HTMLButtonElement>('.action-card__discard')!;
      button.focus();
      button.click();

      await set(cardState('discarded', { message: 'Descartada.' }));

      expect(document.activeElement).toBe(q('.action-card__result'));
    });

    it('si el doctor estaba en otra parte, la tarjeta no le quita el foco', async () => {
      const { render, set, root } = setup();
      await render();
      const elsewhere = document.createElement('input');
      document.body.append(elsewhere);
      onTestFinished(() => elsewhere.remove());
      elsewhere.focus();

      await set(cardState('expired', { messageKey: 'chatbot.action.expired' }));

      expect(document.activeElement).toBe(elsewhere);
      expect(root.contains(document.activeElement)).toBe(false);
    });
  });
});
