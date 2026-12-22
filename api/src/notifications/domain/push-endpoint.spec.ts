import { isAllowedPushEndpoint } from './push-endpoint';

describe('isAllowedPushEndpoint', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:APA91bXyz',
    'https://web.push.apple.com/QHkMSc9Dt8bQ',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
    'https://wns2-by3p.notify.windows.com/w/?token=BQYAAA',
    'https://android.googleapis.com/gcm/send/abc',
  ])('acepta %s', (endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(true);
  });

  it.each([
    ['sin https', 'http://fcm.googleapis.com/fcm/send/abc'],
    ['dominio interno', 'https://localhost/fcm/send'],
    ['IP privada', 'https://169.254.169.254/latest/meta-data'],
    ['dominio parecido', 'https://fcm.googleapis.com.evil.com/send'],
    ['sufijo sin punto', 'https://evilpush.apple.com.example/x'],
    ['con credenciales', 'https://user:pass@fcm.googleapis.com/send'],
    ['con puerto', 'https://fcm.googleapis.com:8443/send'],
    ['no es URL', 'no-es-una-url'],
  ])('rechaza %s', (_case, endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(false);
  });
});
