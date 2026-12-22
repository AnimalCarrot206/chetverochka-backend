import type { AccountStatus, Prisma, Role } from '../../generated/prisma/client.js';

export const ADMIN_USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
  role: true,
  status: true,
  verifiedAt: true,
  createdAt: true,
  version: true,
  supplier: {
    select: { id: true, name: true, pickupAddress: true, version: true },
  },
} satisfies Prisma.UserSelect;

interface AdminSupplierSource {
  id: string;
  name: string;
  pickupAddress: string;
  version: number;
}

interface AdminUserSource {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: Role;
  status: AccountStatus;
  verifiedAt: Date | null;
  createdAt: Date;
  version: number;
  supplier: AdminSupplierSource | null;
}

export interface AdminSupplierView {
  id: string;
  name: string;
  pickupAddress: string;
  version: number;
}

export interface AdminUserView {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: Role;
  status: AccountStatus;
  verifiedAt: Date | null;
  createdAt: Date;
  version: number;
  supplier: AdminSupplierView | null;
}

export function toAdminUserView(user: AdminUserSource): AdminUserView {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    role: user.role,
    status: user.status,
    verifiedAt: user.verifiedAt,
    createdAt: user.createdAt,
    version: user.version,
    supplier:
      user.supplier === null
        ? null
        : {
            id: user.supplier.id,
            name: user.supplier.name,
            pickupAddress: user.supplier.pickupAddress,
            version: user.supplier.version,
          },
  };
}
