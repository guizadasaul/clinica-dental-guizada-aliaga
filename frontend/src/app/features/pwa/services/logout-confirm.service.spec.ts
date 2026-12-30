import { TestBed } from '@angular/core/testing';
import { LogoutConfirmService } from './logout-confirm.service';
import { PushNotificationsService } from './push-notifications.service';

function setup(receives: boolean) {
  TestBed.configureTestingModule({
    providers: [{ provide: PushNotificationsService, useValue: { receivesHere: () => receives } }],
  });
  return TestBed.inject(LogoutConfirmService);
}

describe('LogoutConfirmService', () => {
  it('sin avisos en este dispositivo no pregunta nada', async () => {
    const service = setup(false);

    await expect(service.ask()).resolves.toBe(true);
    expect(service.asking()).toBe(false);
  });

  it.each([true, false])('con avisos espera la respuesta (%s)', async (leave) => {
    const service = setup(true);

    const answer = service.ask();
    expect(service.asking()).toBe(true);
    service.answer(leave);

    await expect(answer).resolves.toBe(leave);
    expect(service.asking()).toBe(false);
  });

  it('preguntar dos veces seguidas no cierra la sesión dos veces', async () => {
    const service = setup(true);

    const first = service.ask();
    const second = service.ask();
    service.answer(true);

    await expect(first).resolves.toBe(false);
    await expect(second).resolves.toBe(true);
  });
});
