import { imageUpload } from '../uploads/upload';
import { Module } from '@nestjs/common';
import { MembersController } from './members.controller';
import { MembersService } from './members.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MulterModule } from '@nestjs/platform-express';
import { User } from './entities/user.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([User]),
    MulterModule.register(imageUpload('profiles')),
  ],
  controllers: [MembersController],
  providers: [MembersService],
})
export class MembersModule { }
