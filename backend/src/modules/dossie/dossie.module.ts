import { Module } from '@nestjs/common';
import { StorageModule } from '../../storage/storage.module.js';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { DossieController } from './dossie.controller.js';
import { DossieService } from './dossie.service.js';

@Module({
  imports: [AuditoriaModule, StorageModule],
  controllers: [DossieController],
  providers: [DossieService],
})
export class DossieModule {}
