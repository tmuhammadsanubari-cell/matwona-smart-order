import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { RedisIoAdapter } from './modules/realtime/redis-io.adapter.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  configureApp(app);
  const ioAdapter = new RedisIoAdapter(app);
  await ioAdapter.connectToRedis();
  app.useWebSocketAdapter(ioAdapter);
  app.enableShutdownHooks();

  // Cloud Run menyuntikkan env PORT; lokal memakai APP_PORT (default 4000).
  const port = Number(process.env.PORT ?? process.env.APP_PORT ?? 4000);
  await app.listen(port, '0.0.0.0');
  console.log(`API berjalan di http://0.0.0.0:${port}`);
}

await bootstrap();
