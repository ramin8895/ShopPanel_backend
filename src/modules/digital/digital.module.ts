import { Global, Module } from '@nestjs/common';
import { DigitalService } from './digital.service';
import {
  DigitalFilesController,
  OrderDownloadsController,
  PublicDownloadsController,
} from './digital.controller';

@Global()
@Module({
  controllers: [DigitalFilesController, OrderDownloadsController, PublicDownloadsController],
  providers: [DigitalService],
  exports: [DigitalService],
})
export class DigitalModule {}
