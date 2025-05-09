import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {cors: true});

  app.enableCors({
    origin: process.env.CORS_ORIGIN?.split(','),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    credentials: process.env.CORS_CREDENTIALS === 'true',
  });

  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
