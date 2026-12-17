import { EventEmitter } from 'node:events';
import { Request, Response } from 'express';
import { Logger } from 'winston';
import { HttpLoggerMiddleware } from './http-logger.middleware';

it('omits successful probes, keeps failures and omits query strings', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const middleware = new HttpLoggerMiddleware(logger as unknown as Logger);
  const send = (url: string, statusCode: number) => {
    const req = { method: 'GET', originalUrl: url, get: jest.fn() };
    const res = Object.assign(new EventEmitter(), { statusCode, get: jest.fn() });
    const next = jest.fn();
    middleware.use(req as unknown as Request, res as unknown as Response, next);
    expect(next).toHaveBeenCalledTimes(1);
    res.emit('finish');
  };
  for (const path of ['live', 'ready', 'status']) send('/health/' + path + '?check=true', 200);
  expect(logger.info).not.toHaveBeenCalled();
  send('/health/ready', 503);
  expect(logger.error).toHaveBeenCalledTimes(1);
  send('/api/v1/members?token=redact', 200);
  expect(logger.info).toHaveBeenCalledWith('HTTP Request', expect.objectContaining({ url: '/api/v1/members' }));
  expect(JSON.stringify(logger.info.mock.calls)).not.toContain('redact');
});
