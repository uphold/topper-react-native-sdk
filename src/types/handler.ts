// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Handler<T = any, R = any> = (data?: T) => Promise<R> | R;
