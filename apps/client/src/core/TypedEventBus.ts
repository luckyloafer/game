import Phaser from 'phaser';

type Listener<T> = (payload: T) => void;

/** Strongly-typed wrapper over Phaser's EventEmitter. `on` returns an unsubscribe function. */
export class TypedEventBus<Events extends Record<keyof Events, unknown>> {
  private readonly emitter = new Phaser.Events.EventEmitter();

  on<K extends keyof Events & string>(event: K, listener: Listener<Events[K]>): () => void {
    this.emitter.on(event, listener);
    return () => {
      this.emitter.off(event, listener);
    };
  }

  emit<K extends keyof Events & string>(event: K, payload: Events[K]): void {
    this.emitter.emit(event, payload);
  }

  removeAll(): void {
    this.emitter.removeAllListeners();
  }
}
