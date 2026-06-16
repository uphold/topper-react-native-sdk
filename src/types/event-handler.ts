import { EventPayload } from '../interfaces/event-payload';

export type EventHandler = (event: EventPayload) => Promise<void> | void;
