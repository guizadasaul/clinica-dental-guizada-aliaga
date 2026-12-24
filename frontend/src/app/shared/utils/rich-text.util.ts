/** Un trozo de texto; `strong` es lo que hay que buscar en la pantalla. */
export interface TextPart {
  readonly text: string;
  readonly strong: boolean;
}

/** Entre asteriscos va lo que hay que tocar: `Toca *Compartir* en la barra`. */
export function richText(text: string): readonly TextPart[] {
  return text
    .split('*')
    .map((part, index) => ({ text: part, strong: index % 2 === 1 }))
    .filter((part) => part.text);
}
