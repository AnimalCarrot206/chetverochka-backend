import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import { ChangePasswordDto, UpdateProfileDto } from './user.dto.js';

async function validateDto<T extends object>(
  cls: new () => T,
  payload: unknown,
): Promise<{ instance: T; errors: ValidationError[] }> {
  const instance = plainToInstance(cls, payload);
  const errors = await validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { instance, errors };
}

function errorProperties(errors: readonly ValidationError[]): string[] {
  return errors.map((error) => error.property).sort();
}

describe('Users DTO validation', () => {
  describe('UpdateProfileDto', () => {
    it('accepts version with fullName or phone and trims strings', async () => {
      const { instance, errors } = await validateDto(UpdateProfileDto, {
        version: 2,
        fullName: '  Иван Иванов  ',
        phone: '  +7 900 000-00-00  ',
      });
      expect(errors).toHaveLength(0);
      expect(instance.fullName).toBe('Иван Иванов');
      expect(instance.phone).toBe('+7 900 000-00-00');
    });

    it('accepts null phone', async () => {
      const { instance, errors } = await validateDto(UpdateProfileDto, {
        version: 1,
        phone: null,
      });
      expect(errors).toHaveLength(0);
      expect(instance.phone).toBeNull();
    });

    it('requires integer version', async () => {
      const missing = await validateDto(UpdateProfileDto, { fullName: 'Иван' });
      expect(errorProperties(missing.errors)).toEqual(['version']);

      for (const version of ['1', 1.5, null, true]) {
        const invalid = await validateDto(UpdateProfileDto, { version, fullName: 'Иван' });
        expect(errorProperties(invalid.errors)).toEqual(['version']);
      }
    });

    it('rejects unknown and forbidden fields', async () => {
      const { errors } = await validateDto(UpdateProfileDto, {
        version: 1,
        fullName: 'Иван',
        role: 'ADMIN',
        email: 'other@example.com',
        status: 'ACTIVE',
        passwordHash: 'hash',
      });
      expect(errorProperties(errors)).toEqual(['email', 'passwordHash', 'role', 'status']);
    });

    it('rejects empty, null and too long fullName', async () => {
      for (const fullName of ['', '   ', null, 42, 'a'.repeat(256)]) {
        const { errors } = await validateDto(UpdateProfileDto, { version: 1, fullName });
        expect(errorProperties(errors)).toEqual(['fullName']);
      }
    });

    it('rejects non-string and too long phone', async () => {
      for (const phone of [42, '1'.repeat(33)]) {
        const { errors } = await validateDto(UpdateProfileDto, { version: 1, phone });
        expect(errorProperties(errors)).toEqual(['phone']);
      }
    });
  });

  describe('ChangePasswordDto', () => {
    it('accepts passwords at 12 and 128 characters and preserves spaces', async () => {
      const min = await validateDto(ChangePasswordDto, {
        currentPassword: 'current-password',
        newPassword: 'a'.repeat(12),
      });
      expect(min.errors).toHaveLength(0);

      const max = await validateDto(ChangePasswordDto, {
        currentPassword: 'current-password',
        newPassword: 'a'.repeat(128),
      });
      expect(max.errors).toHaveLength(0);

      const spaces = await validateDto(ChangePasswordDto, {
        currentPassword: 'current-password',
        newPassword: '            ',
      });
      expect(spaces.errors).toHaveLength(0);
      expect(spaces.instance.newPassword).toBe('            ');
    });

    it('rejects newPassword outside 12..128 range', async () => {
      for (const newPassword of ['a'.repeat(11), 'a'.repeat(129)]) {
        const { errors } = await validateDto(ChangePasswordDto, {
          currentPassword: 'current-password',
          newPassword,
        });
        expect(errorProperties(errors)).toEqual(['newPassword']);
      }
    });

    it('requires non-empty string currentPassword and newPassword', async () => {
      const missing = await validateDto(ChangePasswordDto, {});
      expect(errorProperties(missing.errors)).toEqual(['currentPassword', 'newPassword']);

      const empty = await validateDto(ChangePasswordDto, {
        currentPassword: '',
        newPassword: 'a'.repeat(12),
      });
      expect(errorProperties(empty.errors)).toEqual(['currentPassword']);

      const wrongType = await validateDto(ChangePasswordDto, {
        currentPassword: 123,
        newPassword: 456,
      });
      expect(errorProperties(wrongType.errors)).toEqual(['currentPassword', 'newPassword']);
    });

    it('rejects unknown fields', async () => {
      const { errors } = await validateDto(ChangePasswordDto, {
        currentPassword: 'current-password',
        newPassword: 'a'.repeat(12),
        userId: '10000000-0000-4000-8000-000000000011',
      });
      expect(errorProperties(errors)).toEqual(['userId']);
    });
  });
});
