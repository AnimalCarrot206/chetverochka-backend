export const RegistrationRole = {
  ORGANIZER: 'ORGANIZER',
  PURCHASER: 'PURCHASER',
  SUPPLIER: 'SUPPLIER',
  COURIER: 'COURIER',
} as const;

export type RegistrationRole = (typeof RegistrationRole)[keyof typeof RegistrationRole];

export const REGISTRATION_ROLES: readonly RegistrationRole[] = [
  RegistrationRole.ORGANIZER,
  RegistrationRole.PURCHASER,
  RegistrationRole.SUPPLIER,
  RegistrationRole.COURIER,
];

export function isRegistrationRole(value: unknown): value is RegistrationRole {
  return typeof value === 'string' && (REGISTRATION_ROLES as readonly string[]).includes(value);
}
