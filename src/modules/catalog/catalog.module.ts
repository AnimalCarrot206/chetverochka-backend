import { Module } from '@nestjs/common';
import {
  CreateCategoryHandler,
  CreateProductHandler,
  CreateUnitHandler,
  DeleteProductHandler,
  UpdateCategoryHandler,
  UpdateProductHandler,
  UpdateUnitHandler,
} from './catalog.commands.js';
import { CategoriesController, ProductsController, UnitsController } from './catalog.controller.js';
import {
  GetProductHandler,
  ListCategoriesHandler,
  ListProductsHandler,
  ListUnitsHandler,
} from './catalog.queries.js';

@Module({
  controllers: [CategoriesController, UnitsController, ProductsController],
  providers: [
    CreateCategoryHandler,
    UpdateCategoryHandler,
    CreateUnitHandler,
    UpdateUnitHandler,
    CreateProductHandler,
    UpdateProductHandler,
    DeleteProductHandler,
    ListCategoriesHandler,
    ListUnitsHandler,
    ListProductsHandler,
    GetProductHandler,
  ],
})
export class CatalogModule {}
