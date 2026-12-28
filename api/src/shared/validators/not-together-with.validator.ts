import { registerDecorator, type ValidationArguments } from 'class-validator';

/**
 * Dos campos que son alternativas: si viene este, el otro no puede venir. Que
 * venga al menos uno se pide con `@ValidateIf` en el otro.
 */
export function NotTogetherWith(other: string): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'notTogetherWith',
      target: target.constructor,
      propertyName: propertyKey as string,
      constraints: [other],
      validator: {
        validate: (_value: unknown, args: ValidationArguments) =>
          (args.object as Record<string, unknown>)[other] === undefined,
        defaultMessage: (args: ValidationArguments) =>
          `${args.property} y ${other} no pueden venir juntos`,
      },
    });
  };
}
