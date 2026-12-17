import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { WinstonModule } from 'nest-winston';
import * as winston from 'winston';

import { LogstashTcpTransport } from './logstash-tcp.transport';

@Module({
    imports: [
        WinstonModule.forRootAsync({
            imports: [ConfigModule],
            inject: [ConfigService],
            useFactory: (configService: ConfigService) => {
                const logstashHost = configService.get<string>('LOGSTASH_HOST') || 'localhost';
                const logstashPort = configService.get<number>('LOGSTASH_PORT') || 5000;
                const nodeEnv = configService.get<string>('NODE_ENV') || 'development';
                const isProduction = nodeEnv === 'production';

                const transports: winston.transport[] = [
                    // Console transport (개발 환경에서 항상 출력)
                    new winston.transports.Console({
                        format: winston.format.combine(
                            winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
                            winston.format.colorize({ all: true }),
                            winston.format.printf(({ timestamp, level, message, context, ...meta }) => {
                                const contextStr = context ? `[${context}]` : '';
                                const metaStr = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
                                return `${timestamp} ${level} ${contextStr} ${message}${metaStr}`;
                            }),
                        ),
                    }),
                ];

                // Logstash transport (production 또는 LOGSTASH_HOST가 설정된 경우)
                if (nodeEnv !== 'test' && (isProduction || configService.get<string>('LOGSTASH_HOST'))) {
                    transports.push(
                        new LogstashTcpTransport({
                            host: logstashHost,
                            port: Number(logstashPort),
                        }),
                    );
                }

                // File transport (로그 파일 저장)
                let logDir = isProduction ? '/var/app/logs' : 'logs';

                // Ensure log directory exists and is writable (Development/Local Production safety check)
                try {
                    // eslint-disable-next-line @typescript-eslint/no-require-imports
                    const fs = require('fs');
                    if (!fs.existsSync(logDir)) {
                        fs.mkdirSync(logDir, { recursive: true });
                    }
                    fs.accessSync(logDir, fs.constants.W_OK);
                } catch (error) {
                    console.warn(`[LoggerModule] Cannot write to ${logDir}, falling back to local 'logs' directory.`);
                    logDir = 'logs';
                }

                // 에러 로그: logs/error.log
                transports.push(
                    new winston.transports.File({
                        filename: `${logDir}/error.log`,
                        level: 'error',
                        format: winston.format.combine(
                            winston.format.timestamp(),
                            winston.format.json(),
                        ),
                        maxsize: 10 * 1024 * 1024, // 10MB
                        maxFiles: 5, // 최대 5개 파일 로테이션
                    }),
                );

                // 전체 로그: logs/combined.log
                transports.push(
                    new winston.transports.File({
                        filename: `${logDir}/combined.log`,
                        format: winston.format.combine(
                            winston.format.timestamp(),
                            winston.format.json(),
                        ),
                        maxsize: 10 * 1024 * 1024, // 10MB
                        maxFiles: 10, // 최대 10개 파일 로테이션
                    }),
                );

                return {
                    level: isProduction ? 'info' : 'debug',
                    format: winston.format.combine(
                        winston.format.timestamp(),
                        winston.format.errors({ stack: true }),
                        winston.format.json(),
                    ),
                    defaultMeta: {
                        service: 'tcp-website-api',
                        environment: nodeEnv,
                    },
                    transports,
                };
            },
        }),
    ],
    exports: [WinstonModule],
})
export class LoggerModule { }
