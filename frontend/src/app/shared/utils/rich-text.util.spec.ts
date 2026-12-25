import { richText } from './rich-text.util';

describe('richText', () => {
  it('separa lo que va entre asteriscos', () => {
    expect(richText('Toca *Compartir* en la barra')).toEqual([
      { text: 'Toca ', strong: false },
      { text: 'Compartir', strong: true },
      { text: ' en la barra', strong: false },
    ]);
  });

  it('no deja trozos vacíos cuando empieza o termina destacado', () => {
    expect(richText('*Cobrar*')).toEqual([{ text: 'Cobrar', strong: true }]);
  });
});
