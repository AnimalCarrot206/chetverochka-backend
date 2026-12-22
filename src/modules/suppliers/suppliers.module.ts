import { Module } from '@nestjs/common';
import { UpdateSupplierMeHandler } from './suppliers.commands.js';
import { SuppliersController } from './suppliers.controller.js';
import { GetSupplierMeHandler, ListSuppliersHandler } from './suppliers.queries.js';

@Module({
  controllers: [SuppliersController],
  providers: [UpdateSupplierMeHandler, ListSuppliersHandler, GetSupplierMeHandler],
})
export class SuppliersModule {}
