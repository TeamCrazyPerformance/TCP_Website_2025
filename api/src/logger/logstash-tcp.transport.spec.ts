import { EventEmitter } from 'node:events';
import { createConnection, Socket } from 'node:net';
import { LogstashTcpTransport } from './logstash-tcp.transport';

jest.mock('node:net', () => ({ createConnection: jest.fn() }));

describe('Logstash outage handling', () => {
  const connect = jest.mocked(createConnection);
  let transport: LogstashTcpTransport;
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    connect.mockImplementation(() => Object.assign(new EventEmitter(), {
      setKeepAlive: jest.fn(), destroy: jest.fn(), write: jest.fn(),
      writable: true, pending: false, writableNeedDrain: false,
    }) as unknown as Socket);
    transport = new LogstashTcpTransport({ host: 'test', port: 5000 });
  });
  afterEach(() => {
    transport.close();
    jest.useRealTimers();
    jest.restoreAllMocks();
    connect.mockReset();
  });

  it('does not disconnect idle sockets or multiply callbacks after 12 closes', () => {
    for (let i = 0; i < 12; i++) {
      const socket = connect.mock.results[i].value;
      socket.emit('connect');
      jest.advanceTimersByTime(60_000);
      expect(socket.destroy).not.toHaveBeenCalled();
      socket.emit('close');
      expect(jest.getTimerCount()).toBe(1);
      jest.runOnlyPendingTimers();
      expect(connect).toHaveBeenCalledTimes(i + 2);
    }
    transport.close();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('skips a backlogged destination, resumes on drain and cancels a pending retry', () => {
    const socket = connect.mock.results[0].value;
    socket.emit('connect');
    const next = jest.fn();
    socket.writableNeedDrain = true;
    transport.log({ message: 'slow' }, next);
    expect(socket.write).not.toHaveBeenCalled();
    socket.writableNeedDrain = false;
    transport.log({ message: 'ready' }, next);
    expect(socket.write).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(2);
    socket.emit('close');
    transport.close();
    jest.runOnlyPendingTimers();
    expect(connect).toHaveBeenCalledTimes(1);
  });
});
