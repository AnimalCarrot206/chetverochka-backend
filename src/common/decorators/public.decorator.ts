import { SetMetadata, type CustomDecorator } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'chetverochka:is-public';

/** Помечает маршрут или контроллер как открытый для глобального JwtAuthGuard. */
export function Public(): CustomDecorator {
  return SetMetadata(IS_PUBLIC_KEY, true);
}
