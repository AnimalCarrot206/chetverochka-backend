import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ScheduledTasksService } from './scheduled-tasks.service.js';

@Module({
  imports: [ScheduleModule.forRoot(), NotificationsModule],
  providers: [ScheduledTasksService],
  exports: [ScheduledTasksService],
})
export class SchedulerModule {}
