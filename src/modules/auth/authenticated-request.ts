import type { Request } from 'express';
import type { AccountStatus, Role } from '../../generated/prisma/client.js';

export interface AuthenticatedUser {
  id: string;
  role: Role;
  sid: string;
  email: string;
  fullName: string;
  status: AccountStatus;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
  requestId?: string;
}
