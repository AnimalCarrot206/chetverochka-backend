import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import { APP_ENV, type AppEnv } from '../../config/env.js';

@Injectable()
export class StorageService implements OnModuleInit {
  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {}

  async onModuleInit(): Promise<void> {
    await mkdir(this.env.uploadDir, { recursive: true });
  }

  async isWritable(): Promise<boolean> {
    try {
      await access(this.env.uploadDir, constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }
}
