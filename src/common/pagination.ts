export interface ListMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export function listMeta(page: number, pageSize: number, total: number): ListMeta {
  return {
    page,
    pageSize,
    total,
    totalPages: Math.ceil(total / pageSize),
  };
}
