import { Module } from '@nestjs/common';
import {
  ActivateEventHandler,
  ArchiveEventHandler,
  CancelEventHandler,
  CompleteEventHandler,
  CreateEventHandler,
  DeleteEventHandler,
  UpdateEventHandler,
} from './events.commands.js';
import { EventsController } from './events.controller.js';
import { GetEventHandler, ListEventsHandler } from './events.queries.js';

@Module({
  controllers: [EventsController],
  providers: [
    CreateEventHandler,
    UpdateEventHandler,
    DeleteEventHandler,
    ActivateEventHandler,
    CompleteEventHandler,
    CancelEventHandler,
    ArchiveEventHandler,
    ListEventsHandler,
    GetEventHandler,
  ],
})
export class EventsModule {}
